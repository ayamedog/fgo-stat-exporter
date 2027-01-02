"""只读加载本机已核验版本的公共字典。不会联网，也不处理私有抓包。"""

import hashlib
import json
import re
from dataclasses import replace
from pathlib import Path
from typing import Any, Literal

from fgo_stat_core.contracts.models import CaptureError
from fgo_stat_core.contracts.report_master import (
    ClassBoardMaster,
    ClassGroup,
    CraftEssenceMaster,
    GachaMaster,
    QuestGroup,
    QuestMaster,
    ReportMasterData,
    ServantExchange,
    ServantMaster,
    SkillMaster,
)
from fgo_stat_core.features.report.gacha_pickups import exchange_targets

__all__ = ["load_report_master"]


def _read(root: Path, name: str, manifest: dict[str, Any]) -> Any:
    # 文件名来自代码固定清单，清单中的路径/URL 不用于读文件或发请求。
    expected = next((v for v in manifest["files"] if v["filename"] == name), None)
    if expected is None:
        raise CaptureError("MASTER_MANIFEST_INCOMPLETE")
    path = root / name
    if path.is_symlink() or path.stat().st_size > 16 * 1024 * 1024:
        raise CaptureError("MASTER_FILE_INVALID")
    raw = path.read_bytes()
    if len(raw) != expected["bytes"] or hashlib.sha256(raw).hexdigest() != expected["sha256"]:
        raise CaptureError("MASTER_HASH_MISMATCH")
    return json.loads(raw)


def _live_extra(root: Path, manifest: dict[str, Any], region: str) -> dict[str, Any]:
    """只读与基础字典同版本的本区快照。未安装补表的旧资源包继续可用。"""
    empty: dict[str, Any] = {"items": [], "servants": [], "released": [], "obtains": {}}
    if region == "TW" or not manifest.get("files"):
        return empty
    names = {row["filename"]: row for row in manifest["files"]}
    if "live-extra.json" in names:
        doc = _read(root, "live-extra.json", manifest)
    else:
        return empty
    if (
        not isinstance(doc, dict)
        or doc.get("schema") != "fgo_live.v1"
        or type(doc.get("revision")) is not int
        or doc["revision"] < 1
        or not isinstance(doc.get("regions"), dict)
        or set(doc["regions"]) != {"CN", "JP"}
        or region not in {"CN", "JP"}
    ):
        raise CaptureError("MASTER_DATA_INVALID")
    if doc.get("version") != names.get("version.json", {}).get("sha256"):
        return empty
    block = doc["regions"][region]
    if (
        not isinstance(block, dict)
        or set(block) != set(empty)
        or not isinstance(block["released"], list)
        or not isinstance(block["obtains"], dict)
        or not all(type(i) is int and i > 0 for i in block["released"])
    ):
        raise CaptureError("MASTER_DATA_INVALID")
    for section in ("items", "servants"):
        entries = block[section]
        if (
            not isinstance(entries, list)
            or not all(
                isinstance(row, dict)
                and type(row.get("id")) is int
                and row["id"] > 0
                and isinstance(row.get("name"), str)
                for row in entries
            )
            or len({row["id"] for row in entries}) != len(entries)
        ):
            raise CaptureError("MASTER_DATA_INVALID")
    return dict(block)


def _live_obtains(
    row: dict[str, Any], wiki: dict[int, dict[str, Any]], live: dict[str, Any]
) -> frozenset[str] | None:
    entry = wiki.get(row.get("collectionNo", 0))
    published = entry.get("obtains") if entry else None
    if published:
        return frozenset(published)
    verified = live["obtains"].get(str(row["id"]))
    if verified:
        if (
            not isinstance(verified, list)
            or len(verified) != 4
            or verified[:2] != [row.get("collectionNo"), row.get("classId")]
            or verified[2] not in (["limited"], ["story"], ["permanent"])
        ):
            raise CaptureError("MASTER_DATA_INVALID")
        return frozenset(verified[2])
    return None


def _merge(target: dict[str, Any], patch: dict[str, Any]) -> None:
    for key, value in patch.items():
        if isinstance(value, dict) and isinstance(target.get(key), dict):
            _merge(target[key], value)
        else:
            target[key] = value


def _part_names(manifest: dict[str, Any], prefix: str) -> tuple[str, ...]:
    """按清单读取全部分片；保留旧资源包缺少技能描述第1片时的兼容。"""
    indices = []
    for item in manifest["files"]:
        match = re.fullmatch(re.escape(prefix) + r"\.([1-9][0-9]*)\.json", item["filename"])
        if match:
            indices.append(int(match[1]))
    first = 2 if prefix == "mappingData" and 1 not in indices else 1
    if not indices or len(indices) > 64 or sorted(indices) != list(range(first, max(indices) + 1)):
        raise CaptureError("MASTER_MANIFEST_INCOMPLETE")
    return tuple(f"{prefix}.{index}.json" for index in sorted(indices))


def _class_group(class_id: int) -> ClassGroup:
    # 按 Chaldea 职阶数据的 baseClassId 归并额外职阶与兽阶。
    base = class_id - 10000 if 10001 <= class_id <= 10007 else class_id
    if 13 <= class_id <= 19:
        base = class_id - 12
    if 1 <= base <= 7:
        return ("saber", "archer", "lancer", "rider", "caster", "assassin", "berserker")[base - 1]
    if class_id in {8, 9, 11, 23}:
        return "extra1"
    if class_id in {
        10,
        25,
        28,
        12,
        20,
        22,
        24,
        26,
        27,
        29,
        30,
        31,
        33,
        34,
        35,
        36,
        37,
        38,
        39,
        40,
        41,
        42,
        43,
        44,
        9001,
        9002,
        9003,
        9004,
        10031,
        10033,
        10038,
        10040,
    }:
        return "extra2"
    return "unknown"


def _name(row: dict[str, Any], mappings: dict[str, Any], kind: str) -> str:
    original = str(row.get("name", ""))
    result = mappings.get(kind, {}).get(original, {}).get("CN") or original
    # 所有字符串都只是静态文本；渲染端仍须 HTML 转义。
    return re.sub(r"[\x00-\x1f\x7f]+", " ", str(result)).strip()[:160]


def _passive_overrides(row: dict[str, Any]) -> dict[int, tuple[int, ...]]:
    """复用 getAscended：灵基优先、灵衣次之，空列表不覆盖，双向解析灵衣ID。"""
    raw = row.get("ascensionAdd", {}).get("overwriteClassPassive", {})
    asc = {int(k): tuple(v) for k, v in raw.get("ascension", {}).items() if v}
    costume = {int(k): tuple(v) for k, v in raw.get("costume", {}).items() if v}
    result = dict(costume)
    result.update(asc)
    for detail in row.get("profile", {}).get("costume", {}).values():
        cid, battle = detail.get("id"), detail.get("battleCharaId")
        if isinstance(cid, int) and isinstance(battle, int):
            if cid not in result and battle in costume:
                result[cid] = costume[battle]
            if battle not in result and cid in costume:
                result[battle] = costume[cid]
    return result


def taiwan_catalog(index: dict[str, Any]) -> ReportMasterData:
    """从已校验的台服资源取卡池。零时间表示仅有历史档案，不能参加效率榜。"""
    public = index["tw"]
    if not (index["meta"].keys() == public["gachas"].keys() == index["pools"].keys()):
        raise CaptureError("MASTER_DATA_INVALID")
    gachas: dict[int, GachaMaster] = {}
    solo: dict[int, int] = {}
    for key, (kind, image) in public["gachas"].items():
        start, end, name = index["meta"][key]
        gid = int(key)
        if not (gid > 0 and kind in (1, 3, 5, 7) and image >= 0 and name
                and (0 < start < end or start == end == 0)):
            raise CaptureError("MASTER_DATA_INVALID")
        gachas[gid] = GachaMaster(gid, name, kind, start, end, image)
        lineup = index["pools"][key]
        if start and len(lineup) == 2 and lineup[0] == 1:
            solo[gid] = lineup[1]
    digest = hashlib.sha256(json.dumps(index, sort_keys=True).encode()).hexdigest()[:16]
    return ReportMasterData("tw:" + digest, 0, gachas=gachas, region="TW", solo_pickups=solo)


def load_report_master(
    data_dir: Path, atlas_dir: Path, *, region: Literal["CN", "JP", "TW"] = "CN",
    tw_index: dict[str, Any] | None = None,
) -> ReportMasterData:
    """目录只能由本机资源模块提供；导入文件不能指定路径或清单。"""
    try:
        return _load(data_dir, atlas_dir, region, tw_index)
    except CaptureError:
        raise
    except (OSError, ValueError, KeyError, TypeError, StopIteration):
        raise CaptureError("MASTER_DATA_INVALID") from None


def _load(
    data_dir: Path, atlas_dir: Path, region: Literal["CN", "JP", "TW"],
    tw_index: dict[str, Any] | None = None,
) -> ReportMasterData:
    manifest = json.loads((data_dir / "SOURCE_MANIFEST.json").read_bytes())
    catalog = None
    atlas_manifest: dict[str, Any]
    if region == "TW":
        if not tw_index:
            raise CaptureError("MASTER_DATA_INVALID")
        catalog = taiwan_catalog(tw_index)
        atlas_manifest = {"region": "TW", "atlas_info": {"hash": catalog.revision[3:]}}
    else:
        atlas_manifest = json.loads((atlas_dir / "SOURCE_MANIFEST.json").read_bytes())
    revision = manifest.get("data_revision", manifest.get("data_commit", ""))
    if (
        region not in {"CN", "JP", "TW"}
        or not re.fullmatch(r"(?:[a-f0-9]{40}|[a-f0-9]{64})", revision)
        or atlas_manifest["region"] != region
    ):
        raise CaptureError("MASTER_DATA_INVALID")
    mappings: dict[str, Any] = {}
    for filename in _part_names(manifest, "mappingData"):
        mappings.update(_read(data_dir, filename, manifest))
    _merge(mappings, _read(data_dir, "mappingPatch.json", manifest))
    released = set(mappings["entity_release"]["CN"]) if region == "CN" else set()
    if region == "TW" and tw_index:
        released.update(mappings["entity_release"].get("TW", ()))
        released.update(tw_index["tw"]["released"])
    live = _live_extra(data_dir, manifest, region)
    if region == "CN":
        released.update(live["released"])
    wiki: dict[int, dict[str, Any]] = {}
    for filename in _part_names(manifest, "wiki.servants"):
        wiki.update({v["collectionNo"]: v for v in _read(data_dir, filename, manifest)})
    servants: dict[int, ServantMaster] = {}
    append_fallbacks: dict[int, int] = {}
    for filename in (*_part_names(manifest, "servants"), "live-extra.json"):
        rows = (
            live["servants"]
            if filename == "live-extra.json"
            else _read(data_dir, filename, manifest)
        )
        for row in rows:
            if filename == "live-extra.json" and row["id"] in servants:
                continue
            sid, collection = row["id"], row.get("collectionNo", 0)
            # 与 Servant 构造器/生成器默认值一致；不把 missing type 当未知角色。
            playable = collection > 0 and (
                row.get("type", "normal") in {"normal", "heroine"}
                or sid in {600710, 2501500, 1002100, 505700}
            )
            fallback = row.get("script", {}).get("transformInfo", {}).get("saveTransformDefault", 0)
            if fallback and fallback != sid and not row.get("appendPassive"):
                append_fallbacks[sid] = fallback
            obtains = _live_obtains(row, wiki, live)
            servants[sid] = ServantMaster(
                sid,
                _name(row, mappings, "svt_names"),
                row.get("rarity", 0),
                _class_group(row.get("classId", 0)),
                playable,
                region == "JP" or sid in released,
                obtains,
                row.get("classId"),
                tuple(v["id"] for v in row["classPassive"]) if "classPassive" in row else None,
                _passive_overrides(row),
                {v["num"]: v["skill"]["id"] for v in row.get("appendPassive", [])},
                {
                    num: tuple(v["id"] for v in row.get("skills", []) if v.get("num") == num)
                    for num in (1, 2, 3)
                },
            )
    for sid, fallback in append_fallbacks.items():
        if fallback in servants:
            servants[sid] = replace(
                servants[sid], append_skill_ids=dict(servants[fallback].append_skill_ids)
            )
    ces: dict[int, CraftEssenceMaster] = {}
    for filename in _part_names(manifest, "craftEssences"):
        for row in _read(data_dir, filename, manifest):
            sid = row["id"]
            ces[sid] = CraftEssenceMaster(
                sid,
                _name(row, mappings, "ce_names"),
                row.get("bondEquipOwner"),
                "svtEquipFriendShip" in row.get("flags", []),
                region == "JP" or sid in released,
            )
    if catalog:
        gachas = catalog.gachas
    else:
        gachas = {}
        for filename in (
            ("mstGacha.json", "mstGachaCNExtra.json") if region == "CN" else ("mstGacha.json",)
        ):
            for row in _read(atlas_dir, filename, atlas_manifest):
                sid = row["id"]
                gachas[sid] = GachaMaster(
                    sid,
                    _name(row, mappings, "summon_names"),
                    row["type"],
                    row["openedAt"],
                    row["closedAt"],
                    row.get("imageId", 0),
                )
    quests: dict[int, QuestMaster] = {}
    for filename in _part_names(manifest, "wars"):
        for war in _read(data_dir, filename, manifest):
            parents = {war.get("parentWarId", 0), war.get("materialParentWarId", 0)}
            parents.update(
                a["overwriteId"]
                for a in war.get("warAdds", [])
                if a.get("type") in {"parentWar", "materialParentWar"}
            )
            for spot in war.get("spots", []):
                for row in spot.get("quests", []):
                    flags = set(row.get("flags", []))
                    repeat = row.get("afterClear") == "repeatLast"
                    raid = repeat and "raid" in flags
                    free = repeat and not flags.intersection(
                        {"noBattle", "dropFirstTimeOnly", "forceToNoDrop", "notRetrievable", "raid"}
                    )
                    main_free = (
                        row.get("type") == "free"
                        and repeat
                        and row.get("warId", 0) < 1000
                        and not flags.intersection({"forceToNoDrop", "dropFirstTimeOnly"})
                    )
                    group: QuestGroup = "other"
                    if raid:
                        group = "repeat_raid"
                    elif free:
                        group = (
                            "permanent_free"
                            if row.get("closedAt", 0) > 1800000000 or main_free or 8395 in parents
                            else "event_free"
                        )
                    ignore = (
                        row.get("warId") in {1002, 8123}
                        or "harvest" in flags
                        or (
                            len(row.get("phases", [])) == 1
                            and "noBattle" in flags
                            and row.get("consume", 0) == 0
                        )
                    )
                    sid = row["id"]
                    quests[sid] = QuestMaster(
                        sid, _name(row, mappings, "quest_names"), group, ignore, raid and not ignore
                    )
    shop_rows = [] if region == "TW" else _read(atlas_dir, "mstShop.json", atlas_manifest)
    if region == "TW" and tw_index:
        shops = {int(k): v for k, v in tw_index["tw"]["shops"].items()}
    else:
        shops = {r["id"]: r["shopType"] for r in shop_rows}
    exchanges = {}
    for key, product in exchange_targets(region, shop_rows, shops).items():
        target = servants.get(product[0])
        if target and target.playable and target.released and target.rarity == 5:
            exchanges[key] = ServantExchange(*product)
    del shop_rows
    entities = _read(data_dir, "entities.json", manifest)
    entity_ids = frozenset(
        int(row["id"])
        for row in entities
        if row.get("type") is not None
        and row["type"] not in {"normal", "heroine"}
        and row["id"] not in {600710, 2501500, 1002100, 505700}
    )
    material_ids = frozenset(
        int(row["id"])
        for row in entities
        if row.get("type") in {"combineMaterial", "statusUp", "svtEquipMaterial", "svtMaterialTd"}
    )
    boards: dict[int, ClassBoardMaster] = {}
    grand_class_ids: dict[int, int] = {}
    # 兼容尚未下载星图字典的旧清单；缺项显式成为 needs_master_data。
    filenames = {v["filename"] for v in manifest["files"]}
    if "classBoards.json" in filenames:
        for row in _read(data_dir, "classBoards.json", manifest):
            bid = row["id"]
            names = {
                1: "Saber",
                2: "Archer",
                3: "Lancer",
                4: "Rider",
                5: "Caster",
                6: "Assassin",
                7: "Berserker",
                8: "EXTRA Ⅰ",
                9: "EXTRA Ⅱ",
            }
            base = bid - 10000 if bid > 10000 else bid
            grand = bid > 10000 or row.get("parentClassBoardBaseId", 0) > 0
            name = ("Grand " if grand else "") + names.get(base, str(bid))
            boards[bid] = ClassBoardMaster(
                bid,
                name,
                frozenset(c["classId"] for c in row.get("classes", [])),
                frozenset(
                    q["id"] for q in row.get("squares", []) if q.get("skillType", "none") != "none"
                ),
                frozenset(
                    q["id"] for q in row.get("squares", []) if q.get("lock", {}).get("items")
                ),
                frozenset(q["id"] for q in row.get("squares", [])),
                grand,
            )
    if "grandGraphs.json" in filenames:
        for row in _read(data_dir, "grandGraphs.json", manifest):
            for detail in row.get("details", []):
                base, grand_id = detail["baseClassId"], detail["grandClassId"]
                if base in grand_class_ids and grand_class_ids[base] != grand_id:
                    raise CaptureError("MASTER_DATA_INVALID")
                grand_class_ids[base] = grand_id
    skills: dict[int, SkillMaster] = {}
    class_icon_ids: dict[int, int] = {}
    grail_frame_types: dict[tuple[int, int], int] = {}
    if "baseSkills.json" in filenames:
        for row in _read(data_dir, "baseSkills.json", manifest):
            icon = row.get("icon", "")
            valid_icon = isinstance(icon, str) and bool(
                re.fullmatch(
                    r"https://static\.atlasacademy\.io/(?:JP|CN|NA|KR|TW)/SkillIcons/[A-Za-z0-9_]+\.png",
                    icon,
                )
            )
            skills[row["id"]] = SkillMaster(
                row["id"],
                _name(row, mappings, "skill_names"),
                valid_icon,
                hashlib.sha256(icon.encode()).hexdigest() if valid_icon else None,
            )
    if "constData.json" in filenames:
        const = _read(data_dir, "constData.json", manifest)
        class_icon_ids = {
            int(key): value["iconImageId"]
            for key, value in const.get("classInfo", {}).items()
            if type(value.get("iconImageId")) is int and value["iconImageId"] > 0
        }
        frame_types = {
            "black": 0,
            "bronze": 1,
            "silver": 2,
            "gold": 3,
            "goldRed": 4,
            "goldRedGreat": 5,
            "goldBlack": 6,
            "goldBlackGreat": 7,
        }
        grail_frame_types = {
            (int(rarity), int(count)): frame_types[entry["frameType"]]
            for rarity, costs in const.get("svtGrailCost", {}).items()
            for count, entry in costs.items()
            if entry.get("frameType") in frame_types
        }
    version = _read(data_dir, "version.json", manifest)
    atlas_hash = str(atlas_manifest["atlas_info"]["hash"])
    return ReportMasterData(
        f"chaldea:{revision};atlas-{region.lower()}:{atlas_hash}",
        version["timestamp"],
        servants,
        ces,
        gachas,
        quests,
        shops,
        entity_ids,
        material_ids,
        boards,
        grand_class_ids,
        skills,
        class_icon_ids,
        grail_frame_types,
        region=region,
        servant_exchanges=exchanges,
        **({"solo_pickups": catalog.solo_pickups} if catalog else {}),
    )
