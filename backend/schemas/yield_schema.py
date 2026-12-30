from typing import Any

from pydantic import BaseModel, Field


class YieldPriceRequest(BaseModel):
    observations: list[dict[str, Any]]
    crop: str | None = None
    season: str | None = None
    farming_system: str | None = None
    yield_basis: str = "harvested"
    units: list[str] | None = None
    parent_unit: str | None = None
    coverage_levels: list[float] = Field(default_factory=lambda: [0.70, 0.80, 0.90])
    exit_level: float = 0.0
    sum_insured: float = 0.0
    agreed_price: float | None = None
    premium_cap_rate: float | None = None
    subsidy_rate: float = 0.0
    tax_rate: float = 0.0
    zero_confirmed: bool = False
    excluded_years: dict[str, dict[str, str]] = Field(default_factory=dict)
    assumptions: dict[str, Any] | None = None
    preset: str | None = None


class YieldExportRequest(BaseModel):
    portfolio: dict[str, Any]
