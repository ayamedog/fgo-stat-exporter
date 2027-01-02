"""扫码状态机；凭据和统计只在本进程内存中短时保留。"""

import hashlib
import io
import secrets
import threading
import time

import qrcode
import qrcode.image.svg

from fgo_local_exporter.errors import ExportError
from fgo_local_exporter.protocol import SERVERS, GameClient

__all__ = ["LoginSession"]
_EXPORT_TTL = 600
_MESSAGES = {
    "preparing": "正在加载登录模块…",
    "ready": "请选择角色所在区服，再生成二维码。",
    "generating": "正在向官方游戏 SDK 申请二维码…",
    "password_authenticating": "正在连接官方账号服务…",
    "password_verification": "请完成官方安全验证。",
    "waiting_scan": "请用官方客户端扫码，核对授权应用为“命运-冠位指定”。",
    "waiting_confirm": "已扫描，请在手机上核对应用并自行确认授权。",
    "game_handoff": "游戏授权已通过，正在连接 FGO…",
    "game_initialization": "正在初始化游戏登录…",
    "fetching_statistics": "正在读取游戏统计…",
    "filtering_statistics": "正在准备原始 JSON 和统计预览…",
    "complete": "统计已就绪，请核对区服、昵称和等级后保存。",
    "expired": "二维码已过期，请重新生成。",
    "cleared": "本次二维码和统计已清除。",
    "error": "本次操作未完成，请查看错误码。",
}
_ERRORS = {
    "PASSWORD_RATE_LIMITED": "尝试过于频繁，请稍后再试。",
    "PASSWORD_LOGIN_FAILED": "账号登录未成功，请检查信息后重试。",
    "PASSWORD_VERIFICATION_REQUIRED": "需要官方安全验证或其他风控验证。",
    "REMOTE_REQUEST_FAILED": "无法连接官方服务，请检查网络后重试。",
    "GAME_REJECTED_88": "游戏拒绝完整登录，请重新扫码。",
    "SDK_QR_POLL_FAILED": "扫码被取消或官方服务拒绝，请重新生成二维码。",
    "SERVER_SELECTION_REQUIRED": "请先选择角色所在区服。",
    "STATISTICS_NOT_READY": "统计尚未就绪或已经过期，请重新扫码。",
}


def _qr_svg(value):
    # 码面留四格白边。优先按整格像素显示，窄屏由样式等比缩小。
    qr = qrcode.make(value, border=4, image_factory=qrcode.image.svg.SvgPathFillImage)
    image = qr.get_image()
    modules = qr.width + 2 * qr.border
    side = str(modules * max(1, 315 // modules))
    image.set("width", side)
    image.set("height", side)
    image.set("shape-rendering", "crispEdges")
    buffer = io.BytesIO()
    qr.save(buffer)
    return buffer.getvalue()


class LoginSession:
    def __init__(self, profile):
        self.lock = threading.RLock()
        self.profile = profile
        self.csrf = secrets.token_urlsafe(32)
        self.generation = 0
        self.cancel = threading.Event()
        self.auth = {}
        self.svg = b""
        self.export = b""  # 统计与报告专用
        self.original = b""  # 用户主动保存的原始 JSON
        self.preview = None
        self.expires = 0.0
        self.phase = "preparing"
        self.error = ""
        self.server = ""

    def clear(self):
        with self.lock:
            self.generation += 1
            self.cancel.set()
            self.auth.clear()
            self.svg, self.export, self.original = b"", b"", b""
            self.preview = None
            self.expires = 0.0
            self.phase, self.error = ("cleared", "")
            self.server = ""

    def _accept_data(self, body, preview, original):
        """调用方持会话锁，统计和下载内容属于同一次取数。"""
        preview["sha256"] = hashlib.sha256(original).hexdigest()
        self.export, self.preview, self.original = body, preview, original

    def state(self):
        with self.lock:
            if self.phase == "complete" and time.monotonic() >= self.expires:
                self.clear()
            return {
                "phase": self.phase,
                "message": _MESSAGES[self.phase],
                "error": self.error,
                "error_message": _ERRORS.get(self.error, "请记录错误码；不要发送原始响应或凭据。")
                if self.error
                else "",
                "version": self.profile.version if self.profile else None,
                "can_start": self.profile is not None
                and self.phase in {"ready", "cleared", "expired", "error", "complete"},
                "has_qr": bool(self.svg),
                "generation": self.generation,
                "preview": self.preview,
                "download_ready": bool(self.original),
                "remaining_seconds": max(0, int(self.expires - time.monotonic())),
                "server": self.server,
                "server_name": (
                    {"JP": "日服", "TW": "台服"}.get(self.preview.get("region"), "国服")
                )
                if self.preview and getattr(self, "source", "") == "file"
                else SERVERS[self.server][0]
                if self.server
                else "",
            }

    def start(self, server: str):
        if server not in SERVERS:
            raise ExportError("SERVER_SELECTION_REQUIRED")
        with self.lock:
            if not self.state()["can_start"]:
                raise ExportError("OPERATION_NOT_READY")
            self.clear()
            self.cancel = threading.Event()
            generation = self.generation
            cancel = self.cancel
            self.phase = "generating"
            self.server = server
        threading.Thread(target=self._run, args=(generation, cancel, server), daemon=True).start()

    def _counter_store(self):
        builder = getattr(getattr(self, "store", None), "builder", None)
        return getattr(getattr(builder, "pickup_store", None), "counters", None)

    def _run(self, generation, cancel, server):
        user = {}

        def cancelled():
            return cancel.is_set() or generation != self.generation

        def progress(phase):
            with self.lock:
                if cancelled():
                    raise ExportError("CANCELLED")
                self.phase = phase
                if phase.startswith("game_") or phase in {"fetching_statistics", "expired"}:
                    self.svg = b""

        try:
            client = GameClient(self.profile, server)
            client.counter_store = self._counter_store()
            ticket, value = client.generate()
            svg = _qr_svg(value)
            with self.lock:
                if cancelled():
                    return
                self.svg = svg
                self.phase = "waiting_scan"
                self.expires = time.monotonic() + 180
            del value, svg
            while not cancelled() and time.monotonic() < self.expires:
                try:
                    phase, user = client.poll(ticket)
                except ExportError as poll_error:
                    # 安卓切去 B 站扫码时系统可能短暂冻结后台网络，有效期内等待重试。
                    if (
                        poll_error.code in {"REMOTE_REQUEST_FAILED", "REMOTE_TIMEOUT"}
                        and time.monotonic() < self.expires
                    ):
                        cancel.wait(2)
                        continue
                    raise
                if cancelled():
                    return
                if phase == "authorized":
                    with self.lock:
                        if cancelled():
                            return
                        self.auth = user
                        self.phase = "game_handoff"
                        self.svg = b""
                    for stat_attempt in range(3):
                        try:
                            body, preview, original = client.statistics(user, progress, cancelled)
                            break
                        except ExportError as stat_error:
                            if (
                                stat_attempt < 2
                                and stat_error.code in {"REMOTE_REQUEST_FAILED", "REMOTE_TIMEOUT"}
                                and not cancelled()
                            ):
                                cancel.wait(1.5)
                                continue
                            raise
                    with self.lock:
                        if cancelled():
                            return
                        self._accept_data(body, preview, original)
                        self.svg = b""
                        self.phase = "complete"
                        self.expires = time.monotonic() + _EXPORT_TTL
                        timer = threading.Timer(_EXPORT_TTL, self._expire, args=(generation,))
                        timer.daemon = True
                        timer.start()
                    return
                progress(phase)
                if phase == "expired":
                    return
                cancel.wait(2)
            if not cancelled():
                progress("expired")
        except Exception as error:
            with self.lock:
                if not cancelled():
                    self.failure_phase = self.phase
                    self.phase = "error"
                    self.error = (
                        error.code if isinstance(error, ExportError) else "LOCAL_PROCESS_FAILED"
                    )
                    self.export, self.svg, self.preview, self.original = b"", b"", None, b""
        finally:
            user.clear()
            with self.lock:
                if generation == self.generation:
                    self.auth.clear()

    def _expire(self, generation):
        with self.lock:
            if generation == self.generation and self.phase == "complete":
                self.clear()
