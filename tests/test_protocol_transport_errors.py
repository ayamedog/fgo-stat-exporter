import ssl
import urllib.error

import pytest

from fgo_local_exporter.errors import ExportError
from fgo_local_exporter.game_profile import GameProfile
from fgo_local_exporter.protocol import GameClient


@pytest.mark.parametrize(
    "exception,code",
    [
        (
            urllib.error.URLError(ssl.SSLCertVerificationError(1, "synthetic-private-detail")),
            "REMOTE_TLS_VERIFY_FAILED",
        ),
        (urllib.error.URLError(TimeoutError("synthetic-private-detail")), "REMOTE_TIMEOUT"),
        (TimeoutError("synthetic-private-detail"), "REMOTE_TIMEOUT"),
        (
            urllib.error.HTTPError(
                "https://example.invalid/?token=synthetic-private-detail",
                403,
                "synthetic-private-detail",
                {},
                None,
            ),
            "REMOTE_HTTP_403",
        ),
    ],
)
def test_transport_errors_expose_only_safe_category(exception, code):
    class Opener:
        def open(self, *args, **kwargs):
            raise exception

    client = GameClient(GameProfile("2.129.0", {}, "x" * 32, "y" * 50, "z" * 32), "ios")
    client._opener = Opener()
    with pytest.raises(ExportError) as result:
        client._request(
            "https://line3-sdk-center-login-sh.biligame.net/test",
            {"token": "synthetic-private-detail"},
        )
    assert result.value.code == code
    assert "synthetic-private-detail" not in str(result.value)


def test_fallback_uses_fresh_request_and_remembers_working_proxy(monkeypatch):
    seen_requests = []

    class DirectOpener:
        def open(self, req, timeout=20):
            seen_requests.append(("direct", req))
            raise ConnectionResetError("synthetic-reset")

    class FakeResponse:
        def __init__(self, chunks):
            self._chunks = list(chunks)

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self, _size=-1):
            return self._chunks.pop(0) if self._chunks else b""

    class ProxyOpener:
        def open(self, req, timeout=20):
            seen_requests.append(("proxy", req))
            return FakeResponse([b'{"ok":', b"true}"])

    client = GameClient(GameProfile("2.129.0", {}, "x" * 32, "y" * 50, "z" * 32), "ios")
    client._opener = DirectOpener()
    monkeypatch.setattr(GameClient, "_system_proxy_opener", staticmethod(lambda: ProxyOpener()))

    url = "https://line3-sdk-center-login-sh.biligame.net/test"
    assert client._request(url, {"a": "1"}) == b'{"ok":true}'
    assert len(seen_requests) == 2
    assert seen_requests[0][0] == "direct"
    assert seen_requests[1][0] == "proxy"
    assert seen_requests[0][1] is not seen_requests[1][1]
    assert seen_requests[1][1].get_header("Connection") == "close"
    assert client._prefer_proxy is True

    # 后续请求直接走已验证可用的代理通道，避免再次等待直连超时。
    assert client._request(url, {"a": "2"}) == b'{"ok":true}'
    assert len(seen_requests) == 3
    assert seen_requests[2][0] == "proxy"


def test_chunked_read_enforces_deadline_and_cancellation():
    class SlowResponse:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self, _size=-1):
            return b"x" * 1024

    class Opener:
        def open(self, req, timeout=20):
            return SlowResponse()

    client = GameClient(GameProfile("2.129.0", {}, "x" * 32, "y" * 50, "z" * 32), "ios")
    client._opener = Opener()
    url = "https://line3-sdk-center-login-sh.biligame.net/test"

    with pytest.raises(ExportError, match="^CANCELLED$"):
        client._request(url, {}, cancelled=lambda: True)

    with pytest.raises(ExportError, match="^REMOTE_TIMEOUT$"):
        client._request(url, {}, deadline_seconds=-1)
