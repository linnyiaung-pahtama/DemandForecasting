"""Edits on a submitted plan over the API: only once submitted, kept apart from the plan as submitted, and used by
the updated plan's summary and its purchase orders."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_api import files, row


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


@pytest.fixture
def run(client):
    """The fixture plan with holding set for every principal (so rows have orders), not submitted yet."""
    run = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{run['id']}/save")
    client.put("/api/settings", json=[row(s["supplier"], 90, lead=7) for s in client.get("/api/settings").json()])
    return client.post(f"/api/runs/{run['id']}/recalculate").json()


def first_order(run):
    sku = next(s for s in run["result"]["skus"] if (s["plan_order_qty"] or 0) > 0)
    order = next(o for m in sku["order_plan"] for o in m["orders"])
    return sku, order


def test_a_draft_plan_cannot_be_edited(client, run):
    sku, order = first_order(run)
    r = client.put(f"/api/runs/{run['id']}/edits",
                   json=[{"sap_code": sku["sap_code"], "city": sku["city"], "date": order["date"], "qty": 1}])
    assert r.status_code == 409 and "Submit" in r.json()["detail"]


def test_edits_lay_over_the_submitted_plan_and_reach_its_summary_and_pos(client, run):
    client.post(f"/api/runs/{run['id']}/submit")
    sku, order = first_order(run)
    new = order["qty"] + 7
    change = {"sap_code": sku["sap_code"], "city": sku["city"], "date": order["date"], "qty": new}
    updated = client.put(f"/api/runs/{run['id']}/edits", json=[change]).json()

    assert updated["version"] == "updated" and updated["edit_count"] == 1
    [entry] = updated["edit_log"]
    assert (entry["sap_code"], entry["original"], entry["old"], entry["new"]) == (sku["sap_code"], order["qty"],
                                                                                order["qty"], new)
    edited = next(s for s in updated["result"]["skus"] if (s["sap_code"], s["city"]) == (sku["sap_code"], sku["city"]))
    assert edited["plan_order_qty"] == new and edited["edited"]

    # the plan as submitted is still there, unchanged
    original = client.get(f"/api/runs/{run['id']}?version=original").json()
    assert original["version"] == "original" and original["edit_count"] == 1
    same = next(s for s in original["result"]["skus"] if (s["sap_code"], s["city"]) == (sku["sap_code"], sku["city"]))
    assert same["plan_order_qty"] == order["qty"] and not same["edited"]
    assert client.get(f"/api/runs/{run['id']}").json()["version"] == "updated"   # the default once edited

    before = {s["supplier"]: s["plan_total_order_qty"] for s in
              client.get(f"/api/runs/{run['id']}/suppliers?version=original").json()}
    after = {s["supplier"]: s["plan_total_order_qty"] for s in client.get(f"/api/runs/{run['id']}/suppliers").json()}
    assert after[sku["supplier"]] == before[sku["supplier"]] + 7

    [po] = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": [sku["supplier"]]}).json()
    line = next(l for l in po["lines"] if (l["sap_code"], l["city"]) == (sku["sap_code"], sku["city"]))
    assert line["cartons"] == new

    # setting it back to the submitted quantity removes the edit, and is logged
    back = client.put(f"/api/runs/{run['id']}/edits", json=[{**change, "qty": order["qty"]}]).json()
    assert back["edit_count"] == 0 and len(back["edit_log"]) == 2 and back["version"] == "original"


def test_a_bad_change_is_refused_and_nothing_is_saved(client, run):
    client.post(f"/api/runs/{run['id']}/submit")
    sku, order = first_order(run)
    good = {"sap_code": sku["sap_code"], "city": sku["city"], "date": order["date"], "qty": 3}
    for bad, status in [({**good, "qty": -1}, 422), ({**good, "date": "2001-01-01"}, 422),
                        ({**good, "sap_code": "NOPE"}, 422), ({**good, "qty": "x"}, 422)]:
        r = client.put(f"/api/runs/{run['id']}/edits", json=[good, bad])
        assert r.status_code == status, bad
    assert client.get(f"/api/runs/{run['id']}").json()["edit_count"] == 0
    assert client.put("/api/runs/1/edits", json=[good]).status_code == 404
