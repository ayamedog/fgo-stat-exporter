"""生涯回顾的公开养成配方，和账号数据分开加载。"""

from dataclasses import dataclass

__all__ = ["CareerCosts", "CostStep", "Material", "ServantCosts"]


@dataclass(frozen=True, slots=True)
class CostStep:
    qp: int
    items: tuple[tuple[int, int], ...]


@dataclass(frozen=True, slots=True)
class ServantCosts:
    # None 表示未提供，空元组仅用于已核实无普通再临配方的玛修。
    ascension: tuple[CostStep, ...] | None
    active: tuple[CostStep, ...] | None
    append: tuple[CostStep, ...] | None


@dataclass(frozen=True, slots=True)
class Material:
    name: str
    category: str


@dataclass(frozen=True, slots=True)
class CareerCosts:
    revision: str
    servants: dict[int, ServantCosts]
    items: dict[int, Material]
