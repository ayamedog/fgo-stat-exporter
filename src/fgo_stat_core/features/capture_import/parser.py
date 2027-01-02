"""登录响应白名单提取；日服和台服由调用方明确启用，账号标识按区服隔离。"""

import hashlib
import hmac
import json
from typing import cast

from fgo_stat_core.contracts.models import CaptureError, Limits, Snapshot, TableRows, Value
from fgo_stat_core.features.capture_import.decoder import decode_capture
from fgo_stat_core.features.capture_import.fields import (
    capture_region,
    field_error,
    validate_capture_field,
)
from fgo_stat_core.features.capture_import.schema import (
    REPORT_SCHEMA_VERSION,
    REPORT_TABLES,
    SCHEMA_VERSION,
    TABLES,
    FieldSpec,
)

__all__ = ["parse_capture", "pseudonym", "snapshot_digest", "snapshot_json"]


def pseudonym(key: bytes, namespace: str, value: str) -> str:
    message = json.dumps([namespace, value], separators=(",", ":")).encode()
    return hmac.new(key, message, hashlib.sha256).hexdigest()


def _object(value: object) -> dict[str, object]:
    if not isinstance(value, dict) or any(not isinstance(key, str) for key in value):
        raise CaptureError("STRUCTURE_INVALID")
    return cast(dict[str, object], value)


def _rows(value: object, limits: Limits) -> list[dict[str, object]]:
    if not isinstance(value, list):
        raise CaptureError("TABLE_INVALID")
    if len(value) > limits.max_rows:
        raise CaptureError("TOO_MANY_ROWS")
    return [_object(item) for item in value]


def _extract(table: str, spec: FieldSpec, value: object, key: bytes, account: str) -> Value:
    checked = validate_capture_field(table, spec.name, value)
    if spec.kind == "code_refs":
        return tuple(
            pseudonym(key, account + ":code", str(i)) if i > 1 else str(i)
            for i in cast(tuple[int, ...], checked)
        )
    if spec.kind not in {"optional_card_ref", "card_ref", "code_ref", "equip_ref"}:
        return checked
    number = cast(int, checked)
    if spec.kind == "optional_card_ref":
        return pseudonym(key, account + ":card", str(number)) if number else 0
    if spec.kind in {"card_ref", "code_ref", "equip_ref"}:
        kind = {"card_ref": "card", "code_ref": "code", "equip_ref": "equip"}[spec.kind]
        return pseudonym(key, account + ":" + kind, str(number))
    return number


def _flatten_support(
    table: str, row: dict[str, object], *, grand: bool = False
) -> dict[str, object]:
    for flat_field in REPORT_TABLES[table].fields:
        if row.get(flat_field.name) is not None:
            validate_capture_field(table, flat_field.name, row[flat_field.name])
    # 只派生固定字段，嵌套 userId / 自由文本 / 装备未知字段不会跨过白名单。
    result = dict(row)
    # 仅冠位 script 的单个设置字段；输入自行伪造的同名扁平值无效。
    result.pop("equipTarget2SkillChange", None)
    if grand and row.get("script") not in (None, []):
        if not isinstance(row["script"], dict):
            raise field_error(table, "script")
        script = _object(row["script"])
        if script.get("equipTarget2SkillChange") is not None:
            validate_capture_field(
                table, "script.equipTarget2SkillChange", script["equipTarget2SkillChange"]
            )
            result["equipTarget2SkillChange"] = script["equipTarget2SkillChange"]
    for name in ("appendSkillIds", "appendSkillLvs"):
        result.pop(name, None)
    for position, prefix in ((1, "ce"), (2, "ce2"), (3, "ce3")):
        for suffix in ("SvtId", "UserSvtId", "Lv", "LimitCount", "Hp", "Atk"):
            result.pop(prefix + suffix, None)
        equip = row.get(f"equipTarget{position}")
        if equip is not None:
            if not isinstance(equip, dict):
                raise field_error(table, f"equipTarget{position}")
            target = _object(equip)
            for source, suffix in (
                ("svtId", "SvtId"),
                ("userSvtId", "UserSvtId"),
                ("lv", "Lv"),
                ("limitCount", "LimitCount"),
                ("hp", "Hp"),
                ("atk", "Atk"),
            ):
                if target.get(source) is not None:
                    validate_capture_field(
                        table, f"equipTarget{position}." + source, target[source]
                    )
                    result[prefix + suffix] = target[source]
    append = row.get("appendPassiveSkill")
    if append is not None:
        if not isinstance(append, list) or len(append) > 10:
            raise field_error(table, "appendPassiveSkill")
        entries = []
        for item in append:
            if not isinstance(item, dict):
                raise field_error(table, "appendPassiveSkill")
            entry = _object(item)
            for field in ("skillId", "skillLv"):
                validate_capture_field(table, "appendPassiveSkill." + field, entry.get(field))
            entries.append(entry)
        result["appendSkillIds"] = [v["skillId"] for v in entries]
        result["appendSkillLvs"] = [v["skillLv"] for v in entries]
    return result


def parse_capture(
    raw: bytes,
    key: bytes,
    limits: Limits | None = None,
    *,
    report_fields: bool = False,
    allow_jp: bool = False,
    allow_tw: bool = False,
    projected_bags: bool = False,
) -> Snapshot:
    if len(key) < 32:
        raise CaptureError("CONFIG_INVALID")
    bounds = limits or Limits()
    table_specs = REPORT_TABLES if report_fields else TABLES
    root = decode_capture(raw, bounds)
    responses = root.get("response")
    if not isinstance(responses, list) or not responses:
        raise CaptureError("LOGIN_RESPONSE_REQUIRED")
    successful = False
    login_count = 0
    for response in responses:
        row = _object(response)
        if row.get("nid") == "login":
            login_count += 1
            code = row.get("resCode")
            if type(code) not in (str, int) or code not in ("0", "00", 0) or row.get("fail"):
                raise CaptureError("LOGIN_FAILED")
            if not isinstance(row.get("success"), dict):
                raise CaptureError("LOGIN_FAILED")
            successful = True
    if not successful:
        raise CaptureError("LOGIN_RESPONSE_REQUIRED")
    if login_count != 1:
        raise CaptureError("LOGIN_RESPONSE_AMBIGUOUS")
    cache = _object(root.get("cache"))
    replaced = _object(cache.get("replaced"))
    updated = _object(cache.get("updated", {}))
    timestamp = cast(int, validate_capture_field("meta", "serverTime", cache.get("serverTime")))
    games = _rows(replaced.get("userGame"), bounds)
    if len(games) != 1:
        raise CaptureError("ACCOUNT_AMBIGUOUS")
    game = games[0]
    region = capture_region(cache, game, allow_jp=allow_jp, allow_tw=allow_tw)
    account_id = str(validate_capture_field("userGame", "userId", game.get("userId")))
    account = pseudonym(key, "game:" + region, account_id)
    tables: dict[str, TableRows] = {}
    warnings: list[str] = ["ENTITY_CLASSIFICATION_PENDING_STATIC_DATA"]
    total_rows = 0
    for table_name, spec in table_specs.items():
        source = replaced
        if report_fields and table_name in {"userLogin", "userShop"} and table_name not in replaced:
            if table_name in updated and (table_name == "userShop" or updated[table_name]):
                source = updated
                if table_name == "userShop":
                    # 兑换次数是逐商店累计值；保留已有记录，不把增量表当作完整历史。
                    warnings.append("INCREMENTAL_TABLE_USED:userShop")
        if table_name not in source:
            if table_name in updated:
                warnings.append("INCREMENTAL_TABLE_SKIPPED:" + table_name)
            continue
        input_rows = _rows(source[table_name], bounds)
        if table_name == "userLogin" and len(input_rows) != 1:
            raise CaptureError("ACCOUNT_AMBIGUOUS")
        total_rows += len(input_rows)
        if total_rows > bounds.max_rows:
            raise CaptureError("TOO_MANY_ROWS")
        output_rows: list[dict[str, Value]] = []
        keys: set[Value] = set()
        for input_row in input_rows:
            if "userId" in input_row and str(
                validate_capture_field(table_name, "userId", input_row["userId"])
            ) != account_id:
                raise CaptureError("ACCOUNT_MISMATCH")
            if report_fields and table_name in {"userSvtLeader", "userSvtGrand"}:
                input_row = _flatten_support(
                    table_name, input_row, grand=table_name == "userSvtGrand"
                )
            output_row: dict[str, Value] = {}
            if table_name in {"userGame", "userLogin"}:
                output_row["account_key"] = account
            for field in spec.fields:
                if field.name not in input_row:
                    if field.required:
                        raise field_error(table_name, field.name)
                    continue
                if report_fields and input_row[field.name] is None and not field.required:
                    continue
                output_row[field.name] = _extract(
                    table_name, field, input_row[field.name], key, account
                )
            # 仅抽卡页面读取 export_statistics 从白名单副本计算的标记。
            # 普通抓包和机器人导入不信任此字段，也不把它登记为游戏字段。
            if projected_bags and report_fields:
                keys_to_copy: tuple[str, ...]
                if table_name in {"userSvt", "userSvtStorage"}:
                    keys_to_copy = ("sameSecondBagId", "inferredBagId")
                elif table_name == "userSvtCoin":
                    keys_to_copy = (
                        "sameSecondBagId", "coinMatchMinute", "coinFirstDay", "coinLastDay"
                    )
                else:
                    keys_to_copy = ()
                for marker in keys_to_copy:
                    value = input_row.get(marker)
                    if type(value) is int and 0 < value < 10**20:
                        output_row[marker] = value
                if table_name == "userSvtCollection":
                    copies = input_row.get("pickupCopies")
                    pools = input_row.get("pickupPoolIds")
                    if (
                        type(copies) is int and 0 <= copies < 10**20
                        and isinstance(pools, list) and pools
                        and all(type(g) is int and 0 < g < 10**20 for g in pools)
                    ):
                        output_row["pickupCopies"] = copies
                        output_row["pickupPoolIds"] = tuple(pools)
            if table_name == "userSvtLeader":
                output_row["slot_key"] = f"{output_row['supportDeckId']}:{output_row['classId']}"
            primary = output_row[spec.key]
            if primary in keys:
                raise CaptureError("DUPLICATE_PRIMARY_KEY")
            keys.add(primary)
            if table_name == "userSvtAppendPassiveSkillLv":
                nums = cast(tuple[int, ...], output_row["appendPassiveSkillNums"])
                levels = cast(tuple[int, ...], output_row["appendPassiveSkillLvs"])
                if len(nums) != len(levels) or len(set(nums)) != len(nums):
                    raise CaptureError("APPEND_ARRAY_INVALID")
            output_rows.append(output_row)
        tables[table_name] = tuple(output_rows)
    if len(tables) <= 1:
        raise CaptureError("SNAPSHOT_DATA_REQUIRED")
    instance_ids = {r["id"] for t in ("userSvt", "userSvtStorage") for r in tables.get(t, ())}
    orphan_count = sum(
        r["userSvtId"] not in instance_ids for r in tables.get("userSvtAppendPassiveSkillLv", ())
    )
    if orphan_count:
        warnings.append("APPEND_REFERENCE_UNRESOLVED")
    missing = set(table_specs) - set(tables)
    if missing:
        warnings.append("MISSING_TABLES_PRESERVED")
    return Snapshot(
        (REPORT_SCHEMA_VERSION if report_fields else SCHEMA_VERSION)
        if region == "CN" else f"{region.lower()}_capture.v{2 if report_fields else 1}",
        region,
        account,
        timestamp,
        tables,
        tuple(warnings),
        {name: timestamp for name in tables},
    )


def snapshot_json(snapshot: Snapshot) -> str:
    return json.dumps(
        {
            "schema_version": snapshot.schema_version,
            "region": snapshot.region,
            "account_key": snapshot.account_key,
            "captured_at": snapshot.captured_at,
            "tables": snapshot.tables,
            "warnings": snapshot.warnings,
            "table_times": snapshot.table_times,
        },
        sort_keys=True,
        ensure_ascii=True,
        separators=(",", ":"),
    )


def snapshot_digest(snapshot: Snapshot) -> str:
    return hashlib.sha256(snapshot_json(snapshot).encode()).hexdigest()
