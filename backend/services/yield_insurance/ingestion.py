"""Read yield history from the standard template or the Cambodia source-record workbook."""

from __future__ import annotations

import csv
import io
from typing import Any

import pandas as pd

MAX_UPLOAD_BYTES = 15 * 1024 * 1024
MAX_ROWS = 50000

TEMPLATE_COLUMNS = [
    "country",
    "unit",
    "parent_unit",
    "crop",
    "season",
    "farming_system",
    "year",
    "yield",
    "yield_unit",
    "planted_area",
    "harvested_area",
    "production",
    "source",
]

PROVINCE_ALIASES = {
    "Mondulkiri": "Mondul Kiri",
    "MondulKiri": "Mondul Kiri",
    "Ratanakiri": "Ratanak Kiri",
    "RatanakKiri": "Ratanak Kiri",
    "Stung Treng": "Steung Treng",
    "StungTreng": "Steung Treng",
    "Tbong Khmum": "Tboung Khmum",
    "TbongKhmum": "Tboung Khmum",
}


def template_csv() -> str:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(TEMPLATE_COLUMNS)
    writer.writerow([
        "Cambodia",
        "Example Province",
        "Cambodia",
        "Paddy rice",
        "Wet season",
        "All producers",
        2018,
        2.85,
        "t/ha",
        1000,
        980,
        2793,
        "Official statistics",
    ])
    return buffer.getvalue()


def parse_upload(filename: str, content: bytes) -> dict[str, Any]:
    if len(content) > MAX_UPLOAD_BYTES:
        raise ValueError("The file is larger than 15 MB.")
    name = (filename or "").lower()
    if name.endswith(".csv"):
        frame = pd.read_csv(io.BytesIO(content))
        observations, warnings = _from_template(frame)
        source_format = "template"
    elif name.endswith(".xlsx") or name.endswith(".xls"):
        book = pd.ExcelFile(io.BytesIO(content))
        if "Source Records" in book.sheet_names:
            observations, warnings = _from_cambodia_workbook(book)
            source_format = "cambodia_source_records"
        else:
            frame = pd.read_excel(book, sheet_name=0)
            observations, warnings = _from_template(frame)
            source_format = "template"
    else:
        raise ValueError("Upload a CSV or Excel file.")

    if len(observations) > MAX_ROWS:
        raise ValueError("The file has more than 50,000 yield rows.")
    if not observations:
        raise ValueError("No usable yield observations were found.")

    return {
        "source_format": source_format,
        "observations": observations,
        "warnings": warnings,
        "catalog": _catalog(observations),
    }


def _from_template(frame: pd.DataFrame) -> tuple[list[dict[str, Any]], list[str]]:
    frame = frame.copy()
    frame.columns = [str(column).strip().lower().replace(" ", "_") for column in frame.columns]
    required = {"unit", "crop", "year"}
    missing = required - set(frame.columns)
    if missing:
        raise ValueError("The template is missing columns: " + ", ".join(sorted(missing)))
    if "yield" not in frame.columns and not {"production", "harvested_area"} <= set(frame.columns):
        raise ValueError("Each row needs a yield, or production and harvested area.")

    warnings: list[str] = []
    observations: list[dict[str, Any]] = []
    for index, row in frame.iterrows():
        unit = _text(row.get("unit"))
        crop = _text(row.get("crop"))
        year = _number(row.get("year"))
        if not unit or not crop or year is None:
            warnings.append(f"Row {int(index) + 2} was skipped because unit, crop, or year is missing.")
            continue
        record = {
            "country": _text(row.get("country")) or "",
            "unit": canonical_unit(unit),
            "parent_unit": _text(row.get("parent_unit")) or "",
            "crop": crop,
            "season": _text(row.get("season")) or "Annual",
            "farming_system": _text(row.get("farming_system")) or "All producers",
            "year": int(year),
            "yield": _number(row.get("yield")),
            "yield_unit": _text(row.get("yield_unit")) or "t/ha",
            "planted_area": _number(row.get("planted_area")),
            "harvested_area": _number(row.get("harvested_area")),
            "production": _number(row.get("production")),
            "source": _text(row.get("source")) or "",
        }
        record["yield"] = _resolved_yield(record, warnings, int(index) + 2)
        if record["yield"] is None and record["production"] is None:
            warnings.append(f"Row {int(index) + 2} has no yield or production and was skipped.")
            continue
        observations.append(record)
    return observations, warnings


def _from_cambodia_workbook(book: pd.ExcelFile) -> tuple[list[dict[str, Any]], list[str]]:
    frame = pd.read_excel(book, sheet_name="Source Records", header=3)
    frame.columns = [str(column).strip() for column in frame.columns]
    required = {"Category (measure)", "Crop (normalised)", "Observation year", "Producer group"}
    missing = required - set(frame.columns)
    if missing:
        raise ValueError("The Source Records sheet is missing columns: " + ", ".join(sorted(missing)))

    warnings = [
        "Imported from the Cambodia source-record workbook. Provincial series are short and should be treated as indicative.",
        "Only actual yield and production records for all producers are kept.",
    ]
    kept: dict[tuple, dict[str, Any]] = {}
    skipped_boundary = 0
    for _, row in frame.iterrows():
        category = _text(row.get("Category (measure)")) or ""
        if not category.startswith("Yield"):
            continue
        status = _text(row.get("Reporting status (as printed)")) or ""
        if status and not status.startswith("Actual") and status != "Historical series":
            continue
        group = _text(row.get("Producer group")) or ""
        if group and group != "All producers":
            continue
        crop = _text(row.get("Crop (normalised)"))
        subtype = _text(row.get("Subtype / variety"))
        if crop == "Maize" and subtype and "total" not in subtype.lower() and subtype.lower() not in {"all maize", "all maize (total)"}:
            # Maize is often reported only by colour. Keep a labelled total when present.
            if "maize" not in (subtype or "").lower() or "red" in subtype.lower() or "white" in subtype.lower():
                continue
        elif subtype and subtype.lower() not in {"", "all producers"} and crop != "Maize":
            continue

        year = _number(row.get("Observation year"))
        if year is None:
            continue
        geo = _text(row.get("Geographic level")) or ""
        province = _text(row.get("Province"))
        if geo == "National" or not province:
            unit = "Cambodia"
            parent = ""
        elif geo == "Province":
            unit = canonical_unit(province)
            parent = "Cambodia"
        else:
            continue

        season = _normalize_season(_text(row.get("Season")))
        reported = _number(row.get("Reported yield"))
        harvested = _number(row.get("Harvested / productive / tapped area"))
        planted = _number(row.get("Planted area"))
        production = _number(row.get("Production"))
        unit_label = _text(row.get("Yield unit")) or "t/ha"
        record = {
            "country": "Cambodia",
            "unit": unit,
            "parent_unit": parent,
            "crop": crop or "",
            "season": season,
            "farming_system": "All producers",
            "year": int(year),
            "yield": reported,
            "yield_unit": unit_label,
            "planted_area": planted,
            "harvested_area": harvested,
            "production": production,
            "source": _text(row.get("Source file")) or "Cambodia source records",
        }
        record["yield"] = _resolved_yield(record, warnings, None)
        if record["yield"] is None:
            continue
        key = (record["unit"], record["crop"], record["season"], record["year"], record["farming_system"])
        previous = kept.get(key)
        if previous is None or _prefer(record, previous):
            kept[key] = record

    observations = sorted(kept.values(), key=lambda item: (item["crop"], item["season"], item["unit"], item["year"]))
    if skipped_boundary:
        warnings.append("Some rows were skipped.")
    if any(item["unit"] == "Tboung Khmum" for item in observations):
        warnings.append("Tboung Khmum was split from Kampong Cham. Do not join those provincial series without review.")
    return observations, warnings


def canonical_unit(name: str) -> str:
    cleaned = " ".join(str(name).split())
    return PROVINCE_ALIASES.get(cleaned, cleaned)


def _prefer(candidate: dict[str, Any], previous: dict[str, Any]) -> bool:
    if candidate.get("yield") and not previous.get("yield"):
        return True
    return False


def _resolved_yield(record: dict[str, Any], warnings: list[str], row_number: int | None) -> float | None:
    reported = record.get("yield")
    production = record.get("production")
    harvested = record.get("harvested_area")
    derived = None
    if production not in (None, 0) and harvested not in (None, 0):
        derived = float(production) / float(harvested)
    if reported not in (None, 0) and derived:
        if abs(float(reported) - derived) / max(abs(derived), 1e-9) > 0.02:
            label = f"Row {row_number}" if row_number else f"{record['unit']} {record['year']}"
            warnings.append(f"{label}: reported yield differs from production divided by area by more than 2%. The reported yield was kept.")
        return float(reported)
    if reported not in (None,):
        return None if reported is None else float(reported)
    return derived


def _catalog(observations: list[dict[str, Any]]) -> dict[str, Any]:
    crops = sorted({row["crop"] for row in observations})
    seasons = sorted({row["season"] for row in observations})
    units = sorted({row["unit"] for row in observations})
    systems = sorted({row["farming_system"] for row in observations})
    years = [row["year"] for row in observations]
    planted_complete = all(row.get("planted_area") not in (None, 0) and row.get("production") not in (None,) for row in observations)
    return {
        "crops": crops,
        "seasons": seasons,
        "units": units,
        "farming_systems": systems,
        "year_min": min(years),
        "year_max": max(years),
        "row_count": len(observations),
        "planted_basis_available": planted_complete,
    }


def _normalize_season(value: str | None) -> str:
    text = (value or "Annual").strip()
    lowered = text.lower()
    if lowered.startswith("wet"):
        return "Wet season"
    if lowered.startswith("dry"):
        return "Dry season"
    if lowered.startswith("annual"):
        return "Annual"
    return text


def _text(value: Any) -> str | None:
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    text = str(value).strip()
    if not text or text.lower() == "nan":
        return None
    return text


def _number(value: Any) -> float | None:
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    if isinstance(value, str):
        value = value.strip().replace(",", "")
        if not value:
            return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if pd.isna(number):
        return None
    return number
