"""国服与日服冠位钻研战（Grand Duel）通关与挑战次数统计。

按各职阶合并全部 7 档难度与 EX 双分支，同一难度在不同开放期共享进度的
关卡编号只计一次（取最新 updatedAt；时间戳相同时取较大值），避免翻倍误算。
仅读取本人 userQuest 表；缺表时返回 None，不阻断其他统计展示。
"""

from collections.abc import Iterable, Mapping
from typing import Any, Final

__all__ = ["GRAND_DUEL_CLASSES", "build_grand_duel"]

# 九大冠位职阶顺序：剑、弓、枪、骑、术、杀、狂、EXⅠ、EXⅡ。
# 图标编号与灵基图鉴九职阶一致（1..7, 1004, 1005）。
GRAND_DUEL_CLASSES: Final[tuple[tuple[str, int, int, int], ...]] = (
    ("Saber", 1, 1, 94145400),
    ("Archer", 2, 2, 94150800),
    ("Lancer", 3, 3, 94146800),
    ("Rider", 4, 4, 94149800),
    ("Caster", 5, 5, 94151200),
    ("Assassin", 6, 6, 94150500),
    ("Berserker", 7, 7, 94146500),
    ("EXⅠ", 8, 1004, 94148900),
    ("EXⅡ", 9, 1005, 94149000),
)

_CLASS_LABELS: Final[dict[int, str]] = {
    1: "剑",
    2: "弓",
    3: "枪",
    4: "骑",
    5: "术",
    6: "杀",
    7: "狂",
    8: "EXⅠ",
    9: "EXⅡ",
}


def _build_lookup() -> tuple[dict[int, int], tuple[tuple[int, str, int, tuple[int, ...]], ...]]:
    shared_map: dict[int, int] = {}
    defs: list[tuple[int, str, int, tuple[int, ...]]] = []
    for _, cls_idx, icon_id, base in GRAND_DUEL_CLASSES:
        canonical_ids: list[int] = []
        offsets = (0, 10) if cls_idx >= 8 else (0,)
        diffs = (0, 10, 40) if cls_idx in (2, 5) else (0, 30)
        for off in offsets:
            for level in range(1, 8):
                qid = base + off + level
                canonical_ids.append(qid)
                for diff in diffs:
                    shared_map[qid + diff] = qid
        defs.append((cls_idx, _CLASS_LABELS[cls_idx], icon_id, tuple(canonical_ids)))
    return shared_map, tuple(defs)


_SHARED_MAP, _CLASS_DEFS = _build_lookup()


def _number(value: object) -> int | None:
    if type(value) is int and value >= 0:
        return value
    if isinstance(value, str) and value.isascii() and value.isdecimal() and len(value) <= 20:
        return int(value)
    return None


def build_grand_duel(rows: Iterable[Mapping[str, object]] | None) -> dict[str, Any] | None:
    """从本人 userQuest 计算 9 职阶冠位钻研战通关/挑战次数。宽容跳过异常行。"""
    if rows is None:
        return None
    by_shared: dict[int, tuple[int, int, int]] = {}
    for row in rows:
        if not isinstance(row, Mapping):
            continue
        qid = _number(row.get("questId"))
        if qid is None:
            continue
        canonical = _SHARED_MAP.get(qid)
        if canonical is None:
            continue
        updated = _number(row.get("updatedAt")) or 0
        clear = _number(row.get("clearNum")) or 0
        challenge = _number(row.get("challengeNum")) or 0
        prev = by_shared.get(canonical)
        if prev is None or updated > prev[0]:
            by_shared[canonical] = (updated, clear, challenge)
        elif updated == prev[0]:
            by_shared[canonical] = (updated, max(prev[1], clear), max(prev[2], challenge))
    classes: list[dict[str, Any]] = []
    total_clear = 0
    total_challenge = 0
    for cls_idx, label, icon_id, ids in _CLASS_DEFS:
        cls_clear = sum(by_shared[i][1] for i in ids if i in by_shared)
        cls_challenge = sum(by_shared[i][2] for i in ids if i in by_shared)
        total_clear += cls_clear
        total_challenge += cls_challenge
        classes.append(
            {
                "slot": cls_idx,
                "name": label,
                "class_id": icon_id,
                "clear": cls_clear,
                "challenge": cls_challenge,
            }
        )
    return {
        "total": total_clear,
        "total_challenge": total_challenge,
        "classes": classes,
    }
