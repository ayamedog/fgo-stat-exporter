"""人工昵称在本地客户端导出、解析和报告中逐字符保留。"""
import html
import json

import pytest

from fgo_local_exporter.statistics import export_statistics
from fgo_stat_core.features.capture_import.parser import parse_capture
from fgo_stat_core.features.report.calculator import build_report
from fgo_stat_core.infrastructure.report_ui import base_blocks


@pytest.mark.parametrize("friend_code", ["000000000001", "000000001"])
@pytest.mark.parametrize("name", [
    "\x01Sample",
    "Sample" + "".join(chr(code) for code in range(0x20)),
    "Sample" + "".join(chr(code) for code in range(0x7f, 0xa0)),
    "御主\n第二行\r\n第三行\t名字\u2028结束",
    "<昵称>&\u200b\ue000\ufffe\U0010ffff",
])
def test_name_characters_survive_export_and_report(
    minimal_capture, hmac_key, friend_code, name
):
    tables = minimal_capture["cache"]["replaced"]
    tables["userGame"][0].update(name=name, friendCode=friend_code, createdAt=1_600_000_000)
    tables.update(userSvt=[], userSvtCollection=[])
    raw, preview = export_statistics(minimal_capture, allow_jp=True)
    assert json.loads(raw)["cache"]["replaced"]["userGame"][0]["name"] == name
    assert preview["name"] == name
    snapshot = parse_capture(raw, hmac_key, report_fields=True, allow_jp=True)
    report = build_report(snapshot, None, generated_at=snapshot.captured_at)
    assert report.account.value.master_name == name
    output = base_blocks.profile(report.model_dump(mode="json"))
    assert f'<bdi class="master-name" dir="auto">{html.escape(name)}</bdi>' in output
