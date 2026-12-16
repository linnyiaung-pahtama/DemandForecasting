"""Forecast intelligence over the API: sales history gathered from plans, accuracy and the baseline."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.repository import Repository
from tests.test_api import files


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def test_each_plan_adds_its_sales_to_the_history_and_saved_plans_are_gathered_at_start(client, db):
    run = client.post("/api/runs", files=files()).json()
    history = client.get("/api/history").json()
    months = run["result"]["actual_months"]
    assert history["months"] == months and history["keys"] > 0

    # A server started on a database whose plans came before the history table: gathered from them at start.
    with Repository(**db)._conn() as conn:
        conn.execute("DELETE FROM sales_history")
    restarted = TestClient(create_app(**db))
    assert restarted.get("/api/history").json() == history


def test_accuracy_and_baseline(client):
    run = client.post("/api/runs", files=files()).json()
    assert client.get("/api/accuracy").json()["plans"] == 0  # a working copy isn't scored
    client.post(f"/api/runs/{run['id']}/save")
    acc = client.get("/api/accuracy").json()
    # The fixture plan's forecast starts at its MTD month, which has no complete sales yet: nothing to score.
    assert acc["plans"] == 1 and acc["points"] == 0 and acc["accuracy"] is None
    base = client.get(f"/api/runs/{run['id']}/baseline").json()
    assert base["history_months"] == len(run["result"]["actual_months"]) and base["rows"] == []  # under 6 months
    assert client.get("/api/runs/999999/baseline").status_code == 404
