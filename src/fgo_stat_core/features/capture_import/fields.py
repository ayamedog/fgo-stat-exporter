"""共享的协议字段校验；错误码只由静态字段目录生成。"""

import re
from types import MappingProxyType

from fgo_stat_core.contracts.formation_name import validate_formation_name
from fgo_stat_core.contracts.master_name import validate_master_name
from fgo_stat_core.contracts.models import CaptureError, Value
from fgo_stat_core.features.capture_import.schema import REPORT_TABLES, FieldSpec

__all__ = ["FIELD_ERROR_PATHS", "field_error", "validate_capture_field"]

_FIELDS = {
    (table, field.name): field for table, spec in REPORT_TABLES.items() for field in spec.fields
}
_FIELDS.update({(table, "userId"): FieldSpec("userId") for table in REPORT_TABLES})
_FIELDS["userGame", "rkchannel"] = FieldSpec("rkchannel", "signed")
_FIELDS["meta", "serverTime"] = FieldSpec("serverTime")
_CONTAINERS: set[tuple[str, str]] = set()
for _table in ("userSvtLeader", "userSvtGrand"):
    for _slot in (1, 2, 3):
        _prefix = f"equipTarget{_slot}"
        _CONTAINERS.add((_table, _prefix))
        for _name in ("svtId", "userSvtId", "lv", "limitCount", "hp", "atk"):
            _FIELDS[_table, _prefix + "." + _name] = FieldSpec(_name)
    for _name in ("skillId", "skillLv"):
        _FIELDS[_table, "appendPassiveSkill." + _name] = FieldSpec(_name)
    _CONTAINERS.add((_table, "appendPassiveSkill"))
_CONTAINERS.add(("userSvtGrand", "script"))
_FIELDS["userSvtGrand", "script.equipTarget2SkillChange"] = FieldSpec(
    "equipTarget2SkillChange", "signed"
)


def _field_code(table: str, field: str) -> str:
    return "STAT_FIELD_" + re.sub(r"[^A-Za-z0-9]+", "_", table + "_" + field).upper()


_CODES = {path: _field_code(*path) for path in _FIELDS.keys() | _CONTAINERS}
FIELD_ERROR_PATHS = MappingProxyType({code: ".".join(path) for path, code in _CODES.items()})
assert len(FIELD_ERROR_PATHS) == len(_CODES)
assert all(len(code) <= 64 for code in FIELD_ERROR_PATHS)


def field_error(table: str, field: str) -> CaptureError:
    """未知定位不拼接到异常中；白名单之外仍返回固定通用码。"""
    return CaptureError(_CODES.get((table, field), "FIELD_VALUE_INVALID"))


def _integer(value: object, *, signed: bool = False) -> int:
    if isinstance(value, bool) or not isinstance(value, (int, str)):
        raise ValueError
    # 不把超大整数转为字符串，避免解释器的十进制转换限制产生原始异常。
    if isinstance(value, int) and not -(10**20) < value < 10**20:
        raise ValueError
    if not re.fullmatch(r"-?[0-9]{1,20}" if signed else r"[0-9]{1,20}", str(value)):
        raise ValueError
    return int(value)


def validate_capture_field(table: str, field: str, value: object) -> Value:
    """仅验证静态协议字段；引用标识的匿名化仍由解析器负责。"""
    spec = _FIELDS.get((table, field))
    if spec is None:
        raise field_error(table, field)
    try:
        if spec.kind == "master_name":
            return validate_master_name(value)
        if spec.kind == "formation_name":
            return validate_formation_name(value)
        if spec.kind == "friend_code":
            if not isinstance(value, str) or not re.fullmatch(r"(?:[0-9]{9}|[0-9]{12,20})", value):
                raise ValueError
            return value
        if spec.kind in {"ints", "signed_ints", "code_refs"}:
            if not isinstance(value, list) or len(value) > 1024:
                raise ValueError
            numbers = tuple(_integer(item, signed=spec.kind != "ints") for item in value)
            if spec.kind == "code_refs" and any(number < -1 for number in numbers):
                raise ValueError
            return numbers
        number = _integer(value, signed=spec.kind == "signed")
        if (table, field) == ("meta", "serverTime") and not 0 < number <= 253402300799:
            raise ValueError
        return number
    except (ValueError, UnicodeError):
        raise field_error(table, field) from None
