"""从同次白名单快照和共享报告生成生涯召唤页。仅输出合计和公开卡池信息。"""

from bisect import bisect_right
from collections import Counter
from datetime import date, datetime
from typing import Any
from zoneinfo import ZoneInfo

from fgo_stat_core.contracts.gacha_records import GachaRecord
from fgo_stat_core.contracts.models import CaptureError, Snapshot
from fgo_stat_core.contracts.report import AnnualReport
from fgo_stat_core.contracts.report_master import ReportMasterData
from fgo_stat_core.features.report.gacha_records import build_gacha_history

__all__ = ["build_career_summon"]

# 与网站 portal_cohort.py 的计数边界一致。公开分布左闭右开，趣味等级严格大于。
_PULL_BOUNDS = (1, 5_000, 10_000, 30_000)
_RATE_BOUNDS = (0, 50, 75, 100, 125, 150, 200, 300, 500)
_GRADES = ((145, "EX"), (125, "A++"), (107, "A"), (90, "B"), (80, "C"), (65, "D"))


def _date(timestamp: int | None, zone: ZoneInfo) -> date | None:
    if timestamp is None:
        return None
    try:
        return datetime.fromtimestamp(timestamp, zone).date()
    except (OverflowError, OSError, ValueError):
        return None


def _scope(pool: GachaRecord, joined: date | None, cutoff: date, zone: ZoneInfo) -> int | None:
    """仅当可能抽取的日期全落在同一年时归入该年。0 表示跨年，None 表示未知。"""
    opened, closed = _date(pool.opened_at, zone), _date(pool.closed_at, zone)
    if pool.kind == "unknown" or (
        pool.opened_at and pool.closed_at and pool.opened_at > pool.closed_at
    ):
        return None
    # 已开放至今的池按抓包日截断，角色建号前的开放时间也不能算作玩家的抽取时间。
    start = max(opened or date.min, joined or date.min)
    end = min(closed or cutoff, cutoff)
    if start > end:
        return None
    if start.year == end.year:
        return start.year
    return 0 if opened and closed else None


def _pool(pool: GachaRecord, year: int | None, zone: ZoneInfo) -> dict[str, Any]:
    opened, closed = _date(pool.opened_at, zone), _date(pool.closed_at, zone)
    return {
        "id": pool.gacha_id,
        "name": pool.name,
        "image_id": pool.image_id,
        "pulls": pool.pulls,
        "opened": opened.isoformat() if opened else None,
        "closed": closed.isoformat() if closed else None,
        "year": year or None,
        "rank": None,
        "tied": False,
    }


def _top(
    pools: list[GachaRecord], years: dict[int, int | None], zone: ZoneInfo
) -> list[dict[str, Any]]:
    # 并列跨越第三条的截断线也要标记。按卡池编号保留同图的不同池。
    counts = Counter(pool.pulls for pool in pools)
    items: list[dict[str, Any]] = []
    rank = 0
    for index, pool in enumerate(sorted(pools, key=lambda p: (-p.pulls, p.gacha_id))[:3], 1):
        if not items or pool.pulls != items[-1]["pulls"]:
            rank = index
        item = _pool(pool, years[pool.gacha_id], zone)
        item.update(rank=rank, tied=counts[pool.pulls] > 1)
        items.append(item)
    return items


def _rates(report: AnnualReport, pulls: int | None, bags: int | None) -> dict[str, Any]:
    # 直接复用共享计算器的福袋保底、五星来源排除及缺项判断，不以显示值反算。
    metric = report.summon_estimate
    estimate = metric.value
    effective = estimate.pulls_after_guarantee if estimate else None
    stars = estimate.adjusted_ssr_acquisitions if estimate else None
    result = {
        "ssr_before": estimate.ssr_acquisitions_before_guarantee if estimate else None,
        "ssr_after": stars,
        "effective_pulls": effective,
        "rate_before": estimate.rate_before_guarantee if estimate else None,
        "rate_after": estimate.rate_after_guarantee if estimate else None,
        "stale": "MASTER_DATA_STALE" in metric.issues,
        "complete": False,
        "grade": None,
        "grade_reason": "incomplete",
        "pull_band": None,
        "rate_band": None,
    }
    if (
        estimate is None
        or estimate.rate_after_guarantee is None
        or effective is None
        or not 0 < effective <= 2**31 - 1
        or stars is None
        or not 0 <= stars <= effective
    ):
        return result
    scaled = stars * 10_000
    strictly_complete = (
        estimate.adjusted_pulls == pulls
        and estimate.lucky_bag_records == bags
        and not estimate.unmapped_gacha_records
        and not (set(metric.issues) - {"ESTIMATED_FROM_CUMULATIVE_TOTALS", "MASTER_DATA_STALE"})
    )
    result.update(
        complete=strictly_complete,
        pull_band=bisect_right(_PULL_BOUNDS, effective) - 1 if strictly_complete else None,
        rate_band=(
            bisect_right(_RATE_BOUNDS, scaled // effective) - 1 if strictly_complete else None
        ),
        grade_reason="few_pulls" if effective < 1_000 else None,
    )
    if effective >= 1_000:
        result["grade"] = next(
            (grade for lower, grade in _GRADES if scaled > lower * effective), "E"
        )
    return result


def build_career_summon(
    snapshot: Snapshot, master: ReportMasterData, report: AnnualReport
) -> dict[str, Any]:
    """返回当次取数的归年下界及不可拆分部分。年份以区服快照为准，不跟随年度榜。"""
    if report.metadata.region != snapshot.region:
        raise CaptureError("MASTER_REGION_MISMATCH")
    if report.metadata.captured_at != snapshot.captured_at:
        raise CaptureError("SNAPSHOT_TIME_CONFLICT")
    history = build_gacha_history(snapshot, master)
    zone = ZoneInfo(history.timezone)
    captured = _date(snapshot.captured_at, zone)
    source_time = snapshot.table_times.get("userGacha", snapshot.captured_at)
    cutoff = _date(min(snapshot.captured_at, source_time), zone)
    if captured is None or cutoff is None:
        raise CaptureError("REPORT_DATA_INVALID")
    year = captured.year
    joined = report.account.value.created_day if report.account.value else None
    if len({row.gacha_id for row in history.records}) != len(history.records):
        raise CaptureError("DETAILS_DATA_INVALID")
    # 与共享统计 stone_gachas() 一致，不能把编号小于 100 的未知记录全当作友情池。
    pools = [p for p in history.records if p.pulls > 0 and p.gacha_id >= 100 and p.kind != "friend"]
    pulls = sum(p.pulls for p in pools) if history.available else None
    friends = sum(p.pulls for p in history.records if p.kind == "friend")
    years = {p.gacha_id: _scope(p, joined, cutoff, zone) for p in pools}
    counts: Counter[int | None] = Counter()
    bags: Counter[int | None] = Counter()
    for pool in pools:
        key = years[pool.gacha_id]
        counts[key] += pool.pulls
        if pool.kind == "lucky":
            bags[key] += 1
    total_bags = bags.total() if history.available else None
    top = _top(pools, years, zone)
    year_top = _top([p for p in pools if years[p.gacha_id] == year], years, zone)
    recent = sorted(
        (p for p in pools if p.kind == "lucky" and p.opened_at and p.opened_at <= source_time),
        key=lambda p: (-(p.opened_at or 0), p.gacha_id),
    )
    return {
        "year": year,
        "pulls": pulls,
        "year_pulls": counts[year] if history.available else None,
        "cross_year_pulls": counts[0] if history.available else None,
        "unknown_pulls": counts[None] if history.available else None,
        "friend_pulls": friends if history.available else None,
        "bags": total_bags,
        "year_bags": bags[year] if history.available else None,
        "cross_year_bags": bags[0] if history.available else None,
        "unknown_bags": bags[None] if history.available else None,
        "years": [
            {"year": y, "pulls": counts[y], "bags": bags[y]} for y in sorted(k for k in counts if k)
        ],
        "top": top,
        "year_top": year_top,
        "recent_bags": [_pool(p, years[p.gacha_id], zone) for p in recent[:3]],
        "top_tied": bool(top and top[0]["tied"]),
        "year_top_tied": bool(year_top and year_top[0]["tied"]),
        **_rates(report, pulls, total_bags),
    }
