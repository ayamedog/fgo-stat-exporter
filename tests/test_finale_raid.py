"""逐个验证国、日服终章的 48 个周回本。所有计数均为人工输入。"""

from pathlib import Path

import pytest

from fgo_local_exporter.statistics import export_statistics
from fgo_stat_core.features.capture_import.parser import parse_capture
from fgo_stat_core.features.report.calculator import build_report
from fgo_stat_core.features.report.finale_raid import finale_raid
from fgo_stat_core.infrastructure.report_ui.builder import build

# 独立列出活动 80593 的八组 questId，顺序为游戏 raidAlive 值 1 至 8。
RAIDS = (
    (7, "大蛇·冻土", (4000801, 4000802, 4000803, 4000804, 4000805, 4000806)),
    (4, "阔边帽·默示录", (4000807, 4000808, 4000809, 4000810, 4000811, 4000812)),
    (5, "马亚尔·永恒", (4000813, 4000814, 4000815, 4000816, 4000817, 4000818)),
    (6, "旋涡·剃刀", (4000819, 4000820, 4000821, 4000822, 4000823, 4000824)),
    (2, "麦哲伦·星路", (4000825, 4000826, 4000827, 4000828, 4000829, 4000830)),
    (1, "赛弗特·聚光灯下", (4000831, 4000832, 4000833, 4000834, 4000835, 4000836)),
    (3, "类星体·创世记", (4000837, 4000838, 4000839, 4000840, 4000841, 4000842)),
    (28, "Ｍ·光谱", (4000843, 4000844, 4000845, 4000846, 4000847, 4000848)),
)


@pytest.mark.parametrize("region", ["CN", "JP"])
@pytest.mark.parametrize(
    ("day", "qid"), [(i, q) for i, (_, _, ids) in enumerate(RAIDS) for q in ids]
)
def test_finale_raid_each_quest(minimal_capture, hmac_key, region, day, qid):
    tables = minimal_capture["cache"]["replaced"]
    if region == "JP":
        tables["userGame"][0]["friendCode"] = "000000001"
    tables["userSvt"] = tables["userSvtCollection"] = []
    tables["userQuest"] = [{"questId": str(qid), "clearNum": "7", "challengeNum": 17}]
    tables["userEventRaid"] = [{"eventId": 80593, "day": day + 1, "damage": 1000}]
    raw, preview = export_statistics(minimal_capture, allow_jp=True)
    snap = parse_capture(raw, hmac_key, report_fields=True, allow_jp=True)
    report = build_report(snap, None, generated_at=1_800_000_003)
    assert report.metadata.region == region
    raid = report.finale_raid
    assert preview["finale_raid"] == raid.value.model_dump(mode="json")
    assert raid.state == "ready" and raid.source_tables == ("userQuest",)
    assert raid.value.total == 7
    assert [(p.class_id, p.name, p.count) for p in raid.value.pillars] == [
        (cid, name, 7 if i == day else 0) for i, (cid, name, _) in enumerate(RAIDS)
    ]


def test_finale_raid_all_difficulties_and_nonparticipants():
    unrelated = [
        {"questId": qid, "clearNum": 1}
        for qid in [*range(4000741, 4000749), *range(4000751, 4000759), 4000800, 4000849]
    ]
    for rows in ([], unrelated, [{"questId": 4000806, "clearNum": 0, "challengeNum": 12}]):
        raid = finale_raid(rows)
        assert raid.state == "ready" and raid.value.total == 0
        assert [p.count for p in raid.value.pillars] == [0] * 8
    all_rows = [
        {"questId": q, "clearNum": str(k)} for _, _, ids in RAIDS for k, q in enumerate(ids, 1)
    ]
    raid = finale_raid(reversed(all_rows + unrelated))
    assert raid.value.total == 168
    assert [p.count for p in raid.value.pillars] == [21] * 8


def test_finale_raid_unknown_is_distinct_from_zero():
    missing = finale_raid(None)
    assert missing.state == "unavailable" and missing.value is None
    raid = finale_raid(
        [
            {"questId": 4000801, "clearNum": 5},
            {"questId": 4000802},
            {"questId": 4000807, "clearNum": 3},
            {"questId": "4000807", "clearNum": 3},
            {"questId": 4000848, "clearNum": 1},
        ]
    )
    assert raid.state == "partial" and raid.value.total is None
    assert [p.count for p in raid.value.pillars] == [None, None, 0, 0, 0, 0, 0, 1]


def test_finale_raid_html_is_independent_of_rankings(minimal_capture, hmac_key, tmp_path):
    tables = minimal_capture["cache"]["replaced"]
    tables.update(userSvt=[], userSvtCollection=[], userQuest=[])
    data, preview = export_statistics(minimal_capture)
    assert preview["finale_raid"]["total"] == 0
    snap = parse_capture(data, hmac_key, report_fields=True)
    report = build_report(snap, None, generated_at=1_800_000_003, show_support=False)
    icons = {f"report-native:raid-{cid}.png" for cid, _, _ in RAIDS}
    result = build(report.model_dump(mode="json"), asset_dir=tmp_path, raid_icons=icons)
    panel = result.split('class="section finale-raid"')[1].split("</section>")[0]
    assert panel.count('class="raid-item raid-zero"') == 8
    assert panel.count('class="number">0</b>') == 9
    for cid, label, _ in RAIDS:
        assert f'report-native:raid-{cid}.png" alt="{label}"' in panel
    del tables["userQuest"]
    assert export_statistics(minimal_capture)[1]["finale_raid"] is None


def test_local_class_icon_is_bound_to_verified_asset(tmp_path, monkeypatch):
    import hashlib
    import json

    from fgo_local_exporter.local_api import create_app
    from fgo_local_exporter.settings import LocalConfig
    from fgo_stat_core.infrastructure import native_support_render

    monkeypatch.setattr(native_support_render, "_ROOT", tmp_path)
    config = LocalConfig(native_ui_dir=tmp_path)
    (tmp_path / "native").mkdir()
    hashes = {}
    for cid, _, _ in (*RAIDS, (99, "", ())):
        payload = f"artificial-image-{cid}".encode()
        name = f"native/class3_{cid}.png"
        (tmp_path / name).write_bytes(payload)
        hashes[name] = hashlib.sha256(payload).hexdigest()
    (tmp_path / "asset_hashes.json").write_text(json.dumps(hashes), encoding="utf8")
    app = create_app(config, cleanup=False)
    client = app.test_client()
    try:

        def image(cid):
            return client.get(f"/api/raid-icon/{cid}.png", base_url=config.origin)

        assert image(28).status_code == 401
        client.get("/", base_url=config.origin)
        for cid, _, _ in RAIDS:
            assert image(cid).data == f"artificial-image-{cid}".encode()
        assert image(99).status_code == 404
        (tmp_path / "native/class3_28.png").write_bytes(b"invalid")
        assert image(28).status_code == 404
    finally:
        app.extensions["local_store"].close()


def test_finale_raid_is_in_both_release_manifests(monkeypatch):
    from importlib.util import MAGIC_NUMBER

    root = Path(__file__).resolve().parents[1]
    monkeypatch.syspath_prepend(str(root / "tools"))
    from inject_android_pyc import REQUIRED_MODULES
    from prepare_android import compile_release
    from release_parts.runtime import CORE_MODULES

    module = "features/report/finale_raid.py"
    assert CORE_MODULES.count(module) == 1
    assert REQUIRED_MODULES.count(f"fgo_stat_core/{module}c") == 1
    source = (root / "src" / "fgo_stat_core" / module).read_bytes()
    assert compile_release(source).startswith(MAGIC_NUMBER)
