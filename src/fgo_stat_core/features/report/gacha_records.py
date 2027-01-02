"""按区服主数据匹配卡池累计抽数；排序、筛选与分页由共享模块处理。"""

from bisect import bisect_left
from collections import Counter
from typing import Any, Literal, cast

from fgo_stat_core.contracts.gacha_records import GachaHistory, GachaRecord
from fgo_stat_core.contracts.models import CaptureError, Snapshot, Value
from fgo_stat_core.contracts.report_master import ReportMasterData
from fgo_stat_core.features.report.gacha_pickups import _bag_rosters

__all__ = [
    "build_gacha_history", "exchange_matches", "gacha_page", "lucky_bag_matches", "lucky_bag_hints",
    "lucky_bag_reviews",
]


def _count(row: dict[str, Value], field: str) -> int | None:
    value = row.get(field)
    return value if type(value) is int and value >= 0 else None


def _time(value: object) -> int | None:
    return value if type(value) is int and 0 < value <= 253402300799 else None


def _default_order(record: GachaRecord) -> tuple[int, int, int]:
    if record.gacha_id <= 100 or record.kind == "friend":
        return 0, record.gacha_id, 0
    # 长期开放的剧情、新手等卡池单独置顶，不让累计次数影响时间顺序。
    if (
        record.opened_at is not None
        and record.closed_at is not None
        and record.closed_at - record.opened_at >= 365 * 86400
    ):
        return 1, -record.opened_at, record.gacha_id
    return 2, -(record.opened_at or 0), -record.gacha_id


def taiwan_draw_index(
    index: dict[str, Any], history: GachaHistory, recorded: dict[int, int]
) -> dict[str, Any]:
    """只把账户涉及的公开编号及从者别名交给本地榜单，不发送商店或全量历史库。"""
    if history.region != "TW":
        raise CaptureError("MASTER_REGION_MISMATCH")
    ids = {r.gacha_id for r in history.records}
    times = sorted(
        t for gid, t in recorded.items() if gid in ids and str(gid) not in index["pools"]
    )
    calendar = []
    if times:
        for row in index["tw"]["calendar"]:
            pos = bisect_left(times, row[0])
            if pos < len(times) and times[pos] < row[1]:
                calendar.append(row)
    return {
        "pools": {str(g): index["pools"][str(g)] for g in ids if str(g) in index["pools"]},
        "calendar": calendar,
        "reference": [g for g in index["tw"]["reference"] if g in ids],
        "notice": [g for g in index["tw"]["notice"] if g in ids],
        "svts": index["svts"],
        "meta": {},
    }


def build_gacha_history(
    snapshot: Snapshot, master: ReportMasterData, *, index: dict[str, Any] | None = None
) -> GachaHistory:
    if snapshot.region != master.region:
        raise CaptureError("MASTER_REGION_MISMATCH")
    rows = snapshot.tables.get("userGacha", ())
    if len(rows) > 10_000:
        raise CaptureError("DETAILS_LIMIT")
    records = []
    for row in rows:
        gid, pulls = _count(row, "gachaId"), _count(row, "num")
        if not gid or pulls is None:
            raise CaptureError("DETAILS_DATA_INVALID")
        pool = master.gachas.get(gid)
        kind = {1: "stone", 3: "friend", 5: "ticket", 7: "lucky"}.get(
            pool.type if pool else 0, "unknown"
        )
        opened = _time(pool.opened_at) if pool else None
        closed = _time(pool.closed_at) if pool else None
        name = pool.name if pool else None
        # 新池可能先出现在独立表，不能覆盖主表已经确认的非福袋。
        if pool is None and index and index["pools"].get(str(gid)) == [9]:
            opened, closed, name = index["meta"][str(gid)]
            kind = "lucky"
        # 国服 2018 春节七职阶的开闭时间均为 2000 年占位值。公告 2392，
        # Chaldea 2017_ukyaw3 的国服时间。仅修正这七个同值占位，不改真实时段。
        if (
            snapshot.region == "CN" and kind == "lucky" and 5000550 <= gid <= 5000556
            and opened == closed == 946656000
        ):
            opened, closed = 1518710400, 1519401540
        records.append(
            GachaRecord(
                gacha_id=gid,
                pulls=pulls,
                name=name,
                kind=cast(Literal["stone", "friend", "lucky", "ticket", "unknown"], kind),
                opened_at=opened,
                closed_at=closed,
                image_id=pool.image_id if pool and pool.image_id > 0 else None,
            )
        )
    return GachaHistory(
        region=snapshot.region,
        timezone=(
            "Asia/Taipei" if snapshot.region == "TW" else
            "Asia/Tokyo" if snapshot.region == "JP" else "Asia/Shanghai"
        ),
        captured_at=snapshot.captured_at,
        available="userGacha" in snapshot.tables,
        records=tuple(sorted(records, key=_default_order)),
    )


def lucky_bag_matches(
    snapshot: Snapshot, history: GachaHistory, servants: dict[str, Any],
    *, rosters: dict[str, list[int]] | None = None,
) -> dict[int, list[dict[str, Any]]]:
    """同秒实例只证明一张卡。重复实例、名册或时间冲突只供复核。"""
    if history.region != snapshot.region:
        raise CaptureError("MASTER_REGION_MISMATCH")
    bags = {r.gacha_id: r for r in history.records if r.pulls and r.kind == "lucky"}
    if not bags:
        return {}
    tables = (snapshot.tables.get("userSvt", ()), snapshot.tables.get("userSvtStorage", ()))
    cards = [
        card for table in tables for card in table
        if "sameSecondBagId" in card or "inferredBagId" in card
    ]
    if not cards:
        return {}
    # 同一实例同时出现在背包和保管室时，即使另一行没有时间，也不能自动归属。
    refs = {card["id"] for card in cards}
    duplicates = Counter(card["id"] for table in tables for card in table if card["id"] in refs)
    if rosters is None:
        rosters = _bag_rosters().get(history.region, {})
    seen: set[tuple[int, int, str]] = set()
    hits: Counter[tuple[int, int]] = Counter()
    reasons: dict[tuple[int, int], str] = {}
    matched: Counter[int] = Counter()
    inferred_times: dict[int, set[int]] = {}
    for card in cards:
        inferred = _count(card, "inferredBagId")
        gid = _count(card, "sameSecondBagId") or inferred
        sid, ts = _count(card, "svtId"), _count(card, "createdAt")
        if not gid or not sid or not ts or gid not in bags or str(sid) not in servants:
            continue
        roster = rosters.get(str(gid))
        if roster is None:
            continue
        bag, key = bags[gid], (gid, sid)
        if inferred:
            # 推算出的秒数不是原始抽卡时间。只有真实留存卡、名单和时段全部吻合
            # 才能采信，两个时刻都命中时整袋不扣。同一秒的双五星保留两张。
            if (
                history.region != "JP" or "sameSecondBagId" in card
                or not bag.opened_at or not bag.closed_at
                or not bag.opened_at <= ts < bag.closed_at
                or ts > snapshot.captured_at or sid not in roster
            ):
                continue
            inferred_times.setdefault(gid, set()).add(ts)
        instance = (gid, sid, str(card["id"]))
        if instance in seen:
            continue
        seen.add(instance)
        hits[key] += 1
        matched[gid] += 1
        if duplicates[card["id"]] != 1 or reasons.get(key) == "conflict":
            reasons[key] = "conflict"
        elif roster and sid not in roster:
            reasons[key] = "outside"
        elif not bag.opened_at or not bag.closed_at or bag.opened_at >= bag.closed_at:
            reasons[key] = "missing_period"
        elif not bag.opened_at <= ts < bag.closed_at:
            reasons[key] = "period"
        elif not roster:
            reasons[key] = "unknown"
    result: dict[int, list[dict[str, Any]]] = {}
    for (gid, sid), count in sorted(hits.items()):
        reason = reasons.get((gid, sid), "auto")
        if matched[gid] > bags[gid].pulls or len(inferred_times.get(gid, ())) > 1:
            reason = "conflict"
        hit: dict[str, Any] = {"svt_id": sid, "count": count, "reason": reason}
        if gid in inferred_times:
            hit["inferred"] = True
        result.setdefault(gid, []).append(hit)
    return result


def exchange_matches(
    snapshot: Snapshot, master: ReportMasterData, copies: dict[int, int],
    bags: dict[int, list[dict[str, Any]]],
) -> dict[int, dict[str, int]]:
    """只按本区商店的实际领取数校准效率榜。图鉴计数差不能证明或否定兑换。"""
    if snapshot.region != master.region:
        raise CaptureError("MASTER_REGION_MISMATCH")

    # 导入时已优先取完整表。仅有增量表时，每个已列商品的 num 仍是该商品累计领取数。
    # 先核查同一期自选有没有多个领取目标，不能按行顺序选一个。
    purchases = []
    groups: Counter[int] = Counter()
    for row in snapshot.tables.get("userShop", ()):
        key, count = _count(row, "shopId"), _count(row, "num")
        if not key or not count:
            continue
        product = master.servant_exchanges.get(key)
        if product:
            purchases.append((product, count))
            if product.selection_group:
                groups[product.selection_group] += count
    if not purchases:
        return {}
    matched: dict[int, Counter[str]] = {}
    for product, count in purchases:
        if (product.limit and count > product.limit) or groups[product.selection_group] > 1:
            continue
        matched.setdefault(product.svt_id, Counter())[product.kind] += count

    # 重复实例会虚增榜单宝数。福袋与兑换不能重复占用同一宝。
    cards = [c for t in ("userSvt", "userSvtStorage") for c in snapshot.tables.get(t, ())]
    ids = Counter(c.get("id") for c in cards)
    uncertain = {c.get("svtId") for c in cards if not c.get("id") or ids[c["id"]] > 1}
    reserved: Counter[int] = Counter()
    for hits in bags.values():
        for hit in hits:
            reserved[hit["svt_id"]] += hit["count"]

    return {
        sid: dict(sources)
        for sid, sources in matched.items()
        if sid not in uncertain and sources.total() + reserved[sid] <= copies.get(sid, 0)
    }


def lucky_bag_hints(
    snapshot: Snapshot, history: GachaHistory, servants: dict[str, Any],
    rosters: dict[str, list[int]], matches: dict[int, list[dict[str, Any]]],
) -> dict[int, int]:
    """保留原接口，未确认的多候选不能任选其一。"""
    reviews = lucky_bag_reviews(snapshot, history, servants, rosters, matches)
    return {gid: row["bag_hint"] for gid, row in reviews.items() if "bag_hint" in row}


def lucky_bag_reviews(
    snapshot: Snapshot, history: GachaHistory, servants: dict[str, Any],
    rosters: dict[str, list[int]], matches: dict[int, list[dict[str, Any]]],
    exchanges: dict[int, dict[str, int]] | None = None,
) -> dict[int, dict[str, Any]]:
    """合宝或出售后只提供线索。缺少任一整表或实例冲突时不做排除。"""
    if history.region != snapshot.region:
        raise CaptureError("MASTER_REGION_MISMATCH")
    tables = snapshot.tables
    if not all(t in tables for t in ("userSvt", "userSvtStorage", "userSvtCollection")):
        return {}
    cards = [c for t in ("userSvt", "userSvtStorage") for c in tables[t]]
    if any(not c.get("id") or not _count(c, "svtId") for c in cards):
        return {}
    if len({c["id"] for c in cards}) != len(cards):
        return {}
    # 每个实例只能解释一张原卡，不能用合宝等级代替实例数。
    held = Counter(c["svtId"] for c in cards)
    coins = {c["svtId"]: c for c in tables.get("userSvtCoin", ())}
    hints: dict[int, dict[str, Any]] = {}
    for bag in history.records:
        gid = bag.gacha_id
        if bag.kind != "lucky" or not bag.pulls or gid in matches:
            continue
        ids = rosters.get(str(gid), [])
        if not ids:
            continue
        counts = {sid: servants.get(str(sid), {}).get("copies") for sid in ids}
        if any(type(v) is not int or v < held[sid] for sid, v in counts.items()):
            continue
        possible = [
            sid for sid, copies in counts.items()
            if copies > held[sid] + sum((exchanges or {}).get(sid, {}).values())
        ]
        if not possible:
            continue
        clue = "copies"
        if bag.opened_at and bag.closed_at and bag.opened_at < bag.closed_at:
            # 同秒是币记录的变动，不代表一定获得从者。不能让它参与自动扣除。
            same = []
            overlap = []
            complete = True
            for sid in possible:
                coin = coins.get(sid, {})
                minute = _count(coin, "coinMatchMinute")
                if (
                    coin.get("sameSecondBagId") == gid and minute
                    and bag.opened_at <= minute * 60 and minute * 60 + 59 < bag.closed_at
                ):
                    same.append(sid)
                first, last = _count(coin, "coinFirstDay"), _count(coin, "coinLastDay")
                # 无从者币记录、从者币实装前的旧池都保留原有候选。按天粗筛只用于提示。
                if not first or not last or first > last:
                    complete = False
                elif first <= (bag.closed_at - 1) // 86400 and last >= bag.opened_at // 86400:
                    overlap.append(sid)
            if len(same) == 1:
                hints[gid] = {"bag_matches": [{"svt_id": same[0], "count": 1, "reason": "coin"}]}
                continue
            if same:
                possible, clue = same, "coin"
            elif complete and overlap and len(overlap) < len(possible):
                possible, clue = overlap, "window"
        if len(possible) == 1:
            hints[gid] = {"bag_hint": possible[0], "bag_clue": clue}
        else:
            hints[gid] = {"bag_candidates": possible, "bag_clue": clue}
    return hints


def gacha_page(
    history: GachaHistory,
    *,
    query: str = "",
    kind: str = "all",
    sort: str = "default",
    page: int = 1,
) -> dict[str, Any]:
    if (
        len(query) > 100
        or type(page) is not int
        or not 1 <= page <= 100_000
        or sort not in {"default", "recent", "pulls"}
        or kind not in {"all", "stone", "friend", "lucky", "ticket", "unknown"}
    ):
        raise CaptureError("DETAILS_QUERY_INVALID")
    needle = query.strip().casefold()
    records = [
        row
        for row in history.records
        if (kind == "all" or row.kind == kind)
        and (needle in (row.name or "").casefold() or needle in str(row.gacha_id))
    ]
    if sort == "recent":
        records.sort(key=lambda row: (-(row.opened_at or 0), -row.gacha_id))
    elif sort == "pulls":
        records.sort(key=lambda row: (-row.pulls, row.gacha_id))
    pages = max(1, (len(records) + 29) // 30)
    page = min(page, pages)
    return {
        "region": history.region,
        "timezone": history.timezone,
        "captured_at": history.captured_at,
        "available": history.available,
        "page": page,
        "pages": pages,
        "total": len(records),
        "summary": {"pulls": sum(row.pulls for row in records)},
        "rows": [row.model_dump(mode="json") for row in records[(page - 1) * 30 : page * 30]],
    }
