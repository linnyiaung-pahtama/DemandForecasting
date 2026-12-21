import json
from datetime import date
from io import BytesIO
from pathlib import Path

import openpyxl
import pytest
from fastapi.testclient import TestClient

from app.commits import apply_commits, remove_commits
from app.main import create_app
from app.models import CityInput, Commit, ParsedInput, SitArrival, SkuInput
from tests.helpers import sit_from_data, with_city_forecast
from tests.test_api import principal_rows

FIX = Path(__file__).parent / "fixtures"
DATA = (FIX / "sample_input.xlsx").read_bytes()
SALES = (FIX / "sales_export.xlsx").read_bytes()
CITY_DATA = with_city_forecast(DATA)
SIT = sit_from_data(DATA)
PD = date(2026, 10, 12)


def _sku(code: str) -> SkuInput:
    return SkuInput(sap_code=code, supplier="P", description=f"item {code}", packing_size=1, moq=0,
                    shelf_life_months=None, lead_time_days=None, sellable=0, non_sellable=0, sit=5, mtd_sales=0,
                    forecast={}, sit_arrivals=[SitArrival(date=date(2026, 10, 15), cartons=5)],
                    cities={"YGN": CityInput(sit=5, sit_arrivals=[SitArrival(date=date(2026, 10, 15), cartons=5)]),
                            "MDY": CityInput()})


def _parsed(*codes: str) -> ParsedInput:
    return ParsedInput(skus=[_sku(c) for c in codes], forecast_months=["2026-10"], mtd_month="2026-10",
                       mtd_label="x", mtd_end=date(2026, 10, 11), default_plan_date=PD, warnings=[])


def test_commit_lands_in_its_region_like_sit():
    commits = [Commit(sap_code="A", cartons=40, arrival_week=date(2026, 11, 1), region="MDY"),
               Commit(sap_code="A", cartons=10, arrival_week=date(2026, 10, 15), region="YGN")]
    out = apply_commits(_parsed("A", "B"), commits, PD)
    a, b = out.skus
    assert a.sit == 55 and a.cities["MDY"].sit == 40 and a.cities["YGN"].sit == 15
    assert [(x.date, x.cartons, x.source) for x in a.cities["MDY"].sit_arrivals] == [(date(2026, 11, 1), 40, "commit")]
    assert [(x.date, x.cartons, x.source) for x in a.cities["YGN"].sit_arrivals] == [
        (date(2026, 10, 15), 5, "sit"), (date(2026, 10, 15), 10, "commit")]
    assert [(x.date, x.source) for x in a.sit_arrivals] == [
        (date(2026, 10, 15), "sit"), (date(2026, 10, 15), "commit"), (date(2026, 11, 1), "commit")]
    assert b == _sku("B") and out.commits == commits


def test_no_commits_changes_nothing():
    parsed = _parsed("A")
    assert apply_commits(parsed, [], PD) == parsed


@pytest.mark.parametrize("commit, message", [
    (Commit(sap_code="ZZ", cartons=5, arrival_week=date(2026, 10, 15), region="YGN"),
     "Commit 1: SAP code 'ZZ' is not in the Sales Forecast file."),
    (Commit(sap_code="A", cartons=0, arrival_week=date(2026, 10, 15), region="YGN"),
     "Commit 1: cartons must be a number above 0."),
    (Commit(sap_code="A", cartons=5, arrival_week=date(2026, 10, 15), region="NPT"),
     "Commit 1: region must be Yangon or Mandalay."),
    (Commit(sap_code="A", cartons=5, arrival_week=date(2026, 10, 1), region="YGN"),
     "Commit 1: the arrival week is before the plan week (8 Oct 2026)."),
])
def test_invalid_commits_are_rejected(commit, message):
    with pytest.raises(ValueError) as e:
        apply_commits(_parsed("A"), [commit], PD)
    assert str(e.value) == message


def test_plan_week_itself_is_allowed_when_the_plan_date_is_mid_week():
    out = apply_commits(_parsed("A"), [Commit(sap_code="A", cartons=5, arrival_week=date(2026, 10, 8), region="YGN")],
                        date(2026, 10, 14))
    assert out.skus[0].cities["YGN"].sit == 10


def test_a_week_of_the_month_is_kept_as_it_is():
    for start in (date(2026, 12, 1), date(2026, 12, 8), date(2026, 12, 29)):
        assert Commit(sap_code="A", cartons=5, arrival_week=start, region="YGN").arrival_week == start


def test_an_old_saved_monday_week_is_read_as_the_week_of_the_month_holding_most_of_it():
    # the old Monday-to-Sunday week counts in the week of the month holding its Thursday
    def week(monday):
        return Commit(sap_code="A", cartons=5, arrival_week=monday, region="YGN").arrival_week
    assert week(date(2026, 12, 14)) == date(2026, 12, 15)   # 14-20 Dec: mostly 15-21 Dec
    assert week(date(2026, 12, 7)) == date(2026, 12, 8)
    assert week("2026-11-30") == date(2026, 12, 1)          # 30 Nov - 6 Dec: mostly December


def test_a_saved_commit_before_the_plan_week_counts_in_the_plan_week_when_reapplied():
    # an old plan dated Sun 10 Jan 2027 with a commit for its old week (Mon 4 Jan, read as 1-7 Jan)
    old = Commit(sap_code="A", cartons=5, arrival_week=date(2027, 1, 4), region="YGN")
    plan = date(2027, 1, 10)
    with pytest.raises(ValueError):
        apply_commits(_parsed("A"), [old], plan)
    out = apply_commits(_parsed("A"), [old], plan, saved=True)
    assert [c.arrival_week for c in out.commits] == [date(2027, 1, 8)]
    assert [a.date for a in out.skus[0].sit_arrivals if a.source == "commit"] == [date(2027, 1, 8)]


# ---- through the API -----------------------------------------------------------------------------

def files(data=CITY_DATA):
    return {"data_file": ("data.xlsx", data), "sales_file": ("sales.xlsx", SALES), "pg_file": ("pg.xlsx", DATA),
            "pdg_file": ("pdg.xlsx", DATA), "sit_file": ("sit.xlsx", SIT)}


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


CODE = "3102111001"


def _row(run, region):
    return next(s for s in run["result"]["skus"] if s["sap_code"] == CODE and s["city"] == region)


def test_inspect_lists_the_skus_for_the_commit_picker(client):
    r = client.post("/api/inspect", files=files()).json()
    assert len(r["skus"]) == 212
    assert {"sap_code": CODE, "description": r["skus"][[s["sap_code"] for s in r["skus"]].index(CODE)]["description"],
            "supplier": "CFC"} in r["skus"]


def test_run_with_commits_counts_them_and_keeps_them_on_recalculate(client):
    client.put("/api/settings", json=principal_rows("CFC", 90, lead=7))
    plain = client.post("/api/runs", files=files(), data={"plan_date": "2026-10-12"}).json()
    commits = [{"sap_code": CODE, "cartons": 50, "arrival_week": "2026-10-22", "region": "YGN"}]
    run = client.post("/api/runs", files=files(), data={"plan_date": "2026-10-12",
                                                        "commits": json.dumps(commits)}).json()
    before, after = _row(plain, "YGN"), _row(run, "YGN")
    assert after["sit"] == before["sit"] + 50 and after["available"] == before["available"] + 50
    assert after["plan_order_qty"] == max(before["plan_order_qty"] - 50, 0)   # not ordered again
    assert {"date": "2026-10-22", "cartons": 50, "source": "commit"} in after["sit_arrivals"]
    assert run["parsed"]["commits"] == commits
    rec = client.post(f"/api/runs/{run['id']}/recalculate").json()
    assert _row(rec, "YGN")["sit"] == after["sit"] and rec["parsed"]["commits"] == commits


def test_invalid_commits_give_422(client):
    bad = [{"sap_code": "NOPE", "cartons": 5, "arrival_week": "2026-10-15", "region": "YGN"}]
    r = client.post("/api/runs", files=files(), data={"commits": json.dumps(bad)})
    assert r.status_code == 422 and r.json()["detail"] == "Commit 1: SAP code 'NOPE' is not in the Sales Forecast file."
    r = client.post("/api/runs", files=files(), data={"commits": "not json"})
    assert r.status_code == 422 and r.json()["detail"].startswith("Commits could not be read")


def test_export_has_a_commits_sheet(client):
    commits = [{"sap_code": CODE, "cartons": 50, "arrival_week": "2026-10-22", "region": "MDY"}]
    run = client.post("/api/runs", files=files(), data={"commits": json.dumps(commits)}).json()
    wb = openpyxl.load_workbook(BytesIO(client.get(f"/api/runs/{run['id']}/export").content))
    ws = wb["Commits"]
    assert [c.value for c in ws[1]] == ["Principal", "SAP Code", "Description", "Region", "Cartons", "Arrival Week"]
    row = [c.value for c in ws[2]]
    assert row[:2] == ["CFC", CODE] and row[3:5] == ["Mandalay", 50] and row[5].date() == date(2026, 10, 22)
    plain = client.post("/api/runs", files=files()).json()
    ws = openpyxl.load_workbook(BytesIO(client.get(f"/api/runs/{plain['id']}/export").content))["Commits"]
    assert ws.max_row == 1   # headers only


def test_sku_plan_keeps_sit_and_commits_apart(client):
    commits = [{"sap_code": CODE, "cartons": 50, "arrival_week": "2026-10-22", "region": "YGN"}]
    run = client.post("/api/runs", files=files(), data={"commits": json.dumps(commits)}).json()
    ws = openpyxl.load_workbook(BytesIO(client.get(f"/api/runs/{run['id']}/export").content))["SKU Plan"]
    header = [c.value for c in ws[1]]
    assert header[header.index("SIT") + 1] == "Commit"
    row = dict(zip(header, next(r for r in ws.iter_rows(min_row=2, values_only=True)
                                if r[1] == CODE and r[2] == "Yangon")))
    sku = _row(run, "YGN")
    assert row["Commit"] == 50 and row["SIT"] == pytest.approx(sku["sit"] - 50)
    assert row["Inventory + In Transit"] == pytest.approx(sku["available"])   # sellable + SIT + commits

# ---- changing a saved plan's commits ------------------------------------------------------------

def test_remove_commits_gives_back_the_input_without_them():
    parsed = _parsed("A", "B")
    commits = [Commit(sap_code="A", cartons=40, arrival_week=date(2026, 11, 1), region="MDY"),
               Commit(sap_code="A", cartons=10, arrival_week=date(2026, 10, 15), region="YGN")]
    assert remove_commits(apply_commits(parsed, commits, PD)) == parsed
    assert remove_commits(parsed) == parsed


def test_commits_on_an_older_run_keep_its_sit_on_the_plan_date():
    old = _sku("A").model_copy(update={"sit_arrivals": None, "cities": None, "sit": 7})
    parsed = _parsed("A").model_copy(update={"skus": [old]})
    out = apply_commits(parsed, [Commit(sap_code="A", cartons=3, arrival_week=date(2026, 10, 15), region="YGN")], PD)
    sku = out.skus[0]
    assert sku.sit == 10
    assert [(a.date, a.cartons, a.source) for a in sku.sit_arrivals] == [(PD, 7, "sit"), (date(2026, 10, 15), 3, "commit")]


def test_put_commits_replaces_them_in_place_and_recalculates(client):
    client.put("/api/settings", json=principal_rows("CFC", 90, lead=7))
    first = [{"sap_code": CODE, "cartons": 50, "arrival_week": "2026-10-22", "region": "YGN"}]
    run = client.post("/api/runs", files=files(), data={"commits": json.dumps(first)}).json()
    plain = client.post("/api/runs", files=files()).json()
    runs_before = len(client.get("/api/runs").json())

    edited = [{"sap_code": CODE, "cartons": 80, "arrival_week": "2026-11-01", "region": "MDY"}]
    r = client.put(f"/api/runs/{run['id']}/commits", json=edited)
    assert r.status_code == 200
    out = r.json()
    assert out["id"] == run["id"] and len(client.get("/api/runs").json()) == runs_before   # same plan, no new one
    assert out["parsed"]["commits"] == edited
    ygn, mdy = _row(out, "YGN"), _row(out, "MDY")
    assert ygn["sit"] == _row(plain, "YGN")["sit"]                # the old Yangon commit is gone
    assert mdy["sit"] == _row(plain, "MDY")["sit"] + 80
    assert {"date": "2026-11-01", "cartons": 80, "source": "commit"} in mdy["sit_arrivals"]
    assert client.get(f"/api/runs/{run['id']}").json()["parsed"]["commits"] == edited   # saved

    cleared = client.put(f"/api/runs/{run['id']}/commits", json=[]).json()
    assert cleared["parsed"]["commits"] == [] and _row(cleared, "MDY")["sit"] == _row(plain, "MDY")["sit"]


def test_put_commits_checks_them(client):
    run = client.post("/api/runs", files=files()).json()
    bad = [{"sap_code": CODE, "cartons": 5, "arrival_week": "2026-10-01", "region": "YGN"}]
    r = client.put(f"/api/runs/{run['id']}/commits", json=bad)
    assert r.status_code == 422 and r.json()["detail"] == "Commit 1: the arrival week is before the plan week (8 Oct 2026)."
    assert client.put("/api/runs/9999/commits", json=[]).status_code == 404
    assert client.put(f"/api/runs/{run['id']}/commits", json=[{"sap_code": CODE}]).status_code == 422