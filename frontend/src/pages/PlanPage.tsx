import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import ColumnSwitch, { type ColumnView } from '../components/ColumnSwitch'
import Icon from '../components/Icon'
import ModeSwitch from '../components/ModeSwitch'
import SkuDetail from '../components/SkuDetail'
import StatusChip from '../components/StatusChip'
import { filterSkus } from '../lib/filters'
import {
  cityLabel,
  demandColumns,
  fmtCycleShort,
  fmtDate,
  fmtDayMonth,
  fmtHolding,
  fmtQty,
  hasMonthly,
  monthLabel,
  runOutMessage,
} from '../lib/format'
import {
  addWeeks,
  arrivalsByWeek,
  commitCartons,
  hasOrderPlan,
  LEVEL_LABEL,
  MODE_LABEL,
  modeCounts,
  modeQuery,
  orderCell,
  ordersByWeek,
  placedOrders,
  planWeeks,
  rowKey,
  skuArrivals,
  skuView,
  type PlanMode,
  type WeekArrivals,
} from '../lib/mode'
import {
  principalsLabel,
  readColumns,
  type ColumnGroup,
  demandBars,
  demandTitle,
  groupByPrincipal,
  listNames,
  monthDatesLine,
  nextOrder,
  principalSettingsLine,
  type PrincipalGroup,
} from '../lib/planView'
import { ROW_PARAM, useRun } from '../lib/runContext'
import { runWarnings } from '../lib/runInfo'
import { usePlanMode } from '../lib/usePlanMode'
import type { City, HoldingPlan, MonthPlan, RunRecord, SkuResult, SkuStatus } from '../types'
import '../styles/plan.css'

const STATUS_TABS: { status: SkuStatus | null; label: string }[] = [
  { status: null, label: 'All' },
  { status: 'TO_ORDER', label: 'To order' },
  { status: 'NO_ORDER_NEEDED', label: 'No order needed' },
  { status: 'HOLDING_NOT_SET', label: 'Holding not set' },
  { status: 'NO_DEMAND_DATA', label: 'No demand data' },
]

const REGIONS: { city: City | null; label: string }[] = [
  { city: null, label: 'Both regions' },
  { city: 'YGN', label: 'Yangon' },
  { city: 'MDY', label: 'Mandalay' },
]

const COLUMN_GROUPS: { key: ColumnGroup; label: string; short: string }[] = [
  { key: 'actual', label: 'Actual sales', short: 'Actual' },
  { key: 'forecast', label: 'Sales forecast', short: 'Forecast' },
  { key: 'stock', label: 'Stock', short: 'Stock' },
  { key: 'settings', label: 'Principal settings', short: 'Settings' },
]

// The Columns choice is kept in this browser, so the table opens the way the planner last left it.
const COLUMNS_KEY = 'orderplan.planColumns'

function loadColumns(): Record<ColumnGroup, boolean> {
  try {
    return readColumns(localStorage.getItem(COLUMNS_KEY))
  } catch {
    return readColumns(null)
  }
}

function saveColumns(shown: Record<ColumnGroup, boolean>) {
  try {
    localStorage.setItem(COLUMNS_KEY, JSON.stringify(shown))
  } catch {
    // Storage blocked (private window): the choice just lasts until the page is left.
  }
}

// The run layout loads the run and is keyed by run id, so switching runs starts this page afresh.
export default function PlanPage() {
  const { run } = useRun()
  return <PlanView run={run} />
}

function PlanView({ run }: { run: RunRecord }) {
  const [pickedSuppliers, setPickedSuppliers] = useState<string[]>([]) // empty = every principal
  const [status, setStatus] = useState<SkuStatus | null>(null)
  const [zeroForecastOnly, setZeroForecastOnly] = useState(false)
  const [runOutOnly, setRunOutOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [city, setCity] = useState<City | null>(null)
  // The selected plan row's key (SAP code + city; see rowKey).
  const [selected, setSelected] = useState<string | null>(null)
  const [mode, setMode] = usePlanMode()
  const [columns, setColumns] = useState<ColumnView>('months')
  const [shown, setShownState] = useState(loadColumns)
  function setShown(next: Record<ColumnGroup, boolean>) {
    setShownState(next)
    saveColumns(next)
  }
  const [params, setParams] = useSearchParams()

  // Each row's SKU button, to return focus to the row when its detail drawer closes.
  const skuButtons = useRef(new Map<string, HTMLButtonElement>())
  const focusAfterClose = useRef<string | null>(null)
  const scrollToRow = useRef<string | null>(null)

  const result = run.result

  // Another tab (Commits) opens a row with ?row=<key>: select it, then drop the parameter (keeping the mode).
  const rowParam = params.get(ROW_PARAM)
  useEffect(() => {
    if (rowParam === null) return
    setSelected(rowParam)
    scrollToRow.current = rowParam
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        next.delete(ROW_PARAM)
        return next
      },
      { replace: true },
    )
  }, [rowParam, setParams])

  useEffect(() => {
    if (selected !== null && scrollToRow.current === selected) {
      skuButtons.current.get(selected)?.closest('tr')?.scrollIntoView({ block: 'center' })
      scrollToRow.current = null
    }
    // After the drawer closes (and has unmounted), focus goes back to the row it was opened from.
    if (selected === null && focusAfterClose.current !== null) {
      skuButtons.current.get(focusAfterClose.current)?.focus()
      focusAfterClose.current = null
    }
  }, [selected])

  const suppliers = useMemo(
    () => Array.from(new Set(result.skus.map((s) => s.supplier))).sort((a, b) => a.localeCompare(b)),
    [result],
  )
  // Rows per principal in the whole run, shown next to each name in the Principal picker.
  const rowCountBySupplier = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of result.skus) counts.set(s.supplier, (counts.get(s.supplier) ?? 0) + 1)
    return counts
  }, [result])

  const rows = useMemo(
    () =>
      filterSkus(
        result.skus,
        { suppliers: pickedSuppliers, status, zeroForecastOnly, search, city, runOutOnly },
        mode,
      ),
    [result, pickedSuppliers, status, zeroForecastOnly, search, city, runOutOnly, mode],
  )

  const groups = useMemo(() => groupByPrincipal(rows, mode, result.blocked_suppliers), [rows, mode, result])

  // A run split by city has City values; older runs have one combined row per SKU and no region filter.
  const byCity = useMemo(() => result.skus.some((s) => s.city !== null), [result])

  const selectedSku = useMemo(
    () => (selected ? (result.skus.find((s) => rowKey(s) === selected) ?? null) : null),
    [result, selected],
  )

  const selectedWarnings = useMemo(() => {
    if (!selectedSku) return []
    return [
      ...run.parsed.warnings,
      ...run.actual.warnings,
      ...(run.stock?.warnings ?? []),
      ...(run.stock?.sit_warnings ?? []),
    ].filter((w) => w.sap_code === selectedSku.sap_code)
  }, [run, selectedSku])

  const filtersActive =
    pickedSuppliers.length > 0 || status !== null || zeroForecastOnly || runOutOnly || search !== '' || city !== null

  function clearFilters() {
    setCity(null)
    setPickedSuppliers([])
    setStatus(null)
    setZeroForecastOnly(false)
    setRunOutOnly(false)
    setSearch('')
  }

  function showRunOuts(on: boolean) {
    clearFilters()
    setRunOutOnly(on)
  }

  function closeDetail() {
    focusAfterClose.current = selected
    setSelected(null)
  }

  function toggleRow(key: string) {
    if (key === selected) closeDetail()
    else setSelected(key)
  }

  const counts = modeCounts(result, mode)
  // An older run has no order plan: its order-plan view asks for a recalculation instead.
  const showTable = hasMonthly(result) && (mode === 'forecast' || hasOrderPlan(result))
  const unit = byCity ? 'rows' : 'SKUs'

  return (
    <>
      <NeedsAttention run={run} mode={mode} byCity={byCity} runOutOnly={runOutOnly} onShowRunOuts={showRunOuts} />

      <section className="op-card" aria-label="Plan table">
        <div className="op-toolbar">
          <div role="group" aria-label="Status" className="op-tabs">
            {STATUS_TABS.map((t) => (
              <button
                key={t.label}
                type="button"
                className="op-tab"
                aria-pressed={status === t.status}
                onClick={() => setStatus(t.status === status ? null : t.status)}
              >
                {t.label}
                <span className="op-tab-count">
                  {t.status === null ? result.skus.length : counts === null ? '—' : (counts[t.status] ?? 0)}
                </span>
              </button>
            ))}
            <button
              type="button"
              className="op-tab"
              aria-pressed={zeroForecastOnly}
              onClick={() => setZeroForecastOnly(!zeroForecastOnly)}
              title="Combines with the other tabs: rows whose 3 forecast months are all zero or missing"
            >
              Zero forecast
              <span className="op-tab-count">{counts === null ? '—' : (counts.ZERO_FORECAST ?? 0)}</span>
            </button>
          </div>
          <div className="op-toolbar-end">
            <ModeSwitch mode={mode} onChange={setMode} />
            {mode === 'plan' && <ColumnSwitch view={columns} onChange={setColumns} />}
            <InfoButton mode={mode} />
          </div>
        </div>

        <div className="op-toolbar op-filters">
          <label className="search">
            <span className="visually-hidden">Search</span>
            <Icon name="search" color="var(--muted)" />
            <input
              type="text"
              placeholder="Search SAP code or description"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </label>
          <PrincipalPicker
            principals={suppliers}
            rowCounts={rowCountBySupplier}
            picked={pickedSuppliers}
            onChange={setPickedSuppliers}
          />
          {byCity && (
            <div role="group" aria-label="Region" className="toggle-group">
              {REGIONS.map((r) => (
                <button key={r.label} type="button" aria-pressed={city === r.city} onClick={() => setCity(r.city)}>
                  {r.label}
                </button>
              ))}
            </div>
          )}
          <label className="check-box">
            <input type="checkbox" checked={zeroForecastOnly} onChange={(e) => setZeroForecastOnly(e.target.checked)} />
            Zero forecast only
          </label>
          <ColumnsMenu shown={shown} onChange={setShown} />
          {runOutOnly && (
            <button type="button" className="op-filter-chip" onClick={() => setRunOutOnly(false)}>
              Runs out before SIT only
              <Icon name="close" size={14} />
              <span className="visually-hidden">(remove this filter)</span>
            </button>
          )}
          <span className="op-rowcount">
            Grouped by principal ·{' '}
            {rows.length === result.skus.length ? rows.length : `${rows.length} of ${result.skus.length}`}{' '}
            {byCity ? 'rows (a row per SKU per region)' : 'SKUs'}
          </span>
          {filtersActive && (
            <button type="button" className="link-button op-clear" onClick={clearFilters}>
              Clear filters
            </button>
          )}
        </div>

        {showTable ? (
          <>
            <PlanTable
              plan={result}
              groups={groups}
              mode={mode}
              weeks={mode === 'plan' && columns === 'weeks'}
              byCity={byCity}
              shown={shown}
              selected={selected}
              unit={unit}
              onToggle={toggleRow}
              skuButtons={skuButtons.current}
              empty={
                <>
                  No SKUs match the current filters.{' '}
                  {filtersActive && (
                    <button type="button" className="link-button" onClick={clearFilters}>
                      Clear filters
                    </button>
                  )}
                </>
              }
            />
            <div className="op-legend">
              <span>
                <span className="order-pill op-legend-pill">400</span> Cartons to order, with order dates below
              </span>
              <span>
                <span className="op-swatch op-bar-actual" /> Actual sales
              </span>
              <span>
                <span className="op-swatch op-bar-forecast" /> Forecast
              </span>
              <span>
                <span className="op-swatch op-swatch-flat" /> Not counted (zero or missing)
              </span>
              <span className="op-legend-end">Click a row for its arithmetic</span>
            </div>
          </>
        ) : (
          <p className="op-message">
            {hasMonthly(result) ? 'Recalculate to see the order plan.' : 'Recalculate to see the 12-month plan.'}
          </p>
        )}
      </section>

      {selectedSku && (
        <SkuDetail
          sku={selectedSku}
          planDate={result.plan_date}
          mode={mode}
          warnings={selectedWarnings}
          onClose={closeDetail}
        />
      )}
    </>
  )
}

// ---- Needs attention ------------------------------------------------------------------------------------------

function NeedsAttention({
  run,
  mode,
  byCity,
  runOutOnly,
  onShowRunOuts,
}: {
  run: RunRecord
  mode: PlanMode
  byCity: boolean
  runOutOnly: boolean
  onShowRunOuts: (on: boolean) => void
}) {
  const result = run.result
  const blocked = result.blocked_suppliers
  const blockedRows = useMemo(() => {
    const set = new Set(blocked)
    return result.skus.filter((s) => set.has(s.supplier)).length
  }, [result, blocked])
  const runOuts = useMemo(() => result.skus.filter((s) => !!s.runs_out_on), [result])
  const runOutSkus = new Set(runOuts.map((s) => s.sap_code)).size
  const warnings = useMemo(() => runWarnings(run), [run])
  const fileCount = warnings.fileLevel.length
  const skuCount = warnings.perSku.length

  if (blocked.length === 0 && runOuts.length === 0 && fileCount + skuCount === 0) return null

  const rowWord = (n: number) => (byCity ? (n === 1 ? 'row' : 'rows') : n === 1 ? 'SKU' : 'SKUs')
  const firstFile = warnings.fileLevel[0]?.warning.message.replace(/\.\s*$/, '')

  return (
    <section className="op-attention" aria-label="Needs attention">
      {blocked.length > 0 && (
        <div className="op-att-cell">
          <span className="op-att-icon danger">
            <Icon name="alert" size={18} />
          </span>
          <div className="op-att-text">
            <strong>
              {blocked.length === 1 ? '1 principal has no holding' : `${blocked.length} principals have no holding`}
            </strong>
            <span>
              {listNames(blocked)}: {blockedRows} {rowWord(blockedRows)} {blockedRows === 1 ? "isn't" : "aren't"}{' '}
              calculated.
            </span>
            <Link to="/settings">Set holding</Link>
          </div>
        </div>
      )}
      {runOuts.length > 0 && (
        <div className="op-att-cell">
          <span className="op-att-icon danger">
            <Icon name="clock" size={18} />
          </span>
          <div className="op-att-text">
            <strong>
              {runOutSkus === 1 ? '1 SKU runs out' : `${runOutSkus} SKUs run out`} before stock in transit
            </strong>
            <span>A new order won&apos;t arrive in time. Chase the deliveries.</span>
            <button type="button" className="link-button" onClick={() => onShowRunOuts(!runOutOnly)}>
              {runOutOnly
                ? 'Show all rows'
                : runOuts.length === 1
                  ? 'Show this row'
                  : `Show these ${runOuts.length} ${byCity ? 'rows' : 'SKUs'}`}
            </button>
          </div>
        </div>
      )}
      {fileCount + skuCount > 0 && (
        <div className="op-att-cell">
          <span className="op-att-icon warn">
            <Icon name="fileLines" size={18} />
          </span>
          <div className="op-att-text">
            <strong>
              {[
                fileCount > 0 ? `${fileCount} file warning${fileCount === 1 ? '' : 's'}` : '',
                skuCount > 0 ? `${skuCount} SKU warning${skuCount === 1 ? '' : 's'}` : '',
              ]
                .filter(Boolean)
                .join(', ')}
            </strong>
            <span className="op-att-detail">
              {firstFile
                ? `${firstFile}${fileCount > 1 ? `, and ${fileCount - 1} more.` : '.'}`
                : 'Listed by the file they came from.'}
            </span>
            <Link to={`/runs/${run.id}/inputs${modeQuery(mode)}`}>Review warnings</Link>
          </div>
        </div>
      )}
    </section>
  )
}

// ---- Popovers: the explanation and the Columns menu -------------------------------------------------------------

/** Open state for a popover anchored to a button: Esc closes it (focus back on the button), so does a click outside. */
function usePopover() {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    // Capture phase + preventDefault: an open popover takes the Esc first, so the SKU drawer (which ignores an Esc
    // already handled) stays open.
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault()
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    function onPointer(e: PointerEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [open])
  return { open, setOpen, wrapRef, buttonRef }
}

function InfoButton({ mode }: { mode: PlanMode }) {
  const { open, setOpen, wrapRef, buttonRef } = usePopover()
  const id = useId()
  const title = mode === 'plan' ? 'How the order plan is calculated' : 'How the order demand forecast is calculated'
  return (
    <div className="op-pop-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className="icon-button"
        aria-label={title}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Icon name="info" size={17} />
      </button>
      <div id={id} className="op-pop op-pop-end op-info" role="region" aria-label={title} hidden={!open}>
        <h3>{title}</h3>
        <p>
          Avg sales is the average of the sales months above zero (months not counted are skipped); buffer = avg sales
          ÷ 30 × holding days, in cartons.
        </p>
        {mode === 'plan' ? (
          <>
            <p>
              Each principal is ordered from every order cycle (in weeks), starting on the plan date: each order brings
              stock (sellable plus SIT still on its way) up to the order-up-to level, buffer + avg sales × (cycle weeks
              × 12 ÷ 52 − 1), never less than one cycle&apos;s sales. Stock in transit joins the stock on hand on the
              Monday of its arrival week.
            </p>
            <p>
              In Months view a cell shows the month&apos;s total with each order date below, and · marks months without
              an order. Weeks view has one column per Monday-to-Sunday week, headed by its Monday and placed under the
              month that Monday falls in, so orders a cycle apart are always the same number of columns apart; it also
              shows the SIT arriving in each week.
            </p>
          </>
        ) : (
          <p>Each month&apos;s order brings stock (sellable plus SIT) back up to the buffer, which is the target.</p>
        )}
        <p>Click a row to see the arithmetic.</p>
      </div>
    </div>
  )
}

function ColumnsMenu({
  shown,
  onChange,
}: {
  shown: Record<ColumnGroup, boolean>
  onChange: (shown: Record<ColumnGroup, boolean>) => void
}) {
  const { open, setOpen, wrapRef, buttonRef } = usePopover()
  const id = useId()
  const on = COLUMN_GROUPS.filter((g) => shown[g.key]).map((g) => g.short)
  return (
    <div className="op-pop-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <Icon name="columns" />
        Columns{on.length > 0 ? `: ${on.join(', ')}` : ''}
      </button>
      <fieldset id={id} className="op-pop op-columns" hidden={!open}>
        <legend>Show column groups</legend>
        {COLUMN_GROUPS.map((g) => (
          <label key={g.key}>
            <input
              type="checkbox"
              checked={shown[g.key]}
              onChange={(e) => onChange({ ...shown, [g.key]: e.target.checked })}
            />
            {g.label}
          </label>
        ))}
        <p className="op-columns-note">With Actual sales or Sales forecast on, their monthly figures replace the mini chart.</p>
      </fieldset>
    </div>
  )
}

/**
 * Principal filter: a button that opens a checklist of principals (with a search box for long lists). Ticking
 * none shows every principal; the table keeps its grouping by principal either way.
 */
function PrincipalPicker({
  principals,
  rowCounts,
  picked,
  onChange,
}: {
  principals: string[]
  rowCounts: Map<string, number>
  picked: string[]
  onChange: (picked: string[]) => void
}) {
  const { open, setOpen, wrapRef, buttonRef } = usePopover()
  const [query, setQuery] = useState('')
  const id = useId()
  const pickedSet = new Set(picked)
  const needle = query.trim().toLowerCase()
  const listed = needle === '' ? principals : principals.filter((p) => p.toLowerCase().includes(needle))

  function toggle(name: string, on: boolean) {
    const next = new Set(pickedSet)
    if (on) next.add(name)
    else next.delete(name)
    onChange(principals.filter((p) => next.has(p)))
  }

  function pickListed() {
    const next = new Set([...pickedSet, ...listed])
    onChange(principals.filter((p) => next.has(p)))
  }

  return (
    <div className="op-pop-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={picked.length > 0 ? 'op-picker-on' : undefined}
        aria-expanded={open}
        aria-controls={id}
        title={picked.length > 1 ? picked.join(', ') : undefined}
        onClick={() => setOpen(!open)}
      >
        <span className="muted">Principal</span> {principalsLabel(picked)}
        <Icon name="chevronDown" size={14} />
      </button>
      <div id={id} className="op-pop op-principals" hidden={!open}>
        <label className="search op-principals-search">
          <span className="visually-hidden">Find a principal</span>
          <Icon name="search" color="var(--muted)" />
          <input type="text" placeholder="Find a principal" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div className="op-principals-actions">
          <button type="button" className="link-button" onClick={pickListed} disabled={listed.length === 0}>
            {needle === '' ? 'Select all' : `Select ${listed.length} shown`}
          </button>
          <button type="button" className="link-button" onClick={() => onChange([])} disabled={picked.length === 0}>
            Clear
          </button>
        </div>
        <fieldset className="op-principals-list">
          <legend className="visually-hidden">Principals to show</legend>
          {listed.map((p) => (
            <label key={p}>
              <input type="checkbox" checked={pickedSet.has(p)} onChange={(e) => toggle(p, e.target.checked)} />
              <span className="op-principals-name">{p}</span>
              <span className="op-principals-count">{rowCounts.get(p) ?? 0}</span>
            </label>
          ))}
          {listed.length === 0 && <p className="muted op-principals-none">No principal matches “{query.trim()}”.</p>}
        </fieldset>
        <p className="op-principals-note">
          {picked.length === 0 ? 'None ticked: every principal is shown.' : `${picked.length} ticked.`} Numbers are rows in
          this run.
        </p>
      </div>
    </div>
  )
}

// ---- The table -------------------------------------------------------------------------------------------------

/** "2026-10" -> "Oct ’26", for narrow month headers. */
function shortMonth(key: string): string {
  return monthLabel(key).replace(/ \d{2}(\d{2})$/, ' ’$1')
}

/** The days a week column covers, e.g. "30 Nov – 6 Dec 2026", for its header's hover text. */
function weekRange(monday: string): string {
  const sunday = new Date(Date.parse(`${addWeeks(monday, 1)}T00:00:00Z`) - 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  return `${fmtDayMonth(monday)} – ${fmtDate(sunday)}`
}

function PlanTable({
  plan,
  groups,
  mode,
  weeks,
  byCity,
  shown,
  selected,
  unit,
  onToggle,
  skuButtons,
  empty,
}: {
  plan: HoldingPlan
  groups: PrincipalGroup[]
  mode: PlanMode
  weeks: boolean
  byCity: boolean
  shown: Record<ColumnGroup, boolean>
  selected: string | null
  unit: 'rows' | 'SKUs'
  onToggle: (key: string) => void
  skuButtons: Map<string, HTMLButtonElement>
  empty: ReactNode
}) {
  const actualMonths = plan.actual_months
  const forecastMonths = plan.forecast_months
  const weekGroups = planWeeks(plan.plan_months)
  // With the Actual sales or Sales forecast group on, their monthly numbers replace the mini chart.
  const numbers = shown.actual || shown.forecast
  const salesCols = numbers
    ? (shown.actual ? actualMonths.length : 0) + (shown.forecast ? forecastMonths.length : 0) + 1
    : 1
  const planCols = weeks ? weekGroups.reduce((n, g) => n + g.weeks.length, 0) : plan.plan_months.length
  const columnCount =
    1 + (byCity ? 1 : 0) + 1 + salesCols + (shown.settings ? 4 : 0) + (shown.stock ? 3 : 0) + planCols + 2
  // A second header row holds the months of a column group, or the weeks under each month.
  const headRows = numbers || shown.settings || weeks ? 2 : 1
  const poWord = mode === 'plan' ? 'this cycle’s PO' : 'this month’s PO'

  return (
    <div className="op-scroll">
      <table className="op-table" aria-label={`${MODE_LABEL[mode]}, grouped by principal`}>
        <thead>
          <tr>
            <th rowSpan={headRows} scope="col" className="op-sku op-sku-head">
              SKU
            </th>
            {byCity && (
              <th rowSpan={headRows} scope="col">
                Region
              </th>
            )}
            <th rowSpan={headRows} scope="col" className="num op-gs op-next-head">
              Next order
            </th>
            {numbers ? (
              <>
                {shown.actual && (
                  <th colSpan={actualMonths.length} scope="colgroup" className="op-gs op-colgroup">
                    Actual sales
                  </th>
                )}
                {shown.forecast && (
                  <th colSpan={forecastMonths.length} scope="colgroup" className="op-gs op-colgroup">
                    Sales forecast
                  </th>
                )}
                <th rowSpan={headRows} scope="col" className="num" title="Average monthly sales of the months counted">
                  Avg sales
                </th>
              </>
            ) : (
              <th
                rowSpan={headRows}
                scope="col"
                className="op-gs"
                title={`${actualMonths.length} actual sales months, then ${forecastMonths.length} forecast months`}
              >
                Demand, {actualMonths.length + forecastMonths.length} mo
              </th>
            )}
            {shown.settings && (
              <th colSpan={4} scope="colgroup" className="op-gs op-colgroup">
                Principal settings
              </th>
            )}
            {shown.stock && (
              <>
                <th rowSpan={headRows} scope="col" className="num op-gs">
                  Available
                </th>
                <th rowSpan={headRows} scope="col" className="num" title="Avg sales ÷ 30 × holding days, in cartons">
                  Buffer
                </th>
                <th rowSpan={headRows} scope="col" className="num">
                  {LEVEL_LABEL[mode]}
                </th>
              </>
            )}
            {weekGroups.map((g, i) => (
              <th
                key={g.month}
                rowSpan={weeks ? 1 : headRows}
                colSpan={weeks ? g.weeks.length : 1}
                scope={weeks ? 'colgroup' : 'col'}
                className={`num${i === 0 || weeks ? ' op-gs' : ''}${weeks ? ' op-week-month' : ''}`}
                title={monthLabel(g.month)}
              >
                {shortMonth(g.month)}
              </th>
            ))}
            <th rowSpan={headRows} scope="col" className="num op-gs">
              12-mo total
            </th>
            <th rowSpan={headRows} scope="col" className="op-gs">
              Status
            </th>
          </tr>
          {headRows === 2 && (
            <tr>
              {numbers &&
                shown.actual &&
                actualMonths.map((m, i) => (
                  <th key={`a-${m}`} scope="col" className={`num${i === 0 ? ' op-gs' : ''}`} title={monthLabel(m)}>
                    {shortMonth(m)}
                  </th>
                ))}
              {numbers &&
                shown.forecast &&
                forecastMonths.map((m, i) => (
                  <th key={`f-${m}`} scope="col" className={`num${i === 0 ? ' op-gs' : ''}`} title={monthLabel(m)}>
                    {shortMonth(m)}
                  </th>
                ))}
              {shown.settings && (
                <>
                  <th scope="col" className="num op-gs">
                    MOQ
                  </th>
                  <th scope="col" className="num">
                    Holding
                  </th>
                  <th scope="col" className="num">
                    Lead time
                  </th>
                  <th scope="col" className="num">
                    Order cycle
                  </th>
                </>
              )}
              {weeks &&
                weekGroups.flatMap((g) =>
                  g.weeks.map((w, j) => (
                    <th key={w} scope="col" className={`num${j === 0 ? ' op-gs' : ''}`} title={weekRange(w)}>
                      {fmtDayMonth(w)}
                    </th>
                  )),
                )}
            </tr>
          )}
        </thead>

        {groups.map((g) => {
          const settings = principalSettingsLine(g.rows[0])
          const count = `${g.rows.length} ${unit === 'rows' ? (g.rows.length === 1 ? 'row' : 'rows') : g.rows.length === 1 ? 'SKU' : 'SKUs'}`
          return (
            <tbody key={g.supplier}>
              <tr className="op-group">
                <td colSpan={columnCount}>
                  <div className="op-group-inner">
                    <strong className="op-group-name">{g.supplier}</strong>
                    {g.blocked || settings === null ? (
                      <>
                        <span className="op-settings-pill blocked">Holding not set</span>
                        <span className="op-group-meta">{count} not calculated</span>
                        <Link to="/settings">Set holding for {g.supplier}</Link>
                      </>
                    ) : (
                      <>
                        <span className="op-settings-pill">{settings}</span>
                        <span className="op-group-meta">
                          {count} · {fmtQty(g.poCartons)} cartons on {poWord}
                        </span>
                      </>
                    )}
                  </div>
                </td>
              </tr>
              {g.rows.map((s) => {
                const key = rowKey(s)
                return (
                  <PlanRow
                    key={key}
                    sku={s}
                    plan={plan}
                    mode={mode}
                    weekGroups={weeks ? weekGroups : null}
                    byCity={byCity}
                    shown={shown}
                    selected={key === selected}
                    onToggle={() => onToggle(key)}
                    buttonRef={(el) => {
                      if (el) skuButtons.set(key, el)
                      else skuButtons.delete(key)
                    }}
                  />
                )
              })}
            </tbody>
          )
        })}
        {groups.length === 0 && (
          <tbody>
            <tr>
              <td colSpan={columnCount} className="op-empty">
                {empty}
              </td>
            </tr>
          </tbody>
        )}
      </table>
    </div>
  )
}

function PlanRow({
  sku: s,
  plan,
  mode,
  weekGroups,
  byCity,
  shown,
  selected,
  onToggle,
  buttonRef,
}: {
  sku: SkuResult
  plan: HoldingPlan
  mode: PlanMode
  weekGroups: { month: string; weeks: string[] }[] | null // the week columns; null in Months view
  byCity: boolean
  shown: Record<ColumnGroup, boolean>
  selected: boolean
  onToggle: () => void
  buttonRef: (el: HTMLButtonElement | null) => void
}) {
  const view = skuView(s, mode)
  const next = nextOrder(s, mode, plan.plan_date)
  const numbers = shown.actual || shown.forecast
  const committed = commitCartons(s)
  return (
    <tr className={`op-row${selected ? ' is-selected' : ''}`} onClick={onToggle}>
      <td className="op-sku">
        <button
          ref={buttonRef}
          type="button"
          className="op-sku-button"
          aria-expanded={selected}
          onClick={(e) => {
            e.stopPropagation()
            onToggle()
          }}
        >
          <span className="op-code mono">{s.sap_code}</span>
          <span className="op-desc" title={s.description}>
            {s.description}
          </span>
          {s.city !== null && <span className="visually-hidden">, {cityLabel(s.city)}</span>}
        </button>
      </td>
      {byCity && <td className="op-region">{cityLabel(s.city)}</td>}
      <NextOrderCell next={next} />
      {numbers ? (
        <SalesCells sku={s} plan={plan} actual={shown.actual} forecast={shown.forecast} />
      ) : (
        <DemandCell sku={s} plan={plan} />
      )}
      {shown.settings && (
        <>
          <td className="num op-gs">{fmtQty(s.moq)}</td>
          <td className="num">{fmtHolding(s.holding_days)}</td>
          <td className="num">{s.lead_time_days === null ? '—' : `${s.lead_time_days} days`}</td>
          <td className="num">{fmtCycleShort(s.order_cycle_weeks)}</td>
        </>
      )}
      {shown.stock && (
        <>
          <td className="num op-gs">{fmtQty(s.available)}</td>
          <td className="num">{s.buffer === null ? '—' : fmtQty(s.buffer)}</td>
          <td className="num">{view.level === null ? '—' : fmtQty(view.level)}</td>
        </>
      )}
      {weekGroups ? (
        <WeekCells
          months={view.months ?? []}
          groups={weekGroups}
          arrivals={arrivalsByWeek(skuArrivals(s, plan.plan_date))}
        />
      ) : (
        (view.months ?? []).map((m, i) => <MonthCell key={m.month} month={m} groupStart={i === 0} />)
      )}
      <td className="num op-gs op-total">{view.total === null ? '—' : fmtQty(view.total)}</td>
      <td className="op-gs">
        <div className="op-status">
          <StatusChip status={view.status} zeroForecast={s.zero_forecast} />
          {s.runs_out_on && (
            <span className="chip chip-red-solid" title={runOutMessage(s) ?? undefined}>
              Runs out before SIT
            </span>
          )}
          {committed > 0 && (
            <span className="chip chip-blue" title={`${fmtQty(committed)} cartons committed`}>
              Commit
            </span>
          )}
        </div>
      </td>
    </tr>
  )
}

function NextOrderCell({ next }: { next: ReturnType<typeof nextOrder> }) {
  if (next.kind === 'order') {
    return (
      <td className="num op-gs">
        <span className="order-pill">{fmtQty(next.qty)}</span>
        {next.moqApplied && <MoqTag />}
        <div className="op-sub">{fmtDayMonth(next.date)}</div>
      </td>
    )
  }
  if (next.kind === 'none') {
    return (
      <td className="num op-gs">
        <span className="op-muted">None</span>
        {next.nextCheck && <div className="op-sub">Next check {fmtDayMonth(next.nextCheck)}</div>}
      </td>
    )
  }
  return (
    <td className="num op-gs">
      <span className="op-muted" aria-hidden="true">
        —
      </span>
      <div className="op-sub">Not calculated</div>
    </td>
  )
}

function MoqTag() {
  return (
    <span className="chip chip-grey op-moq" title="Rounded up to the MOQ">
      MOQ
    </span>
  )
}

/** The demand mini chart: actual months grey, forecast months blue, values not counted as a flat bar. */
function DemandCell({ sku: s, plan }: { sku: SkuResult; plan: HoldingPlan }) {
  const bars = demandBars(s, plan.actual_months, plan.forecast_months)
  const title = demandTitle(bars)
  return (
    <td className="op-gs op-demand" title={title}>
      <div className="op-bars" role="img" aria-label={title}>
        {bars.map((b) => (
          <span
            key={`${b.source}-${b.month}`}
            className={`op-bar ${b.counted ? (b.source === 'actual' ? 'op-bar-actual' : 'op-bar-forecast') : 'op-bar-skipped'}`}
            style={{ height: b.height }}
          />
        ))}
      </div>
      <div className="op-sub">avg {s.avg_sales === null ? '—' : fmtQty(s.avg_sales)}</div>
    </td>
  )
}

/** Today's sales figures: a column per actual and / or forecast month, then the average. */
function SalesCells({
  sku: s,
  plan,
  actual,
  forecast,
}: {
  sku: SkuResult
  plan: HoldingPlan
  actual: boolean
  forecast: boolean
}) {
  const values = demandColumns(s, plan.actual_months, plan.forecast_months)
  const nActual = plan.actual_months.length
  const cells = values
    .map((d, i) => ({ d, i, isActual: i < nActual }))
    .filter((c) => (c.isActual ? actual : forecast))
  return (
    <>
      {cells.map(({ d, i, isActual }, j) => (
        <td
          key={i}
          className={`num${j === 0 || (!isActual && i === nActual) ? ' op-gs' : ''}${d?.valid ? '' : ' op-skipped'}`}
          title={d?.valid ? undefined : 'Not counted in the buffer (zero, negative or missing)'}
        >
          {d === null || d.value === null ? '—' : fmtQty(d.value)}
        </td>
      ))}
      <td className="num">{s.avg_sales === null ? '—' : fmtQty(s.avg_sales)}</td>
    </>
  )
}

/**
 * One month's order: "—" when no order is calculated, a muted dot in a month without an order, else the month's
 * total as the order pill with its order dates on one line below ("12 · 26 Oct").
 */
function MonthCell({ month, groupStart }: { month: MonthPlan; groupStart: boolean }) {
  const kind = orderCell(month)
  const gs = groupStart ? ' op-gs' : ''
  if (kind === 'blocked') {
    return (
      <td className={`num op-muted${gs}`}>
        <span aria-hidden="true">—</span>
        <span className="visually-hidden">Not calculated</span>
      </td>
    )
  }
  if (kind === 'not-order-month') {
    return (
      <td className={`num op-muted${gs}`} title="Not an order month">
        <span aria-hidden="true">·</span>
        <span className="visually-hidden">Not an order month</span>
      </td>
    )
  }
  const total = month.order ?? 0
  const dates = monthDatesLine(month)
  const moq = month.moq_applied || placedOrders(month).some((o) => o.moq_applied)
  return (
    <td className={`num${gs}`}>
      {total > 0 ? <span className="order-pill op-month-pill">{fmtQty(total)}</span> : <span className="op-muted">0</span>}
      {moq && <MoqTag />}
      {dates && <div className="op-sub">{dates}</div>}
    </td>
  )
}

/**
 * The week columns of one SKU's order plan: the orders placed in each Monday-to-Sunday week ("—" in every week when
 * no order is calculated, blank in a week without an order), then the SIT arriving that week ("+5,250 arriving").
 * Each month's first week starts a column group.
 */
function WeekCells({
  months,
  groups,
  arrivals,
}: {
  months: MonthPlan[]
  groups: { month: string; weeks: string[] }[]
  arrivals: Map<string, WeekArrivals>
}) {
  const blocked = months.some((m) => m.order === null)
  const byWeek = ordersByWeek(months)
  return (
    <>
      {groups.flatMap((g) =>
        g.weeks.map((w, j) => {
          const gs = j === 0 ? ' op-gs' : ''
          const lines = byWeek.get(w) ?? []
          const arriving = arrivals.get(w) ?? { sit: 0, commit: 0 }
          const arrivalLines = (
            <>
              {arriving.sit !== 0 && (
                <div className="op-arrival" title={`Stock in transit arriving the week of ${fmtDate(w)}`}>
                  +{fmtQty(arriving.sit)} arriving
                </div>
              )}
              {arriving.commit !== 0 && (
                <div className="op-arrival" title={`Commit arriving the week of ${fmtDate(w)}`}>
                  +{fmtQty(arriving.commit)} committed
                </div>
              )}
            </>
          )
          if (blocked) {
            return (
              <td key={w} className={`num${gs}`}>
                <span className="op-muted" aria-hidden="true">
                  —
                </span>
                {arrivalLines}
              </td>
            )
          }
          return (
            <td key={w} className={`num${gs}`} title={lines.length > 0 ? lines.map((o) => fmtDate(o.date)).join(', ') : undefined}>
              {lines.map((o) => (
                <div key={o.date} className="op-week-line">
                  {o.qty > 0 ? <span className="order-pill">{fmtQty(o.qty)}</span> : <span className="op-muted">0</span>}
                  {o.moq_applied && <MoqTag />}
                </div>
              ))}
              {arrivalLines}
            </td>
          )
        }),
      )}
    </>
  )
}
