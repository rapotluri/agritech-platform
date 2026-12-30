"""Expected loss under a yield distribution.

The default model is a normal distribution floored at zero. With a long series the
caller may request a kernel density estimate, which better reflects left skew.
"""

from __future__ import annotations

import math

import numpy as np
from scipy.stats import gaussian_kde, norm

from services.yield_insurance.contract import payout_rates


def normal_expected_payout(mean: float, std: float, trigger: float, exit_yield: float) -> float:
    """Closed-form E[L(Y)] for Y ~ Normal(mean, std), before flooring at zero.

    For exit_yield = 0 this is the usual normal shortfall E[max(trigger - Y, 0)] / trigger.
    """
    if trigger <= exit_yield:
        raise ValueError("Trigger yield must be greater than exit yield.")
    if std <= 0:
        raw = 0.0 if mean >= trigger else (1.0 if mean <= exit_yield else (trigger - mean) / (trigger - exit_yield))
        return float(min(1.0, max(0.0, raw)))

    def shortfall(level: float) -> float:
        z = (level - mean) / std
        return (level - mean) * norm.cdf(z) + std * norm.pdf(z)

    # E[(trigger - Y)+] - E[(exit - Y)+] equals the unclipped shortfall between the two levels.
    expected = (shortfall(trigger) - shortfall(exit_yield)) / (trigger - exit_yield)
    return float(min(1.0, max(0.0, expected)))


def truncated_normal_expected_payout(
    mean: float, std: float, trigger: float, exit_yield: float, grid_size: int = 4000
) -> float:
    """E[L(Y)] for a normal yield floored at zero, by numerical integration."""
    if std <= 0:
        return normal_expected_payout(mean, std, trigger, exit_yield)
    # Integrate the standard normal from a wide range, folding mass below zero onto yield 0.
    z = np.linspace(-8.0, 8.0, grid_size)
    density = norm.pdf(z)
    density /= density.sum()
    yields = np.maximum(0.0, mean + std * z)
    return float(np.sum(density * payout_rates(yields, trigger, exit_yield)))


def modeled_expected_loss(
    mean: float,
    std: float,
    trigger: float,
    exit_yield: float,
    method: str = "normal",
    sample: np.ndarray | None = None,
) -> float:
    if method == "kernel":
        if sample is None or len(sample) < 20:
            raise ValueError("Kernel density pricing needs at least 20 yield observations.")
        return kernel_expected_payout(sample, trigger, exit_yield)
    if mean - 4.0 * max(std, 0.0) < 0:
        return truncated_normal_expected_payout(mean, std, trigger, exit_yield)
    return normal_expected_payout(mean, std, trigger, exit_yield)


def kernel_expected_payout(sample: np.ndarray, trigger: float, exit_yield: float) -> float:
    values = np.asarray(sample, dtype=float)
    values = values[np.isfinite(values)]
    if len(values) < 20:
        raise ValueError("Kernel density pricing needs at least 20 yield observations.")
    if np.allclose(values, values[0]):
        return float(payout_rates(values[:1], trigger, exit_yield)[0])
    kde = gaussian_kde(values)
    low = max(0.0, float(values.min()) - 3.0 * float(values.std(ddof=1)))
    high = float(values.max()) + 3.0 * float(values.std(ddof=1))
    grid = np.linspace(low, high, 2000)
    density = kde(grid)
    mass = np.trapezoid(density, grid)
    if mass <= 0:
        raise ValueError("Kernel density estimate has no mass.")
    losses = payout_rates(grid, trigger, exit_yield)
    return float(np.trapezoid(density * losses, grid) / mass)


def modeled_quantile(mean: float, std: float, probability: float) -> float:
    """Yield at a lower-tail probability, floored at zero."""
    if not (0.0 < probability < 1.0):
        raise ValueError("Probability must be between 0 and 1.")
    if std <= 0:
        return float(max(0.0, mean))
    return float(max(0.0, mean + std * float(norm.ppf(probability))))


def sample_std(values: np.ndarray, fitted_parameters: int) -> float:
    """Sample standard deviation with a degrees-of-freedom adjustment for fitted trend parameters."""
    arr = np.asarray(values, dtype=float)
    n = len(arr)
    if n < 2:
        return 0.0
    dof = max(1, n - max(1, fitted_parameters))
    centered = arr - arr.mean()
    return float(math.sqrt(float(np.sum(centered ** 2)) / dof))
