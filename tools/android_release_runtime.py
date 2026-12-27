"""剥离固定版本 Chaquopy 依赖中的调试信息及测试组件。"""

import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path

from android_preaudit_candidate.pyc_strip_candidate import rewrite_build_json, rewrite_imy

# 从已核对的双 ABI 依赖逐成员计算，排除仅记录编译时刻的 pyc 头。
# 运行依赖更新时需逐项复核新增、删除及有变化的内容。
INVENTORY = {
    "bootstrap.imy": "2169b76d433775d61c2209da57950f43"
    "6e1205f00393346af91ba173272e2de2",
    "requirements-arm64-v8a.imy": "99eef173358022cb7be02c10ef5173a9"
    "608cb2090710ad4af1ad9bb41ea6f40e",
    "requirements-common.imy": "745ca70e340d6a512f00bfb0baf8cb2c"
    "830d42300cf56e2c71a710a96ba6c1a8",
    "requirements-x86_64.imy": "2bef11516ac3143a6ab597a9186eac08"
    "4c8899c60806a78511b1d672ba487dbb",
    "stdlib-arm64-v8a.imy": "1afd40b11cfec62600068f7e131e2d0b"
    "a8b6c30ebdde717c9ba5520cebcadd14",
    "stdlib-common.imy": "ce05a7925dd5a1403b165b39f6c35de3"
    "39fca8e9ff2a4d481f5cfd1e5e107b3b",
    "stdlib-x86_64.imy": "5ad5dc553fd9687d27d8a47962680a1a"
    "bfcc9af9fc6f5ef4941ab6c21e53b5ac",
}
DROP = {
    "annotated_types/test_cases.pyc",
    "anyio/pytest_plugin.pyc",
    "click/testing.pyc",
    "flask/testing.pyc",
    "werkzeug/testapp.pyc",
    "doctest.pyc",
}


def unwanted(name):
    return (
        name in DROP
        or name.startswith(("werkzeug/debug/shared/", "unittest/", "_pyrepl/"))
        or name.split("/")[-1].split(".")[0]
        in {"xxlimited", "xxlimited_35", "xxsubtype", "_xxtestfuzz"}
    )


def inventory(data):
    entries = {}
    checksums = {}
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        for entry in archive.infolist():
            name = entry.filename
            if name in entries or entry.file_size > 64 * 1024**2:
                raise ValueError("INVALID_RUNTIME_MEMBER")
            raw = archive.read(entry)
            pyc = name.endswith(".pyc")
            digest = hashlib.sha256(raw).hexdigest()
            checksums[name] = hashlib.sha256(raw[16:]).hexdigest() if pyc else digest
            action = "drop" if unwanted(name) else "strip_pyc" if pyc else "copy"
            entries[name] = {"sha256": digest, "action": action}
    frozen = json.dumps(checksums, sort_keys=True, separators=(",", ":")).encode()
    return hashlib.sha256(frozen).hexdigest(), entries


def clean(root):
    if root.is_symlink() or root.resolve().name != "chaquopy":
        raise ValueError("INVALID_RUNTIME_PATH")
    manifest = root / "build.json"
    paths = [p for p in root.rglob("*") if p.is_file() and p != manifest]
    if any(p.is_symlink() or not p.resolve().is_relative_to(root.resolve()) for p in paths):
        raise ValueError("INVALID_RUNTIME_PATH")
    source = {p.relative_to(root).as_posix(): p.read_bytes() for p in paths}
    updated = {}
    if {k for k in source if k.endswith(".imy")} != {*INVENTORY, "app.imy"}:
        raise ValueError("UNREVIEWED_CHAQUOPY_ARCHIVE")
    for name, expected in INVENTORY.items():
        actual, entries = inventory(source[name])
        if actual != expected:
            raise ValueError(f"UNREVIEWED_RUNTIME_CONTENT: {name}")
        updated[name] = rewrite_imy(source[name], entries)
    index = rewrite_build_json(manifest.read_bytes(), source, updated)
    for name, content in updated.items():
        (root / name).write_bytes(content)
    manifest.write_bytes(index)


if __name__ == "__main__":
    clean(Path(sys.argv[1]))
