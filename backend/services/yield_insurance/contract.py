"""Payout math for an area-yield contract.

Loss is a fraction of sum insured. Below the exit yield the contract pays in full.
"""

from __future__ import annotations

import numpy as np


def clip_loss(value: float) -> float:
    return float(min(1.0, max(0.0, value)))


def payout_rate(actual_yield: float, trigger: float, exit_yield: float) -> float:
    """Return the loss rate in [0, 1] for one observed area yield."""
    if trigger <= exit_yield:
        raise ValueError("Trigger yield must be greater than exit yield.")
    if not np.isfinite(actual_yield):
        raise ValueError("Actual yield must be a finite number.")
    if actual_yield >= trigger:
        return 0.0
    if actual_yield <= exit_yield:
        return 1.0
    return clip_loss((trigger - actual_yield) / (trigger - exit_yield))


def payout_rates(yields: np.ndarray, trigger: float, exit_yield: float) -> np.ndarray:
    values = np.asarray(yields, dtype=float)
    if trigger <= exit_yield:
        raise ValueError("Trigger yield must be greater than exit yield.")
    rates = np.clip((trigger - values) / (trigger - exit_yield), 0.0, 1.0)
    rates = np.where(values >= trigger, 0.0, rates)
    rates = np.where(values <= exit_yield, 1.0, rates)
    return rates.astype(float)


def validate_coverage(coverage: float, exit_level: float) -> None:
    if not (0.0 < coverage <= 1.0):
        raise ValueError("Coverage level must be between 0 and 1.")
    if not (0.0 <= exit_level < coverage):
        raise ValueError("Exit level must be at least 0 and below the coverage level.")
