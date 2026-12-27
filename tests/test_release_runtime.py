"""正式安卓运行依赖与调试信息检查，全用人工构造的字节码。"""

import hashlib
import importlib.util
import io
import json
import marshal
import sys
import zipfile
from pathlib import Path

import pytest

PROJECT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PROJECT / "tools"))
from android_release_runtime import clean, inventory, unwanted  # noqa: E402
from review_android import read_stripped_pyc  # noqa: E402


def bundle(extra=None):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as z:
        code = compile("def f():\n    return 7", "private.py", "exec")
        module = importlib.util.MAGIC_NUMBER + b"\0" * 12 + marshal.dumps(code)
        z.writestr("lib.pyc", module)
        z.writestr("unittest/main.pyc", module)
        z.writestr("werkzeug/debug/shared/debugger.js", b"forbidden")
        if extra:
            z.writestr(extra, b"unapproved")
    return data.getvalue()


def test_release_strips_only_reviewed_inputs(tmp_path, monkeypatch):
    folder = tmp_path / "chaquopy"
    folder.mkdir()
    resource = folder / "runtime.imy"
    app = folder / "app.imy"
    manifest = folder / "build.json"
    approved = bundle()
    monkeypatch.setattr(
        "android_release_runtime.INVENTORY", {resource.name: inventory(approved)[0]}
    )
    app.write_bytes(b"verified-app")
    resource.write_bytes(approved)
    index = {
        "assets": {p.name: hashlib.sha1(p.read_bytes()).hexdigest() for p in (resource, app)},
        "extract_packages": [],
        "python_version": "3.13",
    }
    manifest.write_text(json.dumps(index), encoding="utf-8")
    resource.write_bytes(bundle("unreviewed.py"))
    with pytest.raises(ValueError, match="UNREVIEWED_RUNTIME_CONTENT"):
        clean(folder)
    resource.write_bytes(approved)
    extra = folder / "unknown.imy"
    extra.touch()
    with pytest.raises(ValueError, match="UNREVIEWED_CHAQUOPY_ARCHIVE"):
        clean(folder)
    extra.unlink()
    clean(folder)
    with zipfile.ZipFile(resource) as z:
        assert z.namelist() == ["lib.pyc"]
        code = read_stripped_pyc(z.read("lib.pyc"))
        assert code.co_consts[0].co_filename == "<release>"
    index["assets"][resource.name] = hashlib.sha1(resource.read_bytes()).hexdigest()
    assert json.loads(manifest.read_bytes()) == index
    assert app.read_bytes() == b"verified-app"


def test_release_gate_keeps_runtime_and_strips_debug_components():
    assert not unwanted("jinja2/tests.pyc")
    assert not unwanted("werkzeug/test.pyc")
    for name in (
        "flask/testing.pyc",
        "click/testing.pyc",
        "anyio/pytest_plugin.pyc",
        "xxlimited.so",
        "lib-dynload/_xxtestfuzz.so",
        "_pyrepl/main.pyc",
        "doctest.pyc",
    ):
        assert unwanted(name)
    build = (PROJECT / "android/app/build.gradle").read_text("utf-8")
    assert "apply from: rootProject.file('release-runtime.gradle')" in build
    tasks = (PROJECT / "android/release-runtime.gradle").read_text("utf-8")
    for name in ("mergeDexRelease", "mergeReleaseGlobalSynthetics", "mergeReleaseAssets"):
        assert f"tasks.named('{name}')" in tasks
    for tool in ("StripDexDebug.java", "CompareDexDefaults.java", "android_release_runtime.py"):
        assert tool in tasks
