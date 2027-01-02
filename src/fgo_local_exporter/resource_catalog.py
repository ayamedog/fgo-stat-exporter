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
from fgo_stat_core.infrastructure import mirror_config

_ORIG_BUILD_OPENER = urllib.request.build_opener

__all__ = ["PublicResourceClient", "ResourceCatalog", "discover_catalog", "validate_url"]

_DATA = "https://raw.githubusercontent.com/chaldea-center/chaldea-data/main/dist/"
_DATA_CN = "https://data-cn.chaldea.center/"
_DATA_MIRROR = "https://data.chaldea.center/"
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
        *(f"export/{reg}/{kind}.json" for reg in ("CN","JP") for kind in ("basic_servant","nice_item")),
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


def _is_mirror_url(url: str) -> bool:
    routes = mirror_config.CURRENT
    if routes is None:
        return False
    return (
        url == routes.manifest_url
        or bool(re.fullmatch(
            re.escape(routes.cdn_base)
            + r"master/(?:data/[A-Za-z0-9_.-]+\.json|blobs/[A-Za-z0-9_.-]+\.[0-9a-f]{16}\.json)",
            url,
        ))
        or bool(re.fullmatch(
            re.escape(routes.pickup_base)
            + r"(?:master-latest|master-v2|master-tw|master-counters|live-extra|"
            r"[0-9a-f]{20}/gacha-(?:pickups-(?:cn|jp|tw)|counters))\.json",
            url,
        ))
        or url in {routes.cdn_base + "master/atlas/" + path for path in _ATLAS_PATHS}
    )


def validate_url(url):
    """仅允许固定上游和本地配置列出的资源路径。"""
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
        or _is_mirror_url(url)
    ) or url in {
        origin + path
        for origin in (_ATLAS_ORIGIN, _ATLAS_CN_ORIGIN)
        for path in _ATLAS_PATHS
    }
    if not allowed:
        raise ExportError("RESOURCE_MANIFEST_INVALID")


def _redirect_allowed(source, target):
    routes = mirror_config.CURRENT
    if routes and source.startswith(routes.pickup_base):
        return False
    parsed = urlsplit(target)
    if parsed.scheme != "https":
        return False
    origin = urlsplit(source).netloc
    if routes and origin in {
        urlsplit(routes.manifest_url).netloc, urlsplit(routes.cdn_base).netloc
    }:
        return parsed.netloc == origin
    try:
        validate_url(target)
    except ExportError:
        return False
    return target in _candidate_urls(source)


class _HttpsRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _redirect_allowed(req.full_url, newurl):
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
        self._source_mode = mirror_config.mode(source_mode)
        self._preferred_data: str | None = None
        self._preferred_atlas: str | None = None
        self._cdn_blob_map: dict[str, str] = {}
        self._cdn_content: dict[str, tuple[int, str]] = {}
        self._cdn_index_at: float = 0.0
        self.latest_client_release: dict | None = None
        self._pool_lock = threading.Lock()
        self._pools: dict[str, httpx.Client] = {}

    def set_source_mode(self, mode: str) -> None:
        normalized = mirror_config.mode(mode)
        with self._pref_lock:
            self._source_mode = normalized
            self._preferred_data = None
            self._preferred_atlas = None
            self._cdn_index_at = 0.0

    def refresh_cdn_index(self, *, stop=None, force: bool = False) -> dict[str, str]:
        """从 /master-latest.json（no-store，~2KB）读取最新不可变哈希文件映射，彻底消除 CDN 旧缓存。"""
        routes = mirror_config.CURRENT
        with self._pref_lock:
            if routes is None or self._source_mode != "cdn":
                return {}
            if not force and self._cdn_blob_map and time.monotonic() - self._cdn_index_at < 30.0:
                return dict(self._cdn_blob_map)
            # 本轮清单缺失时由逻辑资源地址回退，不能继续下载上次的旧版本。
            self._cdn_blob_map = {}
            self._cdn_content = {}
            self._cdn_index_at = time.monotonic()
        try:
            openers = self._build_openers()
            raw = self._try_candidate(routes.manifest_url, openers, 256 * 1024, stop=stop)
            doc = _json(raw)
            if not isinstance(doc, dict) or doc.get("schema") != "fgo_master_latest.v1":
                return {}
            cdn_base = doc.get("cdn_base")
            files = doc.get("files")
            if cdn_base != routes.blobs or not isinstance(files, dict):
                return {}
            mapping: dict[str, str] = {}
            content = {}
            for logical_key, meta in files.items():
                if not isinstance(logical_key, str) or not isinstance(meta, dict):
                    continue
                blob = meta.get("blob")
                if not isinstance(blob, str) or not re.fullmatch(r"[A-Za-z0-9_.-]+\.[0-9a-f]{16}\.json", blob):
                    continue
                digest, size = meta.get("sha256"), meta.get("bytes")
                if not isinstance(digest, str) or not re.fullmatch("[0-9a-f]{64}", digest):
                    continue
                if type(size) is not int or not 0 < size <= _FILE_LIMIT:
                    continue
                if not blob.endswith("." + digest[:16] + ".json"):
                    continue
                mapping[logical_key] = routes.blobs + blob
                content[routes.blobs + blob] = size, digest
            client_info = doc.get("client")
            with self._pref_lock:
                self._cdn_blob_map = mapping
                self._cdn_content = content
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
        routes = mirror_config.CURRENT
        if routes and url in (
            routes.pickup_base + "master-latest.json",
            routes.pickup_base + "master-v2.json",
            routes.pickup_base + "master-tw.json",
            routes.pickup_base + "master-counters.json",
            routes.pickup_base + "live-extra.json",
        ):
            headers["Cache-Control"] = "no-cache"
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
                        if not location or not _redirect_allowed(url, next_url):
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
        if mode == "cdn" and mirror_config.CURRENT:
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
                cdn_url = blob_map.get(logical_key)
                return (cdn_url, *candidates) if cdn_url else candidates
            if _is_mirror_url(url):
                return (url,)
            return ()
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

    def get_live_extra(self, version, stop):
        """补表只在检查资源时获取。原始字典线路永远不使用响应提供的地址。"""
        saved = getattr(self, "_saved_live", None)
        previous = None
        if saved:
            try:
                previous = _check_live(saved, version)
            except ExportError:
                saved = None
        try:
            raw = self.get_pickup("live-extra.json", 4 * 1024 * 1024, stop=stop)
            current = _check_live(raw, version)
            if previous and current["revision"] < previous["revision"]:
                return saved
            return raw
        except ExportError as error:
            if error.code == "CANCELLED":
                raise
            if saved:
                return saved

        # 自有补表暂时不可用，且本地没有同代可用数据时，才读取各区公开基础表。
        def fetch(pair):
            url = _ATLAS_ORIGIN + "export/" + pair[0] + "/" + pair[1] + ".json"
            return _json(self.get(url, _FILE_LIMIT, stop=stop))

        work = [(r, key) for r in ("CN", "JP") for key in ("basic_servant", "nice_item")]
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            records = dict(zip(work, pool.map(fetch, work), strict=True))
        result = {"schema": "fgo_live.v1", "revision": 1, "version": version, "regions": {}}
        for r in ("CN", "JP"):
            rows = records[r, "basic_servant"]
            tokens = records[r, "nice_item"]
            if not isinstance(rows, list) or not isinstance(tokens, list) or not rows or not tokens:
                raise ExportError("RESOURCE_MANIFEST_INVALID")
            fields = ("id", "name", "type", "rarity", "collectionNo", "classId")
            items = ("id", "name", "type", "background", "icon")
            result["regions"][r] = {
                "servants": [
                    {
                        **{k: s[k] for k in fields if k in s},
                        "extraAssets": {"faces": {"ascension": {"1": s["face"]}}}
                        if s.get("face")
                        else {},
                    }
                    for s in rows
                    if s.get("collectionNo") and s.get("type") in ("normal", "heroine")
                ],
                "items": [{k: m[k] for k in items if k in m} for m in tokens],
                "released": [s["id"] for s in rows] if r == "CN" else [],
                "obtains": {},
            }
        raw = json.dumps(result, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()
        _check_live(raw, version)
        return raw

    def get_pickup(self, name, limit, *, stop):
        # 项目专有数据不存在等价上游。两个线路都只读本站固定路径。
        routes = mirror_config.CURRENT
        if not routes:
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        return self.get(routes.pickup_base + name, limit, stop=stop)

    def get(self, url, limit, *, progress=None, stop=None):
        validate_url(url)
        if not 0 < limit <= _FILE_LIMIT:
            raise ExportError("RESOURCE_MANIFEST_INVALID")
        openers = self._build_openers()
        if (self._source_mode == "cdn" and not self._cdn_blob_map and not self._cdn_index_at
                and url.startswith((_DATA, _DATA_CN, _DATA_MIRROR, _ATLAS_ORIGIN, _ATLAS_CN_ORIGIN))):
            self.refresh_cdn_index(stop=stop)
        candidates = self._ordered_candidates(url)
        # 公开字典先单独尝试本站。上游竞速只能在本站明确失败或清单无此文件之后开始。
        routes = mirror_config.CURRENT
        if routes and len(candidates) > 1 and candidates[0].startswith(routes.blobs):
            try:
                with self._pref_lock:
                    expected = self._cdn_content.get(candidates[0])
                raw = self._try_candidate(candidates[0], openers, limit, progress=progress, stop=stop)
                if expected and (len(raw), hashlib.sha256(raw).hexdigest()) != expected:
                    raise ExportError("RESOURCE_DOWNLOAD_FAILED")
                return raw
            except ExportError as error:
                if error.code != "RESOURCE_DOWNLOAD_FAILED":
                    raise
                candidates = candidates[1:]
        if stop is not None and stop.is_set():
            raise ExportError("CANCELLED")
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


def _check_live(raw, version):
    def valid(ok):
        if not ok:
            raise ExportError("RESOURCE_MANIFEST_INVALID")

    def number(n):
        return type(n) is int and 0 < n < 2**53

    def image(url, region):
        valid(
            isinstance(url, str)
            and ".." not in url
            and re.fullmatch(
                r"https://static\.atlasacademy\.io/"
                + region
                + r"/[A-Za-z]+/[A-Za-z0-9_/@.-]+\.png",
                url,
            )
        )

    valid(isinstance(raw, bytes) and 0 < len(raw) <= 4 * 1024 * 1024)
    doc = _json(raw)
    valid(
        isinstance(doc, dict)
        and set(doc) == {"schema", "version", "regions", "revision"}
        and doc["schema"] == "fgo_live.v1"
        and number(doc["revision"])
        and doc["version"] == version
        and isinstance(doc["regions"], dict)
        and set(doc["regions"]) == {"CN", "JP"}
    )
    for reg, block in doc["regions"].items():
        valid(
            isinstance(block, dict) and set(block) == {"servants", "items", "released", "obtains"}
        )
        valid(
            isinstance(block["released"], list)
            and all(map(number, block["released"]))
            and (reg == "CN" or not block["released"])
        )
        valid(isinstance(block["obtains"], dict))
        for key, row in block["obtains"].items():
            valid(
                re.fullmatch("[1-9][0-9]{0,9}", key)
                and isinstance(row, list)
                and len(row) == 4
                and number(row[0])
                and number(row[1])
                and row[2] in (["limited"], ["permanent"], ["story"])
                and isinstance(row[3], str)
                and len(row[3]) <= 512
            )
        for kind in ("servants", "items"):
            rows = block[kind]
            valid(isinstance(rows, list) and len(rows) <= 20_000)
            seen = set()
            for row in rows:
                valid(
                    isinstance(row, dict)
                    and number(row.get("id"))
                    and row["id"] not in seen
                    and isinstance(row.get("name"), str)
                    and len(row["name"]) <= 512
                )
                seen.add(row["id"])
                if kind == "items":
                    valid(set(row) <= {"id", "name", "type", "background", "icon"})
                    if row.get("icon"):
                        image(row["icon"], reg)
                    continue
                valid(
                    set(row)
                    <= {
                        "id",
                        "name",
                        "type",
                        "classId",
                        "collectionNo",
                        "rarity",
                        "extraAssets",
                        "skills",
                        "classPassive",
                        "appendPassive",
                        "ascensionMaterials",
                        "skillMaterials",
                        "appendSkillMaterials",
                    }
                )
                for kind_name in ("ascensionMaterials", "skillMaterials", "appendSkillMaterials"):
                    recipes = row.get(kind_name, {})
                    valid(isinstance(recipes, dict) and len(recipes) <= 10)
                    for position, step in recipes.items():
                        valid(
                            re.fullmatch("[0-9]", position)
                            and isinstance(step, dict)
                            and set(step) == {"qp", "items"}
                            and type(step["qp"]) is int
                            and step["qp"] >= 0
                            and isinstance(step["items"], list)
                            and len(step["items"]) <= 128
                        )
                        valid(
                            all(
                                isinstance(part, dict)
                                and set(part) == {"itemId", "amount"}
                                and number(part["itemId"])
                                and number(part["amount"])
                                for part in step["items"]
                            )
                        )
                for skill_type in ("skills", "classPassive", "appendPassive"):
                    skills = row.get(skill_type, [])
                    valid(isinstance(skills, list) and len(skills) <= 1024)
                    for skill in skills:
                        valid(isinstance(skill, dict))
                        if skill_type == "classPassive":
                            valid(set(skill) == {"id"} and number(skill["id"]))
                        elif skill_type == "skills":
                            valid(
                                set(skill) == {"id", "num"}
                                and number(skill["id"])
                                and number(skill["num"])
                            )
                        else:
                            valid(
                                set(skill) == {"num", "skill"}
                                and number(skill["num"])
                                and isinstance(skill["skill"], dict)
                                and set(skill["skill"]) == {"id"}
                                and number(skill["skill"]["id"])
                            )
                valid(
                    number(row.get("classId"))
                    and number(row.get("collectionNo"))
                    and type(row.get("rarity")) is int
                    and 0 <= row["rarity"] <= 5
                )
                valid(isinstance(row.get("extraAssets"), dict))
                for key, group in row["extraAssets"].items():
                    valid(
                        key in ("faces", "narrowFigure", "status", "charaGraph")
                        and isinstance(group, dict)
                        and set(group) == {"ascension"}
                        and isinstance(group["ascension"], dict)
                    )
                    for stage, url in group["ascension"].items():
                        valid(stage in ("1", "2", "3", "4"))
                        image(url, reg)
    return doc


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
    mirrored = {}
    if hasattr(client, "refresh_cdn_index"):
        mirrored = client.refresh_cdn_index(stop=stop, force=True) or {}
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
    # 先核验上游的全部分片连续性。网站仅同步统计使用的名称与实装数据，
    # 第 1 片是 skill_detail / td_detail，完整的本站目录不能因此每次都去外站。
    names = {spec["filename"] for spec in specs}
    mapping = {"mappingData.2.json", "mappingData.3.json"}
    if (mapping <= names and all("data/" + name in mirrored for name in mapping)
            and "data/mappingData.1.json" not in mirrored):
        specs = [spec for spec in specs if spec["filename"] != "mappingData.1.json"]
    if not isinstance(_json(extra), list):
        raise ExportError("RESOURCE_MANIFEST_INVALID")
    revision, extra_digest = hashlib.sha256(raw).hexdigest(), hashlib.sha256(extra).hexdigest()
    label = (
        f"cn-jp-{version['timestamp']}-{revision[:10]}-"
        f"{info['hash']}-{jp_info['hash']}-{extra_digest[:8]}"
    )
    supplied = {("data", "version.json"): raw, ("atlas-cn", "mstGachaCNExtra.json"): extra}
    routes = mirror_config.CURRENT
    if routes and hasattr(client, "get_live_extra"):
        supplement = client.get_live_extra(revision, stop)
        _check_live(supplement, revision)
        digest = hashlib.sha256(supplement).hexdigest()
        label += "-s" + digest[:12]
        specs.append(
            {
                "filename": "live-extra.json",
                "url": routes.pickup_base + "live-extra.json",
                "bytes": len(supplement),
                "sha256": digest,
            }
        )
        supplied["data", "live-extra.json"] = supplement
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
        supplied,
        raw,
        info,
        extra_digest,
        jp_info,
    )
