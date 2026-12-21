"""Weekly actual sales laid on a plan: the row's stock follows them and its later orders are worked out again."""
from datetime import date

import pytest

from app.actuals import check_actuals, stale_actuals, updated_plan, week_label
from app.holding import _attach_order_plan, weekly_order_plan
from app.models import ActualChange, ActualWeek, HoldingPlan, OrderEdit, SkuResult, SkuStatus, WeekActual
from app.months import next_months

MONTHS = next_months("2026-11", 12)   # Dec 2026 .. Nov 2027
PD = date(2026, 12, 1)
TODAY = date(2026, 12, 21)


def _weekly_row() -> SkuResult:
    """As _row, but ordering every week: orders on 1, 8, 15 Dec."""
    r = _row()
    r.order_cycle_weeks = 1
    _attach_order_plan(r, MONTHS, PD, 1)
    return r


@pytest.mark.parametrize("submitted", [False, True])
def test_a_later_week_keeps_the_orders_earlier_actuals_gave(submitted):
    """Adding W2 at its forecast must not put back the 8 Dec order W1's actual of 0 took away (finding 1)."""
    plan = _plan(_weekly_row())
    stored = _orders(plan)
    w1 = _orders(updated_plan(plan, [], [A(date(2026, 12, 1), 0)], submitted))
    assert w1[date(2026, 12, 8)] < stored[date(2026, 12, 8)]
    both = _orders(updated_plan(plan, [], [A(date(2026, 12, 1), 0), A(date(2026, 12, 8), 7)], submitted))
    assert both[date(2026, 12, 8)] == w1[date(2026, 12, 8)]
    assert both[date(2026, 12, 15)] == w1[date(2026, 12, 15)]


def test_a_cleared_actual_does_not_stay_in_a_record_submitted_with_it():
    """A plan submitted with W1 stores its actual_weeks; once W1 is cleared the row must show none (finding 2)."""
    record = updated_plan(_plan(), [], [A(date(2026, 12, 1), 0)], False)
    assert record.skus[0].actual_weeks
    assert updated_plan(record, [], [], True).skus[0].actual_weeks is None
    other = A(date(2026, 12, 1), 1, code="2")
    two = updated_plan(_plan(_row(), _row(code="2")), [], [A(date(2026, 12, 1), 0)], False)
    assert updated_plan(two, [], [other], True).skus[0].actual_weeks is None


def _row(sellable=0.0, lead=0, plan_date=PD, city="YGN", code="1", holding=30.0) -> SkuResult:
    """Flat demand of 31 ctn a month (1 a day in Dec), buffer 31, MOQ 0, ordering every 2 weeks."""
    r = SkuResult(sap_code=code, supplier="A", description="x", packing_size=None, lead_time_days=lead, moq=0,
                  sellable=sellable, sit=0, available=sellable, demand_values=[], valid_count=3, avg_sales=31,
                  buffer=None if holding is None else 31.0, holding_days=holding,
                  target=None if holding is None else 31.0, required=None, order_qty=None, moq_applied=False,
                  stock_cover_months=None, next_calc_date=None, status=SkuStatus.TO_ORDER, zero_forecast=False,
                  city=city, sit_arrivals=[])
    _attach_order_plan(r, MONTHS, plan_date, 2)
    return r


def _plan(*rows: SkuResult, plan_date=PD) -> HoldingPlan:
    rows = rows or (_row(),)
    return HoldingPlan(plan_date=plan_date, actual_months=[], forecast_months=[], plan_months=MONTHS,
                       skus=list(rows), settings_used=[], blocked_suppliers=[],
                       counts={"TO_ORDER": len(rows), "NO_ORDER_NEEDED": 0, "HOLDING_NOT_SET": 0,
                               "NO_DEMAND_DATA": 0, "ZERO_FORECAST": 0},
                       plan_counts={"TO_ORDER": len(rows), "NO_ORDER_NEEDED": 0, "HOLDING_NOT_SET": 0,
                                    "NO_DEMAND_DATA": 0, "ZERO_FORECAST": 0})


def _orders(plan: HoldingPlan, i=0) -> dict[date, int]:
    return {o.date: o.qty for m in plan.skus[i].order_plan for o in m.orders}


def A(day, cartons, code="1", city="YGN") -> WeekActual:
    return WeekActual(sap_code=code, city=city, week=day, cartons=cartons)


def C(day, cartons, code="1", city="YGN") -> ActualChange:
    return ActualChange(sap_code=code, city=city, week=day, cartons=cartons)


def test_the_row_as_built_orders_45_then_14():
    assert _orders(_plan())[date(2026, 12, 1)] == 45 and _orders(_plan())[date(2026, 12, 15)] == 14


def test_week_label_names_the_week_of_the_month():
    assert week_label(date(2026, 12, 1)) == "Dec W1" and week_label(date(2026, 12, 29)) == "Dec W5"


def test_an_actual_below_the_forecast_lowers_the_next_order_by_the_difference():
    plan = _plan()
    out = updated_plan(plan, [], [A(date(2026, 12, 1), 0)], False)
    orders = _orders(out)
    assert orders[date(2026, 12, 1)] == 45            # on or before the last actual week: kept
    assert orders[date(2026, 12, 15)] == 14 - 7       # W1 forecast 7, actual 0: 7 more in stock
    assert out.skus[0].actual_weeks == [ActualWeek(start=date(2026, 12, 1), end=date(2026, 12, 7), cartons=0,
                                                   forecast=7)]
    assert plan.skus[0].actual_weeks is None          # the plan given is left as it was
    assert out.skus[0].plan_order_qty == 45


def test_no_actuals_gives_the_stored_plan_back_exactly():
    plan = _plan()
    assert updated_plan(plan, [], [], False) == plan


def test_clearing_the_last_actual_restores_the_stored_orders():
    plan = _plan()
    current, _ = check_actuals(plan, [], [], [C(date(2026, 12, 3), 2)], TODAY, False)
    cleared, log = check_actuals(plan, [], current, [C(date(2026, 12, 3), None)], TODAY, False)
    assert cleared == [] and log == ["1 Yangon · Dec W1: cleared (forecast 7)"]
    assert updated_plan(plan, [], cleared, False) == plan


def test_audit_text_for_entered_and_changed():
    plan = _plan()
    current, log = check_actuals(plan, [], [], [C(date(2026, 12, 3), 2)], TODAY, False)
    assert current == [A(date(2026, 12, 1), 2)] and log == ["1 Yangon · Dec W1: 2 ctn (forecast 7)"]
    _, log = check_actuals(plan, [], current, [C(date(2026, 12, 1), 2.5)], TODAY, False)
    assert log == ["1 Yangon · Dec W1: 2 → 2.5 ctn"]
    _, log = check_actuals(plan, [], current, [C(date(2026, 12, 1), 2)], TODAY, False)
    assert log == []   # the value it has already


def test_submitted_rows_mark_recalculated_orders_and_keep_edits():
    plan = _plan()
    submitted = _orders(plan)
    edits = [OrderEdit(sap_code="1", city="YGN", date=date(2026, 12, 15), qty=20)]
    out = updated_plan(plan, edits, [A(date(2026, 12, 1), 0)], True)
    lines = {o.date: o for m in out.skus[0].order_plan for o in m.orders}
    assert lines[date(2026, 12, 15)].qty == 20 and not lines[date(2026, 12, 15)].recalculated
    assert lines[date(2026, 12, 15)].original_qty == submitted[date(2026, 12, 15)]
    later = lines[date(2026, 12, 29)]
    # 15 Dec stock: 45 - 7 (W1 actual 0, then 1 a day 8-14) = 38, + 20 ordered = 58; 29 Dec: 58 - 14 = 44,
    # buffer 31 + cover 14 = 45 -> 1
    assert later.qty == 1 and later.recalculated and later.original_qty == submitted[date(2026, 12, 29)]
    assert not lines[date(2026, 12, 1)].recalculated and lines[date(2026, 12, 1)].original_qty is None


def test_an_actual_more_than_the_stock_on_screen_is_refused():
    with pytest.raises(ValueError, match=r"^1 Yangon: only 45 ctn were in stock in Dec W1\.$"):
        check_actuals(_plan(), [], [], [C(date(2026, 12, 3), 46)], TODAY, False)
    current, _ = check_actuals(_plan(), [], [], [C(date(2026, 12, 3), 45)], TODAY, False)
    assert current == [A(date(2026, 12, 1), 45)]


def test_with_a_lead_time_the_order_lands_later_so_nothing_was_in_stock():
    with pytest.raises(ValueError, match=r"^1 Yangon: only 0 ctn were in stock in Dec W1\.$"):
        check_actuals(_plan(_row(lead=7)), [], [], [C(date(2026, 12, 1), 1)], TODAY, False)


def test_raising_an_earlier_week_so_a_later_one_no_longer_fits_names_the_later_week():
    plan = _plan()
    # W1 sells 7 (forecast): 38 left for W2, nothing lands in W2
    current, _ = check_actuals(plan, [], [], [C(date(2026, 12, 8), 38)], TODAY, False)
    with pytest.raises(ValueError, match=r"Dec W2.*Lower Dec W2 first\.$"):
        check_actuals(plan, [], current, [C(date(2026, 12, 1), 10)], TODAY, False)


def test_weeks_that_have_not_started_or_are_outside_the_plan_are_refused():
    with pytest.raises(ValueError, match=r"^1 Yangon: Dec W2 hasn't started yet\.$"):
        check_actuals(_plan(), [], [], [C(date(2026, 12, 8), 1)], date(2026, 12, 7), False)
    # a plan dated 3 Dec: its days of Dec W1 haven't started on 2 Dec
    mid = _plan(_row(plan_date=date(2026, 12, 3)), plan_date=date(2026, 12, 3))
    with pytest.raises(ValueError, match=r"^1 Yangon: Dec W1 hasn't started yet\.$"):
        check_actuals(mid, [], [], [C(date(2026, 12, 1), 1)], date(2026, 12, 2), False)
    with pytest.raises(ValueError, match=r"^1 Yangon: Nov W4 is not in this plan\.$"):
        check_actuals(_plan(), [], [], [C(date(2026, 11, 24), 1)], TODAY, False)


@pytest.mark.parametrize("bad", [-1, 1.234])
def test_bad_numbers_are_refused(bad):
    with pytest.raises(ValueError, match=r"^1 Yangon Dec W1: actual sales must be a number of cartons, 0 or more, "
                                         r"with up to 2 decimals\.$"):
        check_actuals(_plan(), [], [], [C(date(2026, 12, 1), bad)], TODAY, False)


def test_unknown_rows_and_rows_without_a_region_are_refused():
    with pytest.raises(ValueError, match=r"^9 Yangon: this plan has no such row\.$"):
        check_actuals(_plan(), [], [], [C(date(2026, 12, 1), 1, code="9")], TODAY, False)
    with pytest.raises(ValueError, match=r"^1: this plan has one row per SKU with no region, so it can't take "
                                         r"actual sales\.$"):
        check_actuals(_plan(_row(city=None)), [], [], [C(date(2026, 12, 1), 1, city=None)], TODAY, False)


@pytest.mark.parametrize("submitted, fix", [(False, "Recalculate it"), (True, "Make a new plan")])
def test_a_plan_from_the_older_order_formula_is_refused(submitted, fix):
    """Its orders have no breakdown (cover): worked out again today, they would change for that reason alone."""
    plan = _plan()
    old = plan.model_copy(deep=True)
    for m in old.skus[0].order_plan:
        for o in m.orders:
            o.cover = None
    with pytest.raises(ValueError, match=rf"^This plan was worked out with an older order formula, .*{fix}"):
        check_actuals(old, [], [], [C(date(2026, 12, 1), 1)], TODAY, submitted)


def test_a_plan_date_mid_week_counts_only_the_days_from_it():
    plan = _plan(_row(sellable=3, plan_date=date(2026, 12, 3)), plan_date=date(2026, 12, 3))
    current, log = check_actuals(plan, [], [], [C(date(2026, 12, 5), 1)], TODAY, False)
    assert current == [A(date(2026, 12, 1), 1)] and log == ["1 Yangon · Dec W1: 1 ctn (forecast 5)"]
    out = updated_plan(plan, [], current, False)
    assert out.skus[0].actual_weeks[0].forecast == 5
    first = _orders(plan)[date(2026, 12, 3)]
    with pytest.raises(ValueError, match=rf"only {3 + first} ctn were in stock in Dec W1"):
        check_actuals(plan, [], [], [C(date(2026, 12, 5), 3 + first + 1)], TODAY, False)


def test_a_row_without_holding_takes_actuals_against_its_stock():
    plan = _plan(_row(sellable=10, holding=None))
    current, _ = check_actuals(plan, [], [], [C(date(2026, 12, 1), 10)], TODAY, False)
    assert updated_plan(plan, [], current, False).skus[0].actual_weeks[0].cartons == 10
    with pytest.raises(ValueError, match="only 10 ctn"):
        check_actuals(plan, [], [], [C(date(2026, 12, 1), 11)], TODAY, False)


def test_stale_actuals_name_their_reason():
    plan = _plan()
    gone = [A(date(2026, 12, 1), 1, code="9"), A(date(2027, 12, 1), 1), A(date(2026, 12, 1), 99), A(date(2026, 12, 8), 1)]
    assert stale_actuals(plan, gone) == [(gone[0], "no such row"), (gone[1], "not in this plan"),
                                         (gone[2], "more than the stock")]


def test_weekly_order_plan_without_overrides_is_unchanged():
    r = _row()
    assert weekly_order_plan(r, MONTHS, PD, 2) == r.order_plan
