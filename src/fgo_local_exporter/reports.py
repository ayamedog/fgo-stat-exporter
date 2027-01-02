"""装配独立统计引擎、报告模板和助战组件；完整图片由本机浏览器引擎生成。"""

import asyncio
import hashlib
import importlib.util
import json
import re
import secrets
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path

from fgo_local_exporter.errors import ExportError

__all__ = ["ReportBuilder", "ReportDocument", "shared_report_revision"]


def _register_banners(data, classic, specs):
    """登记的只是当前绘图资源。缺少原始图号的池按池号取图。"""
    from fgo_stat_core.infrastructure.public_download import banner_info, reference_banners
    from fgo_stat_core.infrastructure.report_assets import AssetSpec

    region = data["region"]
    prefix = {"JP": "jp-", "TW": "tw-"}.get(region, "")
    labels = {}

    def register(gid, iid):
        kind, url = banner_info(region, gid, iid)
        filename = f"banner-{prefix}image-{iid}.png" if iid else f"banner-{gid}.png"
        if kind == "reserved":
            specs.pop(filename, None)
        elif url:
            if iid:
                url = f"https://static.atlasacademy.io/{region}/SummonBanners/img_summon_{iid}.png"
            specs[filename] = AssetSpec(filename, url)
            labels[filename] = kind
        return kind

    summon = data.get("summon") or {}
    for group in ("top", "year_top", "recent_bags"):
        for p in summon.get(group) or ():
            register(p["id"], p.get("image_id"))
    gachas = (classic.get("gachas") or {}).get("value") or {}
    for group in ("selected_pool_year", "all_time"):
        for p in (gachas.get(group) or ())[:3]:
            kind = register(p["gacha_id"], p.get("banner_image_id"))
            if kind:
                p["banner_kind"] = kind
    # 日程参考按公开活动名登记，不加入排行榜，不在启动时预下载。
    for name, url in reference_banners(region).items():
        specs[name] = AssetSpec(name, url)
    return labels


def shared_report_revision(source):
    root = source / "fgo_stat_core"
    if not root.is_dir():
        spec = importlib.util.find_spec("fgo_stat_core")
        if spec is None or spec.origin is None:
            raise ExportError("REPORT_NOT_CONFIGURED")
        root = Path(spec.origin).parent
    files = {
        path
        for path in root.rglob("*")
        if path.is_file() and path.suffix in {".py", ".html", ".json"}
    }
    digest = hashlib.sha256()
    for path in sorted(files):
        digest.update(path.relative_to(root).as_posix().encode())
        digest.update(path.read_bytes())
    return digest.hexdigest()[:16]


@dataclass(repr=False)
class ReportDocument:
    html: str
    assets: dict[str, bytes] = field(repr=False)
    data: dict = field(repr=False)
    revision: str
    image_warning: str = ""

    @property
    def byte_size(self):
        return (
            len(self.html.encode())
            + sum(map(len, self.assets.values()))
            + len(json.dumps(self.data, ensure_ascii=False).encode())
        )


class ReportBuilder:
    """只调用共享报告模块，不包含独立的公式或报告模板副本。"""

    def __init__(self, config):
        self.config = config
        for name in ("engine_source", "data_dir", "atlas_dir", "asset_dir"):
            if getattr(config, name) is None:
                raise ExportError("REPORT_NOT_CONFIGURED")
        root = config.engine_source.resolve()
        if (root / "fgo_stat_core/infrastructure/report_ui/builder.py").is_file() and str(
            root
        ) not in sys.path:
            sys.path.insert(0, str(root))
        if importlib.util.find_spec("fgo_stat_core") is None:
            raise ExportError("REPORT_NOT_CONFIGURED")
        self._master = {}
        self._career_costs = None
        self._master_lock = threading.Lock()
        self._revision = self.revision()

    def revision(self):
        digest = hashlib.sha256()
        digest.update(shared_report_revision(self.config.engine_source).encode())
        for directory in (self.config.data_dir, self.config.atlas_dir, self.config.atlas_jp_dir):
            if directory is None:
                continue
            digest.update((directory / "SOURCE_MANIFEST.json").read_bytes())
        return digest.hexdigest()[:16]

    def _taiwan(self, additions=None):
        from fgo_local_exporter.pickup_updates import pickup_index

        if not additions and (store := getattr(self, "pickup_store", None)):
            _, additions = store.taiwan.snapshot()
        return pickup_index("TW", additions)

    def master(self, region="CN", *, tw_index=None):
        from fgo_stat_core.infrastructure.report_master import load_report_master

        with self._master_lock:
            if region == "TW":
                table = tw_index or self._taiwan()
                if table is not getattr(self, "_tw_index", None):
                    self._master[region] = load_report_master(
                        self.config.data_dir, self.config.data_dir, region="TW", tw_index=table
                    )
                    self._tw_index = table
                return self._master[region]
            if region not in self._master:
                directory = self.config.atlas_jp_dir if region == "JP" else self.config.atlas_dir
                if directory is None:
                    raise ExportError("REPORT_REGION_NOT_CONFIGURED")
                self._master[region] = load_report_master(
                    self.config.data_dir, directory, region=region
                )
            return self._master[region]

    def career_costs(self):
        from fgo_stat_core.infrastructure.career_costs import load_career_costs

        with self._master_lock:
            if self._career_costs is None:
                self._career_costs = load_career_costs(self.config.data_dir)
            return self._career_costs

    def career_data(self, raw):
        from fgo_stat_core.features.capture_import.parser import parse_capture
        from fgo_stat_core.features.report.calculator import build_report
        from fgo_stat_core.features.report.career import build_career
        from fgo_stat_core.infrastructure.career_assets import career_asset_specs
        from fgo_stat_core.infrastructure.report_assets import plan_report_assets

        try:
            if self.revision() != self._revision:
                raise ExportError("REPORT_ENGINE_RESTART_REQUIRED")
            snapshot = parse_capture(
                raw, secrets.token_bytes(32), report_fields=True, allow_jp=True, allow_tw=True
            )
            master = self.master(snapshot.region)
            report = build_report(
                snapshot,
                master,
                generated_at=int(time.time()),
                show_friend_code=False,
                show_support=True,
            )
            data = build_career(
                snapshot, master, report, self.career_costs(), include_supports=True
            )
            specs = career_asset_specs(
                self.config.data_dir,
                data,
                **({"tw_gachas": master.gachas} if snapshot.region == "TW" else {}),
            )
            classic_specs = plan_report_assets(
                report, self.config.data_dir, native_support=False
            )
            spec_map: dict = {spec.filename: spec for spec in specs}
            for cspec in classic_specs:
                spec_map.setdefault(cspec.filename, cspec)
            if (
                self.config.native_ui_dir is not None
                and report.finale_raid
                and report.finale_raid.value
            ):
                for pillar in report.finale_raid.value.pillars:
                    key = f"class-{pillar.class_id}.png"
                    local_icon = self.config.native_ui_dir / f"native/class3_{pillar.class_id}.png"
                    if local_icon.is_file() and not local_icon.is_symlink():
                        spec_map[key] = local_icon
            data["classic_report"] = report.model_dump(mode="json")
            labels = _register_banners(data, data["classic_report"], spec_map)
            data["assets"] = {
                name: {
                    "url": f"/api/career/asset/{name}",
                    **({"banner_kind": labels[name]} if name in labels else {}),
                }
                for name in spec_map
            }
            grand_png = b""
            if (
                self.config.native_ui_dir is not None
                and report.grand_supports
                and report.grand_supports.value
            ):
                try:
                    from fgo_stat_core.infrastructure.native_support_render import (
                        render_native_blocks,
                    )

                    grand_report = report.model_copy(update={"supports": None})
                    grand_specs = [
                        spec
                        for spec in plan_report_assets(
                            grand_report, self.config.data_dir, native_support=True
                        )
                        if spec.filename.startswith(("narrow-", "equip-"))
                    ]
                    if grand_specs:
                        asyncio.run(
                            _prepare_images(
                                grand_specs,
                                self.config.asset_dir,
                                threading.Event(),
                                lambda *_a: None,
                                timeout=20,
                            )
                        )
                    _, native_assets = render_native_blocks(
                        grand_report,
                        self.config.asset_dir,
                        self.config.native_ui_dir,
                        **(
                            {"header_font": self.config.header_font}
                            if self.config.header_font
                            else {}
                        ),
                        **(
                            {"regular_font": self.config.regular_font}
                            if self.config.regular_font
                            else {}
                        ),
                    )
                    if native_assets:
                        grand_png = next(iter(native_assets.values()))
                        data["grand_panel_url"] = "/api/career/grand-panel.png"
                except Exception:
                    grand_png = b""
            return data, spec_map, grand_png
        except ExportError:
            raise
        except Exception as error:
            code = getattr(error, "code", "")
            if isinstance(code, str) and (
                code.startswith(("STAT_FIELD_", "MASTER_"))
                or code in {"REPORT_DATA_INVALID", "REPORT_INPUT_LIMIT"}
            ):
                raise ExportError(code) from None
            raise ExportError("REPORT_BUILD_FAILED") from None

    def career_asset(self, spec):
        if isinstance(spec, Path):
            if (
                self.config.native_ui_dir is None
                or spec.is_symlink()
                or not spec.is_file()
                or self.config.native_ui_dir.resolve() not in spec.resolve().parents
            ):
                raise ExportError("REPORT_IMAGE_MISSING")
            return spec.read_bytes()
        from fgo_stat_core.infrastructure.public_download import PublicImageDownloader
        from fgo_stat_core.infrastructure.report_assets import fetch_report_assets

        path = self.config.asset_dir / spec.filename
        if path.is_symlink() or path.resolve().parent != self.config.asset_dir.resolve():
            raise ExportError("REPORT_RESOURCE_INVALID")
        if not path.is_file() or spec.filename.startswith("banner-"):
            async def prepare():
                async with asyncio.timeout(15), PublicImageDownloader(timeout=12) as source:
                    await fetch_report_assets(
                        (spec,), self.config.asset_dir, source, repair_cache=True
                    )

            try:
                asyncio.run(prepare())
            except Exception:
                raise ExportError("REPORT_IMAGE_MISSING") from None
        if not path.is_file() or path.stat().st_size > 4 * 1024 * 1024:
            raise ExportError("REPORT_IMAGE_MISSING")
        return path.read_bytes()

    def classic_support_panels(self, raw):
        """使用共享原生游戏风助战渲染器生成经典统计图所需的全部助战面板 PNG。"""
        from fgo_stat_core.features.capture_import.parser import parse_capture
        from fgo_stat_core.features.report.calculator import build_report
        from fgo_stat_core.infrastructure.native_support_adapter import native_panels
        from fgo_stat_core.infrastructure.native_support_render import render_native_blocks
        from fgo_stat_core.infrastructure.report_assets import plan_report_assets

        if self.config.native_ui_dir is None:
            return []
        if self.revision() != self._revision:
            raise ExportError("REPORT_ENGINE_RESTART_REQUIRED")
        snapshot = parse_capture(
            raw, secrets.token_bytes(32), report_fields=True, allow_jp=True, allow_tw=True
        )
        master = self.master(snapshot.region)
        report = build_report(
            snapshot,
            master,
            generated_at=int(time.time()),
            show_friend_code=False,
            show_support=True,
        )
        panels_meta = native_panels(report)
        if not panels_meta:
            return []
        sup_specs = [
            spec
            for spec in plan_report_assets(report, self.config.data_dir, native_support=True)
            if spec.filename.startswith(("narrow-", "equip-"))
        ]
        if sup_specs:
            asyncio.run(
                _prepare_images(
                    sup_specs,
                    self.config.asset_dir,
                    threading.Event(),
                    lambda *_a: None,
                    timeout=35,
                )
            )
        _, native_assets = render_native_blocks(
            report,
            self.config.asset_dir,
            self.config.native_ui_dir,
            **({"header_font": self.config.header_font} if self.config.header_font else {}),
            **({"regular_font": self.config.regular_font} if self.config.regular_font else {}),
        )
        result = []
        for idx, panel in enumerate(panels_meta):
            title = "冠位助战" if panel.card == "grand" else panel.title.split(" · ", 1)[0]
            uri = f"report-native:{idx}-both.png"
            png_bytes = native_assets.get(uri)
            if png_bytes:
                result.append((title, png_bytes))
        return result

    def gacha_draws(self, raw, *, additions=None):
        from datetime import datetime
        from zoneinfo import ZoneInfo

        from fgo_stat_core.features.capture_import.parser import parse_capture
        from fgo_stat_core.features.report.gacha_records import (
            build_gacha_history,
            exchange_matches,
            lucky_bag_matches,
            lucky_bag_reviews,
            taiwan_draw_index,
        )
        from fgo_stat_core.infrastructure.public_download import banner_info

        try:
            if self.revision() != self._revision:
                raise ExportError("REPORT_ENGINE_RESTART_REQUIRED")
            snapshot = parse_capture(
                raw,
                secrets.token_bytes(32),
                report_fields=True,
                allow_jp=True,
                allow_tw=True,
                projected_bags=True,
            )
            from fgo_local_exporter.pickup_updates import pickup_index

            if snapshot.region == "TW":
                index = self._taiwan(additions)
                master = self.master("TW", tw_index=index)
            else:
                master = self.master(snapshot.region)
                index = pickup_index(snapshot.region, additions)
            history = build_gacha_history(snapshot, master, index=index)
        except ExportError:
            raise
        except Exception as error:
            code = getattr(error, "code", "")
            if isinstance(code, str) and (
                code.startswith(("STAT_FIELD_", "MASTER_"))
                or code in {"DETAILS_LIMIT", "DETAILS_DATA_INVALID"}
            ):
                raise ExportError(code) from None
            raise ExportError("DETAILS_DATA_INVALID") from None
        tz = ZoneInfo(
            {"JP": "Asia/Tokyo", "TW": "Asia/Taipei", "CN": "Asia/Shanghai"}[snapshot.region]
        )
        as_of_year = datetime.fromtimestamp(snapshot.captured_at, tz).year
        games = snapshot.tables.get("userGame", ())
        master_name = games[0]["name"] if games and isinstance(games[0].get("name"), str) else ""
        has_collection = "userSvtCollection" in snapshot.tables
        held_np = {}
        for tbl in ("userSvt", "userSvtStorage"):
            for card in snapshot.tables.get(tbl, ()):
                sid = card.get("svtId")
                if type(sid) is not int or sid <= 0:
                    continue
                td = card.get("treasureDeviceLv1")
                held_np[sid] = held_np.get(sid, 0) + (td if type(td) is int and td > 0 else 1)
        copies = {}
        for row in snapshot.tables.get("userSvtCollection", ()):
            sid = row.get("svtId")
            if type(sid) is not int or sid <= 0:
                continue
            held = held_np.get(sid, 0)
            if row.get("status") != 2:
                copies[sid] = held
                continue
            cands = [1, held]
            for key in ("totalGetNum", "getNum", "treasureDeviceLv1"):
                val = row.get(key)
                if type(val) is int and val > 0:
                    cands.append(val)
            copies[sid] = max(cands)
        for sid, held in held_np.items():
            if held > copies.get(sid, 0):
                copies[sid] = held
        servants = {
            str(sid): {
                "name": svt.name,
                "class_id": svt.class_id or 0,
                "limited": bool(svt.obtains and "limited" in svt.obtains),
                "story": bool(svt.obtains and "story" in svt.obtains),
                "pending": svt.obtains is None,
                "copies": copies.get(sid, 0) if has_collection else None,
            }
            for sid, svt in master.servants.items()
            if svt.rarity == 5 and svt.playable and (snapshot.region != "TW" or svt.released)
        }
        # 新五星可能先于主字典出现在独立归属表。只取本区已验证的五星及账号实际持有数。
        for key, info in index["svts"].items():
            if key not in servants and int(key) not in master.servants:
                servants[key] = {
                    "name": info[5] or info[2],
                    "class_id": info[1],
                    "limited": bool(info[3]),
                    "story": bool(info[4]),
                    "pending": not (info[3] or info[4] or info[5]),
                    "copies": copies.get(int(key), 0) if has_collection else None,
                }
            elif key in servants:
                servants[key]["limited"] |= bool(info[3])
                servants[key]["story"] |= bool(info[4])
                if info[3] or info[4]:
                    servants[key]["pending"] = False
        bag_hits = lucky_bag_matches(snapshot, history, servants, rosters=index["bags"])
        exchanges = exchange_matches(snapshot, master, copies, bag_hits)
        bag_reviews = lucky_bag_reviews(
            snapshot, history, servants, index["bags"], bag_hits, exchanges
        )
        for sid, sources in exchanges.items():
            if str(sid) in servants:
                servants[str(sid)]["exchanges"] = sources
        for row in snapshot.tables.get("userSvtCollection", ()):
            key = str(row["svtId"])
            if key in servants and "pickupCopies" in row:
                servants[key]["pickup"] = {
                    "copies": row["pickupCopies"], "pools": list(row["pickupPoolIds"]),
                }
        # 仅在本区目录缺少该池时传出早期记录分钟，不把它当作开池时间。
        first_seen = {
            row["gachaId"]: row["createdAt"] - row["createdAt"] % 60
            for row in snapshot.tables.get("userGacha", ())
            if 1438100000 <= row.get("createdAt", 0) < (
                snapshot.captured_at + 1 if snapshot.region == "TW" else 1546300800
            )
        }
        records = [
            {
                "id": r.gacha_id,
                "name": r.name,
                "kind": r.kind,
                "pulls": r.pulls,
                **({"bag_matches": bag_hits[r.gacha_id]} if r.gacha_id in bag_hits else {}),
                **bag_reviews.get(r.gacha_id, {}),
                "opened_at": r.opened_at,
                "closed_at": r.closed_at,
                "image_id": r.image_id,
                "banner_kind": banner_info(history.region, r.gacha_id, r.image_id)[0],
                **(
                    {"recorded_at": first_seen[r.gacha_id]}
                    if r.opened_at is None and r.gacha_id in first_seen else {}
                ),
            }
            for r in history.records
        ]
        return {
            "region": history.region,
            "as_of_year": as_of_year,
            "captured_at": history.captured_at,
            "master_name": master_name,
            "available": history.available,
            "records": records,
            "servants": servants,
            **(
                {"tw_index": taiwan_draw_index(index, history, first_seen)}
                if history.region == "TW"
                else {}
            ),
        }

    def gacha_face_image(self, svt_id):
        from fgo_stat_core.infrastructure.public_download import PublicImageDownloader
        from fgo_stat_core.infrastructure.report_assets import AssetSpec, fetch_report_assets

        name = f"face-{svt_id}.png"
        path = self.config.asset_dir / name
        if path.is_symlink() or path.resolve().parent != self.config.asset_dir.resolve():
            raise ExportError("REPORT_RESOURCE_INVALID")
        if not path.is_file():
            spec = AssetSpec(
                name,
                f"https://static.atlasacademy.io/JP/Faces/f_{svt_id}0.png",
            )

            async def prepare():
                async with asyncio.timeout(15), PublicImageDownloader(timeout=12) as source:
                    await fetch_report_assets((spec,), self.config.asset_dir, source)

            try:
                asyncio.run(prepare())
            except Exception:
                raise ExportError("DETAILS_IMAGE_UNAVAILABLE") from None
        if not path.is_file() or path.stat().st_size > 2 * 1024 * 1024:
            raise ExportError("DETAILS_IMAGE_UNAVAILABLE")
        return path.read_bytes()

    def gacha_history(self, raw, *, additions=None):
        from fgo_local_exporter.pickup_updates import pickup_index
        from fgo_stat_core.features.capture_import.parser import parse_capture
        from fgo_stat_core.features.report.gacha_records import build_gacha_history

        try:
            if self.revision() != self._revision:
                raise ExportError("REPORT_ENGINE_RESTART_REQUIRED")
            snapshot = parse_capture(
                raw, secrets.token_bytes(32), report_fields=True, allow_jp=True, allow_tw=True
            )
            if snapshot.region == "TW":
                index = self._taiwan(additions)
                return build_gacha_history(snapshot, self.master("TW", tw_index=index), index=index)
            return build_gacha_history(
                snapshot, self.master(snapshot.region),
                index=pickup_index(snapshot.region, additions),
            )
        except ExportError:
            raise
        except Exception as error:
            code = getattr(error, "code", "")
            if isinstance(code, str) and (
                code.startswith(("STAT_FIELD_", "MASTER_"))
                or code in {"DETAILS_LIMIT", "DETAILS_DATA_INVALID"}
            ):
                raise ExportError(code) from None
            raise ExportError("DETAILS_DATA_INVALID") from None

    def gacha_image(self, details, gacha_id):
        from fgo_stat_core.infrastructure.public_download import PublicImageDownloader
        from fgo_stat_core.infrastructure.report_assets import AssetSpec, fetch_report_assets

        record = next((row for row in details.records if row.gacha_id == gacha_id), None)
        from fgo_stat_core.infrastructure.public_download import banner_info

        if record is None:
            raise ExportError("DETAILS_IMAGE_UNAVAILABLE")
        kind, cover = banner_info(details.region, gacha_id, record.image_id)
        if kind == "reserved" or (not record.image_id and not cover):
            raise ExportError("DETAILS_IMAGE_UNAVAILABLE")
        prefix = {"JP": "jp-", "TW": "tw-"}.get(details.region, "")
        name = (f"banner-{prefix}image-{record.image_id}.png" if record.image_id
                else f"banner-{gacha_id}.png")
        url = cover if not record.image_id else (
            f"https://static.atlasacademy.io/{details.region}/SummonBanners/"
            f"img_summon_{record.image_id}.png"
        )
        spec = AssetSpec(name, url)

        async def prepare():
            async with asyncio.timeout(15), PublicImageDownloader(timeout=12) as source:
                await fetch_report_assets((spec,), self.config.asset_dir, source, repair_cache=True)

        try:
            asyncio.run(prepare())
            path = self.config.asset_dir / name
            if path.is_symlink() or not path.is_file():
                raise ExportError("DETAILS_IMAGE_UNAVAILABLE")
            return path.read_bytes()
        except Exception:
            raise ExportError("DETAILS_IMAGE_UNAVAILABLE") from None

    def render(self, raw, options, cancelled, *, progress=None):
        def checkpoint(stage, completed=0, total=0):
            if cancelled.is_set():
                raise ExportError("CANCELLED")
            if progress is not None:
                progress(stage, completed, total)

        try:
            checkpoint("parsing")
            if self.revision() != self._revision:
                raise ExportError("REPORT_ENGINE_RESTART_REQUIRED")
            from fgo_stat_core.features.capture_import.parser import parse_capture
            from fgo_stat_core.features.report.calculator import build_report
            from fgo_stat_core.infrastructure.report_assets import (
                plan_report_assets,
            )
            from fgo_stat_core.infrastructure.report_ui.builder import build

            if cancelled.is_set():
                raise ExportError("CANCELLED")
            snapshot = parse_capture(
                raw, secrets.token_bytes(32), report_fields=True, allow_jp=True, allow_tw=True
            )
            master = self.master(snapshot.region)
            checkpoint("calculating")
            report = build_report(
                snapshot,
                master,
                generated_at=int(time.time()),
                show_friend_code=options["friend"],
                show_support=options["support"],
            )
            specs = plan_report_assets(
                report, self.config.data_dir, native_support=options["support"]
            )
            image_counts = asyncio.run(
                _prepare_images(specs, self.config.asset_dir, cancelled, checkpoint)
            )
            support_html, native_assets = None, {}
            native_ready = _native_images_ready(report, self.config.asset_dir)
            missing_images = bool(image_counts["missing"] or not native_ready)
            if options["support"] and self.config.native_ui_dir is not None and native_ready:
                from fgo_stat_core.infrastructure.native_support_render import render_native_blocks

                support_html, native_assets = render_native_blocks(
                    report,
                    self.config.asset_dir,
                    self.config.native_ui_dir,
                    **({"header_font": self.config.header_font} if self.config.header_font else {}),
                    **(
                        {"regular_font": self.config.regular_font}
                        if self.config.regular_font
                        else {}
                    ),
                    progress=lambda completed, total: checkpoint("support", completed, total),
                    cancelled=cancelled.is_set,
                )
            checkpoint("layout")
            data = report.model_dump(mode="json")
            raid_icons = set()
            if report.finale_raid and report.finale_raid.value:
                from fgo_stat_core.infrastructure.native_support_render import raid_icon

                for pillar in report.finale_raid.value.pillars:
                    icon = raid_icon(self.config.native_ui_dir, pillar.class_id)
                    if icon:
                        name = f"report-native:raid-{pillar.class_id}.png"
                        native_assets[name] = icon
                        raid_icons.add(name)
            source = build(
                data, asset_dir=self.config.asset_dir, support_html=support_html,
                raid_icons=raid_icons,
            )
            # 只调整固定标题，角色名和计算结果保持统计引擎的输出。
            # fmt: off
            labels = {
                '<title>FGO 御主纪念册</title>':
                    '<title>FGO 抓包统计</title>',
                '<h1>御主纪念册</h1>':
                    '<h1>FGO 抓包统计</h1>',
                '<div class="memory-label">CHALDEA / MEMORY FILE</div>':
                    '<div class="memory-label">FGO / CN ACCOUNT STATS</div>',
                '<p class="subtitle">把每一次相遇，收进这一本纪念册。</p>':
                    '<p class="subtitle">基于当前账号数据生成的统计快照。</p>',
                '<span>CHALDEA ARCHIVE</span>':
                    '<span>FGO CN STATS</span>',
                '<span>MEMORY RECORD</span>':
                    '<span>ACCOUNT DATA</span>',
                '<h2>相遇，都留有回响。</h2>':
                    '<h2>账号数据概览</h2>',
                '<span>MEMORY PIECE / 01</span> THE JOURNEY CONTINUES':
                    '<span>ACCOUNT / 01</span> FGO CN STATISTICS',
                '<span class="photo-tab">MY CHALDEA</span>':
                    '<span class="photo-tab">角色信息</span>',
                '<span>MY FAVORITE</span>':
                    '<span>角色展示</span>',
                '<div class="hero-empty">✦<br>待写入的回忆</div>':
                    '<div class="hero-empty">✦<br>未提供单推从者</div>',
            }
            # fmt: on

            for old, new in labels.items():
                source = source.replace(old, new)
            if snapshot.region in ("JP", "TW"):
                source = source.replace("FGO CN ", f"FGO {snapshot.region} ").replace(
                    "FGO / CN ", f"FGO / {snapshot.region} "
                )
            # 仅通过本机会话接口提供当前报告白名单内的图片。
            source = source.replace(
                'src="' + self.config.asset_dir.resolve().as_uri() + "/", 'src="assets/'
            )
            source, placeholders = _missing_image_tags(source, self.config.asset_dir)
            missing_images |= bool(placeholders)
            assets = {}
            for name in set(re.findall(r'(?:src|href)="assets/([a-z0-9-]+\.png)"', source)):
                path = self.config.asset_dir / name
                if path.is_symlink() or path.resolve().parent != self.config.asset_dir.resolve():
                    raise ExportError("REPORT_RESOURCE_INVALID")
                if not path.is_file() or path.stat().st_size > 4 * 1024 * 1024:
                    raise ExportError("REPORT_IMAGE_MISSING")
                payload = path.read_bytes()
                key = hashlib.sha256(payload).hexdigest()[:24] + ".png"
                assets[key] = payload
                source = source.replace('"assets/' + name + '"', '"ASSET_BASE/' + key + '"')
            for name, payload in native_assets.items():
                key = hashlib.sha256(payload).hexdigest()[:24] + ".png"
                assets[key] = payload
                source = source.replace('"' + name + '"', '"ASSET_BASE/' + key + '"')
            if re.search(
                r"""(?:src|href)=["'](?:file:|https?:|//|report-native:|assets/)""", source
            ):
                raise ExportError("REPORT_RESOURCE_INVALID")
            if len(assets) > 256 or sum(map(len, assets.values())) > 48 * 1024 * 1024:
                raise ExportError("REPORT_RESOURCE_LIMIT")
            if cancelled.is_set():
                raise ExportError("CANCELLED")
            return ReportDocument(
                source,
                assets,
                data,
                self._revision,
                "REPORT_IMAGES_PARTIAL" if missing_images else "",
            )
        except ExportError:
            raise
        except Exception as error:
            code = getattr(error, "code", "REPORT_BUILD_FAILED")
            allowed = {
                "REPORT_IMAGE_MISSING",
                "REPORT_DATA_INVALID",
                "MASTER_DATA_INVALID",
                "MASTER_REGION_MISMATCH",
                "MASTER_MANIFEST_INCOMPLETE",
                "MASTER_HASH_MISMATCH",
                "MASTER_FILE_INVALID",
                "REPORT_NATIVE_FONT_MISSING",
                "REPORT_FONT_CONFIG_INVALID",
                "REPORT_ASSET_CACHE_INVALID",
                "REPORT_ASSET_LIMIT",
                "REPORT_ASSET_PATH_INVALID",
                "FIELD_VALUE_INVALID",
                "FIELD_TYPE_INVALID",
                "REQUIRED_FIELD_MISSING",
            }
            if isinstance(code, str) and (code in allowed or code.startswith("STAT_FIELD_")):
                raise ExportError(code) from None
            raise ExportError("REPORT_BUILD_FAILED") from None


async def _prepare_images(specs, cache, cancelled, progress, *, timeout=60):
    """整批图片共用等待上限，清除会话时终止尚未完成的下载。"""
    from fgo_stat_core.infrastructure.public_download import PublicImageDownloader
    from fgo_stat_core.infrastructure.report_assets import fetch_report_assets

    if len(specs) > 256:
        raise ExportError("REPORT_ASSET_LIMIT")
    present = sum(_cached_image(spec, cache) for spec in specs)
    completed = present
    progress("images", completed, len(specs))
    source = PublicImageDownloader(timeout=15)

    class Downloader:
        async def fetch(self, url):
            nonlocal completed
            try:
                return await source.fetch(url)
            finally:
                completed = min(completed + 1, len(specs))
                progress("images", completed, len(specs))

    async def cancellation():
        while not cancelled.is_set():
            await asyncio.sleep(0.1)

    async def prepare():
        async with source:
            return await fetch_report_assets(specs, cache, Downloader(), repair_cache=True)

    downloads = asyncio.create_task(prepare())
    cancellation_task = asyncio.create_task(cancellation())
    try:
        done, _ = await asyncio.wait(
            {downloads, cancellation_task}, timeout=timeout, return_when=asyncio.FIRST_COMPLETED
        )
        if cancelled.is_set():
            raise ExportError("CANCELLED")
        if downloads in done:
            return await downloads
    finally:
        for task in (downloads, cancellation_task):
            if not task.done():
                task.cancel()
        await asyncio.gather(downloads, cancellation_task, return_exceptions=True)
    # 等待上限只结束图片下载，已知统计仍可生成；后续重试补齐缺图。
    available = sum(_cached_image(spec, cache) for spec in specs)
    return {
        "available": available,
        "missing": len(specs) - available,
        "downloaded": max(0, available - present),
    }


def _cached_image(spec, cache):
    """只核验受控公开缓存；清理不完整记录，避免把残留文件当成已下载。"""
    from fgo_stat_core.contracts.models import CaptureError
    from fgo_stat_core.infrastructure.report_assets import _validate_png

    path, stamp = cache / spec.filename, cache / (spec.filename + ".sha256")
    if cache.is_symlink() or path.is_symlink() or stamp.is_symlink():
        raise ExportError("REPORT_ASSET_PATH_INVALID")
    if not path.exists() and not stamp.exists():
        return False
    try:
        if path.stat().st_size > 4 * 1024 * 1024 or stamp.stat().st_size > 256:
            raise ValueError
        raw = path.read_bytes()
        expected = (
            hashlib.sha256(spec.url.encode()).hexdigest() + ":" + hashlib.sha256(raw).hexdigest()
        )
        if stamp.read_text() != expected:
            raise ValueError
        _validate_png(raw, spec.transparent)
        return True
    except (CaptureError, OSError, UnicodeError, ValueError):
        path.unlink(missing_ok=True)
        stamp.unlink(missing_ok=True)
        return False


def _native_images_ready(report, cache):
    """缺少助战立绘时保留标准文字布局，不让一张公开图阻断整份统计。"""
    from fgo_stat_core.infrastructure.native_support_adapter import native_panels

    for panel in native_panels(report):
        for slot in panel.slots:
            if slot["state"] != "ready":
                continue
            if not (cache / f"narrow-{slot['servant_id']}.png").is_file():
                return False
            for equipment in slot["equipment"]:
                if (
                    equipment["state"] == "ready"
                    and not (cache / f"equip-{equipment['id']}.png").is_file()
                ):
                    return False
    return True


def _missing_image_tags(source, cache):
    """固定图片引用缺失时显示缺图提示，仍拒绝越界和符号链接。"""
    missing = 0

    def replace(match):
        nonlocal missing
        path = cache / match[1]
        if path.is_symlink() or path.resolve().parent != cache.resolve():
            raise ExportError("REPORT_RESOURCE_INVALID")
        if path.is_file():
            return match[0]
        missing += 1
        classes = re.search(r'\bclass="([A-Za-z0-9 _-]*)"', match[0])
        style = re.search(r'\bstyle="([^"]*)"', match[0])
        attributes = ' class="image-missing' + (" " + classes[1] if classes else "") + '"'
        if style:
            attributes += ' style="' + style[1] + '"'
        return "<span" + attributes + ' role="img" aria-label="图片未下载">缺图</span>'

    source = re.sub(r'<img\b[^>]*\bsrc="assets/([a-z0-9-]+\.png)"[^>]*>', replace, source)
    return source, missing
