"""DELETE /api/runs/{id}: a plan, draft or submitted, can be deleted from Plans, unless POs were made from it."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_api import files, row


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def test_delete_removes_a_draft_plan(client):
    run = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{run['id']}/save")
    r = client.delete(f"/api/runs/{run['id']}")
    assert r.status_code == 204
    assert client.get(f"/api/runs/{run['id']}").status_code == 404
    assert all(x["id"] != run["id"] for x in client.get("/api/runs").json())


def test_delete_leaves_other_plans(client):
    first = client.post("/api/runs", files=files()).json()
    second = client.post("/api/runs", files=files()).json()
    for r in (first, second):
        client.post(f"/api/runs/{r['id']}/save")
    assert client.delete(f"/api/runs/{second['id']}").status_code == 204
    assert [x["id"] for x in client.get("/api/runs").json()] == [first["id"]]


def submitted_plan_with_orders(client):
    """A saved, submitted plan with holding set for every principal, so it has next orders to make POs from."""
    run = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{run['id']}/save")
    client.put("/api/settings", json=[row(s["sap_code"], 90, lead=7) for s in client.get("/api/settings").json()])
    client.post(f"/api/runs/{run['id']}/recalculate")
    return client.post(f"/api/runs/{run['id']}/submit").json()


def test_a_submitted_plan_is_deleted_with_its_edits(client, db_conn):
    run = submitted_plan_with_orders(client)
    sku = next(s for s in run["result"]["skus"] if (s["plan_order_qty"] or 0) > 0)
    order = next(o for m in sku["order_plan"] for o in m["orders"])
    client.put(f"/api/runs/{run['id']}/edits",
               json=[{"sap_code": sku["sap_code"], "city": sku["city"], "date": order["date"], "qty": order["qty"] + 1}])

    assert client.delete(f"/api/runs/{run['id']}").status_code == 204
    assert client.get(f"/api/runs/{run['id']}").status_code == 404
    for table in ("plan_edits", "plan_edit_log"):
        assert db_conn.execute(f"SELECT count(*) AS n FROM {table} WHERE run_id = %s", (run["id"],)).fetchone()["n"] == 0
    assert client.get("/api/audit").json()[0]["detail"] == f"Plan {run['id']} (submitted)"


def test_a_plan_with_purchase_orders_is_kept_until_they_are_deleted(client):
    run = submitted_plan_with_orders(client)
    sku = next(s for s in run["result"]["skus"] if (s["plan_order_qty"] or 0) > 0)
    [po] = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": [sku["supplier"]]}).json()

    r = client.delete(f"/api/runs/{run['id']}")
    assert r.status_code == 409
    assert r.json()["detail"] == (f"Plan {run['id']} has 1 purchase order ({po['id']}). "
                                  "Delete it on Purchase orders first, then delete the plan.")
    assert client.get(f"/api/runs/{run['id']}").status_code == 200

    client.delete(f"/api/pos/{po['id']}")
    assert client.delete(f"/api/runs/{run['id']}").status_code == 204


def test_delete_missing_plan_is_404(client):
    assert client.delete("/api/runs/999").status_code == 404
