"""有界的访客会话；原文件经匿名管道处理，统计与报告仅留在内存。"""

import hmac
import json
import os
import re
import secrets
import subprocess
import sys
import threading
import time
from collections import OrderedDict, deque
from pathlib import Path

from fgo_local_exporter import __version__
from fgo_local_exporter.errors import ExportError
from fgo_local_exporter.login_session import LoginSession
from fgo_local_exporter.protocol import SERVERS, GameClient

__all__ = ["LocalStore"]
_BUSY = {
    "generating",
    "password_authenticating",
    "password_verification",
    "waiting_scan",
    "waiting_confirm",
    "game_handoff",
    "game_initialization",
    "fetching_statistics",
    "filtering_statistics",
}
_DATA_TTL = 600
_PASSWORD_CHALLENGE_TTL = 90
_QR_SWITCHABLE = {"generating", "waiting_scan", "waiting_confirm"}


class _Budget:
    def __init__(self, limit):
        self.limit, self.sizes = (limit, {})
        self.lock = threading.Lock()

    def set(self, key, size):
        with self.lock:
            if sum(self.sizes.values()) - self.sizes.get(key, 0) + size > self.limit:
                raise ExportError("LOCAL_BUSY")
            if size:
                self.sizes[key] = size
            else:
                self.sizes.pop(key, None)


class _PasswordRateLimiter:
    """进程内滑动窗口，不保存账号明文。仅供单 worker 部署。"""

    def __init__(
        self, *, window=60, total_limit=60, account_limit=3, max_accounts=1024, clock=time.monotonic
    ):
        self.window, self.total_limit = window, total_limit
        self.account_limit, self.max_accounts = account_limit, max_accounts
        self.clock = clock
        self.key = secrets.token_bytes(32)
        self.lock = threading.Lock()
        self.attempts = deque()
        self.accounts = OrderedDict()

    def consume(self, account):
        digest = hmac.digest(self.key, account.encode("utf-8"), "sha256")
        with self.lock:
            now = self.clock()
            cutoff = now - self.window
            while self.attempts and self.attempts[0] <= cutoff:
                self.attempts.popleft()
            while self.accounts:
                first = next(iter(self.accounts))
                if self.accounts[first][-1] > cutoff:
                    break
                self.accounts.popitem(last=False)
            if len(self.attempts) >= self.total_limit:
                raise ExportError("PASSWORD_RATE_LIMITED")
            # 已拒绝的账号请求也计入总量，避免绕过全局速率。
            self.attempts.append(now)
            history = self.accounts.get(digest)
            if history is None:
                if len(self.accounts) >= self.max_accounts:
                    raise ExportError("PASSWORD_RATE_LIMITED")
                history = deque()
                self.accounts[digest] = history
            while history and history[0] <= cutoff:
                history.popleft()
            if len(history) >= self.account_limit:
                raise ExportError("PASSWORD_RATE_LIMITED")
            history.append(now)
            self.accounts.move_to_end(digest)


_PASSWORD_LIMITER = _PasswordRateLimiter()


def _verification_string(value):
    return (
        isinstance(value, str)
        and 1 <= len(value) <= 1024
        and all(33 <= ord(char) <= 126 for char in value)
    )


class LocalSession(LoginSession):
    def __init__(self, store, identifier):
        super().__init__(store.profile)
        self.store = store
        self.identifier = identifier
        self.deadline = time.monotonic() + 1800
        self.profile = store.profile
        self.phase = "ready"
        self.source = ""
        self.document = None
        self.details = None
        self.details_bytes = 0
        self.details_revision = ""
        self.details_pickup_revision = 0
        self.career_payload = None
        self.career_specs = {}
        self.career_grand_png = b""
        self.career_classic_supports = None
        self.career_revision = ""
        self.draws_payload = None
        self.draws_revision = ""
        self.report_version = ""
        self.report_phase, self.report_error = ("idle", "")
        self.report_progress = {}
        self.report_cancel = threading.Event()
        self.failure_phase = ""
        self.retired = False
        self.password_next_attempt = 0.0
        self.password_challenge = None

    def clear(self):
        with self.lock:
            if self.password_challenge is not None:
                self.password_challenge["event"].set()
                self.password_challenge = None
            super().clear()
            self.report_cancel.set()
            self.document = None
            self.details = None
            self.details_bytes = 0
            self.details_revision = ""
            self.details_pickup_revision = 0
            self.career_payload = None
            self.career_specs = {}
            self.career_grand_png = b""
            self.career_classic_supports = None
            self.career_revision = ""
            self.draws_payload = None
            self.draws_revision = ""
            self.report_version = ""
            self.report_phase, self.report_error = ("idle", "")
            self.report_progress = {}
            self.source = ""
            self.failure_phase = ""
            self.store.budget.set(self.identifier, 0)

    def _accept_data(self, body, preview, original):
        self.store.budget.set(self.identifier, len(body) + len(original))
        super()._accept_data(body, preview, original)

    def memory_size(self):
        return (
            len(self.export)
            + len(self.original)
            + self.details_bytes
            + (self.document.byte_size if self.document else 0)
        )

    def gacha_history(self, pickup_revision=0, additions=None):
        builder = self.store.builder
        if builder is None:
            raise ExportError("REPORT_NOT_CONFIGURED")
        revision = builder.revision()
        with self.lock:
            self.state()
            if not self.export or self.phase != "complete":
                raise ExportError("STATISTICS_NOT_READY")
            if (
                self.details is not None and self.details_revision == revision
                and self.details_pickup_revision == pickup_revision
            ):
                return self.details, self.generation
            raw, generation = self.export, self.generation
        if not self.store.details_slots.acquire(timeout=10):
            raise ExportError("LOCAL_BUSY")
        try:
            details = (
                builder.gacha_history(raw, additions=additions) if additions
                else builder.gacha_history(raw)
            )
            with self.lock:
                self.state()
                if generation != self.generation or not self.export:
                    raise ExportError("STATISTICS_NOT_READY")
                if builder is not self.store.builder or revision != builder.revision():
                    raise ExportError("REPORT_ENGINE_RESTART_REQUIRED")
                count = details.byte_size
                self.store.budget.set(
                    self.identifier, self.memory_size() - self.details_bytes + count
                )
                self.details, self.details_bytes = details, count
                self.details_revision = revision
                self.details_pickup_revision = pickup_revision
                return details, generation
        finally:
            self.store.details_slots.release()

    def detail_image(self, generation, gacha_id, pickup_revision=0, additions=None):
        details, current = self.gacha_history(pickup_revision, additions)
        if generation != current:
            raise ExportError("STATISTICS_NOT_READY")
        if not self.store.image_slots.acquire(timeout=10):
            raise ExportError("LOCAL_BUSY")
        try:
            builder = self.store.builder
            if builder is None or self.details_revision != builder.revision():
                raise ExportError("REPORT_ENGINE_RESTART_REQUIRED")
            image = builder.gacha_image(details, gacha_id)
            with self.lock:
                self.state()
                if (
                    generation != self.generation
                    or not self.export
                    or builder is not self.store.builder
                ):
                    raise ExportError("STATISTICS_NOT_READY")
            return image
        finally:
            self.store.image_slots.release()

    def career(self, generation):
        builder = self.store.builder
        if builder is None:
            raise ExportError("REPORT_NOT_CONFIGURED")
        revision = builder.revision()
        with self.lock:
            self.state()
            if not self.export or self.phase != "complete" or generation != self.generation:
                raise ExportError("STATISTICS_NOT_READY")
            if self.career_payload is not None and self.career_revision == revision:
                return self.career_payload
            raw = self.export
        data, specs, grand_png = builder.career_data(raw)
        with self.lock:
            self.state()
            if generation != self.generation or not self.export:
                raise ExportError("STATISTICS_NOT_READY")
            if builder is not self.store.builder or revision != builder.revision():
                raise ExportError("REPORT_ENGINE_RESTART_REQUIRED")
            self.career_payload = data
            self.career_specs = specs
            self.career_grand_png = grand_png
            self.career_revision = revision
            return data

    def career_asset(self, name):
        with self.lock:
            self.state()
            if not self.export or self.phase != "complete":
                raise ExportError("STATISTICS_NOT_READY")
            spec = self.career_specs.get(name)
            builder = self.store.builder
        if spec is None or builder is None:
            raise ExportError("REPORT_IMAGE_MISSING")
        return builder.career_asset(spec)

    def career_grand_panel(self):
        with self.lock:
            self.state()
            if not self.export or self.phase != "complete" or not self.career_grand_png:
                raise ExportError("REPORT_IMAGE_MISSING")
            return self.career_grand_png

    def career_classic_support_list(self):
        builder = self.store.builder
        if builder is None:
            raise ExportError("REPORT_NOT_CONFIGURED")
        revision = builder.revision()
        with self.lock:
            self.state()
            if not self.export or self.phase != "complete":
                raise ExportError("STATISTICS_NOT_READY")
            if self.career_classic_supports is not None and self.career_revision == revision:
                return [
                    {"title": title, "url": f"/api/career/classic-support/{i}.png"}
                    for i, (title, _raw) in enumerate(self.career_classic_supports)
                ]
            raw, gen = self.export, self.generation
        panels = builder.classic_support_panels(raw)
        with self.lock:
            self.state()
            if gen != self.generation or not self.export:
                raise ExportError("STATISTICS_NOT_READY")
            self.career_classic_supports = panels
            return [
                {"title": title, "url": f"/api/career/classic-support/{i}.png"}
                for i, (title, _raw) in enumerate(panels)
            ]

    def career_classic_support_png(self, index: int):
        with self.lock:
            self.state()
            if (
                not self.export
                or self.phase != "complete"
                or self.career_classic_supports is None
                or not 0 <= index < len(self.career_classic_supports)
            ):
                raise ExportError("REPORT_IMAGE_MISSING")
            return self.career_classic_supports[index][1]

    def gacha_draws(self, pickup_revision=0, additions=None):
        builder = self.store.builder
        if builder is None:
            raise ExportError("REPORT_NOT_CONFIGURED")
        revision = builder.revision()
        with self.lock:
            self.state()
            if not self.export or self.phase != "complete":
                raise ExportError("STATISTICS_NOT_READY")
            cache_revision = (revision, pickup_revision)
            if self.draws_payload is not None and self.draws_revision == cache_revision:
                return self.draws_payload, self.generation
            raw, generation = self.export, self.generation
        data = (
            builder.gacha_draws(raw, additions=additions) if additions else builder.gacha_draws(raw)
        )
        with self.lock:
            self.state()
            if generation != self.generation or not self.export:
                raise ExportError("STATISTICS_NOT_READY")
            if builder is not self.store.builder or revision != builder.revision():
                raise ExportError("REPORT_ENGINE_RESTART_REQUIRED")
            self.draws_payload = data
            self.draws_revision = cache_revision
            return data, generation

    def gacha_face(self, generation, svt_id):
        with self.lock:
            self.state()
            if not self.export or self.phase != "complete" or generation != self.generation:
                raise ExportError("STATISTICS_NOT_READY")
            builder = self.store.builder
        if builder is None:
            raise ExportError("REPORT_NOT_CONFIGURED")
        return builder.gacha_face_image(svt_id)

    def friend_code(self):
        with self.lock:
            self.state()
            if not self.export or self.phase != "complete":
                raise ExportError("STATISTICS_NOT_READY")
            try:
                games = (
                    (json.loads(self.export).get("cache") or {})
                    .get("replaced", {})
                    .get("userGame")
                    or []
                )
                code = str(games[0].get("friendCode") or "") if games else ""
            except Exception:
                code = ""
            return code, self.generation

    def state(self):
        with self.lock:
            value = super().state()
            value.pop("saved_export", None)
            value.pop("can_open_export_directory", None)
            value.pop("can_prepare", None)
            value.update(
                {
                    "app_version": __version__,
                    "source": self.source,
                    "can_import": self.phase not in _BUSY,
                    "can_switch_server": self.source == "qr" and self.phase in _QR_SWITCHABLE,
                    "password_available": self.profile is not None,
                    "captcha_frame_url": (
                        "/captcha-frame.html" if self.phase == "password_verification" else None
                    ),
                    "qr_available": self.profile is not None,
                    "qr_error": "" if self.profile is not None else self.store.profile_error,
                    "report_available": self.store.builder is not None,
                    "report_phase": self.report_phase,
                    "report_error": self.report_error,
                    "report_warning": self.document.image_warning if self.document else "",
                    "report_progress": dict(self.report_progress),
                    "report_version": self.report_version,
                    "report_revision": self.document.revision if self.document else "",
                    "engine_revision": self.store.builder.revision() if self.store.builder else "",
                }
            )
            if self.source == "file" and self.phase == "filtering_statistics":
                value["message"] = "正在校验文件，准备原始 JSON 和统计预览…"
            elif self.phase == "complete":
                value["message"] = "统计已就绪，请核对角色档案，再下载文件或查看统计报告。"
            return value

    def start(self, server):
        if server not in SERVERS:
            raise ExportError("SERVER_SELECTION_REQUIRED")
        if self.profile is None:
            raise ExportError(self.store.profile_error or "LOCAL_PROFILE_REQUIRED")
        if not self.store.qr_slots.acquire(blocking=False):
            raise ExportError("LOCAL_BUSY")
        try:
            with self.lock:
                super().start(server)
                self.source = "qr"
        except BaseException:
            self.store.qr_slots.release()
            raise

    def _run(self, generation, cancel, server):
        try:
            super()._run(generation, cancel, server)
            with self.lock:
                if self.generation == generation and self.phase == "complete":
                    try:
                        self.store.budget.set(self.identifier, self.memory_size())
                    except ExportError:
                        self.clear()
                        self.phase, self.error = ("error", "LOCAL_BUSY")
        finally:
            self.store.qr_slots.release()

    def cancel_password(self, generation):
        if type(generation) is not int or generation < 0:
            raise ExportError("REQUEST_INVALID")
        with self.lock:
            if self.retired:
                raise ExportError("VISITOR_EXPIRED")
            if generation != self.generation or self.source != "password":
                raise ExportError("OPERATION_NOT_READY")
            self.clear()
            return self.state()

    def start_password(self, server, account, password, expected_generation):
        if not isinstance(server, str) or server not in SERVERS:
            raise ExportError("SERVER_SELECTION_REQUIRED")
        if type(expected_generation) is not int or expected_generation < 0:
            raise ExportError("REQUEST_INVALID")
        if self.profile is None:
            raise ExportError(self.store.profile_error or "LOCAL_PROFILE_REQUIRED")

        def valid_input(value):
            return (
                isinstance(value, str)
                and 1 <= len(value) <= 256
                and not any(
                    ord(c) < 32 or ord(c) == 127 or 0xD800 <= ord(c) <= 0xDFFF for c in value
                )
                and len(value.encode("utf-8")) <= 256
            )

        if not all(valid_input(v) for v in (account, password)):
            raise ExportError("REQUEST_INVALID")
        with self.lock:
            if self.retired:
                raise ExportError("VISITOR_EXPIRED")
            if expected_generation != self.generation:
                raise ExportError("OPERATION_NOT_READY")
            if not self.state()["can_start"]:
                raise ExportError("OPERATION_NOT_READY")
            if time.monotonic() < self.password_next_attempt:
                raise ExportError("PASSWORD_RATE_LIMITED")
            if not self.store.qr_slots.acquire(blocking=False):
                raise ExportError("LOCAL_BUSY")
            try:
                self.store.password_limiter.consume(account)
            except BaseException:
                self.store.qr_slots.release()
                raise
            try:
                self.clear()
                self.cancel = threading.Event()
                self.source, self.server, self.phase = "password", server, "password_authenticating"
                self.password_next_attempt = time.monotonic() + 10
                thread = threading.Thread(
                    target=self._run_password,
                    args=(self.generation, self.cancel, server, account, password),
                    daemon=True,
                )
                thread.start()
            except BaseException:
                self.clear()
                self.store.qr_slots.release()
                raise

    def _run_password(self, generation, cancel, server, account, password):
        user = {}
        holding_slot = True

        def cancelled():
            return cancel.is_set() or generation != self.generation

        def progress(phase):
            with self.lock:
                if cancelled():
                    raise ExportError("CANCELLED")
                self.phase = phase

        def request_verification(parameters):
            nonlocal holding_slot
            if not isinstance(parameters, dict) or set(parameters) != {"gt", "challenge"}:
                raise ExportError("SDK_RESPONSE_INVALID")
            if not all(_verification_string(value) for value in parameters.values()):
                raise ExportError("SDK_RESPONSE_INVALID")
            if not self.store.password_verification_slots.acquire(blocking=False):
                raise ExportError("LOCAL_BUSY")
            entry = {
                "id": secrets.token_urlsafe(24),
                "parameters": dict(parameters),
                "event": threading.Event(),
                "result": None,
                "read": False,
                "expires": time.monotonic() + _PASSWORD_CHALLENGE_TTL,
            }
            try:
                with self.lock:
                    if cancelled() or self.password_challenge is not None:
                        raise ExportError("CANCELLED")
                    self.password_challenge = entry
                    self.phase = "password_verification"
                    self.store.qr_slots.release()
                    holding_slot = False
                entry["event"].wait(max(0, entry["expires"] - time.monotonic()))
                with self.lock:
                    if cancelled():
                        raise ExportError("CANCELLED")
                    if (
                        self.password_challenge is not entry
                        or time.monotonic() >= entry["expires"]
                        or entry["result"] is None
                    ):
                        raise ExportError("PASSWORD_VERIFICATION_REQUIRED")
                    result = entry.pop("result")
                    self.password_challenge = None
                    if not self.store.qr_slots.acquire(blocking=False):
                        raise ExportError("LOCAL_BUSY")
                    holding_slot = True
                    self.phase = "password_authenticating"
                    return result
            finally:
                with self.lock:
                    if self.password_challenge is entry:
                        self.password_challenge = None
                    entry.clear()
                self.store.password_verification_slots.release()

        try:
            if cancelled():
                return
            client = GameClient(self.profile, server)
            client.counter_store = self._counter_store()
            if cancelled():
                return
            user = client.authenticate_password(account, password, cancelled, request_verification)
            account = password = None
            if cancelled():
                return
            if not isinstance(user, dict):
                raise ExportError("SDK_RESPONSE_INVALID")
            body, preview, original = client.statistics(user, progress, cancelled)
            with self.lock:
                if cancelled():
                    return
                self._accept_data(body, preview, original)
                self.phase, self.expires = "complete", time.monotonic() + _DATA_TTL
        except Exception as error:
            safe = {
                "PASSWORD_LOGIN_UNAVAILABLE",
                "PASSWORD_VERIFICATION_REQUIRED",
                "PASSWORD_LOGIN_FAILED",
                "PASSWORD_CIPHER_FAILED",
                "PASSWORD_INPUT_INVALID",
                "SDK_RESPONSE_INVALID",
                "SDK_CREDENTIAL_FIELDS_MISSING",
                "REMOTE_REQUEST_FAILED",
                "REMOTE_TLS_VERIFY_FAILED",
                "REMOTE_TIMEOUT",
                "REMOTE_REDIRECT_REJECTED",
                "REMOTE_DESTINATION_REJECTED",
                "RESPONSE_LIMIT",
                "GAME_RESPONSE_INVALID",
                "LOCAL_BUSY",
            }
            with self.lock:
                if not cancelled():
                    code = error.code if isinstance(error, ExportError) else "LOCAL_PROCESS_FAILED"
                    game_code = (
                        isinstance(code, str)
                        and code.startswith("GAME_REJECTED_")
                        and code[14:].isdigit()
                        and len(code[14:]) <= 5
                    )
                    remote_http = isinstance(code, str) and bool(
                        re.fullmatch(r"REMOTE_HTTP_[1-5][0-9]{2}", code)
                    )
                    if code not in safe and not game_code and not remote_http:
                        code = "LOCAL_PROCESS_FAILED"
                    self.failure_phase, self.phase, self.error = self.phase, "error", code
                    self.export, self.preview, self.original = b"", None, b""
        finally:
            account = password = None
            if isinstance(user, dict):
                user.clear()
            if holding_slot:
                self.store.qr_slots.release()

    def password_verification_challenge(self, generation):
        with self.lock:
            entry = self.password_challenge
            if (
                type(generation) is not int
                or generation != self.generation
                or entry is None
                or self.phase != "password_verification"
                or entry["read"]
                or time.monotonic() >= entry["expires"]
            ):
                raise ExportError("OPERATION_NOT_READY")
            entry["read"] = True
            return {"challenge_id": entry["id"], **entry.pop("parameters")}

    def password_verification_submit(self, generation, challenge_id, result):
        if (
            not isinstance(challenge_id, str)
            or not 1 <= len(challenge_id) <= 64
            or not challenge_id.isascii()
            or not isinstance(result, dict)
            or set(result) != {"challenge", "validate", "seccode"}
            or not all(_verification_string(value) for value in result.values())
        ):
            raise ExportError("REQUEST_INVALID")
        with self.lock:
            entry = self.password_challenge
            if (
                type(generation) is not int
                or generation != self.generation
                or entry is None
                or self.phase != "password_verification"
                or not entry["read"]
                or entry["result"] is not None
                or time.monotonic() >= entry["expires"]
                or not secrets.compare_digest(entry["id"], challenge_id)
            ):
                raise ExportError("OPERATION_NOT_READY")
            entry["result"] = dict(result)
            self.phase = "password_authenticating"
            entry["event"].set()

    def select_server(self, server, generation):
        """切换区服只取消旧二维码，新二维码由用户手动申请。"""
        if server not in SERVERS:
            raise ExportError("SERVER_SELECTION_REQUIRED")
        if type(generation) is not int or generation < 0:
            raise ExportError("REQUEST_INVALID")
        with self.lock:
            if generation != self.generation or not self.state()["can_switch_server"]:
                raise ExportError("OPERATION_NOT_READY")
            if server != self.server:
                self.clear()
                self.server = server

    def import_file(self, raw, server, import_region=""):
        if import_region not in ("", "CN", "JP", "TW"):
            raise ExportError("STATISTICS_REGION_UNSUPPORTED")
        if server not in SERVERS:
            raise ExportError("SERVER_SELECTION_REQUIRED")
        if not raw or len(raw) > 16 * 1024 * 1024:
            raise ExportError("INPUT_TOO_LARGE")
        if not self.store.import_slots.acquire(blocking=False):
            raise ExportError("LOCAL_BUSY")
        try:
            with self.lock:
                if self.phase in _BUSY:
                    raise ExportError("OPERATION_NOT_READY")
                self.clear()
                self.cancel = threading.Event()
                self.source, self.server = ("file", server)
                self.phase = "filtering_statistics"
                generation, cancel = (self.generation, self.cancel)
            threading.Thread(
                target=self._import, args=(raw, generation, cancel, import_region), daemon=True
            ).start()
        except BaseException:
            self.store.import_slots.release()
            raise

    def _import(self, raw, generation, cancel, import_region=""):
        process = None
        try:
            counters = self._counter_store()
            groups = counters.snapshot()[1] if counters else None
            if self.store.importer is not None:
                options = {"import_region": import_region} if import_region else {}
                if groups:
                    options["pickup_groups"] = groups
                body, preview, original = self.store.importer(raw, **options)
                raw = None
                self._complete_import(body, preview, original, generation, cancel)
                return
            env = os.environ.copy()
            env["FGO_IMPORT_REGION"] = import_region
            # Windows 子进程自行验证磁盘清单，只传目录，不传账号或分组表。
            env["FGO_PICKUP_ROOT"] = str(counters.root.parent.resolve()) if groups else ""
            env["PYTHONPATH"] = str(Path(__file__).resolve().parents[1])
            process = subprocess.Popen(
                [sys.executable, "--import-worker"]
                if getattr(sys, "frozen", False)
                else [sys.executable, "-m", "fgo_local_exporter.import_worker"],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env=env,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            try:
                output, _ = process.communicate(raw, timeout=10)
            except subprocess.TimeoutExpired:
                process.kill()
                process.communicate()
                raise ExportError("IMPORT_TIMEOUT") from None
            finally:
                raw = None
            if process.returncode or len(output) > 64 * 1024 * 1024 + 32777:
                raise ExportError("IMPORT_INVALID")
            if output.startswith(b"E"):
                code = output[1:].decode("ascii")
                if not code.replace("_", "").isalnum() or len(code) > 80:
                    code = "IMPORT_INVALID"
                raise ExportError(code)
            if not output.startswith(b"J") or len(output) < 9:
                raise ExportError("IMPORT_INVALID")
            length = int.from_bytes(output[1:5], "big")
            size = int.from_bytes(output[5:9], "big")
            offset = 9 + length + size
            if (
                not 0 < length <= 32768
                or not 0 < size <= 32 * 1024 * 1024
                or not 0 < len(output) - offset <= 32 * 1024 * 1024
            ):
                raise ExportError("IMPORT_INVALID")
            preview = json.loads(output[9 : 9 + length])
            body, original = output[9 + length : offset], output[offset:]
            output = None
            self._complete_import(body, preview, original, generation, cancel)
        except Exception as error:
            with self.lock:
                if not cancel.is_set() and generation == self.generation:
                    self.phase = "error"
                    self.error = error.code if isinstance(error, ExportError) else "IMPORT_INVALID"
        finally:
            if process is not None and process.poll() is None:
                process.kill()
                process.wait()
            self.store.import_slots.release()

    def _complete_import(self, body, preview, original, generation, cancel):
        with self.lock:
            if cancel.is_set() or generation != self.generation:
                return
            self._accept_data(body, preview, original)
            self.phase, self.error = ("complete", "")
            self.expires = time.monotonic() + _DATA_TTL

    def build_report(self, options):
        if self.store.builder is None:
            raise ExportError("REPORT_NOT_CONFIGURED")
        if not self.store.report_queue.acquire(blocking=False):
            raise ExportError("LOCAL_BUSY")
        try:
            with self.lock:
                self.state()
                if not self.export or self.phase != "complete":
                    raise ExportError("STATISTICS_NOT_READY")
                if self.report_phase in {"queued", "building"}:
                    raise ExportError("OPERATION_NOT_READY")
                self.report_cancel.set()
                self.report_cancel = threading.Event()
                self.report_version = ""
                self.document = None
                self.store.budget.set(self.identifier, self.memory_size())
                self.report_phase, self.report_error = ("queued", "")
                self.report_progress = {}
                args = (self.export, options, self.generation, self.report_cancel)
            threading.Thread(target=self._report, args=args, daemon=True).start()
        except BaseException:
            self.store.report_queue.release()
            raise

    def _report(self, raw, options, generation, cancel):
        acquired = False
        try:
            acquired = self.store.report_slot.acquire(timeout=15)
            if not acquired:
                raise ExportError("REPORT_QUEUE_TIMEOUT")
            with self.lock:
                self.state()
                if cancel.is_set() or generation != self.generation:
                    return
                self.report_phase = "building"

            def progress(stage, completed, total):
                with self.lock:
                    if cancel.is_set() or generation != self.generation:
                        raise ExportError("CANCELLED")
                    self.report_progress = {"stage": stage, "completed": completed, "total": total}

            document = self.store.builder.render(raw, options, cancel, progress=progress)
            with self.lock:
                self.state()
                if cancel.is_set() or generation != self.generation:
                    return
                self.store.budget.set(
                    self.identifier,
                    len(self.export) + len(self.original) + self.details_bytes + document.byte_size,
                )
                self.document = document
                self.report_version = secrets.token_hex(12)
                self.report_phase = "ready"
        except Exception as error:
            with self.lock:
                if not cancel.is_set() and generation == self.generation:
                    self.report_phase = "error"
                    self.report_error = (
                        error.code if isinstance(error, ExportError) else "REPORT_BUILD_FAILED"
                    )
        finally:
            if acquired:
                self.store.report_slot.release()
            self.store.report_queue.release()


class LocalStore:
    def __init__(self, config, profile=None, builder=None, importer=None):
        self.config, self.profile, self.builder = (config, profile, builder)
        self.profile_error = "" if profile is not None else "LOCAL_PROFILE_REQUIRED"
        self.importer = importer
        self.lock = threading.Lock()
        self.sessions = {}
        self.budget = _Budget(config.memory_bytes)
        self.qr_slots = threading.BoundedSemaphore(4)
        self.password_verification_slots = threading.BoundedSemaphore(2)
        self.password_limiter = _PASSWORD_LIMITER
        self.import_slots = threading.BoundedSemaphore(2)
        self.report_slot = threading.BoundedSemaphore(1)
        self.details_slots = threading.BoundedSemaphore(2)
        self.image_slots = threading.BoundedSemaphore(4)
        self.report_queue = threading.BoundedSemaphore(3)
        self.stop = threading.Event()

    def get(self, identifier):
        with self.lock:
            session = self.sessions.get(identifier)
        if session is None:
            return None
        if time.monotonic() >= session.deadline:
            self.remove(identifier)
            return None
        session.state()
        return session

    def create(self):
        self.prune()
        with self.lock:
            if len(self.sessions) >= self.config.max_sessions:
                raise ExportError("LOCAL_BUSY")
            identifier = secrets.token_urlsafe(32)
            session = LocalSession(self, identifier)
            self.sessions[identifier] = session
            return session

    def remove(self, identifier):
        with self.lock:
            session = self.sessions.pop(identifier, None)
        if session:
            with session.lock:
                session.retired = True
                session.clear()

    def prune(self):
        with self.lock:
            sessions = tuple(self.sessions.values())
        for session in sessions:
            if time.monotonic() >= session.deadline:
                self.remove(session.identifier)
            else:
                session.state()

    def start_cleanup(self):

        def cleanup():
            while not self.stop.wait(10):
                self.prune()

        threading.Thread(target=cleanup, daemon=True).start()

    def close(self):
        self.stop.set()
        with self.lock:
            identifiers = tuple(self.sessions)
        for identifier in identifiers:
            self.remove(identifier)
