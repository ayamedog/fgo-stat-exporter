"""将预编译的 .pyc 模块注入 Chaquopy 的 app.imy 并同步更新 build.json 哈希。"""

import argparse
import hashlib
import importlib.util
import io
import json
import os
import tempfile
import zipfile
from pathlib import Path

REQUIRED_MODULES = (
    "fgo_local_exporter/__init__.pyc",
    "fgo_local_exporter/mobile.pyc",
    "fgo_local_exporter/local_api.pyc",
    "fgo_local_exporter/protocol.pyc",
    "fgo_local_exporter/pickup_updates.pyc",
    "fgo_local_exporter/resource_catalog.pyc",
    "fgo_stat_core/infrastructure/mirror_config.pyc",
    "fgo_stat_core/features/capture_import/fields.pyc",
    "fgo_stat_core/features/report/calculator.pyc",
    "fgo_stat_core/features/report/career.pyc",
    "fgo_stat_core/features/report/finale_raid.pyc",
    "fgo_stat_core/features/report/grand_duel.pyc",
)


def verify_native_requirements(chaquopy_root):
    """核验安卓原生扩展（如 pydantic_core）已正确链接 libpython3.13.so。"""
    root = Path(chaquopy_root).resolve()
    checked = 0
    for imy in sorted(root.glob("requirements-*.imy")):
        if imy.name == "requirements-common.imy":
            continue
        with zipfile.ZipFile(imy) as archive:
            if "pydantic_core/_pydantic_core.so" not in archive.namelist():
                continue
            raw = archive.read("pydantic_core/_pydantic_core.so")
            if b"libpython3.13.so" not in raw:
                raise ValueError(
                    f"PYDANTIC_CORE_LIBPYTHON_MISSING: {imy.name} 必须使用 wheels-linked 目录"
                )
            checked += 1
    return checked


def _unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"DUPLICATE_JSON_KEY: {key}")
        result[key] = value
    return result


def collect_staged_pyc(prepared_dir):
    python_root = Path(prepared_dir).resolve() / "python"
    if not python_root.is_dir():
        raise ValueError(f"PREPARED_PYTHON_MISSING: {python_root}")
    pyc_files = {}
    directories = set()
    for path in sorted(python_root.rglob("*")):
        if not path.is_file():
            continue
        rel = path.relative_to(python_root).as_posix()
        if rel.endswith((".py", ".pyi")):
            raise ValueError(f"SOURCE_FILE_FORBIDDEN: {rel}")
        if not rel.endswith(".pyc"):
            continue
        raw = path.read_bytes()
        if len(raw) < 16 or raw[:4] != importlib.util.MAGIC_NUMBER:
            raise ValueError(f"INVALID_PYC: {rel}")
        pyc_files[rel] = raw
        parent = Path(rel).parent
        while parent != Path("."):
            directories.add(parent.as_posix() + "/")
            parent = parent.parent
    missing = [name for name in REQUIRED_MODULES if name not in pyc_files]
    if missing:
        raise ValueError("REQUIRED_PYC_MISSING: " + ", ".join(missing))
    return pyc_files, directories


def inject_pyc(chaquopy_root, prepared_dir):
    root = Path(chaquopy_root).resolve()
    app_path = root / "app.imy"
    build_path = root / "build.json"
    if not app_path.is_file():
        raise ValueError(f"APP_IMY_MISSING: {app_path}")
    if not build_path.is_file():
        raise ValueError(f"BUILD_JSON_MISSING: {build_path}")

    pyc_files, pyc_dirs = collect_staged_pyc(prepared_dir)
    verify_native_requirements(root)
    original_app = app_path.read_bytes()
    build_raw = build_path.read_bytes()
    build = json.loads(build_raw, object_pairs_hook=_unique_pairs)
    if (
        not isinstance(build, dict)
        or not isinstance(build.get("assets"), dict)
        or "app.imy" not in build["assets"]
    ):
        raise ValueError("BUILD_JSON_INVALID")
    expected_sha1 = hashlib.sha1(original_app).hexdigest()
    if build["assets"]["app.imy"] != expected_sha1:
        raise ValueError("BUILD_JSON_APP_IMY_SHA1_MISMATCH")

    merged_files = {}
    merged_dirs = set(pyc_dirs)
    with zipfile.ZipFile(io.BytesIO(original_app)) as archive:
        for entry in archive.infolist():
            name = entry.filename
            if entry.is_dir():
                merged_dirs.add(name)
            elif not name.endswith(".pyc"):
                merged_files[name] = archive.read(entry)
    merged_files.update(pyc_files)

    target = io.BytesIO()
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name in sorted(merged_dirs | set(merged_files)):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            if name.endswith("/"):
                info.external_attr = (0o40755 << 16) | 0x10
                archive.writestr(info, b"")
            else:
                info.external_attr = 0o100644 << 16
                archive.writestr(info, merged_files[name])
    updated_app = target.getvalue()
    updated_sha1 = hashlib.sha1(updated_app).hexdigest()
    build["assets"]["app.imy"] = updated_sha1
    updated_build = json.dumps(build, sort_keys=True, separators=(",", ":")).encode("utf-8")

    staged = []
    try:
        for destination, content in ((app_path, updated_app), (build_path, updated_build)):
            fd, temp_name = tempfile.mkstemp(prefix=".pyc-inject-", dir=destination.parent)
            staged.append((Path(temp_name), destination))
            with os.fdopen(fd, "wb") as stream:
                stream.write(content)
        for source, destination in staged:
            os.replace(source, destination)
    finally:
        for source, _ in staged:
            source.unlink(missing_ok=True)

    with zipfile.ZipFile(app_path) as verify_zip:
        names = set(verify_zip.namelist())
        if not set(pyc_files).issubset(names):
            raise ValueError("INJECT_VERIFY_FAILED")
    if hashlib.sha1(app_path.read_bytes()).hexdigest() != updated_sha1:
        raise ValueError("INJECT_SHA1_VERIFY_FAILED")
    return len(pyc_files), len(merged_files)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--chaquopy-root", required=True)
    parser.add_argument("--prepared-dir", required=True)
    args = parser.parse_args()
    pyc_count, total_files = inject_pyc(args.chaquopy_root, args.prepared_dir)
    print(
        f"已注入 {pyc_count} 个预编译 .pyc 模块到 app.imy"
        f"（共 {total_files} 个文件）并更新 build.json。"
    )


if __name__ == "__main__":
    main()
