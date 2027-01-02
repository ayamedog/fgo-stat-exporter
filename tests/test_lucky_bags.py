"""福袋校准只用人工实例，覆盖国服和日服的导入、统计白名单与抽卡接口。"""

import copy
import json
from types import SimpleNamespace

import pytest

from fgo_local_exporter.reports import ReportBuilder
from fgo_local_exporter.statistics import export_statistics

JEANNE, ARCHER = 203200, 200200


@pytest.fixture(params=["CN", "JP"])
def case(request):
    reg = request.param
    gid, solo, start, end = (
        (5001546, 5001138, 1609344000, 1610258340)
        if reg == "CN"
        else (50010531, 50006541, 1577804400, 1578628740)
    )
    when = start + 37
    tables = {
        "userGame": [
            {
                "userId": 1,
                "friendCode": "0" * (12 if reg == "CN" else 9),
                "name": "人工校准",
                "lv": 100,
                "createdAt": 1500000000,
            }
        ],
        "userSvt": [
            {"id": 1, "svtId": JEANNE, "lv": 90, "treasureDeviceLv1": 5, "createdAt": when}
        ],
        "userSvtStorage": [],
        "userSvtCollection": [{"svtId": JEANNE, "totalGetNum": 5, "status": 2}],
        "userGacha": [
            {"gachaId": gid, "num": 11, "createdAt": str(when)},
            {"gachaId": solo, "num": 10},
        ],
        "userQuest": [],
    }
    raw = {
        "response": [{"nid": "login", "resCode": "00", "success": {}}],
        "cache": {"serverTime": 1800000000, "replaced": tables},
    }
    pool = SimpleNamespace(type=7, name="人工福袋", opened_at=start, closed_at=end, image_id=0)
    master = SimpleNamespace(
        region=reg,
        servants={
            sid: SimpleNamespace(
                rarity=rarity, playable=True, class_id=2, name="人工", obtains={"limited"}
            )
            for sid, rarity in ((JEANNE, 5), (ARCHER, 5), (100600, 5), (999001, 4))
        },
        gachas={
            gid: pool,
            solo: SimpleNamespace(
                type=1, name="普通", opened_at=1568026800, closed_at=1569823140, image_id=0
            ),
        },
    )
    return SimpleNamespace(
        doc=raw,
        reg=reg,
        gid=gid,
        solo=solo,
        master=master,
        pool=pool,
        when=when,
        tables=tables,
        card=tables["userSvt"][0],
        bag=tables["userGacha"][0],
    )


def inspect_bag(case, additions=None):
    original = copy.deepcopy(case.doc)
    data, stats = export_statistics(case.doc, allow_jp=True)
    assert case.doc == original and stats["region"] == case.reg
    safe = json.loads(data)["cache"]["replaced"]
    assert "createdAt" not in safe["userGacha"][0]
    builder = SimpleNamespace(
        revision=lambda: "fixture",
        _revision="fixture",
        master=lambda _: case.master,
        gacha_catalog=lambda _: case.master,
    )
    payload = ReportBuilder.gacha_draws(builder, data, additions=additions)
    rows = {row["id"]: row for row in payload["records"]}
    assert "bag_matches" not in rows[case.solo]
    assert "sameSecondBagId" not in json.dumps(payload)
    assert "createdAt" not in json.dumps(payload)
    assert rows[case.solo]["pulls"] == 10
    assert rows[case.gid]["pulls"] == case.bag["num"]
    return rows[case.gid].get("bag_matches", []), payload


def test_one_copy_per_card_even_if_np5(case):
    hits, report = inspect_bag(case)
    assert hits == [{"svt_id": JEANNE, "reason": "auto", "count": 1}]
    assert report["servants"][str(JEANNE)]["copies"] == 5
    case.tables["userSvtStorage"] = [case.tables["userSvt"].pop()]
    assert inspect_bag(case)[0] == hits


def test_multiple_ssrs_and_storage(case):
    case.tables["userSvtStorage"] = [
        {**case.card, "id": 2, "svtId": ARCHER},
        {**case.card, "id": 3, "treasureDeviceLv1": 1},
        {**case.card, "id": 4, "svtId": 999001},
    ]
    assert inspect_bag(case)[0] == [
        {"svt_id": ARCHER, "reason": "auto", "count": 1},
        {"svt_id": JEANNE, "reason": "auto", "count": 2},
    ]
    case.bag["num"] = 2
    assert [x["reason"] for x in inspect_bag(case)[0]] == ["conflict", "conflict"]


@pytest.mark.parametrize("missing", ["removed", "time", "other_second", "zero", "other", "future"])
def test_never_infer_from_collection_or_client_supplied_marker(case, missing):
    case.card["sameSecondBagId"] = case.gid
    case.bag["bag_matches"] = [{"svt_id": JEANNE, "reason": "auto", "count": 5}]
    if missing == "removed":
        case.tables["userSvt"].clear()
    elif missing == "time":
        case.bag.pop("createdAt")
    elif missing == "other_second":
        case.card["createdAt"] += 1
    elif missing == "zero":
        case.bag["num"] = 0
    elif missing == "other":
        case.pool.type = 1
    else:
        case.doc["cache"]["serverTime"] = case.when - 1
    assert not inspect_bag(case)[0]


def test_ambiguous_second_not_credited(case):
    case.tables["userGacha"][1]["createdAt"] = case.when
    assert not inspect_bag(case)[0]
    case.tables["userGacha"][1]["createdAt"] += 1
    assert inspect_bag(case)[0][0]["reason"] == "auto"


@pytest.mark.parametrize("same_time", [False, True])
def test_duplicate_instance_across_tables_never_credited(case, same_time):
    extra = dict(case.card)
    if not same_time:
        extra.pop("createdAt")
    case.tables["userSvtStorage"] = [extra]
    assert inspect_bag(case)[0] == [{"svt_id": JEANNE, "reason": "conflict", "count": 1}]


def test_window_roster_and_region(case, monkeypatch):
    from fgo_local_exporter.pickup_updates import _bundle as lookup

    case.pool.closed_at = case.when
    assert inspect_bag(case)[0][0]["reason"] == "period"
    case.pool.closed_at += 1
    case.pool.opened_at = case.when
    assert inspect_bag(case)[0][0]["reason"] == "auto"
    case.card["svtId"] = 100600
    assert inspect_bag(case)[0][0]["reason"] == "outside"
    case.card["svtId"] = JEANNE
    case.gid = 5000552 if case.reg == "CN" else 50001081
    case.master.gachas[case.gid] = case.pool
    case.bag["gachaId"] = case.gid
    assert inspect_bag(case)[0][0]["reason"] == "outside"
    with monkeypatch.context() as patch:
        patch.setitem(lookup(case.reg)["bags"], str(case.gid), [])
        assert inspect_bag(case)[0][0]["reason"] == "unknown"
    case.gid = 50010531 if case.reg == "CN" else 5001546
    case.master.gachas[case.gid] = case.pool
    case.bag["gachaId"] = case.gid
    assert not inspect_bag(case)[0]


@pytest.mark.parametrize("spoof", [True, -2, "123", 5001546])
def test_derived_marker_is_not_a_game_field(case, spoof):
    from fgo_stat_core.features.capture_import.parser import parse_capture

    case.card["sameSecondBagId"] = spoof
    case.bag.pop("createdAt")
    snap = parse_capture(
        json.dumps(case.doc).encode(), bytes(32), report_fields=True, allow_jp=True
    )
    assert "sameSecondBagId" not in snap.tables["userSvt"][0]
    safe, _ = export_statistics(case.doc, allow_jp=True)
    assert b"sameSecondBagId" not in safe
    assert not inspect_bag(case)[0]


def test_new_roster_and_new_ssr_can_arrive_before_master(case):
    case.gid = 88005555
    case.bag["gachaId"] = case.gid
    sid = 8099001
    case.card["svtId"] = sid
    case.tables["userSvtCollection"][0]["svtId"] = sid
    key = str(case.gid)
    delta = {
        "svts": {str(sid): [998, 2, "人工新增", 1, 0, ""]},
        "pools": {key: [9]},
        "meta": {key: [case.when, case.when + 100, "人工新福袋"]},
        "bags": {key: []},
    }
    assert not inspect_bag(case)[0]
    assert inspect_bag(case, {case.reg: delta})[0][0]["reason"] == "unknown"
    delta["bags"][key] = [sid]
    hits, payload = inspect_bag(case, {case.reg: delta})
    assert hits == [{"svt_id": sid, "count": 1, "reason": "auto"}]
    assert payload["servants"][str(sid)]["copies"] == 5
    case.master.gachas[case.gid] = case.pool
    case.pool.type = 1
    assert not inspect_bag(case, {case.reg: delta})[0]


def test_missing_opening_window_or_conflicting_evidence(case):
    case.pool.closed_at = case.pool.opened_at
    assert inspect_bag(case)[0][0]["reason"] == "missing_period"
    case.card["svtId"] = 100600
    assert inspect_bag(case)[0][0]["reason"] == "outside"
    case.tables["userSvtStorage"] = [dict(case.card), {**case.card, "id": 3}]
    assert inspect_bag(case)[0][0]["reason"] == "conflict"


def test_hint_is_only_for_review_and_requires_complete_tables(case):
    from fgo_stat_core.features.report.gacha_records import build_gacha_history, lucky_bag_hints

    snap = SimpleNamespace(region=case.reg, tables=case.tables, captured_at=1800000000)
    bags = {str(case.gid): [JEANNE, ARCHER]}
    history = build_gacha_history(snap, case.master)
    svts = {str(JEANNE): {"copies": 5}, str(ARCHER): {"copies": 0}}

    def hints():
        return lucky_bag_hints(snap, history, svts, bags, {})

    assert hints() == {case.gid: JEANNE}
    assert lucky_bag_hints(snap, history, svts, bags, {case.gid: [{}]}) == {}
    for invalid in (1, -1, True, None):
        svts[str(ARCHER)]["copies"] = invalid
        assert hints() == {}
    svts[str(ARCHER)]["copies"] = 0
    case.tables["userSvtStorage"].append(dict(case.card))
    assert hints() == {}
    case.tables.pop("userSvtStorage")
    assert hints() == {}


def test_every_archived_bag_servant_pair_and_one_outsider(case):
    from fgo_local_exporter.pickup_updates import _bundle as lookup
    from fgo_stat_core.features.report.gacha_pickups import mark_lucky_cards
    from fgo_stat_core.features.report.gacha_records import build_gacha_history, lucky_bag_matches

    index = lookup(case.reg)
    servants = index["svts"]
    count = 0
    for key, ids in index["bags"].items():
        if not ids:
            continue  # 新开池没有名单时只可核对，不能伪造命中。
        gid = int(key)
        start, end, _ = index["meta"][key]
        ts = start
        if case.reg == "CN" and 5000550 <= gid <= 5000556:
            assert start == end == 946656000
            ts = 1518710400
        other = next(int(n) for n in servants if int(n) not in ids)
        for sid in [*ids, other]:
            tables = {
                "userGacha": [{"gachaId": gid, "createdAt": ts, "num": 11}],
                "userSvt": [{"id": 1, "svtId": sid, "createdAt": ts}],
            }
            snap = SimpleNamespace(region=case.reg, tables=tables, captured_at=ts + 1)
            mark_lucky_cards(tables, case.reg, ts + 1)
            history = build_gacha_history(snap, case.master, index=index)
            hits = lucky_bag_matches(snap, history, servants, rosters=index["bags"])
            reason = "outside" if sid == other else "auto"
            assert hits == {gid: [{"svt_id": sid, "count": 1, "reason": reason}]}
            count += int(sid != other)
    assert count >= (2033 if case.reg == "CN" else 2607)


@pytest.mark.parametrize("offset", [0, 86400])
def test_missing_time_is_region_scoped_verified_and_private(case, offset):
    case.bag.pop("createdAt")
    case.bag["freeDrawAt"] = str(case.when - offset)
    hits, payload = inspect_bag(case)
    expected = [{"svt_id": JEANNE, "reason": "auto", "count": 1, "inferred": True}]
    assert hits == (expected if case.reg == "JP" else [])
    body, _ = export_statistics(case.doc, allow_jp=True)
    assert b"freeDrawAt" not in body and b"inferredBagId" not in json.dumps(payload).encode()
    assert json.loads(body)["cache"]["replaced"]["userGacha"][0] == {
        "gachaId": case.gid, "num": 11
    }
    case.bag["createdAt"] = case.when - 1
    assert not inspect_bag(case)[0]  # 不用另一时刻推翻已有的原始时间。
    case.bag["createdAt"] = case.when
    assert inspect_bag(case)[0] == [{"svt_id": JEANNE, "reason": "auto", "count": 1}]


@pytest.mark.parametrize("bad", [True, -1, 0, [], {}, "９" * 10, "9" * 200, 10**15, 1.25])
def test_bad_free_time_is_not_a_reason_to_reject_the_account(case, bad):
    case.bag.pop("createdAt")
    case.bag["freeDrawAt"] = bad
    case.card["inferredBagId"] = case.gid
    case.tables["userSvtCoin"] = [{
        "svtId": JEANNE, "num": 1, "createdAt": bad, "updatedAt": bad,
        "coinFirstDay": 1, "coinLastDay": 2, "coinMatchMinute": case.when // 60,
        "sameSecondBagId": case.gid,
    }]
    hits, _ = inspect_bag(case)
    assert hits == []
    body, _ = export_statistics(case.doc, allow_jp=True)
    for key in (b"freeDrawAt", b"inferredBagId", b"coinFirstDay", b"coinLastDay",
                b"coinMatchMinute", b"sameSecondBagId"):
        assert key not in body


def test_two_possible_seconds_and_a_second_pool_block_automatic_credit(case):
    case.bag.pop("createdAt")
    case.bag["freeDrawAt"] = case.when
    case.tables["userSvtStorage"] = [
        {**case.card, "id": 2, "svtId": ARCHER, "createdAt": case.when + 86400}
    ]
    expected = ["conflict", "conflict"] if case.reg == "JP" else []
    assert [r["reason"] for r in inspect_bag(case)[0]] == expected
    case.tables["userSvtStorage"][0]["createdAt"] = case.when
    assert [r["reason"] for r in inspect_bag(case)[0]] == (
        ["auto", "auto"] if case.reg == "JP" else []
    )
    case.tables["userGacha"][1]["createdAt"] = case.when
    assert not inspect_bag(case)[0]
    case.tables["userGacha"][1].pop("createdAt")
    case.tables["userGacha"][1]["freeDrawAt"] = case.when - 86400
    assert not inspect_bag(case)[0]


@pytest.mark.parametrize("why", ["off_second", "closed", "outside", "future", "empty", "stone"])
def test_fallback_requires_every_piece_of_evidence(case, why):
    case.bag.pop("createdAt")
    case.bag["freeDrawAt"] = case.when - 86400
    if why == "off_second":
        case.card["createdAt"] += 1
    elif why == "closed":
        case.pool.closed_at = case.when
    elif why == "outside":
        case.card["svtId"] = 100600
    elif why == "future":
        case.doc["cache"]["serverTime"] = case.when - 1
    elif why == "empty":
        case.bag["num"] = 0
    else:
        case.pool.type = 1
    assert inspect_bag(case)[0] == []


def test_coin_only_is_a_review_item_never_automatic(case):
    case.card["createdAt"] = case.when - 60000
    if case.reg == "JP":
        case.bag.pop("createdAt")
        case.bag["freeDrawAt"] = case.when - 86400
    case.tables["userSvtCoin"] = [{
        "svtId": JEANNE, "num": 1, "createdAt": case.when - 60000,
        "updatedAt": str(case.when),
    }]
    hits, payload = inspect_bag(case)
    assert hits == [{"svt_id": JEANNE, "count": 1, "reason": "coin"}]
    assert not any(k in json.dumps(payload) for k in (
        "coinFirstDay", "coinLastDay", "coinMatchMinute", "updatedAt", "freeDrawAt"
    ))
    case.card["createdAt"] = case.when
    assert [x["reason"] for x in inspect_bag(case)[0]] == ["auto"]
    case.card["createdAt"] -= 60000
    case.tables["userGacha"][1]["createdAt"] = case.when
    assert not inspect_bag(case)[0]
    case.tables["userGacha"][1].pop("createdAt")
    case.card["treasureDeviceLv1"] = 1
    case.tables["userSvtCollection"][0]["totalGetNum"] = 1
    assert not inspect_bag(case)[0]  # 唯一的一宝已有完整留存，不能再扣掉同一张。


def test_coin_signal_cannot_reuse_an_exchange_or_a_retained_copy(case):
    from fgo_stat_core.features.report.gacha_records import build_gacha_history, lucky_bag_reviews

    case.card["createdAt"] -= 60000
    case.tables["userSvtCoin"] = [{
        "svtId": JEANNE, "sameSecondBagId": case.gid, "coinMatchMinute": case.when // 60
    }]
    snap = SimpleNamespace(region=case.reg, tables=case.tables, captured_at=1800000000)
    history = build_gacha_history(snap, case.master)
    svts = {str(JEANNE): {"copies": 2}}
    args = snap, history, svts, {str(case.gid): [JEANNE]}, {}
    assert lucky_bag_reviews(*args)[case.gid]["bag_matches"][0]["reason"] == "coin"
    assert not lucky_bag_reviews(*args, exchanges={JEANNE: {"uso": 1}})
    assert not lucky_bag_reviews(*args, exchanges={JEANNE: {"ticket": 1}})
    svts[str(JEANNE)]["copies"] = 1
    assert not lucky_bag_reviews(*args)


def test_multiple_candidates_are_hints_not_hits(case):
    case.card["createdAt"] -= 90000
    case.tables["userSvtCollection"].append({"svtId": ARCHER, "status": 2, "totalGetNum": 2})
    case.tables["userSvtCoin"] = [
        {"svtId": sid, "num": 1, "createdAt": case.when - 90000, "updatedAt": case.when + 1}
        for sid in (JEANNE, ARCHER)
    ]

    def review():
        hits, payload = inspect_bag(case)
        assert not hits
        return next(r for r in payload["records"] if r["id"] == case.gid)

    assert set(review()["bag_candidates"]) == {JEANNE, ARCHER}
    for row in case.tables["userSvtCoin"]:
        row["updatedAt"] = case.when
    assert review()["bag_clue"] == "coin"
    for row in case.tables["userSvtCoin"]:
        row["updatedAt"] = case.when + 1
    case.tables["userSvtCoin"][1]["updatedAt"] = case.when - 90000
    one = review()
    assert one["bag_hint"] == JEANNE and one["bag_clue"] == "window"
    # 不能恰好因某一位没有币时间就把他筛成唯一候选。
    case.tables["userSvtCoin"][0].pop("createdAt")
    assert set(review()["bag_candidates"]) == {JEANNE, ARCHER}
    assert review()["bag_clue"] == "copies"
    case.tables["userSvtCoin"][0]["createdAt"] = case.when - 90000
    case.tables.pop("userSvtStorage")
    assert "bag_hint" not in review()


def test_durga_new_year_and_all_archived_fallback_pairs():
    from fgo_local_exporter.pickup_updates import _bundle as lookup
    from fgo_stat_core.features.report.gacha_pickups import mark_lucky_cards
    from fgo_stat_core.features.report.gacha_records import build_gacha_history, lucky_bag_matches

    # 仅使用公开编号与人造时间。三服每一条福袋名单都走正反例。
    for region, expected in (("CN", 2033), ("JP", 2607), ("TW", 1493)):
        index = lookup(region)
        master = SimpleNamespace(region=region, gachas={})
        assert set(index["bags"]) == {
            key for key, category in index["pools"].items() if category == [9]
        }
        pairs = 0
        for key, roster in index["bags"].items():
            # 即使未来新增的福袋尚无公开名单，也要检查名单外实例不得自动命中。
            assert len(roster) == len(set(roster))
            gid = int(key)
            ts = index["meta"][key][0] + 91
            if region == "CN" and 5000550 <= gid <= 5000556:
                ts = 1518710491
            outsider = next(int(s) for s in index["svts"] if int(s) not in roster)
            for sid in [*roster, outsider]:
                for clock in ("exact", "free", "plus_day"):
                    field = "createdAt" if clock == "exact" else "freeDrawAt"
                    tables = {
                        "userGacha": [{
                            "gachaId": gid, "num": 11,
                            field: ts - (86400 if clock == "plus_day" else 0),
                        }],
                        "userSvtStorage": [{"svtId": sid, "createdAt": ts, "id": 1}],
                    }
                    snap = SimpleNamespace(region=region, tables=tables, captured_at=ts + 2)
                    mark_lucky_cards(tables, region, ts + 2)
                    history = build_gacha_history(snap, master, index=index)
                    hits = lucky_bag_matches(
                        snap, history, index["svts"], rosters=index["bags"]
                    )
                    allowed = (region == "JP" or clock == "exact") and sid != outsider
                    active = [h for h in hits.get(gid, []) if h["reason"] == "auto"]
                    assert len(active) == int(allowed), (region, gid, sid, clock)
                    if allowed:
                        assert active[0]["count"] == 1 and active[0]["svt_id"] == sid
                        assert bool(active[0].get("inferred")) == (clock != "exact")
                pairs += int(sid != outsider)
        assert pairs == sum(map(len, index["bags"].values())) >= expected
        if region == "JP":
            assert 204800 in index["bags"]["50045161"]
