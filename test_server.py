import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from datetime import date
from unittest.mock import patch

import server
from server import parse_extended_ranges, parse_forecast, parse_wind_periods


class ParseWindPeriodsTests(unittest.TestCase):
    def test_includes_light_periods_with_their_time_labels(self):
        periods = parse_wind_periods(
            "Wind southerly inflow 10 to 15 knots diminishing to light "
            "early this evening then becoming northerly outflow 5 to 15 "
            "late overnight. Wind becoming light near noon Saturday."
        )

        self.assertEqual(
            periods,
            [
                {"label": "Today", "direction": "S", "low": 10, "high": 15},
                {"label": "Early this evening", "direction": "S", "low": 0, "high": 2},
                {"label": "Late overnight", "direction": "N", "low": 5, "high": 15},
                {"label": "Near noon Saturday", "direction": "N", "low": 0, "high": 2},
            ],
        )

    def test_extended_becoming_light_is_also_zero_to_two_knots(self):
        periods = parse_extended_ranges(
            "Wind northerly outflow 5 to 15 knots becoming light near noon."
        )

        self.assertEqual(
            (periods[-1]["low"], periods[-1]["high"]),
            (0, 2),
        )

    def test_reviewed_correction_assigns_wind_range_to_selected_slots(self):
        periods = parse_wind_periods(
            "Wind northerly outflow 10 to 20 knots near noon Tuesday.",
            correction_rules=[{
                "matchText": "near noon Tuesday",
                "direction": "N",
                "low": 10,
                "high": 20,
                "targets": [{"dayOffset": 1, "slots": ["noon", "afternoon"]}],
            }],
            issue_date=date(2026, 12, 21),
        )

        self.assertEqual(
            periods,
            [
                {"label": "Tuesday noon", "direction": "N", "low": 10, "high": 20},
                {"label": "Tuesday afternoon", "direction": "N", "low": 10, "high": 20},
            ],
        )

    def test_reviewed_correction_requires_issue_date(self):
        with self.assertRaisesRegex(ValueError, "valid forecast issue date"):
            parse_wind_periods(
                "Wind southerly inflow 10 to 20 knots near noon.",
                correction_rules=[{
                    "matchText": "near noon",
                    "direction": "S",
                    "low": 10,
                    "high": 20,
                    "targets": [{"dayOffset": 0, "slots": ["noon"]}],
                }],
            )

    def test_reviewed_correction_resolves_weekday_against_issue_date(self):
        periods = parse_wind_periods(
            "Wind northerly outflow 10 to 20 knots near noon Tuesday.",
            correction_rules=[{
                "matchText": "near noon Tuesday",
                "direction": "N",
                "low": 10,
                "high": 20,
                "targets": [{"dayOfWeek": "Tuesday", "slots": ["noon"]}],
            }],
            issue_date=date(2026, 12, 23),
        )

        self.assertEqual(periods[0]["label"], "Tuesday noon")

    def test_parse_forecast_applies_reviewed_corrections(self):
        page = """
        <h2>Winds</h2>
        <p class="text-info">Issued 8:30 AM PCT 21 December 2026</p>
        <p class="textSummary">Wind northerly outflow 10 to 20 knots near noon Tuesday.</p>
        <h2>Extended Forecast</h2>
        """
        data = parse_forecast(page, correction_rules=[{
            "matchText": "near noon Tuesday",
            "direction": "N",
            "low": 10,
            "high": 20,
            "targets": [{"dayOffset": 1, "slots": ["noon"]}],
        }])

        self.assertEqual(
            data["periods"],
            [{"label": "Tuesday noon", "direction": "N", "low": 10, "high": 20}],
        )

    def test_loads_reviewed_correction_json(self):
        payload = {
            "schemaVersion": 1,
            "sourceIssueDate": "2026-12-21",
            "rules": [{
                "matchText": "near noon Tuesday",
                "direction": "N",
                "low": 10,
                "high": 20,
                "targets": [{"dayOfWeek": "tuesday", "slots": ["noon"]}],
            }],
        }
        with TemporaryDirectory() as temporary_directory:
            path = Path(temporary_directory) / "corrections.json"
            path.write_text(json.dumps(payload), encoding="utf-8")
            with patch.object(server, "FORECAST_CORRECTIONS_PATH", path):
                rules = server.load_forecast_corrections()

        self.assertEqual(rules[0]["targets"], [{"dayOfWeek": "Tuesday", "slots": ["noon"]}])


if __name__ == "__main__":
    unittest.main()
