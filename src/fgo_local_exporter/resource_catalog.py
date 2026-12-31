"""读取公开资源版本；只接收字典，不下载或执行程序更新。"""

import concurrent.futures
import hashlib
import http.client
import json
import re
import ssl
import threading
import time
import urllib.error
import urllib.request
import zlib
from dataclasses import dataclass
from urllib.parse import urljoin, urlsplit

import httpx

from fgo_local_exporter.errors import ExportError

_ORIG_BUILD_OPENER = urllib.request.build_opener

__all__ = ["PublicResourceClient", "ResourceCatalog", "discover_catalog", "validate_url"]

_DATA = "https://raw.githubusercontent.com/chaldea-center/chaldea-data/main/dist/"
_DATA_CN = "https://data-cn.chaldea.center/"
_DATA_MIRROR = "https://data.chaldea.center/"
_MASTER_LATEST_URL = "https://stats.fate-go.top/master-latest.json"
_CDN_BLOBS = "https://yx5679.com/fgo-stats/master/blobs/"
_CDN_DATA = "https://yx5679.com/fgo-stats/master/data/"
_CDN_ATLAS = "https://yx5679.com/fgo-stats/master/atlas/"
_ATLAS_ORIGIN = "https://api.atlasacademy.io/"
_ATLAS_CN_ORIGIN = "https://api.atlas.chaldea.center/"
_INFO = _ATLAS_ORIGIN + "export/CN/info.json"
_EXTRA = _DATA_CN + "mstGachaCNExtra.json"
_ATLAS = _ATLAS_ORIGIN + "repo/CN/master/"
_JP_INFO = _ATLAS_ORIGIN + "export/JP/info.json"
_JP_ATLAS = _ATLAS_ORIGIN + "repo/JP/master/"
_ATLAS_PATHS = frozenset(
    {
        "export/CN/info.json",
        "export/JP/info.json",
        "repo/CN/master/mstGacha.json",
        "repo/CN/master/mstShop.json",
        "repo/JP/master/mstGacha.json",
        "repo/JP/master/mstShop.json",
    }
)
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
            parsed.netloc in {"data-cn.chaldea.center", "data.chaldea.center"}
            and re.fullmatch(r"/[A-Za-z0-9_.-]+\.json", parsed.path)
        )
        or (
            parsed.netloc == "yx5679.com"
            and re.fullmatch(
                r"/fgo-stats/master/(?:data/[A-Za-z0-9_.-]+\.json|blobs/[A-Za-z0-9_.-]+\.[0-9a-f]{16}\.json)",
                parsed.path,
            )
        )
        or url == _MASTER_LATEST_URL
    ) or url in {
        origin + path
        for origin in (_ATLAS_ORIGIN, _ATLAS_CN_ORIGIN, _CDN_ATLAS)
        for path in _ATLAS_PATHS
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
    if url == _EXTRA:
        return (url,)
    if url.startswith(_DATA):
        name = url.removeprefix(_DATA)
        return (_DATA_CN + name, _DATA_MIRROR + name, url)
    if url.startswith(_DATA_CN):
        name = url.removeprefix(_DATA_CN)
        return (url, _DATA_MIRROR + name, _DATA + name)
    if url.startswith(_DATA_MIRROR):
        name = url.removeprefix(_DATA_MIRROR)
        return (_DATA_CN + name, url, _DATA + name)
    if url.startswith(_ATLAS_ORIGIN):
        rest = url.removeprefix(_ATLAS_ORIGIN)
        return (_ATLAS_CN_ORIGIN + rest, url)
    if url.startswith(_ATLAS_CN_ORIGIN):
        rest = url.removeprefix(_ATLAS_CN_ORIGIN)
        return (url, _ATLAS_ORIGIN + rest)
    return (url,)


_CONNECT_TIMEOUT = 8
_SMALL_TOTAL_TIMEOUT = 15
_LARGE_TOTAL_TIMEOUT = 45
_RACE_DELAY = 1.5


class PublicResourceClient:
    def __init__(self, source_mode: str = "cdn"):
        self._pref_lock = threading.Lock()
        self._source_mode = "default" if source_mode == "default" else "cdn"
        self._preferred_data: str | None = None
        self._preferred_atlas: str | None = None
        self._cdn_blob_map: dict[str, str] = {}
        self._cdn_index_at: float = 0.0
        self.latest_client_release: dict | None = None
        self._pool_lock = threading.Lock()
        self._pools: dict[str, httpx.Client] = {}

    def set_source_mode(self, mode: str) -> None:
        normalized = "default" if mode == "default" else "cdn"
        with self._pref_lock:
            self._source_mode = normalized
            self._preferred_data = None
            self._preferred_atlas = None
            self._cdn_index_at = 0.0

    def refresh_cdn_index(self, *, stop=None, force: bool = False) -> dict[str, str]:
        """从 /master-latest.json（no-store，~2KB）读取最新不可变哈希文件映射，彻底消除 CDN 旧缓存。"""
        with self._pref_lock:
            if self._source_mode != "cdn":
                return {}
            if not force and self._cdn_blob_map and time.monotonic() - self._cdn_index_at < 30.0:
                return dict(self._cdn_blob_map)
        try:
            openers = self._build_openers()
            raw = self._try_candidate(_MASTER_LATEST_URL, openers, 256 * 1024, stop=stop)
            doc = _json(raw)
            if not isinstance(doc, dict) or doc.get("schema") != "fgo_master_latest.v1":
                return {}
            cdn_base = doc.get("cdn_base")
            files = doc.get("files")
            if cdn_base != _CDN_BLOBS or not isinstance(files, dict):
                return {}
            mapping: dict[str, str] = {}
            for logical_key, meta in files.items():
                if not isinstance(logical_key, str) or not isinstance(meta, dict):
                    continue
                blob = meta.get("blob")
                if not isinstance(blob, str) or not re.fullmatch(r"[A-Za-z0-9_.-]+\.[0-9a-f]{16}\.json", blob):
                    continue
                mapping[logical_key] = _CDN_BLOBS + blob
            client_info = doc.get("client")
            with self._pref_lock:
                self._cdn_blob_map = mapping
                self._cdn_index_at = time.monotonic()
                if isinstance(client_info, dict):
                    self.latest_client_release = client_info
            return mapping
        except ExportError as error:
            if error.code == "CANCELLED":
                raise
            return {}
        except Exception:
            return {}

    def _get_httpx_pool(self, proxy_url: str | None) -> httpx.Client:
        key = proxy_url or ""
        with self._pool_lock:
            client = self._pools.get(key)
            if client is None or client.is_closed:
                limits = httpx.Limits(max_connections=12, max_keepalive_connections=8)
                client = httpx.Client(
                    proxy=proxy_url,
                    trust_env=False,
                    follow_redirects=False,
                    limits=limits,
                    timeout=httpx.Timeout(_CONNECT_TIMEOUT, connect=_CONNECT_TIMEOUT),
                )
                self._pools[key] = client
            return client

    def close(self):
        with self._pool_lock:
            for client in self._pools.values():
                try:
                    client.close()
                except Exception:
                    pass
            self._pools.clear()

    def _httpx_download(
        self,
        proxy_url: str | None,
        url: str,
        limit: int,
        *,
        progress=None,
        stop=None,
        timeout=_CONNECT_TIMEOUT,
        total_timeout=None,
    ) -> bytes:
        budget = (
            total_timeout
            if total_timeout is not None
            else (_SMALL_TOTAL_TIMEOUT if limit <= 256 * 1024 else _LARGE_TOTAL_TIMEOUT)
        )
        deadline = time.monotonic() + budget
        client = self._get_httpx_pool(proxy_url)
        current_url = url
        headers = {
            "User-Agent": "FGOStatExporter/0.4",
            "Accept-Encoding": "gzip, deflate",
        }
        try:
            for _redirect in range(4):
                if stop is not None and stop.is_set():
                    raise ExportError("CANCELLED")
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise ExportError("RESOURCE_DOWNLOAD_FAILED")
                step_timeout = min(timeout, max(1.0, remaining))
                with client.stream(
                    "GET",
                    current_url,
                    headers=headers,
                    timeout=httpx.Timeout(step_timeout, connect=step_timeout),
                ) as response:
                    if response.status_code in {301, 302, 303, 307, 308}:
                        location = response.headers.get("Location", "")
                        next_url = urljoin(current_url, location)
                        if not location or urlsplit(next_url).scheme != "https":
                            raise ExportError("RESOURCE_REDIRECT_REJECTED")
                        current_url = next_url
                        continue
                    if response.status_code != 200:
                        raise ExportError("RESOURCE_DOWNLOAD_FAILED")
                    encoding = response.headers.get("Content-Encoding", "").lower().strip()
                    if encoding not in {"", "identity", "gzip", "deflate"}:
                        raise ExportError("RESOURCE_DOWNLOAD_FAILED")
                    length = response.headers.get("Content-Length")
                    raw_total = None
                    if encoding in {"", "identity"} and length is not None:
                        if not length.isascii() or not length.isdigit():
                            raise ExportError("RESOURCE_DOWNLOAD_FAILED")
                        raw_total = int(length)
                        if raw_total > limit:
                            raise ExportError("RESOURCE_SIZE_LIMIT")
                    chunks = bytearray()
                    for chunk in response.iter_bytes(64 * 1024):
                        if stop is not None and stop.is_set():
                            raise ExportError("CANCELLED")
                        if time.monotonic() >= deadline:
                            raise ExportError("RESOURCE_DOWNLOAD_FAILED")
                        if not chunk:
                            continue
                        chunks.extend(chunk)
                        if len(chunks) > limit:
                            raise ExportError("RESOURCE_SIZE_LIMIT")
                        if progress:
                            progress(len(chunks))
                    if raw_total is not None and len(chunks) != raw_total:
                        raise ExportError("RESOURCE_DOWNLOAD_FAILED")
                    return bytes(chunks)
            raise ExportError("RESOURCE_REDIRECT_REJECTED")
        except ExportError:
            raise
        except (httpx.HTTPError, OSError, TimeoutError, zlib.error):
            raise ExportError("RESOURCE_DOWNLOAD_FAILED") from None

    def _ordered_candidates(self, url):
        candidates = _candidate_urls(url)
        with self._pref_lock:
            mode = self._source_mode
            pref_data = self._preferred_data
            pref_atlas = self._preferred_atlas
            blob_map = self._cdn_blob_map
        if mode == "cdn":
            logical_key = None
            if url == _EXTRA:
                logical_key = "data/mstGachaCNExtra.json"
            elif url.startswith((_DATA, _DATA_CN, _DATA_MIRROR)):
                for prefix in (_DATA, _DATA_CN, _DATA_MIRROR):
                    if url.startswith(prefix):
                        logical_key = "data/" + url.removeprefix(prefix)
                        break
            elif url.startswith((_ATLAS_ORIGIN, _ATLAS_CN_ORIGIN)):
                for prefix in (_ATLAS_ORIGIN, _ATLAS_CN_ORIGIN):
                    if url.startswith(prefix):
                        logical_key = "atlas/" + url.removeprefix(prefix)
                        break
            if logical_key:
                # 优先走 /master-latest.json 下发的不可变哈希 URL（0 延迟、永不命中 CDN 旧缓存）
                cdn_url = blob_map.get(logical_key)
                if cdn_url and cdn_url not in candidates:
                    return (cdn_url, *candidates)
                # 仅当索引未拉取成功时兜底走原上游候选（不走可能被缓存的旧同名 CDN 路径）
        if len(candidates) <= 1:
            return candidates
        if url.startswith((_DATA, _DATA_CN, _DATA_MIRROR)) and pref_data:
            preferred = [c for c in candidates if c.startswith(pref_data)]
            rest = [c for c in candidates if not c.startswith(pref_data)]
            return tuple(preferred + rest)
        if url.startswith((_ATLAS_ORIGIN, _ATLAS_CN_ORIGIN)) and pref_atlas:
            preferred = [c for c in candidates if c.startswith(pref_atlas)]
            rest = [c for c in candidates if not c.startswith(pref_atlas)]
            return tuple(preferred + rest)
        return candidates

    def _remember_host(self, url):
        if url == _EXTRA:
            return
        with self._pref_lock:
            for prefix in (_DATA_CN, _DATA_MIRROR, _DATA):
                if url.startswith(prefix):
                    self._preferred_data = prefix
                    return
            for prefix in (_ATLAS_CN_ORIGIN, _ATLAS_ORIGIN):
                if url.startswith(prefix):
                    self._preferred_atlas = prefix
                    return

    def _download(
        self,
        client,
        url,
        limit,
        *,
        progress=None,
        stop=None,
        attempts=3,
        timeout=_CONNECT_TIMEOUT,
        total_timeout=None,
    ):
        chunks = bytearray()
        validator = None
        total = None
        budget = (
            total_timeout
            if total_timeout is not None
            else (_SMALL_TOTAL_TIMEOUT if limit <= 256 * 1024 else _LARGE_TOTAL_TIMEOUT)
        )
        deadline = time.monotonic() + budget
        for attempt in range(attempts):
            if stop is not None and stop.is_set():
                raise ExportError("CANCELLED")
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise ExportError("RESOURCE_DOWNLOAD_FAILED")
            if attempt:
                delay = min(0.25 * 2 ** (attempt - 1), 0.5)
                if stop is not None:
                    if stop.wait(delay):
                        raise ExportError("CANCELLED")
                else:
                    time.sleep(delay)
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise ExportError("RESOURCE_DOWNLOAD_FAILED")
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
            got_bytes_this_try = False
            try:
                request = urllib.request.Request(url, headers=headers)
                with client.open(request, timeout=min(timeout, max(1.0, remaining))) as response:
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
                        if time.monotonic() >= deadline:
                            raise ExportError("RESOURCE_DOWNLOAD_FAILED")
                        chunk = response.read(min(64 * 1024, limit + 1 - len(chunks)))
                        if not chunk:
                            break
                        got_bytes_this_try = True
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
                # 零字节阶段就报网关/超时错误，直接快速切下一个节点，不在坏节点原地死等。
                if not got_bytes_this_try and not chunks:
                    raise ExportError("RESOURCE_DOWNLOAD_FAILED") from None
            except (urllib.error.URLError, TimeoutError, OSError, http.client.HTTPException):
                # 已经拿到部分字节说明节点连通，继续原地尝试续传；零字节直接超时则快速切节点。
                if not got_bytes_this_try and not chunks:
                    raise ExportError("RESOURCE_DOWNLOAD_FAILED") from None
        raise ExportError("RESOURCE_DOWNLOAD_FAILED") from None

    def _build_openers(self):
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
        return openers

    def _try_candidate(self, candidate, openers, limit, *, progress=None, stop=None):
        if urllib.request.build_opener is _ORIG_BUILD_OPENER:
            proxies = _system_http_proxies()
            proxy_url = proxies.get("https") or proxies.get("http")
            proxy_choices = [proxy_url, None] if proxy_url else [None]
            last_error: ExportError | None = None
            for p_url in proxy_choices:
                try:
                    raw = self._httpx_download(
                        p_url, candidate, limit, progress=progress, stop=stop
                    )
                    self._remember_host(candidate)
                    return raw
                except ExportError as error:
                    if error.code in {
                        "CANCELLED",
                        "RESOURCE_SIZE_LIMIT",
                        "RESOURCE_REDIRECT_REJECTED",
                    }:
                        raise
                    last_error = error
            raise last_error or ExportError("RESOURCE_DOWNLOAD_FAILED")
        last_error = None
        for opener in openers:
            try:
                raw = self._download(opener, candidate, limit, progress=progress, stop=stop)
                self._remember_host(candidate)
                return raw
            except ExportError as error:
                if error.code in {
                    "CANCELLED",
                    "RESOURCE_SIZE_LIMIT",
                    "RESOURCE_REDIRECT_REJECTED",
                }:
                    raise
                last_error = error
        raise last_error or ExportError("RESOURCE_DOWNLOAD_FAILED")

    def _race_pair(self, first, second, openers, limit, *, stop=None):
        """先查首选节点；1.5 秒内未返回时并发拉起备选节点竞速，谁先成功用谁。"""
        done = threading.Event()
        lock = threading.Lock()
        result: list[bytes] = []
        fatal: list[ExportError] = []
        finished_count = [0]
        race_stop = threading.Event()

        class _MergedStop:
            def is_set(self):
                return race_stop.is_set() or (stop is not None and stop.is_set())

            def wait(self, sec):
                end = time.monotonic() + sec
                while time.monotonic() < end:
                    if self.is_set():
                        return True
                    time.sleep(min(0.05, max(0.0, end - time.monotonic())))
                return self.is_set()

        merged = _MergedStop()

        def worker(candidate, expected_total):
            try:
                raw = self._try_candidate(candidate, openers, limit, stop=merged)
            except ExportError as error:
                with lock:
                    if error.code in {
                        "CANCELLED",
                        "RESOURCE_SIZE_LIMIT",
                        "RESOURCE_REDIRECT_REJECTED",
                    }:
                        fatal.append(error)
                    finished_count[0] += 1
                    if finished_count[0] >= expected_total:
                        done.set()
                return
            with lock:
                if not result:
                    result.append(raw)
                    race_stop.set()
                    done.set()
                finished_count[0] += 1

        t1 = threading.Thread(target=worker, args=(first, 2), daemon=True)
        t1.start()
        # 等首选节点最多 1.5 秒；若提前成功或直接失败，立刻进入下一步不干等。
        deadline = time.monotonic() + _RACE_DELAY
        while time.monotonic() < deadline:
            if stop is not None and stop.is_set():
                race_stop.set()
                raise ExportError("CANCELLED")
            with lock:
                if result:
                    return result[0]
                if fatal:
                    race_stop.set()
                    raise fatal[0]
                if finished_count[0] >= 1:
                    break
            time.sleep(0.02)

        t2 = threading.Thread(target=worker, args=(second, 2), daemon=True)
        t2.start()
        while not done.wait(0.05):
            if stop is not None and stop.is_set():
                race_stop.set()
                raise ExportError("CANCELLED")
        with lock:
            if result:
                return result[0]
            if fatal:
                raise fatal[0]
        raise ExportError("RESOURCE_DOWNLOAD_FAILED")

    def get(self, url, limit, *, progress=None, stop=None):
        validate_url(url)
        if not 0 < limit <= _FILE_LIMIT:
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        openers = self._build_openers()
        candidates = self._ordered_candidates(url)
        # 小文件版本探针（无进度回调且 <= 256 KiB）启用 1.5 秒国内/海外并发竞速。
        if progress is None and limit <= 256 * 1024 and len(candidates) >= 2 and _RACE_DELAY > 0:
            try:
                return self._race_pair(candidates[0], candidates[1], openers, limit, stop=stop)
            except ExportError as error:
                if error.code in {
                    "CANCELLED",
                    "RESOURCE_SIZE_LIMIT",
                    "RESOURCE_REDIRECT_REJECTED",
                }:
                    raise
                candidates = candidates[2:]
        last_error: ExportError | None = None
        for candidate in candidates:
            try:
                return self._try_candidate(candidate, openers, limit, progress=progress, stop=stop)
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
        """下载前后并发比较源站版本，避免把更新过程中的两批文件混用。"""
        if hasattr(client, "refresh_cdn_index"):
            client.refresh_cdn_index(stop=stop, force=True)
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            f_ver = pool.submit(client.get, _DATA + "version.json", 256 * 1024, stop=stop)
            f_info = pool.submit(client.get, _INFO, 64 * 1024, stop=stop)
            f_extra = pool.submit(client.get, _EXTRA, 2 * 1024 * 1024, stop=stop)
            f_jp = pool.submit(client.get, _JP_INFO, 64 * 1024, stop=stop)
            version = f_ver.result()
            info = _atlas_info(f_info.result())
            extra = f_extra.result()
            jp_info = _atlas_info(f_jp.result())
        if (
            version != self.version_raw
            or info != self.atlas_info
            or hashlib.sha256(extra).hexdigest() != self.extra_digest
            or jp_info != self.atlas_jp_info
        ):
            raise ExportError("RESOURCE_VERSION_CHANGED")


def discover_catalog(client, stop):
    if hasattr(client, "refresh_cdn_index"):
        client.refresh_cdn_index(stop=stop, force=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        f_raw = pool.submit(client.get, _DATA + "version.json", 256 * 1024, stop=stop)
        f_info = pool.submit(client.get, _INFO, 64 * 1024, stop=stop)
        f_jp = pool.submit(client.get, _JP_INFO, 64 * 1024, stop=stop)
        f_extra = pool.submit(client.get, _EXTRA, 2 * 1024 * 1024, stop=stop)
        raw = f_raw.result()
        info = _atlas_info(f_info.result())
        jp_info = _atlas_info(f_jp.result())
        extra = f_extra.result()
    version = _json(raw)
    specs = _selected_files(version)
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
