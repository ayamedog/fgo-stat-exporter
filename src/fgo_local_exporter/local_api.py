"""只绑定本机回环地址的桌面接口；会话由 HttpOnly Cookie 隔离。"""

import atexit
import html
import json
import re
import secrets
from pathlib import Path

from flask import Flask, Response, g, request
from werkzeug.exceptions import HTTPException

from fgo_local_exporter.errors import ExportError
from fgo_local_exporter.sessions import LocalStore
from fgo_local_exporter.settings import LocalConfig
from fgo_stat_core.infrastructure import mirror_config

__all__ = ["create_app"]

_STATIC = Path(__file__).parent / "ui"
_FILES = {
    "app.js": "text/javascript",
    "style.css": "text/css",
    "html-to-image.js": "text/javascript",
    "resource-status.js": "text/javascript",
    "gacha-records.js": "text/javascript",
    "gacha-records.css": "text/css",
}
_CAREER_FILES = {
    "peers.js": "text/javascript; charset=utf-8",
    "poster.js": "text/javascript; charset=utf-8",
    "classic-canvas.js": "text/javascript; charset=utf-8",
    "treasure.js": "text/javascript; charset=utf-8",
    "inline-poster.js": "text/javascript; charset=utf-8",
    "draws-stats.js": "text/javascript; charset=utf-8",
    "inline-poster.css": "text/css; charset=utf-8",
    "draws-stats.css": "text/css; charset=utf-8",
    "gacha-pickups-cn.json": "application/json; charset=utf-8",
    "gacha-pickups-jp.json": "application/json; charset=utf-8",
    "gacha-pickups-tw.json": "application/json; charset=utf-8",
    "chaldea.webp": "image/webp",
    "sky.webp": "image/webp",
    "spark.webp": "image/webp",
    "star.webp": "image/webp",
    "stars.webp": "image/webp",
    "summon.webp": "image/webp",
    "gate.webp": "image/webp",
    "atelier.webp": "image/webp",
    "vault.webp": "image/webp",
    "grove.webp": "image/webp",
    "map.webp": "image/webp",
    "arena.webp": "image/webp",
    "shore.webp": "image/webp",
    "gallery-a-olga.webp": "image/webp",
    "gallery-a-saber.webp": "image/webp",
    "gallery-a-ruler.webp": "image/webp",
    "gallery-a-berserker.webp": "image/webp",
    "story-banner-cn.webp": "image/webp",
    "story-banner-jp.webp": "image/webp",
    "treasure-gold.webp": "image/webp",
    "treasure-silver.webp": "image/webp",
    "treasure-bronze.webp": "image/webp",
    "treasure-light.webp": "image/webp",
    "saint-quartz.webp": "image/webp",
    "grail.webp": "image/webp",
    "fortune-sea.webp": "image/webp",
}


def create_app(
    config=None, *, profile=None, builder=None, cleanup=True, importer=None, mobile=False
):
    config = config or LocalConfig()
    app = Flask(__name__, static_folder=None)
    app.config.update(MAX_CONTENT_LENGTH=16 * 1024 * 1024, DEBUG=False, TESTING=False)
    app.logger.disabled = True
    store = LocalStore(config, profile, builder, importer)
    app.extensions["local_store"] = store
    cookie = "fgo-visitor"

    if cleanup:
        store.start_cleanup()
        atexit.register(store.close)

    def reply(value, status=200):
        return Response(
            json.dumps(value, ensure_ascii=False),
            status=status,
            content_type="application/json; charset=utf-8",
        )

    @app.before_request
    def guard():
        if request.host != config.host:
            return reply({"error": "REQUEST_REJECTED"}, 403)
        if request.path in {"/captcha-frame.html", "/captcha-frame.js"}:
            if request.method != "GET":
                return reply({"error": "REQUEST_REJECTED"}, 405)
            if request.query_string or request.headers.get("Authorization"):
                return reply({"error": "REQUEST_REJECTED"}, 403)
            return None
        if request.headers.get("Sec-Fetch-Site") == "cross-site" and request.path != "/":
            return reply({"error": "REQUEST_REJECTED"}, 403)
        origin = request.headers.get("Origin")
        if origin and origin != config.origin:
            return reply({"error": "REQUEST_REJECTED"}, 403)
        if request.path == "/" or request.path.startswith("/api/"):
            g.visitor = store.get(request.cookies.get(cookie, ""))
        if request.path.startswith("/api/"):
            if g.visitor is None:
                return reply({"error": "VISITOR_EXPIRED"}, 401)
            if request.method != "GET" and (
                origin != config.origin
                or not secrets.compare_digest(request.headers.get("X-FGO-CSRF", ""), g.visitor.csrf)
            ):
                return reply({"error": "REQUEST_REJECTED"}, 403)

    @app.after_request
    def headers(response):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
        response.headers["Content-Security-Policy"] = (
            "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; "
            "frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        )
        if request.path == "/captcha-frame.html":
            response.headers["Content-Security-Policy"] = (
                "sandbox allow-scripts; default-src 'none'; "
                "script-src 'self' https://static.geetest.com https://api.geetest.com "
                "https://static.geevisit.com; "
                "connect-src https://api.geetest.com https://static.geetest.com "
                "https://static.geevisit.com https://monitor.geetest.com; "
                "img-src data: https://static.geetest.com https://static.geevisit.com; "
                "style-src 'unsafe-inline' https://static.geetest.com https://static.geevisit.com; "
                f"frame-ancestors {config.origin}; base-uri 'none'; form-action 'none'"
            )
        if request.path.endswith("/view"):
            response.headers["Content-Security-Policy"] = (
                "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; "
                "font-src 'self' data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'"
            )
        return response

    @app.errorhandler(ExportError)
    def export_error(error):
        return reply(
            {"error": error.code},
            429 if error.code in {"LOCAL_BUSY", "PASSWORD_RATE_LIMITED"} else 409,
        )

    @app.errorhandler(HTTPException)
    def http_error(error):
        return reply(
            {"error": "INPUT_TOO_LARGE" if error.code == 413 else "REQUEST_INVALID"},
            error.code or 400,
        )

    @app.errorhandler(Exception)
    def unexpected_error(_error):
        return reply({"error": "LOCAL_PROCESS_FAILED"}, 500)

    def visitor_page(filename):
        session = g.visitor or store.create()
        source = (_STATIC / filename).read_text(encoding="utf-8")
        if mobile:
            source = source.replace("Windows 桌面版", "安卓本机版")
        response = Response(
            source.replace("FGO_CSRF_VALUE", session.csrf).replace(
                "LOCAL_STATUS_PANEL",
                (Path(__file__).parent / "desktop_static/setup.html").read_text(encoding="utf-8"),
            ),
            content_type="text/html; charset=utf-8",
        )
        response.set_cookie(
            cookie,
            session.identifier,
            max_age=1800,
            secure=False,
            httponly=True,
            samesite="Strict",
            path="/",
        )
        return response

    @app.get("/")
    def index():
        return visitor_page("index.html")

    @app.get("/api/raid-icon/<int:class_id>.png")
    def raid_icon_image(class_id):
        from fgo_stat_core.infrastructure.native_support_render import raid_icon

        settings = getattr(store.builder, "config", config)
        data = raid_icon(settings.native_ui_dir, class_id)
        if not data:
            return reply({"error": "NOT_FOUND"}, 404)
        return Response(data, content_type="image/png")

    @app.get("/static/<name>")
    def static_file(name):
        if name not in _FILES:
            return reply({"error": "NOT_FOUND"}, 404)
        return Response(
            (_STATIC / name).read_bytes(), content_type=_FILES[name] + "; charset=utf-8"
        )

    @app.get("/career/fonts/<name>")
    def career_font(name):
        if name == "MaShanZheng-Regular.woff2":
            path = _STATIC / "career" / "fonts" / name
            if path.is_file():
                return Response(path.read_bytes(), content_type="font/woff2")
        elif name in {"FGO-Main-Font.woff2", "FGO-Main-Font.otf"}:
            settings = getattr(store.builder, "config", config)
            native = getattr(settings, "native_ui_dir", None)
            if native is not None:
                otf = Path(native) / "font" / "FGO-Main-Font.otf"
                if otf.is_file():
                    return Response(otf.read_bytes(), content_type="font/otf")
        return reply({"error": "NOT_FOUND"}, 404)

    @app.get("/career/<name>")
    def career_file(name):
        ctype = _CAREER_FILES.get(name)
        if not ctype:
            return reply({"error": "NOT_FOUND"}, 404)
        path = _STATIC / "career" / name
        if not path.is_file():
            return reply({"error": "NOT_FOUND"}, 404)
        return Response(path.read_bytes(), content_type=ctype)

    @app.get("/captcha-frame.html")
    def captcha_frame():
        source = (_STATIC / "captcha-frame.html").read_text(encoding="utf-8")
        source = source.replace("CAPTCHA_PARENT_ORIGIN", html.escape(config.origin, quote=True))
        return Response(source, content_type="text/html; charset=utf-8")

    @app.get("/captcha-frame.js")
    def captcha_script():
        return Response(
            (_STATIC / "captcha-frame.js").read_bytes(),
            content_type="text/javascript; charset=utf-8",
        )

    @app.get("/api/state")
    def state():
        return reply(g.visitor.state())

    def json_body(allowed):
        if (request.content_length or 0) > 2048:
            raise ExportError("REQUEST_INVALID")
        value = request.get_json(silent=True)
        if not isinstance(value, dict) or set(value) != set(allowed):
            raise ExportError("REQUEST_INVALID")
        return value

    def operation(callback):
        callback()
        return reply(g.visitor.state())

    @app.post("/api/start")
    def start():
        value = json_body({"server", "consent"})
        if value["consent"] is not True:
            raise ExportError("CONSENT_REQUIRED")
        return operation(lambda: g.visitor.start(value["server"]))

    def sensitive_json_body(limit):
        if not request.is_json or request.content_length is None or request.content_length > limit:
            raise ExportError("REQUEST_INVALID")
        raw = request.stream.read(limit + 1)
        try:
            if len(raw) > limit or len(raw) != request.content_length:
                raise ExportError("REQUEST_INVALID")

            def unique_pairs(pairs):
                value = {}
                for key, item in pairs:
                    if key in value:
                        raise ValueError
                    value[key] = item
                return value

            try:
                return json.loads(raw, object_pairs_hook=unique_pairs)
            except (ValueError, UnicodeError, RecursionError):
                raise ExportError("REQUEST_INVALID") from None
        finally:
            raw = None

    @app.post("/api/password")
    def password_login():
        value = sensitive_json_body(2048)
        if not isinstance(value, dict) or set(value) != {
            "server", "consent", "account", "password", "generation"
        }:
            raise ExportError("REQUEST_INVALID")
        if value["consent"] is not True:
            raise ExportError("CONSENT_REQUIRED")
        server, account, password = value.pop("server"), value.pop("account"), value.pop("password")
        generation = value.pop("generation")
        value.clear()
        try:
            g.visitor.start_password(server, account, password, generation)
            return reply(g.visitor.state())
        finally:
            account = password = None

    @app.post("/api/password/challenge")
    def password_challenge():
        value = sensitive_json_body(256)
        if not isinstance(value, dict) or set(value) != {"generation"}:
            raise ExportError("REQUEST_INVALID")
        return reply(g.visitor.password_verification_challenge(value["generation"]))

    @app.post("/api/password/cancel")
    def password_cancel():
        value = sensitive_json_body(256)
        if not isinstance(value, dict) or set(value) != {"generation"}:
            raise ExportError("REQUEST_INVALID")
        return reply(g.visitor.cancel_password(value["generation"]))

    @app.post("/api/password/verify")
    def password_verify():
        value = sensitive_json_body(4096)
        if not isinstance(value, dict) or set(value) != {"generation", "challenge_id", "result"}:
            raise ExportError("REQUEST_INVALID")
        try:
            g.visitor.password_verification_submit(
                value["generation"], value["challenge_id"], value["result"]
            )
            return reply(g.visitor.state())
        finally:
            value.clear()

    @app.post("/api/import")
    def import_file():
        if request.mimetype != "application/octet-stream":
            raise ExportError("REQUEST_INVALID")
        if request.headers.get("X-FGO-Consent") != "yes":
            raise ExportError("CONSENT_REQUIRED")
        raw = request.get_data(cache=False)
        hint = request.headers.get("X-FGO-Import-Region", "")
        return operation(
            lambda: g.visitor.import_file(raw, request.headers.get("X-FGO-Server"), hint)
        )

    @app.post("/api/server")
    def select_server():
        value = json_body({"server", "generation"})
        return operation(lambda: g.visitor.select_server(value["server"], value["generation"]))

    @app.post("/api/clear")
    def clear():
        json_body(set())
        g.visitor.clear()
        return reply(g.visitor.state())

    @app.post("/api/report")
    def report():
        value = json_body({"friend", "support"})
        if any(type(v) is not bool for v in value.values()):
            raise ExportError("REQUEST_INVALID")
        return operation(lambda: g.visitor.build_report(value))

    @app.get("/api/qr.svg")
    def qr():
        with g.visitor.lock:
            if (
                request.args.get("generation") != str(g.visitor.generation)
                or not g.visitor.svg
            ):
                return reply({"error": "QR_NOT_READY"}, 404)
            return Response(g.visitor.svg, content_type="image/svg+xml")

    def pickup_snapshot():
        getter = app.extensions.get("resource_manager_getter")
        manager = getter() if callable(getter) else None
        store = getattr(manager, "pickups", None)
        if store is not None and (getattr(g.visitor, "preview", None) or {}).get("region") == "TW":
            return store.taiwan.snapshot()
        return store.snapshot() if store is not None else (0, {})

    @app.get("/api/gachas")
    def gacha_history():
        from fgo_stat_core.contracts.models import CaptureError
        from fgo_stat_core.features.report.gacha_records import gacha_page
        from fgo_stat_core.infrastructure.public_download import banner_info

        if set(request.args) - {"q", "kind", "sort", "page"} or any(
            len(request.args.getlist(key)) != 1 for key in request.args
        ):
            raise ExportError("DETAILS_QUERY_INVALID")
        page = request.args.get("page", "1")
        if not re.fullmatch(r"[1-9][0-9]{0,5}", page):
            raise ExportError("DETAILS_QUERY_INVALID")
        details, generation = g.visitor.gacha_history(*pickup_snapshot())
        try:
            value = gacha_page(
                details,
                query=request.args.get("q", ""),
                kind=request.args.get("kind", "all"),
                sort=request.args.get("sort", "default"),
                page=int(page),
            )
        except CaptureError as error:
            raise ExportError(error.code) from None
        with g.visitor.lock:
            g.visitor.state()
            if generation != g.visitor.generation or not g.visitor.export:
                raise ExportError("STATISTICS_NOT_READY")
            for row in value["rows"]:
                kind, _ = banner_info(details.region, row["gacha_id"], row.get("image_id"))
                if kind:
                    row["banner_kind"] = kind
            return reply({**value, "generation": generation})

    @app.get("/api/gachas/<int:gacha_id>/image")
    def gacha_image(gacha_id):
        generation = request.args.get("generation", "")
        if set(request.args) != {"generation"} or not re.fullmatch(r"[0-9]{1,12}", generation):
            raise ExportError("DETAILS_QUERY_INVALID")
        return Response(
            g.visitor.detail_image(int(generation), gacha_id, *pickup_snapshot()),
            content_type="image/png",
        )

    @app.post("/api/career")
    @app.post("/api/career/status")
    def career():
        generation = json_body({"generation"})["generation"]
        if type(generation) is not int:
            raise ExportError("REQUEST_INVALID")
        data = g.visitor.career(generation)
        return reply({"career": data})

    @app.get("/api/career/asset/<name>")
    def career_asset(name):
        if not re.fullmatch(r"[a-z0-9-]+\.png", name):
            return reply({"error": "NOT_FOUND"}, 404)
        return Response(g.visitor.career_asset(name), content_type="image/png")

    @app.get("/api/career/grand-panel.png")
    def career_grand_panel():
        return Response(g.visitor.career_grand_panel(), content_type="image/png")

    @app.get("/api/career/classic-supports")
    def career_classic_supports():
        return reply({"panels": g.visitor.career_classic_support_list()})

    @app.get("/api/career/classic-support/<int:idx>.png")
    def career_classic_support_png(idx):
        return Response(g.visitor.career_classic_support_png(idx), content_type="image/png")

    @app.get("/api/gachas/draws")
    def gacha_draws():
        if request.args:
            raise ExportError("DETAILS_QUERY_INVALID")
        revision, additions = pickup_snapshot()
        data, generation = g.visitor.gacha_draws(revision, additions)
        delta = None if data.get("region") == "TW" else additions.get(data.get("region"))
        # 福袋名单只供本地匹配。浏览器只需要原有三项公开增量。
        extra = {"pickup_delta": {k: v for k, v in delta.items() if k != "bags"}} if delta else {}
        return reply({**data, **extra, "pickup_version": revision, "generation": generation})

    @app.get("/api/gachas/face/<int:svt_id>.png")
    def gacha_face(svt_id):
        generation = request.args.get("generation", "")
        if set(request.args) != {"generation"} or not re.fullmatch(r"[0-9]{1,12}", generation):
            raise ExportError("DETAILS_QUERY_INVALID")
        return Response(g.visitor.gacha_face(int(generation), svt_id), content_type="image/png")

    @app.get("/api/account/friend-code")
    def account_friend_code():
        if request.args:
            raise ExportError("REQUEST_INVALID")
        code, generation = g.visitor.friend_code()
        return reply({"friend_code": code, "generation": generation})

    @app.get("/api/export")
    def export():
        with g.visitor.lock:
            g.visitor.state()
            if not g.visitor.original:
                raise ExportError("STATISTICS_NOT_READY")
            response = Response(g.visitor.original, content_type="application/json")
            region = g.visitor.preview.get("region")
            filename = f"fgo-{region.lower()}-original.json" if region in ("JP", "TW") else (
                f"fgo-cn-{g.visitor.server}-original.json"
            )
            response.headers["Content-Disposition"] = f'attachment; filename="{filename}"'
            return response

    def document(version):
        with g.visitor.lock:
            g.visitor.state()
            if not g.visitor.document or version != g.visitor.report_version:
                raise ExportError("REPORT_EXPIRED")
            return g.visitor.document

    @app.get("/api/report/<version>/data")
    def report_data(version):
        return reply(document(version).data)

    @app.get("/api/report/<version>/view")
    def report_view(version):
        source = document(version).html.replace("ASSET_BASE/", f"/api/report/{version}/assets/")
        return Response(source, content_type="text/html; charset=utf-8")

    @app.get("/api/report/<version>/assets/<key>")
    def report_asset(version, key):
        if not re.fullmatch(r"[0-9a-f]{24}\.png", key):
            return reply({"error": "NOT_FOUND"}, 404)
        raw = document(version).assets.get(key)
        if raw is None:
            return reply({"error": "NOT_FOUND"}, 404)
        return Response(raw, content_type="image/png")

    @app.get("/api/resource-source")
    def get_resource_source():
        getter = app.extensions.get("resource_manager_getter")
        manager = getter() if callable(getter) else None
        mode = manager.source_mode if manager is not None else mirror_config.mode()
        return reply({"mode": mode})

    @app.post("/api/resource-source")
    def set_resource_source():
        data = request.get_json(silent=True)
        if not isinstance(data, dict) or data.get("mode") not in {"default", "cdn"}:
            return reply({"error": "REQUEST_INVALID"}, 400)
        mode = data["mode"]
        if mode == "cdn" and not mirror_config.CURRENT:
            return reply({"error": "RESOURCE_SOURCE_UNAVAILABLE"}, 400)
        retry = bool(data.get("retry"))
        getter = app.extensions.get("resource_manager_getter")
        manager = getter() if callable(getter) else None
        if manager is not None:
            manager.set_source_mode(mode)
            if retry:
                retrier = app.extensions.get("resource_retry")
                if callable(retrier):
                    retrier()
        return reply({"mode": mode, "retrying": retry})

    from fgo_local_exporter.client_update import ClientUpdateChecker

    update_checker = ClientUpdateChecker()
    app.extensions["client_update_checker"] = update_checker

    @app.get("/api/client-update")
    def get_client_update():
        getter = app.extensions.get("resource_manager_getter")
        manager = getter() if callable(getter) else None
        hint = getattr(getattr(manager, "client", None), "latest_client_release", None)
        return reply(update_checker.snapshot(hint_release=hint, trigger=True))

    return app
