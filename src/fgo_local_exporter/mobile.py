"""安卓本机接口；复用统计引擎，文件选择与保存交给系统界面。"""

import base64
import io
import json
import logging
import os
import re
import secrets
import socket
import threading
from dataclasses import replace
from pathlib import Path

from flask import Response
from PIL import Image
from werkzeug.serving import WSGIRequestHandler, make_server

from fgo_local_exporter.desktop_reports import DesktopReportBuilder
from fgo_local_exporter.desktop_resources import ResourceManager
from fgo_local_exporter.errors import ExportError
from fgo_local_exporter.local_api import create_app
from fgo_local_exporter.settings import LocalConfig
from fgo_local_exporter.statistics import decode_document, prepare_capture

__all__ = ["MobileRuntime", "bounded_import", "sync_system_proxy"]
_STATIC = Path(__file__).with_name("mobile_static")


def _open_android_webp(stream, _filename):
    """安卓的 Pillow 未带 libwebp。系统只解码像素，下载器仍负责校验和输出 PNG。"""
    from android.graphics import Bitmap, BitmapFactory
    from java.nio import ByteBuffer

    from fgo_stat_core.contracts.models import CaptureError

    raw = stream.read(4 * 1024 * 1024 + 1)
    if len(raw) > 4 * 1024 * 1024:
        raise CaptureError("REPORT_IMAGE_TOO_LARGE")
    options = BitmapFactory.Options()
    options.inJustDecodeBounds = True
    BitmapFactory.decodeByteArray(raw, 0, len(raw), options)
    width, height = options.outWidth, options.outHeight
    if options.outMimeType != "image/webp" or min(width, height) <= 0:
        raise OSError("WEBP_DECODE_FAILED")
    if width > 4096 or height > 4096 or width * height > 8_000_000:
        raise CaptureError("REPORT_IMAGE_TOO_LARGE")

    options.inJustDecodeBounds = False
    options.inPreferredConfig = Bitmap.Config.ARGB_8888
    options.inPremultiplied = False
    bitmap = BitmapFactory.decodeByteArray(raw, 0, len(raw), options)
    if bitmap is None:
        raise OSError("WEBP_DECODE_FAILED")
    try:
        if bitmap.getConfig() != Bitmap.Config.ARGB_8888:
            raise OSError("WEBP_DECODE_FAILED")
        stride = bitmap.getRowBytes()
        buffer = ByteBuffer.allocate(stride * height)
        bitmap.copyPixelsToBuffer(buffer)
        # 两个目标 ABI 的 ARGB_8888 在内存中均按 RGBA 排列，行尾可能有对齐字节。
        return Image.frombytes(
            "RGBA", (width, height), bytes(buffer.array()), "raw", "RGBA", stride, 1
        )
    finally:
        bitmap.recycle()


def _register_android_webp():
    from PIL import WebPImagePlugin

    if not WebPImagePlugin.SUPPORTED:
        Image.register_open(
            "WEBP", _open_android_webp,
            lambda prefix: prefix[:4] == b"RIFF" and prefix[8:12] == b"WEBP",
        )


def sync_system_proxy(proxy_url=None):
    """将安卓系统 HTTP 代理同步到环境变量，供公开资源和图片下载使用。"""
    os.environ["NO_PROXY"] = "127.0.0.1,localhost"
    os.environ["no_proxy"] = "127.0.0.1,localhost"
    if isinstance(proxy_url, str) and proxy_url.startswith(("http://", "https://")):
        os.environ["HTTP_PROXY"] = proxy_url
        os.environ["HTTPS_PROXY"] = proxy_url
        os.environ["http_proxy"] = proxy_url
        os.environ["https_proxy"] = proxy_url
    else:
        for key in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy"):
            os.environ.pop(key, None)


def _packaged_engine_revision(raw):
    """APK 只保存构建期源码指纹，不附带统计模块源码。"""
    if raw is None:
        return None  # 本地源码开发模式保留实时指纹检查。
    if not isinstance(raw, str) or len(raw) > 1024:
        raise ExportError("REPORT_NOT_CONFIGURED")

    def unique_pairs(pairs):
        value = {}
        for key, item in pairs:
            if key in value:
                raise ValueError
            value[key] = item
        return value

    try:
        value = json.loads(raw, object_pairs_hook=unique_pairs)
        if (not isinstance(value, dict) or set(value) != {"version", "revision"}
                or type(value["version"]) is not int or value["version"] != 1
                or not isinstance(value["revision"], str)
                or not re.fullmatch(r"[a-f0-9]{16}", value["revision"])):
            raise ValueError
        return value["revision"]
    except (ValueError, TypeError, RecursionError):
        raise ExportError("REPORT_NOT_CONFIGURED") from None


def bounded_import(raw, *, import_region="", pickup_groups=None):
    """安卓不启动解释器子进程，沿用解码器的体积、深度和条目上限。"""
    if not raw or len(raw) > 16 * 1024 * 1024:
        raise ExportError("INPUT_TOO_LARGE")
    return prepare_capture(
        *decode_document(raw), allow_jp=True, allow_tw=True, import_region=import_region,
        pickup_groups=pickup_groups,
    )


class _SilentHandler(WSGIRequestHandler):
    def log(self, *_args, **_kwargs):
        pass


class MobileRuntime:
    def __init__(self, directory, bundle, profile=None, engine_manifest=None):
        logging.disable(logging.CRITICAL)
        _register_android_webp()
        self._packaged_revision = _packaged_engine_revision(engine_manifest)
        self._root = Path(directory)
        self._bundle = Path(bundle)
        self._resources = ResourceManager(self._root / "resources")
        self._session = None
        self._server = None
        self._resources.use_existing(self._bundle)
        self._config = LocalConfig(engine_source=Path(__file__).parents[1], max_sessions=1)
        for _ in range(5):
            with socket.socket() as probe:
                probe.bind(("127.0.0.1", 0))
                port = probe.getsockname()[1]
            self._config = replace(self._config, origin=f"http://127.0.0.1:{port}")
            app = create_app(self._config, importer=bounded_import, mobile=True)
            app.extensions["resource_manager_getter"] = lambda: self._resources
            app.extensions["resource_retry"] = lambda: self._resources.restart_prepare(
                self._attach_resources
            )
            self._store = app.extensions["local_store"]
            try:
                self._server = make_server(
                    "127.0.0.1", port, app, threaded=True, request_handler=_SilentHandler
                )
                break
            except OSError:
                self._store.close()
        if self._server is None:
            raise ExportError("LOCAL_PORT_UNAVAILABLE")
        if profile:
            from fgo_local_exporter.game_profile import checked_profile

            self._store.profile = checked_profile(json.loads(profile))
        self._attach_resources(
            self._resources.restore_for_startup(self._bundle, cache_bundle=False)
        )

        @app.get("/desktop.js")
        def javascript():
            return Response((_STATIC / "mobile.js").read_bytes(), content_type="text/javascript")

        @app.get("/desktop.css")
        def stylesheet():
            shared = Path(__file__).with_name("desktop_static") / "desktop.css"
            return Response(
                shared.read_bytes() + (_STATIC / "mobile.css").read_bytes(), content_type="text/css"
            )

        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()
        self._resources.prepare(self._attach_resources)

    def origin(self):
        return self._config.origin

    def connect(self, csrf):
        if not isinstance(csrf, str) or len(csrf) > 100:
            raise ExportError("REQUEST_REJECTED")
        with self._store.lock:
            found = [
                s for s in self._store.sessions.values() if secrets.compare_digest(s.csrf, csrf)
            ]
        if len(found) != 1:
            raise ExportError("REQUEST_REJECTED")
        self._session = found[0]

    def status(self):
        return json.dumps(
            {
                "ok": True,
                "resources": self._resources.state(),
                "dictionary_directory": str(self._resources.current / "data"),
            },
            ensure_ascii=False,
        )

    def prepare_resources(self):
        self._resources.prepare(self._attach_resources)

    def _attach_resources(self, root):
        cache = self._resources.image_cache(self._bundle, root)
        native = self._bundle / "native-ui"
        if not (native / "font/FGO-Main-Font.otf").is_file():
            native = None
        self._config = replace(
            self._config,
            data_dir=root / "data",
            atlas_dir=root / "atlas-cn",
            atlas_jp_dir=root / "atlas-jp" if (root / "atlas-jp").is_dir() else None,
            asset_dir=cache,
            native_ui_dir=native,
            header_font=self._bundle / "fonts/NotoSansCJK-Regular.ttc",
            regular_font=self._bundle / "fonts/DejaVuSans.ttf",
        )
        with self._store.lock:
            self._store.builder = DesktopReportBuilder(
                self._config, packaged_revision=self._packaged_revision
            )
            self._store.builder.pickup_store = getattr(self._resources, "pickups", None)
        self._resources.describe_images(cache, native)

    def _ready(self):
        if self._session is None:
            raise ExportError("VISITOR_EXPIRED")
        self._session.state()
        return self._session

    def export_json(self):
        session = self._ready()
        with session.lock:
            if not session.original:
                raise ExportError("STATISTICS_NOT_READY")
            return session.original

    def remaining_seconds(self):
        session = self._ready()
        with session.lock:
            return session.state()["remaining_seconds"]

    def image_bytes(self, value, version):
        session = self._ready()
        with session.lock:
            if not session.document or session.report_version != version:
                raise ExportError("REPORT_EXPIRED")
        if (
            not isinstance(value, str)
            or len(value) > 28 * 1024 * 1024
            or not value.startswith("data:image/jpeg;base64,")
            or not re.fullmatch(r"[A-Za-z0-9+/=]+", value.split(",", 1)[1])
        ):
            raise ExportError("IMAGE_DATA_INVALID")
        raw = base64.b64decode(value.split(",", 1)[1], validate=True)
        with Image.open(io.BytesIO(raw)) as image:
            if (
                image.format != "JPEG"
                or not 600 <= image.width <= 1800
                or not 1 <= image.height <= 28000
                or image.width * image.height > 50_000_000
            ):
                raise ExportError("IMAGE_DATA_INVALID")
            image.verify()
        return raw

    def poster_bytes(self, value):
        self._ready()
        if (
            not isinstance(value, str)
            or len(value) > 28 * 1024 * 1024
            or not value.startswith(("data:image/png;base64,", "data:image/jpeg;base64,"))
            or not re.fullmatch(r"[A-Za-z0-9+/=]+", value.split(",", 1)[1])
        ):
            raise ExportError("IMAGE_DATA_INVALID")
        raw = base64.b64decode(value.split(",", 1)[1], validate=True)
        with Image.open(io.BytesIO(raw)) as image:
            if (
                image.format not in {"PNG", "JPEG"}
                or not 300 <= image.width <= 3200
                or not 100 <= image.height <= 28000
                or image.width * image.height > 50_000_000
            ):
                raise ExportError("IMAGE_DATA_INVALID")
            image.verify()
        return raw

    def clear(self):
        if self._session is not None:
            self._session.clear()

    def close(self):
        self._resources.stop.set()
        self._store.close()
        self._server.shutdown()
        self._server.server_close()
