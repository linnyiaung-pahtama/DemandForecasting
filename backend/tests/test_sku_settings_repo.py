"""Settings per SKU: storage, the change log and the one-time copy of principal settings onto SKUs."""
import json

from app.db import connect
from app.models import SkuSettings
from app.repository import Repository


def K(code, holding, moq=0, lead=None, cycle=4):
    return SkuSettings(sap_code=code, holding_days=holding, moq=moq, lead_time_days=lead, order_cycle_weeks=cycle)


def _add_run(conn, run_id, skus):
    """A bare saved run whose result lists (sap_code, supplier, description) rows; enough for the copy and the
    directory, which only read result_json's skus."""
    result = {"skus": [{"sap_code": c, "supplier": s, "description": d} for c, s, d in skus]}
    conn.execute(
        "INSERT INTO runs (id, created_at, file_name, sales_file_name, plan_date, sku_count, parsed_json, actual_json,"
        " result_json, saved_at) VALUES (%s, '2026-12-01T00:00:00', 'f', 's', '2026-12-01', %s, '{}', '{}', %s,"
        " '2026-12-01T00:00:00')", (run_id, len(skus), json.dumps(result)))


def _old_state(db, principals, runs):
    """The database as it was before the switch: principal rows, saved runs, and the copy not yet done."""
    Repository(**db)   # creates the tables (and marks the copy done on this empty database)
    with connect(**db) as conn:
        conn.execute("DELETE FROM app_flags WHERE name = 'sku_settings_copied'")
        conn.execute("DELETE FROM audit_log")   # leaves out the starting warehouse list's line
        for name, holding, moq, lead, cycle in principals:
            conn.execute("INSERT INTO supplier_settings (supplier, holding_days, moq, lead_time_days,"
                         " order_cycle_weeks, updated_at) VALUES (%s, %s, %s, %s, %s, 'x')",
                         (name, holding, moq, lead, cycle))
        for run_id, skus in runs:
            _add_run(conn, run_id, skus)


def test_copy_spreads_each_principal_onto_its_skus(db):
    _old_state(db, [("A", 45, 10, 14, 2), ("B", None, 0, None, 4)],
               [(261201000000, [("1", "A", "one"), ("2", "A", "two"), ("3", "B", "three"), ("4", "C", "four")])])
    repo = Repository(**db)
    assert repo.get_sku_settings() == {"1": K("1", 45, 10, 14, 2), "2": K("2", 45, 10, 14, 2),
                                       "3": K("3", None, 0, None, 4)}   # C has no row: 4 gets nothing
    with connect(**db) as conn:
        rows = conn.execute("SELECT action, detail FROM audit_log").fetchall()
    assert [(r["action"], r["detail"]) for r in rows] == [
        ("SKU settings copied from principal settings", "3 SKUs from 2 principals")]
    assert repo.get_settings_log() == []   # the copy is an audit line, not a change-log line


def test_copy_uses_the_principal_from_the_latest_run(db):
    _old_state(db, [("A", 30, 0, None, 4), ("B", 60, 0, None, 4)],
               [(261201000000, [("1", "A", "old name")]), (261202000000, [("1", "B", "new name")])])
    assert Repository(**db).get_sku_settings() == {"1": K("1", 60)}


def test_copy_runs_once_only(db):
    _old_state(db, [("A", 30, 0, None, 4)], [(261201000000, [("1", "A", "one")])])
    repo = Repository(**db)
    assert repo.delete_sku_settings("1", "A")
    assert Repository(**db).get_sku_settings() == {}   # reopening doesn't bring the principal values back


def test_fresh_database_copies_nothing(db):
    repo = Repository(**db)
    assert repo.get_sku_settings() == {}
    with connect(**db) as conn:
        assert conn.execute("SELECT count(*) AS n FROM audit_log"
                            " WHERE action <> 'Warehouse list filled'").fetchone()["n"] == 0


def test_save_logs_each_field_with_sap_code_and_principal(db):
    repo = Repository(**db)
    first = repo.save_sku_settings([K("1", 30, cycle=2)], {"1": "A"})
    assert sorted((e.sap_code, e.supplier, e.field, e.old_value, e.new_value) for e in first) == [
        ("1", "A", "holding_days", None, 30), ("1", "A", "order_cycle_weeks", 4, 2)]
    assert repo.save_sku_settings([K("1", 30, cycle=2)], {"1": "A"}) == []
    assert repo.get_sku_settings() == {"1": K("1", 30, cycle=2)}


def test_save_without_a_known_principal_logs_blank_principal(db):
    repo = Repository(**db)
    [entry] = repo.save_sku_settings([K("9", 30)], {})
    assert (entry.sap_code, entry.supplier) == ("9", "")


def test_delete(db):
    repo = Repository(**db)
    assert not repo.delete_sku_settings("1")
    repo.save_sku_settings([K("1", 30)], {"1": "A"})
    assert repo.delete_sku_settings("1", "A")
    assert repo.get_sku_settings() == {}
    latest = repo.get_settings_log()[0]
    assert (latest.sap_code, latest.supplier, latest.field, latest.old_value) == ("1", "A", "deleted", 30)


def test_old_principal_log_lines_have_no_sap_code(db):
    repo = Repository(**db)
    with connect(**db) as conn:
        conn.execute("INSERT INTO settings_log (supplier, field, old_value, new_value, changed_at)"
                     " VALUES ('A', 'holding_days', NULL, 30, '2026-11-01T00:00:00')")
    [entry] = repo.get_settings_log()
    assert (entry.supplier, entry.sap_code) == ("A", None)


def test_sku_directory_takes_the_latest_run(db):
    repo = Repository(**db)
    with connect(**db) as conn:
        _add_run(conn, 261201000000, [("1", "A", "old name"), ("2", "A", "two")])
        _add_run(conn, 261202000000, [("1", "B", "new name"), ("1", "B", "new name")])   # a row per region
    assert repo.sku_directory() == {"1": ("new name", "B"), "2": ("two", "A")}


def test_sku_directory_is_not_read_again_while_the_runs_are_unchanged(db, monkeypatch):
    repo = Repository(**db)
    with connect(**db) as conn:
        _add_run(conn, 261201000000, [("1", "A", "one")])
    assert repo.sku_directory() == {"1": ("one", "A")}
    # reading every run's JSON again would now fail: the remembered directory is used
    monkeypatch.setattr("app.repository.SKU_DIRECTORY_SQL", "SELECT no_such_column FROM runs")
    assert repo.sku_directory() == {"1": ("one", "A")}


def test_sku_directory_follows_added_changed_and_deleted_runs(db):
    repo = Repository(**db)
    with connect(**db) as conn:
        _add_run(conn, 261201000000, [("1", "A", "one")])
    assert repo.sku_directory() == {"1": ("one", "A")}
    with connect(**db) as conn:
        _add_run(conn, 261202000000, [("2", "B", "two")])
    assert repo.sku_directory() == {"1": ("one", "A"), "2": ("two", "B")}
    with connect(**db) as conn:   # a recalculation rewrites a run in place
        conn.execute("UPDATE runs SET result_json = %s WHERE id = 261202000000",
                     (json.dumps({"skus": [{"sap_code": "2", "supplier": "Bee Co", "description": "two, renamed"}]}),))
    assert repo.sku_directory()["2"] == ("two, renamed", "Bee Co")
    with connect(**db) as conn:
        conn.execute("DELETE FROM runs WHERE id = 261201000000")
    assert repo.sku_directory() == {"2": ("two, renamed", "Bee Co")}
