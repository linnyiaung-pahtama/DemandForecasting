import json

import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.models import ParseWarning, SkuOption
from app.selection import exclude_skus
from tests.test_commits import CODE, _parsed, files


def test_left_out_skus_are_dropped_and_recorded():
    parsed = _parsed("A", "B", "C").model_copy(update={"warnings": [
        ParseWarning(sap_code="B", column="x", message="about B"),
        ParseWarning(sap_code="C", column="x", message="about C"),
        ParseWarning(sap_code=None, column=None, message="about the file")]})
    out = exclude_skus(parsed, ["B"])
    assert [s.sap_code for s in out.skus] == ["A", "C"]
    assert out.excluded_skus == [SkuOption(sap_code="B", description="item B", supplier="P")]
    assert [w.message for w in out.warnings] == ["about C", "about the file"]   # B's warnings go with it


def test_leaving_nothing_out_changes_nothing():
    parsed = _parsed("A")
    assert exclude_skus(parsed, []) == parsed


def test_a_code_not_in_the_files_is_rejected():
    with pytest.raises(ValueError) as e:
        exclude_skus(_parsed("A", "B"), ["ZZ"])
    assert str(e.value) == "SKU 'ZZ' is not in the Sales Forecast file, so it can't be left out."


def test_leaving_every_sku_out_is_rejected():
    with pytest.raises(ValueError) as e:
        exclude_skus(_parsed("A", "B"), ["A", "B"])
    assert str(e.value) == "Every SKU is left out. Keep at least one SKU in the plan."


# ---- through the API -----------------------------------------------------------------------------

@pytest.fixture
def client(db):
    return TestClient(create_app(**db))


def test_run_leaves_the_skus_out_and_keeps_them_out_on_recalculate(client):
    run = client.post("/api/runs", files=files(), data={"plan_date": "2026-10-12",
                                                        "excluded_skus": json.dumps([CODE])}).json()
    assert CODE not in {s["sap_code"] for s in run["result"]["skus"]}
    assert [s["sap_code"] for s in run["parsed"]["excluded_skus"]] == [CODE]
    assert run["sku_count"] == 211   # of the files' 212
    rec = client.post(f"/api/runs/{run['id']}/recalculate").json()
    assert CODE not in {s["sap_code"] for s in rec["result"]["skus"]}
    assert [s["sap_code"] for s in rec["parsed"]["excluded_skus"]] == [CODE]


def test_bad_left_out_list_gives_422(client):
    r = client.post("/api/runs", files=files(), data={"excluded_skus": "not json"})
    assert r.status_code == 422 and r.json()["detail"] == "The SKUs left out could not be read: send a list of SAP codes."
    r = client.post("/api/runs", files=files(), data={"excluded_skus": json.dumps(["NOPE"])})
    assert r.status_code == 422 and r.json()["detail"] == "SKU 'NOPE' is not in the Sales Forecast file, so it can't be left out."
    commits = [{"sap_code": CODE, "cartons": 5, "arrival_week": "2026-10-19", "region": "YGN"}]
    r = client.post("/api/runs", files=files(), data={"plan_date": "2026-10-12", "excluded_skus": json.dumps([CODE]),
                                                      "commits": json.dumps(commits)})
    assert r.status_code == 422 and r.json()["detail"] == f"Commit 1: SAP code '{CODE}' is left out of the plan."


def test_a_run_saved_before_selection_has_nothing_left_out():
    assert _parsed("A").excluded_skus == []   # the field defaults to empty for older runs
