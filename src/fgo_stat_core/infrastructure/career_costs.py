"""从报告同一代次的公开字典读取分步配方，不接收账号数据或外部路径。"""

import json
import re
from pathlib import Path
from typing import Any

from fgo_stat_core.contracts.career_costs import CareerCosts, CostStep, Material, ServantCosts
from fgo_stat_core.contracts.models import CaptureError
from fgo_stat_core.infrastructure.report_master import _live_extra, _merge, _name, _read
from fgo_stat_core.infrastructure.report_master_source import (
    report_master_parts,
    report_master_paths,
)

__all__ = ["load_career_costs"]


def _category(row: dict[str, Any]) -> str:
    item = row["id"]
    if row.get("type") == "eventItem":
        return "event"
    if item == 6999:
        return "crystals"
    if 7001 <= item <= 7007 or 7101 <= item <= 7107:
        return "pieces"
    if any(base < item <= base + 7 for base in (6000, 6100, 6200)):
        return "gems"
    # 卡片背景也出现在活动道具、技能石、传承结晶等上，不能单独作为常规素材判据。
    color = row.get("background")
    if (
        6500 <= item < 6999
        and row.get("type") == "skillLvUp"
        and color in {"gold", "silver", "bronze"}
    ):
        return str(color)
    return "unknown"


def _steps(row: dict[str, Any], field: str, indices: range) -> tuple[CostStep, ...] | None:
    steps = row.get(field)
    if steps == {} and field == "ascensionMaterials" and row["id"] == 800100:
        return ()
    if not isinstance(steps, dict) or set(steps) != {str(i) for i in indices}:
        return None
    result = []
    for index in indices:
        cost = steps[str(index)]
        qp = cost["qp"]
        materials = []
        if type(qp) is not int or qp < 0 or not isinstance(cost["items"], list):
            raise ValueError
        for entry in cost["items"]:
            item, amount = entry["itemId"], entry["amount"]
            if type(item) is not int or item <= 0 or type(amount) is not int or amount <= 0:
                raise ValueError
            materials.append((item, amount))
        result.append(CostStep(qp, tuple(materials)))
    return tuple(result)


def load_career_costs(data_dir: Path) -> CareerCosts:
    """兼容固定目录和 REPORT_MASTER_ACTIVE 代次，按清单复核读取的每个文件。"""
    try:
        root, _, _ = report_master_paths(data_dir, data_dir.parent / "atlas-cn")
        manifest = json.loads((root / "SOURCE_MANIFEST.json").read_bytes())
        revision = manifest.get("data_commit") or manifest.get("data_revision")
        names = [entry["filename"] for entry in manifest["files"]]
        if len(names) != len(set(names)):
            raise CaptureError("MASTER_MANIFEST_INCOMPLETE")
        # 早期客户端清单将版本散列和类型拆开，核对版本原文后再统一前缀。
        if manifest.get("revision_kind") == "version-json-sha256":
            _read(root, "version.json", manifest)
            digest = manifest["files"][names.index("version.json")]["sha256"]
            if revision not in (digest, f"sha256:{digest}"):
                raise CaptureError("MASTER_HASH_MISMATCH")
            revision = f"sha256:{digest}"
        if not isinstance(revision, str) or not re.fullmatch(
            r"(?:[a-f0-9]{40}|sha256:[a-f0-9]{64})", revision
        ):
            raise ValueError
        mappings: dict[str, Any] = {}
        # 老的完整清单包含用于技能说明的第一片，报告专用清单从第二片开始。
        start = 1 if "mappingData.1.json" in names else 2
        for filename in report_master_parts(manifest, "mappingData", start=start):
            if filename != "mappingData.1.json":
                mappings.update(_read(root, filename, manifest))
        _merge(mappings, _read(root, "mappingPatch.json", manifest))
        items: dict[int, Material] = {}
        for item in _read(root, "items.json", manifest):
            iid = item["id"]
            if type(iid) is not int or iid in items:
                raise ValueError
            items[iid] = Material(_name(item, mappings, "item_names"), _category(item))
        del mappings
        servants: dict[int, ServantCosts] = {}
        for filename in report_master_parts(manifest, "servants"):
            for row in _read(root, filename, manifest):
                sid = row["id"]
                if type(sid) is not int or sid in servants:
                    raise ValueError
                servants[sid] = ServantCosts(
                    _steps(row, "ascensionMaterials", range(4)),
                    _steps(row, "skillMaterials", range(1, 10)),
                    _steps(row, "appendSkillMaterials", range(1, 10)),
                )
        # 与主分片一致，成本字典按全局编号存放，两服是否实装仍由各自的从者主表判断。
        for region in ("JP", "CN"):
            live = _live_extra(root, manifest, region)
            for item in live["items"]:
                items.setdefault(item["id"], Material(item["name"], _category(item)))
            for row in live["servants"]:
                servants.setdefault(
                    row["id"],
                    ServantCosts(
                        _steps(row, "ascensionMaterials", range(4)),
                        _steps(row, "skillMaterials", range(1, 10)),
                        _steps(row, "appendSkillMaterials", range(1, 10)),
                    ),
                )
        return CareerCosts(revision, servants, items)
    except CaptureError:
        raise
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        raise CaptureError("MASTER_DATA_INVALID") from None
