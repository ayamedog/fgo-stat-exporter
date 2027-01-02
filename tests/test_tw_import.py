"""台服文件和独立更新回归，所有账号数据均为人工构造。"""

import copy
import hashlib
import json
import os
import subprocess
import sys
import threading
from types import SimpleNamespace

import pytest

from fgo_local_exporter.errors import ExportError
from fgo_local_exporter.mobile import bounded_import
from fgo_local_exporter.pickup_updates import PickupStore, pickup_index
from fgo_local_exporter.reports import ReportBuilder
from fgo_stat_core.contracts.models import CaptureError
from fgo_stat_core.features.capture_import.parser import parse_capture
from fgo_stat_core.features.report.gacha_pickups import resolve_gacha_pickup_ids
from fgo_stat_core.infrastructure.report_master import taiwan_catalog

BAG, WHEN, JEANNE = 5003019, 1790176089, 203200


def fixture():
    return {
        "response": [{"nid": "login", "resCode": "00", "success": {}}],
        "cache": {
            "serverTime": 1798732800,
            "replaced": {
                "userGame": [
                    {
                        "userId": 1,
                        "friendCode": "000000001",
                        "appuid": "artificial",
                        "name": "台服人工验收",
                        "lv": 140,
                        "createdAt": 1525000000,
                    }
                ],
                "userSvt": [
                    {
                        "id": 1,
                        "svtId": JEANNE,
                        "lv": 90,
                        "treasureDeviceLv1": 5,
                        "createdAt": WHEN,
                    }
                ],
                "userSvtStorage": [],
                "userSvtCollection": [{"svtId": JEANNE, "status": 2, "totalGetNum": 5}],
                "userGacha": [
                    *[{"gachaId": gid, "num": 11} for gid in range(5001138, 5001147)],
                    {"gachaId": BAG, "num": 11, "createdAt": WHEN},
                    {"gachaId": 5002125, "num": 12},
                    {"gachaId": 89999991, "num": 7, "createdAt": 1642859000},
                ],
                "userQuest": [],
            },
            "updated": {"mstTotalLogin": [{"script": {"banner": "https://fate-go.com.tw/test"}}]},
        },
    }


def draws(projected, delta=None):
    builder = SimpleNamespace(
        revision=lambda: "test",
        _revision="test",
        master=lambda r, tw_index: taiwan_catalog(tw_index),
        _taiwan=lambda additions: pickup_index("TW", additions),
    )
    return ReportBuilder.gacha_draws(builder, projected, additions=delta)


@pytest.mark.parametrize("marker", ["modern", "legacy", "manual"])
def test_desktop_worker_and_mobile_produce_same_statistics(marker, hmac_key):
    doc = fixture()
    if marker != "modern":
        doc["cache"].pop("updated")
    if marker == "legacy":
        doc["cache"]["replaced"]["userGame"][0]["rkchannel"] = "1000"
    raw = json.dumps(doc, ensure_ascii=False, indent=2).encode()
    hint = "TW" if marker == "manual" else ""
    body, preview, original = bounded_import(raw, import_region=hint)
    assert original == raw and preview["region"] == "TW" and preview["timezone"] == "Asia/Taipei"
    assert bool(preview.get("manual_region")) == bool(hint)
    assert all(x not in body for x in (b"appuid", b"fate-go.com.tw", b"mstTotalLogin"))
    result = subprocess.run(
        [sys.executable, "-B", "-m", "fgo_local_exporter.import_worker"],
        input=raw,
        capture_output=True,
        timeout=15,
        check=True,
        env={**os.environ, "FGO_IMPORT_REGION": hint},
    )
    stream = result.stdout
    assert stream[:1] == b"J" and not result.stderr
    offset = 9 + int.from_bytes(stream[1:5], "big")
    assert int.from_bytes(stream[5:9], "big") == len(body)
    assert json.loads(stream[9:offset]) == preview and stream[offset:] == body + raw
    snapshot = parse_capture(body, hmac_key, report_fields=True, allow_jp=True, allow_tw=True)
    assert snapshot.region == "TW"
    with pytest.raises(CaptureError):
        parse_capture(body, hmac_key, report_fields=True, allow_jp=True)
    report = draws(body)
    rows = {r["id"]: r for r in report["records"]}
    assert report["region"] == "TW"
    assert rows[5001138]["opened_at"] == 1590228000
    assert rows[5001146]["closed_at"] == 1592024399
    assert rows[BAG]["bag_matches"] == [{"svt_id": JEANNE, "reason": "auto", "count": 1}]
    assert rows[89999991]["kind"] == "unknown" and rows[89999991]["pulls"] == 7
    assert "shops" not in report["tw_index"] and "bags" not in report["tw_index"]
    assert report["tw_index"]["pools"]["5002125"] == [1, 104200]
    assert report["servants"][str(JEANNE)]["copies"] == 5


def test_cannot_override_positive_marker_or_use_ambiguous_time():
    root = fixture()
    root["cache"]["replaced"]["userSvt"][0].update(createdAt=WHEN - WHEN % 60, sameSecondBagId=BAG)
    body = bounded_import(json.dumps(root).encode())[0]
    for data in (body, bounded_import(body)[0]):
        assert b"sameSecondBagId" not in data
        assert not any(row.get("bag_matches") for row in draws(data)["records"])
    root["cache"]["updated"]["mstTotalLogin"][0]["script"]["banner"] = "https://fgo.biligame.net/1"
    with pytest.raises(ExportError):
        bounded_import(json.dumps(root).encode(), import_region="TW")


def test_all_bundled_records_survive_import():
    index = pickup_index("TW", {})
    doc = fixture()
    tables = doc["cache"]["replaced"]
    tables["userGacha"] = [{"gachaId": int(k), "num": 11} for k in index["pools"]]
    result = draws(bounded_import(json.dumps(doc).encode())[0])
    assert result["tw_index"]["pools"] == index["pools"]
    assert len(result["records"]) == len(index["pools"]) >= 2770
    master = taiwan_catalog(index)
    for row in result["records"]:
        key = str(row["id"])
        kind, *svts = index["pools"][key]
        begin, end, name = index["meta"][key]
        assert (
            row["pulls"] == 11 and row["name"] == name and (row["kind"] == "lucky") == (kind == 9)
        )
        assert row["opened_at"] == (begin or None) and row["closed_at"] == (end or None)
        expected = tuple(svts) if begin and kind == 1 else ()
        assert resolve_gacha_pickup_ids("TW", int(key), "无关名字", master) == expected


def service(table, revision, schema="fgo_pickups.tw.v1"):
    raw = json.dumps(table, ensure_ascii=False, separators=(",", ":")).encode()
    digest = hashlib.sha256(raw).hexdigest()
    manifest = {
        "revision": revision,
        "schema": schema,
        "files": {"TW": {"sha256": digest, "bytes": len(raw), "count": len(table["pools"])}},
    }
    allowed = {
        "master-tw.json": json.dumps(manifest).encode(),
        digest[:20] + "/gacha-pickups-tw.json": raw,
    }

    def fetch(name, size, *, stop):
        assert name in allowed and not stop.is_set() and len(allowed[name]) <= size
        return allowed[name]

    return fetch


def test_tw_updates_are_atomic_independent_and_persistent(tmp_path):
    store = PickupStore(tmp_path)
    stop = threading.Event()
    initial = pickup_index("TW", {})
    table = copy.deepcopy(initial)
    key = "89999991"
    table["pools"][key] = [1, JEANNE]
    table["meta"][key] = [1642858900, 1642959000, "台服人工新池"]
    table["tw"]["gachas"][key] = [1, 1]
    body = bounded_import(json.dumps(fixture()).encode())[0]
    assert key not in draws(body)["tw_index"]["pools"]
    store.taiwan.check(service(table, 1), stop)
    revision, extra = store.taiwan.snapshot()
    assert revision == 1 and set(extra) == {"TW"} and store.snapshot() == (0, {})
    assert draws(body, extra)["tw_index"]["pools"][key] == [1, JEANNE]
    assert key not in initial["pools"]
    for bad in [
        "delete",
        "replace",
        "bag",
        "class",
        "release",
        "schema",
        "time",
        "shop",
        "servant",
        "calendar",
    ]:
        broken = copy.deepcopy(table)
        if bad == "delete":
            for where in (broken["pools"], broken["meta"], broken["tw"]["gachas"]):
                del where[key]
        elif bad == "bag":
            broken["bags"][str(BAG)].remove(JEANNE)
        elif bad == "replace":
            broken["pools"][key] = [1, 100100]
        elif bad == "class":
            broken["tw"]["gachas"][key] = [7, 1]
        elif bad == "release":
            broken["tw"]["released"].pop()
        elif bad == "time":
            broken["meta"][key][:2] = [0, 0]
            broken["tw"]["gachas"][key][1] = 0
        elif bad == "calendar":
            broken["tw"]["calendar"][0][0] += 60
        elif bad == "shop":
            broken["tw"]["shops"].pop(next(iter(table["tw"]["shops"])))
        elif bad == "servant":
            broken["svts"][str(JEANNE)][0] += 1
        schema = "fgo_pickups.v2" if bad == "schema" else "fgo_pickups.tw.v1"
        store.taiwan.check(service(broken, 2, schema), stop)
        assert store.state()["tw_pickup_status"] == "retained", bad
        assert store.taiwan.snapshot() == (1, extra)
    assert PickupStore(tmp_path).taiwan.snapshot() == (1, extra)
    assert store.snapshot() == (0, {})


def test_unknown_tw_pool_uses_calendar_for_information_only():
    doc = fixture()
    tables = doc["cache"]["replaced"]
    tables["userGame"][0]["createdAt"] = 1500000000
    tables["userGacha"] = [{"gachaId": 89999991, "num": 11, "createdAt": 1505145601}]
    tables["userSvt"][0]["createdAt"] = 1505145601
    data = draws(bounded_import(json.dumps(doc).encode())[0])
    row = data["records"][0]
    index = data["tw_index"]
    assert row["kind"] == "unknown" and "bag_matches" not in row
    assert not row["opened_at"] and row["recorded_at"] == 1505145600
    assert not index["pools"]
    assert [r[-1] for r in index["calendar"]] == ["1383", "1384"]


@pytest.mark.parametrize(
    "expected,host,code",
    [
        ("CN", "", "000000000001"),
        ("CN", "example.biligame.net", "000000001"),
        ("CN", "example.bilibiligame.net", "000000001"),
        ("JP", "news.fate-go.jp", "000000001"),
        ("TW", "static.fate-go.com.tw", "000000001"),
    ],
)
def test_region_buttons_agree_with_markers_and_report(expected, host, code, hmac_key):
    doc = fixture()
    game = doc["cache"]["replaced"]["userGame"][0]
    game["friendCode"] = code
    game.pop("appuid")
    doc["cache"]["updated"]["mstTotalLogin"][0]["script"] = f"https://{host}/" if host else ""
    raw = json.dumps(doc).encode()
    for hint in ("", "CN", "JP", "TW", "NA", "cn", "JP,TW"):
        if hint and hint != expected:
            with pytest.raises(ExportError, match="STATISTICS_REGION_UNSUPPORTED"):
                bounded_import(raw, import_region=hint)
            continue
        data, status, original = bounded_import(raw, import_region=hint)
        assert original == raw
        snapshot = parse_capture(data, hmac_key, allow_jp=True, allow_tw=True, report_fields=True)
        assert snapshot.region == status["region"] == expected
        assert bool(status.get("manual_region")) == bool(hint)
        assert b"mstTotalLogin" not in data and b"https://" not in data


def test_taiwan_never_borrows_jp_free_clock_but_supports_coin_review():
    doc = fixture()
    tables = doc["cache"]["replaced"]
    bag = next(r for r in tables["userGacha"] if r["gachaId"] == BAG)
    bag.pop("createdAt")
    bag["freeDrawAt"] = WHEN - 86400
    tables["userSvt"][0]["inferredBagId"] = BAG

    def check():
        body, _, _ = bounded_import(json.dumps(doc).encode())
        assert b"freeDrawAt" not in body and b"inferredBagId" not in body
        return next(r for r in draws(body)["records"] if r["id"] == BAG).get("bag_matches", [])

    assert not check()
    bag["createdAt"] = WHEN
    assert check() == [{"svt_id": JEANNE, "reason": "auto", "count": 1}]
    tables["userSvt"][0]["createdAt"] -= 60000
    tables["userSvtCoin"] = [{"svtId": JEANNE, "num": 2, "updatedAt": WHEN}]
    assert check() == [{"svt_id": JEANNE, "reason": "coin", "count": 1}]
