"""Trend estimation and restatement of historical yields."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass
class TrendFit:
    slope: float
    intercept: float
    p_value: float
    method: str
    significant: bool
    n: int


def _ols(years: np.ndarray, values: np.ndarray) -> tuple[float, float, float]:
    """Return slope, intercept, and two-sided p-value for slope = 0."""
    n = len(years)
    if n < 3:
        return 0.0, float(values.mean()) if n else 0.0, 1.0
    x = years.astype(float)
    y = values.astype(float)
    x_mean = x.mean()
    y_mean = y.mean()
    ssx = float(np.sum((x - x_mean) ** 2))
    if ssx <= 0:
        return 0.0, float(y_mean), 1.0
    slope = float(np.sum((x - x_mean) * (y - y_mean)) / ssx)
    intercept = float(y_mean - slope * x_mean)
    residual = y - (intercept + slope * x)
    dof = n - 2
    mse = float(np.sum(residual ** 2) / dof) if dof > 0 else 0.0
    se = math_sqrt(mse / ssx) if mse > 0 else 0.0
    if se <= 0:
        p_value = 0.0 if abs(slope) > 0 else 1.0
    else:
        t_stat = slope / se
        # Student t survival via a normal approximation is poor for small n.
        # Use the regularized incomplete beta through scipy for an exact two-sided p-value.
        from scipy.stats import t as student_t

        p_value = float(2.0 * student_t.sf(abs(t_stat), dof))
    return slope, intercept, p_value


def math_sqrt(value: float) -> float:
    return float(np.sqrt(max(value, 0.0)))


def huber_linear(years: np.ndarray, values: np.ndarray, tuning: float = 1.345, iterations: int = 50) -> tuple[float, float]:
    """Huber-robust linear fit. Falls back to OLS when the sample is tiny."""
    x = np.asarray(years, dtype=float)
    y = np.asarray(values, dtype=float)
    slope, intercept, _ = _ols(x, y)
    if len(x) < 4:
        return slope, intercept

    weights = np.ones(len(x))
    for _ in range(iterations):
        fitted = intercept + slope * x
        residual = y - fitted
        scale = float(np.median(np.abs(residual - np.median(residual))) / 0.6745)
        if scale <= 1e-12:
            break
        u = residual / scale
        new_weights = np.where(np.abs(u) <= tuning, 1.0, tuning / np.maximum(np.abs(u), 1e-12))
        if np.allclose(new_weights, weights, atol=1e-6):
            weights = new_weights
            break
        weights = new_weights
        sw = weights.sum()
        x_mean = float(np.sum(weights * x) / sw)
        y_mean = float(np.sum(weights * y) / sw)
        ssx = float(np.sum(weights * (x - x_mean) ** 2))
        if ssx <= 0:
            break
        slope = float(np.sum(weights * (x - x_mean) * (y - y_mean)) / ssx)
        intercept = float(y_mean - slope * x_mean)
    return slope, intercept


def fit_trend(years: np.ndarray, yields: np.ndarray, form: str = "multiplicative") -> TrendFit:
    """Fit a trend. Multiplicative form regresses log yield on calendar year."""
    years = np.asarray(years, dtype=float)
    yields = np.asarray(yields, dtype=float)
    mask = np.isfinite(years) & np.isfinite(yields) & (yields > 0)
    years = years[mask]
    yields = yields[mask]
    n = len(years)
    if n < 3:
        return TrendFit(0.0, float(np.log(yields.mean())) if n and form == "multiplicative" else (float(yields.mean()) if n else 0.0), 1.0, form, False, n)

    if form == "multiplicative":
        target = np.log(yields)
    elif form == "additive":
        target = yields
    else:
        raise ValueError("Trend form must be multiplicative or additive.")

    slope, intercept = huber_linear(years, target)
    _, _, p_value = _ols(years, target)
    return TrendFit(slope, intercept, p_value, form, p_value <= 0.05, n)


def pooled_multiplicative_trend(series: list[tuple[np.ndarray, np.ndarray]]) -> TrendFit:
    """Common log-yield slope across units, allowing each unit its own level."""
    rows_x = []
    rows_y = []
    for years, yields in series:
        years = np.asarray(years, dtype=float)
        yields = np.asarray(yields, dtype=float)
        mask = np.isfinite(years) & np.isfinite(yields) & (yields > 0)
        years = years[mask]
        yields = yields[mask]
        if len(years) < 3:
            continue
        # Demean within the unit so the slope is a within-unit growth rate.
        log_y = np.log(yields)
        rows_x.append(years - years.mean())
        rows_y.append(log_y - log_y.mean())
    if not rows_x:
        return TrendFit(0.0, 0.0, 1.0, "multiplicative", False, 0)
    x = np.concatenate(rows_x)
    y = np.concatenate(rows_y)
    slope, intercept = huber_linear(x, y)
    _, _, p_value = _ols(x, y)
    n = int(sum(len(part) for part in rows_x))
    return TrendFit(float(slope), float(intercept), p_value, "multiplicative", p_value <= 0.05, n)


def restate_yields(
    years: np.ndarray,
    yields: np.ndarray,
    trend: TrendFit,
    fraction: float,
    anchor_year: float,
) -> np.ndarray:
    """Bring historical yields to the anchor year by removing `fraction` of the fitted trend."""
    years = np.asarray(years, dtype=float)
    yields = np.asarray(yields, dtype=float)
    if fraction <= 0 or not trend.significant:
        return yields.copy()
    gap = anchor_year - years
    if trend.method == "multiplicative":
        return yields * np.exp(fraction * trend.slope * gap)
    return yields + fraction * trend.slope * gap
