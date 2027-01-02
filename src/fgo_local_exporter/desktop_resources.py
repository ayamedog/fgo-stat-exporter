"""客户端公开字典准备；不读取账号、不连接统计网站、不下载可执行代码。"""

import concurrent.futures
import hashlib
import json
import os
import re
import shutil
import threading
import time
import uuid
from pathlib import Path

from fgo_local_exporter.errors import ExportError
from fgo_local_exporter.pickup_updates import PickupStore
from fgo_local_exporter.resource_catalog import (
    PublicResourceClient,
    discover_catalog,
    validate_url,
)
from fgo_stat_core.infrastructure import mirror_config
from fgo_stat_core.infrastructure.public_download import set_image_source_mode

__all__ = ["ResourceManager", "local_data_root"]


class _CombinedStop:
    def __init__(self, first: threading.Event, second: threading.Event):
        self._first = first
        self._second = second

    def is_set(self) -> bool:
        return self._first.is_set() or self._second.is_set()

    def wait(self, sec: float) -> bool:
        end = time.monotonic() + sec
        while time.monotonic() < end:
            if self.is_set():
                return True
            time.sleep(min(0.05, max(0.0, end - time.monotonic())))
        return self.is_set()

_MANIFEST = Path(__file__).with_name("desktop_static") / "resources.json"
_DOWNLOAD_CACHE_LIMIT = 256 * 1024 * 1024


def local_data_root():
    root = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / ".local/share")))
    if not root.is_absolute() or str(root).startswith(("\\\\", "//")):
        raise ExportError("LOCAL_DIRECTORY_INVALID")
    root = root / "FGOStatExporter"
    root.mkdir(parents=True, exist_ok=True)
    return root.resolve()


class ResourceManager:
    def __init__(self, root=None):
        self.root = Path(root or local_data_root() / "resources").resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.manifest = json.loads(_MANIFEST.read_bytes())
        self.lock = threading.RLock()
        self.phase, self.error = "idle", ""
        self.completed, self.total = 0, 0
        self.checked_bytes = self.current_bytes = 0
        self.total_bytes = sum(
            spec["bytes"] for group in self.manifest["groups"].values() for spec in group["files"]
        )
        self.current_file = ""
        self.repaired = self.last_checked_at = 0
        self.started_at = 0
        self.public_images = self.native_images = self.image_bytes = 0
        self.version = self.manifest["version"]
        self.current = None
        self.latest_version = self.result = ""
        self.previous_version = ""
        self._image_cache = self._native = None
        self.source_mode = self._load_source_mode()
        self.client = PublicResourceClient(source_mode=self.source_mode)
        self.pickups = PickupStore(self.root)
        set_image_source_mode(self.source_mode)
        self.stop = threading.Event()
        self._run_cancel = threading.Event()
        self._thread = None

    def _load_source_mode(self) -> str:
        marker = self.root / "source_mode.json"
        try:
            if marker.is_file() and not marker.is_symlink() and marker.stat().st_size <= 256:
                val = json.loads(marker.read_bytes())
                if isinstance(val, dict) and val.get("mode") in {"default", "cdn"}:
                    return mirror_config.mode(val["mode"])
        except Exception:
            pass
        return mirror_config.mode()

    def set_source_mode(self, mode: str) -> str:
        normalized = mirror_config.mode(mode)
        with self.lock:
            self.source_mode = normalized
            self.client.set_source_mode(normalized)
            set_image_source_mode(normalized)
        try:
            self._write(
                self.root / "source_mode.json",
                json.dumps({"mode": normalized}).encode("utf-8"),
            )
        except Exception:
            pass
        return normalized

    def state(self):
        if self._image_cache is not None:
            self.describe_images(self._image_cache, self._native)
        with self.lock:
            return {
                "phase": self.phase,
                "error": self.error,
                "completed": self.completed,
                "total": self.total,
                "version": self.version,
                "latest_version": self.latest_version,
                "previous_version": self.previous_version,
                "result": self.result,
                "ready": self.current is not None,
                "current_file": self.current_file,
                "checked_bytes": self.checked_bytes,
                "current_bytes": self.current_bytes,
                "total_bytes": self.total_bytes,
                "repaired": self.repaired,
                "last_checked_at": self.last_checked_at,
                "started_at": self.started_at,
                "source_mode": self.source_mode,
                "cdn_available": mirror_config.CURRENT is not None,
                **self.pickups.state(),
                "public_images": self.public_images,
                "native_images": self.native_images,
                "image_bytes": self.image_bytes,
            }

    def use_existing(self, path):
        """仅接受加载器完整校验的公开字典目录；账号文件不在该目录契约中。"""
        from fgo_stat_core.infrastructure.report_master import load_report_master

        root = Path(path).resolve(strict=True)
        if str(root).startswith(("\\\\", "//")) or root.is_symlink():
            raise ExportError("LOCAL_DIRECTORY_INVALID")
        manifest = self._read_manifest(root)
        load_report_master(root / "data", root / "atlas-cn")
        if "atlas-jp" in manifest["groups"]:
            load_report_master(root / "data", root / "atlas-jp", region="JP")
        files = sum(len(group["files"]) for group in manifest["groups"].values())
        with self.lock:
            self.manifest = manifest
            self.version = manifest["version"]
            self.total_bytes = sum(
                spec["bytes"] for group in manifest["groups"].values() for spec in group["files"]
            )
            self.current = root
            self.phase, self.error = "ready", ""
            self.total = self.completed = files
            self.checked_bytes = self.total_bytes
        return root

    def restore_active(self):
        """重启优先使用上次核验并启用的版本，指针无效时保留内置资源。"""
        marker = self.root / "active.json"
        try:
            if marker.is_symlink() or marker.stat().st_size > 1024:
                return None
            value = json.loads(marker.read_bytes())
            name = value["directory"]
            if not isinstance(name, str) or not re.fullmatch(r"cn-[a-z0-9-]{1,120}", name):
                return None
            target = self.root / name
            if target.is_symlink() or target.resolve().parent != self.root:
                return None
            return self.use_existing(target)
        except (OSError, ValueError, KeyError, TypeError, ExportError):
            return None
        except Exception:
            # 字典加载器的兼容性错误也不能让可用的内置资源失效。
            return None

    def cache_existing(self, path):
        """将内置字典写入所选数据目录，再保存启用版本。"""
        root = self.use_existing(path)
        if root.parent != self.root:
            self._prepare(lambda _root: None, False)
            if self.phase == "error":
                raise ExportError(self.error)
        return self.current

    @staticmethod
    def _source_timestamps(root, manifest):
        version = json.loads((root / "data/version.json").read_bytes())
        timestamps = (
            version.get("timestamp"),
            manifest["groups"]["atlas-cn"]["atlas_info"].get("timestamp"),
            manifest["groups"].get("atlas-jp", {}).get("atlas_info", {}).get("timestamp", 0),
        )
        if any(type(value) is not int or not 0 <= value < 32_503_680_000 for value in timestamps):
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        if not all(value > 0 for value in timestamps[:2]):
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        return timestamps

    def restore_for_startup(self, bundle, *, cache_bundle=True):
        """新版内置字典比缓存完整且更新时直接启用，不等待联网检查。"""
        bundle = Path(bundle).resolve(strict=True)
        bundled_manifest = self._read_manifest(bundle)
        bundled_stamp = self._source_timestamps(bundle, bundled_manifest)
        active = self.restore_active()
        if active is not None:
            active_stamp = self._source_timestamps(active, self.manifest)
            # 所有已支持的源都不旧才替换，避免旧安装包覆盖已在线更新的字典。
            if not (
                all(new >= old for new, old in zip(bundled_stamp, active_stamp, strict=True))
                and bundled_stamp != active_stamp
            ):
                return active
        return self.cache_existing(bundle) if cache_bundle else self.use_existing(bundle)

    def _read_manifest(self, root):
        groups = {}
        selected = ["data", "atlas-cn"]
        if (root / "atlas-jp").exists() or (root / "atlas-jp").is_symlink():
            selected.append("atlas-jp")
        for group in selected:
            if (root / group).is_symlink():
                raise ExportError("RESOURCE_PATH_INVALID")
            path = root / group / "SOURCE_MANIFEST.json"
            if path.is_symlink() or path.stat().st_size > 256 * 1024:
                raise ExportError("RESOURCE_MANIFEST_INVALID")
            metadata = json.loads(path.read_bytes())
            files = metadata.get("files")
            if not isinstance(files, list) or not 1 <= len(files) <= 192:
                raise ExportError("RESOURCE_MANIFEST_INVALID")
            names = set()
            for spec in files:
                self._check_spec(spec, complete=True)
                name = spec["filename"]
                if name in names or self._valid_file(root / group / name, spec) is None:
                    raise ExportError("RESOURCE_HASH_MISMATCH")
                names.add(name)
            groups[group] = metadata
        data = groups["data"]
        version = data.get("resource_version")
        if version and any(
            version != groups[group].get("resource_version") for group in selected[1:]
        ):
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        if not version:
            revision = data.get("data_commit", "")
            info = groups["atlas-cn"].get("atlas_info", {})
            version = f"cn-bundled-{revision[:10]}-{info.get('hash', '')}-{info.get('dataVer', 0)}"
        if not isinstance(version, str) or not re.fullmatch(r"cn-[a-z0-9-]{1,120}", version):
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        return {"version": version, "groups": groups}

    def describe_images(self, cache, native):
        """只记录公开资源的数量与体积，状态接口不返回本机路径。"""
        public = [p for p in cache.glob("*.png") if p.is_file() and not p.is_symlink()]
        original = (
            []
            if native is None
            else [p for p in native.rglob("*.png") if p.is_file() and not p.is_symlink()]
        )
        with self.lock:
            self._image_cache, self._native = cache, native
            self.public_images, self.native_images = len(public), len(original)
            self.image_bytes = sum(p.stat().st_size for p in public + original)

    def image_cache(self, bundle, dictionary=None):
        """将包内核验过的公开图片放入持久缓存，后续只下载缺少的图片。"""
        marker = bundle / "SEED_IMAGES_MANIFEST.json"
        # 图片按各自来源地址和内容摘要校验，不因名称字典更新重新下载整批图片。
        cache = self.root / "images" / "public-v2"
        cache.mkdir(parents=True, exist_ok=True)
        if cache.is_symlink():
            raise ExportError("RESOURCE_PATH_INVALID")
        if not marker.is_file():
            # 开发时可直接使用调用者明确选择的既有资源目录。
            existing = bundle / "assets"
            return existing if existing.is_dir() and not existing.is_symlink() else cache
        if marker.is_symlink() or marker.stat().st_size > 256 * 1024:
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        entries = json.loads(marker.read_bytes())
        if not isinstance(entries, dict) or len(entries) > 3000:
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        for name, digest in entries.items():
            if (
                not re.fullmatch(r"[a-z0-9-]+\.png(?:\.sha256)?", name)
                or not isinstance(digest, str)
                or not re.fullmatch(r"[0-9a-f]{64}", digest)
            ):
                raise ExportError("RESOURCE_MANIFEST_INVALID")
            source, target = bundle / "assets" / name, cache / name
            if source.is_symlink() or target.is_symlink():
                raise ExportError("RESOURCE_PATH_INVALID")
            if not source.is_file() or source.stat().st_size > 8 * 1024 * 1024:
                raise ExportError("RESOURCE_MANIFEST_INVALID")
            raw = source.read_bytes()
            if hashlib.sha256(raw).hexdigest() != digest:
                raise ExportError("RESOURCE_HASH_MISMATCH")
            if target.is_file():
                continue
            self._write(target, raw)
        return cache

    def restart_prepare(self, finished, *, update=True):
        """取消当前缓慢的检查任务，并按新线路立即重新开始。"""
        old_thread = None
        with self.lock:
            if self._thread and self._thread.is_alive():
                self._run_cancel.set()
                old_thread = self._thread
        if old_thread is not None:
            old_thread.join(timeout=3.0)
        with self.lock:
            if self._thread and self._thread.is_alive():
                return
            self._run_cancel = threading.Event()
        self.prepare(finished, update=update)

    def prepare(self, finished, *, update=True):
        with self.lock:
            if self._thread and self._thread.is_alive():
                raise ExportError("OPERATION_NOT_READY")
            self._run_cancel = threading.Event()
            run_stop = _CombinedStop(self.stop, self._run_cancel)
            self.phase, self.error, self.completed = "discovering" if update else "checking", "", 0
            self.checked_bytes = self.current_bytes = self.repaired = 0
            self.current_file = "正在查询公开资源版本" if update else "正在校验资源"
            self.previous_version, self.latest_version, self.result = self.version, "", ""
            self.last_checked_at = 0
            self.started_at = int(time.time())
            self.total = sum(len(value["files"]) for value in self.manifest["groups"].values())
            self._thread = threading.Thread(
                target=self._prepare, args=(finished, update, run_stop), daemon=True
            )
            self._thread.start()

    def _prepare(self, finished, update, run_stop=None):
        stop = run_stop or self.stop
        stage = None
        try:
            seed = self.current
            if update and mirror_config.CURRENT and hasattr(self.client, "get_pickup"):
                if hasattr(self.client, "get_live_extra"):
                    old_spec = next(
                        (
                            spec
                            for spec in (self.manifest or {})
                            .get("groups", {})
                            .get("data", {})
                            .get("files", [])
                            if spec["filename"] == "live-extra.json"
                        ),
                        None,
                    )
                    self.client._saved_live = (
                        self._valid_file(seed / "data" / "live-extra.json", old_spec)
                        if old_spec and seed
                        else None
                    )
                # 独立于主表版本。即使字典未变、版本检查失败，也能及时取得已核实的新归属。
                with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                    pickup_check = pool.submit(self.pickups.check, self.client.get_pickup, stop)
                    tw_check = pool.submit(self.pickups.taiwan.check, self.client.get_pickup, stop)
                    try:
                        catalog = discover_catalog(self.client, stop)
                    finally:
                        pickup_check.result()
                        tw_check.result()
                        self.pickups.counters.check(self.client.get_pickup, stop)
            else:
                catalog = discover_catalog(self.client, stop) if update else None
            manifest = catalog.manifest if catalog else json.loads(json.dumps(self.manifest))
            cache_key = (
                hashlib.sha256(
                    json.dumps(manifest, sort_keys=True, separators=(",", ":")).encode()
                ).hexdigest()
                if catalog else None
            )
            if cache_key:
                self._prune_stale_downloads(cache_key)
            with self.lock:
                self.latest_version = manifest["version"]
                self.total = sum(len(g["files"]) for g in manifest["groups"].values())
                self.total_bytes = sum(
                    f.get("bytes", 0) for g in manifest["groups"].values() for f in g["files"]
                )
            # 版本未变且本地启用目录完好时，原地校验全部文件即可秒完，避免重复拷贝 70MB 与二次联网卡顿。
            if (
                update
                and manifest["version"] == self.version
                and seed is not None
                and seed.parent == self.root
                and self._fast_verify_current(seed, manifest)
            ):
                with self.lock:
                    self.phase, self.error = "ready", ""
                    self.result = "current"
                    self.last_checked_at = int(time.time())
                    self.current_file = ""
                return
            stage = self.root / (".staging-" + uuid.uuid4().hex)
            stage.mkdir()
            seed_groups = self.manifest["groups"] if seed is not None else {}
            pending_downloads = []
            group_dirs = {}
            for group, metadata in manifest["groups"].items():
                directory = stage / group
                directory.mkdir(parents=True, exist_ok=True)
                if directory.is_symlink():
                    raise ExportError("RESOURCE_PATH_INVALID")
                group_dirs[group] = directory
                for spec in metadata["files"]:
                    if stop.is_set():
                        raise ExportError("CANCELLED")
                    with self.lock:
                        self.phase, self.current_file, self.current_bytes = (
                            "checking",
                            spec["filename"],
                            0,
                        )
                    # 优先复用经过相同哈希校验的内置文件，不为一次检查重新下载整套字典。
                    path = directory / spec["filename"]
                    supplied = catalog.supplied.get((group, spec["filename"])) if catalog else None
                    if supplied is not None:
                        self._write(path, supplied)
                    elif seed is not None:
                        # Atlas 版本未变时复用之前核验过的完整哈希。
                        old_group = seed_groups.get(group, {})
                        if (
                            "sha256" not in spec
                            and "upstream_md5" not in spec
                            and metadata.get("atlas_info") == old_group.get("atlas_info")
                        ):
                            old_spec = next(
                                (
                                    s
                                    for s in old_group.get("files", [])
                                    if s["filename"] == spec["filename"]
                                ),
                                None,
                            )
                            if old_spec:
                                spec.update(bytes=old_spec["bytes"], sha256=old_spec["sha256"])
                                with self.lock:
                                    self.total_bytes += spec["bytes"]
                        old = seed / group / spec["filename"]
                        raw = self._valid_file(old, spec)
                        if raw is not None:
                            self._write(path, raw)
                    trusted_hash = "sha256" in spec or "upstream_md5" in spec
                    if cache_key and trusted_hash and not path.exists():
                        self._reuse_download(path, cache_key, group, spec)
                    if path.exists() and self._valid_file(path, spec) is not None:
                        self._file(directory, spec)
                        with self.lock:
                            self.completed += 1
                            self.checked_bytes += spec["bytes"]
                            self.current_bytes = 0
                    else:
                        pending_downloads.append((group, directory, spec, trusted_hash))

            if pending_downloads:
                inflight: dict[str, int] = {}
                cancel_batch = threading.Event()

                class _BatchStop:
                    def __init__(self, outer, inner):
                        self._outer, self._inner = outer, inner

                    def is_set(self):
                        return self._outer.is_set() or self._inner.is_set()

                    def wait(self, sec):
                        end = time.monotonic() + sec
                        while time.monotonic() < end:
                            if self.is_set():
                                return True
                            time.sleep(min(0.05, max(0.0, end - time.monotonic())))
                        return self.is_set()

                batch_stop = _BatchStop(stop, cancel_batch)

                def download_one(item):
                    group, directory, spec, trusted_hash = item
                    fname = spec["filename"]
                    key = f"{group}/{fname}"

                    def on_progress(count):
                        with self.lock:
                            inflight[key] = count
                            self.current_bytes = sum(inflight.values())
                            self.current_file = fname

                    try:
                        downloaded = self._file(
                            directory, spec, progress=on_progress, stop=batch_stop
                        )
                        if downloaded and cache_key and trusted_hash:
                            self._remember_download(directory / fname, cache_key, group, spec)
                        with self.lock:
                            inflight.pop(key, None)
                            self.completed += 1
                            self.checked_bytes += spec["bytes"]
                            self.current_bytes = sum(inflight.values())
                            self.repaired += bool(downloaded)
                    except BaseException:
                        with self.lock:
                            inflight.pop(key, None)
                            self.current_bytes = sum(inflight.values())
                        cancel_batch.set()
                        raise

                workers = (
                    min(4, len(pending_downloads))
                    if isinstance(self.client, PublicResourceClient)
                    else 1
                )
                if workers > 1:
                    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
                        futures = [pool.submit(download_one, it) for it in pending_downloads]
                        first_error = None
                        for fut in concurrent.futures.as_completed(futures):
                            try:
                                fut.result()
                            except Exception as err:
                                if first_error is None:
                                    first_error = err
                                    cancel_batch.set()
                        if first_error is not None:
                            raise first_error
                else:
                    for it in pending_downloads:
                        download_one(it)

            for group, metadata in manifest["groups"].items():
                directory = group_dirs[group]
                metadata.pop("_source_text", None)
                metadata["resource_version"] = manifest["version"]
                self._write(
                    directory / "SOURCE_MANIFEST.json",
                    (seed / group / "SOURCE_MANIFEST.json").read_bytes()
                    if not update and seed is not None
                    else json.dumps(metadata, ensure_ascii=False, sort_keys=True).encode(),
                )
            with self.lock:
                self.phase, self.current_file = "validating", "正在校验完整字典与上游版本"
            from fgo_stat_core.contracts.models import CaptureError
            from fgo_stat_core.infrastructure.report_master import load_report_master

            self._read_manifest(stage)
            try:
                load_report_master(stage / "data", stage / "atlas-cn")
                if "atlas-jp" in manifest["groups"]:
                    load_report_master(stage / "data", stage / "atlas-jp", region="JP")
            except (CaptureError, AttributeError, IndexError):
                raise ExportError("RESOURCE_FORMAT_UNSUPPORTED") from None
            if catalog:
                catalog.verify_current(self.client, stop)
            if stop.is_set():
                raise ExportError("CANCELLED")
            same = (
                manifest["version"] == self.version
                and self.current is not None
                and self.current.parent == self.root
            )
            # 同一版本检查仍校验全部文件；文件损坏修复后才替换目录。
            if same:
                try:
                    self._read_manifest(seed)
                except Exception:
                    same = False
            if not same:
                with self.lock:
                    self.phase, self.current_file = "activating", "正在启用新资源"
                target = self.root / (manifest["version"] + "-" + uuid.uuid4().hex[:8])
                stage.rename(target)
                stage = target
                try:
                    finished(target)
                    self._write(
                        self.root / "active.json", json.dumps({"directory": target.name}).encode()
                    )
                except Exception:
                    if seed is not None:
                        finished(seed)
                    raise
                with self.lock:
                    self.current = target
                    self.manifest = manifest
                    self.version = manifest["version"]
                stage = None
            with self.lock:
                self.phase, self.error = "ready", ""
                self.result = "updated" if self.version != self.previous_version else "current"
                self.last_checked_at = int(time.time())
                self.current_file = ""
        except Exception as error:
            with self.lock:
                self.phase = "error"
                self.error = (
                    error.code if isinstance(error, ExportError) else "RESOURCE_PREPARE_FAILED"
                )
        finally:
            if stage is not None and stage.parent == self.root and not stage.is_symlink():
                # 只删除本次生成且已核对父目录的暂存目录，不清理已有版本或用户文件。
                shutil.rmtree(stage, ignore_errors=True)

    def _fast_verify_current(self, seed, manifest):
        """原地逐文件核验当前已启用目录的清单与哈希；若任一文件缺失或损坏，返回 False 走完整修复。"""
        try:
            current_manifest = self._read_manifest(seed)
        except Exception:
            return False
        if current_manifest.get("version") != manifest.get("version"):
            return False
        seed_groups = current_manifest.get("groups", {})
        checked_files = 0
        checked_bytes = 0
        total_bytes = 0
        for group, metadata in manifest["groups"].items():
            old_group = seed_groups.get(group)
            if not isinstance(old_group, dict):
                return False
            old_by_name = {s["filename"]: s for s in old_group.get("files", [])}
            for spec in metadata["files"]:
                if self.stop.is_set():
                    raise ExportError("CANCELLED")
                old_spec = old_by_name.get(spec["filename"])
                if old_spec is None:
                    return False
                check_spec = dict(spec)
                if "sha256" not in check_spec and "sha256" in old_spec:
                    check_spec["sha256"] = old_spec["sha256"]
                if "bytes" not in check_spec and "bytes" in old_spec:
                    check_spec["bytes"] = old_spec["bytes"]
                with self.lock:
                    self.phase, self.current_file, self.current_bytes = (
                        "checking",
                        check_spec["filename"],
                        0,
                    )
                if self._valid_file(seed / group / check_spec["filename"], check_spec) is None:
                    return False
                file_bytes = check_spec.get("bytes", 0)
                checked_files += 1
                checked_bytes += file_bytes
                total_bytes += file_bytes
                with self.lock:
                    self.completed = checked_files
                    self.checked_bytes = checked_bytes
                    self.total_bytes = max(self.total_bytes, total_bytes)
        return True

    def _file(self, directory, spec, *, progress=None, stop=None):
        self._check_spec(spec)
        path = directory / spec["filename"]
        raw = self._valid_file(path, spec)
        downloaded = raw is None
        if downloaded:
            with self.lock:
                self.phase = "downloading"
                self.current_file = spec["filename"]
            expected = spec.get("bytes", 16 * 1024 * 1024)
            raw = self.client.get(
                spec["url"],
                expected,
                progress=progress or self._progress,
                stop=stop or self.stop,
            )
            if not self._matches(raw, spec):
                raise ExportError("RESOURCE_VERSION_CHANGED")
        try:
            value = json.loads(raw)
            if spec["filename"] == "items.json" and not isinstance(value, list):
                raise ValueError
        except (ValueError, RecursionError):
            raise ExportError("RESOURCE_FORMAT_UNSUPPORTED") from None
        if "bytes" not in spec:
            with self.lock:
                self.total_bytes += len(raw)
        spec.update(bytes=len(raw), sha256=hashlib.sha256(raw).hexdigest())
        if downloaded:
            self._write(path, raw)
        return downloaded

    def _progress(self, count):
        with self.lock:
            self.current_bytes = count

    def _cache_directory(self, cache_key, group, *, create=False):
        """独立存放公开资源；不同上游清单不能混用。"""
        if not re.fullmatch(r"[0-9a-f]{64}", cache_key) or group not in {
            "data", "atlas-cn", "atlas-jp"
        }:
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        path = self.root
        for part in (".download-cache-v1", cache_key, group):
            path = path / part
            if path.is_symlink() or (hasattr(path, "is_junction") and path.is_junction()):
                raise ExportError("RESOURCE_PATH_INVALID")
            if not path.exists():
                if not create:
                    return None
                path.mkdir(exist_ok=True)
            if not path.is_dir():
                raise ExportError("RESOURCE_PATH_INVALID")
        return path

    def _prune_stale_downloads(self, cache_key):
        """只清理本程序受控缓存中的旧清单，不递归删除未知文件。"""
        base = self.root / ".download-cache-v1"
        if base.is_symlink() or (hasattr(base, "is_junction") and base.is_junction()):
            raise ExportError("RESOURCE_PATH_INVALID")
        if not base.is_dir():
            return
        for version in base.iterdir():
            if (version.name == cache_key or not re.fullmatch(r"[0-9a-f]{64}", version.name)
                    or version.is_symlink() or not version.is_dir()
                    or (hasattr(version, "is_junction") and version.is_junction())):
                continue
            try:
                groups = list(version.iterdir())
                files = []
                for group in groups:
                    if (group.name not in {"data", "atlas-cn", "atlas-jp"}
                            or group.is_symlink() or not group.is_dir()
                            or (hasattr(group, "is_junction") and group.is_junction())):
                        raise ValueError
                    items = list(group.iterdir())
                    for item in items:
                        if (item.is_symlink() or not item.is_file()
                                or not re.fullmatch(
                                    r"[A-Za-z0-9_.-]+\.json(?:\.record)?", item.name
                                )):
                            raise ValueError
                        if item.resolve().parent != group.resolve():
                            raise ValueError
                    payloads = {
                        item.name: item for item in items if not item.name.endswith(".record")
                    }
                    records = {item.name.removesuffix(".record"): item for item in items
                               if item.name.endswith(".record")}
                    if set(payloads) != set(records):
                        raise ValueError
                    for name, payload in payloads.items():
                        record = records[name]
                        if record.stat().st_size > 1024:
                            raise ValueError
                        meta = json.loads(record.read_bytes())
                        if (not isinstance(meta, dict) or set(meta) != {"bytes", "sha256"}
                                or type(meta["bytes"]) is not int
                                or not 0 < meta["bytes"] <= 16 * 1024 * 1024
                                or payload.stat().st_size != meta["bytes"]
                                or not isinstance(meta["sha256"], str)
                                or not re.fullmatch(r"[0-9a-f]{64}", meta["sha256"])
                                or hashlib.sha256(payload.read_bytes()).hexdigest()
                                != meta["sha256"]):
                            raise ValueError
                        files.extend((payload, record))
                if version.resolve().parent != base.resolve():
                    raise ValueError
                for item in files:
                    item.unlink()
                for group in groups:
                    group.rmdir()
                version.rmdir()
            except (OSError, ValueError, TypeError):
                # 意外文件或并发写入时保留整组，不碰未知内容。
                continue

    def _reuse_download(self, target, cache_key, group, spec):
        self._check_spec(spec)
        directory = self._cache_directory(cache_key, group)
        if directory is None:
            return
        cached = directory / spec["filename"]
        record = cached.with_name(cached.name + ".record")
        if cached.is_symlink() or record.is_symlink():
            raise ExportError("RESOURCE_PATH_INVALID")
        try:
            if not record.is_file() or record.stat().st_size > 1024:
                return
            meta = json.loads(record.read_bytes())
            if (not isinstance(meta, dict) or set(meta) != {"bytes", "sha256"}
                    or type(meta["bytes"]) is not int or not 0 < meta["bytes"] <= 16 * 1024 * 1024
                    or not isinstance(meta["sha256"], str)
                    or not re.fullmatch(r"[0-9a-f]{64}", meta["sha256"])):
                return
            expected = {**spec, **meta}
            if ("bytes" in spec and spec["bytes"] != meta["bytes"]) or (
                "sha256" in spec and spec["sha256"] != meta["sha256"]
            ):
                return
            raw = self._valid_file(cached, expected)
            if raw is None:
                return
            self._write(target, raw)
            if "bytes" not in spec:
                with self.lock:
                    self.total_bytes += meta["bytes"]
            spec.update(meta)
        except (OSError, ValueError, TypeError):
            return

    def _cache_has_room(self, cached, record, size):
        """缓存写入受总体积限制；不为腾空间删除未知内容。"""
        base = self.root / ".download-cache-v1"
        used = 0
        try:
            for version in base.iterdir():
                if version.is_symlink() or not version.is_dir():
                    continue
                if hasattr(version, "is_junction") and version.is_junction():
                    continue
                for group in version.iterdir():
                    if group.is_symlink() or not group.is_dir():
                        continue
                    if hasattr(group, "is_junction") and group.is_junction():
                        continue
                    for item in group.iterdir():
                        if not item.is_symlink() and item.is_file():
                            used += item.stat().st_size
            for replaced in (cached, record):
                if not replaced.is_symlink() and replaced.is_file():
                    used -= replaced.stat().st_size
            return used + size + 1024 <= _DOWNLOAD_CACHE_LIMIT
        except OSError:
            return False

    def _remember_download(self, source, cache_key, group, spec):
        """只保存已完整校验的文件，写入失败不影响当前更新。"""
        try:
            directory = self._cache_directory(cache_key, group, create=True)
            raw = self._valid_file(source, spec)
            if raw is None:
                return
            cached = directory / spec["filename"]
            record = cached.with_name(cached.name + ".record")
            if not self._cache_has_room(cached, record, len(raw)):
                return
            self._write(cached, raw)
            self._write(record, json.dumps({"bytes": len(raw), "sha256": spec["sha256"]}).encode())
        except OSError:
            # 磁盘空间不足等情况下仍沿用原有下载流程。
            return

    @staticmethod
    def _check_spec(spec, *, complete=False):
        name, url = spec["filename"], spec["url"]
        validate_url(url)
        if (
            not re.fullmatch(r"[A-Za-z0-9_.-]+\.json", name)
            or (
                "bytes" in spec
                and (type(spec["bytes"]) is not int or not 0 < spec["bytes"] <= 16 * 1024 * 1024)
            )
            or ("sha256" in spec and not re.fullmatch(r"[0-9a-f]{64}", spec["sha256"]))
            or (
                "upstream_md5" in spec and not re.fullmatch(r"[0-9a-f]{6,32}", spec["upstream_md5"])
            )
            or (complete and ("sha256" not in spec or "bytes" not in spec))
            or (
                "sha256" not in spec
                and "upstream_md5" not in spec
                and url
                not in {
                    "https://api.atlasacademy.io/repo/CN/master/mstGacha.json",
                    "https://api.atlasacademy.io/repo/CN/master/mstShop.json",
                    "https://api.atlasacademy.io/repo/JP/master/mstGacha.json",
                    "https://api.atlasacademy.io/repo/JP/master/mstShop.json",
                }
            )
        ):
            raise ExportError("RESOURCE_MANIFEST_INVALID")

    @staticmethod
    def _matches(raw, spec):
        return (
            ("bytes" not in spec or len(raw) == spec["bytes"])
            and ("sha256" not in spec or hashlib.sha256(raw).hexdigest() == spec["sha256"])
            and (
                "upstream_md5" not in spec
                or hashlib.md5(raw, usedforsecurity=False)
                .hexdigest()
                .startswith(spec["upstream_md5"])
            )
        )

    def _valid_file(self, path, spec):
        if path.is_symlink():
            raise ExportError("RESOURCE_PATH_INVALID")
        if not path.is_file() or "bytes" not in spec or path.stat().st_size != spec["bytes"]:
            return None
        raw = path.read_bytes()
        return raw if self._matches(raw, spec) else None

    @staticmethod
    def _write(path, raw):
        temp = path.with_name(path.name + ".partial")
        if path.is_symlink() or temp.is_symlink():
            raise ExportError("RESOURCE_PATH_INVALID")
        with temp.open("wb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
