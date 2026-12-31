"""客户端只读版本更新提示：仅比对版本号并跳转官方夸克下载页，绝不下载或执行安装包。"""

from __future__ import annotations

import json
import re
import threading
import time
from urllib.parse import urlsplit

import httpx

from fgo_local_exporter import __version__
from fgo_stat_core.infrastructure import mirror_config

__all__ = [
    "DEFAULT_QUARK_URL",
    "DEFAULT_QUARK_CODE",
    "ClientUpdateChecker",
    "is_newer_version",
    "parse_version",
    "sanitize_client_release",
]

DEFAULT_QUARK_URL = "https://pan.quark.cn/s/e3713a5de104?pwd=PYGB"
DEFAULT_QUARK_CODE = "PYGB"
_VERSION_RE = re.compile(r"^[0-9]+(?:\.[0-9]+){1,3}$")


def parse_version(value: object) -> tuple[int, ...] | None:
    if not isinstance(value, str):
        return None
    text = value.strip().lstrip("vV")
    if not _VERSION_RE.fullmatch(text):
        return None
    parts = [int(seg) for seg in text.split(".")]
    while len(parts) < 3:
        parts.append(0)
    return tuple(parts)


def is_newer_version(current: object, latest: object) -> bool:
    cur, nxt = parse_version(current), parse_version(latest)
    return bool(cur is not None and nxt is not None and nxt > cur)


def _valid_quark_url(url: object) -> str:
    if isinstance(url, str):
        parsed = urlsplit(url.strip())
        if (
            parsed.scheme == "https"
            and parsed.netloc == "pan.quark.cn"
            and parsed.path.startswith("/s/")
            and len(url.strip()) <= 256
        ):
            return url.strip()
    return DEFAULT_QUARK_URL


def sanitize_client_release(raw: object, current_version: str = __version__) -> dict[str, object]:
    base: dict[str, object] = {
        "current_version": current_version,
        "has_update": False,
        "latest_version": current_version,
        "release_notes": "",
        "quark_url": DEFAULT_QUARK_URL,
        "quark_code": DEFAULT_QUARK_CODE,
        "checked": False,
    }
    if not isinstance(raw, dict):
        return base
    latest = raw.get("latest_version")
    if parse_version(latest) is None:
        return base
    latest_str = str(latest).strip().lstrip("vV")
    notes = raw.get("release_notes")
    notes_str = notes.strip()[:240] if isinstance(notes, str) else ""
    code = raw.get("quark_code")
    code_str = code.strip()[:16] if isinstance(code, str) and code.strip() else DEFAULT_QUARK_CODE
    return {
        "current_version": current_version,
        "has_update": is_newer_version(current_version, latest_str),
        "latest_version": latest_str,
        "release_notes": notes_str,
        "quark_url": _valid_quark_url(raw.get("quark_url")),
        "quark_code": code_str,
        "checked": True,
    }


class ClientUpdateChecker:
    """非阻塞后台只读版本检查器；失败静默忽略，绝不影响离线使用。"""

    def __init__(self, current_version: str = __version__, url: str | None = None):
        self.current_version = current_version
        routes = mirror_config.CURRENT
        self.url = url if url is not None else (routes.manifest_url if routes else None)
        self._lock = threading.Lock()
        self._result = sanitize_client_release(None, current_version)
        self._checked_at = 0.0
        self._running = False

    def snapshot(
        self, *, hint_release: dict | None = None, trigger: bool = True
    ) -> dict[str, object]:
        if not self.url:
            return {
                "checked": True, "has_update": False, "enabled": False,
                "current_version": self.current_version,
            }
        with self._lock:
            if hint_release is not None:
                parsed = sanitize_client_release(hint_release, self.current_version)
                if parsed["checked"]:
                    self._result = parsed
                    self._checked_at = time.monotonic()
            should_start = (
                trigger
                and not self._running
                and (self._checked_at == 0.0 or time.monotonic() - self._checked_at > 1800.0)
            )
            if should_start:
                self._running = True
            snap = dict(self._result)
        if should_start:
            threading.Thread(target=self._run, daemon=True).start()
        return snap

    def _run(self) -> None:
        raw_client = None
        for trust_env in (True, False):
            try:
                with httpx.Client(
                    trust_env=trust_env,
                    follow_redirects=False,
                    timeout=httpx.Timeout(8.0, connect=6.0),
                ) as client:
                    res = client.get(
                        self.url,
                        headers={
                            "User-Agent": f"FGOStatExporter/{self.current_version}",
                            "Cache-Control": "no-cache",
                        },
                    )
                    if res.status_code == 200 and len(res.content) <= 256 * 1024:
                        doc = json.loads(res.content)
                        if isinstance(doc, dict) and isinstance(doc.get("client"), dict):
                            raw_client = doc["client"]
                            break
            except Exception:
                continue
        with self._lock:
            if raw_client is not None:
                self._result = sanitize_client_release(raw_client, self.current_version)
            self._checked_at = time.monotonic()
            self._running = False
