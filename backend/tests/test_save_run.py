"""Saving a plan: a calculated plan is a working copy until saved. Only saved plans are listed on Plans, and only a
saved plan can be submitted or have POs made from it. Working copies older than a day are cleared away."""
from datetime import datetime

import pytest
from fastapi.testclient import TestClient

import app.repository as repository
from app.db import init_schema
from app.main import create_app
from tests.test_api import files


@pytest.fixture
def client(db, monkeypatch):
    monkeypatch.setattr(repository, "now_myanmar",
                        lambda: datetime(2026, 12, 16, 10, 0, 0, tzinfo=repository.MYANMAR))
    return TestClient(create_app(**db))


def test_a_calculated_plan_is_not_listed_until_saved(client):
    run = client.post("/api/runs", files=files()).json()
    assert run["saved_at"] is None
    assert client.get("/api/runs").json() == []
    assert client.get(f"/api/runs/{run['id']}").status_code == 200  # its pages still open

    saved = client.post(f"/api/runs/{run['id']}/save")
    assert saved.status_code == 200 and saved.json()["saved_at"] == "2026-12-16T10:00:00"
    assert [r["id"] for r in client.get("/api/runs").json()] == [run["id"]]
    assert client.post(f"/api/runs/{run['id']}/save").json()["saved_at"] == "2026-12-16T10:00:00"  # once
    assert [a["action"] for a in client.get("/api/audit").json()].count("Plan saved") == 1
    assert client.post("/api/runs/999/save").status_code == 404


def test_submit_and_pos_need_a_saved_plan(client):
    run = client.post("/api/runs", files=files()).json()
    r = client.post(f"/api/runs/{run['id']}/submit")
    assert r.status_code == 409 and "Save" in r.json()["detail"]
    supplier = run["result"]["skus"][0]["supplier"]
    r = client.post(f"/api/runs/{run['id']}/pos", json={"suppliers": [supplier]})
    assert r.status_code == 409 and "Submit" in r.json()["detail"]
    client.post(f"/api/runs/{run['id']}/save")
    assert client.post(f"/api/runs/{run['id']}/submit").status_code == 200


def test_working_copies_older_than_a_day_are_cleared_when_a_plan_is_calculated(client, db_conn):
    old = client.post("/api/runs", files=files()).json()
    kept = client.post("/api/runs", files=files()).json()
    client.post(f"/api/runs/{kept['id']}/save")
    db_conn.execute("UPDATE runs SET created_at = '2026-12-14T09:00:00'")
    db_conn.commit()
    new = client.post("/api/runs", files=files()).json()  # in the same frozen second: it may reuse old's freed ID
    rows = db_conn.execute("SELECT id, created_at, saved_at FROM runs ORDER BY id").fetchall()
    assert [(r["id"], r["saved_at"] is not None) for r in rows] == sorted([(kept["id"], True), (new["id"], False)])
    assert not [r for r in rows if r["created_at"] == "2026-12-14T09:00:00" and r["saved_at"] is None]  # old's gone
    assert old["id"] != kept["id"]


def test_plans_from_before_saving_count_as_saved(db_conn):
    init_schema(db_conn)
    db_conn.execute("ALTER TABLE runs DROP COLUMN saved_at")
    db_conn.execute("INSERT INTO runs (id, created_at, file_name, sales_file_name, plan_date, sku_count, parsed_json,"
                    " actual_json, result_json) VALUES (261201090000, '2026-12-01T09:00:00', 'd', 's', '2026-12-01',"
                    " 1, '{}', '{}', '{}')")
    init_schema(db_conn)
    init_schema(db_conn)  # again: nothing changes
    row = db_conn.execute("SELECT saved_at FROM runs").fetchone()
    assert row["saved_at"] == "2026-12-01T09:00:00"
