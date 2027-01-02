"""客户端自动版本提示（仅跳夸克网盘）与默认 CDN 不可变哈希字典索引测试。"""

from __future__ import annotations

import json
import re
import tomllib
from pathlib import Path

import pytest

from fgo_local_exporter import __version__
from fgo_local_exporter.client_update import (
    DEFAULT_QUARK_URL,
    is_newer_version,
    parse_version,
    sanitize_client_release,
)
from fgo_local_exporter.resource_catalog import PublicResourceClient, validate_url

pytestmark = pytest.mark.usefixtures("mirror_services")


def test_release_versions_match_the_cli_lockfile_and_android():
    root = Path(__file__).parents[1]
    project = tomllib.loads((root / "pyproject.toml").read_text("utf-8"))["project"]
    locked = tomllib.loads((root / "uv.lock").read_text("utf-8"))["package"]
    gradle = (root / "android/app/build.gradle").read_text("utf-8")
    assert __version__ == project["version"] == "0.5.6"
    assert [p["version"] for p in locked if p["name"] == project["name"]] == [__version__]
    assert re.findall(r"(?m)^\s*versionName '([^']+)'\s*$", gradle) == [__version__]
    assert re.findall(r"(?m)^\s*versionCode (\d+)\s*$", gradle) == ["32"]


@pytest.mark.parametrize("doc", ["DESKTOP.md", "ANDROID_USER.md", "ANDROID.md", "README.md"])
def test_client_import_help_covers_all_file_regions(doc):
    text = (Path(__file__).parents[1] / doc).read_text("utf-8")
    assert "国服、日服、台服" in text and "台服仅支持文件导入" in text
    assert "手动选择" in text and "自动识别" in text
    assert "国服、日服登录响应" not in text


def test_version_comparison_and_quark_only_sanitization():
    assert parse_version("0.5") == (0, 5, 0)
    assert parse_version("v0.5.1") == (0, 5, 1)
    assert is_newer_version("0.4.21", "0.5.0") is True
    assert is_newer_version("0.5.0", "0.5.0") is False
    assert is_newer_version("0.5.0", "0.5.1") is True
    assert is_newer_version("0.5.0", "0.4.99") is False

    # 拒绝非夸克域名（如 GitHub 或恶意地址），强制回落到默认夸克地址
    safe = sanitize_client_release(
        {
            "latest_version": "0.5.1",
            "release_notes": "修复若干问题",
            "quark_url": "https://github.com/ayamedog/fgo-stat-exporter/releases",
            "quark_code": "PYGB",
        },
        current_version="0.5.0",
    )
    assert safe["has_update"] is True
    assert safe["latest_version"] == "0.5.1"
    assert safe["quark_url"] == DEFAULT_QUARK_URL
    assert "github" not in str(safe)

    # 合法夸克链接原样放行
    ok = sanitize_client_release(
        {
            "latest_version": "0.6.0",
            "release_notes": "大版本升级",
            "quark_url": "https://pan.quark.cn/s/e3713a5de104?pwd=PYGB",
            "quark_code": "PYGB",
        },
        current_version="0.5.0",
    )
    assert ok["has_update"] is True
    assert ok["quark_url"] == "https://pan.quark.cn/s/e3713a5de104?pwd=PYGB"


def test_default_cdn_immutable_blob_routing(monkeypatch):
    client = PublicResourceClient()
    assert client._source_mode == "cdn"

    latest_payload = json.dumps(
        {
            "schema": "fgo_master_latest.v1",
            "updated_at": 1798714800,
            "cdn_base": "https://cdn.example.invalid/assets/master/blobs/",
            "files": {
                "data/version.json": {
                    "blob": "data-version.0123456789abcdef.json",
                    "sha256": "0123456789abcdef" + "0" * 48,
                    "bytes": 100,
                },
                "atlas/repo/CN/master/mstGacha.json": {
                    "blob": "cn-mstGacha.fedcba9876543210.json",
                    "sha256": "fedcba9876543210" + "f" * 48,
                    "bytes": 200,
                },
            },
            "client": {
                "latest_version": "0.5.1",
                "release_notes": "测试更新",
                "quark_url": DEFAULT_QUARK_URL,
                "quark_code": "PYGB",
            },
        }
    ).encode("utf-8")

    monkeypatch.setattr(client, "_build_openers", lambda: [])
    monkeypatch.setattr(client, "_try_candidate", lambda url, *_a, **_k: latest_payload)

    mapping = client.refresh_cdn_index(force=True)
    assert mapping["data/version.json"] == "https://cdn.example.invalid/assets/master/blobs/data-version.0123456789abcdef.json"
    assert client.latest_client_release["latest_version"] == "0.5.1"

    # 验证不可变 blob URL 排在首位，且能通过 URL 白名单校验
    cands = client._ordered_candidates("https://api.atlasacademy.io/repo/CN/master/mstGacha.json")
    assert cands[0] == "https://cdn.example.invalid/assets/master/blobs/cn-mstGacha.fedcba9876543210.json"
    assert cands[1:] == (
        "https://api.atlas.chaldea.center/repo/CN/master/mstGacha.json",
        "https://api.atlasacademy.io/repo/CN/master/mstGacha.json",
    )
    validate_url(cands[0])
    validate_url("https://updates.example.invalid/master-latest.json")

    # 切回原上游模式后不再走 CDN
    client.set_source_mode("default")
    cands_def = client._ordered_candidates("https://api.atlasacademy.io/repo/CN/master/mstGacha.json")
    assert all("cdn.example.invalid" not in u for u in cands_def)


def test_local_mirror_addresses_stay_out_of_public_sources():
    import subprocess
    from pathlib import Path
    from urllib.parse import urlsplit

    from fgo_stat_core.infrastructure import mirror_config

    root = Path(__file__).resolve().parents[1]
    config = Path("src/fgo_stat_core/infrastructure/mirrors.local.json")
    assert config.name in (root / ".gitignore").read_text("utf8").splitlines()
    if (root / ".git").exists():
        paths = subprocess.check_output(["git", "ls-files", "-z"], cwd=root).decode().split("\0")
        assert config.as_posix() not in paths
        hosts = {
            urlsplit(url).netloc.encode()
            for url in mirror_config.load(root / config) or ()
            if not urlsplit(url).netloc.endswith(".invalid")
        }
        for name in filter(None, paths):
            content = (root / name).read_bytes().lower()
            assert not any(host in content for host in hosts), name


def test_ui_assets_do_not_expose_cdn_domain():
    from pathlib import Path

    pkg_root = Path(__file__).resolve().parents[1] / "src" / "fgo_local_exporter"
    for sub in ("ui", "desktop_static", "mobile_static"):
        for path in (pkg_root / sub).rglob("*"):
            if path.is_file() and path.suffix in {".js", ".html", ".css"}:
                content = path.read_text(encoding="utf-8", errors="ignore")
                assert "cdn.example.invalid" not in content.lower(), path.name


def test_desktop_window_disables_dwm_shadow_and_matches_page_bg(monkeypatch, tmp_path):
    import sys

    import webview

    from fgo_local_exporter.desktop import main

    class EmptySettings:
        def read(self):
            return None

    captured = {}

    def fake_create_window(title, url, *, js_api, **kwargs):
        captured["kwargs"] = kwargs
        return object()

    monkeypatch.setattr(sys, "argv", ["FGOStatDesktop.exe"])
    monkeypatch.setattr("fgo_local_exporter.desktop.StorageSettings", EmptySettings)
    monkeypatch.setattr(
        "fgo_local_exporter.game_profile.default_profile_path",
        lambda: tmp_path / "game-protocol.json",
    )
    monkeypatch.setattr("fgo_local_exporter.desktop_storage.tempfile.tempdir", str(tmp_path))
    monkeypatch.setattr(webview, "create_window", fake_create_window)
    monkeypatch.setattr(webview, "start", lambda **_kw: None)
    main()
    assert captured["kwargs"].get("shadow") is False
    assert captured["kwargs"].get("background_color") == "#e4f3f7"


def test_android_native_bridge_uses_numeric_message_id():
    from pathlib import Path

    pkg_root = Path(__file__).resolve().parents[1] / "src" / "fgo_local_exporter"
    res_js = (pkg_root / "ui" / "resource-status.js").read_text(encoding="utf-8")
    mob_js = (pkg_root / "mobile_static" / "mobile.js").read_text(encoding="utf-8")
    mob_css = (pkg_root / "mobile_static" / "mobile.css").read_text(encoding="utf-8")
    # MainActivity.java 严格校验 FgoNative 消息 id 必须匹配 ^[0-9]{1,12}$，禁止拼接字母前缀
    assert '"upd-"' not in res_js and "'upd-'" not in res_js
    assert "fgoNativeOpenDownload" in res_js and "fgoNativeOpenDownload" in mob_js
    # 移动端更新横幅为纵向 flex，必须重置 flex-basis 避免 260px 空白
    assert "flex:0 0 auto" in mob_css


def test_cdn_miss_uses_only_the_original_upstream_after_failure(monkeypatch):
    from fgo_local_exporter.errors import ExportError

    client = PublicResourceClient()
    calls = []
    url = "https://api.atlasacademy.io/repo/CN/master/mstGacha.json"
    monkeypatch.setattr(client, "_build_openers", lambda: [])

    def offline(candidate, *args, **kwargs):
        calls.append(candidate)
        raise ExportError("RESOURCE_DOWNLOAD_FAILED")

    monkeypatch.setattr(client, "_try_candidate", offline)
    with pytest.raises(ExportError, match="RESOURCE_DOWNLOAD_FAILED"):
        client.get(url, 1024)
    assert calls[0] == "https://updates.example.invalid/master-latest.json"
    assert set(calls[1:]) == {url, url.replace("api.atlasacademy.io", "api.atlas.chaldea.center")}
    calls.clear()
    blob = "https://cdn.example.invalid/assets/master/blobs/cn.0123456789abcdef.json"
    client._cdn_blob_map["atlas/repo/CN/master/mstGacha.json"] = blob
    with pytest.raises(ExportError, match="RESOURCE_DOWNLOAD_FAILED"):
        client.get(url, 1024)
    assert calls[0] == blob
    assert set(calls[1:]) == {url, url.replace("api.atlasacademy.io", "api.atlas.chaldea.center")}
    client.set_source_mode("default")
    assert url in client._ordered_candidates(url)


def test_default_resource_redirect_cannot_escape_after_an_intermediate_hop():
    from fgo_local_exporter.resource_catalog import _redirect_allowed

    for host in ("cdn.example.invalid", "updates.example.invalid"):
        middle = f"https://{host}/some/redirect"
        assert _redirect_allowed(f"https://{host}/master-latest.json", middle)
        assert not _redirect_allowed(middle, "https://api.atlasacademy.io/info")
        assert not _redirect_allowed(middle, "https://data.chaldea.center/version.json")
        assert not _redirect_allowed(middle, f"http://{host}/data.json")
