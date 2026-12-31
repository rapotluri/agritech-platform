"""Excel export of an internal actuarial appendix."""

from __future__ import annotations

import io
from typing import Any

from openpyxl import Workbook


def pricing_workbook(portfolio: dict[str, Any]) -> bytes:
    book = Workbook()
    summary = book.active
    summary.title = "Summary"
    summary.append([
        "Unit",
        "Coverage",
        "Status",
        "Years",
        "Tier",
        "Reference yield",
        "Trigger yield",
        "Burn cost",
        "Pure premium",
        "Gross premium rate",
        "Premium per area",
        "Indicative",
    ])
    yearly = book.create_sheet("Yearly")
    yearly.append(["Unit", "Coverage", "Year", "Raw yield", "Adjusted yield", "Loss rate", "Payout"])
    assumptions = book.create_sheet("Assumptions")
    assumptions.append(["Parameter", "Value"])
    assumptions.append(["Engine version", portfolio.get("engine_version")])
    for key, value in (portfolio.get("assumptions") or {}).items():
        assumptions.append([key, value])

    for unit in portfolio.get("units") or []:
        for option in unit.get("options") or []:
            summary.append([
                unit.get("unit"),
                option.get("coverage"),
                option.get("status"),
                option.get("n"),
                option.get("tier"),
                option.get("reference_yield"),
                option.get("trigger_yield"),
                option.get("burn_cost"),
                option.get("pure_premium"),
                option.get("gross_premium_rate"),
                option.get("premium_per_area"),
                option.get("indicative"),
            ])
            for row in option.get("yearly") or []:
                yearly.append([
                    unit.get("unit"),
                    option.get("coverage"),
                    row.get("year"),
                    row.get("raw_yield"),
                    row.get("adjusted_yield"),
                    row.get("loss_rate"),
                    row.get("payout"),
                ])

    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()
