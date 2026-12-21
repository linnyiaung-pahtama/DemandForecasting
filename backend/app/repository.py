import json
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from typing import Callable, Iterator

import psycopg

from app.db import SKU_DIRECTORY_SQL, connect, init_schema, run_id_for
from app.models import (
    DEFAULT_ORDER_CYCLE_WEEKS,
    ActualSales,
    AuditEntry,
    EditLogEntry,
    HoldingPlan,
    OrderEdit,
    WeekActual,
    ParsedInput,
    POLine,
    POStatusChange,
    PurchaseOrder,
    RunListItem,
    RunRecord,
    SettingsLogEntry,
    SkuSettings,
    StockResult,
    SupplierSettings,
    Warehouse,
)
from app.purchase_orders import po_order_date
from app.warehouses import warehouse_key


MYANMAR = timezone(timedelta(hours=6, minutes=30), "MMT")   # Myanmar has no daylight saving


def now_myanmar() -> datetime:
    """The time in Myanmar, whatever the server's own clock is set to (UTC on AWS)."""
    return datetime.now(MYANMAR)


def _now_local() -> datetime:
    return now_myanmar().replace(tzinfo=None, microsecond=0)


def _now() -> str:
    return _now_local().isoformat(timespec="seconds")


class Repository:
    """PostgreSQL storage. One connection per call (committed on success, rolled back on an error), so it is
    thread-safe."""

    def __init__(self, database_url: str | None = None, schema: str | None = None):
        self.database_url = database_url
        self.schema = schema
        # The SKU directory reads every saved run's JSON, so it is kept with a cheap fingerprint of the runs table
        # and read again only when a run is added, deleted or rewritten.
        self._directory: tuple[tuple, dict[str, tuple[str, str]]] | None = None
        with self._conn() as conn:
            init_schema(conn)  # creates the tables up front

    @contextmanager
    def _conn(self) -> Iterator[psycopg.Connection]:
        with connect(self.database_url, self.schema) as conn:
            yield conn

    def get_principal_settings(self) -> dict[str, SupplierSettings]:
        """The old per-principal settings (kept unread since settings moved to SKUs; see db._copy_principal_settings)."""
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT supplier, holding_days, moq, lead_time_days, order_cycle_weeks FROM supplier_settings"
            ).fetchall()
        return {r["supplier"]: _settings(r) for r in rows}

    def get_sku_settings(self) -> dict[str, SkuSettings]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT sap_code, holding_days, moq, lead_time_days, order_cycle_weeks FROM sku_settings").fetchall()
        return {r["sap_code"]: _sku_settings(r) for r in rows}

    def save_sku_settings(self, items: list[SkuSettings], principals: dict[str, str]) -> list[SettingsLogEntry]:
        """Upsert SKU settings and log each field whose value changed, with the SKU's principal from `principals`
        ("" when unknown). A SKU with no stored row counts as holding None, MOQ 0, lead time None, 4 weeks."""
        now = _now()
        with self._conn() as conn:
            stored = {r["sap_code"]: _sku_settings(r) for r in conn.execute(
                "SELECT sap_code, holding_days, moq, lead_time_days, order_cycle_weeks FROM sku_settings")}
            log_ids: list[int] = []
            for item in items:
                old = stored.get(item.sap_code, SkuSettings(sap_code=item.sap_code, holding_days=None, moq=0,
                                                            lead_time_days=None,
                                                            order_cycle_weeks=DEFAULT_ORDER_CYCLE_WEEKS))
                changed = [f for f in SETTING_FIELDS if getattr(old, f) != getattr(item, f)]
                if not changed:
                    continue
                conn.execute(
                    "INSERT INTO sku_settings (sap_code, holding_days, moq, lead_time_days, order_cycle_weeks,"
                    " updated_at) VALUES (%s, %s, %s, %s, %s, %s)"
                    " ON CONFLICT (sap_code) DO UPDATE SET"
                    " holding_days = excluded.holding_days, moq = excluded.moq,"
                    " lead_time_days = excluded.lead_time_days, order_cycle_weeks = excluded.order_cycle_weeks,"
                    " updated_at = excluded.updated_at",
                    (item.sap_code, item.holding_days, item.moq, item.lead_time_days, item.order_cycle_weeks, now))
                for field in changed:
                    row = conn.execute(
                        "INSERT INTO settings_log (supplier, sap_code, field, old_value, new_value, changed_at)"
                        " VALUES (%s, %s, %s, %s, %s, %s) RETURNING id",
                        (principals.get(item.sap_code, ""), item.sap_code, field, getattr(old, field),
                         getattr(item, field), now),
                    ).fetchone()
                    log_ids.append(int(row["id"]))
                stored[item.sap_code] = item
            rows = [conn.execute("SELECT * FROM settings_log WHERE id = %s", (i,)).fetchone() for i in log_ids]
        return [_log_entry(r) for r in rows]

    def delete_sku_settings(self, sap_code: str, supplier: str = "") -> bool:
        """Remove a SKU's saved settings and log it (field "deleted", old value its holding); False when it had none.
        Plans already made keep the settings they were worked out with."""
        with self._conn() as conn:
            row = conn.execute("DELETE FROM sku_settings WHERE sap_code = %s RETURNING holding_days",
                               (sap_code,)).fetchone()
            if row is None:
                return False
            conn.execute(
                "INSERT INTO settings_log (supplier, sap_code, field, old_value, new_value, changed_at)"
                " VALUES (%s, %s, 'deleted', %s, NULL, %s)", (supplier, sap_code, row["holding_days"], _now()))
        return True

    def get_warehouses(self) -> list[Warehouse]:
        """The warehouse list: PG then PDG, each by name."""
        with self._conn() as conn:
            rows = conn.execute("SELECT source, name, sellable FROM warehouses"
                                " ORDER BY source = 'PDG', key").fetchall()
        return [Warehouse(source=r["source"], name=r["name"], sellable=r["sellable"]) for r in rows]

    def save_warehouses(self, items: list[Warehouse]) -> list[str]:
        """Add or change warehouses (matched by File and warehouse_key, so a name already listed keeps the way it was
        first written) and return each real change in words, e.g. "PG WX-1 added: sellable"."""
        def word(sellable: bool) -> str:
            return "sellable" if sellable else "non-sellable"

        now = _now()
        changes: list[str] = []
        with self._conn() as conn:
            for w in items:
                key = warehouse_key(w.name)
                old = conn.execute("SELECT name, sellable FROM warehouses WHERE source = %s AND key = %s",
                                   (w.source, key)).fetchone()
                if old is None:   # ON CONFLICT: another save may have added it since the SELECT
                    conn.execute("INSERT INTO warehouses (source, key, name, sellable, updated_at)"
                                 " VALUES (%s, %s, %s, %s, %s) ON CONFLICT (source, key) DO UPDATE SET"
                                 " sellable = excluded.sellable, updated_at = excluded.updated_at",
                                 (w.source, key, w.name, w.sellable, now))
                    changes.append(f"{w.source} {w.name} added: {word(w.sellable)}")
                elif old["sellable"] != w.sellable:
                    conn.execute("UPDATE warehouses SET sellable = %s, updated_at = %s WHERE source = %s AND key = %s",
                                 (w.sellable, now, w.source, key))
                    changes.append(f"{w.source} {old['name']}: {word(old['sellable'])} → {word(w.sellable)}")
        return changes

    def delete_warehouse(self, source: str, name: str) -> bool:
        """Remove a warehouse from the list; False when it isn't on it."""
        with self._conn() as conn:
            row = conn.execute("DELETE FROM warehouses WHERE source = %s AND key = %s RETURNING name",
                               (source, warehouse_key(name))).fetchone()
        return row is not None

    def sku_directory(self) -> dict[str, tuple[str, str]]:
        """SAP code -> (name, principal) as in the latest saved plan that has the SKU."""
        with self._conn() as conn:
            # pg_column_size reads no JSON (it is the stored size), so this stays cheap however many runs there are
            mark = conn.execute(
                "SELECT count(*) AS n, max(id) AS last, coalesce(sum(pg_column_size(result_json)), 0) AS size"
                " FROM runs").fetchone()
            key = (mark["n"], mark["last"], mark["size"])
            cached = self._directory
            if cached is not None and cached[0] == key:
                return dict(cached[1])
            rows = conn.execute(SKU_DIRECTORY_SQL).fetchall()
        directory = {r["sap_code"]: (r["description"], r["supplier"]) for r in rows}
        self._directory = (key, directory)
        return dict(directory)

    def get_settings_log(self, limit: int = 200) -> list[SettingsLogEntry]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT * FROM settings_log ORDER BY id DESC LIMIT %s", (limit,)
            ).fetchall()
        return [_log_entry(r) for r in rows]

    def create_run(self, file_name: str, sales_file_name: str, pg_file_name: str | None, pdg_file_name: str | None,
                   sit_file_name: str, parsed: ParsedInput, actual: ActualSales, stock: StockResult,
                   result: HoldingPlan) -> int:
        """Save a new plan; its ID is the time it is saved, as yymmddhhmmss (Myanmar time). Two plans in the same
        second: the later one takes the next free second's ID (its created_at stays the real time)."""
        created = _now_local()
        values = (
            created.isoformat(timespec="seconds"),
            file_name,
            sales_file_name,
            pg_file_name,
            pdg_file_name,
            sit_file_name,
            result.plan_date.isoformat(),
            len({s.sap_code for s in result.skus}),
            parsed.model_dump_json(),
            actual.model_dump_json(),
            stock.model_dump_json(),
            result.model_dump_json(),
        )
        with self._conn() as conn:
            t = created
            while True:
                run_id = run_id_for(t)
                try:
                    with conn.transaction():   # a savepoint: a taken ID rolls back only this attempt
                        conn.execute(
                            "INSERT INTO runs (id, created_at, file_name, sales_file_name, pg_file_name, pdg_file_name,"
                            " sit_file_name, plan_date, sku_count, parsed_json, actual_json, stock_json, result_json)"
                            " VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
                            (run_id, *values),
                        )
                    return run_id
                except psycopg.errors.UniqueViolation:
                    t += timedelta(seconds=1)

    def update_run_result(self, run_id: int, result: HoldingPlan) -> None:
        with self._conn() as conn:
            conn.execute(
                "UPDATE runs SET plan_date = %s, sku_count = %s, result_json = %s WHERE id = %s",
                (result.plan_date.isoformat(), len({s.sap_code for s in result.skus}), result.model_dump_json(), run_id),
            )

    def update_run_inputs(self, run_id: int, parsed: ParsedInput, result: HoldingPlan) -> None:
        """Save a run's changed inputs (its commits) and its recalculated result in place."""
        with self._conn() as conn:
            conn.execute(
                "UPDATE runs SET parsed_json = %s, plan_date = %s, sku_count = %s, result_json = %s WHERE id = %s",
                (parsed.model_dump_json(), result.plan_date.isoformat(), len({s.sap_code for s in result.skus}),
                 result.model_dump_json(), run_id),
            )

    def replace_run_file(self, run_id: int, column: str, file_name: str, parsed: ParsedInput, actual: ActualSales,
                         stock: StockResult | None, result: HoldingPlan) -> None:
        """Save a plan with one input file replaced: that file's name, the inputs read from it, and the result
        recalculated from them, in place."""
        assert column in ("sales_file_name", "pg_file_name", "pdg_file_name", "sit_file_name")
        with self._conn() as conn:
            conn.execute(
                f"UPDATE runs SET {column} = %s, parsed_json = %s, actual_json = %s, stock_json = %s,"
                " plan_date = %s, sku_count = %s, result_json = %s WHERE id = %s",
                (file_name, parsed.model_dump_json(), actual.model_dump_json(),
                 stock.model_dump_json() if stock is not None else None, result.plan_date.isoformat(),
                 len({s.sap_code for s in result.skus}), result.model_dump_json(), run_id),
            )

    def get_run(self, run_id: int) -> RunRecord | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM runs WHERE id = %s", (run_id,)).fetchone()
        if row is None:
            return None
        return RunRecord(
            id=row["id"],
            created_at=row["created_at"],
            file_name=row["file_name"],
            sales_file_name=row["sales_file_name"],
            pg_file_name=row["pg_file_name"],
            pdg_file_name=row["pdg_file_name"],
            sit_file_name=row["sit_file_name"],
            plan_date=row["plan_date"],
            sku_count=row["sku_count"],
            submitted_at=row["submitted_at"],
            saved_at=row["saved_at"],
            parsed=ParsedInput.model_validate_json(row["parsed_json"]),
            actual=ActualSales.model_validate_json(row["actual_json"]),
            stock=StockResult.model_validate_json(row["stock_json"]) if row["stock_json"] else None,
            result=HoldingPlan.model_validate_json(row["result_json"]),
        )

    def list_runs(self) -> list[RunListItem]:
        with self._conn() as conn:
            rows = conn.execute(
                "SELECT id, created_at, file_name, sales_file_name, pg_file_name, pdg_file_name, sit_file_name,"
                " plan_date, sku_count, submitted_at, saved_at"
                " FROM runs WHERE saved_at IS NOT NULL ORDER BY id DESC"
            ).fetchall()
        return [RunListItem(**r) for r in rows]

    def save_run(self, run_id: int) -> bool:
        """Mark a plan as saved now (Myanmar time), so Plans lists it. False if it is missing or was saved already."""
        with self._conn() as conn:
            cur = conn.execute("UPDATE runs SET saved_at = %s WHERE id = %s AND saved_at IS NULL", (_now(), run_id))
            return cur.rowcount == 1

    def clear_working_copies(self, older_than: timedelta = timedelta(days=1)) -> int:
        """Delete plans never saved that were calculated longer ago than `older_than`. Returns how many."""
        cutoff = (_now_local() - older_than).isoformat(timespec="seconds")
        with self._conn() as conn:
            cur = conn.execute("DELETE FROM runs WHERE saved_at IS NULL AND created_at < %s", (cutoff,))
            return cur.rowcount

    def submit_run(self, run_id: int, result: HoldingPlan | None = None) -> bool:
        """Mark a plan as submitted now (Myanmar time), storing `result` as its record in the same update when given
        (a plan with actual sales is submitted as shown). False, changing nothing, if it is missing, was already
        submitted, or another plan for its plan date is submitted: only one plan per plan date is. The lock keeps two
        submits from both passing."""
        with self._conn() as conn:
            conn.execute("SELECT pg_advisory_xact_lock(hashtext('runs.submit'))")
            cur = conn.execute(
                "UPDATE runs r SET submitted_at = %s, result_json = COALESCE(%s, r.result_json)"
                " WHERE r.id = %s AND r.submitted_at IS NULL AND NOT EXISTS"
                " (SELECT 1 FROM runs o WHERE o.plan_date = r.plan_date AND o.submitted_at IS NOT NULL AND o.id <> r.id)",
                (_now(), result.model_dump_json() if result is not None else None, run_id))
            return cur.rowcount == 1

    def submitted_for_date(self, plan_date: date, except_id: int) -> int | None:
        """The submitted plan for this plan date, other than the given plan; None if there is none."""
        with self._conn() as conn:
            row = conn.execute(
                "SELECT id FROM runs WHERE plan_date = %s AND submitted_at IS NOT NULL AND id <> %s ORDER BY id LIMIT 1",
                (plan_date.isoformat(), except_id)).fetchone()
        return row["id"] if row else None

    def delete_run(self, run_id: int) -> bool:
        """Delete a plan, draft or submitted, with its order edits. False if it is missing or has purchase orders,
        which must be deleted first. Its PO numbering is kept, so a PO number is never used twice."""
        with self._conn() as conn:
            cur = conn.execute(
                "DELETE FROM runs WHERE id = %s AND NOT EXISTS (SELECT 1 FROM purchase_orders WHERE run_id = %s)",
                (run_id, run_id))
            if cur.rowcount != 1:
                return False
            conn.execute("DELETE FROM plan_edits WHERE run_id = %s", (run_id,))
            conn.execute("DELETE FROM plan_edit_log WHERE run_id = %s", (run_id,))
            conn.execute("DELETE FROM week_actuals WHERE run_id = %s", (run_id,))
            return True

    def latest_run_id(self) -> int | None:
        with self._conn() as conn:
            row = conn.execute("SELECT MAX(id) AS m FROM runs").fetchone()
        return row["m"]

    # ---- edits on a submitted plan ----

    def get_edits(self, run_id: int) -> list[OrderEdit]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM plan_edits WHERE run_id = %s ORDER BY sap_code, city, order_date",
                                (run_id,)).fetchall()
        return [OrderEdit(sap_code=r["sap_code"], city=r["city"] or None, date=r["order_date"], qty=r["qty"])
                for r in rows]

    def save_history(self, history: dict[tuple[str, str], dict[str, float]], conn=None) -> int:
        """Add monthly sales to the history, replacing months already there. Returns the points written."""
        rows = [(code, city, m, v) for (code, city), months in history.items() for m, v in months.items()]
        if conn is None:
            with self._conn() as c:
                return self.save_history(history, c)
        with conn.cursor() as cur:
            cur.executemany(
                "INSERT INTO sales_history (sap_code, city, month, cartons) VALUES (%s, %s, %s, %s)"
                " ON CONFLICT (sap_code, city, month) DO UPDATE SET cartons = excluded.cartons", rows)
        return len(rows)

    def get_history(self) -> dict[tuple[str, str], dict[str, float]]:
        with self._conn() as conn:
            rows = conn.execute("SELECT sap_code, city, month, cartons FROM sales_history").fetchall()
        out: dict[tuple[str, str], dict[str, float]] = {}
        for r in rows:
            out.setdefault((r["sap_code"], r["city"]), {})[r["month"]] = r["cartons"]
        return out

    def gather_history(self, from_actual) -> None:
        """When the history is empty but plans exist (a database from before the history table), gather it from
        every plan's sales file, oldest plan first so a later plan's figures win."""
        with self._conn() as conn:
            if conn.execute("SELECT 1 FROM sales_history LIMIT 1").fetchone() is not None:
                return
            for r in conn.execute("SELECT actual_json FROM runs ORDER BY created_at, id").fetchall():
                self.save_history(from_actual(ActualSales.model_validate_json(r["actual_json"])), conn)

    def runs_by_month(self) -> list[tuple[int, str, str, str | None]]:
        """(id, MTD month, created at, submitted at) of every saved plan, for choosing one plan per month."""
        with self._conn() as conn:
            rows = conn.execute("SELECT id, parsed_json::json->>'mtd_month' AS mtd, created_at, submitted_at"
                                " FROM runs WHERE saved_at IS NOT NULL").fetchall()
        return [(int(r["id"]), r["mtd"], r["created_at"], r["submitted_at"]) for r in rows]

    def get_parsed(self, run_id: int) -> ParsedInput | None:
        with self._conn() as conn:
            row = conn.execute("SELECT parsed_json FROM runs WHERE id = %s", (run_id,)).fetchone()
        return None if row is None else ParsedInput.model_validate_json(row["parsed_json"])

    def add_audit(self, action: str, detail: str, run_id: int | None = None) -> None:
        """A line on the audit trail, timed now (Myanmar time)."""
        with self._conn() as conn:
            conn.execute("INSERT INTO audit_log (at, action, detail, run_id) VALUES (%s, %s, %s, %s)",
                         (_now(), action, detail, run_id))

    def get_audit(self, limit: int = 1000) -> list[AuditEntry]:
        """The audit trail, newest first."""
        with self._conn() as conn:
            rows = conn.execute("SELECT at, action, detail, run_id FROM audit_log ORDER BY id DESC LIMIT %s",
                                (limit,)).fetchall()
        return [AuditEntry(**r) for r in rows]

    def get_edit_log(self, run_id: int) -> list[EditLogEntry]:
        """Every change made to the plan's orders, newest first."""
        with self._conn() as conn:
            rows = conn.execute("SELECT entry_json FROM plan_edit_log WHERE run_id = %s ORDER BY id DESC",
                                (run_id,)).fetchall()
        return [EditLogEntry.model_validate_json(r["entry_json"]) for r in rows]

    def save_edits(self, run_id: int, edits: list[OrderEdit], log: list[EditLogEntry]) -> None:
        """Replace the plan's edits and add the log lines, together."""
        with self._conn() as conn:
            conn.execute("DELETE FROM plan_edits WHERE run_id = %s", (run_id,))
            for e in edits:
                conn.execute("INSERT INTO plan_edits (run_id, sap_code, city, order_date, qty)"
                             " VALUES (%s, %s, %s, %s, %s)",
                             (run_id, e.sap_code, e.city or "", e.date.isoformat(), e.qty))
            for entry in log:
                conn.execute("INSERT INTO plan_edit_log (run_id, entry_json) VALUES (%s, %s)",
                             (run_id, entry.model_dump_json()))

    # ---- actual sales by week on a saved plan ----

    def get_actuals(self, run_id: int) -> list[WeekActual]:
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM week_actuals WHERE run_id = %s ORDER BY sap_code, city, week",
                                (run_id,)).fetchall()
        return [WeekActual(sap_code=r["sap_code"], city=r["city"] or None, week=r["week"], cartons=r["cartons"])
                for r in rows]

    def save_actuals(self, run_id: int, actuals: list[WeekActual]) -> None:
        """Replace the plan's actual sales."""
        self.change_actuals(run_id, lambda _current: (actuals, ["replaced"]))

    def change_actuals(self, run_id: int,
                       change: Callable[[list[WeekActual]], tuple[list[WeekActual], list[str]]]) -> list[str]:
        """Read the plan's actual sales, let `change` work out the new set (it may raise to refuse), and write it, all
        in one transaction under a lock per plan, so two saves at once can't lose one. Returns change's log; nothing is
        written when it is empty."""
        with self._conn() as conn:
            conn.execute("SELECT pg_advisory_xact_lock(hashtextextended('week_actuals:' || %s::text, 0))", (run_id,))
            rows = conn.execute("SELECT * FROM week_actuals WHERE run_id = %s ORDER BY sap_code, city, week",
                                (run_id,)).fetchall()
            current = [WeekActual(sap_code=r["sap_code"], city=r["city"] or None, week=r["week"], cartons=r["cartons"])
                       for r in rows]
            actuals, log = change(current)
            if not log:
                return log
            now = _now()
            conn.execute("DELETE FROM week_actuals WHERE run_id = %s", (run_id,))
            for a in actuals:
                conn.execute("INSERT INTO week_actuals (run_id, sap_code, city, week, cartons, updated_at)"
                             " VALUES (%s, %s, %s, %s, %s, %s)",
                             (run_id, a.sap_code, a.city or "", a.week.isoformat(), a.cartons, now))
            return log

    # ---- purchase orders ----

    def create_pos(self, run_id: int, groups: dict[str, list[POLine]]) -> list[PurchaseOrder]:
        """One draft PO per principal, numbered on from the plan's last PO number (never reused)."""
        now = _now()
        with self._conn() as conn:
            last = conn.execute(
                "INSERT INTO po_numbers (run_id, last_n) VALUES (%s, %s)"
                " ON CONFLICT (run_id) DO UPDATE SET last_n = po_numbers.last_n + excluded.last_n RETURNING last_n",
                (run_id, len(groups))).fetchone()["last_n"]
            first = last - len(groups) + 1
            made = [PurchaseOrder(id=f"PO-{run_id}-{first + i}", run_id=run_id, supplier=supplier, status="Draft",
                                  order_date=po_order_date(lines), created_at=now, lines=lines,
                                  history=[POStatusChange(status="Draft", at=now)])
                    for i, (supplier, lines) in enumerate(groups.items())]
            for po in made:
                conn.execute(
                    "INSERT INTO purchase_orders (id, run_id, supplier, status, order_date, created_at, lines_json,"
                    " history_json) VALUES (%s, %s, %s, %s, %s, %s, %s, %s)", _po_values(po))
        return made

    def list_pos(self) -> list[PurchaseOrder]:
        """Every PO, newest first."""
        with self._conn() as conn:
            rows = conn.execute("SELECT * FROM purchase_orders ORDER BY created_at DESC, id DESC").fetchall()
        return [_po(r) for r in rows]

    def get_po(self, po_id: str) -> PurchaseOrder | None:
        with self._conn() as conn:
            row = conn.execute("SELECT * FROM purchase_orders WHERE id = %s", (po_id,)).fetchone()
        return _po(row) if row else None

    def save_po(self, po: PurchaseOrder) -> None:
        """Store a PO's status, lines and history."""
        with self._conn() as conn:
            conn.execute(
                "UPDATE purchase_orders SET status = %s, lines_json = %s, history_json = %s WHERE id = %s",
                (po.status, json.dumps([l.model_dump(mode="json") for l in po.lines]),
                 json.dumps([h.model_dump() for h in po.history]), po.id))

    def delete_po(self, po_id: str) -> bool:
        with self._conn() as conn:
            return conn.execute("DELETE FROM purchase_orders WHERE id = %s", (po_id,)).rowcount == 1


SETTING_FIELDS = ("holding_days", "moq", "lead_time_days", "order_cycle_weeks")


def _settings(row: dict) -> SupplierSettings:
    return SupplierSettings(supplier=row["supplier"], holding_days=row["holding_days"],
                            moq=row["moq"], lead_time_days=row["lead_time_days"],
                            order_cycle_weeks=row["order_cycle_weeks"])


def _po_values(po: PurchaseOrder) -> tuple:
    return (po.id, po.run_id, po.supplier, po.status, po.order_date.isoformat(), po.created_at,
            json.dumps([l.model_dump(mode="json") for l in po.lines]),
            json.dumps([h.model_dump() for h in po.history]))


def _po(row: dict) -> PurchaseOrder:
    return PurchaseOrder(id=row["id"], run_id=row["run_id"], supplier=row["supplier"], status=row["status"],
                         order_date=date.fromisoformat(row["order_date"]), created_at=row["created_at"],
                         lines=[POLine.model_validate(l) for l in json.loads(row["lines_json"])],
                         history=[POStatusChange.model_validate(h) for h in json.loads(row["history_json"])])


def _sku_settings(row: dict) -> SkuSettings:
    return SkuSettings(sap_code=row["sap_code"], holding_days=row["holding_days"], moq=row["moq"],
                       lead_time_days=row["lead_time_days"], order_cycle_weeks=row["order_cycle_weeks"])


def _log_entry(row: dict) -> SettingsLogEntry:
    return SettingsLogEntry(
        id=row["id"],
        supplier=row["supplier"],
        sap_code=row.get("sap_code"),
        field=row["field"],
        old_value=row["old_value"],
        new_value=row["new_value"],
        changed_at=row["changed_at"],
    )
