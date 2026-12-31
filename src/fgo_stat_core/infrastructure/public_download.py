"""仅从公开图片源读取有界内容，不携带账号信息；支持系统代理并在代理不可用时回退直连。"""

import asyncio
import io
import re
from contextlib import asynccontextmanager
from typing import Protocol
from urllib.parse import urlsplit

import httpx

from fgo_stat_core.contracts.models import CaptureError

__all__ = [
    "ImageDownloader",
    "PublicImageDownloader",
    "get_image_source_mode",
    "set_image_source_mode",
]

_IMAGE_SOURCE_MODE = "cdn"
_CDN_ATLAS_PREFIX = "https://yx5679.com/fgo-stats/atlas"
_REPAIR_PREFIX = "https://yx5679.com/fgo-stats/test-pickups/atlas"


def get_image_source_mode() -> str:
    return _IMAGE_SOURCE_MODE


def set_image_source_mode(mode: str) -> None:
    global _IMAGE_SOURCE_MODE
    _IMAGE_SOURCE_MODE = "default" if mode == "default" else "cdn"


class ImageDownloader(Protocol):
    async def fetch(self, url: str) -> bytes: ...


class PublicImageDownloader:
    def __init__(self, *, limit: int = 4 * 1024 * 1024, timeout: float = 25):
        self.limit, self.timeout = limit, timeout
        self._client = None
        self._direct_client = None
        self._source = ""

    async def __aenter__(self):
        self._client = httpx.AsyncClient(
            trust_env=True, follow_redirects=True, max_redirects=3, timeout=self.timeout
        )
        return self

    async def __aexit__(self, *_args):
        for attr in ("_client", "_direct_client"):
            client = getattr(self, attr)
            if client is not None:
                await client.aclose()
                setattr(self, attr, None)

    @asynccontextmanager
    async def _connection(self, *, direct: bool = False):
        if not direct and self._client is not None:
            yield self._client
            return
        if direct and self._client is not None:
            if self._direct_client is None:
                self._direct_client = httpx.AsyncClient(
                    trust_env=False, follow_redirects=True, max_redirects=3, timeout=self.timeout
                )
            yield self._direct_client
            return
        async with httpx.AsyncClient(
            trust_env=not direct,
            follow_redirects=True,
            max_redirects=3,
            timeout=self.timeout,
        ) as client:
            yield client

    async def fetch(self, url: str) -> bytes:
        parsed = urlsplit(url)
        if (
            parsed.scheme != "https"
            or parsed.netloc != "static.atlasacademy.io"
            or parsed.query
            or parsed.fragment
            or ".." in parsed.path
            or not re.fullmatch(
                r"/(?:CN|JP|NA|KR|TW)/[A-Za-z]+/[A-Za-z0-9_/@.-]+\.png", parsed.path
            )
        ):
            raise CaptureError("REPORT_IMAGE_SOURCE_REJECTED")
        try:
            async with asyncio.timeout(self.timeout):
                try:
                    return await self._choose(parsed.path)
                except CaptureError as error:
                    if error.code != "REPORT_IMAGE_DOWNLOAD_FAILED":
                        raise
                    # 所有允许的地址首次都失败时，短暂退避后只重试一轮，总时限不延长。
                    await asyncio.sleep(min(0.35, self.timeout / 8))
                    return await self._choose(parsed.path)
        except (httpx.HTTPError, OSError, TimeoutError):
            raise CaptureError("REPORT_IMAGE_DOWNLOAD_FAILED") from None

    async def _choose(self, path):
        async def read(url, delay):
            if delay:
                await asyncio.sleep(delay)
            return await self._read(url)

        if _IMAGE_SOURCE_MODE == "cdn":
            choices = [prefix + path[:-4] + ".webp" for prefix in (_CDN_ATLAS_PREFIX, _REPAIR_PREFIX)]
            for target in choices:
                try:
                    # 本站首次失败后只重试相同的已校验路径，之后才允许公开源。
                    async with asyncio.timeout(min(5.0, self.timeout / (2 * len(choices)))):
                        return await self._read(target, accept_webp=True)
                except CaptureError as error:
                    if error.code != "REPORT_IMAGE_DOWNLOAD_FAILED":
                        raise
                except (httpx.HTTPError, OSError, TimeoutError, ValueError):
                    pass
            # 仅用调用方原始的同区图片路径，不跟随失败响应里的 Location。

        # 每张图独立选择线路，避免某张图或一个站点拖住整批下载。
        primary = self._source or _SOURCES[0]
        sources = (primary, next(host for host in _SOURCES if host != primary))
        tasks = {
            asyncio.create_task(read(host + path, delay)): host
            for host, delay in zip(sources, (0, 0.6), strict=True)
        }
        pending = set(tasks)
        oversized = False
        try:
            while pending:
                done, pending = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
                for task in done:
                    try:
                        raw = task.result()
                    except CaptureError as error:
                        oversized = oversized or error.code == "REPORT_IMAGE_TOO_LARGE"
                        continue
                    except (httpx.HTTPError, OSError, TimeoutError):
                        continue
                    self._source = tasks[task]
                    return raw
            raise CaptureError(
                "REPORT_IMAGE_TOO_LARGE" if oversized else "REPORT_IMAGE_DOWNLOAD_FAILED"
            )
        finally:
            for task in tasks:
                if not task.done():
                    task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)

    async def _read(self, url, *, accept_webp: bool = False):
        try:
            return await self._read_once(url, direct=False, accept_webp=accept_webp)
        except (httpx.HTTPError, OSError, TimeoutError):
            return await self._read_once(url, direct=True, accept_webp=accept_webp)

    async def _read_once(self, url, *, direct: bool, accept_webp: bool = False):
        async with self._connection(direct=direct) as client:
            request = client.build_request(
                "GET",
                url,
                headers={"Accept-Encoding": "identity", "User-Agent": "FGOStatDesktop/0.4"},
            )
            # 公共资源连接复用时仍不发送服务器设置的 Cookie 或认证头。
            for name in ("Cookie", "Authorization"):
                request.headers.pop(name, None)
            response = await client.send(request, stream=True, follow_redirects=False)
            try:
                if response.status_code != 200:
                    raise CaptureError("REPORT_IMAGE_DOWNLOAD_FAILED")
                length = response.headers.get("Content-Length")
                if length is not None and (not length.isdigit() or int(length) > self.limit):
                    raise CaptureError("REPORT_IMAGE_TOO_LARGE")
                chunks, count = [], 0
                async for chunk in response.aiter_bytes(64 * 1024):
                    count += len(chunk)
                    if count > self.limit:
                        raise CaptureError("REPORT_IMAGE_TOO_LARGE")
                    chunks.append(chunk)
                if length is not None and count != int(length):
                    raise CaptureError("REPORT_IMAGE_DOWNLOAD_FAILED")
                raw = b"".join(chunks)
                if raw.startswith(b"\x89PNG\r\n\x1a\n"):
                    return raw
                if accept_webp and len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
                    from PIL import Image

                    with Image.open(io.BytesIO(raw)) as img:
                        if img.width > 4096 or img.height > 4096 or img.width * img.height > 8_000_000:
                            raise CaptureError("REPORT_IMAGE_TOO_LARGE")
                        buf = io.BytesIO()
                        img.save(buf, format="PNG")
                        out = buf.getvalue()
                        if len(out) > self.limit:
                            raise CaptureError("REPORT_IMAGE_TOO_LARGE")
                        return out
                raise CaptureError("REPORT_IMAGE_DOWNLOAD_FAILED")
            finally:
                await response.aclose()


_SOURCES = ("https://static.atlas.chaldea.center", "https://static.atlasacademy.io")
