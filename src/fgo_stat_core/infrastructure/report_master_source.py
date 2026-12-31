"""解析已完整校验并原子发布的公共字典代次；不接受抓包提供的路径。"""

import json
import re
from pathlib import Path

from fgo_stat_core.contracts.models import CaptureError

ACTIVE_FILE = "REPORT_MASTER_ACTIVE.json"


def report_master_paths(
    data_dir: Path, atlas_dir: Path, atlas_jp_dir: Path | None = None
) -> tuple[Path, Path, Path | None]:
    """一次读取发布指针，整份报告固定使用同一代次；兼容尚未启用更新的目录。"""
    pointer = data_dir.parent / ACTIVE_FILE
    if not pointer.exists():
        return data_dir, atlas_dir, atlas_jp_dir
    try:
        if pointer.is_symlink() or pointer.stat().st_size > 4096:
            raise ValueError
        value = json.loads(pointer.read_bytes())
        if (
            set(value) != {"schema", "generation"}
            or value["schema"] != 1
            or not isinstance(value["generation"], str)
            or re.fullmatch(r"[a-f0-9]{64}", value["generation"]) is None
        ):
            raise ValueError
        root = data_dir.parent / "master-generations" / value["generation"]
        if root.resolve() != root.absolute() or not root.is_dir():
            raise ValueError
        cn, jp = root / "atlas-cn", root / "atlas-jp"
        # The configured region is derived from its audited manifest, never a
        # user/account identifier. Both region directories are published together.
        metadata = json.loads((atlas_dir / "SOURCE_MANIFEST.json").read_bytes())
        region = metadata["region"]
        if region not in {"CN", "JP"}:
            raise ValueError
        paths = (root / "data", jp if region == "JP" else cn, jp if atlas_jp_dir else None)
        for path in paths:
            if path is not None and (not path.is_dir() or path.is_symlink()):
                raise ValueError
        return paths
    except (OSError, ValueError, KeyError, TypeError):
        raise CaptureError("MASTER_ACTIVE_GENERATION_INVALID") from None


def report_master_parts(
    manifest: dict[str, object], prefix: str, *, start: int = 1
) -> tuple[str, ...]:
    """按受限清单读取连续分片，新增从者使上游扩片时不再固定漏掉后续片。"""
    files = manifest.get("files")
    if not isinstance(files, list):
        raise CaptureError("MASTER_MANIFEST_INCOMPLETE")
    names = [row.get("filename") for row in files if isinstance(row, dict)]
    matches = {
        int(match[1]): name
        for name in names
        if isinstance(name, str)
        and (match := re.fullmatch(re.escape(prefix) + r"\.([1-9][0-9]?)\.json", name))
    }
    all_shards = {
        name
        for name in names
        if isinstance(name, str) and re.fullmatch(re.escape(prefix) + r"\.[0-9]+\.json", name)
    }
    if (
        not matches
        or set(matches) != set(range(start, start + len(matches)))
        or all_shards != set(matches.values())
    ):
        raise CaptureError("MASTER_MANIFEST_INCOMPLETE")
    if len(matches) != sum(name in matches.values() for name in names):
        raise CaptureError("MASTER_MANIFEST_INCOMPLETE")
    return tuple(matches[index] for index in sorted(matches))
