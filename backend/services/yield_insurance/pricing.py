"""Area-yield pricing: detrending, reference yield, expected loss, and loadings."""

from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Any

import numpy as np

from services.yield_insurance.contract import payout_rates, validate_coverage
from services.yield_insurance.detrending import (
    TrendFit,
    fit_trend,
    pooled_multiplicative_trend,
    restate_yields,
)
from services.yield_insurance.distributions import (
    modeled_expected_loss,
    modeled_quantile,
    sample_std,
)
from services.yield_insurance.validation import assess_series

ENGINE_VERSION = "1.0.0"

DEFAULT_ASSUMPTIONS = {
    "burn_weight": 0.5,
    "detrend": True,
    "trend_form": "multiplicative",
    "trend_fraction": 0.75,
    "reference_method": "mean",
    "manual_reference_yield": None,
    "distribution": "normal",
    "uncertainty_factor": 0.25,
    "capital_cost": 0.06,
    "pml_probability": 0.01,
    "catastrophe_load": 0.0,
    "measurement_load": 0.0,
    "addon_load": 0.0,
    "minimum_rate": 0.01,
    "admin_loading": 0.15,
    "profit_loading": 0.15,
    "credibility_k": 10.0,
    "min_peers": 5,
}


@dataclass
class PricingAssumptions:
    burn_weight: float = 0.5
    detrend: bool = True
    trend_form: str = "multiplicative"
    trend_fraction: float = 0.75
    reference_method: str = "mean"
    manual_reference_yield: float | None = None
    distribution: str = "normal"
    uncertainty_factor: float = 0.25
    capital_cost: float = 0.06
    pml_probability: float = 0.01
    catastrophe_load: float = 0.0
    measurement_load: float = 0.0
    addon_load: float = 0.0
    minimum_rate: float = 0.01
    admin_loading: float = 0.15
    profit_loading: float = 0.15
    credibility_k: float = 10.0
    min_peers: int = 5

    @classmethod
    def from_mapping(cls, raw: dict[str, Any] | None) -> "PricingAssumptions":
        data = dict(DEFAULT_ASSUMPTIONS)
        if raw:
            data.update({key: value for key, value in raw.items() if key in DEFAULT_ASSUMPTIONS})
        assumptions = cls(**data)
        assumptions.validate()
        return assumptions

    def validate(self) -> None:
        if not (0.0 <= self.burn_weight <= 1.0):
            raise ValueError("Burn weight must be between 0 and 1.")
        if self.trend_form not in {"multiplicative", "additive"}:
            raise ValueError("Trend form must be multiplicative or additive.")
        if not (0.0 <= self.trend_fraction <= 1.0):
            raise ValueError("Trend fraction must be between 0 and 1.")
        if self.reference_method not in {"mean", "last_5", "five_year_ex_minmax", "best_5_of_7", "manual"}:
            raise ValueError("Unknown reference yield method.")
        if self.reference_method == "manual" and (self.manual_reference_yield is None or self.manual_reference_yield <= 0):
            raise ValueError("Manual reference yield must be a positive number.")
        if self.distribution not in {"normal", "kernel"}:
            raise ValueError("Distribution must be normal or kernel.")
        for name in (
            "uncertainty_factor",
            "capital_cost",
            "catastrophe_load",
            "measurement_load",
            "addon_load",
            "minimum_rate",
            "admin_loading",
            "profit_loading",
        ):
            if getattr(self, name) < 0:
                raise ValueError(f"{name} cannot be negative.")
        if not (0.0 < self.pml_probability < 0.5):
            raise ValueError("PML probability must be between 0 and 0.5.")

    def as_dict(self) -> dict[str, Any]:
        return asdict(self)


def burn_cost_preset() -> PricingAssumptions:
    """Reproduce a raw historical burn cost with no detrending and no model blend."""
    return PricingAssumptions(burn_weight=1.0, detrend=False, minimum_rate=0.0, uncertainty_factor=0.0, capital_cost=0.0, admin_loading=0.0, profit_loading=0.0)


def reference_yield(years: list[int], yields: np.ndarray, method: str, manual: float | None) -> float:
    values = np.asarray(yields, dtype=float)
    if method == "manual":
        return float(manual)
    if method == "mean":
        return float(values.mean())
    order = np.argsort(years)
    ordered = values[order]
    if method == "last_5":
        window = ordered[-5:]
        return float(window.mean())
    if method == "five_year_ex_minmax":
        window = ordered[-5:]
        if len(window) < 3:
            return float(window.mean())
        trimmed = np.sort(window)[1:-1]
        return float(trimmed.mean())
    if method == "best_5_of_7":
        window = np.sort(ordered[-7:])
        keep = window[-5:] if len(window) >= 5 else window
        return float(keep.mean())
    raise ValueError("Unknown reference yield method.")


def _relative_variance(yields: np.ndarray, fitted_parameters: int) -> float:
    mean = float(np.mean(yields))
    if mean <= 0 or len(yields) < 2:
        return 0.0
    std = sample_std(yields, fitted_parameters)
    return float((std / mean) ** 2)


def price_series(
    years: list[int],
    yields: list[float | None],
    *,
    coverage: float,
    exit_level: float = 0.0,
    sum_insured: float,
    assumptions: PricingAssumptions | None = None,
    peer_series: list[tuple[list[int], list[float]]] | None = None,
    parent_series: tuple[list[int], list[float]] | None = None,
    zero_confirmed: bool = False,
    excluded_years: dict[int, str] | None = None,
    agreed_price: float | None = None,
    subsidy_rate: float = 0.0,
    tax_rate: float = 0.0,
) -> dict[str, Any]:
    validate_coverage(coverage, exit_level)
    assumptions = assumptions or PricingAssumptions()
    assumptions.validate()
    if sum_insured is not None and sum_insured < 0:
        raise ValueError("Sum insured cannot be negative.")
    if not (0.0 <= subsidy_rate <= 1.0):
        raise ValueError("Subsidy rate must be between 0 and 1.")
    if tax_rate < 0:
        raise ValueError("Tax rate cannot be negative.")

    quality = assess_series(years, yields, zero_confirmed=zero_confirmed, excluded_years=excluded_years)
    result: dict[str, Any] = {
        "engine_version": ENGINE_VERSION,
        "tier": quality.tier,
        "priceable": quality.priceable,
        "indicative": quality.indicative,
        "warnings": list(quality.warnings),
        "flags": quality.flags,
        "years_used": quality.years,
        "n": len(quality.years),
    }
    if not quality.priceable:
        result["status"] = "insufficient_data"
        return result

    raw_years = np.array(quality.years, dtype=float)
    raw_yields = np.array(quality.yields, dtype=float)
    anchor = float(raw_years.max())

    trend = fit_trend(raw_years, raw_yields, assumptions.trend_form)
    trend_source = "unit"
    if assumptions.detrend and len(raw_years) < 15:
        parent_fit = None
        if parent_series is not None:
            parent_years, parent_yields = parent_series
            overlap = [
                (year, value)
                for year, value in zip(parent_years, parent_yields)
                if value is not None and raw_years.min() <= year <= raw_years.max()
            ]
            if len(overlap) >= 10:
                parent_fit = fit_trend(
                    np.array([item[0] for item in overlap], dtype=float),
                    np.array([item[1] for item in overlap], dtype=float),
                    assumptions.trend_form,
                )
        if parent_fit is not None and parent_fit.n >= 10:
            trend = parent_fit
            trend_source = "parent"
        elif peer_series and len(peer_series) >= assumptions.min_peers and assumptions.trend_form == "multiplicative":
            trend = pooled_multiplicative_trend(
                [(np.array(item[0], dtype=float), np.array(item[1], dtype=float)) for item in peer_series]
            )
            trend_source = "peer_group"
        else:
            result["warnings"].append("Series is shorter than 15 years and no peer or parent trend was available. The unit trend was used.")

    if assumptions.detrend and trend.significant and trend.slope < 0:
        result["warnings"].append("The fitted trend is negative. Review before removing it.")
    if assumptions.detrend and not trend.significant:
        result["warnings"].append("The trend is not significant at 5%, so yields were not detrended.")

    fraction = assumptions.trend_fraction if assumptions.detrend else 0.0
    adjusted = restate_yields(raw_years, raw_yields, trend, fraction, anchor)
    detrended = bool(assumptions.detrend and trend.significant and fraction > 0)

    expected = float(adjusted.mean())
    reference = reference_yield(quality.years, adjusted, assumptions.reference_method, assumptions.manual_reference_yield)
    trigger = coverage * reference
    exit_yield = exit_level * reference

    losses = payout_rates(adjusted, trigger, exit_yield)
    raw_losses = payout_rates(raw_yields, coverage * float(raw_yields.mean()), exit_level * float(raw_yields.mean()))
    burn = float(losses.mean())

    fitted_parameters = 2 if detrended else 1
    unit_variance = _relative_variance(adjusted, fitted_parameters)
    credibility = 1.0
    peer_variance = None
    peers = peer_series or []
    if len(peers) >= assumptions.min_peers:
        peer_vars = []
        for peer_years, peer_yields in peers:
            peer_quality = assess_series(peer_years, peer_yields, zero_confirmed=True)
            if len(peer_quality.yields) < 5:
                continue
            peer_years_arr = np.array(peer_quality.years, dtype=float)
            peer_yield_arr = np.array(peer_quality.yields, dtype=float)
            peer_trend = fit_trend(peer_years_arr, peer_yield_arr, assumptions.trend_form)
            peer_adjusted = restate_yields(
                peer_years_arr,
                peer_yield_arr,
                peer_trend,
                assumptions.trend_fraction if assumptions.detrend else 0.0,
                float(peer_years_arr.max()),
            )
            peer_vars.append(_relative_variance(peer_adjusted, 2 if assumptions.detrend and peer_trend.significant else 1))
        if len(peer_vars) >= assumptions.min_peers:
            peer_variance = float(np.mean(peer_vars))
            credibility = len(adjusted) / (len(adjusted) + assumptions.credibility_k)
        else:
            result["warnings"].append("Fewer than five usable peer series. Volatility was not pooled.")
    else:
        result["warnings"].append("Fewer than five peer series. Volatility uses this unit only.")

    blended_variance = unit_variance if peer_variance is None else credibility * unit_variance + (1.0 - credibility) * peer_variance
    std = expected * float(np.sqrt(max(blended_variance, 0.0)))

    distribution = assumptions.distribution
    if distribution == "kernel" and len(adjusted) < 20:
        distribution = "normal"
        result["warnings"].append("Kernel density pricing needs at least 20 years. A normal model was used.")
    modeled = modeled_expected_loss(expected, std, trigger, exit_yield, distribution, adjusted)
    pure = assumptions.burn_weight * burn + (1.0 - assumptions.burn_weight) * modeled

    loss_std = float(losses.std(ddof=1)) if len(losses) > 1 else 0.0
    uncertainty = assumptions.uncertainty_factor * loss_std / float(np.sqrt(len(losses)))
    pml_yield = modeled_quantile(expected, std, assumptions.pml_probability)
    pml = float(payout_rates(np.array([pml_yield]), trigger, exit_yield)[0])
    capital = assumptions.capital_cost * max(0.0, pml - pure)
    other = assumptions.catastrophe_load + assumptions.measurement_load + assumptions.addon_load
    technical_before_floor = pure + uncertainty + capital + other
    technical = max(assumptions.minimum_rate, technical_before_floor)
    minimum_binding = technical_before_floor < assumptions.minimum_rate
    gross = technical * (1.0 + assumptions.admin_loading + assumptions.profit_loading)

    if agreed_price is not None:
        if agreed_price <= 0:
            raise ValueError("Agreed price must be positive.")
        sum_insured = trigger * agreed_price
    premium = gross * sum_insured
    farmer_premium = premium * (1.0 - subsidy_rate)
    tax = farmer_premium * tax_rate

    multiple = None if pure <= 0 else gross / pure
    flags = []
    if minimum_binding:
        flags.append("minimum_rate")
    if multiple is not None and (multiple < 1.4 or multiple > 2.0):
        flags.append("loading_multiple")
    if quality.indicative:
        flags.append("indicative")
    if len(quality.years) < 15 or (burn == 0 and float(np.std(adjusted) / expected) < 0.08):
        result["warnings"].append("History is short or unusually smooth. Consider a catastrophe or measurement load before a live quote.")

    yearly = []
    for year, raw, adj, loss in zip(quality.years, raw_yields, adjusted, losses):
        yearly.append(
            {
                "year": int(year),
                "raw_yield": float(raw),
                "adjusted_yield": float(adj),
                "loss_rate": float(loss),
                "payout": float(loss * sum_insured),
            }
        )

    result.update(
        {
            "status": "priced",
            "coverage": coverage,
            "exit_level": exit_level,
            "sum_insured": float(sum_insured),
            "expected_yield": expected,
            "reference_yield": reference,
            "reference_method": assumptions.reference_method,
            "trigger_yield": trigger,
            "exit_yield": exit_yield,
            "trend": {
                "source": trend_source,
                "form": trend.method,
                "slope": trend.slope,
                "p_value": trend.p_value,
                "significant": trend.significant,
                "fraction_removed": fraction if detrended else 0.0,
                "applied": detrended,
            },
            "raw_burn_cost": float(raw_losses.mean()),
            "burn_cost": burn,
            "modeled_loss": modeled,
            "pure_premium": pure,
            "uncertainty_load": uncertainty,
            "capital_load": capital,
            "other_loads": other,
            "technical_premium": technical,
            "minimum_rate_binding": minimum_binding,
            "gross_premium_rate": gross,
            "premium_per_area": premium,
            "farmer_premium": farmer_premium,
            "subsidy_amount": premium - farmer_premium,
            "tax_amount": tax,
            "farmer_premium_with_tax": farmer_premium + tax,
            "expected_loss_ratio": None if gross <= 0 else pure / gross,
            "payout_frequency": float(np.mean(losses > 0)),
            "worst_historical_loss": float(losses.max()) if len(losses) else 0.0,
            "pml": pml,
            "pml_yield": pml_yield,
            "loading_multiple": multiple,
            "credibility": credibility,
            "volatility_cv": float(np.sqrt(max(blended_variance, 0.0))),
            "review_flags": flags,
            "yearly": yearly,
            "assumptions": assumptions.as_dict(),
        }
    )
    return result


def suggest_coverage(options: list[dict[str, Any]], premium_cap_rate: float | None, volatility_cv: float | None) -> float | None:
    priced = [item for item in options if item.get("status") == "priced"]
    if not priced:
        return None
    if premium_cap_rate is not None:
        affordable = [item for item in priced if item["gross_premium_rate"] <= premium_cap_rate + 1e-12]
        if affordable:
            return max(affordable, key=lambda item: item["coverage"])["coverage"]
        return min(priced, key=lambda item: item["gross_premium_rate"])["coverage"]
    if volatility_cv is not None and volatility_cv > 0.15:
        target = 0.70
    elif volatility_cv is not None and volatility_cv > 0.10:
        target = 0.80
    else:
        target = 0.90
    return min(priced, key=lambda item: abs(item["coverage"] - target))["coverage"]


def price_portfolio(request: dict[str, Any]) -> dict[str, Any]:
    assumptions = PricingAssumptions.from_mapping(request.get("assumptions"))
    if request.get("preset") == "burn_cost_only":
        assumptions = burn_cost_preset()

    observations = request.get("observations") or []
    if not observations:
        raise ValueError("At least one yield observation is required.")

    crop = request.get("crop")
    season = request.get("season")
    farming_system = request.get("farming_system")
    yield_basis = request.get("yield_basis") or "harvested"
    selected_units = request.get("units") or sorted({row["unit"] for row in observations})
    coverages = request.get("coverage_levels") or [0.70, 0.80, 0.90]
    exit_level = float(request.get("exit_level") or 0.0)
    sum_insured = float(request.get("sum_insured") or 0.0)
    agreed_price = request.get("agreed_price")
    premium_cap = request.get("premium_cap_rate")
    subsidy_rate = float(request.get("subsidy_rate") or 0.0)
    tax_rate = float(request.get("tax_rate") or 0.0)
    zero_confirmed = bool(request.get("zero_confirmed"))
    excluded = request.get("excluded_years") or {}

    grouped: dict[str, list[dict[str, Any]]] = {}
    for row in observations:
        if crop and row.get("crop") != crop:
            continue
        if season and row.get("season") != season:
            continue
        if farming_system and row.get("farming_system") not in (None, "", farming_system):
            continue
        grouped.setdefault(row["unit"], []).append(row)

    def series_for(unit: str) -> tuple[list[int], list[float | None]]:
        rows = sorted(grouped.get(unit, []), key=lambda item: int(item["year"]))
        years = []
        values = []
        for row in rows:
            years.append(int(row["year"]))
            values.append(_yield_for_basis(row, yield_basis))
        return years, values

    parent = None
    parent_unit = request.get("parent_unit")
    if parent_unit and parent_unit in grouped:
        parent = series_for(parent_unit)

    units_out = []
    for unit in selected_units:
        years, values = series_for(unit)
        peers = []
        for other, rows in grouped.items():
            if other == unit or other == parent_unit:
                continue
            peer_years, peer_values = series_for(other)
            peers.append((peer_years, [value for value in peer_values]))
        options = []
        for coverage in coverages:
            priced = price_series(
                years,
                values,
                coverage=float(coverage),
                exit_level=exit_level,
                sum_insured=sum_insured,
                assumptions=assumptions,
                peer_series=peers,
                parent_series=parent,
                zero_confirmed=zero_confirmed,
                excluded_years={int(key): value for key, value in (excluded.get(unit) or {}).items()} if isinstance(excluded, dict) else None,
                agreed_price=None if agreed_price in (None, "") else float(agreed_price),
                subsidy_rate=subsidy_rate,
                tax_rate=tax_rate,
            )
            options.append(priced)
        volatility = next((item.get("volatility_cv") for item in options if item.get("status") == "priced"), None)
        units_out.append(
            {
                "unit": unit,
                "suggested_coverage": suggest_coverage(options, None if premium_cap in (None, "") else float(premium_cap), volatility),
                "options": options,
            }
        )

    return {
        "engine_version": ENGINE_VERSION,
        "crop": crop,
        "season": season,
        "farming_system": farming_system,
        "yield_basis": yield_basis,
        "assumptions": assumptions.as_dict(),
        "units": units_out,
    }


def _yield_for_basis(row: dict[str, Any], yield_basis: str) -> float | None:
    production = row.get("production")
    if yield_basis == "planted":
        planted = row.get("planted_area")
        if production not in (None, "") and planted not in (None, "", 0, 0.0):
            return float(production) / float(planted)
        if row.get("yield_planted") not in (None, ""):
            return float(row["yield_planted"])
        return None
    if row.get("yield") not in (None, ""):
        return float(row["yield"])
    harvested = row.get("harvested_area")
    if production not in (None, "") and harvested not in (None, "", 0, 0.0):
        return float(production) / float(harvested)
    return None
