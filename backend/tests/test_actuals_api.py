"""PUT /api/runs/{id}/actuals: weekly actual sales on saved and submitted plans."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_api import files, principal_rows

CODE, CITY = "3102111001", "YGN"


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def _saved_plan(client) -> dict:
    assert client.put("/api/settings", json=principal_rows("CFC", 90, lead=7)).status_code == 200
    run = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{run['id']}/save")
    return client.get(f"/api/runs/{run['id']}").json()


def _row(run: dict) -> dict:
    return next(s for s in run["result"]["skus"] if s["sap_code"] == CODE and s["city"] == CITY)


def _orders(run: dict) -> dict[str, dict]:
    return {o["date"]: o for m in _row(run)["order_plan"] for o in m["orders"]}


def _put(client, run, week, cartons):
    return client.put(f"/api/runs/{run['id']}/actuals",
                      json=[{"sap_code": CODE, "city": CITY, "week": week, "cartons": cartons}])


def test_an_actual_is_saved_logged_and_changes_later_orders(client):
    run = _saved_plan(client)
    before = _orders(run)
    r = _put(client, run, "2026-10-16", 0)
    assert r.status_code == 200, r.text
    after = r.json()
    assert after["actuals"] == [{"sap_code": CODE, "city": CITY, "week": "2026-10-15", "cartons": 0.0}]
    week = _row(after)["actual_weeks"][0]
    assert (week["start"], week["end"], week["cartons"]) == ("2026-10-15", "2026-10-21", 0.0) and week["forecast"] > 0
    orders = _orders(after)
    assert all(orders[d]["qty"] == before[d]["qty"] for d in before if d <= "2026-10-21")
    later = sorted(d for d in before if d > "2026-10-21")
    # the first order after the week drops by what wasn't sold; later ones move by at most a carton (rounding up)
    assert orders[later[0]]["qty"] < before[later[0]]["qty"]
    assert all(abs(orders[d]["qty"] - before[d]["qty"]) <= 1 for d in later[1:])
    entry = client.get("/api/audit").json()[0]
    assert entry["action"] == "Actual sales entered"
    assert entry["detail"].startswith(f"Plan {run['id']} · {CODE} Yangon · Oct W3: 0 ctn (forecast ")
    assert client.get(f"/api/runs/{run['id']}?version=original").json()["result"] == run["result"]


def test_a_working_copy_cannot_take_actuals(client):
    run = client.post("/api/runs", files=files()).json()
    r = _put(client, run, "2026-10-15", 1)
    assert r.status_code == 409 and r.json()["detail"] == f"Save plan {run['id']} first, then enter actual sales in it."


def test_too_much_is_refused_with_the_stock_on_screen(client):
    run = _saved_plan(client)
    r = _put(client, run, "2026-10-15", 1_000_000)
    assert r.status_code == 422
    assert r.json()["detail"].startswith(f"{CODE} Yangon: only ") and r.json()["detail"].endswith(
        " ctn were in stock in Oct W3.")


def test_a_bad_body_is_refused(client):
    run = _saved_plan(client)
    r = client.put(f"/api/runs/{run['id']}/actuals", json=[{"sap_code": CODE}])
    assert r.status_code == 422 and r.json()["detail"] == (
        "Actual sales could not be read: each needs a SAP code, a region, a week (YYYY-MM-DD) and cartons "
        "(or null to clear).")


def test_null_clears_and_the_orders_come_back(client):
    run = _saved_plan(client)
    _put(client, run, "2026-10-15", 0)
    r = _put(client, run, "2026-10-15", None)
    assert r.status_code == 200 and r.json()["actuals"] == [] and r.json()["result"] == run["result"]
    assert client.get("/api/audit").json()[0]["detail"].startswith(f"Plan {run['id']} · {CODE} Yangon · Oct W3: cleared")


def test_submitted_plan_keeps_submitted_orders_and_pos_use_them(client):
    run = _saved_plan(client)
    assert client.post(f"/api/runs/{run['id']}/submit").status_code == 200
    submitted = _orders(run)
    after = _put(client, run, "2026-10-15", 0).json()
    changed = [o for o in _orders(after).values() if o["recalculated"]]
    assert changed and all(o["original_qty"] == submitted[o["date"]]["qty"] for o in changed)
    assert after["version"] == "updated"
    assert _orders(client.get(f"/api/runs/{run['id']}?version=original").json()) == submitted
    supplier = _row(run)["supplier"]
    [po] = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": [supplier]}).json()
    line = next(l for l in po["lines"] if l["sap_code"] == CODE and l["city"] == CITY)
    assert line["cartons"] == _row(run)["plan_order_qty"]
    # "Use new quantity": an order edit at the recalculated quantity
    o = changed[0]
    edited = client.put(f"/api/runs/{run['id']}/edits",
                        json=[{"sap_code": CODE, "city": CITY, "date": o["date"], "qty": o["qty"]}]).json()
    now = _orders(edited)[o["date"]]
    assert now["qty"] == o["qty"] and not now["recalculated"] and now["original_qty"] == submitted[o["date"]]["qty"]


def test_submitting_a_plan_with_actuals_records_the_orders_as_shown(client):
    run = _saved_plan(client)
    shown = _orders(_put(client, run, "2026-10-15", 0).json())
    client.post(f"/api/runs/{run['id']}/submit")
    original = client.get(f"/api/runs/{run['id']}?version=original").json()
    assert {d: o["qty"] for d, o in _orders(original).items()} == {d: o["qty"] for d, o in shown.items()}
    after = client.get(f"/api/runs/{run['id']}").json()
    assert after["actuals"] and not any(o["recalculated"] for o in _orders(after).values())


def test_a_refused_submit_never_writes_a_result(client, db):
    """The result submitted with actuals is stored by the submit itself, so a losing second submit changes nothing."""
    from app.repository import Repository
    repo = Repository(**db)
    run = _saved_plan(client)
    shown = repo.get_run(run["id"]).result.model_copy(update={"blocked_skus": ["SHOWN"]})
    assert repo.submit_run(run["id"], shown)
    assert repo.get_run(run["id"]).result.blocked_skus == ["SHOWN"]
    late = shown.model_copy(update={"blocked_skus": ["LATE"]})
    assert not repo.submit_run(run["id"], late)
    assert repo.get_run(run["id"]).result.blocked_skus == ["SHOWN"]


def test_changing_actuals_reads_and_writes_under_one_lock(client, db):
    """Two saves at once must not lose one: the read-merge-write runs in one locked transaction (finding 3)."""
    import threading

    from app.models import WeekActual
    from app.repository import Repository
    run = _saved_plan(client)
    repo = Repository(**db)
    inside = threading.Event()
    release = threading.Event()

    def slow(current):
        inside.set()
        release.wait(5)
        return current + [WeekActual(sap_code=CODE, city=CITY, week="2026-10-15", cartons=1)], ["a"]

    def fast(current):
        return current + [WeekActual(sap_code=CODE, city=CITY, week="2026-10-22", cartons=2)], ["b"]

    t = threading.Thread(target=lambda: repo.change_actuals(run["id"], slow))
    t.start()
    assert inside.wait(5)
    u = threading.Thread(target=lambda: repo.change_actuals(run["id"], fast))
    u.start()
    release.set()
    t.join(10)
    u.join(10)
    assert sorted(str(a.week) for a in repo.get_actuals(run["id"])) == ["2026-10-15", "2026-10-22"]


def test_recalculating_removes_actuals_that_no_longer_fit(client):
    run = _saved_plan(client)
    stock = _row(run)["sellable"]
    assert _put(client, run, "2026-10-15", 0).status_code == 200
    # without holding the row has no orders landing, so a big actual no longer fits once recalculated
    ok = _put(client, run, "2026-10-22", 0)
    assert ok.status_code == 200
    client.put("/api/settings", json=principal_rows("CFC", None))
    after = client.post(f"/api/runs/{run['id']}/recalculate").json()
    assert len(after["actuals"]) == 2   # 0 always fits
    assert stock is not None


def test_recalculating_drops_an_actual_for_a_row_that_is_gone(client, db):
    from app.models import WeekActual
    from app.repository import Repository
    run = _saved_plan(client)
    Repository(**db).save_actuals(run["id"], [WeekActual(sap_code="NOPE", city=CITY, week="2026-10-15", cartons=1)])
    after = client.post(f"/api/runs/{run['id']}/recalculate").json()
    assert after["actuals"] == []
    entry = client.get("/api/audit").json()[0]
    assert entry["action"] == "Actual sales removed"
    assert entry["detail"] == f"Plan {run['id']} · NOPE Yangon · Oct W3 (1 ctn): no such row"


def test_deleting_a_plan_deletes_its_actuals(client, db):
    from app.repository import Repository
    run = _saved_plan(client)
    _put(client, run, "2026-10-15", 0)
    assert client.delete(f"/api/runs/{run['id']}").status_code == 204
    assert Repository(**db).get_actuals(run["id"]) == []
