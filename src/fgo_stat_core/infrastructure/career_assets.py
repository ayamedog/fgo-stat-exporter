"""从公开主数据选取生涯页面用图。仅规划，下载与缓存沿用网站公开图片入口。"""

import json
import re
from collections import Counter
from collections.abc import Iterator
from datetime import date
from pathlib import Path
from typing import Any

from fgo_stat_core.contracts.models import CaptureError
from fgo_stat_core.contracts.report_master import GachaMaster
from fgo_stat_core.infrastructure.report_assets import _BASE, AssetSpec, _first_asset
from fgo_stat_core.infrastructure.report_master import _live_extra, _read
from fgo_stat_core.infrastructure.report_master_source import (
    report_master_parts,
    report_master_paths,
)

__all__ = ["career_asset_specs"]

type _Row = dict[str, Any]
_DESK = frozenset({9300630, 9301500, 9303880, 9307850})
_CHAPTERS = frozenset({100, 106, 201, 301, 304, 306, 308, 310, 402, 403, 407})
_FINALE_BANNER = "https://static.atlasacademy.io/JP/Banner/questboard_cap410.png"
_INCOMPLETE = (CaptureError, OSError, ValueError, TypeError, KeyError, AttributeError)
_WEBSITE_ASSET_LIMIT = 1024
_CARD_URL = re.compile(
    re.escape(_BASE) + r"/(?:JP|CN)/CharaGraph/(?P<sid>[1-9][0-9]*)/(?P=sid)[ab]@[12]\.png"
)
_STATUS_URL = re.compile(
    re.escape(_BASE) + r"/(?:JP|CN)/Servants/Status/([1-9][0-9]*)/status_servant_([1-4])\.png"
)


def _rows(value: Any) -> list[_Row]:
    if not isinstance(value, (list, tuple)):
        return []
    return [row for row in value if isinstance(row, dict)]


def _id(value: Any) -> int | None:
    return value if type(value) is int and 0 < value <= 2**31 - 1 else None


def _manifest(root: Path) -> _Row:
    path = root / "SOURCE_MANIFEST.json"
    try:
        if root.is_symlink() or path.is_symlink() or path.stat().st_size > 1024 * 1024:
            return {}
        value = json.loads(path.read_bytes())
        return value if isinstance(value, dict) else {}
    except _INCOMPLETE:
        return {}


def _public_rows(root: Path, manifest: _Row, source: str) -> Iterator[_Row]:
    parts: tuple[str, ...]
    names = Counter(
        row["filename"]
        for row in _rows(manifest.get("files"))
        if isinstance(row.get("filename"), str)
    )
    if source.endswith(".json"):
        parts = (source,)
    else:
        try:
            parts = report_master_parts(manifest, source)
        except CaptureError:
            # 图片是可选项。缺片时只读仍有唯一登记、通过 _read 哈希校验的固定分片。
            parts = tuple(f"{source}.{n}.json" for n in range(1, 100))
    for name in parts:
        if names[name] != 1:
            continue
        try:
            yield from _rows(_read(root, name, manifest))
        except _INCOMPLETE:
            continue


def _banner_ids(
    root: Path, region: str, summon: _Row, tw_gachas: dict[int, GachaMaster] | None = None,
) -> set[int]:
    # 仅允许同区公开卡池表确认过的图片编号。不能把卡池号、账号值或任意 URL 拼进路径。
    requests = {
        (gid, image, key == "recent_bags")
        for key in ("top", "year_top", "recent_bags")
        for pool in _rows(summon.get(key))[:3]
        if "pulls" not in pool or _id(pool["pulls"])
        if (gid := _id(pool.get("id"))) and (image := _id(pool.get("image_id")))
    }
    if not requests:
        return set()
    if region == "TW":
        if not tw_gachas:
            return set()
        return {
            image for gid, image, bag in requests
            if (pool := tw_gachas.get(gid))
            and image == pool.image_id
            and (not bag or pool.type == 7)
        }
    atlas = root.parent / ("atlas-jp" if region == "JP" else "atlas-cn")
    manifest = _manifest(atlas)
    if manifest.get("region") != region:
        return set()
    files = ("mstGacha.json", "mstGachaCNExtra.json") if region == "CN" else ("mstGacha.json",)
    mapped = {
        gid: (_id(row.get("imageId")), _id(row.get("type")))
        for filename in files
        for row in _public_rows(atlas, manifest, filename)
        if (gid := _id(row.get("id")))
    }
    return {
        image
        for gid, image, bag in requests
        if gid in mapped and mapped[gid][0] == image and (not bag or mapped[gid][1] == 7)
    }


def _bond_ce_ids(memories: list[_Row], favorite: int | None) -> set[int]:
    if not memories:
        return set()
    # 生涯模型按获得时刻升序，同日多张也保持原先的顺序。日期已按区服换算。
    chosen = [memories[0], memories[-1]]
    years: set[int] = set()
    for row in memories:
        if favorite and row.get("servant_id") == favorite:
            chosen.append(row)
            favorite = None
        day = row.get("day")
        if not isinstance(day, str) or len(day) != 10:
            continue
        try:
            acquired = date.fromisoformat(day)
        except ValueError:
            continue
        if acquired.isoformat() == day and acquired.year not in years:
            chosen.append(row)
            years.add(acquired.year)
    return {ce_id for row in chosen if (ce_id := _id(row.get("id")))}


def _preview_bond_ce_ids(memories: list[_Row], favorite: int | None) -> set[int]:
    """仅本机合并回顾。先保留三份代表礼物，余位逐年轮选，同图只占一格。"""
    distinct: dict[int, _Row] = {}
    latest = 0
    for row in memories:
        if cid := _id(row.get("id")):
            latest = cid
            distinct.setdefault(cid, row)
    if len(distinct) <= 36:
        return set(distinct)
    chosen = {next(iter(distinct)), latest}
    if favorite:
        for cid, row in distinct.items():
            if row.get("servant_id") == favorite:
                chosen.add(cid)
                break
    years: dict[str, list[int]] = {}
    for cid, row in distinct.items():
        if cid not in chosen:
            years.setdefault(str(row.get("day"))[:4], []).append(cid)
    for index in range(36):
        for group in years.values():
            if index < len(group):
                chosen.add(group[index])
                if len(chosen) == 36:
                    return chosen
    return chosen


def _chapter_banner(war: _Row) -> str | None:
    # 终章默认 409 图缺失。只认 wars 中核对过的同章覆盖记录，不按编号生成地址。
    if _id(war.get("id")) == 407:
        for extra in _rows(war.get("warAdds")):
            banner = extra.get("overwriteBanner")
            if (
                extra.get("type") == "banner"
                and _id(extra.get("warId")) == 407
                and _id(extra.get("overwriteId")) == 410
                and _id(extra.get("targetId")) == 10151704
                and isinstance(banner, str)
                and banner == _FINALE_BANNER
            ):
                return banner
    original = war.get("banner")
    return original if isinstance(original, str) else None


def _stages(entry: _Row, kind: str) -> _Row:
    assets = entry.get("extraAssets")
    graph = assets.get(kind) if isinstance(assets, dict) else None
    stages = graph.get("ascension") if isinstance(graph, dict) else None
    return stages if isinstance(stages, dict) else {}


def _card_image(
    entry: _Row, sid: int, ascension: int, source_region: str = "JP"
) -> tuple[int, str] | None:
    # 共用分片可能使用日版卡面，本区补表另有同服地址。核对角色，禁止按再临数拼地址。
    stages = _stages(entry, "charaGraph")
    url = stages.get(str(ascension))
    if url is None or url == "":
        ascension = 1
        url = stages.get("1")
    if not isinstance(url, str):
        return None
    if not url.startswith(f"{_BASE}/{source_region}/"):
        return None
    match = _CARD_URL.fullmatch(url)
    return (ascension, url) if match and match["sid"] == str(sid) else None


def _portrait(
    entry: _Row, sid: int, favorite: _Row, source_region: str = "JP"
) -> tuple[str, str] | None:
    # 仅旧模型沿用旧缓存名。新模型缺同阶段半身像时由页面使用本人的完整卡面。
    if "ascension" not in favorite:
        try:
            url = _first_asset(entry, "status", "ascension")
        except _INCOMPLETE:
            return None
        return (f"status-{sid}.png", url) if url else None
    stage = _id(favorite["ascension"])
    if not stage or stage > 4:
        return None
    url = _stages(entry, "status").get(str(stage))
    if not isinstance(url, str):
        return None
    if not url.startswith(f"{_BASE}/{source_region}/"):
        return None
    match = _STATUS_URL.fullmatch(url)
    if not match or match.groups() != (str(sid), str(stage)):
        return None
    return f"status-{sid}-{stage}.png", url


def career_asset_specs(
    data_dir: Path, career: _Row, *, preview_album: bool = False,
    tw_gachas: dict[int, GachaMaster] | None = None,
) -> list[AssetSpec]:
    """只接收服务端生涯模型，按文件名去重。缺当前卡面时只查本人第一阶段。"""
    region = career.get("region")
    if region not in ("CN", "JP", "TW"):
        raise CaptureError("REGION_UNSUPPORTED")
    specs: dict[str, AssetSpec] = {}

    def add(name: str, url: Any, transparent: bool = False) -> None:
        if (
            len(specs) >= _WEBSITE_ASSET_LIMIT
            or not isinstance(url, str)
            or not url.startswith(_BASE + "/")
            or not url.isascii()
            or not url.isprintable()
            or "?" in url
            or "#" in url
        ):
            return
        try:
            specs[name] = AssetSpec(name, url, transparent)
        except (CaptureError, ValueError):
            return

    for cid in (1, 2, 3, 4, 5, 6, 7, 28, 1004, 1005):
        add(f"class-{cid}.png", f"{_BASE}/JP/ClassIcons/class3_{cid}.png")
    support_decks = _rows(career.get("supports"))
    grand_decks = _rows(career.get("grand_supports"))
    if support_decks or grand_decks:
        for cid in (1001, 1002):
            add(f"class-{cid}.png", f"{_BASE}/JP/ClassIcons/class3_{cid}.png")
    try:
        root, _, _ = report_master_paths(data_dir, data_dir.parent / "atlas-cn")
    except CaptureError:
        return list(specs.values())
    manifest = _manifest(root)
    roster = career.get("roster") or {}
    costs = roster.get("costs") or {}
    items = {1, 2, 7999, 6999, 1000, 17, 4001}
    if region == "JP":
        items.add(1001)
    for color in ("gold", "silver", "bronze"):
        for row in _rows(costs.get(color))[:3]:
            iid = _id(row.get("id"))
            if iid and 6500 <= iid < 6999:
                items.add(iid)
    from itertools import chain
    try:
        live = _live_extra(root, manifest, region)
    except _INCOMPLETE:
        live = {"items": [], "servants": []}
    for item in chain(_public_rows(root, manifest, "items.json"), live["items"]):
        iid = _id(item.get("id"))
        if iid in items:
            add(f"item-{iid}.png", item.get("icon"))

    favorite = next(
        (
            row
            for row in _rows(career.get("favorites"))[:2]
            if isinstance(row.get("roles"), (list, tuple)) and "favorite" in row["roles"]
        ),
        {},
    )
    favorite_id = _id(favorite.get("servant_id"))
    held: dict[int, int] = {}
    for row in _rows(roster.get("held")):
        sid, stage = _id(row.get("sid")), _id(row.get("ascension"))
        if sid and stage and stage <= 4:
            held.setdefault(sid, stage)
    support_svts: set[int] = set()
    support_ces: set[int] = set()
    for deck in support_decks:
        for slot in _rows(deck.get("slots")):
            if sid := _id(slot.get("servant_id")):
                support_svts.add(sid)
            ce = slot.get("craft_essence")
            if isinstance(ce, dict) and (ce_id := _id(ce.get("id"))):
                support_ces.add(ce_id)
    for entry in grand_decks:
        if sid := _id(entry.get("servant_id")):
            support_svts.add(sid)
        for slot in _rows(entry.get("craft_essences")):
            if ce_id := _id(slot.get("id")):
                support_ces.add(ce_id)

    cards: dict[int, tuple[int, str]] = {}
    if favorite_id or held or support_svts:
        for entry, source_region in chain(
            ((row, "JP") for row in _public_rows(root, manifest, "servants")),
            ((row, region) for row in live["servants"]),
        ):
            sid = _id(entry.get("id"))
            if not sid:
                continue
            if sid in held:
                card = _card_image(entry, sid, held[sid], source_region)
                if card:
                    cards.setdefault(sid, card)
            if sid == favorite_id and (portrait := _portrait(entry, sid, favorite, source_region)):
                add(*portrait, transparent=True)
            if sid in support_svts:
                try:
                    face_url = _first_asset(entry, "faces", "ascension")
                except _INCOMPLETE:
                    face_url = None
                if face_url:
                    add(f"status-{sid}.png", face_url)

    choose = _preview_bond_ce_ids if preview_album else _bond_ce_ids
    ces = _DESK | choose(_rows(roster.get("bond_ces")), favorite_id) | support_ces
    for entry in _public_rows(root, manifest, "craftEssences"):
        sid = _id(entry.get("id"))
        if sid not in ces:
            continue
        try:
            url = _first_asset(entry, "faces", "equip")
        except _INCOMPLETE:
            continue
        add(f"ce-{sid}.png", url)

    # 两服共用字典中的日版主线题图，图号经常与章节编号不同，禁止按章节号拼接。
    chapters = _CHAPTERS | {501} if region == "JP" else _CHAPTERS
    for war in _public_rows(root, manifest, "wars"):
        wid = _id(war.get("id"))
        flags, chapter_url = war.get("flags"), _chapter_banner(war)
        if (
            wid in chapters
            and isinstance(flags, list)
            and "mainScenario" in flags
            and chapter_url
            and chapter_url.startswith(f"{_BASE}/JP/Banner/")
        ):
            add(f"war-{wid}.png", chapter_url)

    prefix = {"JP": "jp-", "TW": "tw-"}.get(region, "")
    for banner in sorted(_banner_ids(root, region, career.get("summon") or {}, tw_gachas)):
        add(
            f"banner-{prefix}image-{banner}.png",
            f"{_BASE}/{region}/SummonBanners/img_summon_{banner}.png",
        )
    # 网站按文件名缓存，必须包含实际取用的阶段。卡面只占原有图片登记后的余额。
    for sid, (stage, image_url) in cards.items():
        add(f"card-{sid}-{stage}.png", image_url)
    return list(specs.values())
