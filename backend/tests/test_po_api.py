"""Purchase orders over the API: made from a plan, moved through their statuses, edited while draft, deleted."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_api import principal_rows, files, row


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


@pytest.fixture
def run(client):
    """The fixture plan with holding set for every principal, so each has next orders; saved and submitted, since
    POs are only made from a submitted plan."""
    run = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{run['id']}/save")
    client.put("/api/settings", json=[row(s["sap_code"], 90, lead=7) for s in client.get("/api/settings").json()])
    client.post(f"/api/runs/{run['id']}/recalculate")
    return client.post(f"/api/runs/{run['id']}/submit").json()


def suppliers_with_orders(run):
    return sorted({s["supplier"] for s in run["result"]["skus"] if (s["plan_order_qty"] or 0) > 0})


def test_create_makes_one_draft_per_chosen_principal(client, run):
    two = suppliers_with_orders(run)[:2]
    made = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": two}).json()
    assert [p["supplier"] for p in made] == two
    assert [p["id"] for p in made] == [f"PO-{run['id']}-1", f"PO-{run['id']}-2"]
    assert all(p["status"] == "Draft" and p["run_id"] == run["id"] for p in made)
    assert [h["status"] for h in made[0]["history"]] == ["Draft"]
    assert made[0]["lines"] and made[0]["order_date"] == min(l["order_date"] for l in made[0]["lines"])
    assert {p["id"] for p in client.get("/api/pos").json()} == {p["id"] for p in made}


def test_pos_need_a_submitted_plan(client):
    run = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{run['id']}/save")
    client.put("/api/settings", json=[row(s["sap_code"], 90, lead=7) for s in client.get("/api/settings").json()])
    run = client.post(f"/api/runs/{run['id']}/recalculate").json()
    r = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": suppliers_with_orders(run)[:1]})
    assert r.status_code == 409
    assert r.json()["detail"] == f"Submit plan {run['id']} first, then create purchase orders from it."
    assert client.get("/api/pos").json() == []


def test_create_with_no_lines_is_422(client, run):
    r = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": ["No Such Principal"]})
    assert r.status_code == 422


def test_create_for_missing_plan_is_404(client):
    assert client.post("/api/runs/999/pos", json={"suppliers": ["CFC"]}).status_code == 404


def test_numbers_are_not_reused_after_delete(client, run):
    s = suppliers_with_orders(run)
    client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": s[:2]})
    assert client.delete(f"/api/pos/PO-{run['id']}-2").status_code == 204
    again = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": s[1:2]}).json()
    assert again[0]["id"] == f"PO-{run['id']}-3"


def test_po_is_a_copy(client, run):
    po = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": suppliers_with_orders(run)[:1]}).json()[0]
    client.put("/api/settings", json=principal_rows(po["supplier"], 400, lead=7))
    client.post(f"/api/runs/{run['id']}/recalculate")
    assert client.get("/api/pos").json()[0]["lines"] == po["lines"]
    client.delete(f"/api/runs/{run['id']}")
    assert [p["id"] for p in client.get("/api/pos").json()] == [po["id"]]


def test_status_change_is_recorded(client, run):
    po = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": suppliers_with_orders(run)[:1]}).json()[0]
    r = client.patch(f"/api/pos/{po['id']}", json={"status": "Approved"}).json()
    assert r["status"] == "Approved" and [h["status"] for h in r["history"]] == ["Draft", "Approved"]
    same = client.patch(f"/api/pos/{po['id']}", json={"status": "Approved"}).json()
    assert len(same["history"]) == 2


def test_lines_editable_only_in_draft(client, run):
    po = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": suppliers_with_orders(run)[:1]}).json()[0]
    first = po["lines"][0]
    edit = {"lines": [{"sap_code": first["sap_code"], "city": first["city"], "cartons": 7}]}
    saved = client.patch(f"/api/pos/{po['id']}", json=edit).json()
    assert saved["lines"][0]["cartons"] == 7 and saved["lines"][1:] == po["lines"][1:]
    client.patch(f"/api/pos/{po['id']}", json={"status": "Approved"})
    edit["lines"][0]["cartons"] = 9
    r = client.patch(f"/api/pos/{po['id']}", json=edit)
    assert r.status_code == 409
    assert client.get("/api/pos").json()[0]["lines"][0]["cartons"] == 7


@pytest.mark.parametrize("cartons", [-1, 2.5])
def test_bad_cartons_is_422(client, run, cartons):
    po = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": suppliers_with_orders(run)[:1]}).json()[0]
    first = po["lines"][0]
    r = client.patch(f"/api/pos/{po['id']}",
                     json={"lines": [{"sap_code": first["sap_code"], "city": first["city"], "cartons": cartons}]})
    assert r.status_code == 422


def test_unknown_status_is_422(client, run):
    po = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": suppliers_with_orders(run)[:1]}).json()[0]
    assert client.patch(f"/api/pos/{po['id']}", json={"status": "Lost"}).status_code == 422


def test_delete_po(client, run):
    po = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": suppliers_with_orders(run)[:1]}).json()[0]
    assert client.delete(f"/api/pos/{po['id']}").status_code == 204
    assert client.get("/api/pos").json() == []
    assert client.delete(f"/api/pos/{po['id']}").status_code == 404
    assert client.patch(f"/api/pos/{po['id']}", json={"status": "Approved"}).status_code == 404


def test_po_export_route(client, run):
    po = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": suppliers_with_orders(run)[:1]}).json()[0]
    r = client.get(f"/api/pos/{po['id']}/export")
    assert r.status_code == 200 and r.content[:2] == b"PK"
    assert f'filename="{po["id"]} {po["supplier"]}.xlsx"' in r.headers["content-disposition"]
    assert client.get("/api/pos/PO-1-1/export").status_code == 404
