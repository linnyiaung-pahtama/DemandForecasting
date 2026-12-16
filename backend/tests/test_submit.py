"""Submitting a plan: it is marked with the time (Myanmar), once, and is frozen from then on."""
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

import app.repository as repository
from app.main import create_app
from tests.test_api import files


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(repository, "now_myanmar",
                        lambda: datetime(2026, 12, 8, 9, 40, 5, tzinfo=repository.MYANMAR))
    return TestClient(create_app(**db))


def test_submit_marks_the_plan_once(client):
    run = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{run['id']}/save")
    assert run["submitted_at"] is None
    assert client.get("/api/runs").json()[0]["submitted_at"] is None

    r = client.post(f"/api/runs/{run['id']}/submit")
    assert r.status_code == 200 and r.json()["submitted_at"] == "2026-12-08T09:40:05"
    assert client.get(f"/api/runs/{run['id']}").json()["submitted_at"] == "2026-12-08T09:40:05"
    assert client.get("/api/runs").json()[0]["submitted_at"] == "2026-12-08T09:40:05"

    again = client.post(f"/api/runs/{run['id']}/submit")
    assert again.status_code == 409 and "already submitted" in again.json()["detail"]
    assert client.post("/api/runs/999/submit").status_code == 404


def test_submitted_plan_cannot_be_recalculated_or_have_its_commits_changed(client):
    run = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{run['id']}/save")
    client.post(f"/api/runs/{run['id']}/submit")

    r = client.post(f"/api/runs/{run['id']}/recalculate")
    assert r.status_code == 409 and "submitted" in r.json()["detail"]
    r = client.put(f"/api/runs/{run['id']}/commits", json=[])
    assert r.status_code == 409 and "submitted" in r.json()["detail"]
    assert client.get(f"/api/runs/{run['id']}").json()["result"] == run["result"]
