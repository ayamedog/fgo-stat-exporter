"""双区召唤归属表。仅在资源检查时读取自有静态数据，查询时只交付内置表的差量。"""

from __future__ import annotations

import hashlib
import json
import os
import re
import threading
import uuid
from functools import lru_cache
from pathlib import Path

from fgo_local_exporter.errors import ExportError

_BUNDLE = Path(__file__).parent / "ui" / "career"
_REGIONS = ("CN", "JP")
_INDEX_LIMIT = 4 * 1024 * 1024
_MANIFEST_LIMIT = 4096
_BAD_DATA = (ValueError, TypeError, KeyError, OSError, RecursionError, OverflowError)


def _require(value):
    if not value:
        raise ValueError("PICKUP_DATA_INVALID")


def _unique(entries):
    result = dict(entries)
    _require(len(result) == len(entries))
    return result


def _load(raw, limit):
    _require(isinstance(raw, bytes) and 0 < len(raw) <= limit)
    data = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique)
    _require(isinstance(data, dict))
    return data


def _number(value, maximum):
    return type(value) is int and 0 < value <= maximum


def _manifest(raw):
    obj = _load(raw, _MANIFEST_LIMIT)
    _require(set(obj) == {"schema", "revision", "files"} and obj["schema"] == "fgo_pickups.v1")
    _require(_number(obj["revision"], 2**53 - 1))
    _require(isinstance(obj["files"], dict) and set(obj["files"]) == set(_REGIONS))
    for spec in obj["files"].values():
        _require(isinstance(spec, dict) and set(spec) == {"bytes", "sha256", "count"})
        _require(_number(spec["bytes"], _INDEX_LIMIT) and _number(spec["count"], 100_000))
        _require(re.fullmatch("[0-9a-f]{64}", spec["sha256"]))
    return obj


def _matches(raw, spec):
    return len(raw) == spec["bytes"] and hashlib.sha256(raw).hexdigest() == spec["sha256"]


def _text(value):
    return isinstance(value, str) and len(value) <= 512 and len(value.encode("utf-8")) <= 2048


def _table(raw, spec):
    _require(_matches(raw, spec))
    index = _load(raw, _INDEX_LIMIT)
    _require(set(index) == {"pools", "meta", "svts"})
    _require(all(isinstance(section, dict) for section in index.values()))
    pools, meta, svts = index["pools"], index["meta"], index["svts"]
    _require(len(pools) == spec["count"] and pools.keys() == meta.keys())
    for sid, info in svts.items():
        _require(
            re.fullmatch("[1-9][0-9]{0,9}", sid) and isinstance(info, list) and 6 <= len(info) <= 64
        )
        _require(_number(info[0], 100_000) and _number(info[1], 1000))
        _require(all(type(n) is int and n in (0, 1) for n in info[3:5]))
        _require(_text(info[2]) and all(map(_text, info[5:])))
    for gid, row in pools.items():
        _require(
            re.fullmatch("[1-9][0-9]{0,9}", gid) and isinstance(row, list) and 1 <= len(row) <= 513
        )
        code, *ids = row
        _require(_number(code, 11) and all(type(s) is int and str(s) in svts for s in ids))
        _require(len(ids) == len(set(ids)))
        if code in (1, 8):
            _require(len(ids) == 1)
        elif code in (2, 3, 5):
            _require(len(ids) >= 2)
        else:
            _require(not ids)
        _require(isinstance(meta[gid], list) and len(meta[gid]) == 3)
        begin, end, title = meta[gid]
        _require(_number(begin, 32_503_680_000) and _number(end, 32_503_680_000))
        _require(begin <= end and _text(title) and title)
    return index


def _delta(bundle, previous, table):
    # 增量只能新增归属，不得删除历史、偷换区服、截断共同 UP 或改变从者身份。
    for section, rows in previous.items():
        for key, old in rows.items():
            new = table[section][key]
            _require(old == new if section == "pools" else old[:2] == new[:2])
    result = {
        k: {gid: row for gid, row in group.items() if bundle[k].get(gid) != row}
        for k, group in table.items()
    }
    return result if any(result.values()) else None


def _safe(path):
    _require(not path.is_symlink() and not getattr(path, "is_junction", lambda: False)())


def _read(path, limit):
    _safe(path)
    _require(path.is_file() and path.stat().st_size <= limit)
    with path.open("rb") as stream:
        raw = stream.read(limit + 1)
    _require(len(raw) <= limit)
    return raw


@lru_cache(maxsize=2)
def bundled_servants(region):
    """安装版和差量版均可先于主字典收到从者，查询只读本区内置的小表。"""
    _require(region in _REGIONS)
    raw = _read(_BUNDLE / f"gacha-pickups-{region.lower()}.json", _INDEX_LIMIT)
    return _load(raw, _INDEX_LIMIT)["svts"]


def _write(path, raw):
    _safe(path)
    temp = path.with_name(f".{uuid.uuid4().hex}.partial")
    try:
        with temp.open("xb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


class PickupStore:
    def __init__(self, root):
        self.root = Path(root) / "pickups"
        self.lock = threading.Lock()
        self._current = None
        self._delta = {}
        self._status = "bundled"
        for marker in ("active.json", "previous.json"):
            try:
                _safe(self.root)
                path = self.root / marker
                if not path.exists():
                    continue
                manifest = _manifest(_read(path, _MANIFEST_LIMIT))
                delta, _ = self._stage(manifest)
                self._current, self._delta = manifest, delta
                self._status = "cached" if marker == "active.json" else "retained"
                break
            except _BAD_DATA:
                self._status = "retained"

    def state(self):
        with self.lock:
            current = self._current
            return {
                "pickup_version": current["revision"] if current else 0,
                "pickup_status": self._status,
                "pickup_counts": {k: v["count"] for k, v in current["files"].items()}
                if current
                else {},
            }

    def snapshot(self):
        # 内存中只保留相对程序内置版的变化，整组替换后旧查询仍使用同一代数据。
        with self.lock:
            return (self._current["revision"] if self._current else 0), self._delta

    def _stage(self, manifest, fetch=None, stop=None):
        delta, writes = {}, {}
        for reg in _REGIONS:
            spec = manifest["files"][reg]
            name = f"gacha-pickups-{reg.lower()}.json"
            base = _read(_BUNDLE / name, _INDEX_LIMIT)
            bundle = _load(base, _INDEX_LIMIT)
            raw = base
            if not _matches(base, spec):
                blob = self.root / f"{reg}-{spec['sha256']}.json"
                try:
                    raw = _read(blob, spec["bytes"])
                    _require(_matches(raw, spec))
                except _BAD_DATA:
                    if fetch is None:
                        raise
                    _safe(blob)
                    raw = fetch(spec["sha256"][:20] + "/" + name, spec["bytes"], stop=stop)
                    writes[blob] = raw
            table = _table(raw, spec)
            old = self._delta.get(reg)
            previous = {k: {**v, **old[k]} for k, v in bundle.items()} if old else bundle
            additions = _delta(bundle, previous, table)
            if additions:
                delta[reg] = additions
        return delta, writes

    def check(self, fetch, stop):
        try:
            self._check(fetch, stop)
        except ExportError as error:
            if error.code == "CANCELLED":
                raise
            with self.lock:
                self._status = "retained"
        except _BAD_DATA:
            with self.lock:
                self._status = "retained"

    def _check(self, fetch, stop):
        if stop.is_set():
            raise ExportError("CANCELLED")
        raw = fetch("master-latest.json", _MANIFEST_LIMIT, stop=stop)
        new = _manifest(raw)
        prior = self._current
        if prior:
            _require(new == prior or new["revision"] > prior["revision"])
        _safe(self.root)
        delta, writes = self._stage(new, fetch, stop)
        if stop.is_set():
            raise ExportError("CANCELLED")
        self.root.mkdir(exist_ok=True)
        _safe(self.root)
        for path, data in writes.items():
            _write(path, data)
        if prior and new != prior:
            _write(self.root / "previous.json", json.dumps(prior).encode())
        with self.lock:
            if stop.is_set():
                raise ExportError("CANCELLED")
            # 两区所有文件都已通过校验后才一次切换。每次检查也可修复损坏的本地指针。
            marker = self.root / "active.json"
            if new != prior or self._status == "retained" or not marker.exists():
                _write(marker, raw)
            self._delta, self._current = delta, new
            self._status = "updated" if writes or (prior and prior != new) else "current"
        if new != prior:
            self._prune(new, prior)

    def _prune(self, new, prior):
        if not prior:
            return
        keep = {f"{r}-{v['sha256']}.json" for m in (new, prior) for r, v in m["files"].items()}
        try:
            for path in self.root.iterdir():
                if (
                    re.fullmatch(r"(CN|JP)-[0-9a-f]{64}\.json", path.name)
                    and path.name not in keep
                    and not path.is_symlink()
                    and path.is_file()
                ):
                    path.unlink()
        except OSError:
            pass
