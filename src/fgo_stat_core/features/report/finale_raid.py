"""国服和日服第二部终章追忆战。活动 80593 的关卡和职阶均已逐关核对。"""

from collections.abc import Iterable, Mapping
from typing import Final, Literal

from fgo_stat_core.contracts.report import FinaleRaid, Metric, PillarCount

__all__ = ["PILLAR_CLASS_IDS", "finale_raid"]

# 80593 的 raidAlive 顺序。每组连续六个难度，ζ 至 α。排除剧情和一次性决断战。
type _Pillar = tuple[str, Literal[1, 2, 3, 4, 5, 6, 7, 28], int]
_PILLARS: Final[tuple[_Pillar, ...]] = (
    ("大蛇·冻土", 7, 4000801),
    ("阔边帽·默示录", 4, 4000807),
    ("马亚尔·永恒", 5, 4000813),
    ("旋涡·剃刀", 6, 4000819),
    ("麦哲伦·星路", 2, 4000825),
    ("赛弗特·聚光灯下", 1, 4000831),
    ("类星体·创世记", 3, 4000837),
    ("Ｍ·光谱", 28, 4000843),
)
PILLAR_CLASS_IDS = frozenset(cid for _, cid, _ in _PILLARS)
_DAYS = {start + level: day for day, (_, _, start) in enumerate(_PILLARS) for level in range(6)}


def _number(value: object) -> int | None:
    # 网页校验后保留数字字符串，机器人快照已经转换成整数。
    if type(value) is int and value >= 0:
        return value
    if isinstance(value, str) and value.isascii() and value.isdecimal() and len(value) <= 20:
        return int(value)
    return None


def finale_raid(rows: Iterable[Mapping[str, object]] | None) -> Metric[FinaleRaid]:
    """只使用本人 userQuest 快照。无参与行计零，存在行而次数缺失则保留未知。"""
    if rows is None:
        return Metric(
            state="unavailable",
            issues=("CAPTURE_FIELD_MISSING",),
            source_tables=("userQuest",),
            rule_id="finale.80593.v1",
        )
    counts: list[int | None] = [0] * len(_PILLARS)
    seen: set[int] = set()
    for row in rows:
        quest = _number(row.get("questId"))
        if quest is None or quest not in _DAYS:
            continue
        day = _DAYS[quest]
        count = _number(row.get("clearNum"))
        current = counts[day]
        if quest in seen or count is None or current is None:
            counts[day] = None
        else:
            counts[day] = current + count
        seen.add(quest)
    pillars = tuple(
        PillarCount(name=name, class_id=class_id, count=counts[day])
        for day, (name, class_id, _) in enumerate(_PILLARS)
    )
    partial = None in counts
    total = None if partial else sum(value for value in counts if value is not None)
    return Metric(
        state="partial" if partial else "ready",
        value=FinaleRaid(pillars=pillars, total=total),
        issues=("CAPTURE_FIELD_MISSING",) if partial else (),
        source_tables=("userQuest",),
        rule_id="finale.80593.v1",
    )
