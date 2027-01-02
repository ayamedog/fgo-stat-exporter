"""召唤归属表。台服独立发布，旧双区清单保持原样。仅在资源检查时读取自有静态数据，查询时只交付内置表的差量。"""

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


def _manifest(raw, *, taiwan=False, counters=False):
    obj = _load(raw, _MANIFEST_LIMIT)
    formats = ("fgo_pickups.tw.v1",) if taiwan else ("fgo_pickups.v1", "fgo_pickups.v2")
    keys = {"TW"} if taiwan else set(_REGIONS)
    if counters:
        formats, keys = ("fgo_pickups.counters.v1",), {"groups"}
    _require(set(obj) == {"schema", "revision", "files"} and obj["schema"] in formats)
    _require(_number(obj["revision"], 2**53 - 1))
    _require(
        isinstance(obj["files"], dict)
        and set(obj["files"]) == keys
    )
    for spec in obj["files"].values():
        _require(isinstance(spec, dict) and set(spec) == {"bytes", "sha256", "count"})
        _require(_number(spec["bytes"], _INDEX_LIMIT) and _number(spec["count"], 100_000))
        _require(re.fullmatch("[0-9a-f]{64}", spec["sha256"]))
    return obj


def _matches(raw, spec):
    return len(raw) == spec["bytes"] and hashlib.sha256(raw).hexdigest() == spec["sha256"]


def _text(value):
    return isinstance(value, str) and len(value) <= 512 and len(value.encode("utf-8")) <= 2048


def _table(raw, spec, *, legacy=False, taiwan=False):
    _require(_matches(raw, spec))
    index = _load(raw, _INDEX_LIMIT)
    sections = {"pools", "meta", "svts"}
    if taiwan:
        sections.add("tw")
    _require(set(index) == (sections if legacy else sections | {"bags"}))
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
        _require(_number(code, 11) or (taiwan and type(code) is int and code == 0))
        _require(all(type(s) is int and str(s) in svts for s in ids))
        _require(len(ids) == len(set(ids)))
        if code in (1, 8):
            _require(len(ids) == 1)
        elif code in (2, 3, 5):
            _require(len(ids) >= 2)
        else:
            _require(not ids)
        _require(isinstance(meta[gid], list) and len(meta[gid]) == 3)
        begin, end, title = meta[gid]
        if not (taiwan and type(begin) is int and type(end) is int and begin == end == 0):
            _require(_number(begin, 32_503_680_000) and _number(end, 32_503_680_000))
        _require(begin <= end and _text(title) and title)
    if not legacy:
        bags = index["bags"]
        _require(set(bags) == {g for g, row in pools.items() if row == [9]})
        for ids in bags.values():
            _require(isinstance(ids, list) and len(ids) <= 512)
            _require(all(type(s) is int and str(s) in svts for s in ids))
            _require(ids == sorted(set(ids)))
    if taiwan:
        public = index["tw"]
        _require(set(public) == {"gachas", "shops", "released", "reference", "notice", "calendar"})
        calendar = public["calendar"]
        _require(isinstance(calendar, list) and 64 <= len(calendar) <= 2048)
        seen = set()
        for row in calendar:
            _require(isinstance(row, list) and len(row) == 4)
            begin, end, title, notice = row
            _require(
                _number(begin, 32_503_680_000) and _number(end, 32_503_680_000) and begin < end
            )
            _require(_text(title) and title and _text(notice) and notice not in seen)
            _require(re.fullmatch(r"[0-9]{4}(?:\+[0-9]{4})?", notice))
            seen.add(notice)
        _require(isinstance(public["gachas"], dict) and public["gachas"].keys() == pools.keys())
        for gid, entry in public["gachas"].items():
            _require(isinstance(entry, list) and len(entry) == 2)
            kind, image = entry
            _require(type(kind) is int and kind in (1, 3, 5, 7))
            _require(type(image) is int and 0 <= image <= 2**31 - 1)
            _require((kind == 7) == (pools[gid] == [9]) and (kind == 3) == (pools[gid] == [10]))
            _require((0 < meta[gid][0] < meta[gid][1]) or (not meta[gid][0] and not image))
        _require(isinstance(public["shops"], dict) and len(public["shops"]) >= 10000)
        for shop, kind in public["shops"].items():
            _require(re.fullmatch("[0-9]{1,10}", shop) and type(kind) is int and 0 <= kind <= 255)
        for key in ("released", "reference", "notice"):
            values = public[key]
            _require(isinstance(values, list) and all(_number(i, 2**31 - 1) for i in values))
            _require(len(values) == len(set(values)))
            if key != "released":
                _require(all(str(g) in pools for g in values))
        _require(len(public["released"]) >= 3000 and len(pools) >= 2770)
        _require(not set(public["reference"]).intersection(public["notice"]))
    return index


def _delta(bundle, previous, table):
    # 增量只能新增归属，不得删除历史、偷换区服、截断共同 UP 或改变从者身份。
    for section, rows in previous.items():
        for key, old in rows.items():
            new = table[section][key]
            if section == "bags":
                _require(not old or old == new)
            else:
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


@lru_cache(maxsize=3)
def _bundle(region):
    """安装版和差量版均可先于主字典收到从者，查询只读本区内置的小表。"""
    _require(region in (*_REGIONS, "TW"))
    raw = _read(_BUNDLE / f"gacha-pickups-{region.lower()}.json", _INDEX_LIMIT)
    data = _load(raw, _INDEX_LIMIT)
    if region == "TW":
        return _table(raw, {"bytes": len(raw), "count": len(data["pools"]),
                            "sha256": hashlib.sha256(raw).hexdigest()}, taiwan=True)
    for key in ("pools", "meta"):
        data[key] = {gid: data[key][gid] for gid in data["bags"]}
    return data


def bundled_servants(region):
    return _bundle(region)["svts"]


def pickup_index(region, additions):
    base = _bundle(region)
    delta = (additions or {}).get(region, {})
    if region == "TW":
        return delta or base
    return {
        k: {**v, **delta[k]} if delta.get(k) else v
        for k, v in base.items()
    }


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


def _verify_taiwan_history(old, new):
    _require(old["pools"].keys() <= new["pools"].keys())
    _require(old["svts"].keys() <= new["svts"].keys())
    _require(all(new["svts"][sid][:2] == info[:2] for sid, info in old["svts"].items()))
    _require(old["tw"]["shops"].keys() <= new["tw"]["shops"].keys())
    _require(set(old["tw"]["released"]) <= set(new["tw"]["released"]))
    _require(all(r in new["tw"]["calendar"] for r in old["tw"]["calendar"]))
    reference = set(old["tw"]["reference"])
    pending = set(new["tw"]["reference"])
    for key, entry in old["pools"].items():
        _require(old["tw"]["gachas"][key][0] == new["tw"]["gachas"][key][0])
        if old["meta"][key][0]:
            _require(new["meta"][key][0] > 0)
        if entry == [0]:
            continue
        if int(key) in reference and int(key) not in pending:
            _require(new["pools"][key] != [0] and new["meta"][key][0] > 0)
            if old["bags"].get(key):
                _require(new["bags"].get(key))
            continue
        _require(entry == new["pools"][key])
        if int(key) not in reference:
            _require(int(key) not in pending)
        if old["bags"].get(key):
            _require(old["bags"][key] == new["bags"].get(key))


class PickupStore:
    def __init__(self, root, *, taiwan=False, groups_for=None):
        self._taiwan = taiwan
        self._groups_for = groups_for
        if groups_for:
            self.root = Path(root) / "pickup-counters"
            self._name, self._schema = "master-counters.json", "fgo_pickups.counters.v1"
        elif taiwan:
            self.root = Path(root) / "pickups-tw"
            self._name, self._schema = "master-tw.json", "fgo_pickups.tw.v1"
        else:
            self.root = Path(root) / "pickups"
            self._name, self._schema = "master-v2.json", "fgo_pickups.v2"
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
                manifest = self._manifest(_read(path, _MANIFEST_LIMIT))
                delta, _ = self._stage(manifest)
                self._current, self._delta = manifest, delta
                self._status = "cached" if marker == "active.json" else "retained"
                break
            except _BAD_DATA:
                self._status = "retained"

        if not taiwan and not groups_for:
            self.taiwan = PickupStore(root, taiwan=True)
            self.counters = PickupStore(root, groups_for=self)

    def _manifest(self, raw):
        return _manifest(raw, taiwan=self._taiwan, counters=self._groups_for is not None)

    def state(self):
        with self.lock:
            current = self._current
            if self._groups_for:
                return {
                    "counter_version": current["revision"] if current else 0,
                    "counter_status": self._status,
                }
            if self._taiwan:
                return {
                    "tw_pickup_version": current["revision"] if current else 0,
                    "tw_pickup_status": self._status,
                }
            return {
                **self.taiwan.state(),
                **self.counters.state(),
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

    def _stage_counters(self, manifest, fetch, stop):
        from fgo_stat_core.features.report.gacha_pickups import (
            _PICKUP_GROUPS,
            checked_pickup_groups,
        )

        spec = manifest["files"]["groups"]
        base = (json.dumps(_PICKUP_GROUPS, separators=(",", ":")) + "\n").encode()
        writes = {}
        if _matches(base, spec):
            _require(not self._delta and spec["count"] == sum(map(len, _PICKUP_GROUPS.values())))
            return {}, writes
        path = self.root / f"groups-{spec['sha256']}.json"
        try:
            raw = _read(path, spec["bytes"])
            _require(_matches(raw, spec))
        except _BAD_DATA:
            if fetch is None:
                raise
            _safe(path)
            raw = fetch(spec["sha256"][:20] + "/gacha-counters.json", spec["bytes"], stop=stop)
            _require(_matches(raw, spec))
            writes[path] = raw
        data = _load(raw, _INDEX_LIMIT)
        # 与客户端当前已校验的三个区服索引核对。新卡池尚未同步时继续用旧版。
        sources = self._groups_for
        delta = {**sources.snapshot()[1], **sources.taiwan.snapshot()[1]}
        pools = {}
        for reg in (*_REGIONS, "TW"):
            table = _load(_read(_BUNDLE / f"gacha-pickups-{reg.lower()}.json", _INDEX_LIMIT),
                          _INDEX_LIMIT)
            pools[reg] = {**table["pools"], **delta.get(reg, {}).get("pools", {})}
        groups = checked_pickup_groups(data, pools, self._delta)
        _require(sum(map(len, groups.values())) == spec["count"])
        return groups, writes

    def _stage(self, manifest, fetch=None, stop=None):
        if self._groups_for:
            return self._stage_counters(manifest, fetch, stop)
        delta, writes = {}, {}
        for reg in manifest["files"]:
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
            legacy = manifest["schema"] == "fgo_pickups.v1"
            table = _table(raw, spec, legacy=legacy, taiwan=self._taiwan)
            if self._taiwan:
                old = self._delta.get(reg, bundle)
                _verify_taiwan_history(bundle, table)
                if old is not bundle:
                    _verify_taiwan_history(old, table)
                if raw != base:
                    delta[reg] = table
                continue
            if legacy:
                # 只迁移旧安装包已经校验并缓存的普通池。绝不拿旧表清除内置名单。
                table["bags"] = bundle["bags"]
            old = self._delta.get(reg)
            previous = {k: {**v, **old.get(k, {})} for k, v in bundle.items()} if old else bundle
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
        raw = fetch(self._name, _MANIFEST_LIMIT, stop=stop)
        new = self._manifest(raw)
        _require(new["schema"] == self._schema)
        prior = self._current
        if prior:
            _require(
                new == prior or new["revision"] > prior["revision"]
                or (prior["schema"] == "fgo_pickups.v1" and new["revision"] == prior["revision"])
            )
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
                    re.fullmatch(r"(TW|CN|JP|groups)-[0-9a-f]{64}\.json", path.name)
                    and path.name not in keep
                    and not path.is_symlink()
                    and path.is_file()
                ):
                    path.unlink()
        except OSError:
            pass
