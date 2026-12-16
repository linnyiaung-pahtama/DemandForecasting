"""A plan says which principals' settings changed since it was calculated, so the planner knows to recalculate it.
Saving settings recalculates no plan."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_api import files, row


@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def test_a_plan_lists_the_principals_whose_settings_changed_until_recalculated(client):
    run = client.post("/api/runs", files=files()).json()
    assert run["settings_changed"] == []
    suppliers = sorted({s["supplier"] for s in run["result"]["skus"]})
    first = suppliers[0]

    client.put("/api/settings", json=[row(first, 45, moq=10, lead=7, cycle=2)])
    fetched = client.get(f"/api/runs/{run['id']}").json()
    assert fetched["settings_changed"] == [first]
    assert fetched["result"] == run["result"]  # saving settings left the plan as it was

    recalculated = client.post(f"/api/runs/{run['id']}/recalculate").json()
    assert recalculated["settings_changed"] == []


def test_a_submitted_plan_lists_none(client):
    run = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{run['id']}/save")
    client.post(f"/api/runs/{run['id']}/submit")
    supplier = run["result"]["skus"][0]["supplier"]
    client.put("/api/settings", json=[row(supplier, 45)])
    assert client.get(f"/api/runs/{run['id']}").json()["settings_changed"] == []
