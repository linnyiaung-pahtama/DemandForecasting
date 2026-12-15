"""The statistical baseline: models compete on the last months held back; the winner forecasts ahead (a port of the
coworker's lib/forecast.js)."""
import math

import pytest

from app.forecast import error_metrics, forecast_series, holt, seasonal_naive, ses


def test_ses_and_holt_follow_their_formulas():
    s = ses([10, 20, 30], 0.5)
    assert s.fitted == [10, 10, 15] and s.forecast(2) == [22.5, 22.5]
    up = holt([0, 3, 6, 9, 12, 15], 0.5, 0.2).forecast(3)
    assert up[0] > 15 and up[0] < up[1] < up[2]  # a rising trend keeps rising (damped)
    assert holt([1, 2, 3], 0.5, 0.2) is None  # needs 4 months


def test_seasonal_naive_repeats_the_last_year():
    y = list(range(1, 13)) + list(range(1, 13))
    assert seasonal_naive(y).forecast(14) == list(range(1, 13)) + [1, 2]
    assert seasonal_naive(y[:11]) is None


def test_error_metrics():
    m = error_metrics([10, 10], [12, 6])
    assert m["wmape"] == pytest.approx(0.3) and m["bias"] == pytest.approx(-0.1)
    assert error_metrics([0, 0], [0, 0])["wmape"] == 0 and error_metrics([0, 0], [1, 0])["wmape"] == 1


def test_a_flat_series_is_forecast_flat():
    r = forecast_series([50.0] * 12, horizon=12)
    assert all(v == pytest.approx(50) for v in r.forecast) and r.accuracy == pytest.approx(1)
    assert r.leaderboard[0].wmape == pytest.approx(0)


def test_a_seasonal_series_is_won_by_a_seasonal_model():
    year = [10, 12, 15, 30, 60, 80, 60, 30, 15, 12, 10, 10]
    r = forecast_series(year * 3, horizon=12)
    assert r.model in ("SNAIVE", "HW")
    assert r.forecast[5] > 3 * r.forecast[0]  # the peak comes back


def test_intermittent_demand_brings_croston_in():
    y = [0, 0, 6, 0, 0, 0, 5, 0, 0, 7, 0, 0]
    names = {b.name for b in forecast_series(y).leaderboard}
    assert "CROSTON" in names and "HW" not in names  # too short for Holt-Winters


def test_no_demand():
    r = forecast_series([0.0] * 8, horizon=3)
    assert r.model == "NONE" and r.forecast == [0, 0, 0] and r.accuracy is None


def test_forecasts_are_never_negative():
    r = forecast_series([100, 80, 60, 40, 20, 5, 0, 0], horizon=6)
    assert all(v >= 0 and not math.isnan(v) for v in r.forecast)
