import hashlib
import importlib.util
import json
import marshal
import sys
import zipfile
from pathlib import Path

import pytest

TOOLS_DIR = Path(__file__).resolve().parents[1] / "tools"
if str(TOOLS_DIR) not in sys.path:
    sys.path.insert(0, str(TOOLS_DIR))

from inject_android_pyc import REQUIRED_MODULES, inject_pyc  # noqa: E402


def _make_pyc(name: str) -> bytes:
    code = compile(f"VALUE = {name!r}\n", "<release>", "exec")
    return importlib.util.MAGIC_NUMBER + b"\0" * 12 + marshal.dumps(code)


def _setup_chaquopy(tmp_path: Path):
    chaquopy = tmp_path / "chaquopy"
    chaquopy.mkdir()
    app_imy = chaquopy / "app.imy"
    with zipfile.ZipFile(app_imy, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("fgo_local_exporter/ui/index.html", b"<html>ok</html>")
    sha1 = hashlib.sha1(app_imy.read_bytes()).hexdigest()
    build_json = chaquopy / "build.json"
    build_json.write_text(
        json.dumps(
            {
                "assets": {"app.imy": sha1, "stdlib.imy": "0" * 40},
                "extract_packages": [],
                "python_version": "3.13",
            }
        ),
        encoding="utf-8",
    )
    return chaquopy, app_imy, build_json


def test_inject_pyc_merges_modules_and_updates_build_json(tmp_path):
    chaquopy, app_imy, build_json = _setup_chaquopy(tmp_path)
    prepared = tmp_path / "prepared"
    for module in (*REQUIRED_MODULES, "fgo_local_exporter/extra.pyc"):
        target = prepared / "python" / module
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(_make_pyc(module))
    static_file = prepared / "python/fgo_local_exporter/ui/index.html"
    static_file.parent.mkdir(parents=True, exist_ok=True)
    static_file.write_bytes(b"<html>ok</html>")

    pyc_count, total_files = inject_pyc(chaquopy, prepared)
    assert pyc_count == len(REQUIRED_MODULES) + 1
    assert total_files == len(REQUIRED_MODULES) + 2

    with zipfile.ZipFile(app_imy) as zf:
        names = set(zf.namelist())
        assert "fgo_local_exporter/ui/index.html" in names
        for module in REQUIRED_MODULES:
            assert module in names
            assert zf.read(module).startswith(importlib.util.MAGIC_NUMBER)

    build = json.loads(build_json.read_text(encoding="utf-8"))
    assert build["assets"]["app.imy"] == hashlib.sha1(app_imy.read_bytes()).hexdigest()
    assert build["assets"]["stdlib.imy"] == "0" * 40


def test_incremental_merge_must_not_pair_old_injection_with_new_metadata(tmp_path):
    chaquopy, app_imy, build_json = _setup_chaquopy(tmp_path)
    prepared = tmp_path / "prepared"
    for module in REQUIRED_MODULES:
        path = prepared / "python" / module
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(_make_pyc(module))
    original = app_imy.read_bytes()
    metadata = build_json.read_bytes()
    inject_pyc(chaquopy, prepared)
    previous = app_imy.read_bytes()
    # 二次构建若只更新元数据，旧的已注入归档必须被拒绝。
    build_json.write_bytes(metadata)
    with pytest.raises(ValueError, match="BUILD_JSON_APP_IMY_SHA1_MISMATCH"):
        inject_pyc(chaquopy, prepared)
    assert app_imy.read_bytes() == previous and build_json.read_bytes() == metadata
    app_imy.write_bytes(original)
    inject_pyc(chaquopy, prepared)
    assert app_imy.read_bytes() == previous


def test_inject_pyc_rejects_missing_required_modules(tmp_path):
    chaquopy, _, _ = _setup_chaquopy(tmp_path)
    prepared = tmp_path / "prepared"
    target = prepared / "python/fgo_local_exporter/mobile.pyc"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(_make_pyc("mobile"))

    with pytest.raises(ValueError, match="REQUIRED_PYC_MISSING"):
        inject_pyc(chaquopy, prepared)


def test_inject_pyc_rejects_raw_py_sources(tmp_path):
    chaquopy, _, _ = _setup_chaquopy(tmp_path)
    prepared = tmp_path / "prepared"
    for module in REQUIRED_MODULES:
        target = prepared / "python" / module
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(_make_pyc(module))
    (prepared / "python/fgo_local_exporter/leak.py").write_text("x = 1\n", encoding="utf-8")

    with pytest.raises(ValueError, match="SOURCE_FILE_FORBIDDEN"):
        inject_pyc(chaquopy, prepared)


def test_inject_pyc_rejects_unlinked_pydantic_core_so(tmp_path):
    chaquopy, _, _ = _setup_chaquopy(tmp_path)
    prepared = tmp_path / "prepared"
    for module in REQUIRED_MODULES:
        target = prepared / "python" / module
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(_make_pyc(module))
    req = chaquopy / "requirements-arm64-v8a.imy"
    with zipfile.ZipFile(req, "w") as zf:
        zf.writestr("pydantic_core/_pydantic_core.so", b"\x7fELFlibc.so\x00libm.so\x00")

    with pytest.raises(ValueError, match="PYDANTIC_CORE_LIBPYTHON_MISSING"):
        inject_pyc(chaquopy, prepared)

    with zipfile.ZipFile(req, "w") as zf:
        zf.writestr(
            "pydantic_core/_pydantic_core.so",
            b"\x7fELFlibc.so\x00libpython3.13.so\x00",
        )
    pyc_count, _ = inject_pyc(chaquopy, prepared)
    assert pyc_count == len(REQUIRED_MODULES)
