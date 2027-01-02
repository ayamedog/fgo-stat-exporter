"""将完整解包审核、实测使用的文件与最终中文文件名逐项对应。"""

import hashlib
import json
from pathlib import Path


def verify_pair(
    folder: Path, version: str, *, exe: Path, apk: Path, desktop_review: Path, android_review: Path
) -> None:
    """审核工具在独立的英文路径运行，复制到交付目录后再检查一次。"""
    if not str(apk.absolute()).isascii():
        raise ValueError("APK_AUDIT_PATH")
    desktop = json.loads(desktop_review.read_bytes())
    android = json.loads(android_review.read_bytes())
    stem = f"FGO抓包软件-{version}"
    expected = {
        f"{stem}.exe": (exe, desktop["sha256"]),
        f"{stem}.apk": (apk, android["apk_sha256"]),
    }
    if folder.is_symlink() or folder.is_junction() or {f.name for f in folder.iterdir()} != set(
        expected
    ):
        raise ValueError("DELIVERY_FILES")
    for name, (source, checksum) in expected.items():
        for item in (source, folder / name):
            if item.is_symlink() or not item.is_file():
                raise ValueError("DELIVERY_FILES")
            with item.open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != checksum:
                    raise ValueError("DELIVERY_HASH")
