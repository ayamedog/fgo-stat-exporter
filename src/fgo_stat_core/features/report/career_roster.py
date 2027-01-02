"""从现存卡片和图鉴整理生涯回忆。标准养成折算不代表历史流水。"""

from collections import Counter, defaultdict
from typing import Any

from fgo_stat_core.contracts.career_costs import CareerCosts, CostStep
from fgo_stat_core.contracts.models import CaptureError, Snapshot, Value
from fgo_stat_core.contracts.report_master import ReportMasterData
from fgo_stat_core.features.report.calculator import _date, _Missing, _Report

__all__ = ["build_career_roster"]

type _Row = dict[str, Value]
type _Result = dict[str, Any]
_STAGES = ("ascension", "active", "append")
_COLORS = ("gold", "silver", "bronze")
_SEPARATE = ("gems", "pieces", "crystals", "event")
_COUNTS = ("np5", "ssr_np5", "level120", "np5_level120", "max8", "grailed", "grand")


def _number(row: _Row, key: str, low: int = 0, high: int = 2**63 - 1) -> int | None:
    value = row.get(key)
    return value if type(value) is int and low <= value <= high else None


def _held_form(row: _Row, limit: int | None) -> tuple[bool, int]:
    """个人显示设置优先。灵衣和越过实际再临的设置不能当作普通卡面编号。"""
    # 与 chaldea_team_metadata._face 的普通再临图一致。0 再临对应初始 1。
    unlocked = (1, 2, 2, 3, 4)[limit] if limit is not None else None
    display = _number(row, "dispLimitCount", 0, 4)
    if display is not None and (unlocked is None or display <= unlocked):
        return True, max(1, display)
    return False, unlocked or 1


def _append_levels(row: _Row | None) -> tuple[int, ...] | None:
    # 已提供整表但没有该实例时，未强化和仅解锁的追加技能均不消耗升级素材。
    if row is None:
        return ()
    numbers = row.get("appendPassiveSkillNums")
    levels = row.get("appendPassiveSkillLvs")
    if (
        not isinstance(numbers, tuple)
        or not isinstance(levels, tuple)
        or len(numbers) != len(levels)
        or len(numbers) > 5
        or len(set(numbers)) != len(numbers)
        or any(type(n) is not int or not 100 <= n <= 104 for n in numbers)
    ):
        return None
    valid = tuple(v for v in levels if type(v) is int and 0 <= v <= 10)
    return valid if len(valid) == len(levels) else None


def _bonds(snapshot: Snapshot, master: ReportMasterData, issues: set[str]) -> dict[int, int]:
    result: dict[int, int] = {}
    if "userSvtCollection" not in snapshot.tables:
        issues.add("COLLECTION_MISSING")
        return result
    for row in snapshot.tables["userSvtCollection"]:
        sid = _number(row, "svtId", 1)
        status = _number(row, "status")
        if sid is None or status is None:
            issues.add("COLLECTION_INCOMPLETE")
            continue
        if status != 2:
            continue
        servant = master.servants.get(sid)
        if not servant:
            if sid not in master.craft_essences and sid not in master.known_nonservant_ids:
                issues.add("COLLECTION_INCOMPLETE")
            continue
        if servant.playable and servant.released:
            bond = _number(row, "friendshipRank")
            if bond is None:
                issues.add("COLLECTION_INCOMPLETE")
            else:
                result[sid] = bond
    return result


def _keepsake(
    row: _Row,
    sid: int,
    snapshot: Snapshot,
    master: ReportMasterData,
    bonds: dict[int, int],
    started: int | None,
    issues: set[str],
) -> tuple[int, _Result] | None:
    ce = master.craft_essences[sid]
    if not ce.bond or not ce.released:
        return None
    owner = master.servants.get(ce.bond_owner or 0)
    created = _number(row, "createdAt", started or 1, snapshot.captured_at)
    if not owner or not owner.playable or not owner.released or not ce.name or not owner.name:
        issues.add("BOND_CE_UNMAPPED")
        return None
    if created is None:
        issues.add("BOND_CE_DATE_MISSING")
        return None
    try:
        day = _date(created, snapshot.region).isoformat()
    except _Missing:
        issues.add("BOND_CE_DATE_MISSING")
        return None
    return created, {
        "id": ce.id,
        "name": ce.name,
        "servant_id": owner.id,
        "servant_name": owner.name,
        "bond": bonds.get(owner.id),
        "day": day,
    }


class _Spending:
    """每张卡按完成的步骤累计。材料与从者的双重索引只保留公开编号。"""

    def __init__(self, costs: CareerCosts | None, issues: set[str]) -> None:
        self.costs = costs
        self.issues = issues
        self.qp: Counter[str] = Counter()
        self.by_servant: Counter[int] = Counter()
        self.materials: dict[int, Counter[int]] = defaultdict(Counter)
        if costs is None:
            self.issues.add("COSTS_MISSING")

    def _charge(self, sid: int, stage: str, steps: tuple[CostStep, ...] | None, count: int) -> None:
        if steps is None or count > len(steps):
            self.issues.add("COST_RECIPE_MISSING")
            return
        self.qp[stage] += 0
        for step in steps[:count]:
            self.qp[stage] += step.qp
            self.by_servant[sid] += step.qp
            for item, amount in step.items:
                self.materials[item][sid] += amount

    def add_card(
        self,
        sid: int,
        ascension: int | None,
        active: tuple[int | None, ...],
        append: tuple[int, ...] | None,
    ) -> int | None:
        if self.costs is None:
            return None
        recipe = self.costs.servants.get(sid)
        if recipe is None:
            self.issues.add("COST_RECIPE_MISSING")
            return None
        before = self.by_servant[sid]
        if ascension is None:
            self.issues.add("ASCENSION_MISSING")
        else:
            # 玛修的剧情再临不收取普通再临配方中的素材或 QP。
            count = 0 if sid == 800100 and recipe.ascension == () else ascension
            self._charge(sid, "ascension", recipe.ascension, count)
        for level in active:
            if level is None:
                self.issues.add("SKILL_MISSING")
            else:
                self._charge(sid, "active", recipe.active, max(0, level - 1))
        if append is None:
            self.issues.add("APPEND_MISSING")
        else:
            for level in append or (0,):
                self._charge(sid, "append", recipe.append, max(0, level - 1))
        if (
            ascension is None
            or None in active
            or append is None
            or recipe.ascension is None
            or recipe.active is None
            or recipe.append is None
        ):
            return None
        return self.by_servant[sid] - before

    def summary(self, master: ReportMasterData, empty: bool) -> _Result:
        groups: dict[str, list[_Result]] = {name: [] for name in _COLORS}
        separate: Counter[str] = Counter()
        for iid, consumers in self.materials.items():
            item = self.costs.items.get(iid) if self.costs else None
            if item and item.category in _SEPARATE:
                separate[item.category] += consumers.total()
            elif item and item.category in groups and item.name:
                sid = min(consumers, key=lambda key: (-consumers[key], key))
                groups[item.category].append(
                    {
                        "id": iid,
                        "name": item.name,
                        "count": consumers.total(),
                        "servant_id": sid,
                        "servant_name": master.servants[sid].name,
                        "servant_count": consumers[sid],
                    }
                )
            else:
                self.issues.add("MATERIAL_UNMAPPED")
        for name, entries in groups.items():
            groups[name] = sorted(entries, key=lambda x: (-x["count"], x["id"]))[:3]
        top = sorted(self.by_servant, key=lambda sid: (-self.by_servant[sid], sid))[:3]
        known_empty = empty and self.costs is not None and not self.issues
        available = bool(self.qp) or known_empty
        return {
            "partial": bool(self.issues),
            "issues": sorted(self.issues),
            "qp": self.qp.total() if available else None,
            **{k: self.qp.get(k, 0 if known_empty else None) for k in _STAGES},
            **{k: separate[k] if available else None for k in _SEPARATE},
            **groups,
            "top": [
                {"id": sid, "name": master.servants[sid].name, "qp": self.by_servant[sid]}
                for sid in top
                if self.by_servant[sid]
            ],
        }


def build_career_roster(
    snapshot: Snapshot, master: ReportMasterData, costs: CareerCosts | None
) -> _Result:
    """基于区服与快照日计算。人数按图鉴种类去重，组合成就要求同一持有实例。"""
    if snapshot.region != master.region:
        raise CaptureError("MASTER_REGION_MISMATCH")
    if costs and master.revision.startswith("chaldea:"):
        revision = costs.revision
        candidates: tuple[str, ...]
        if revision.startswith("sha256:"):
            candidates = (f"chaldea:{revision[:39]};", f"chaldea:{revision[7:]};")
        else:
            candidates = (f"chaldea:{revision};",)
        if not master.revision.startswith(candidates):
            raise CaptureError("MASTER_REVISION_MISMATCH")
    try:
        day = _date(snapshot.captured_at, snapshot.region)
    except _Missing:
        raise CaptureError("REPORT_DATA_INVALID") from None
    ctx = _Report(snapshot, master, day.year, day, False)
    tables = snapshot.tables
    games = tables.get("userGame", ())
    game: _Row = games[0] if len(games) == 1 else {}
    started = _number(game, "createdAt", 1, snapshot.captured_at)
    favorite_ref = game.get("favoriteUserSvtId")
    issues: set[str] = set()
    if master.timestamp < snapshot.captured_at:
        issues.add("MASTER_DATA_STALE")
    if any(
        snapshot.table_times.get(t, snapshot.captured_at) != snapshot.captured_at
        for t in ("userSvt", "userSvtStorage", "userSvtCollection", "userSvtAppendPassiveSkillLv")
    ):
        issues.add("SNAPSHOT_TIME_MIXED")
    if "userSvt" not in tables:
        issues.add("CARDS_MISSING")
    if "userSvtStorage" not in tables:
        issues.add("STORAGE_MISSING")
    appendix = tables.get("userSvtAppendPassiveSkillLv")
    if appendix is None:
        issues.add("APPEND_MISSING")
    extra = {row["userSvtId"]: row for row in appendix or ()}
    # 沿用共享报告的主背包必需约束，保管室只能补充主背包。
    cards = tables["userSvt"] + tables.get("userSvtStorage", ()) if "userSvt" in tables else ()
    duplicates = {ref for ref, n in Counter(c["id"] for c in cards).items() if n > 1}
    if duplicates:
        issues.add("DUPLICATE_INSTANCE")
    ledger = _Spending(costs, issues.copy())
    bonds = _bonds(snapshot, master, issues)
    achievements: dict[str, set[int]] = {name: set() for name in _COUNTS}
    missing = set()
    favorite: _Result | None = None
    top: _Result | None = None
    keepsakes = []
    card_count = 0
    held: dict[int, tuple[bool, int, int, int, bool, int]] = {}
    for row in cards:
        ref = row["id"]
        if ref in duplicates:
            continue
        sid = _number(row, "svtId", 1)
        if sid is None:
            ledger.issues.add("CARD_UNMAPPED")
            continue
        if sid in master.craft_essences:
            memory = _keepsake(row, sid, snapshot, master, bonds, started, issues)
            if memory:
                keepsakes.append(memory)
            continue
        servant = master.servants.get(sid)
        if not servant:
            if sid not in master.known_nonservant_ids and sid not in master.known_material_ids:
                ledger.issues.add("CARD_UNMAPPED")
            continue
        if not servant.playable or not servant.released:
            continue
        card_count += 1
        level = _number(row, "lv", 1, 120)
        np = _number(row, "treasureDeviceLv1", 1, 5)
        limit = _number(row, "limitCount", 0, 4)
        # 同种从者优先保留中意的那一张，避免图鉴翻到另一张等级更高的同名卡。
        selected = isinstance(favorite_ref, str) and favorite_ref != "" and ref == favorite_ref
        has_display, ascension = _held_form(row, limit)
        rank = (
            selected,
            limit if limit is not None else -1,
            level or 0,
            np or 0,
            has_display,
            ascension,
        )
        if sid not in held or rank > held[sid]:
            held[sid] = rank
        grails = _number(row, "exceedCount")
        if grails is not None and sid == 800100:
            grails = max(0, grails - 2)
        active = tuple(_number(row, f"skillLv{i}", 0, 10) for i in (1, 2, 3))
        append = _append_levels(extra.pop(ref, None)) if appendix is not None else None
        max8 = (
            None
            if append is None or None in active
            else active == (10,) * 3 and append == (10,) * 5
        )
        grand = ctx.support_grand_flag({"userSvtId": ref}, [])
        flags = {
            "np5": np == 5 if np is not None else None,
            "ssr_np5": np == 5 and servant.rarity == 5 if np is not None else None,
            "level120": level == 120 if level is not None else None,
            "np5_level120": np == 5 and level == 120 if np and level else None,
            "max8": max8,
            "grailed": grails > 0 if grails is not None else None,
            "grand": grand,
        }
        for name, flag in flags.items():
            if flag:
                achievements[name].add(sid)
            if flag is None:
                missing.add(name)
        qp = ledger.add_card(sid, limit, active, append)
        person: _Result = {
            "id": sid,
            "name": servant.name,
            "level": level,
            "np": np,
            "bond": bonds.get(sid),
            "grails": grails,
            "grand": grand,
            "max8": max8,
            "qp": qp,
        }
        if selected:
            collection = next(
                (r for r in tables.get("userSvtCollection", ()) if r.get("svtId") == sid), {}
            )
            exceed = _number(collection, "friendshipExceedCount")
            favorite = {
                **person,
                "ascension": ascension,
                "bond_cap": (5 if sid == 800100 else 10) + exceed if exceed is not None else None,
            }
        if qp and (top is None or qp > top["qp"] or (qp == top["qp"] and sid < top["id"])):
            top = person
    if extra:
        ledger.issues.add("APPEND_REFERENCE_UNRESOLVED")
    if favorite_ref and favorite is None:
        issues.add("FAVORITE_MISSING")
    if "userSvtGrand" not in tables:
        missing.add("grand")
    if appendix is None:
        missing.add("max8")
    incomplete_cards = bool(
        ledger.issues.intersection(
            {"CARDS_MISSING", "STORAGE_MISSING", "CARD_UNMAPPED", "DUPLICATE_INSTANCE"}
        )
    )
    if incomplete_cards:
        missing.update(_COUNTS)
    if missing:
        issues.add("CARD_FIELDS_INCOMPLETE")
    spending = ledger.summary(master, card_count == 0)
    issues.update(ledger.issues)
    bond_available = bool(bonds) or not issues.intersection(
        {"COLLECTION_MISSING", "COLLECTION_INCOMPLETE"}
    )
    return {
        "partial": bool(issues),
        "issues": sorted(issues),
        "held_partial": incomplete_cards
        or any(
            snapshot.table_times.get(t, snapshot.captured_at) != snapshot.captured_at
            for t in ("userSvt", "userSvtStorage")
        ),
        "held": [
            {
                "sid": sid,
                "name": master.servants[sid].name,
                "group": master.servants[sid].class_group,
                "class_id": master.servants[sid].class_id,
                "rarity": master.servants[sid].rarity,
                "ascension": held[sid][-1],
            }
            for sid in sorted(held)
        ]
        if "userSvt" in tables
        else None,
        **{k: len(ids) if ids or k not in missing else None for k, ids in achievements.items()},
        "bond15": sum(n >= 15 for n in bonds.values()) if bond_available else None,
        "bond15_exact": sum(n == 15 for n in bonds.values()) if bond_available else None,
        "bond16": sum(n >= 16 for n in bonds.values()) if bond_available else None,
        "bond16_servants": [
            {"id": sid, "name": master.servants[sid].name, "bond": n}
            for sid, n in sorted(bonds.items())
            if n >= 16
        ],
        "favorite": favorite,
        "top_servant": top,
        "bond_ces": [v for _, v in sorted(keepsakes, key=lambda x: (x[0], x[1]["id"]))],
        "costs": spending,
    }
