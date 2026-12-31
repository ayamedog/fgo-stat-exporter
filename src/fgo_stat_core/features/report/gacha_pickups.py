"""圣晶石单五星 UP 卡池自动解析与历史无名日替池补录（网站与本地客户端共享）。"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

__all__ = ["HISTORICAL_SOLO_PICKUPS", "resolve_gacha_pickup_ids"]

# 经官方公告与 Mooncell 日替表逐条核实的早期无名/消歧单五星 UP 卡池。
HISTORICAL_SOLO_PICKUPS: dict[str, dict[int, tuple[int, ...]]] = {
    "CN": {
        # 2021 国服 5 周年纪念推荐召唤(每日替换) 精确 7 段单 UP 日替
        5001754: (504500,),  # 08-05 ~ 08-07 阿尔托莉雅·卡斯特（术）
        5001755: (403500,),  # 08-08 ~ 08-09 莱昂纳多·达·芬奇（骑）
        5001756: (504500,),  # 08-10 ~ 08-11 阿尔托莉雅·卡斯特（术）
        5001757: (403500,),  # 08-12 莱昂纳多·达·芬奇（骑）
        5001758: (504500,),  # 08-13 ~ 08-17 阿尔托莉雅·卡斯特（术）
        5001759: (403500,),  # 08-18 莱昂纳多·达·芬奇（骑）
        5001760: (504500,),  # 08-19 ~ 08-24 阿尔托莉雅·卡斯特（术）
        # 2023~2025 别名 / 同名消歧单 UP 池
        5002390: (502200,),  # 剧场版卡美洛上线纪念 西行者(玄奘三藏)
        5002871: (1000900,),  # 历代联动2 Fate/EXTRA CCC Kingprotea(Alterego)
    },
    "JP": {
        # 2020 日服 5 周年記念ピックアップ召喚(日替り) 精确 7 段单 UP 日替
        50012551: (504500,),  # 08-10 ~ 08-12 阿尔托莉雅·卡斯特（术）
        50012561: (403500,),  # 08-13 ~ 08-14 莱昂纳多·达·芬奇（骑）
        50012571: (504500,),  # 08-15 ~ 08-16 阿尔托莉雅·卡斯特（术）
        50012581: (403500,),  # 08-17 莱昂纳多·达·芬奇（骑）
        50012591: (504500,),  # 08-18 ~ 08-22 阿尔托莉雅·卡斯特（术）
        50012601: (403500,),  # 08-23 莱昂纳多·达·芬奇（骑）
        50012611: (504500,),  # 08-24 阿尔托莉雅·卡斯特（术）
    },
}

_CLASS_HINTS: dict[int, tuple[str, ...]] = {
    1: ("剑士", "剑阶", "saber", "セイバー"),
    2: ("弓兵", "弓阶", "archer", "アーチャー"),
    3: ("枪兵", "枪阶", "lancer", "ランサー"),
    4: ("骑兵", "骑阶", "rider", "ライダー"),
    5: ("魔术师", "术阶", "caster", "キャスター"),
    6: ("暗匿者", "杀阶", "assassin", "アサシン"),
    7: ("狂战士", "狂阶", "berserker", "バーサーカー"),
    9: ("裁定者", "尺阶", "ruler", "ルーラー"),
    10: ("他人格", "丑阶", "alterego", "アルターエゴ"),
    11: ("复仇者", "仇阶", "avenger", "アヴェンジャー"),
    23: ("月之癌", "月癌", "mooncancer", "ムーンキャンサー"),
    25: ("降临者", "降阶", "foreigner", "フォーリナー"),
    28: ("伪装者", "诈阶", "pretender", "プリテンダー"),
    33: ("兽阶", "beast", "ビースト"),
}

_TITLE_ALIASES: dict[str, int] = {
    "莱妮丝": 403200,  # 司马懿〔莱妮丝〕
    "西行者": 502200,  # 玄奘三藏
    "鹤小姐": 504600,  # 克莱恩小姐
    "太空埃列什基伽勒": 3300200,  # 兽阶 埃列什基伽勒
    "スペース・エレシュキガル": 3300200,
    "雾都弃子": 600500,  # 开膛手杰克
    "山中老人": 602500,  # “山中老人”
    "吾绰": 604600,  # 呼延灼
    "重瞳": 703200,  # 项羽
    "祖政": 900600,  # 始皇帝
    "格里戈里·拉斯普京": 1001500,  # 言峰绮礼
    "琰女": 2500400,  # 杨贵妃
}

_EXCLUDE_WORDS: tuple[str, ...] = (
    "福袋",
    "英灵纪行",
    "英霊紀行",
    "over the same sky",
    "概念礼装",
    "剧情召唤",
    "新手",
    "英灵极点",
    "英霊極点",
    "专属pv",
    "ストーリー",
    "チュートリアル",
    "友情",
    "フレンド",
    "职阶别",
    "职介区别",
    "职阶区别",
    "クラス別",
    "纪念礼装",
    "礼装推荐",
    "每日替换",
    "日替",
    "、",
    "+",
)


def _norm(value: str) -> str:
    text = unicodedata.normalize("NFKC", value).lower()
    text = re.sub(r"[·・･\s]+", "", text)
    for src, dst in (("〔", "("), ("〕", ")"), ("［", "("), ("］", ")"), ("[", "("), ("]", ")")):
        text = text.replace(src, dst)
    return text


def resolve_gacha_pickup_ids(
    region: str,
    gacha_id: int,
    name: str,
    master: Any,
) -> tuple[int, ...]:
    """根据已核实历史表与实时从者字典解析单五星 UP 从者 ID；无法唯一确定时返回空元组。"""
    reg = "JP" if region == "JP" else "CN"
    known = HISTORICAL_SOLO_PICKUPS.get(reg, {}).get(int(gacha_id))
    if known:
        return tuple(sid for sid in known if sid in master.servants)
    if not isinstance(name, str) or not name.strip():
        return ()
    low = unicodedata.normalize("NFKC", name).lower()
    if any(word in low for word in _EXCLUDE_WORDS):
        return ()

    n_title = _norm(name)
    cands: list[tuple[str, int, int | None]] = []
    for sid, svt in master.servants.items():
        if svt.rarity == 5 and svt.playable and svt.name:
            nn = _norm(svt.name)
            if len(nn) >= 2 and nn in n_title:
                cands.append((nn, sid, svt.class_id))
    for alias, sid in _TITLE_ALIASES.items():
        svt = master.servants.get(sid)
        if svt is not None and svt.rarity == 5 and svt.playable:
            na = _norm(alias)
            if na in n_title:
                cands.append((na, sid, svt.class_id))
    if not cands:
        return ()

    matched_names = {c[0] for c in cands}
    longest_names = {
        n for n in matched_names if not any(n != other and n in other for other in matched_names)
    }
    by_sid: dict[int, tuple[str, int | None]] = {}
    for nn, sid, cid in cands:
        if nn in longest_names:
            by_sid[sid] = (nn, cid)
    if len(by_sid) == 1:
        return (next(iter(by_sid)),)

    # 同名多五星从者（如 阿尔托莉雅·卡斯特 术/狂、达·芬奇 术/骑）：仅在标题有唯一职阶消歧时确定。
    if len({v[0] for v in by_sid.values()}) == 1:
        hinted: set[int] = set()
        for cid, kws in _CLASS_HINTS.items():
            if any(
                f"({k})" in low or f"（{k}）" in low or f"：{k}" in low or f":{k}" in low
                for k in kws
            ):
                hinted.add(cid)
        if len(hinted) == 1:
            target_cid = next(iter(hinted))
            hits = [sid for sid, (_, cid) in by_sid.items() if cid == target_cid]
            if len(hits) == 1:
                return (hits[0],)
    return ()
