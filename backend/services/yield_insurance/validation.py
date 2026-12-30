"""Quality checks for a yield series before pricing."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np


@dataclass
class SeriesQuality:
    years: list[int]
    yields: list[float]
    tier: str
    priceable: bool
    indicative: bool
    warnings: list[str] = field(default_factory=list)
    flags: list[dict] = field(default_factory=list)


def data_tier(n: int) -> tuple[str, bool, bool]:
    if n < 7:
        return "insufficient", False, True
    if n <= 9:
        return "indicative", True, True
    if n <= 14:
        return "caution", True, False
    return "standard", True, False


def assess_series(
    years: list[int],
    yields: list[float | None],
    *,
    zero_confirmed: bool = False,
    excluded_years: dict[int, str] | None = None,
) -> SeriesQuality:
    excluded_years = excluded_years or {}
    warnings: list[str] = []
    flags: list[dict] = []
    kept_years: list[int] = []
    kept_yields: list[float] = []

    latest_input: dict[int, float | None] = {}
    for year, value in zip(years, yields):
        year = int(year)
        if year in latest_input:
            flags.append({"year": year, "code": "duplicate_year", "message": "Duplicate year dropped; the last value is used."})
        latest_input[year] = None if value is None else float(value)
    paired = sorted(latest_input.items(), key=lambda item: item[0])
    for year, value in paired:
        if year in excluded_years:
            reason = (excluded_years[year] or "").strip()
            if not reason:
                raise ValueError(f"Excluding year {year} requires a recorded reason.")
            flags.append({"year": year, "code": "excluded", "message": reason})
            continue
        if value is None or not np.isfinite(value):
            flags.append({"year": year, "code": "missing", "message": "Missing yield excluded from averages."})
            continue
        if value < 0:
            raise ValueError(f"Yield in {year} is negative.")
        if value == 0 and not zero_confirmed:
            flags.append({"year": year, "code": "unconfirmed_zero", "message": "Zero yield needs confirmation before it is treated as a total loss."})
            warnings.append(f"Year {year} has a zero yield. Confirm it before pricing.")
            continue
        kept_years.append(year)
        kept_yields.append(value)

    if len(kept_yields) >= 5:
        arr = np.array(kept_yields, dtype=float)
        median = float(np.median(arr))
        mad = float(np.median(np.abs(arr - median)))
        scale = mad / 0.6745 if mad > 0 else float(arr.std(ddof=1))
        if scale > 0:
            for year, value in zip(kept_years, kept_yields):
                if abs(value - median) > 3.5 * scale:
                    flags.append({"year": year, "code": "outlier", "message": "Yield is far from the series median. It stays in pricing unless excluded with a reason."})

        run_value = None
        run_length = 0
        for year, value in zip(kept_years, kept_yields):
            if run_value is not None and abs(value - run_value) < 1e-9:
                run_length += 1
            else:
                run_value = value
                run_length = 1
            if run_length == 3:
                flags.append({"year": year, "code": "repeated_value", "message": "The same yield is repeated for three or more years."})

        midpoint = len(kept_yields) // 2
        first = float(np.mean(kept_yields[:midpoint]))
        second = float(np.mean(kept_yields[midpoint:]))
        if first > 0 and abs(second - first) / first > 0.35:
            warnings.append("Average yield differs by more than 35% between the first and second half of the series. Review for a level shift.")

        gaps = [b - a for a, b in zip(kept_years, kept_years[1:]) if b - a > 1]
        if gaps:
            warnings.append("The series has missing years. Averages use only observed years.")

    tier, priceable, indicative = data_tier(len(kept_yields))
    if tier == "insufficient":
        warnings.append("Fewer than 7 observed years. A standalone price is not produced.")
    elif tier == "indicative":
        warnings.append("7 to 9 observed years. Treat the price as indicative.")
    elif tier == "caution":
        warnings.append("10 to 14 observed years. Use the price with caution.")

    return SeriesQuality(kept_years, kept_yields, tier, priceable, indicative, warnings, flags)
