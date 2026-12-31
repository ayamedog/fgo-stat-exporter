"""开发和发行共用的可选镜像地址。未配置时直接使用公开源。"""

import json
import re
from pathlib import Path
from typing import NamedTuple


class Mirrors(NamedTuple):
    manifest_url: str
    cdn_base: str
    pickup_base: str

    @property
    def blobs(self):
        return self.cdn_base + "master/blobs/"

    @property
    def banners(self):
        return self.pickup_base + "banners/"


def load(path):
    if not path.is_file():
        return None
    routes = Mirrors(**json.loads(path.read_bytes()))
    if not all(re.fullmatch(r"https://[a-z0-9.-]+/[A-Za-z0-9_./-]*", url) for url in routes):
        raise ValueError("镜像只填写 HTTPS 地址，不要带账号或参数")
    return routes


CURRENT = load(Path(__file__).with_name("mirrors.local.json"))


def mode(requested="cdn"):
    return "cdn" if CURRENT and requested == "cdn" else "default"
