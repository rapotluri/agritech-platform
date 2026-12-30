"""Ingestion tests use synthetic rows only."""

import io
import os
import sys
import unittest

import pandas as pd

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from services.yield_insurance.export import pricing_workbook
from services.yield_insurance.ingestion import parse_upload, template_csv
from services.yield_insurance.pricing import price_portfolio


class IngestionTests(unittest.TestCase):
    def test_template_round_trip(self):
        parsed = parse_upload("yield_history_template.csv", template_csv().encode("utf-8"))
        self.assertEqual(parsed["source_format"], "template")
        self.assertEqual(parsed["observations"][0]["unit"], "Example Province")
        self.assertEqual(parsed["catalog"]["row_count"], 1)

    def test_derives_yield_and_flags_mismatch(self):
        csv_text = (
            "country,unit,parent_unit,crop,season,farming_system,year,yield,yield_unit,planted_area,harvested_area,production,source\n"
            "Testland,North,,Maize,Annual,All producers,2019,,t/ha,100,90,270,synthetic\n"
            "Testland,North,,Maize,Annual,All producers,2020,4.0,t/ha,100,90,270,synthetic\n"
        )
        parsed = parse_upload("history.csv", csv_text.encode("utf-8"))
        self.assertAlmostEqual(parsed["observations"][0]["yield"], 3.0)
        self.assertTrue(any("more than 2%" in warning for warning in parsed["warnings"]))

    def test_cambodia_importer_maps_aliases_and_skips_targets(self):
        records = pd.DataFrame(
            [
                {
                    "Category (measure)": "Yield and production",
                    "Reporting status (as printed)": "Actual",
                    "Crop (normalised)": "Paddy rice",
                    "Subtype / variety": None,
                    "Season": "Wet season",
                    "Observation year": 2019,
                    "Geographic level": "Province",
                    "Province": "Mondulkiri",
                    "Producer group": "All producers",
                    "Planted area": 100,
                    "Harvested / productive / tapped area": 95,
                    "Production": 285,
                    "Reported yield": 3.0,
                    "Yield unit": "t/ha",
                    "Source file": "synthetic.pdf",
                },
                {
                    "Category (measure)": "Target (plan)",
                    "Reporting status (as printed)": "Target (plan)",
                    "Crop (normalised)": "Paddy rice",
                    "Subtype / variety": None,
                    "Season": "Wet season",
                    "Observation year": 2019,
                    "Geographic level": "Province",
                    "Province": "Mondulkiri",
                    "Producer group": "All producers",
                    "Planted area": 100,
                    "Harvested / productive / tapped area": 100,
                    "Production": 400,
                    "Reported yield": 4.0,
                    "Yield unit": "t/ha",
                    "Source file": "synthetic.pdf",
                },
            ]
        )
        buffer = io.BytesIO()
        with pd.ExcelWriter(buffer, engine="openpyxl") as writer:
            pd.DataFrame([["Source records"]]).to_excel(writer, sheet_name="Source Records", index=False, header=False)
            records.to_excel(writer, sheet_name="Source Records", index=False, startrow=3)
        parsed = parse_upload("cambodia.xlsx", buffer.getvalue())
        self.assertEqual(parsed["source_format"], "cambodia_source_records")
        self.assertEqual(len(parsed["observations"]), 1)
        self.assertEqual(parsed["observations"][0]["unit"], "Mondul Kiri")

    def test_portfolio_and_export(self):
        observations = []
        for year, value in zip(range(2005, 2015), [2.4, 2.1, 2.6, 1.7, 2.2, 2.3, 1.5, 2.0, 2.1, 1.6]):
            observations.append({
                "unit": "North",
                "parent_unit": "Testland",
                "crop": "Rice",
                "season": "Wet season",
                "farming_system": "All producers",
                "year": year,
                "yield": value,
            })
        portfolio = price_portfolio({
            "observations": observations,
            "crop": "Rice",
            "season": "Wet season",
            "units": ["North"],
            "sum_insured": 500,
            "coverage_levels": [0.7, 0.8, 0.9],
        })
        self.assertEqual(len(portfolio["units"][0]["options"]), 3)
        content = pricing_workbook(portfolio)
        self.assertGreater(len(content), 100)


if __name__ == "__main__":
    unittest.main()
