"""只使用人工载荷，校验生成的码面。真实登录不写进测试。"""

from xml.etree import ElementTree

import pytest
import qrcode

from fgo_local_exporter.login_session import _qr_svg


@pytest.mark.parametrize("size", [32, 64, 96, 128, 192, 256, 512, 1024])
def test_login_qr_svg_quiet_zone_and_exact_data(size):
    value = "https://example.invalid/qr?demo=" + "b" * size
    raw = _qr_svg(value)
    svg = ElementTree.fromstring(raw)
    namespace = "{http://www.w3.org/2000/svg}"
    expected = qrcode.QRCode(border=4)
    expected.add_data(value)
    expected.make()
    modules = len(expected.get_matrix())
    assert svg.attrib["viewBox"] == f"0 0 {modules} {modules}"
    side = int(svg.attrib["width"])
    assert svg.attrib["width"] == svg.attrib["height"]
    assert side <= 315 and side % modules == 0 and side >= 2 * modules
    assert svg.attrib["shape-rendering"] == "crispEdges"
    assert [node.tag for node in svg] == [namespace + "rect", namespace + "path"]
    assert svg[0].attrib["fill"] == "white"
    assert svg[0].attrib["width"] == svg[0].attrib["height"] == "100%"
    assert svg[1].attrib["d"]
    assert value.encode() not in raw


def test_desktop_and_mobile_use_same_qr_view():
    from pathlib import Path

    ui = Path(__file__).resolve().parents[1] / "src/fgo_local_exporter/ui"
    html = (ui / "index.html").read_text("utf8")
    for name in ("qr-image", "qr-badge", "qr-reload", "qr-empty"):
        assert html.count(f'id="{name}"') == 1
    assert 'id="qr-image" referrerpolicy="no-referrer"' in html
    assert "value.has_qr && value.remaining_seconds !== 0" in (ui / "app.js").read_text("utf8")
    css = (ui / "style.css").read_text("utf8").replace(" ", "")
    assert "flex-direction:column" in css.split("#qr-shell{", 1)[1].split("}")[0]
    assert "position:static" in css.split(".qr-badge{", 1)[1].split("}")[0]
    assert "max-width:100%" in css.split("#qr-image{", 1)[1].split("}")[0]
    mobile = (ui.parent / "mobile_static/mobile.css").read_text("utf8")
    assert "#qr-image" not in mobile
