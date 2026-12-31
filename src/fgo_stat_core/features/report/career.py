"""御主生涯回忆录。仅组合本次共享报告与白名单快照，不输出原始表或身份标识。"""

from typing import Any

from fgo_stat_core.contracts.career_costs import CareerCosts
from fgo_stat_core.contracts.models import CaptureError, Snapshot
from fgo_stat_core.contracts.report import AnnualReport
from fgo_stat_core.contracts.report_master import ReportMasterData
from fgo_stat_core.features.report.career_roster import build_career_roster
from fgo_stat_core.features.report.career_summon import build_career_summon
from fgo_stat_core.features.report.grand_duel import build_grand_duel

__all__ = ["build_career"]


def _compact_score(metric: Any) -> dict[str, int] | None:
    if not metric or getattr(metric, "state", None) not in ("ready", "partial") or not metric.value:
        return None
    v = metric.value
    return {"done": v.enhanced_nodes, "total": v.total_nodes}


def _compact_append(metric: Any) -> list[int | None] | None:
    if not metric or getattr(metric, "state", None) not in ("ready", "partial") or not metric.value:
        return None
    return [
        item.level if getattr(item, "state", None) == "unlocked" else None
        for item in metric.value[:5]
    ]


def _compact_supports(report: AnnualReport) -> list[dict[str, Any]]:
    metric = getattr(report, "supports", None)
    if not metric or metric.state not in ("ready", "partial") or not metric.value:
        return []
    order = (
        "all", "saber", "archer", "lancer", "rider", "caster", "assassin", "berserker", "extra",
    )
    picked: list[dict[str, Any]] = []
    for kind in ("normal", "event"):
        candidates = [
            g for g in sorted(metric.value, key=lambda item: item.index)
            if g.kind == kind and any(slot.state == "ready" for slot in g.slots)
        ]
        if not candidates:
            continue
        group = candidates[0]
        slots = sorted(
            group.slots,
            key=lambda s: order.index(s.position) if s.position in order else 99,
        )
        picked.append(
            {
                "kind": group.kind,
                "index": group.index,
                "slots": [
                    {
                        "position": s.position,
                        "state": s.state,
                        "servant_id": s.servant_id,
                        "name": s.name,
                        "level": s.level,
                        "np_level": s.np_level,
                        "skill_levels": list(s.skill_levels) if s.skill_levels else None,
                        "append_levels": _compact_append(getattr(s, "append_skills", None)),
                        "grand": s.grand,
                        "craft_essence": (
                            {
                                "id": s.craft_essence.craft_essence_id,
                                "name": s.craft_essence.name,
                                "level": s.craft_essence.level,
                                "limit_break": s.craft_essence.limit_break_count,
                            }
                            if s.craft_essence
                            else None
                        ),
                        "class_score": _compact_score(s.class_score),
                    }
                    for s in slots
                ],
            }
        )
    return picked


def _compact_grand_supports(report: AnnualReport) -> list[dict[str, Any]]:
    metric = getattr(report, "grand_supports", None)
    if not metric or metric.state not in ("ready", "partial") or not metric.value:
        return []
    result: list[dict[str, Any]] = []
    for entry in metric.value[:9]:
        svt = entry.servant
        if svt.state != "ready":
            continue
        result.append(
            {
                "position": svt.position,
                "servant_id": svt.servant_id,
                "name": svt.name,
                "level": svt.level,
                "np_level": svt.np_level,
                "skill_levels": list(svt.skill_levels) if svt.skill_levels else None,
                "append_levels": _compact_append(getattr(svt, "append_skills", None)),
                "class_score": _compact_score(svt.class_score),
                "grand_score": _compact_score(svt.grand_score),
                "craft_essences": [
                    {
                        "position": slot.position,
                        "state": slot.state,
                        "id": slot.craft_essence.craft_essence_id if slot.craft_essence else None,
                        "name": slot.craft_essence.name if slot.craft_essence else None,
                        "level": slot.craft_essence.level if slot.craft_essence else None,
                        "limit_break": (
                            slot.craft_essence.limit_break_count if slot.craft_essence else None
                        ),
                    }
                    for slot in entry.craft_essences
                ],
            }
        )
    return result


def build_career(
    snapshot: Snapshot,
    master: ReportMasterData,
    report: AnnualReport,
    costs: CareerCosts,
    *,
    include_supports: bool = False,
) -> dict[str, Any]:
    """从共享计算器同代结果生成仅供当前访客阅读的页面模型。"""
    summon = build_career_summon(snapshot, master, report)
    if report.metadata.master_data_revision != master.revision:
        raise CaptureError("MASTER_REVISION_MISMATCH")
    roster = build_career_roster(snapshot, master, costs)
    # 纪念册只讲个人空间的中意。沿用同一持有实例，不依赖旧报告的双角色排序或字段齐备。
    favorite = roster["favorite"]
    games = snapshot.tables.get("userGame", ())
    qp = games[0].get("qp") if len(games) == 1 else None
    account = report.account.value
    collection = report.collection.value
    bond = report.bond.value
    raid = report.finale_raid.value if report.finale_raid else None
    grand_duel = build_grand_duel(snapshot.tables.get("userQuest"))
    quests = report.quests.value
    supports = _compact_supports(report) if include_supports else []
    grand_supports = _compact_grand_supports(report) if include_supports else []

    result: dict[str, Any] = {
        "schema": "career.v1",
        "region": report.metadata.region,
        "as_of": report.metadata.as_of_day.isoformat(),
        "account": account.model_dump(
            mode="json",
            include={
                "created_day",
                "tenure_days",
                "total_login_days",
                "consecutive_login_days",
                "master_name",
            },
        )
        if account
        else None,
        "qp": qp if type(qp) is int and 0 <= qp < 2**53 else None,
        "summon": summon,
        "roster": roster,
        "collection": collection.model_dump(
            mode="json",
            include={"owned_types", "released_types", "owned_ssr_types", "by_rarity", "by_class"},
        )
        if collection
        else None,
        "collection_complete": report.collection.state == "ready",
        "favorites": [
            {
                "roles": ["favorite"],
                "servant_id": favorite["id"],
                "name": favorite["name"],
                "level": favorite["level"],
                "np_level": favorite["np"],
                "bond_level": favorite["bond"],
                "bond_cap": favorite["bond_cap"],
                "grand": favorite["grand"],
                "ascension": favorite["ascension"],
            }
        ]
        if favorite
        else [],
        "resources": [
            m.value.model_dump(
                mode="json",
                include={
                    "resource",
                    "represented_consumed",
                    "current_inventory",
                    "represented_total",
                    "exchange_count",
                },
            )
            | {"partial": m.state != "ready"}
            for m in report.resources
            if m.value is not None
        ],
        "bond": bond.model_dump(
            mode="json",
            include={"currently_held_bond_ces", "bond_15_servants", "by_acquired_year"},
        )
        if bond
        else None,
        "finale_raid": raid.model_dump(mode="json", include={"total", "pillars"}) if raid else None,
        "quests": {
            key: [{"name": q.name, "count": q.count} for q in getattr(quests, key)[:3]]
            for key in ("permanent_free", "event_free", "repeat_raid")
        }
        if quests
        else None,
    }
    if grand_duel is not None:
        result["grand_duel"] = grand_duel
    if supports:
        result["supports"] = supports
    if grand_supports:
        result["grand_supports"] = grand_supports
    return result
