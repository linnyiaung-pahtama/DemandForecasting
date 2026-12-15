"""Forecast intelligence (from the coworker's app, lib/analytics.js `accuracy` and the statistical baseline):

- sales history: monthly cartons per SKU and city, gathered from every plan's sales file (and, later, imports);
- accuracy: each month's plan's forecast scored against the sales that came later, by lag, month and principal;
- baseline: a statistical forecast from the history beside a plan's forecast, to show where they disagree.

A key is (SAP code, city), the city "" for plans saved before the city split."""
from collections import defaultdict
from dataclasses import dataclass

from pydantic import BaseModel

from app.forecast import forecast_series
from app.models import ActualSales, ParsedInput
from app.months import _index, prev_months

Key = tuple[str, str]
History = dict[Key, dict[str, float]]

HISTORY_MONTHS = 24  # the baseline looks back this far
MIN_HISTORY = 6  # months of history a baseline needs
REVIEW_GAP = 0.35  # a forecast this far from the baseline is worth a second look
WORST = 30


def history_from_actual(actual: ActualSales) -> History:
    """The complete months of a plan's sales file, per SKU and city."""
    months = set(actual.months)
    by_city = actual.city_cartons if actual.city_cartons is not None else {"": actual.cartons}
    out: History = {}
    for city, codes in by_city.items():
        for code, values in codes.items():
            kept = {m: v for m, v in values.items() if m in months and v is not None}
            if kept:
                out[(code, city)] = kept
    return out


def forecast_snapshot(parsed: ParsedInput) -> History:
    """A plan's forecast per SKU and city, from its MTD month on."""
    out: History = {}
    for sku in parsed.skus:
        cities = {c: ci.forecast for c, ci in sku.cities.items()} if sku.cities else {"": sku.forecast}
        for city, fc in cities.items():
            out[(sku.sap_code, city)] = {m: v for m, v in fc.items() if m >= parsed.mtd_month and v is not None}
    return out


def covered_months(history: History) -> dict[bool, set[str]]:
    """The months the history covers, apart for keys split by region (True) and combined (False). A key with no
    figure in a covered month sold nothing then; outside the covered months its sales aren't known."""
    out: dict[bool, set[str]] = {True: set(), False: set()}
    for (_, city), values in history.items():
        out[city != ""].update(values)
    return out


def plans_to_score(runs: list[tuple[int, str, str, str | None]]) -> list[int]:
    """One plan per MTD month, from (id, mtd month, created at, submitted at): the submitted one, else the latest.
    Plans made again in the same month would otherwise count the same forecast twice."""
    best: dict[str, tuple[bool, str, int]] = {}
    for run_id, mtd, created, submitted in runs:
        rank = (submitted is not None, created, run_id)
        if mtd not in best or rank > best[mtd]:
            best[mtd] = rank
    return [best[m][2] for m in sorted(best)]


@dataclass
class PlanSnapshot:
    mtd_month: str
    parsed: ParsedInput


class AccuracyBucket(BaseModel):
    key: str  # a lag ("0" = the plan's own month), a month or a principal
    accuracy: float | None  # 1 - WMAPE, at least 0
    bias: float | None  # forecast / actual - 1
    points: int
    forecast: float
    actual: float


class Miss(BaseModel):
    sap_code: str
    city: str | None
    description: str
    supplier: str
    forecast: float
    actual: float
    wmape: float | None  # None when nothing was sold
    bias: float | None


class Accuracy(BaseModel):
    plans: int  # plans scored (one per month)
    points: int  # SKU-city-months scored
    accuracy: float | None
    bias: float | None
    by_lag: list[AccuracyBucket]
    by_month: list[AccuracyBucket]
    by_principal: list[AccuracyBucket]
    worst: list[Miss]  # the most cartons missed


class _Sum:
    def __init__(self):
        self.abs = self.actual = self.forecast = 0.0
        self.n = 0

    def add(self, f: float, a: float):
        self.abs += abs(f - a)
        self.actual += a
        self.forecast += f
        self.n += 1

    def bucket(self, key: str) -> AccuracyBucket:
        return AccuracyBucket(key=key, accuracy=max(0.0, 1 - self.abs / self.actual) if self.actual else None,
                              bias=self.forecast / self.actual - 1 if self.actual else None, points=self.n,
                              forecast=self.forecast, actual=self.actual)


def forecast_accuracy(plans: list[PlanSnapshot], history: History) -> Accuracy:
    total, by_lag, by_month, by_principal = _Sum(), defaultdict(_Sum), defaultdict(_Sum), defaultdict(_Sum)
    per_key: dict[Key, _Sum] = defaultdict(_Sum)
    names: dict[Key, tuple[str, str]] = {}
    covered = covered_months(history)
    for plan in plans:
        suppliers = {s.sap_code: (s.description, s.supplier) for s in plan.parsed.skus}
        for key, months in forecast_snapshot(plan.parsed).items():
            sold = history.get(key, {})
            for m, f in months.items():
                if m not in covered[key[1] != ""]:
                    continue
                a = sold.get(m, 0.0)
                lag = _index(m) - _index(plan.mtd_month)
                names[key] = suppliers[key[0]]
                for s in (total, by_lag[lag], by_month[m], by_principal[suppliers[key[0]][1]], per_key[key]):
                    s.add(f, a)
    worst = sorted(((k, s) for k, s in per_key.items() if s.abs > 0), key=lambda ks: -ks[1].abs)[:WORST]
    overall = total.bucket("all")
    return Accuracy(
        plans=len(plans), points=total.n, accuracy=overall.accuracy, bias=overall.bias,
        by_lag=[by_lag[k].bucket(str(k)) for k in sorted(by_lag)],
        by_month=[by_month[k].bucket(k) for k in sorted(by_month)],
        by_principal=sorted((s.bucket(k) for k, s in by_principal.items()), key=lambda b: -b.actual),
        worst=[Miss(sap_code=k[0], city=k[1] or None, description=names[k][0], supplier=names[k][1],
                    forecast=s.forecast, actual=s.actual, wmape=s.abs / s.actual if s.actual else None,
                    bias=s.forecast / s.actual - 1 if s.actual else None)
               for k, s in worst])


class BaselineRow(BaseModel):
    sap_code: str
    city: str | None
    description: str
    supplier: str
    planner_3m: float  # the plan's forecast for its first 3 forecast months
    stat_3m: float  # the statistical forecast for the same months
    gap: float  # planner / statistical - 1
    model: str
    label: str
    accuracy: float | None  # the winning model's accuracy on the months held back
    history_months: int


class Baseline(BaseModel):
    history_months: int  # the latest unbroken run of covered months before the plan's MTD month
    months: list[str]  # the 3 forecast months compared
    stat_accuracy: float | None  # the winning models' accuracy, weighted by each row's sales
    models: dict[str, int]  # winning model -> rows
    rows: list[BaselineRow]  # biggest disagreement (in cartons) first


def baseline(parsed: ParsedInput, history: History, forecast_months: list[str]) -> Baseline:
    """The statistical forecast beside the plan's for each SKU and city with at least 6 months of history."""
    window = prev_months(parsed.mtd_month, HISTORY_MONTHS)
    months = forecast_months[:3]
    split = any(sku.cities for sku in parsed.skus)
    covered = covered_months(history)[split]
    run = 0  # a gap in the history (no plan or import covered a month) ends the series: its sales aren't known
    while run < len(window) and window[-1 - run] in covered:
        run += 1
    window = window[len(window) - run:]
    rows, models, weighted, weight = [], defaultdict(int), 0.0, 0.0
    snapshot = forecast_snapshot(parsed)
    names = {s.sap_code: (s.description, s.supplier) for s in parsed.skus}
    for key, fc in snapshot.items():
        sold = history.get(key, {})
        first = next((i for i, m in enumerate(window) if m in sold), None)  # from its first sale
        if first is None:
            continue
        y = [sold.get(m, 0.0) for m in window[first:]]
        if len(y) < MIN_HISTORY or not any(y):
            continue
        horizon = max(_index(m) for m in months) - _index(parsed.mtd_month) + 1 if months else 1
        stat = forecast_series(y, horizon)
        planner = sum(fc.get(m, 0) or 0 for m in months)
        stat3 = sum(stat.forecast[_index(m) - _index(parsed.mtd_month)] for m in months
                    if _index(m) >= _index(parsed.mtd_month))
        gap = planner / stat3 - 1 if stat3 > 0 else (1.0 if planner > 0 else 0.0)
        rows.append(BaselineRow(sap_code=key[0], city=key[1] or None, description=names[key[0]][0],
                                supplier=names[key[0]][1], planner_3m=planner, stat_3m=stat3, gap=gap,
                                model=stat.model, label=stat.label, accuracy=stat.accuracy, history_months=len(y)))
        models[stat.label] += 1
        if stat.accuracy is not None:
            volume = sum(y[-12:])
            weighted += stat.accuracy * volume
            weight += volume
    rows.sort(key=lambda r: -abs(r.planner_3m - r.stat_3m))
    return Baseline(history_months=run, months=months, stat_accuracy=weighted / weight if weight else None,
                    models=dict(models), rows=rows)
