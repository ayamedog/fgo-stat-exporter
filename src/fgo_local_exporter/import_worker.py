"""有界导入进程，统计数据和原始 JSON 分段通过匿名管道返回。"""

import json
import os
import sys

from fgo_local_exporter.errors import ExportError
from fgo_local_exporter.statistics import decode_document, prepare_capture

__all__ = ["main"]


def main():
    try:
        if sys.platform == "linux":
            import resource

            resource.setrlimit(resource.RLIMIT_AS, (384 * 1024 * 1024,) * 2)
            resource.setrlimit(resource.RLIMIT_CPU, (8, 9))
            resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
        raw = sys.stdin.buffer.read(16 * 1024 * 1024 + 1)
        if not raw or len(raw) > 16 * 1024 * 1024:
            raise ExportError("INPUT_TOO_LARGE")
        groups = None
        if folder := os.environ.get("FGO_PICKUP_ROOT"):
            from fgo_local_exporter.pickup_updates import PickupStore

            groups = PickupStore(folder).counters.snapshot()[1]
        body, preview, original = prepare_capture(
            *decode_document(raw), allow_jp=True, allow_tw=True,
            import_region=os.environ.get("FGO_IMPORT_REGION", ""), pickup_groups=groups,
        )
        raw = None
        header = json.dumps(preview, ensure_ascii=False).encode()
        if len(header) > 32768 or len(body) > 32 * 1024 * 1024:
            raise ExportError("STATISTICS_LIMIT")
        output = b"J" + len(header).to_bytes(4, "big") + len(body).to_bytes(4, "big")
        for part in (output, header, body, original):
            sys.stdout.buffer.write(part)
        sys.stdout.buffer.flush()
        return
    except BaseException as error:
        code = error.code if isinstance(error, ExportError) else "IMPORT_INVALID"
        output = b"E" + code.encode("ascii")
    sys.stdout.buffer.write(output)
    sys.stdout.buffer.flush()


if __name__ == "__main__":
    main()
