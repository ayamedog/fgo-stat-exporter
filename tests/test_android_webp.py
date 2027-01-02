"""安卓无 Pillow WebP 扩展时沿用既有下载校验和 PNG 输出。"""

import io
import sys
from types import SimpleNamespace

import pytest
from PIL import Image, WebPImagePlugin

from fgo_local_exporter.mobile import _open_android_webp, _register_android_webp
from fgo_stat_core.contracts.models import CaptureError


@pytest.fixture
def android(monkeypatch):
    state = SimpleNamespace(width=2, height=1, mime="image/webp", decoded=0, released=0)
    config = SimpleNamespace(ARGB_8888=object())
    data = bytes((255, 0, 1, 127, 0, 17, 255, 255, 1, 2, 3, 4))

    class Bitmap:
        def getConfig(self):
            return config.ARGB_8888

        def getRowBytes(self):
            return len(data)

        def copyPixelsToBuffer(self, buf):
            buf.array()[:] = data

        def recycle(self):
            state.released += 1

    def decode(raw, offset, count, options):
        assert offset == 0 and count == len(raw)
        if options.inJustDecodeBounds:
            options.outMimeType = state.mime
            options.outWidth, options.outHeight = state.width, state.height
            return None
        assert options.inPreferredConfig == config.ARGB_8888
        assert options.inPremultiplied is False
        state.decoded += 1
        return Bitmap()

    def allocate(size):
        pixels = bytearray(size)
        return SimpleNamespace(array=lambda: pixels)

    graphics = SimpleNamespace(
        Bitmap=SimpleNamespace(Config=config),
        BitmapFactory=SimpleNamespace(Options=SimpleNamespace, decodeByteArray=decode),
    )
    monkeypatch.setitem(sys.modules, "android.graphics", graphics)
    nio = SimpleNamespace(ByteBuffer=SimpleNamespace(allocate=allocate))
    monkeypatch.setitem(sys.modules, "java.nio", nio)
    Image.init()
    monkeypatch.setattr(Image, "OPEN", dict(Image.OPEN))
    monkeypatch.setattr(Image, "ID", list(Image.ID))
    return state


def test_android_webp_registers_only_when_needed(android, monkeypatch):
    original = Image.OPEN.get("WEBP")
    monkeypatch.setattr(WebPImagePlugin, "SUPPORTED", True)
    _register_android_webp()
    assert Image.OPEN.get("WEBP") is original
    monkeypatch.setattr(WebPImagePlugin, "SUPPORTED", False)
    _register_android_webp()
    assert Image.OPEN["WEBP"][0] is _open_android_webp
    assert not Image.OPEN["WEBP"][1](b"RIFFxxxxWAVE")
    with Image.open(io.BytesIO(b"RIFFxxxxWEBPVP8L")) as image:
        png = io.BytesIO()
        image.save(png, "PNG")
    with Image.open(png) as decoded:
        assert decoded.size == (2, 1)
        assert decoded.getpixel((0, 0)) == (255, 0, 1, 127)
        assert decoded.getpixel((1, 0)) == (0, 17, 255, 255)
    assert android.decoded == android.released == 1


@pytest.mark.parametrize("width,height", [(4097, 1), (1, 4097), (4000, 2001)])
def test_android_webp_rejects_oversize_before_decode(android, width, height):
    android.width, android.height = width, height
    with pytest.raises(CaptureError, match="REPORT_IMAGE_TOO_LARGE"):
        _open_android_webp(io.BytesIO(b"RIFFxxxxWEBP"), "")
    assert android.decoded == 0


def test_android_webp_rejects_invalid_content_and_large_input(android):
    android.mime = "image/png"
    with pytest.raises(OSError, match="WEBP_DECODE_FAILED"):
        _open_android_webp(io.BytesIO(b"RIFFxxxxWEBP"), "")
    with pytest.raises(CaptureError, match="REPORT_IMAGE_TOO_LARGE"):
        _open_android_webp(io.BytesIO(bytes(4 * 1024 * 1024 + 1)), "")
    assert android.decoded == 0
