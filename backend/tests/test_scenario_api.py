"""Scenario lab over the API: worked out from the saved plan's inputs, never saved."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_api import files, row


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def test_scenario_compares_without_saving(client):
    run = client.post("/api/runs", files=files()).json()
    client.put("/api/settings", json=[row(s["sap_code"], 90, lead=7) for s in client.get("/api/settings").json()])
    run = client.post(f"/api/runs/{run['id']}/recalculate").json()

    same = client.get(f"/api/runs/{run['id']}/scenario").json()
    assert same["base"] == same["scenario"]
    assert same["base"]["to_order"] == sum(s["plan_order_qty"] or 0 for s in run["result"]["skus"])
    assert len(same["base"]["monthly"]) == len(same["plan_months"]) == 12

    up = client.get(f"/api/runs/{run['id']}/scenario",
                    params={"demand_pct": 50, "holding_pct": 20, "cycle_weeks": 2, "apply_moq": "false"}).json()
    assert up["scenario"]["twelve_month"] > up["base"]["twelve_month"]
    assert client.get(f"/api/runs/{run['id']}").json()["result"] == run["result"]  # nothing saved

    assert client.get(f"/api/runs/{run['id']}/scenario", params={"demand_pct": -100}).status_code == 422
    assert client.get("/api/runs/999999/scenario").status_code == 404
