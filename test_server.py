import unittest

from server import parse_extended_ranges, parse_wind_periods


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


if __name__ == "__main__":
    unittest.main()
