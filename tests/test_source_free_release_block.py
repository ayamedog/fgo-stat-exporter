"""验证本地客户端打包入口已按用户授权解除阻断。"""

import importlib
from pathlib import Path


def test_local_release_guard_allows_local_packaging(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).parents[1] / "tools"))
    guard = importlib.import_module("release_parts.release_guard")
    assert guard.require_source_free_release() is None
