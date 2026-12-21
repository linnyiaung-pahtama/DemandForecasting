"""HTTP API: wires parsing, planning and storage to FastAPI routes."""
import json
from datetime import date, datetime

from typing import Annotated, Any, Literal
from urllib.parse import quote

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import ValidationError

from app.commit_file import parse_commit_file
from app.commits import apply_commits, remove_commits
from app.actuals import ctn, check_actuals, stale_actuals, updated_plan, week_label
from app.edits import CITY_NAME, apply_edits, check_edits, merge_edits
from app.selection import exclude_skus
from app.holding import drop_monthly_order_plan, forecast_window, plan_all, plan_date_bounds, validate_plan_date
from app.export import XLSX_MEDIA_TYPE, build_export, build_po_export
from app.models import (DEFAULT_ORDER_CYCLE_WEEKS, ActualChange, ActualSales, AuditEntry, Commit, InputFileError,
                        HistoryImportResult, HistorySummary, HoldingPlan, InspectResponse, ParsedInput,
                        OrderEdit, POCreate, POStatusChange, POUpdate, PurchaseOrder, RunListItem,
                        RunRecord, SettingsLogEntry, SkuOption, SkuSettings, SkuSettingView, StockResult,
                        SupplierSummary, Warehouse)
from app.parsing import drop_unused_warnings, parse_input
from app.history_import import import_history
from app.intelligence import (Accuracy, Baseline, PlanSnapshot, baseline, forecast_accuracy, history_from_actual,
                              plans_to_score)
from app.purchase_orders import lines_by_supplier
from app.repository import Repository, now_myanmar
from app.sales import actual_cartons, parse_sales
from app.scenario import ScenarioRequest, ScenarioResult, run_scenario
from app.sit import SIT_NAME, apply_sit, parse_sit
from app.stock import (PDG_NAME, PG_NAME, apply_stock, parse_pdg, parse_pg, replace_stock_report,
                       uncovered_skus)
from app.summary import summarize_suppliers
from app.settings_file import build_settings_export, parse_settings_file, setting_problem
from app.templates import build_sample, build_template
from app.warehouses import MAX_NAME as WAREHOUSE_MAX_NAME
from app.warehouses import build_warehouse_export, parse_warehouse_file, warehouse_lookup, warehouse_name

Version = Literal["original", "updated"]   # a submitted plan as submitted, or with its edits


ONE_STOCK_FILE = "Upload the PG Expiry Check, the PDG Stock List, or both."
# The input files a draft plan can take a new copy of, with the column keeping its name and how it is called.
# The Sales Forecast isn't one: its rows are the plan's rows.
REPLACEABLE = {"sales": ("sales_file_name", "Actual Sales"), "pg": ("pg_file_name", PG_NAME),
               "pdg": ("pdg_file_name", PDG_NAME), "sit": ("sit_file_name", SIT_NAME)}
NEW_FORECAST = "A new Sales Forecast needs a new plan: make one on New plan."


def _parse_uploads(data_file: UploadFile, sales_file: UploadFile, pg_file: UploadFile | None,
                   pdg_file: UploadFile | None, sit_file: UploadFile, warehouses: dict[tuple[str, str], bool],
                   ) -> tuple[ParsedInput, ActualSales, StockResult, list[str]]:
    """Parse the uploads in order; the first unusable file is reported under its own name. One of the two stock
    reports may be left out (a plan for the other BU only): the last item is then the SKUs it doesn't cover."""
    if pg_file is None and pdg_file is None:
        raise HTTPException(status_code=400, detail=ONE_STOCK_FILE)
    try:
        parsed = parse_input(data_file.file.read())
    except InputFileError as exc:
        raise HTTPException(status_code=400, detail=f"Sales Forecast file: {exc}") from exc
    if any(s.cities is None for s in parsed.skus):
        raise HTTPException(status_code=400, detail=(
            "Sales Forecast file: the Data sheet has no Yangon and Mandalay forecast columns "
            "(headers like \"Oct'26\" or '2026 Oct IMS week 1' under 'YGN IMS' and 'MDY IMS' labels)."))
    try:
        actual = actual_cartons(parse_sales(sales_file.file.read()), parsed)
    except InputFileError as exc:
        raise HTTPException(status_code=400, detail=f"Actual Sales file: {exc}") from exc
    try:
        pg = parse_pg(pg_file.file.read(), warehouses) if pg_file is not None else None
    except InputFileError as exc:
        raise HTTPException(status_code=400, detail=f"{PG_NAME}: {exc}") from exc
    try:
        pdg = parse_pdg(pdg_file.file.read(), warehouses) if pdg_file is not None else None
    except InputFileError as exc:
        raise HTTPException(status_code=400, detail=f"{PDG_NAME}: {exc}") from exc
    try:
        sit = parse_sit(sit_file.file.read())
    except InputFileError as exc:
        raise HTTPException(status_code=400, detail=f"{SIT_NAME}: {exc}") from exc
    parsed, stock = apply_stock(parsed, pg, pdg)
    parsed, sit_summary, sit_warnings = apply_sit(parsed, sit)
    stock = stock.model_copy(update={"sit": sit_summary, "sit_warnings": sit_warnings})
    return parsed, actual, stock, (uncovered_skus(parsed, pg or pdg) if pg is None or pdg is None else [])


def _name(file: UploadFile | None) -> str | None:
    """An uploaded file's name ("" when the browser gave none); None for a stock report left out."""
    return None if file is None else file.filename or ""


def _parse_plan_date(text: str | None) -> date | None:
    if text is None or not text.strip():
        return None
    try:
        return date.fromisoformat(text.strip())
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=f"Plan date '{text}' is not a valid date (use YYYY-MM-DD).") from exc


def _parse_commits(text: str | None) -> list[Commit]:
    """The commits form field: a JSON list of commit objects; blank means none. ValueError when unreadable."""
    if text is None or not text.strip():
        return []
    try:
        items = json.loads(text)
        if not isinstance(items, list):
            raise ValueError
        return [Commit.model_validate(item) for item in items]
    except (ValueError, ValidationError):
        raise ValueError("Commits could not be read: each needs a SAP code, cartons, an arrival date ("
                         "YYYY-MM-DD) and a region (YGN or MDY).") from None


def _parse_excluded(text: str | None) -> list[str]:
    """The excluded_skus form field: a JSON list of SAP codes; blank means none. ValueError when unreadable."""
    if text is None or not text.strip():
        return []
    try:
        codes = json.loads(text)
    except ValueError:
        codes = None
    if not isinstance(codes, list) or not all(isinstance(c, str) for c in codes):
        raise ValueError("The SKUs left out could not be read: send a list of SAP codes.")
    return codes


def _when(t: datetime) -> str:
    """A submission time for messages, e.g. "8 Dec 2026, 09:40"."""
    return f"{t.day} {t:%b %Y, %H:%M}"


def _day(d: date) -> str:
    """A date for the audit trail, e.g. "8 Dec 2026"."""
    return f"{d.day} {d:%b %Y}"


def _count(n: int, thing: str) -> str:
    """ "1 order", "3 orders" """
    return f"{n} {thing}{'' if n == 1 else 's'}"


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _parse_settings(items: list[Any]) -> list[SkuSettings]:
    """Validate the raw PUT body so every bad value is reported with its SAP code."""
    settings: list[SkuSettings] = []
    for raw in items:
        if (not isinstance(raw, dict) or not isinstance(raw.get("sap_code"), str) or not raw["sap_code"].strip()
                or any(key not in raw for key in ("holding_days", "moq", "lead_time_days", "order_cycle_weeks"))):
            raise HTTPException(
                status_code=422,
                detail="Each setting needs a SAP code and holding_days, moq, lead_time_days "
                       "and order_cycle_weeks values.")
        code, holding, moq, lead = raw["sap_code"].strip(), raw["holding_days"], raw["moq"], raw["lead_time_days"]
        cycle = raw["order_cycle_weeks"]
        nan = float("nan")   # anything that isn't a number fails its own range check below, with that field's message

        def num(v, blank_ok: bool):
            return v if (v is None and blank_ok) or (v is not None and _is_number(v)) else nan

        problem = setting_problem(code, num(holding, True), num(moq, False), num(lead, True), num(cycle, False))
        if problem:
            raise HTTPException(status_code=422, detail=f"SKU {problem}")
        settings.append(SkuSettings(sap_code=code, holding_days=None if holding is None else float(holding),
                                    moq=float(moq), lead_time_days=None if lead is None else int(lead),
                                    order_cycle_weeks=int(cycle)))
    return settings


def create_app(database_url: str | None = None, schema: str | None = None) -> FastAPI:
    """App factory. Start the server with: uvicorn app.main:create_app --factory --app-dir backend
    The database is DATABASE_URL (backend/.env) unless given; `schema` is for the tests."""
    repo = Repository(database_url, schema)
    repo.gather_history(history_from_actual)
    app = FastAPI(title="Order Plan Tool")
    app.add_middleware(CORSMiddleware, allow_origins=["http://localhost:5173"],
                       allow_methods=["*"], allow_headers=["*"])

    def get_run_or_404(run_id: int, version: Version | None = None) -> RunRecord:
        """The plan, with its edits laid on top ("updated", the default once it has edits) or as submitted
        ("original")."""
        run = repo.get_run(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found.")
        submitted = run.submitted_at is not None
        edits = repo.get_edits(run_id) if submitted else []
        log = repo.get_edit_log(run_id) if submitted else []
        actuals = repo.get_actuals(run_id)
        updated = bool(edits or actuals) and version != "original"
        result = updated_plan(run.result, edits, actuals, submitted) if updated else run.result
        return run.model_copy(update={"parsed": drop_unused_warnings(run.parsed),
                                      "result": drop_monthly_order_plan(result),
                                      "edit_count": len(edits), "edit_log": log, "actuals": actuals,
                                      "version": "updated" if updated else "original",
                                      "settings_changed": [] if run.submitted_at else settings_changed(run.result),
                                      "date_submitted_by": None if run.submitted_at
                                      else repo.submitted_for_date(run.plan_date, run.id)})

    def settings_changed(result: HoldingPlan) -> list[str]:
        """SAP codes whose current settings differ from those the plan was calculated with. A setting the plan didn't
        record (plans from before it existed) isn't compared: those plans already ask for a recalculation."""
        stored = repo.get_sku_settings()
        changed = []
        for used in result.settings_used:
            now = stored.get(used.sap_code)
            current = (now.holding_days if now else None, (now.moq or 0.0) if now else 0.0,
                       now.lead_time_days if now else None,
                       (now.order_cycle_weeks or DEFAULT_ORDER_CYCLE_WEEKS) if now else DEFAULT_ORDER_CYCLE_WEEKS)
            then = (used.holding_days, used.moq, used.lead_time_days, used.order_cycle_weeks)
            if any(t is not None and t != c for t, c in zip(then[1:], current[1:])) or then[0] != current[0]:
                changed.append(used.sap_code)
        return sorted(changed)

    @app.get("/api/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    @app.post("/api/inspect", response_model=InspectResponse)
    def inspect(data_file: UploadFile = File(...), sales_file: UploadFile = File(...),
                pg_file: UploadFile | None = File(None), pdg_file: UploadFile | None = File(None),
                sit_file: UploadFile = File(...)) -> InspectResponse:
        parsed, actual, stock, left_out = _parse_uploads(data_file, sales_file, pg_file, pdg_file, sit_file,
                                                         warehouse_lookup(repo.get_warehouses()))
        min_date, max_date = plan_date_bounds(parsed)
        return InspectResponse(
            file_name=data_file.filename or "", sales_file_name=sales_file.filename or "",
            pg_file_name=_name(pg_file), pdg_file_name=_name(pdg_file),
            sit_file_name=sit_file.filename or "", stock=stock, left_out_skus=left_out,
            sku_count=len(parsed.skus), supplier_count=len({s.supplier for s in parsed.skus}),
            forecast_months=parsed.forecast_months, actual_months=actual.months,
            forecast_window=forecast_window(parsed),
            skus_with_sales=actual.skus_with_sales, mtd_label=parsed.mtd_label,
            mtd_end=parsed.mtd_end, default_plan_date=parsed.default_plan_date,
            min_plan_date=min_date, max_plan_date=max_date,
            warnings=parsed.warnings + actual.warnings + stock.warnings + stock.sit_warnings,
            skus=[SkuOption(sap_code=s.sap_code, description=s.description, supplier=s.supplier)
                  for s in parsed.skus],
            weekly_months=parsed.weekly_months)

    @app.post("/api/runs", response_model=RunRecord)
    def create_run(data_file: UploadFile = File(...), sales_file: UploadFile = File(...),
                   pg_file: UploadFile | None = File(None), pdg_file: UploadFile | None = File(None),
                   sit_file: UploadFile = File(...), plan_date: str | None = Form(None),
                   commits: str | None = Form(None), excluded_skus: str | None = Form(None)) -> RunRecord:
        # With one stock report, New plan sends the SKUs it doesn't cover among excluded_skus (the planner may tick
        # some back in: they are then planned with that report's stock only).
        parsed, actual, stock, _ = _parse_uploads(data_file, sales_file, pg_file, pdg_file, sit_file,
                                                         warehouse_lookup(repo.get_warehouses()))
        chosen = _parse_plan_date(plan_date) or parsed.default_plan_date
        try:
            validate_plan_date(parsed, chosen)
            # excluded_skus: a JSON list of the SAP codes unticked on New plan
            parsed = exclude_skus(parsed, _parse_excluded(excluded_skus))
            # commits: a JSON list of {sap_code, cartons, arrival_week (any day of its week of the month), region}, entered on New plan
            parsed = apply_commits(parsed, _parse_commits(commits), chosen)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        result = plan_all(parsed, actual, repo.get_sku_settings(), chosen)
        repo.clear_working_copies()  # plans calculated but never saved, from before yesterday
        run_id = repo.create_run(data_file.filename or "", sales_file.filename or "",
                                 _name(pg_file), _name(pdg_file), sit_file.filename or "",
                                 parsed, actual, stock, result)
        repo.save_history(history_from_actual(actual))
        repo.add_audit("Plan calculated", f"Plan {run_id} · plan date {_day(chosen)} · {len(result.skus)} rows · "
                       f"{_count(len(parsed.commits), 'commit')}", run_id)
        return get_run_or_404(run_id)

    @app.get("/api/runs", response_model=list[RunListItem])
    def list_runs() -> list[RunListItem]:
        return repo.list_runs()

    @app.get("/api/runs/{run_id}", response_model=RunRecord)
    def get_run(run_id: int, version: Version | None = None) -> RunRecord:
        return get_run_or_404(run_id, version)

    @app.put("/api/runs/{run_id}/edits", response_model=RunRecord)
    def edit_orders(run_id: int, items: list[Any]) -> RunRecord:
        """Change order quantities of a submitted plan. The plan as submitted stays as it was; the edits are kept
        apart, and a change back to the submitted quantity removes that edit. All or nothing."""
        run = get_run_or_404(run_id, "original")
        if run.submitted_at is None:
            raise HTTPException(status_code=409, detail=(
                "Submit the plan first. A draft plan is changed by recalculating it or by its commits."))
        try:
            changes = [OrderEdit.model_validate(item) for item in items]
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=(
                "Edits could not be read: each needs a SAP code, a region, the order's date (YYYY-MM-DD) and a "
                "whole number of cartons.")) from exc
        try:
            check_edits(run.result, changes)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        edits, log = merge_edits(run.result, repo.get_edits(run_id), changes,
                                 now_myanmar().replace(tzinfo=None, microsecond=0))
        if log:
            repo.save_edits(run_id, edits, log)
            repo.add_audit("Submitted plan edited", f"Plan {run_id} · {_count(len(log), 'order')} changed", run_id)
        return get_run_or_404(run_id)

    @app.put("/api/runs/{run_id}/actuals", response_model=RunRecord)
    def enter_actuals(run_id: int, items: list[Any]) -> RunRecord:
        """Enter, change or clear (cartons null) actual sales by week on a saved or submitted plan. The row's stock
        follows them and its later orders are worked out again; a submitted plan's orders stay as submitted beside
        them. All or nothing."""
        run = get_run_or_404(run_id, "original")
        if run.saved_at is None:
            raise HTTPException(status_code=409, detail=f"Save plan {run_id} first, then enter actual sales in it.")
        try:
            changes = [ActualChange.model_validate(item) for item in items]
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=(
                "Actual sales could not be read: each needs a SAP code, a region, a week (YYYY-MM-DD) and cartons "
                "(or null to clear).")) from exc
        submitted = run.submitted_at is not None
        try:
            actuals, log = check_actuals(run.result, repo.get_edits(run_id) if submitted else [],
                                         repo.get_actuals(run_id), changes, now_myanmar().date(), submitted)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        if log:
            repo.save_actuals(run_id, actuals)
            for line in log:
                repo.add_audit("Actual sales entered", f"Plan {run_id} · {line}", run_id)
        return get_run_or_404(run_id)

    def drop_stale_actuals(run_id: int) -> None:
        """After a saved plan is recalculated: delete the actuals that no longer fit it, each with an audit line."""
        actuals = repo.get_actuals(run_id)
        if not actuals:
            return
        stored = repo.get_run(run_id)
        stale = stale_actuals(stored.result, actuals)
        if not stale:
            return
        gone = {id(a) for a, _ in stale}
        repo.save_actuals(run_id, [a for a in actuals if id(a) not in gone])
        for a, reason in stale:
            where = f"{a.sap_code} {CITY_NAME.get(a.city or '', '')}".strip()
            repo.add_audit("Actual sales removed",
                           f"Plan {run_id} · {where} · {week_label(a.week)} ({ctn(a.cartons)} ctn): {reason}", run_id)

    def ensure_not_submitted(run: RunRecord, action: str) -> None:
        """A submitted plan is frozen: its numbers stay as submitted, and changes go in a new plan."""
        if run.submitted_at is not None:
            raise HTTPException(status_code=409, detail=(
                f"Plan {run.id} was submitted on {_when(run.submitted_at)}, so it can't be {action}. "
                "Make a new plan to change it."))

    def ensure_saved(run: RunRecord, action: str) -> None:
        """A plan is a working copy until saved: Plans doesn't list it, and it can't be submitted or ordered from."""
        if run.saved_at is None:
            raise HTTPException(status_code=409, detail=f"Save plan {run.id} first, then {action} it.")

    @app.post("/api/runs/{run_id}/save", response_model=RunRecord)
    def save(run_id: int) -> RunRecord:
        """Keep a calculated plan: Plans lists it from now on. Saving again changes nothing."""
        get_run_or_404(run_id)
        if repo.save_run(run_id):
            repo.add_audit("Plan saved", f"Plan {run_id}", run_id)
        return get_run_or_404(run_id)

    @app.post("/api/runs/{run_id}/submit", response_model=RunRecord)
    def submit(run_id: int) -> RunRecord:
        run = get_run_or_404(run_id)
        ensure_saved(run, "submit")
        actuals = repo.get_actuals(run_id)
        stored = repo.get_run(run_id).result if actuals and run.submitted_at is None else None
        if stored is not None:   # submitted as shown: the orders with the actuals laid on become the record
            repo.update_run_result(run_id, updated_plan(stored, [], actuals, False))
        if not repo.submit_run(run_id):   # the plan exists: it, or another plan for its date, is submitted already
            if stored is not None:
                repo.update_run_result(run_id, stored)
            run = get_run_or_404(run_id)
            if run.date_submitted_by is not None:
                raise HTTPException(status_code=409, detail=(
                    f"Plan {run.date_submitted_by} for {_day(run.plan_date)} is already submitted. "
                    "Only one plan per plan date can be submitted."))
            submitted = run.submitted_at
            raise HTTPException(status_code=409,
                                detail=f"Plan {run_id} was already submitted on {_when(submitted)}.")
        repo.add_audit("Plan submitted", f"Plan {run_id}", run_id)
        return get_run_or_404(run_id)

    @app.delete("/api/runs/{run_id}", status_code=204)
    def delete_run(run_id: int) -> Response:
        """Delete a plan from Plans, draft or submitted, with its order edits. A plan that POs were made from stays
        until they are deleted, so no PO is left without its plan."""
        run = get_run_or_404(run_id)
        pos = [p.id for p in repo.list_pos() if p.run_id == run_id]
        if pos or not repo.delete_run(run_id):
            pos = pos or [p.id for p in repo.list_pos() if p.run_id == run_id]
            if not pos:   # deleted meanwhile by someone else
                raise HTTPException(status_code=404, detail=f"Run {run_id} not found.")
            raise HTTPException(status_code=409, detail=(
                f"Plan {run_id} has {_count(len(pos), 'purchase order')} "
                f"({', '.join(sorted(pos, key=lambda p: int(p.rsplit('-', 1)[1]))[:3])}{f' and {len(pos) - 3} more' if len(pos) > 3 else ''}). "
                f"Delete {'it' if len(pos) == 1 else 'them'} on Purchase orders first, then delete the plan."))
        repo.add_audit("Plan deleted", f"Plan {run_id}" + (" (submitted)" if run.submitted_at else ""), run_id)
        return Response(status_code=204)

    @app.post("/api/runs/{run_id}/recalculate", response_model=RunRecord)
    def recalculate(run_id: int) -> RunRecord:
        run = get_run_or_404(run_id)
        ensure_not_submitted(run, "recalculated")
        result = plan_all(run.parsed, run.actual, repo.get_sku_settings(), run.result.plan_date)
        repo.update_run_result(run_id, result)
        repo.add_audit("Plan recalculated", f"Plan {run_id}", run_id)
        drop_stale_actuals(run_id)
        return get_run_or_404(run_id)

    @app.put("/api/runs/{run_id}/commits", response_model=RunRecord)
    def replace_commits(run_id: int, items: list[Any]) -> RunRecord:
        """Replace a saved plan's commits and recalculate it in place with the current settings."""
        run = get_run_or_404(run_id)
        ensure_not_submitted(run, "changed")
        try:
            commits = [Commit.model_validate(item) for item in items]
        except ValidationError as exc:
            raise HTTPException(status_code=422, detail=(
                "Commits could not be read: each needs a SAP code, cartons, an arrival date ("
                "YYYY-MM-DD) and a region (YGN or MDY).")) from exc
        stored = repo.get_run(run_id)   # as saved (get_run_or_404 drops unused warnings for display)
        plan_date = run.result.plan_date
        try:
            parsed = apply_commits(remove_commits(stored.parsed), commits, plan_date)
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        result = plan_all(parsed, stored.actual, repo.get_sku_settings(), plan_date)
        repo.update_run_inputs(run_id, parsed, result)
        repo.add_audit("Commits saved", f"Plan {run_id} · {_count(len(commits), 'commit')}", run_id)
        drop_stale_actuals(run_id)
        return get_run_or_404(run_id)

    @app.post("/api/runs/{run_id}/files/{kind}", response_model=RunRecord)
    def replace_file(run_id: int, kind: str, file: UploadFile = File(...)) -> RunRecord:
        """Swap one input file of a draft plan for a new copy (or add the stock report it was made without) and
        recalculate the plan in place with the current settings. Its plan date, the SKUs left out and its commits
        stay. The other files' data is used as the plan holds it: nothing else is uploaded again."""
        if kind not in REPLACEABLE:
            raise HTTPException(status_code=422, detail=NEW_FORECAST if kind == "forecast"
                                else f"'{kind}' is not an input file that can be replaced.")
        run = get_run_or_404(run_id)
        ensure_not_submitted(run, "changed")
        stored = repo.get_run(run_id)   # as saved (get_run_or_404 drops unused warnings for display)
        parsed, actual, stock = stored.parsed, stored.actual, stored.stock
        column, name = REPLACEABLE[kind]
        if kind != "sales" and stock is None:
            raise HTTPException(status_code=409, detail=(
                f"Plan {run_id} was made before the stock reports were used, so its {name} can't be replaced. "
                "Make a new plan instead."))
        data = file.file.read()
        try:
            if kind == "sales":
                actual = actual_cartons(parse_sales(data), parsed)
            elif kind == "sit":
                commits = parsed.commits
                parsed, summary, warnings = apply_sit(remove_commits(parsed), parse_sit(data))
                parsed = apply_commits(parsed, commits, run.result.plan_date, saved=True)
                stock = stock.model_copy(update={"sit": summary, "sit_warnings": warnings})
            else:
                report = (parse_pg if kind == "pg" else parse_pdg)(data, warehouse_lookup(repo.get_warehouses()))
                parsed, stock = replace_stock_report(parsed, stock, report)
        except InputFileError as exc:
            raise HTTPException(status_code=400, detail=f"{name}: {exc}") from exc
        except ValueError as exc:   # the plan's commits no longer fit it (e.g. a SKU gone from the plan)
            raise HTTPException(status_code=422, detail=f"{name}: {exc}") from exc
        result = plan_all(parsed, actual, repo.get_sku_settings(), run.result.plan_date)
        repo.replace_run_file(run_id, column, file.filename or "", parsed, actual, stock, result)
        if kind == "sales":
            repo.save_history(history_from_actual(actual))
        repo.add_audit("Input file replaced", f"Plan {run_id} · {name}: {file.filename or ''}", run_id)
        drop_stale_actuals(run_id)
        return get_run_or_404(run_id)

    @app.get("/api/runs/{run_id}/suppliers", response_model=list[SupplierSummary])
    def run_suppliers(run_id: int, version: Version | None = None) -> list[SupplierSummary]:
        return summarize_suppliers(get_run_or_404(run_id, version).result)

    @app.get("/api/runs/{run_id}/scenario", response_model=ScenarioResult)
    def run_scenario_view(run_id: int, req: Annotated[ScenarioRequest, Query()]) -> ScenarioResult:
        """The plan worked out again from its inputs and its own settings, with and without the changes asked for.
        Nothing is saved."""
        stored = repo.get_run(run_id)
        if stored is None:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found.")
        return run_scenario(stored.parsed, stored.actual, stored.result.settings_used, stored.result.plan_date, req)

    @app.post("/api/commits/read", response_model=list[Commit])
    def read_commit_file(file: UploadFile = File(...)) -> list[Commit]:
        """The commits Excel file's rows as commit lines, for the commit editor to check and add. Nothing is saved."""
        try:
            return parse_commit_file(file.file.read())
        except InputFileError as exc:
            raise HTTPException(status_code=422, detail=f"Commits file: {exc}") from exc

    @app.post("/api/settings/read", response_model=list[SkuSettings])
    def read_settings_file(file: UploadFile = File(...)) -> list[SkuSettings]:
        """The SKU settings Excel file's rows, for SKU settings to show as changes to review. Nothing is
        saved."""
        try:
            return parse_settings_file(file.file.read())
        except InputFileError as exc:
            raise HTTPException(status_code=422, detail=f"Settings file: {exc}") from exc

    @app.get("/api/templates/{kind}")
    def template(kind: str):
        """A blank template for the Sales Forecast file ("forecast"), PG Expiry Check ("pg"), PDG Stock List ("pdg"),
        Stock in Transit file ("sit") or commits file ("commits"), dated today in Myanmar time."""
        try:
            filename, content = build_template(kind, now_myanmar().date())
        except KeyError:
            raise HTTPException(status_code=404, detail="No template for that file") from None
        return Response(content=content, media_type=XLSX_MEDIA_TYPE,
                        headers={"Content-Disposition": f'attachment; filename="{filename}"'})

    @app.get("/api/templates/{kind}/sample")
    def template_sample(kind: str):
        """The template for kind filled with made-up sample SKUs, to show how the file is filled in."""
        try:
            filename, content = build_sample(kind, now_myanmar().date())
        except KeyError:
            raise HTTPException(status_code=404, detail="No sample for that file") from None
        return Response(content=content, media_type=XLSX_MEDIA_TYPE,
                        headers={"Content-Disposition": f'attachment; filename="{filename}"'})

    @app.get("/api/runs/{run_id}/export")
    def export_run(run_id: int, version: Version | None = None) -> Response:
        run = get_run_or_404(run_id, version)
        content = build_export(run)
        filename = f"order-plan-{run.plan_date.isoformat()}-run{run.id}.xlsx"
        return Response(content=content, media_type=XLSX_MEDIA_TYPE,
                        headers={"Content-Disposition": f'attachment; filename="{filename}"'})

    # ---- purchase orders ----

    def get_po_or_404(po_id: str) -> PurchaseOrder:
        po = repo.get_po(po_id)
        if po is None:
            raise HTTPException(status_code=404, detail=f"Purchase order {po_id} not found.")
        return po

    @app.post("/api/runs/{run_id}/pos", response_model=list[PurchaseOrder])
    def create_pos(run_id: int, body: POCreate) -> list[PurchaseOrder]:
        """Draft POs from a submitted plan's next orders, one per chosen principal that has any. A plan not yet
        submitted can still change, so no PO is made from it."""
        run = get_run_or_404(run_id)
        if run.submitted_at is None:
            raise HTTPException(status_code=409,
                                detail=f"Submit plan {run_id} first, then create purchase orders from it.")
        # As submitted with the planner's order edits: never a quantity worked out again from actual sales.
        groups = lines_by_supplier(drop_monthly_order_plan(apply_edits(repo.get_run(run_id).result,
                                                                       repo.get_edits(run_id))))
        chosen = {s: groups[s] for s in groups if s in set(body.suppliers)}
        if not chosen:
            raise HTTPException(status_code=422, detail=(
                "None of the chosen principals has a next order in this plan, so there is nothing to order."))
        made = repo.create_pos(run_id, chosen)
        repo.add_audit("POs created", f"{len(made)} from plan {run_id}", run_id)
        return made

    @app.get("/api/pos", response_model=list[PurchaseOrder])
    def list_pos() -> list[PurchaseOrder]:
        return repo.list_pos()

    @app.patch("/api/pos/{po_id}", response_model=PurchaseOrder)
    def update_po(po_id: str, change: POUpdate) -> PurchaseOrder:
        """Change a PO's status (recorded in its history) and/or, while it is a draft, its line quantities."""
        po = get_po_or_404(po_id)
        before = po.model_copy()
        if change.lines is not None:
            if po.status != "Draft":
                raise HTTPException(status_code=409, detail=(
                    f"{po_id} is {po.status}, so its quantities can't be changed. Only a draft can be edited."))
            cartons = {(l.sap_code, l.city): l.cartons for l in change.lines}
            po.lines = [l.model_copy(update={"cartons": cartons.get((l.sap_code, l.city), l.cartons)})
                        for l in po.lines]
        if change.status is not None and change.status != po.status:
            po.status = change.status
            at = now_myanmar().replace(tzinfo=None, microsecond=0).isoformat(timespec="seconds")
            po.history = [*po.history, POStatusChange(status=change.status, at=at)]
        repo.save_po(po)
        if po.lines != before.lines:
            repo.add_audit("PO quantities changed", f"{po.id} · {po.supplier}", po.run_id)
        if po.status != before.status:
            repo.add_audit(f"PO {po.status}", f"{po.id} · {po.supplier}", po.run_id)
        return po

    @app.get("/api/pos/{po_id}/export")
    def export_po(po_id: str) -> Response:
        po = get_po_or_404(po_id)
        filename = f"{po.id} {po.supplier}.xlsx".replace('"', "").replace("\r", "").replace("\n", "")
        plain = filename.encode("ascii", "replace").decode().replace("?", "_")   # headers must be Latin-1
        return Response(content=build_po_export(po), media_type=XLSX_MEDIA_TYPE, headers={
            "Content-Disposition": f"attachment; filename=\"{plain}\"; filename*=UTF-8''{quote(filename)}"})

    @app.delete("/api/pos/{po_id}", status_code=204)
    def delete_po(po_id: str) -> Response:
        po = get_po_or_404(po_id)
        if not repo.delete_po(po_id):
            raise HTTPException(status_code=404, detail=f"Purchase order {po_id} not found.")
        repo.add_audit("PO deleted", f"{po.id} · {po.supplier}", po.run_id)
        return Response(status_code=204)

    def settings_views() -> list[SkuSettingView]:
        """Every SKU in the latest plan, plus every SKU with saved settings, by principal then SAP code. A SKU with no
        saved row shows holding not set, MOQ 0, no lead time and an order cycle of 4 weeks. Name, principal and BU come
        from the latest plan; for a SKU not in it, name and principal from the latest plan that has it."""
        stored = repo.get_sku_settings()
        known: dict[str, tuple[str | None, str | None, str | None]] = {}
        latest = repo.latest_run_id()
        if latest is not None:
            for sku in get_run_or_404(latest).result.skus:   # a SKU has a row per city; the first is enough
                known.setdefault(sku.sap_code, (sku.description, sku.supplier, sku.bu))
        missing = [code for code in stored if code not in known]
        if missing:
            directory = repo.sku_directory()
            for code in missing:
                name, supplier = directory.get(code, (None, None))
                known[code] = (name, supplier, None)
        views = []
        for code, (name, supplier, bu) in known.items():
            s = stored.get(code)
            views.append(SkuSettingView(
                sap_code=code, description=name, supplier=supplier, bu=bu,
                holding_days=s.holding_days if s else None, moq=(s.moq or 0) if s else 0,
                lead_time_days=s.lead_time_days if s else None,
                order_cycle_weeks=(s.order_cycle_weeks or DEFAULT_ORDER_CYCLE_WEEKS) if s else DEFAULT_ORDER_CYCLE_WEEKS,
                saved=s is not None))
        views.sort(key=lambda v: (v.supplier is None, v.supplier or "", v.sap_code))
        return views

    def principals_of(codes) -> dict[str, str]:
        """Each SKU's principal for the change log: from the latest plan (its rows, then its input file, which also
        has SKUs the plan has no rows for), else from the latest plan that has the SKU. Loads the latest plan once."""
        wanted = set(codes)
        found: dict[str, str] = {}
        latest = repo.latest_run_id()
        if latest is not None:
            run = get_run_or_404(latest)
            for sku in [*run.result.skus, *run.parsed.skus]:
                if sku.sap_code in wanted and sku.supplier:
                    found.setdefault(sku.sap_code, sku.supplier)
        if wanted - found.keys():
            for code, (_, supplier) in repo.sku_directory().items():
                if code in wanted and supplier:
                    found.setdefault(code, supplier)
        return found

    @app.get("/api/settings", response_model=list[SkuSettingView])
    def get_settings() -> list[SkuSettingView]:
        return settings_views()

    @app.put("/api/settings", response_model=list[SkuSettingView])
    def put_settings(items: list[Any]) -> list[SkuSettingView]:
        parsed = _parse_settings(items)
        changes = repo.save_sku_settings(parsed, principals_of(s.sap_code for s in parsed))
        if changes:
            repo.add_audit("SKU settings saved", _count(len(changes), "change"))
        return settings_views()

    @app.get("/api/settings/export")
    def export_settings():
        """Every SKU on SKU settings, as the settings Excel file (the one the import reads)."""
        filename = f"SKU settings {now_myanmar():%Y-%m-%d}.xlsx"
        return Response(content=build_settings_export(settings_views()), media_type=XLSX_MEDIA_TYPE,
                        headers={"Content-Disposition": f'attachment; filename="{filename}"'})

    @app.delete("/api/settings/{sap_code:path}", response_model=list[SkuSettingView])
    def delete_settings(sap_code: str) -> list[SkuSettingView]:
        """Forget a SKU's saved settings. One still in the latest plan stays listed, with nothing set."""
        if not repo.delete_sku_settings(sap_code, principals_of([sap_code]).get(sap_code, "")):
            raise HTTPException(status_code=404, detail=f"{sap_code} has no saved settings.")
        repo.add_audit("SKU settings deleted", sap_code)
        return settings_views()

    # ---- warehouse list ----

    @app.get("/api/warehouses", response_model=list[Warehouse])
    def get_warehouses() -> list[Warehouse]:
        return repo.get_warehouses()

    @app.put("/api/warehouses", response_model=list[Warehouse])
    def put_warehouses(items: list[Warehouse]) -> list[Warehouse]:
        """Add or change warehouses. Plans already made keep their numbers; new plans and stock files replaced later
        use the list."""
        clean = []
        for w in items:
            name = warehouse_name(w.name)
            if not name or len(name) > WAREHOUSE_MAX_NAME:
                raise HTTPException(status_code=422, detail=(
                    f"Each warehouse needs a name of 1 to {WAREHOUSE_MAX_NAME} characters."))
            clean.append(w.model_copy(update={"name": name}))
        changes = repo.save_warehouses(clean)
        if changes:
            more = len(changes) - 5
            repo.add_audit("Warehouse list saved",
                           "; ".join(changes[:5]) + (f"; and {more} more" if more > 0 else ""))
        return repo.get_warehouses()

    @app.delete("/api/warehouses/{source}/{name:path}", response_model=list[Warehouse])
    def delete_warehouse(source: str, name: str) -> list[Warehouse]:
        if source not in ("PG", "PDG") or not repo.delete_warehouse(source, name):
            raise HTTPException(status_code=404, detail=f"{source} {name} is not on the warehouse list.")
        repo.add_audit("Warehouse deleted", f"{source} {warehouse_name(name)}")
        return repo.get_warehouses()

    @app.post("/api/warehouses/read", response_model=list[Warehouse])
    def read_warehouse_file(file: UploadFile = File(...)) -> list[Warehouse]:
        """The warehouse list Excel file's rows, for Warehouses to show as changes to review. Nothing is saved."""
        try:
            return parse_warehouse_file(file.file.read())
        except InputFileError as exc:
            raise HTTPException(status_code=422, detail=f"Warehouse file: {exc}") from exc

    @app.get("/api/warehouses/export")
    def export_warehouses():
        filename = f"Warehouses {now_myanmar():%Y-%m-%d}.xlsx"
        return Response(content=build_warehouse_export(repo.get_warehouses()), media_type=XLSX_MEDIA_TYPE,
                        headers={"Content-Disposition": f'attachment; filename="{filename}"'})

    @app.get("/api/history", response_model=HistorySummary)
    def history_summary() -> HistorySummary:
        """What the sales history holds: SKU-city series and the months covered."""
        history = repo.get_history()
        return HistorySummary(keys=len(history), months=sorted({m for v in history.values() for m in v}))

    @app.post("/api/history", response_model=HistoryImportResult)
    def import_sales_history(file: UploadFile = File(...)) -> HistoryImportResult:
        """Add a longer sales export (e.g. 24 months) to the sales history. Its pieces become cartons with the latest
        plan's packing sizes; the current month, not complete yet, is left out."""
        latest = repo.latest_run_id()
        parsed = repo.get_parsed(latest) if latest is not None else None
        if parsed is None:
            raise HTTPException(status_code=422, detail=(
                "Make a plan first: the history import turns pieces into cartons with the latest plan's packing "
                "sizes."))
        try:
            export = parse_sales(file.file.read())
            result = import_history(export, {s.sap_code: s.packing_size for s in parsed.skus},
                                    before=now_myanmar().strftime("%Y-%m"),
                                    by_city=any(s.cities is not None for s in parsed.skus))
        except InputFileError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        repo.save_history(result.history)
        repo.add_audit("Sales history imported", f"{file.filename or 'sales export'} · "
                       f"{_count(len(result.months), 'month')} · {len(result.history)} SKU-region series")
        return HistoryImportResult(series=len(result.history), months=result.months, skipped=result.skipped)

    @app.get("/api/accuracy", response_model=Accuracy)
    def accuracy() -> Accuracy:
        """Past plans' forecasts (one plan per month) scored against the sales that came later."""
        ids = plans_to_score(repo.runs_by_month())
        plans = [PlanSnapshot(p.mtd_month, p) for p in (repo.get_parsed(i) for i in ids) if p is not None]
        return forecast_accuracy(plans, repo.get_history())

    @app.get("/api/runs/{run_id}/baseline", response_model=Baseline)
    def run_baseline(run_id: int) -> Baseline:
        """The statistical forecast from the sales history beside the plan's forecast."""
        run = get_run_or_404(run_id, "original")
        return baseline(run.parsed, repo.get_history(), run.result.forecast_months)

    @app.get("/api/audit", response_model=list[AuditEntry])
    def audit() -> list[AuditEntry]:
        """The audit trail: every change to plans, settings and POs, newest first."""
        return repo.get_audit()

    @app.get("/api/settings/log", response_model=list[SettingsLogEntry])
    def settings_log() -> list[SettingsLogEntry]:
        return repo.get_settings_log()

    return app

