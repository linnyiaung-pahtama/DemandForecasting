"""DELETE /api/runs/{id}: a draft plan can be deleted from Plans; a submitted plan is frozen and stays."""
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.test_api import files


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


def test_submitted_plan_cannot_be_deleted(client):
    run = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{run['id']}/save")
    client.post(f"/api/runs/{run['id']}/submit")
    r = client.delete(f"/api/runs/{run['id']}")
    assert r.status_code == 409
    assert "submitted" in r.json()["detail"] and "deleted" in r.json()["detail"]
    assert client.get(f"/api/runs/{run['id']}").status_code == 200


def test_delete_missing_plan_is_404(client):
    assert client.delete("/api/runs/999").status_code == 404
