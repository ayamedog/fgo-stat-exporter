"""人工构造省略保管室、未命名助战和重复空位，核对导入、计算及展示。"""

import pytest

from fgo_local_exporter.statistics import export_statistics
from fgo_stat_core.contracts.report_master import (
    CraftEssenceMaster,
    ReportMasterData,
    ServantMaster,
)
from fgo_stat_core.features.capture_import.parser import parse_capture
from fgo_stat_core.features.report.calculator import build_report
from fgo_stat_core.infrastructure.native_support_adapter import native_panels
from fgo_stat_core.infrastructure.report_ui.builder import build


@pytest.mark.parametrize("region", ["CN", "JP"])
@pytest.mark.parametrize("storage", ["omitted", "empty", "populated"])
def test_report_from_sparse_tables(minimal_capture, hmac_key, region, storage):
    tables = minimal_capture["cache"]["replaced"]
    game = tables["userGame"][0]
    if region == "JP":
        game["friendCode"] = "000000001"
    game.update(
        createdAt=1_600_000_000,
        pushUserSvtId=901,
        favoriteUserSvtId=902,
        fixMainSupportDeckIds=[0, 1, 0],
        fixEventSupportDeckIds=[1, 0, 0],
    )
    card = dict(
        svtId=101,
        lv=90,
        treasureDeviceLv1=2,
        exceedCount=1,
        skillLv1=10,
        skillLv2=9,
        skillLv3=8,
        createdAt=1_700_000_000,
    )
    tables["userSvt"] = [
        dict(card, id=901),
        dict(card, id=902, svtId=102),
        dict(card, id=903, svtId=9001, exceedCount=0, skillLv1=0),
    ]
    if storage != "omitted":
        tables["userSvtStorage"] = [dict(card, id=904)] if storage == "populated" else []
    tables["userSvtCollection"] = [
        dict(svtId=sid, status=2, friendshipRank=rank, friendshipExceedCount=5)
        for sid, rank in ((101, 15), (102, 10))
    ]
    tables["userSvtAppendPassiveSkillLv"] = []
    tables["userSvtGrand"] = []
    tables["userSvtLeader"] = [
        dict(
            supportDeckId=1,
            classId=0,
            userSvtId=901,
            svtId=101,
            lv=90,
            treasureDeviceLv=2,
            skillLv1=10,
            skillLv2=9,
            skillLv3=8,
            grandSvt=0,
            equipTarget1={"userSvtId": 0, "svtId": 0},
            appendPassiveSkill=[],
        )
    ]
    raw, _ = export_statistics(minimal_capture, allow_jp=True)
    snapshot = parse_capture(raw, hmac_key, report_fields=True, allow_jp=True)
    assert ("userSvtStorage" in snapshot.tables) == (storage != "omitted")
    master = ReportMasterData(
        "synthetic",
        snapshot.captured_at,
        region=region,
        servants={
            sid: ServantMaster(sid, f"演示从者{sid}", 5, "saber", True, True, frozenset())
            for sid in (101, 102)
        },
        craft_essences={9001: CraftEssenceMaster(9001, "演示礼装", 101, True, True)},
    )
    report = build_report(snapshot, master, generated_at=snapshot.captured_at, show_support=True)
    assert [v.roles for v in report.favorites.value] == [("push",), ("favorite",)]
    assert report.collection.value.owned_types == 2
    copies = 3 if storage == "populated" else 2
    assert report.collection.value.current_ssr_np_levels == copies * 2
    assert report.bond.value.bond_15_servants == 1
    assert report.bond.value.currently_held_bond_ces == 1
    resources = {m.value.resource: m for m in report.resources if m.value}
    assert resources["grail"].value.represented_consumed == copies
    assert resources["crystal"].value.represented_consumed == copies
    for metric in (report.collection, report.bond, resources["grail"], resources["crystal"]):
        assert ("PARTIAL_SOURCE" in metric.issues) == (storage == "omitted")
    assert [group.kind for group in report.supports.value] == ["normal", "event"]
    panels = [p for p in native_panels(report) if p.card == "ordinary"]
    assert len(panels) == 2
    for panel in panels:
        assert panel.formation_name is None
        assert [slot["state"] for slot in panel.slots] == ["ready"] + ["unavailable"] * 8
    html = build(report.model_dump(mode="json"), support_html="")
    assert "单推从者未提供" not in html and html.count('class="favorite"') == 2
    assert 'class="panel collection"' in html and 'class="panel bond"' in html
