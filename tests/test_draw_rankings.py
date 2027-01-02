"""Windows 与安卓共用的抽卡榜单边界。"""

import shutil
import subprocess
from pathlib import Path

import pytest


def test_draw_ranking_thresholds():
    node = shutil.which("node")
    if node is None:
        pytest.skip("前端榜单回归需要 Node.js")
    root = Path(__file__).resolve().parents[1]
    subprocess.run(
        [
            node,
            root / "tests/draw_rankings.cjs",
            root / "src/fgo_local_exporter/ui/career/draws-stats.js",
        ],
        check=True,
        timeout=15,
    )
