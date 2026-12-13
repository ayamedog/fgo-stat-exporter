"""公开资源下载的中断重试与续传；完全使用人工响应。"""
import io
import threading
import urllib.error

import pytest

from fgo_local_exporter.errors import ExportError
from fgo_local_exporter.resource_catalog import PublicResourceClient

URL = "https://raw.githubusercontent.com/chaldea-center/chaldea-data/main/dist/items.json"


class Response(io.BytesIO):
    def __init__(self, data, *, status=200, headers=None, fail_after_first=False, stop=None):
        super().__init__(data)
        self.status = status
        self.headers = headers or {}
        self.fail_after_first = fail_after_first
        self.calls = 0
        self.stop = stop

    def read(self, size=-1):
        self.calls += 1
        if self.fail_after_first and self.calls == 1:
            return super().read(4)
        if self.fail_after_first and self.calls == 2:
            if self.stop:
                self.stop.set()
            raise TimeoutError()
        return super().read(size)


class Opener:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.requests = []

    def open(self, request, **_kwargs):
        self.requests.append(request)
        response = next(self.responses)
        if isinstance(response, Exception):
            raise response
        return response


def test_interrupted_download_resumes_with_strong_etag(monkeypatch):
    opener = Opener([
        Response(b"abcdefghij", headers={"ETag": '"version-a"', "Content-Length": "10"},
                 fail_after_first=True),
        Response(b"efghij", status=206,
                 headers={"ETag": '"version-a"', "Content-Range": "bytes 4-9/10"}),
    ])
    monkeypatch.setattr("urllib.request.build_opener", lambda *_a: opener)
    monkeypatch.setattr("fgo_local_exporter.resource_catalog.time.sleep", lambda *_a: None)
    progress = []
    assert PublicResourceClient().get(URL, 10, progress=progress.append) == b"abcdefghij"
    assert opener.requests[1].get_header("Range") == "bytes=4-"
    assert opener.requests[1].get_header("If-range") == '"version-a"'
    assert progress == [4, 10]


@pytest.mark.parametrize("etag", [None, 'W/"version-a"'])
def test_unsafe_to_resume_restarts_current_file(monkeypatch, etag):
    headers = {"Content-Length": "10"}
    if etag:
        headers["ETag"] = etag
    opener = Opener([Response(b"abcdefghij", headers=headers, fail_after_first=True),
                     Response(b"abcdefghij", headers={"Content-Length": "10"})])
    monkeypatch.setattr("urllib.request.build_opener", lambda *_a: opener)
    monkeypatch.setattr("fgo_local_exporter.resource_catalog.time.sleep", lambda *_a: None)
    progress = []
    assert PublicResourceClient().get(URL, 10, progress=progress.append) == b"abcdefghij"
    assert opener.requests[1].get_header("Range") is None
    assert progress == [4, 0, 10]


def test_server_ignores_range_and_sends_new_version(monkeypatch):
    opener = Opener([
        Response(b"abcdefghij", headers={"ETag": '"old"', "Content-Length": "10"},
                 fail_after_first=True),
        Response(b"1234567890", headers={"ETag": '"new"', "Content-Length": "10"}),
    ])
    monkeypatch.setattr("urllib.request.build_opener", lambda *_a: opener)
    monkeypatch.setattr("fgo_local_exporter.resource_catalog.time.sleep", lambda *_a: None)
    assert PublicResourceClient().get(URL, 10) == b"1234567890"
    assert opener.requests[1].get_header("If-range") == '"old"'


def test_bad_range_metadata_is_discarded_before_full_retry(monkeypatch):
    opener = Opener([
        Response(b"abcdefghij", headers={"ETag": '"old"', "Content-Length": "10"},
                 fail_after_first=True),
        Response(b"456789", status=206,
                 headers={"ETag": '"wrong"', "Content-Range": "bytes 4-9/10"}),
        Response(b"1234567890", headers={"Content-Length": "10"}),
    ])
    monkeypatch.setattr("urllib.request.build_opener", lambda *_a: opener)
    monkeypatch.setattr("fgo_local_exporter.resource_catalog.time.sleep", lambda *_a: None)
    assert PublicResourceClient().get(URL, 10) == b"1234567890"
    assert opener.requests[2].get_header("Range") is None


@pytest.mark.parametrize("status", [412, 416])
def test_unsatisfiable_range_retries_from_start(monkeypatch, status):
    opener = Opener([
        Response(b"abcdefghij", headers={"ETag": '"old"', "Content-Length": "10"},
                 fail_after_first=True),
        urllib.error.HTTPError(URL, status, "", {}, None),
        Response(b"1234567890", headers={"Content-Length": "10"}),
    ])
    monkeypatch.setattr("urllib.request.build_opener", lambda *_a: opener)
    monkeypatch.setattr("fgo_local_exporter.resource_catalog.time.sleep", lambda *_a: None)
    assert PublicResourceClient().get(URL, 10) == b"1234567890"
    assert opener.requests[2].get_header("Range") is None


def test_declared_length_detects_premature_eof(monkeypatch):
    opener = Opener([Response(b"abcd", headers={"Content-Length": "10"}),
                     Response(b"abcdefghij", headers={"Content-Length": "10"})])
    monkeypatch.setattr("urllib.request.build_opener", lambda *_a: opener)
    monkeypatch.setattr("fgo_local_exporter.resource_catalog.time.sleep", lambda *_a: None)
    assert PublicResourceClient().get(URL, 10) == b"abcdefghij"


def test_cancel_stops_retry_without_reopening(monkeypatch):
    stop = threading.Event()
    opener = Opener([Response(b"abcdefghij", headers={"Content-Length": "10"},
                              fail_after_first=True, stop=stop)])
    monkeypatch.setattr("urllib.request.build_opener", lambda *_a: opener)
    with pytest.raises(ExportError, match="CANCELLED"):
        PublicResourceClient().get(URL, 10, stop=stop)
    assert len(opener.requests) == 1


def test_non_retryable_http_error_falls_back_to_upstream_once(monkeypatch):
    opener = Opener(
        [
            urllib.error.HTTPError(URL, 404, "", {}, None),
            urllib.error.HTTPError(URL, 404, "", {}, None),
        ]
    )
    monkeypatch.setattr("urllib.request.getproxies", lambda: {})
    monkeypatch.setattr("urllib.request.build_opener", lambda *_a: opener)
    with pytest.raises(ExportError, match="RESOURCE_DOWNLOAD_FAILED"):
        PublicResourceClient().get(URL, 10)
    assert len(opener.requests) == 2
    assert opener.requests[0].full_url.startswith("https://data.chaldea.center/")
    assert opener.requests[1].full_url == URL


def test_retries_are_bounded(monkeypatch):
    opener = Opener([TimeoutError()] * 6)
    monkeypatch.setattr("urllib.request.getproxies", lambda: {})
    monkeypatch.setattr("urllib.request.build_opener", lambda *_a: opener)
    monkeypatch.setattr("fgo_local_exporter.resource_catalog.time.sleep", lambda *_a: None)
    with pytest.raises(ExportError, match="RESOURCE_DOWNLOAD_FAILED"):
        PublicResourceClient().get(URL, 10)
    assert len(opener.requests) == 6


def test_system_proxy_used_first_and_falls_back_to_direct(monkeypatch):
    seen_proxies = []
    proxy_opener = Opener([TimeoutError(), TimeoutError(), TimeoutError()])
    direct_opener = Opener([Response(b"ok", headers={"Content-Length": "2"})])
    openers = iter([proxy_opener, direct_opener])

    def fake_build_opener(*handlers):
        seen_proxies.append(handlers[0].proxies)
        return next(openers)

    monkeypatch.setattr(
        "urllib.request.getproxies",
        lambda: {"http": "http://127.0.0.1:7890", "https": "http://127.0.0.1:7890"},
    )
    monkeypatch.setattr("urllib.request.build_opener", fake_build_opener)
    monkeypatch.setattr("fgo_local_exporter.resource_catalog.time.sleep", lambda *_a: None)
    assert PublicResourceClient().get(URL, 10) == b"ok"
    assert seen_proxies == [
        {"http": "http://127.0.0.1:7890", "https": "http://127.0.0.1:7890"},
        {},
    ]


def test_mobile_sync_system_proxy_sets_and_clears_env(monkeypatch):
    import os

    from fgo_local_exporter.mobile import sync_system_proxy

    for key in ("HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "NO_PROXY", "no_proxy"):
        monkeypatch.delenv(key, raising=False)
    sync_system_proxy("http://127.0.0.1:7890")
    assert os.environ["HTTPS_PROXY"] == "http://127.0.0.1:7890"
    assert os.environ["NO_PROXY"] == "127.0.0.1,localhost"
    sync_system_proxy(None)
    assert "HTTPS_PROXY" not in os.environ
