"""读取公开资源版本；只接收字典，不下载或执行程序更新。"""

import hashlib
import http.client
import json
import re
import ssl
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from urllib.parse import urlsplit

from fgo_local_exporter.errors import ExportError

__all__ = ["PublicResourceClient", "ResourceCatalog", "discover_catalog", "validate_url"]

_DATA = "https://raw.githubusercontent.com/chaldea-center/chaldea-data/main/dist/"
_DATA_MIRROR = "https://data.chaldea.center/"
_INFO = "https://api.atlasacademy.io/export/CN/info.json"
_EXTRA = "https://data-cn.chaldea.center/mstGachaCNExtra.json"
_ATLAS = "https://api.atlasacademy.io/repo/CN/master/"
_JP_INFO = "https://api.atlasacademy.io/export/JP/info.json"
_JP_ATLAS = "https://api.atlasacademy.io/repo/JP/master/"
_SINGLES = frozenset(
    {
        "items.json",
        "entities.json",
        "mappingPatch.json",
        "classBoards.json",
        "grandGraphs.json",
        "constData.json",
        "baseSkills.json",
    }
)
_PARTS = ("servants", "craftEssences", "wars", "wiki.servants", "mappingData")
_FILE_LIMIT = 16 * 1024 * 1024


def validate_url(url):
    """地址由客户端固定代码拼接；拒绝其他仓库、查询参数和跳转。"""
    if not isinstance(url, str):
        raise ExportError("RESOURCE_MANIFEST_INVALID")
    parsed = urlsplit(url)
    if parsed.scheme != "https" or parsed.query or parsed.fragment or ".." in parsed.path:
        raise ExportError("RESOURCE_MANIFEST_INVALID")
    allowed = (
        (
            parsed.netloc == "raw.githubusercontent.com"
            and re.fullmatch(
                r"/chaldea-center/chaldea-data/(?:main|[0-9a-f]{40})/dist/[A-Za-z0-9_.-]+\.json",
                parsed.path,
            )
        )
        or (
            parsed.netloc == "data.chaldea.center"
            and re.fullmatch(r"/[A-Za-z0-9_.-]+\.json", parsed.path)
        )
    ) or url in {
        _INFO,
        _EXTRA,
        _ATLAS + "mstGacha.json",
        _ATLAS + "mstShop.json",
        _JP_INFO,
        _JP_ATLAS + "mstGacha.json",
        _JP_ATLAS + "mstShop.json",
    }
    if not allowed:
        raise ExportError("RESOURCE_MANIFEST_INVALID")


class _HttpsRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urlsplit(newurl).scheme != "https":
            raise ExportError("RESOURCE_REDIRECT_REJECTED")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def _system_http_proxies():
    proxies = urllib.request.getproxies()
    return {
        scheme: target
        for scheme, target in proxies.items()
        if scheme in {"http", "https"}
        and isinstance(target, str)
        and target.startswith(("http://", "https://"))
    }


def _candidate_urls(url):
    if url.startswith(_DATA):
        name = url.removeprefix(_DATA)
        return (_DATA_MIRROR + name, url)
    if url.startswith(_DATA_MIRROR):
        name = url.removeprefix(_DATA_MIRROR)
        return (url, _DATA + name)
    return (url,)


class PublicResourceClient:
    def _download(self, client, url, limit, *, progress=None, stop=None, attempts=3):
        chunks = bytearray()
        validator = None
        total = None
        for attempt in range(attempts):
            if stop is not None and stop.is_set():
                raise ExportError("CANCELLED")
            if attempt:
                delay = min(0.25 * 2 ** (attempt - 1), 0.5)
                if stop is not None:
                    if stop.wait(delay):
                        raise ExportError("CANCELLED")
                else:
                    time.sleep(delay)
            # 只有源站提供强 ETag 和完整长度时，才能确认续传仍属于同一版本。
            resume = bool(chunks and validator and total is not None)
            if not resume and chunks:
                chunks.clear()
                if progress:
                    progress(0)
            headers = {
                "User-Agent": "FGOStatExporter/0.4",
                "Cache-Control": "no-cache",
                "Accept-Encoding": "identity",
            }
            if resume:
                headers.update({"Range": f"bytes={len(chunks)}-", "If-Range": validator})
            try:
                request = urllib.request.Request(url, headers=headers)
                with client.open(request, timeout=30) as response:
                    status = getattr(response, "status", 200)
                    response_headers = getattr(response, "headers", {})
                    encoding = response_headers.get("Content-Encoding", "identity").lower()
                    if encoding not in {"", "identity"}:
                        raise ExportError("RESOURCE_DOWNLOAD_FAILED")
                    if resume and status == 200:
                        # 不支持 Range 或文件已改变：舍弃旧片段，从头验证新响应。
                        chunks.clear()
                        if progress:
                            progress(0)
                        resume = False
                    if resume:
                        match = re.fullmatch(
                            r"bytes ([0-9]+)-([0-9]+)/([0-9]+)",
                            response_headers.get("Content-Range", ""),
                        )
                        if (
                            status != 206
                            or match is None
                            or int(match[1]) != len(chunks)
                            or int(match[2]) != int(match[3]) - 1
                            or int(match[3]) != total
                            or response_headers.get("ETag") != validator
                        ):
                            # 避免拼接错误版本；下次只能从头请求。
                            chunks.clear()
                            validator = total = None
                            if progress:
                                progress(0)
                            raise OSError("invalid range response")
                    else:
                        if status != 200:
                            raise ExportError("RESOURCE_DOWNLOAD_FAILED")
                        tag = response_headers.get("ETag", "")
                        validator = tag if re.fullmatch(r'"[\x21\x23-\x7e]*"', tag) else None
                        length = response_headers.get("Content-Length")
                        if length is not None:
                            if not length.isascii() or not length.isdigit():
                                raise ExportError("RESOURCE_DOWNLOAD_FAILED")
                            total = int(length)
                            if total > limit:
                                raise ExportError("RESOURCE_SIZE_LIMIT")
                        else:
                            total = None
                    while len(chunks) <= limit:
                        if stop is not None and stop.is_set():
                            raise ExportError("CANCELLED")
                        chunk = response.read(min(64 * 1024, limit + 1 - len(chunks)))
                        if not chunk:
                            break
                        chunks.extend(chunk)
                        if progress:
                            progress(len(chunks))
                    if len(chunks) > limit:
                        raise ExportError("RESOURCE_SIZE_LIMIT")
                    if total is not None and len(chunks) != total:
                        raise OSError("incomplete response")
                    return bytes(chunks)
            except urllib.error.HTTPError as error:
                if resume and error.code in {412, 416}:
                    chunks.clear()
                    validator = total = None
                    if progress:
                        progress(0)
                    continue
                if error.code not in {408, 429, 500, 502, 503, 504}:
                    raise ExportError("RESOURCE_DOWNLOAD_FAILED") from None
            except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException):
                pass
        raise ExportError("RESOURCE_DOWNLOAD_FAILED") from None

    def get(self, url, limit, *, progress=None, stop=None):
        validate_url(url)
        if not 0 < limit <= _FILE_LIMIT:
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        proxies = _system_http_proxies()
        openers = [
            urllib.request.build_opener(
                urllib.request.ProxyHandler(proxies)
                if proxies
                else urllib.request.ProxyHandler({}),
                _HttpsRedirect(),
                urllib.request.HTTPSHandler(context=ssl.create_default_context()),
            )
        ]
        if proxies:
            # 系统代理失效或误配时自动回退直连，避免本地残留代理配置导致无法拉取。
            openers.append(
                urllib.request.build_opener(
                    urllib.request.ProxyHandler({}),
                    _HttpsRedirect(),
                    urllib.request.HTTPSHandler(context=ssl.create_default_context()),
                )
            )
        last_error: ExportError | None = None
        for candidate in _candidate_urls(url):
            for opener in openers:
                try:
                    return self._download(
                        opener, candidate, limit, progress=progress, stop=stop
                    )
                except ExportError as error:
                    if error.code in {
                        "CANCELLED",
                        "RESOURCE_SIZE_LIMIT",
                        "RESOURCE_REDIRECT_REJECTED",
                    }:
                        raise
                    last_error = error
        raise last_error or ExportError("RESOURCE_DOWNLOAD_FAILED")


def _json(raw):
    try:
        return json.loads(raw)
    except (ValueError, RecursionError):
        raise ExportError("RESOURCE_MANIFEST_INVALID") from None


def _selected_files(version):
    if (
        not isinstance(version, dict)
        or type(version.get("timestamp")) is not int
        or not 0 < version["timestamp"] < 32_503_680_000
    ):
        raise ExportError("RESOURCE_MANIFEST_INVALID")
    files = version.get("files")
    if not isinstance(files, dict) or not 1 <= len(files) <= 1024:
        raise ExportError("RESOURCE_MANIFEST_INVALID")
    names = set(_SINGLES)
    for prefix in _PARTS:
        matching = {
            name for name in files if re.fullmatch(re.escape(prefix) + r"\.[1-9][0-9]*\.json", name)
        }
        if not matching or len(matching) > 64:
            raise ExportError("RESOURCE_CATALOG_INCOMPLETE")
        if matching != {f"{prefix}.{i}.json" for i in range(1, len(matching) + 1)}:
            raise ExportError("RESOURCE_CATALOG_INCOMPLETE")
        names.update(matching)
    if not names.issubset(files) or len(names) > 192:
        raise ExportError("RESOURCE_CATALOG_INCOMPLETE")
    specs = []
    for name in sorted(names):
        row = files[name]
        if (
            not isinstance(row, dict)
            or row.get("filename") != name
            or type(row.get("size")) is not int
            or not 0 < row["size"] <= _FILE_LIMIT
            or not isinstance(row.get("hash"), str)
            or not re.fullmatch(r"[0-9a-f]{6,32}", row["hash"])
        ):
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        specs.append(
            {
                "filename": name,
                "url": _DATA + name,
                "bytes": row["size"],
                "upstream_md5": row["hash"],
            }
        )
    if sum(spec["bytes"] for spec in specs) > 192 * 1024 * 1024:
        raise ExportError("RESOURCE_SIZE_LIMIT")
    return specs


def _atlas_info(raw):
    value = _json(raw)
    if (
        not isinstance(value, dict)
        or not isinstance(value.get("hash"), str)
        or not re.fullmatch(r"[0-9a-f]{6,40}", value["hash"])
        or type(value.get("timestamp")) is not int
        or type(value.get("dataVer")) is not int
        or not 0 < value["timestamp"] < 32_503_680_000
        or not 0 < value["dataVer"] < 1_000_000
    ):
        raise ExportError("RESOURCE_MANIFEST_INVALID")
    return value


@dataclass
class ResourceCatalog:
    manifest: dict
    supplied: dict
    version_raw: bytes
    atlas_info: dict
    extra_digest: str
    atlas_jp_info: dict | None = None

    def verify_current(self, client, stop):
        """下载前后比较源站版本，避免把更新过程中的两批文件混用。"""
        version = client.get(_DATA + "version.json", 256 * 1024, stop=stop)
        info = _atlas_info(client.get(_INFO, 64 * 1024, stop=stop))
        extra = client.get(_EXTRA, 2 * 1024 * 1024, stop=stop)
        jp_info = _atlas_info(client.get(_JP_INFO, 64 * 1024, stop=stop))
        if (
            version != self.version_raw
            or info != self.atlas_info
            or hashlib.sha256(extra).hexdigest() != self.extra_digest
            or jp_info != self.atlas_jp_info
        ):
            raise ExportError("RESOURCE_VERSION_CHANGED")


def discover_catalog(client, stop):
    raw = client.get(_DATA + "version.json", 256 * 1024, stop=stop)
    version = _json(raw)
    specs = _selected_files(version)
    info = _atlas_info(client.get(_INFO, 64 * 1024, stop=stop))
    jp_info = _atlas_info(client.get(_JP_INFO, 64 * 1024, stop=stop))
    extra = client.get(_EXTRA, 2 * 1024 * 1024, stop=stop)
    if not isinstance(_json(extra), list):
        raise ExportError("RESOURCE_MANIFEST_INVALID")
    revision, extra_digest = hashlib.sha256(raw).hexdigest(), hashlib.sha256(extra).hexdigest()
    label = (
        f"cn-jp-{version['timestamp']}-{revision[:10]}-"
        f"{info['hash']}-{jp_info['hash']}-{extra_digest[:8]}"
    )
    manifest = {
        "version": label,
        "groups": {
            "data": {
                "data_revision": revision,
                "revision_kind": "version-json-sha256",
                "resource_version": label,
                "files": [
                    *specs,
                    {
                        "filename": "version.json",
                        "url": _DATA + "version.json",
                        "bytes": len(raw),
                        "sha256": revision,
                    },
                ],
            },
            "atlas-cn": {
                "region": "CN",
                "atlas_info": info,
                "resource_version": label,
                "files": [
                    {"filename": name, "url": _ATLAS + name}
                    for name in ("mstGacha.json", "mstShop.json")
                ]
                + [
                    {
                        "filename": "mstGachaCNExtra.json",
                        "url": _EXTRA,
                        "bytes": len(extra),
                        "sha256": extra_digest,
                    }
                ],
            },
            "atlas-jp": {
                "region": "JP",
                "atlas_info": jp_info,
                "resource_version": label,
                "files": [
                    {"filename": name, "url": _JP_ATLAS + name}
                    for name in ("mstGacha.json", "mstShop.json")
                ],
            },
        },
    }
    return ResourceCatalog(
        manifest,
        {("data", "version.json"): raw, ("atlas-cn", "mstGachaCNExtra.json"): extra},
        raw,
        info,
        extra_digest,
        jp_info,
    )
