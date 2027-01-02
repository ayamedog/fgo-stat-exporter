"""人工账户通过三服统计白名单和实际排行榜入口，不保存任何玩家数据。"""

import copy
import json
from dataclasses import replace
from types import SimpleNamespace

import pytest

from fgo_local_exporter.pickup_updates import pickup_index
from fgo_local_exporter.reports import ReportBuilder
from fgo_local_exporter.statistics import export_statistics
from fgo_stat_core.contracts.models import CaptureError, Snapshot
from fgo_stat_core.contracts.report_master import (
    GachaMaster,
    ReportMasterData,
    ServantExchange,
    ServantMaster,
)
from fgo_stat_core.features.capture_import.parser import parse_capture
from fgo_stat_core.features.report.calculator import build_report
from fgo_stat_core.features.report.gacha_pickups import (
    exchange_product,
    exchange_targets,
    mark_pickup_counts,
)
from fgo_stat_core.features.report.gacha_records import exchange_matches

SABER = 100100
SHOPS = {4000001: 7, 80288002: 1, 80335002: 12, 80467001: 1}
PRODUCTS = [
    # 商店编号、支付类型、商品类型、目标、道具、价格、限购、活动
    (4000001, 9, 4, SABER, 17, 10, 0, 0),
    (80288002, 6, 21, SABER, 94049001, 1, 1, 80288),
    (80335002, 13, 4, SABER, 0, 0, 1, 0),
    (80467001, 6, 5, 8046701, 94093701, 1, 1, 80467),
]


def rows():
    return [
        {
            "id": key,
            "shopType": SHOPS[key],
            "payType": pay,
            "purchaseType": purchase,
            "targetIds": [target],
            "setNum": 1,
            "itemIds": [item],
            "prices": [price],
            "limitNum": limit,
            "eventId": event,
        }
        for key, pay, purchase, target, item, price, limit, event in PRODUCTS
    ]


def catalog(region):
    targets = exchange_targets(region, [] if region == "TW" else rows(), SHOPS)
    assert targets == {
        4000001: (SABER, "uso", 0, 0),
        80288002: (SABER, "ticket", 1, 80288),
        80335002: (SABER, "special", 1, -1),
        80467001: (SABER, "bundle", 1, 80467),
    }
    return ReportMasterData(
        "test",
        0,
        region=region,
        shop_types=SHOPS,
        servant_exchanges={k: ServantExchange(*v) for k, v in targets.items()},
        servants={
            SABER: ServantMaster(SABER, "人工五星", 5, "saber", True, True, frozenset({"limited"})),
        },
    )


def draw(master, data):
    builder = SimpleNamespace(
        revision=lambda: "fixture",
        _revision="fixture",
        master=lambda _, **kwargs: master,
        _taiwan=lambda additions: pickup_index("TW", additions),
    )
    return ReportBuilder.gacha_draws(builder, data)


@pytest.mark.parametrize("region", ["CN", "JP", "TW"])
@pytest.mark.parametrize("section", ["replaced", "updated", "both", "missing"])
def test_exchange_projection(region, section):
    master = catalog(region)
    game = {
        "userId": 1,
        "friendCode": "0" * (12 if region == "CN" else 9),
        "name": "人工账户",
        "lv": 100,
        "createdAt": 1578000000,
    }
    if region == "TW":
        game["rkchannel"] = 1000
    tables = {
        "userGame": [game],
        "userGacha": [{"gachaId": 5001138, "num": 11}],
        "userSvt": [
            {"id": 1, "svtId": SABER, "lv": 90, "treasureDeviceLv1": 5, "createdAt": 1680000000},
        ],
        "userSvtStorage": [
            {"id": 2, "svtId": SABER, "lv": 1, "treasureDeviceLv1": 1, "createdAt": 1681000000},
        ],
        "userSvtCollection": [
            {
                "svtId": SABER,
                "totalGetNum": 4,
                "getNum": 3,
                "status": 2,
                "exchanges": {"uso": 200},
            }
        ],
        "userQuest": [],
    }
    raw = {
        "response": [{"nid": "login", "resCode": "00", "success": {}}],
        "cache": {"serverTime": 1798732800, "replaced": tables, "updated": {}},
    }
    if section != "missing":
        target = "replaced" if section == "both" else section
        raw["cache"][target]["userShop"] = [
            {"shopId": str(key), "num": "2" if key == 4000001 else "1", "svtId": 999}
            for key in SHOPS
        ]
        if section == "both":
            raw["cache"]["updated"]["userShop"] = [{"shopId": 4000001, "num": 1}]
    original = copy.deepcopy(raw)
    safe, stats = export_statistics(raw, allow_jp=True, allow_tw=True)
    assert raw == original and stats["region"] == region and b"exchanges" not in safe
    result = draw(master, safe)
    assert len(result["records"]) == 1 and result["records"][0]["pulls"] == 11
    unit = result["servants"][str(SABER)]
    assert unit["copies"] == 6
    if section != "missing":
        assert unit["exchanges"] == {"uso": 2, "ticket": 1, "special": 1, "bundle": 1}
    else:
        assert "exchanges" not in unit
    assert "shopId" not in json.dumps(result)


@pytest.mark.parametrize("section", ["replaced", "updated"])
@pytest.mark.parametrize(
    "shop, event, item, kind",
    [
        (80335013, 0, 0, "special"),
        (80501016, 80501, 94137701, "ticket"),
        (80630017, 80630, 94162101, "ticket"),
    ],
)
def test_cn_medb_choice_keeps_the_2019_pool_but_excludes_the_only_copy(
    section, shop, event, item, kind
):
    sid = 401300
    product = rows()[1 if event else 2] | {
        "id": shop,
        "eventId": event,
        "itemIds": [item],
        "targetIds": [sid],
    }
    matches = exchange_targets("CN", [product], {shop: product["shopType"]})
    master = replace(
        catalog("CN"),
        servants={
            sid: ServantMaster(sid, "女王梅芙", 5, "rider", True, True, frozenset({"story"})),
        },
        servant_exchanges={shop: ServantExchange(*matches[shop])},
    )
    data = {
        "response": [{"nid": "login", "resCode": "00", "success": {}}],
        "cache": {
            "serverTime": 1798732800,
            "updated": {},
            "replaced": {
                "userGame": [
                    {
                        "userId": 1,
                        "friendCode": "0" * 12,
                        "name": "人工测试",
                        "lv": 100,
                        "createdAt": 1500000000,
                    }
                ],
                "userGacha": [{"gachaId": 5001104, "num": 9}],
                "userSvt": [{"id": 1, "svtId": sid, "lv": 90, "treasureDeviceLv1": 1}],
                "userSvtStorage": [],
                "userSvtCollection": [{"svtId": sid, "status": 2, "totalGetNum": 1, "getNum": 1}],
                "userQuest": [],
            },
        },
    }
    data["cache"][section]["userShop"] = [{"shopId": shop, "num": 1}]
    safe, _ = export_statistics(data, allow_jp=True, allow_tw=True)
    result = draw(master, safe)
    assert [(r["id"], r["pulls"]) for r in result["records"]] == [(5001104, 9)]
    unit = result["servants"][str(sid)]
    assert unit["copies"] == 1 and unit["exchanges"] == {kind: 1}


def test_products_require_exact_evidence():
    uso, ticket, special, bundle = rows()
    for product in (uso, ticket, special, bundle):
        for change in (
            {"targetIds": []},
            {"targetIds": [1, 2]},
            {"targetIds": [True]},
            {"setNum": 2},
            {"prices": [True]},
            {"payType": 0},
            {"itemIds": []},
            {"limitNum": -1},
        ):
            assert exchange_product(product | change, {8046701: SABER}) is None
    assert exchange_product(bundle, {}) is None
    assert exchange_product(bundle | {"eventId": 88}, {8046701: SABER}) is None
    assert exchange_targets("CN", [uso, uso], SHOPS) == {}
    assert exchange_targets("JP", [], SHOPS) == {}
    assert exchange_targets("TW", [uso], {4000001: 1}) == {}
    assert exchange_targets("TW", [], {4000152: 7})[4000152][0] == 203200
    assert exchange_targets("CN", [], {4000152: 7}) == {}


@pytest.mark.parametrize("region", ["CN", "JP", "TW"])
def test_count_guards_and_independent_bag_credit(region):
    master = catalog(region)
    master.servant_exchanges[123456] = ServantExchange(203200, "ticket", 1, 80288)

    def check(shop, total, obtained, actual, *, count=1, bag=0, conflict=False, duplicate=False):
        purchases = [{"shopId": shop, "num": count}]
        if conflict:
            purchases.append({"shopId": 123456, "num": 1})
        card = {"id": 1, "svtId": SABER}
        snapshot = Snapshot(
            "v1",
            region,
            "test",
            1798732800,
            {
                "userShop": tuple(purchases),
                "userSvt": (card,),
                "userSvtStorage": (card,) if duplicate else (),
                "userSvtCollection": (
                    {
                        "svtId": SABER,
                        "status": 2,
                        "totalGetNum": total,
                        "getNum": obtained,
                    },
                ),
            },
        )
        raw = {SABER: max(1, total, obtained, actual)}
        matches = {77: [{"svt_id": SABER, "count": bag}]} if bag else {}
        other = replace(master, region="JP" if region != "JP" else "TW")
        with pytest.raises(CaptureError, match="MASTER_REGION_MISMATCH"):
            exchange_matches(snapshot, other, raw, matches)
        assert exchange_matches(snapshot, master, {SABER: 0}, matches) == {}
        return exchange_matches(snapshot, master, raw, matches)

    assert check(4000001, 3, 3, 3, count=2, bag=1) == {SABER: {"uso": 2}}
    assert check(4000001, 1, 1, 1, bag=1) == {}
    assert check(4000001, 1, 1, 1, count=2) == {}
    assert check(4000001, 2, 2, 1) == {SABER: {"uso": 1}}
    assert check(4000001, 1, 1, 1, duplicate=True) == {}
    assert check(4000001, 1, 1, 1, count=0) == {}
    assert check(80288002, 2, 1, 2, count=2) == {}
    assert check(80288002, 2, 1, 2, conflict=True) == {}
    assert check(80288002, 2, 2, 2) == {SABER: {"ticket": 1}}
    assert check(80288002, 0, 0, 1) == {SABER: {"ticket": 1}}
    assert check(80288002, 2, 1, 2) == {SABER: {"ticket": 1}}
    # 已契约时榜单至少记一宝，即使旧图鉴计数为零，这一宝也能由明确兑换解释。
    assert check(80335002, 0, 0, 0) == {SABER: {"special": 1}}
    assert check(80335002, 0, 0, 1) == {SABER: {"special": 1}}
    assert check(80335002, 1, 1, 1) == {SABER: {"special": 1}}
    assert check(80467001, 3, 3, 3) == {SABER: {"bundle": 1}}
    assert check(80467001, 3, 3, 4) == {SABER: {"bundle": 1}}
    assert check(987654, 2, 1, 1) == {}


@pytest.mark.parametrize("region", ["CN", "JP", "TW"])
def test_charts_do_not_consume_efficiency_adjustments(region):
    master = replace(
        catalog(region),
        gachas={
            1001: GachaMaster(1001, "人工普通池", 1, 1, 2),
            2001: GachaMaster(2001, "人工福袋", 7, 1, 2),
        },
    )
    snapshot = Snapshot(
        "test",
        region,
        "test",
        1798732800,
        {
            "userGacha": ({"gachaId": 1001, "num": 110}, {"gachaId": 2001, "num": 11}),
            "userSvtCollection": (
                {
                    "svtId": SABER,
                    "status": 2,
                    "totalGetNum": 4,
                    "getNum": 3,
                },
            ),
            "userShop": tuple({"shopId": key, "num": 1} for key in SHOPS),
        },
    )
    old = replace(master, servant_exchanges={})
    previous = build_report(snapshot, old, generated_at=snapshot.captured_at)
    current = build_report(snapshot, master, generated_at=snapshot.captured_at)
    assert previous.model_dump(mode="json") == current.model_dump(mode="json")
    estimate = current.summon_estimate.value
    assert estimate.ssr_acquisitions_before_guarantee == 4
    assert estimate.adjusted_ssr_acquisitions == 3
    assert estimate.adjusted_pulls == 121 and estimate.pulls_after_guarantee == 120


@pytest.mark.parametrize(
    ("region", "first", "second"),
    [
        ("CN", (8, 5002314), (40, 5002346)),
        ("JP", (39, 50018531), (190, 50020251)),
        ("TW", (2023051230, 5002210), (2023051293, 5002346)),
    ],
)
def test_pickup_projection_only_for_draws(region, first, second):
    game = {
        "userId": 1, "name": "人工账户", "lv": 100, "createdAt": 1578000000,
        "friendCode": "0" * (12 if region == "CN" else 9),
    }
    if region == "TW":
        game["rkchannel"] = 1000
    counters = [
        {"userId": "1", "gachaPickupCollateralGroupId": str(group), "type": "1",
         "rarity": 5, "getNum": str(n), "stackLoseNum": 11 - n, "createdAt": 1700000001}
        for n, (group, _) in enumerate((first, second))
    ]
    tables = {
        "userGame": [game],
        "userGacha": [{"gachaId": gid, "num": 11} for _, gid in (first, second)],
        "userSvt": [{"id": 1, "svtId": SABER, "lv": 90, "treasureDeviceLv1": 3,
                     "createdAt": 1680000000}],
        "userSvtCollection": [{"svtId": SABER, "status": 2, "getNum": 3, "totalGetNum": 3,
                               "pickupCopies": 99, "pickupPoolIds": [999]}],
        "userQuest": [],
    }
    raw = {
        "response": [{"nid": "login", "resCode": "00", "success": {}}],
        "cache": {"serverTime": 1798732800, "replaced": tables, "updated": {}},
    }
    master = catalog(region)

    def read():
        original = copy.deepcopy(raw)
        safe, stats = export_statistics(raw, allow_jp=True, allow_tw=True)
        assert raw == original and stats["region"] == region
        assert b"Collateral" not in safe and b"stackLoseNum" not in safe
        assert b"1700000001" not in safe and b"pickupCopies\":99" not in safe
        result = draw(master, safe)
        snap = parse_capture(safe, bytes(32), report_fields=True, allow_jp=True, allow_tw=True)
        assert "pickupCopies" not in snap.tables["userSvtCollection"][0]
        report = build_report(snap, master, generated_at=snap.captured_at)
        # 首次长图和榜单可能共用带内部标记的快照，仍须与单独出图完全相同。
        shared = parse_capture(
            safe, bytes(32), report_fields=True, allow_jp=True, allow_tw=True, projected_bags=True
        )
        projected = build_report(shared, master, generated_at=shared.captured_at)
        assert projected.model_dump(mode="json") == report.model_dump(mode="json")
        return result, report.model_dump(mode="json")

    old, baseline = read()
    assert "pickup" not in old["servants"][str(SABER)]
    raw["cache"]["updated"]["userGachaPickupCollateral"] = counters
    assert read() == (old, baseline)
    tables["userGachaPickupCollateral"] = raw["cache"]["updated"].pop("userGachaPickupCollateral")
    result, report = read()
    assert result["records"] == old["records"] and report == baseline
    new = result["servants"][str(SABER)]
    assert new["copies"] == 3
    assert new.pop("pickup") == {"copies": 1, "pools": [first[1], second[1]]}
    assert result == old
    counters.pop()
    assert read()[0]["servants"][str(SABER)]["pickup"] == {"copies": 0, "pools": [first[1]]}


@pytest.mark.parametrize(
    ("region", "group", "gids"),
    [
        ("CN", 1367, [5003763, 5003947, 5004131, 5004315]),
        ("JP", 1271, [50032751, 50034591, 50036431, 50038271]),
    ],
)
def test_shared_pity_group_is_counted_once(region, group, gids):
    tables = {"userGacha": [{"gachaId": g, "num": 11} for g in reversed(gids)],
              "userSvtCollection": [{"svtId": SABER}]}
    counter = {"userId": 1, "gachaPickupCollateralGroupId": group, "type": 1,
               "rarity": 5, "getNum": 2, "stackLoseNum": 20}
    mark_pickup_counts(tables, region, 1, [counter])
    assert tables["userSvtCollection"] == [
        {"svtId": SABER, "pickupCopies": 2, "pickupPoolIds": gids}
    ]


@pytest.mark.parametrize("bad", [
    {"userId": 2}, {"type": 2}, {"rarity": 4}, {"getNum": -1}, {"getNum": True},
    {"getNum": None}, {"getNum": "1.0"}, {"getNum": 0, "stackLoseNum": 3},
    {"stackLoseNum": None}, {"stackLoseNum": 11}, {"getNum": 12},
    {"gachaPickupCollateralGroupId": 2023051293}, {"gachaPickupCollateralGroupId": 39},
])
def test_invalid_pity_cannot_reduce_copies(bad):
    tables = {"userGacha": [{"gachaId": 5002346, "num": 11}],
              "userSvtCollection": [{"svtId": SABER}]}
    counter = {"userId": 1, "gachaPickupCollateralGroupId": 40, "type": 1, "rarity": 5,
               "getNum": 1, "stackLoseNum": 2}
    for rows in ([dict(counter, **bad)], [counter, counter], None, [None], []):
        mark_pickup_counts(tables, "CN", 1, rows)
        assert tables["userSvtCollection"] == [{"svtId": SABER}]
