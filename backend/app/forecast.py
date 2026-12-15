"""The statistical baseline: several models compete on the last months of a sales series held back; the winner is
fitted on the whole series and forecasts ahead. A port of the coworker's app (DemandForecastPro lib/forecast.js),
same models, parameter grids and holdout."""
from collections.abc import Callable
from dataclasses import dataclass, field
from statistics import mean, stdev

SEASON = 12


@dataclass
class Model:
    fitted: list[float]
    forecast: Callable[[int], list[float]]


def moving_average(y: list[float], k: int = 3) -> Model:
    fitted = [y[0] if i < 1 else mean(y[max(0, i - k):i]) for i in range(len(y))]
    level = mean(y[-k:])
    return Model(fitted, lambda h: [level] * h)


def seasonal_naive(y: list[float]) -> Model | None:
    if len(y) < SEASON:
        return None
    fitted = [v if i < SEASON else y[i - SEASON] for i, v in enumerate(y)]
    last = y[-SEASON:]
    return Model(fitted, lambda h: [last[i % SEASON] for i in range(h)])


def ses(y: list[float], alpha: float) -> Model:
    level = y[0]
    fitted = []
    for v in y:
        fitted.append(level)
        level = alpha * v + (1 - alpha) * level
    return Model(fitted, lambda h: [level] * h)


def holt(y: list[float], alpha: float, beta: float, phi: float = 0.92) -> Model | None:
    """Holt's damped trend."""
    if len(y) < 4:
        return None
    level, trend = y[0], (y[3] - y[0]) / 3
    fitted = []
    for v in y:
        fitted.append(level + phi * trend)
        prev = level
        level = alpha * v + (1 - alpha) * (level + phi * trend)
        trend = beta * (level - prev) + (1 - beta) * phi * trend

    def forecast(h: int) -> list[float]:
        out, damp = [], 0.0
        for i in range(1, h + 1):
            damp += phi ** i
            out.append(level + damp * trend)
        return out
    return Model(fitted, forecast)


def holt_winters(y: list[float], alpha: float, beta: float, gamma: float) -> Model | None:
    """Additive Holt-Winters with a 12-month season."""
    m = SEASON
    if len(y) < m + 6:
        return None
    first = mean(y[:m])
    second = mean(y[m:2 * m]) if len(y) >= 2 * m else mean(y[m:])
    level = first
    trend = (second - first) / (m if len(y) >= 2 * m else (m + len(y) - m) / 2)
    season = [v - first for v in y[:m]]
    fitted = []
    for i, v in enumerate(y):
        si = season[i % m]
        fitted.append(level + trend + si)
        prev = level
        level = alpha * (v - si) + (1 - alpha) * (level + trend)
        trend = beta * (level - prev) + (1 - beta) * trend
        season[i % m] = gamma * (v - level) + (1 - gamma) * si
    n = len(y)
    return Model(fitted, lambda h: [level + (k + 1) * trend * 0.85 + season[(n + k) % m] for k in range(h)])


def croston(y: list[float], alpha: float = 0.15) -> Model | None:
    """Croston with the Syntetos-Boylan approximation, for intermittent demand."""
    nonzero = [(v, i) for i, v in enumerate(y) if v > 0]
    if len(nonzero) < 2:
        return None
    size, interval, since = nonzero[0][0], nonzero[0][1] + 1, 1
    fitted = []
    for v in y:
        fitted.append((1 - alpha / 2) * size / interval)
        if v > 0:
            size = alpha * v + (1 - alpha) * size
            interval = alpha * since + (1 - alpha) * interval
            since = 1
        else:
            since += 1
    f = (1 - alpha / 2) * size / interval
    return Model(fitted, lambda h: [f] * h)


GRID = [0.1, 0.3, 0.5, 0.7]
LABELS = {"MA3": "Moving average (3)", "SNAIVE": "Seasonal naive", "SES": "Exponential smoothing",
          "HOLT": "Holt damped trend", "HW": "Holt-Winters seasonal", "CROSTON": "Croston SBA (intermittent)",
          "NONE": "No demand"}


def _sse(y: list[float], fitted: list[float]) -> float:
    return sum((y[i] - fitted[i]) ** 2 for i in range(1, len(y)))


def _best(y: list[float], models: list[Model | None]) -> Model | None:
    """The parameters with the least one-step error in the series itself."""
    found = [m for m in models if m is not None]
    return min(found, key=lambda m: _sse(y, m.fitted)) if found else None


def candidates(y: list[float]) -> dict[str, Model]:
    out: dict[str, Model | None] = {
        "MA3": moving_average(y, 3),
        "SNAIVE": seasonal_naive(y),
        "SES": _best(y, [ses(y, a) for a in GRID]),
        "HOLT": _best(y, [holt(y, a, b) for a in GRID for b in (0.05, 0.2)]),
        "HW": _best(y, [holt_winters(y, a, 0.05, g) for a in (0.2, 0.4) for g in (0.1, 0.3)]),
    }
    if sum(1 for v in y if v == 0) / len(y) > 0.25:
        out["CROSTON"] = croston(y)
    return {k: m for k, m in out.items() if m is not None}


def error_metrics(actual: list[float], fc: list[float]) -> dict:
    abs_err = [abs(a - f) for a, f in zip(actual, fc)]
    total = sum(actual)
    wmape = sum(abs_err) / total if total > 0 else (1.0 if sum(fc) > 0 else 0.0)
    bias = (sum(fc) - total) / total if total > 0 else 0.0
    return {"wmape": wmape, "bias": bias}


@dataclass
class Score:
    name: str
    label: str
    wmape: float
    bias: float


@dataclass
class SeriesForecast:
    model: str
    label: str
    forecast: list[float]
    accuracy: float | None  # 1 - WMAPE of the winning model on the months held back
    leaderboard: list[Score] = field(default_factory=list)


def forecast_series(y: list[float], horizon: int = 12) -> SeriesForecast:
    """Hold back the last 1-3 months, score every model on them, fit the best on the whole series and forecast."""
    y = [float(v) for v in y]
    if sum(y) == 0:
        return SeriesForecast("NONE", LABELS["NONE"], [0.0] * horizon, None)
    hold = min(3, max(1, len(y) // 6))
    train, test = y[:-hold], y[-hold:]
    board = []
    for name, model in candidates(train).items():
        fc = [max(0.0, v) for v in model.forecast(hold)]
        m = error_metrics(test, fc)
        board.append(Score(name, LABELS[name], m["wmape"], m["bias"]))
    board.sort(key=lambda s: s.wmape)
    full = candidates(y)
    name = board[0].name if board and board[0].name in full else "SES"
    win = full[name]
    score = next((s for s in board if s.name == name), None)
    return SeriesForecast(name, LABELS[name], [max(0.0, v) for v in win.forecast(horizon)],
                          None if score is None else max(0.0, 1 - score.wmape), board)


def coefficient_of_variation(y: list[float]) -> float | None:
    m = mean(y) if y else 0
    return stdev(y) / m if len(y) >= 2 and m > 0 else None
