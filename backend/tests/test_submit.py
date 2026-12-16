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


def test_only_one_plan_per_plan_date_can_be_submitted(client):
    def saved_plan(plan_date):
        run = client.post("/api/runs", files=files(), data={"plan_date": plan_date}).json()
        client.post(f"/api/runs/{run['id']}/save")
        return run["id"]

    first = saved_plan("2026-10-12")
    second = saved_plan("2026-10-12")
    other_date = saved_plan("2026-10-13")
    assert client.post(f"/api/runs/{first}/submit").status_code == 200

    # The other plan for that date says which plan holds the date, before and when it is submitted.
    assert client.get(f"/api/runs/{second}").json()["date_submitted_by"] == first
    r = client.post(f"/api/runs/{second}/submit")
    assert r.status_code == 409
    assert r.json()["detail"] == (f"Plan {first} for 12 Oct 2026 is already submitted. "
                                  "Only one plan per plan date can be submitted.")
    assert client.get(f"/api/runs/{second}").json()["submitted_at"] is None

    # A plan for another date is not held back, and a submitted plan isn't held back by itself.
    assert client.get(f"/api/runs/{other_date}").json()["date_submitted_by"] is None
    assert client.post(f"/api/runs/{other_date}/submit").status_code == 200
    assert client.get(f"/api/runs/{first}").json()["date_submitted_by"] is None


def test_submitted_plan_cannot_be_recalculated_or_have_its_commits_changed(client):
    run = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{run['id']}/save")
    client.post(f"/api/runs/{run['id']}/submit")

    r = client.post(f"/api/runs/{run['id']}/recalculate")
    assert r.status_code == 409 and "submitted" in r.json()["detail"]
    r = client.put(f"/api/runs/{run['id']}/commits", json=[])
    assert r.status_code == 409 and "submitted" in r.json()["detail"]
    assert client.get(f"/api/runs/{run['id']}").json()["result"] == run["result"]
