"""只用人工昵称，覆盖提取、复验、旧快照与 HTML 文本安全。"""

import html
from dataclasses import replace
from datetime import date

import pytest
from pydantic import ValidationError

from fgo_stat_core.contracts.master_name import validate_master_name
from fgo_stat_core.contracts.models import CaptureError
from fgo_stat_core.contracts.report import AccountOverview
from fgo_stat_core.features.capture_import.parser import parse_capture, snapshot_json
from fgo_stat_core.features.report.calculator import build_report
from fgo_stat_core.infrastructure.report_ui import base_blocks, builder


def named_capture(root, name):
    tables = root["cache"]["replaced"]
    tables["userGame"][0].update(name=name, createdAt=1_600_000_000)
    tables["userLogin"] = [{"totalLoginCount": 123, "seqLoginCount": 4}]
    return root


def test_only_v2_name_survives_no_account_text_fallback(minimal_capture, encode_capture, hmac_key):
    root = named_capture(minimal_capture, "演示昵称")
    root["cache"]["replaced"]["userGame"][0].update(
        appname="DROP_PLATFORM_USERNAME",
        nickname="DROP_UNKNOWN_ALIAS",
        usk="DROP_CREDENTIAL",
        comment="DROP_COMMENT",
    )
    raw = encode_capture(root)
    old = parse_capture(raw, hmac_key)
    snapshot = parse_capture(raw, hmac_key, report_fields=True)
    assert "name" not in old.tables["userGame"][0]
    assert snapshot.tables["userGame"][0]["name"] == "演示昵称"
    assert "DROP_" not in snapshot_json(snapshot)


@pytest.mark.parametrize(
    "name",
    [
        1,
        True,
        [],
        {},
        "字" * 65,
        "😀" * 65,
        "bad\ud800name",
    ],
)
def test_invalid_input_rejected_without_echo(minimal_capture, encode_capture, hmac_key, name):
    root = named_capture(minimal_capture, name)
    with pytest.raises(CaptureError, match="^STAT_FIELD_USERGAME_NAME$"):
        parse_capture(encode_capture(root), hmac_key, report_fields=True)
    with pytest.raises(ValueError, match="^MASTER_NAME_INVALID$"):
        validate_master_name(name)
    with pytest.raises(ValidationError) as exc:
        AccountOverview(created_day=date(2020, 1, 1), tenure_days=1, master_name=name)
    assert "bad" not in str(exc.value)


def test_optional_none_master_name_is_omitted(minimal_capture, encode_capture, hmac_key):
    root = named_capture(minimal_capture, None)
    snapshot = parse_capture(encode_capture(root), hmac_key, report_fields=True)
    assert "name" not in snapshot.tables["userGame"][0]
    with pytest.raises(ValueError, match="^MASTER_NAME_INVALID$"):
        validate_master_name(None)


@pytest.mark.parametrize("name", ["<script>alert('x')</script>", '<img src=x onerror="x"> &'])
def test_html_treats_nickname_as_escaped_text(
    minimal_capture, encode_capture, hmac_key, tmp_path, name
):
    root = named_capture(minimal_capture, name)
    snapshot = parse_capture(encode_capture(root), hmac_key, report_fields=True)
    report = build_report(snapshot, None, generated_at=snapshot.captured_at)
    data = report.model_dump(mode="json")
    for output in (base_blocks.profile(data), builder.build(data, asset_dir=tmp_path)):
        assert '<bdi class="master-name" dir="auto">' + html.escape(name, quote=True) in output
        assert name not in output
        assert '<div class="avatar">M</div>' in output
        assert "<h2>御主 · " not in output


def test_direct_report_rechecks_nickname(minimal_capture, encode_capture, hmac_key):
    root = named_capture(minimal_capture, "演示昵称")
    snapshot = parse_capture(encode_capture(root), hmac_key, report_fields=True)
    game = {**snapshot.tables["userGame"][0], "name": 5}
    invalid = replace(snapshot, tables={**snapshot.tables, "userGame": (game,)})
    with pytest.raises(CaptureError, match="^REPORT_DATA_INVALID$"):
        build_report(invalid, None, generated_at=snapshot.captured_at)


@pytest.mark.parametrize("region,friend_code", [("CN", "000000000001"), ("JP", "000000001")])
@pytest.mark.parametrize(
    "name",
    [
        "御主\n第二行",
        "御主\r\n第二行",
        "御主\r第二行",
        "御主\t名字",
        "御主\x85第二行",
        "御主\u2028第二行",
        "御主\u2029第二行",
        "家人👨\u200d👩\u200d👧\u200d👦",
        "彩虹🏳️\u200d🌈",
        "字符\u200b\u200c\u2060\ufeff",
        "方向\u202e字符\u202c",
        "方向\u2066字符\u2069",
        "字\ue000符号",
        "新符号\U0001faea",
        "旗🏴\U000e0067\U000e0062\U000e007f",
    ],
)
def test_multiline_and_unicode_symbols_survive_report_round_trip(
    minimal_capture, encode_capture, hmac_key, region, friend_code, name
):
    root = named_capture(minimal_capture, name)
    root["cache"]["replaced"]["userGame"][0]["friendCode"] = friend_code
    snapshot = parse_capture(encode_capture(root), hmac_key, report_fields=True, allow_jp=True)
    assert snapshot.region == region
    assert snapshot.tables["userGame"][0]["name"] == name
    assert validate_master_name(name) == name
    report = build_report(snapshot, None, generated_at=snapshot.captured_at)
    assert report.account.value.master_name == name
    restored = type(report).model_validate_json(report.model_dump_json())
    assert restored.account.value.master_name == name
    output = base_blocks.profile(report.model_dump(mode="json"))
    assert (
        '<bdi class="master-name" dir="auto">' + html.escape(name, quote=True) + "</bdi>" in output
    )
    assert name not in repr(snapshot) and name not in repr(report.account.value)


def test_line_separator_deck_name_and_empty_grand_script_parse_cleanly(
    minimal_capture, encode_capture, hmac_key
):
    root = named_capture(minimal_capture, "演示昵称")
    tables = root["cache"]["replaced"]
    tables["userSupportDeck"] = [{"supportDeckId": 1, "name": "通常编成\u2028一队"}]
    tables["userSvtGrand"] = [{"grandGraphId": 1, "userSvtId": 1, "script": []}]
    snapshot = parse_capture(encode_capture(root), hmac_key, report_fields=True)
    assert snapshot.tables["userSupportDeck"][0]["name"] == "通常编成\u2028一队"
    assert "script" not in snapshot.tables["userSvtGrand"][0]
    report = build_report(snapshot, None, generated_at=snapshot.captured_at)
    assert report.account.value.master_name == "演示昵称"
