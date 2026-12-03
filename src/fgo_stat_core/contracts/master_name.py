"""御主游戏昵称的纯文本边界，不提取其他账号自由文本。"""

__all__ = ["validate_master_name"]


def validate_master_name(value: object) -> str:
    """保留原始 Unicode 和显式空串；不截断、替换或规范化昵称。"""
    # 这是本工具的显示/资源边界，并非声称游戏服务端的长度限制。
    # 不筛选字符种类，换行、控制字符和特殊符号均按游戏原值保留。
    # 展示层只做纯文本转义与方向隔离；此处仅检查类型、编码和资源边界。
    if not isinstance(value, str) or len(value) > 64:
        raise ValueError("MASTER_NAME_INVALID")
    try:
        encoded = value.encode("utf-8")
    except UnicodeEncodeError:
        raise ValueError("MASTER_NAME_INVALID") from None
    if len(encoded) > 256:
        raise ValueError("MASTER_NAME_INVALID")
    return value
