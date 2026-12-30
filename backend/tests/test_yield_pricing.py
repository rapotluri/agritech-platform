"""Unit tests for area-yield pricing."""

import math
import os
import sys
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from services.yield_insurance.contract import payout_rate
from services.yield_insurance.pricing import PricingAssumptions, burn_cost_preset, price_series
from services.yield_insurance.validation import assess_series


EXAMPLE_YEARS = list(range(2005, 2015))
EXAMPLE_YIELDS = [2555, 2120, 2765, 1589, 2010, 2309, 1290, 2022, 2135, 1469]


class PayoutTests(unittest.TestCase):
    def test_payout_math(self):
        self.assertEqual(payout_rate(2000, 1800, 0), 0.0)
        self.assertEqual(payout_rate(1800, 1800, 0), 0.0)
        self.assertAlmostEqual(payout_rate(900, 1800, 0), 0.5)
        self.assertEqual(payout_rate(0, 1800, 0), 1.0)
        self.assertEqual(payout_rate(500, 1800, 600), 1.0)
        self.assertAlmostEqual(payout_rate(1200, 1800, 600), 0.5)

    def test_missing_years_are_excluded(self):
        quality = assess_series([2001, 2002, 2003], [1.2, None, 1.4])
        self.assertEqual(quality.years, [2001, 2003])
        self.assertTrue(any(flag["code"] == "missing" for flag in quality.flags))

    def test_zero_requires_confirmation(self):
        quality = assess_series(list(range(2001, 2011)), [1.0] * 9 + [0.0])
        self.assertEqual(len(quality.years), 9)
        confirmed = assess_series(list(range(2001, 2011)), [1.0] * 9 + [0.0], zero_confirmed=True)
        self.assertEqual(confirmed.years[-1], 2010)
        self.assertEqual(confirmed.yields[-1], 0.0)

    def test_exclusion_requires_reason(self):
        with self.assertRaises(ValueError):
            assess_series([2001, 2002], [1.0, 1.1], excluded_years={2001: ""})


class PricingTests(unittest.TestCase):
    def test_burn_cost_preset_matches_example(self):
        result = price_series(
            EXAMPLE_YEARS,
            EXAMPLE_YIELDS,
            coverage=0.9,
            exit_level=0.0,
            sum_insured=500,
            assumptions=burn_cost_preset(),
        )
        self.assertEqual(result["status"], "priced")
        self.assertAlmostEqual(result["expected_yield"], 2026.4, places=4)
        self.assertAlmostEqual(result["trigger_yield"], 1823.76, places=2)
        self.assertAlmostEqual(result["burn_cost"], 0.061591437469842546, places=6)
        self.assertAlmostEqual(result["gross_premium_rate"], result["burn_cost"], places=9)
        self.assertFalse(result["trend"]["applied"])

    def test_default_premium_build_up(self):
        result = price_series(
            EXAMPLE_YEARS,
            EXAMPLE_YIELDS,
            coverage=0.9,
            sum_insured=500,
            assumptions=PricingAssumptions(),
        )
        self.assertAlmostEqual(result["burn_cost"], 0.06159, places=4)
        self.assertAlmostEqual(result["modeled_loss"], 0.05624, places=4)
        self.assertAlmostEqual(result["pure_premium"], 0.05891, places=4)
        self.assertAlmostEqual(result["gross_premium_rate"], 0.12082, places=4)
        self.assertAlmostEqual(result["premium_per_area"], 60.41, places=1)
        self.assertFalse(result["trend"]["applied"])

    def test_short_series_is_not_priced(self):
        result = price_series(
            list(range(2018, 2024)),
            [2.1, 2.2, 2.0, 2.3, 2.15, 2.05],
            coverage=0.8,
            sum_insured=400,
        )
        self.assertEqual(result["status"], "insufficient_data")

    def test_premium_rises_with_coverage(self):
        rates = []
        for coverage in (0.7, 0.8, 0.9):
            result = price_series(
                EXAMPLE_YEARS,
                EXAMPLE_YIELDS,
                coverage=coverage,
                sum_insured=500,
            )
            rates.append(result["gross_premium_rate"])
        self.assertLess(rates[0], rates[1])
        self.assertLess(rates[1], rates[2])

    def test_minimum_rate_binds_on_stable_series(self):
        years = list(range(2000, 2022))
        yields = [3.0 + 0.001 * i for i in range(len(years))]
        result = price_series(years, yields, coverage=0.7, sum_insured=100)
        self.assertTrue(result["minimum_rate_binding"])
        self.assertGreaterEqual(result["technical_premium"], 0.01)

    def test_credibility_uses_peers_when_enough_exist(self):
        years = list(range(2010, 2020))
        base = [2.0, 2.1, 1.9, 2.2, 2.05, 1.8, 2.15, 2.0, 2.3, 1.95]
        peers = []
        for shift in range(6):
            peers.append((years, [value + 0.01 * shift for value in base]))
        alone = price_series(years, base, coverage=0.85, sum_insured=100)
        pooled = price_series(years, base, coverage=0.85, sum_insured=100, peer_series=peers)
        self.assertEqual(alone["credibility"], 1.0)
        self.assertLess(pooled["credibility"], 1.0)
        self.assertTrue(math.isfinite(pooled["gross_premium_rate"]))

    def test_gaps_do_not_break_trend_fit(self):
        years = [2004, 2005, 2006, 2008, 2009, 2011, 2012, 2014, 2015, 2016, 2018, 2020]
        yields = [1.7 + 0.06 * (year - 2004) for year in years]
        result = price_series(years, yields, coverage=0.9, sum_insured=100)
        self.assertEqual(result["status"], "priced")
        self.assertTrue(result["trend"]["significant"])
        self.assertEqual(result["n"], len(years))


if __name__ == "__main__":
    unittest.main()
