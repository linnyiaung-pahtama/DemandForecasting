"""Audit trail: each change to plans, settings and POs leaves a line, newest first."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_api import files, row


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def actions(client) -> list[tuple[str, str]]:
    return [(e["action"], e["detail"]) for e in client.get("/api/audit").json()]


def test_changes_are_logged_newest_first(client):
    # a new database starts with one line: the starting warehouse list
    assert actions(client) == [("Warehouse list filled", "132 PG, 13 PDG")]
    run = client.post("/api/runs", files=files()).json()
    rid = run["id"]
    assert actions(client)[0][0] == "Plan calculated" and f"Plan {rid}" in actions(client)[0][1]

    codes = [s["sap_code"] for s in client.get("/api/settings").json()]
    client.put("/api/settings", json=[row(s, 90, lead=7) for s in codes])
    assert actions(client)[0] == ("SKU settings saved", f"{len(codes) * 2} changes")
    client.put("/api/settings", json=[row(s, 90, lead=7) for s in codes])  # nothing changed: no line
    assert actions(client)[0][0] == "SKU settings saved" and len(actions(client)) == 3

    client.post(f"/api/runs/{rid}/recalculate")
    client.put(f"/api/runs/{rid}/commits", json=[])
    client.post(f"/api/runs/{rid}/save")
    client.post(f"/api/runs/{rid}/submit")
    run = client.get(f"/api/runs/{rid}").json()
    sku = next(s for s in run["result"]["skus"] if (s["plan_order_qty"] or 0) > 0)
    order = next(o for m in sku["order_plan"] for o in m["orders"])
    client.put(f"/api/runs/{rid}/edits",
               json=[{"sap_code": sku["sap_code"], "city": sku["city"], "date": order["date"], "qty": order["qty"] + 1}])
    [po] = client.post(f"/api/runs/{rid}/pos", json={"suppliers": [sku["supplier"]]}).json()
    client.patch(f"/api/pos/{po['id']}", json={"status": "Approved"})
    client.delete(f"/api/pos/{po['id']}")

    log = actions(client)
    assert [a for a, _ in log] == [
        "PO deleted", "PO Approved", "POs created", "Submitted plan edited", "Plan submitted", "Plan saved",
        "Commits saved",
        "Plan recalculated", "SKU settings saved", "Plan calculated", "Warehouse list filled"]
    assert log[0][1] == f"{po['id']} · {sku['supplier']}"
    assert log[2][1] == f"1 from plan {rid}"
    assert log[3][1] == f"Plan {rid} · 1 order changed"
    assert log[6][1] == f"Plan {rid} · 0 commits"

    draft = client.post("/api/runs", files=files()).json()
    client.delete(f"/api/runs/{draft['id']}")
    assert actions(client)[0] == ("Plan deleted", f"Plan {draft['id']}")
    entry = client.get("/api/audit").json()[0]
    assert entry["at"][:2] == "20" and entry["run_id"] == draft["id"]
