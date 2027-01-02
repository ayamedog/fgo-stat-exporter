"""只用生成的池号模拟独立索引发布，验证本地缓存、回退、取消和双区完整性。"""

import asyncio
import hashlib
import json
import threading
from pathlib import Path

import httpx
import pytest

from fgo_local_exporter import pickup_updates as pickup
from fgo_local_exporter.errors import ExportError
from fgo_local_exporter.resource_catalog import (
    PublicResourceClient,
    _redirect_allowed,
    validate_url,
)
from fgo_stat_core.infrastructure import public_download as images

pytestmark = pytest.mark.usefixtures("mirror_services")
PICKUP_BASE = "https://cdn.example.invalid/addons/"
NEW = "88003641"


def packed(value):
    return (json.dumps(value, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


class Source:
    def __init__(self):
        self.tables = {
            r: json.loads((pickup._BUNDLE / f"gacha-pickups-{r.lower()}.json").read_bytes())
            for r in ("CN", "JP")
        }
        self.calls = []
        self.publish(1)

    def add(self, region, gid=NEW, ids=None):
        index = self.tables[region]
        index["pools"][gid] = ids or [1, 203200]
        index["meta"][gid] = [1800000000, 1801000000, "人工验收"]

    def publish(self, revision):
        self.calls.clear()
        self.files = {}
        self.manifest = {"schema": "fgo_pickups.v2", "revision": revision, "files": {}}
        for r, table in self.tables.items():
            raw = packed(table)
            digest = hashlib.sha256(raw).hexdigest()
            self.files[f"{digest[:20]}/gacha-pickups-{r.lower()}.json"] = raw
            self.manifest["files"][r] = {
                "sha256": digest,
                "bytes": len(raw),
                "count": len(table["pools"]),
            }
        self.files["master-v2.json"] = packed(self.manifest)

    def fetch(self, name, limit, *, stop):
        self.calls.append(name)
        assert not stop.is_set()
        return self.files[name]


def check(store, source):
    store.check(source.fetch, threading.Event())


def test_first_install_delta_check_restart_and_no_network_when_viewing(tmp_path):
    source, store = Source(), pickup.PickupStore(tmp_path)
    assert store.state()["pickup_status"] == "bundled"
    check(store, source)
    assert source.calls == ["master-v2.json"]
    assert store.state()["pickup_counts"] == {"CN": 4130, "JP": 4426}
    assert not list(store.root.glob("*-*.json"))
    source.add("CN")
    source.publish(2)
    check(store, source)
    assert len(source.calls) == 2 and source.calls[-1].endswith("-cn.json")
    assert store.state()["pickup_status"] == "updated"
    assert store.snapshot()[1]["CN"]["pools"] == {NEW: [1, 203200]}
    assert not store.snapshot()[1].get("JP")
    source.calls.clear()
    restored = pickup.PickupStore(tmp_path)
    assert restored.snapshot() == store.snapshot()
    assert source.calls == []
    check(restored, source)
    assert source.calls == ["master-v2.json"]
    source.add("JP", ids=[2, 100100, 203200])
    source.publish(3)
    check(restored, source)
    assert len(source.calls) == 2 and source.calls[-1].endswith("-jp.json")
    assert restored.snapshot()[1]["JP"]["pools"][NEW] == [2, 100100, 203200]
    assert restored.snapshot()[1]["CN"]["pools"][NEW] == [1, 203200]
    (next(store.root.glob("JP-*.json"))).write_bytes(b"broken")
    old = pickup.PickupStore(tmp_path)
    assert old.snapshot()[0] == 2
    assert old.state()["pickup_status"] == "retained"
    check(old, source)
    assert pickup.PickupStore(tmp_path).snapshot() == restored.snapshot()


@pytest.mark.parametrize(
    "failure",
    [
        "hash",
        "revision",
        "same_revision_change",
        "missing",
        "different_up",
        "wrong_role",
        "period",
        "invalid_multiple",
        "duplicate",
        "bool",
        "swapped",
        "bad_spec",
        "unknown_code",
        "cancel",
        "extra_path",
        "overwrite_delta",
        "drop_delta",
        "error",
    ],
)
def test_atomic_reject_without_reverting_old_history(tmp_path, failure):
    source, store = Source(), pickup.PickupStore(tmp_path)
    source.add("CN")
    source.publish(2)
    check(store, source)
    old = store.snapshot()
    prior = (store.root / "active.json").read_bytes()
    source.add("CN", "88558855")
    source.add("JP")
    table = source.tables["CN"]
    if failure == "missing":
        table["pools"].pop("5001138")
        table["meta"].pop("5001138")
    elif failure == "overwrite_delta":
        table["pools"][NEW] = [1, 100100]
    elif failure == "drop_delta":
        table["pools"].pop(NEW)
        table["meta"].pop(NEW)
    elif failure == "different_up":
        table["pools"]["5001138"] = [1, 100100]
    elif failure == "wrong_role":
        table["svts"]["203200"][0] = 98888
    elif failure == "period":
        table["meta"]["5001138"][0] += 1
    elif failure == "invalid_multiple":
        table["pools"][NEW] = [2, 203200]
    elif failure == "unknown_code":
        table["pools"][NEW] = [12]
    elif failure == "bool":
        table["pools"][NEW] = [True, 203200]
    source.publish({"revision": 1, "same_revision_change": 2}.get(failure, 3))
    if failure == "swapped":
        files = source.manifest["files"]
        files["CN"], files["JP"] = files["JP"], files["CN"]
    elif failure == "bad_spec":
        source.manifest["files"]["JP"]["count"] += 1
    elif failure == "extra_path":
        source.manifest["files"]["CN"]["url"] = "https://bad.invalid/a"
    source.files["master-v2.json"] = packed(source.manifest)
    if failure == "duplicate":
        source.files["master-v2.json"] = (
            b'{"revision":3,' + source.files["master-v2.json"][1:]
        )
    if failure == "hash":
        key = next(k for k in source.files if k.endswith("-jp.json"))
        source.files[key] = b"x" + source.files[key][1:]

    def fail(name, limit, *, stop):
        if failure == "error":
            raise ExportError("RESOURCE_DOWNLOAD_FAILED")
        body = source.fetch(name, limit, stop=stop)
        if failure == "cancel" and name.endswith("-jp.json"):
            stop.set()
        return body

    if failure == "cancel":
        with pytest.raises(ExportError, match="CANCELLED"):
            store.check(fail, threading.Event())
    else:
        store.check(fail, threading.Event())
        assert store.state()["pickup_status"] == "retained"
    assert store.snapshot() == old == pickup.PickupStore(tmp_path).snapshot()
    assert prior == (store.root / "active.json").read_bytes()


def test_own_index_has_no_redirect_or_upstream_even_in_manual_mode(monkeypatch):
    for mode in ("cdn", "default"):
        client = PublicResourceClient(source_mode=mode)
        calls = []

        def deny(url, *args, calls=calls, **kwargs):
            calls.append(url)
            raise ExportError("RESOURCE_DOWNLOAD_FAILED")

        monkeypatch.setattr(client, "_try_candidate", deny)
        monkeypatch.setattr(client, "_build_openers", lambda: [])
        for name in (
            "master-latest.json", "master-v2.json", "master-tw.json", "master-counters.json",
            "a" * 20 + "/gacha-pickups-cn.json", "b" * 20 + "/gacha-counters.json",
        ):
            with pytest.raises(ExportError):
                client.get_pickup(name, 512, stop=threading.Event())
            assert calls.pop() == PICKUP_BASE + name and not calls
            assert not _redirect_allowed(PICKUP_BASE + name, PICKUP_BASE + "other.json")
        for path in ("../main", "1" * 20 + "/a.js", "master-latest.json?user=1"):
            with pytest.raises(ExportError):
                validate_url(PICKUP_BASE + path)


def test_default_dictionary_does_not_start_upstream_until_mirror_failure(monkeypatch):
    client = PublicResourceClient()
    url = "https://api.atlasacademy.io/repo/JP/master/mstGacha.json"
    blob = "https://cdn.example.invalid/assets/master/blobs/jp.0123456789abcdef.json"
    client._cdn_blob_map["atlas/repo/JP/master/mstGacha.json"] = blob
    calls = []
    error = None

    def attempt(link, *args, **kwargs):
        calls.append(link)
        if error and link == blob:
            raise ExportError(error)
        return b"ok"

    monkeypatch.setattr(client, "_try_candidate", attempt)
    monkeypatch.setattr(client, "_build_openers", lambda: [])
    assert client.get(url, 1024) == b"ok"
    assert calls == [blob]
    for error in ("CANCELLED", "RESOURCE_SIZE_LIMIT", "RESOURCE_REDIRECT_REJECTED"):
        calls.clear()
        with pytest.raises(ExportError, match=error):
            client.get(url, 1024)
        assert calls == [blob]
    calls.clear()
    error = "RESOURCE_DOWNLOAD_FAILED"
    assert client.get(url, 1024) == b"ok"
    assert calls == [blob, url.replace("api.atlasacademy.io", "api.atlas.chaldea.center")]


@pytest.mark.parametrize("failure", ["timeout", "404", "invalid", "unavailable", "banner"])
def test_image_mirror_failure_only_retries_original_region_and_path(monkeypatch, failure):
    monkeypatch.setattr(images, "_IMAGE_SOURCE_MODE", "cdn")
    calls = []
    path = "/JP/Items/a.png" if failure != "banner" else "/CN/SummonBanners/img_summon_80650.png"
    original = "https://static.atlasacademy.io" + path

    async def read(source, url, *, accept_webp=False):
        calls.append(url)
        if accept_webp:
            if failure == "timeout":
                await asyncio.sleep(10)
            if failure == "invalid":
                raise ValueError
            if failure == "unavailable":
                raise httpx.ConnectError("synthetic")
            raise images.CaptureError("REPORT_IMAGE_DOWNLOAD_FAILED")
        return b"original"

    monkeypatch.setattr(images.PublicImageDownloader, "_read", read)
    assert asyncio.run(images.PublicImageDownloader(timeout=0.8).fetch(original)) == b"original"
    prefix = (
        PICKUP_BASE + "banners/" if failure == "banner" else "https://cdn.example.invalid/assets/atlas/"
    )
    assert calls[0].startswith(prefix)
    if failure == "banner":
        assert len(calls) == 2
    else:
        assert len(calls) == 3
        assert calls[1] == "https://cdn.example.invalid/addons/atlas" + path[:-4] + ".webp"
    assert calls[-1] == "https://static.atlas.chaldea.center" + path
    assert images.get_image_source_mode() == "cdn"


def test_desktop_and_mobile_allowlist_only_new_runtime(tmp_path):
    tools = Path(__file__).parents[1] / "tools"
    for rel in ("release_parts/runtime.py", "prepare_android.py"):
        text = (tools / rel).read_text("utf8")
        assert text.count('"pickup_updates",') == 1
        for r in ("cn", "jp"):
            assert text.count(f'"ui/career/gacha-pickups-{r}.json"') == 1
    text = (tools / "inject_android_pyc.py").read_text("utf8")
    assert text.count('"fgo_local_exporter/pickup_updates.pyc"') == 1


def test_broken_blob_retries_public_url_but_unchanged_valid_blob_does_not(monkeypatch):
    client = PublicResourceClient()
    calls = []
    path = "repo/CN/master/mstGacha.json"
    mirror = "https://cdn.example.invalid/assets/master/blobs/"
    url = "https://api.atlasacademy.io/" + path
    original = b'[{"id":123,"type":1}]'
    digest = hashlib.sha256(original).hexdigest()
    blob = "test." + digest[:16] + ".json"
    desc = {"bytes": len(original), "sha256": digest, "blob": blob}
    index = {"schema": "fgo_master_latest.v1", "cdn_base": mirror, "files": {"atlas/" + path: desc}}
    broken = True

    def attempt(candidate, *args, **kwargs):
        calls.append(candidate)
        if candidate.endswith("/master-latest.json"):
            return packed(index)
        if candidate == mirror + blob and broken:
            return b"?" * len(original)
        return original

    monkeypatch.setattr(client, "_try_candidate", attempt)
    monkeypatch.setattr(client, "_build_openers", lambda: [])
    assert client.get(url, 1024) == original
    assert calls == [
        "https://updates.example.invalid/master-latest.json",
        mirror + blob,
        "https://api.atlas.chaldea.center/" + path,
    ]
    broken = False
    calls.clear()
    assert client.get(url, 1024) == original
    assert calls == [mirror + blob]
    index["files"].clear()
    assert not client.refresh_cdn_index(force=True)
    assert not client._cdn_blob_map and not client._cdn_content


def _synthetic_live(revision=2):
    doc = {"schema": "fgo_live.v1", "revision": revision, "version": "a" * 64, "regions": {}}
    for reg in ("CN", "JP"):
        base = "https://static.atlasacademy.io/" + reg
        sid = 999001 if reg == "CN" else 999002
        doc["regions"][reg] = {
            "released": [sid] if reg == "CN" else [],
            "obtains": {str(sid): [800, 5, ["limited"], "人工新从者"]},
            "servants": [
                {
                    "id": sid,
                    "name": "人工新从者",
                    "classId": 5,
                    "rarity": 5,
                    "collectionNo": 800,
                    "extraAssets": {"faces": {"ascension": {"1": f"{base}/Faces/f_{sid}0.png"}}},
                }
            ],
            "items": [
                {
                    "id": 6577,
                    "name": "人工新素材",
                    "type": "skillLvUp",
                    "background": "silver",
                    "icon": base + "/Items/6577.png",
                }
            ],
        }
    return doc


def test_supplement_is_local_verified_and_region_isolated(tmp_path, monkeypatch):
    from fgo_local_exporter.resource_catalog import _check_live
    from fgo_stat_core.infrastructure.report_master import _live_extra, _live_obtains

    validate_url(PICKUP_BASE + "live-extra.json")
    assert not _redirect_allowed(
        PICKUP_BASE + "live-extra.json", "https://static.atlasacademy.io/JP/Items/1.png"
    )
    stop = threading.Event()
    client = PublicResourceClient()
    calls = []
    good = packed(_synthetic_live())

    def fetch(url, *a, **kw):
        calls.append(url)
        return good

    monkeypatch.setattr(client, "get", fetch)
    raw = client.get_live_extra("a" * 64, stop)
    assert calls == [PICKUP_BASE + "live-extra.json"] and raw == good
    (tmp_path / "live-extra.json").write_bytes(raw)
    manifest = {
        "files": [
            {"filename": "version.json", "sha256": "a" * 64},
            {
                "filename": "live-extra.json",
                "bytes": len(raw),
                "sha256": hashlib.sha256(raw).hexdigest(),
            },
        ]
    }
    for reg, sid in [("CN", 999001), ("JP", 999002)]:
        part = _live_extra(tmp_path, manifest, reg)
        assert part["servants"][0]["id"] == sid
        assert _live_obtains(part["servants"][0], {}, part) == {"limited"}
        assert f"/{reg}/Items/" in part["items"][0]["icon"]
        assert _live_extra(tmp_path, {}, reg)["servants"] == []
    for issue in ("url", "same", "region", "field", "digest", "empty"):
        invalid = _synthetic_live()
        obj = invalid["regions"]["CN"]
        if issue == "url":
            obj["items"][0]["icon"] = "https://example.invalid/CN/Items/6577.png"
        elif issue == "same":
            obj["servants"].append(obj["servants"][0])
        elif issue == "region":
            obj["items"][0]["icon"] = "https://static.atlasacademy.io/JP/Items/6577.png"
        elif issue == "field":
            obj["items"][0]["title"] = "unsupported"
        elif issue == "digest":
            invalid["version"] = "b" * 64
        else:
            del invalid["regions"]["JP"]
        with pytest.raises(ExportError):
            _check_live(packed(invalid), "a" * 64)
    client._saved_live = good
    monkeypatch.setattr(client, "get", lambda *a, **kw: packed(_synthetic_live(1)))
    assert client.get_live_extra("a" * 64, stop) == good
    monkeypatch.setattr(client, "get", lambda *a, **kw: b"{")
    assert client.get_live_extra("a" * 64, stop) == good

    def cancel(*a, **kw):
        raise ExportError("CANCELLED")

    monkeypatch.setattr(client, "get", cancel)
    with pytest.raises(ExportError, match="CANCELLED"):
        client.get_live_extra("a" * 64, stop)


def test_missing_own_supplement_cold_start_uses_four_public_region_tables(monkeypatch):
    client = PublicResourceClient()
    calls = []

    def get(url, *args, **kwargs):
        calls.append(url)
        if url.startswith(PICKUP_BASE):
            raise ExportError("RESOURCE_DOWNLOAD_FAILED")
        reg = "CN" if "/CN/" in url else "JP"
        block = _synthetic_live()["regions"][reg]
        if url.endswith("/nice_item.json"):
            return json.dumps(block["items"]).encode()
        return json.dumps(
            [
                {**s, "type": "normal", "face": s["extraAssets"]["faces"]["ascension"]["1"]}
                for s in block["servants"]
            ]
        ).encode()

    monkeypatch.setattr(client, "get", get)
    data = json.loads(client.get_live_extra("a" * 64, threading.Event()))
    assert calls[0] == PICKUP_BASE + "live-extra.json"
    assert set(calls[1:]) == {
        f"https://api.atlasacademy.io/export/{r}/{name}.json"
        for r in ("CN", "JP")
        for name in ("basic_servant", "nice_item")
    }
    assert data["regions"]["CN"]["released"] == [999001]
    assert data["regions"]["JP"]["released"] == []


@pytest.mark.parametrize("region", ["CN", "JP"])
def test_same_region_second_image_mirror_stops_before_upstream(monkeypatch, region):
    monkeypatch.setattr(images, "_IMAGE_SOURCE_MODE", "cdn")
    calls = []

    async def read(self, url, *, accept_webp=False):
        calls.append(url)
        assert accept_webp
        if "/addons/atlas/" in url:
            return b"ok"
        raise images.CaptureError("REPORT_IMAGE_DOWNLOAD_FAILED")

    monkeypatch.setattr(images.PublicImageDownloader, "_read", read)
    for folder in (
        "Items/6500",
        "Faces/f_9990",
        "CharaGraph/999/999a@1",
        "SummonBanners/img_summon_9999999",
    ):
        calls.clear()
        assert (
            asyncio.run(
                images.PublicImageDownloader().fetch(
                    f"https://static.atlasacademy.io/{region}/{folder}.png"
                )
            )
            == b"ok"
        )
        assert calls == [
            f"https://cdn.example.invalid/{p}atlas/{region}/{folder}.webp"
            for p in ("assets/", "addons/")
        ]


def test_every_image_route_can_recover_on_next_attempt_without_changing_region(monkeypatch):
    monkeypatch.setattr(images, "_IMAGE_SOURCE_MODE", "cdn")
    calls = []

    async def read(self, url, *, accept_webp=False):
        calls.append(url)
        if len(calls) == 5:
            return b"recovered"
        raise images.CaptureError("REPORT_IMAGE_DOWNLOAD_FAILED")

    monkeypatch.setattr(images.PublicImageDownloader, "_read", read)
    task = images.PublicImageDownloader(timeout=4).fetch(
        "https://static.atlasacademy.io/CN/Items/6501.png"
    )
    assert asyncio.run(task) == b"recovered"
    assert calls[0] == calls[4]
    assert [url.split("/")[2] for url in calls] == [
        "cdn.example.invalid",
        "cdn.example.invalid",
        "static.atlas.chaldea.center",
        "static.atlasacademy.io",
        "cdn.example.invalid",
    ]
    assert all("/CN/Items/6501." in url for url in calls)


def test_lucky_bag_partial_then_published_for_each_region_without_program_update(tmp_path):
    source, store = Source(), pickup.PickupStore(tmp_path)
    for region in ("CN", "JP"):
        source.add(region, ids=[9])
        source.tables[region]["bags"][NEW] = []
    source.publish(2)
    check(store, source)
    version, changes = store.snapshot()
    assert version == 2
    for region in ("CN", "JP"):
        assert pickup.pickup_index(region, changes)["bags"][NEW] == []
    source.tables["CN"]["bags"][NEW] = [203200]
    source.publish(3)
    check(store, source)
    assert len(source.calls) == 2 and source.calls[-1].endswith("-cn.json")
    version, changes = store.snapshot()
    assert version == 3
    assert pickup.pickup_index("CN", changes)["bags"][NEW] == [203200]
    assert pickup.pickup_index("JP", changes)["bags"][NEW] == []
    source.tables["JP"]["bags"][NEW] = [100100, 203200]
    source.publish(4)
    check(store, source)
    assert len(source.calls) == 2 and source.calls[-1].endswith("-jp.json")
    assert pickup.PickupStore(tmp_path).snapshot() == store.snapshot()
    for v, bad in enumerate(([], [203200], [100100, 100100], [999991], [True]), 5):
        source.tables["JP"]["bags"][NEW] = bad
        source.publish(v)
        check(store, source)
        assert store.state()["pickup_status"] == "retained"
        assert store.snapshot()[0] == 4
    stored = pickup.PickupStore(tmp_path)
    assert pickup.pickup_index("JP", stored.snapshot()[1])["bags"][NEW] == [100100, 203200]


@pytest.mark.parametrize("error", ["omitted", "solo", "missing", "wrong_type", "invalid_order"])
def test_invalid_bag_delta_keeps_last_good_generation(tmp_path, error):
    source, store = Source(), pickup.PickupStore(tmp_path)
    check(store, source)
    source.add("CN", ids=[9])
    idx = source.tables["CN"]
    if error == "omitted":
        idx.pop("bags")
    if error == "solo":
        idx["bags"]["5001138"] = [203200]
        idx["bags"][NEW] = []
    if error == "wrong_type":
        idx["bags"][NEW] = "203200"
    if error == "invalid_order":
        idx["bags"][NEW] = [203200, 100100]
    source.publish(2)
    check(store, source)
    assert store.state()["pickup_status"] == "retained" and store.snapshot()[0] == 1


def test_cached_v1_is_readable_but_network_cannot_downgrade_v2(tmp_path):
    source = Source()
    old = pickup.PickupStore(tmp_path)
    old.root.mkdir(parents=True, exist_ok=True)
    source.add("CN")
    for table in source.tables.values():
        del table["bags"]
    source.publish(2)
    source.manifest["schema"] = "fgo_pickups.v1"
    for region, spec in source.manifest["files"].items():
        (old.root / f"{region}-{spec['sha256']}.json").write_bytes(packed(source.tables[region]))
    (old.root / "active.json").write_bytes(packed(source.manifest))
    store = pickup.PickupStore(tmp_path)
    version, changes = store.snapshot()
    assert version == 2 and changes["CN"]["pools"][NEW] == [1, 203200]
    assert 302000 in pickup.pickup_index("CN", changes)["bags"]["5000552"]
    replacement = Source()
    replacement.add("CN")
    replacement.publish(3)
    check(store, replacement)
    assert store.snapshot()[0] == 3
    source.manifest["revision"] = 4
    source.files["master-v2.json"] = packed(source.manifest)
    check(store, source)
    assert store.state()["pickup_status"] == "retained"
    assert pickup.PickupStore(tmp_path).snapshot()[0] == 3


def counter_source(groups, revision=1):
    raw = packed(groups)
    sha = hashlib.sha256(raw).hexdigest()
    manifest = packed({
        "schema": "fgo_pickups.counters.v1", "revision": revision,
        "files": {"groups": {"bytes": len(raw), "sha256": sha,
                            "count": sum(map(len, groups.values()))}},
    })
    return {"master-counters.json": manifest, f"{sha[:20]}/gacha-counters.json": raw}


def test_counter_updates_cold_start_late_pool_and_offline(tmp_path):
    from fgo_stat_core.features.report.gacha_pickups import _PICKUP_GROUPS

    source = Source()
    store = pickup.PickupStore(tmp_path)
    groups = json.loads(packed(_PICKUP_GROUPS))
    source.files = counter_source(groups)
    check(store.counters, source)
    assert source.calls == ["master-counters.json"]
    assert store.counters.snapshot() == (1, {})
    groups["JP"]["800003410"] = [203200, int(NEW)]
    source.files = counter_source(groups, 2)
    check(store.counters, source)
    assert store.state()["counter_status"] == "retained"
    assert store.counters.snapshot() == (1, {})
    # 另一服同编号已有映射也不能启用，直到本服池号与目标都匹配。
    source.add("CN")
    source.publish(2)
    check(store, source)
    source.files = counter_source(groups, 2)
    check(store.counters, source)
    assert store.counters.snapshot() == (1, {})
    source.add("JP")
    source.publish(3)
    check(store, source)
    source.files = counter_source(groups, 2)
    check(store.counters, source)
    assert store.state()["counter_status"] == "updated"
    revision, verified = store.counters.snapshot()
    assert revision == 2 and verified["JP"][800003410] == (203200, int(NEW))
    source.calls.clear()
    check(store.counters, source)
    assert source.calls == ["master-counters.json"]
    assert store.state()["counter_status"] == "current"
    assert pickup.PickupStore(tmp_path).counters.snapshot() == (revision, verified)

    # 禁止同版本换内容、删历史、串服、截断和错误摘要。取消不应变成检查失败。
    for rev in (1, 2, 3):
        source.files = counter_source(_PICKUP_GROUPS, rev)
        check(store.counters, source)
        assert store.state()["counter_status"] == "retained"
        assert store.counters.snapshot() == (revision, verified)
    groups["CN"]["800003410"] = [203200, int(NEW)]
    source.files = counter_source(groups, 4)
    key = next(k for k in source.files if "/" in k)
    source.files[key] += b"x"
    check(store.counters, source)
    assert store.counters.snapshot() == (revision, verified)
    stop = threading.Event()
    stop.set()
    with pytest.raises(ExportError, match="CANCELLED"):
        store.counters.check(source.fetch, stop)
    source.files = counter_source(groups, 4)
    check(store.counters, source)
    assert store.counters.snapshot()[0] == 4
    (store.counters.root / "active.json").write_bytes(b"{}")
    restored = pickup.PickupStore(tmp_path)
    assert restored.state()["counter_status"] == "retained"
    assert restored.counters.snapshot() == (revision, verified)


@pytest.mark.parametrize("region", ["CN", "JP", "TW"])
def test_new_group_reaches_android_and_windows_import(tmp_path, region):
    import os
    import subprocess
    import sys

    from fgo_local_exporter.mobile import bounded_import
    from fgo_stat_core.features.report.gacha_pickups import _PICKUP_GROUPS

    groups = json.loads(packed(_PICKUP_GROUPS))
    occupied = {g for _, *ids in groups[region].values() for g in ids}
    pools = json.loads(
        (pickup._BUNDLE / f"gacha-pickups-{region.lower()}.json").read_bytes()
    )["pools"]
    group = 800003410
    gid, sid = next((int(k), row[1]) for k, row in pools.items()
                    if row[0] == 1 and int(k) not in occupied)
    groups[region][str(group)] = [sid, gid]
    source = Source()
    source.files = counter_source(groups, 7)
    store = pickup.PickupStore(tmp_path)
    check(store.counters, source)
    revision, verified = store.counters.snapshot()
    assert revision == 7 and verified[region][group] == (sid, gid)
    game = {"userId": 1, "name": "人工账户", "lv": 100, "createdAt": 1578000000,
            "friendCode": "0" * (12 if region == "CN" else 9)}
    if region == "TW":
        game["rkchannel"] = 1000
    body = packed({
        "response": [{"nid": "login", "resCode": "00", "success": {}}],
        "cache": {"serverTime": 1798732800, "replaced": {
            "userGame": [game], "userSvt": [],
            "userSvtCollection": [{"svtId": sid, "getNum": 2, "totalGetNum": 2, "status": 2}],
            "userGacha": [{"gachaId": gid, "num": 11}],
            "userGachaPickupCollateral": [{"userId": 1, "gachaPickupCollateralGroupId": group,
                                           "type": 1, "rarity": 5, "getNum": 1, "stackLoseNum": 4}],
        }},
    })
    old = bounded_import(body)[0]
    safe, preview, original = bounded_import(body, pickup_groups=verified)
    assert preview["region"] == region and b"pickupCopies" not in old
    row = json.loads(safe)["cache"]["replaced"]["userSvtCollection"][0]
    assert row["pickupCopies"] == 1 and row["pickupPoolIds"] == [gid]
    assert b"Collateral" not in safe and b"stackLoseNum" not in safe
    raw = subprocess.run(
        [sys.executable, "-B", "-m", "fgo_local_exporter.import_worker"], input=body,
        capture_output=True, check=True, timeout=20,
        env={**os.environ, "FGO_PICKUP_ROOT": str(tmp_path), "FGO_IMPORT_REGION": ""},
    ).stdout
    assert raw[:1] == b"J"
    start = 9 + int.from_bytes(raw[1:5], "big")
    end = start + int.from_bytes(raw[5:9], "big")
    assert json.loads(raw[start:end]) == json.loads(safe)
    assert raw[end:] == original == body
