import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import ColumnSwitch, { type ColumnView } from '../components/ColumnSwitch'
import Icon from '../components/Icon'
import ModeSwitch from '../components/ModeSwitch'
import SelectAllButtons from '../components/SelectAllButtons'
import SkuDetail from '../components/SkuDetail'
import StatusChip from '../components/StatusChip'
import QtyText from '../components/QtyText'
import UnitSwitch from '../components/UnitSwitch'
import { saveEdits } from '../api'
import { FILTER_PARAMS, readPlanFilters } from '../lib/commandCenter'
import { combineRegions } from '../lib/combine'
import { filterSkus } from '../lib/filters'
import {
  cityLabel,
  DAYS_PER_MONTH,
  demandColumns,
  fmtCycleShort,
  fmtDate,
  fmtDayMonth,
  fmtHolding,
  fmtQty,
  hasMonthly,
  monthLabel,
  monthTone,
  runOutMessage,
} from '../lib/format'
import {
  addWeeks,
  arrivalsByMonth,
  arrivalsByWeek,
  commitCartons,
  hasOrderPlan,
  LEVEL_LABEL,
  MODE_LABEL,
  modeQuery,
  orderCell,
  ordersByWeek,
  placedOrders,
  planWeeks,
  rowKey,
  skuArrivals,
  skuView,
  weekRangeLabel,
  type PlanMode,
  type WeekArrivals,
} from '../lib/mode'
import {
  buChoices,
  busLabel,
  type BuChoice,
  principalsLabel,
  skuChoices,
  skusLabel,
  type SkuChoice,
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
  ROW_CHUNK,
  rowsToDraw,
} from '../lib/planView'
import { popoverShift } from '../lib/popover'
import { ROW_PARAM, useRun } from '../lib/runContext'
import { runWarnings } from '../lib/runInfo'
import {
  addDays,
  monthEnd,
  orderLandingsByMonth,
  orderLandingsByWeek,
  stockAtEnds,
  type OrderLanding,
} from '../lib/stockByWeek'
import { daysOfHolding, periodLedger, roundLedger } from '../lib/ledger'
import { qtyFor, readUnit, UNIT_KEY, type Qty, type QtyUnit } from '../lib/units'
import { usePlanMode } from '../lib/usePlanMode'
import type { City, HoldingPlan, MonthPlan, RunRecord, SkuResult } from '../types'
import '../styles/plan.css'

const REGIONS: { city: City | null; label: string }[] = [
  { city: null, label: 'Both regions' },
  { city: 'YGN', label: 'Yangon' },
  { city: 'MDY', label: 'Mandalay' },
]

const COLUMN_GROUPS: { key: ColumnGroup; label: string; short: string }[] = [
  { key: 'actual', label: 'Actual sales', short: 'Actual' },
  { key: 'forecast', label: 'Sales forecast', short: 'Forecast' },
  // The stock group's label names its third column, which differs by mode (see ColumnsMenu).
  { key: 'stock', label: 'Inventory, buffer, sales to next order', short: 'Inventory' },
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

function loadUnit(): QtyUnit {
  try {
    return readUnit(localStorage.getItem(UNIT_KEY))
  } catch {
    return 'ctn'
  }
}

function saveUnit(unit: QtyUnit) {
  try {
    localStorage.setItem(UNIT_KEY, unit)
  } catch {
    // Storage blocked (private window): the choice just lasts until the page is left.
  }
}

// Summary (one row per SKU) or Detail (a row per stock figure under each SKU) in the order plan; Detail at first.
const STOCK_ROWS_KEY = 'plan.stockRows'

function loadDetail(): boolean {
  try {
    return localStorage.getItem(STOCK_ROWS_KEY) !== 'summary'
  } catch {
    return true
  }
}

function saveDetail(detail: boolean) {
  try {
    localStorage.setItem(STOCK_ROWS_KEY, detail ? 'detail' : 'summary')
  } catch {
    // Storage blocked (private window): the choice just lasts until the page is left.
  }
}

/** Summary | Detail: one row per SKU, or a row per stock figure (opening, order, in transit, commit, order lands, sold, closing). */
function StockRowsSwitch({ detail, onChange }: { detail: boolean; onChange: (detail: boolean) => void }) {
  return (
    <div className="segmented" role="group" aria-label="Stock rows">
      <button type="button" aria-pressed={!detail} onClick={() => onChange(false)} title="One row per SKU: orders and closing stock">
        Summary
      </button>
      <button
        type="button"
        aria-pressed={detail}
        onClick={() => onChange(true)}
        title="A row per figure under each SKU: opening, order, in transit, commit, order lands, sold and closing stock"
      >
        Detail
      </button>
    </div>
  )
}

// The run layout loads the run and is keyed by run id, so switching runs starts this page afresh.
export default function PlanPage() {
  const { run, setRun } = useRun()
  return <PlanView run={run} setRun={setRun} />
}

function PlanView({ run, setRun }: { run: RunRecord; setRun: (run: RunRecord) => void }) {
  const [pickedSuppliers, setPickedSuppliers] = useState<string[]>([]) // empty = every principal
  const [pickedSkus, setPickedSkus] = useState<string[]>([]) // SAP codes; empty = every SKU
  const [zeroForecastOnly, setZeroForecastOnly] = useState(false)
  const [runOutOnly, setRunOutOnly] = useState(false)
  const [city, setCity] = useState<City | null>(null)
  const [pickedBus, setPickedBus] = useState<string[]>([])
  // The selected plan row's key (SAP code + city; see rowKey).
  const [selected, setSelected] = useState<string | null>(null)
  const [mode, setMode] = usePlanMode()
  const [columns, setColumns] = useState<ColumnView>('months')
  const [shown, setShownState] = useState(loadColumns)
  function setShown(next: Record<ColumnGroup, boolean>) {
    setShownState(next)
    saveColumns(next)
  }
  const [detail, setDetailState] = useState(loadDetail)
  function setDetail(next: boolean) {
    setDetailState(next)
    saveDetail(next)
  }
  const [unit, setUnitState] = useState(loadUnit)
  function setUnit(next: QtyUnit) {
    setUnitState(next)
    saveUnit(next)
  }
  const [params, setParams] = useSearchParams()

  // Each row's SKU button, to return focus to the row when its detail drawer closes.
  const skuButtons = useRef(new Map<string, HTMLButtonElement>())
  const focusAfterClose = useRef<string | null>(null)
  const scrollToRow = useRef<string | null>(null)

  const result = run.result

  // A run split by city has City values; older runs have one combined row per SKU and no region filter.
  const byCity = useMemo(() => result.skus.some((s) => s.city !== null), [result])
  // Both regions picked: one row per SKU adding its regions together (orders stay worked out per region).
  const combined = byCity && city === null
  const source = useMemo(() => (combined ? combineRegions(result.skus) : result.skus), [combined, result])
  // A row key from elsewhere (?row=, a region row) names the added-up row while Both regions is picked.
  const shownKey = useCallback((key: string) => (combined ? key.replace(/\|.*$/, '|') : key), [combined])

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

  // The Command Center links here with filters (?principal=, ?runout=1, ?zero=1): set them, then drop them.
  const filters = useMemo(() => readPlanFilters(params), [params])
  useEffect(() => {
    if (filters === null) return
    setPickedSuppliers(filters.principal ? [filters.principal] : [])
    setPickedSkus([])
    setRunOutOnly(!!filters.runout)
    setZeroForecastOnly(!!filters.zero)
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const p of FILTER_PARAMS) next.delete(p)
        return next
      },
      { replace: true },
    )
  }, [filters, setParams])

  useEffect(() => {
    if (selected !== null && scrollToRow.current === selected) {
      skuButtons.current.get(shownKey(selected))?.closest('tr')?.scrollIntoView({ block: 'center' })
      scrollToRow.current = null
    }
    // After the drawer closes (and has unmounted), focus goes back to the row it was opened from.
    if (selected === null && focusAfterClose.current !== null) {
      skuButtons.current.get(shownKey(focusAfterClose.current))?.focus()
      focusAfterClose.current = null
    }
  }, [selected, shownKey])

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

  // The SKU picker lists the picked principals' SKUs (every SKU when none is picked).
  const skuList = useMemo(() => skuChoices(result.skus, pickedSuppliers), [result, pickedSuppliers])

  // Picking principals drops any picked SKU of another principal, so nothing hidden stays ticked.
  function pickSuppliers(next: string[]) {
    setPickedSuppliers(next)
    if (next.length > 0) {
      const keep = new Set(result.skus.filter((s) => next.includes(s.supplier)).map((s) => s.sap_code))
      setPickedSkus((prev) => prev.filter((code) => keep.has(code)))
    }
  }

  const rows = useMemo(
    () =>
      filterSkus(
        source,
        { suppliers: pickedSuppliers, skus: pickedSkus, status: null, zeroForecastOnly, city, bus: pickedBus, runOutOnly },
        mode,
      ),
    [source, pickedSuppliers, pickedSkus, zeroForecastOnly, city, pickedBus, runOutOnly, mode],
  )

  const groups = useMemo(() => groupByPrincipal(rows, mode, result.blocked_suppliers), [rows, mode, result])

  // Runs saved before the stock reports have no BU anywhere: no BU filter for them.
  const hasBu = useMemo(() => result.skus.some((s) => s.bu), [result])
  const buList = useMemo(() => buChoices(result.skus), [result])

  const selectedSku = useMemo(
    () => (selected ? (source.find((s) => rowKey(s) === shownKey(selected)) ?? null) : null),
    [source, selected, shownKey],
  )

  // A submitted plan's orders can be changed in its updated order plan (not while the submitted one is shown).
  const editable =
    run.submitted_at != null && mode === 'plan' && !((run.edit_count ?? 0) > 0 && run.version === 'original')
  async function saveOrders(sku: SkuResult, changes: { date: string; qty: number }[]) {
    setRun(await saveEdits(run.id, changes.map((c) => ({ sap_code: sku.sap_code, city: sku.city, ...c }))))
  }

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
    pickedSuppliers.length > 0 || pickedSkus.length > 0 || zeroForecastOnly || runOutOnly || city !== null || pickedBus.length > 0

  function clearFilters() {
    setCity(null)
    setPickedBus([])
    setPickedSuppliers([])
    setPickedSkus([])
    setZeroForecastOnly(false)
    setRunOutOnly(false)
  }

  function showRunOuts(on: boolean) {
    clearFilters()
    setRunOutOnly(on)
  }

  function closeDetail() {
    focusAfterClose.current = selected
    setSelected(null)
  }

  // The same function on every render, so a click redraws only the rows whose selection changed (see PlanRow).
  const toggleRow = useCallback((key: string) => {
    setSelected((current) => {
      if (current !== key) return key
      focusAfterClose.current = key
      return null
    })
  }, [])

  // An older run has no order plan: its order-plan view asks for a recalculation instead.
  const showTable = hasMonthly(result) && (mode === 'forecast' || hasOrderPlan(result))

  return (
    <>
      <section className="op-card" aria-label="Plan table">
        {/* Two rows: what the table shows (and how many rows), then the filters. */}
        <div className="op-toolbar op-filters">
          <div className="op-filter-row">
            <ModeSwitch mode={mode} onChange={setMode} />
            {mode === 'plan' && <ColumnSwitch view={columns} onChange={setColumns} />}
            {mode === 'plan' && <StockRowsSwitch detail={detail} onChange={setDetail} />}
            <UnitSwitch unit={unit} onChange={setUnit} />
            <InfoButton mode={mode} />
            <ColumnsMenu shown={shown} mode={mode} onChange={setShown} />
            <span className="op-rowcount">
              Sorted by principal ·{' '}
              {rows.length === source.length ? rows.length : `${rows.length} of ${source.length}`}{' '}
              {combined ? 'SKUs (Yangon and Mandalay added together)' : byCity ? 'rows (a row per SKU per region)' : 'SKUs'}
            </span>
            {filtersActive && (
              <button type="button" className="link-button op-clear" onClick={clearFilters}>
                Clear filters
              </button>
            )}
          </div>
          <div className="op-filter-row">
            <PrincipalPicker
              principals={suppliers}
              rowCounts={rowCountBySupplier}
              picked={pickedSuppliers}
              onChange={pickSuppliers}
            />
            <SkuPicker
              choices={skuList}
              picked={pickedSkus}
              onChange={setPickedSkus}
              narrowed={pickedSuppliers.length > 0}
            />
            {hasBu && <BuPicker choices={buList} picked={pickedBus} onChange={setPickedBus} />}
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
              <input
                type="checkbox"
                checked={zeroForecastOnly}
                onChange={(e) => setZeroForecastOnly(e.target.checked)}
              />
              Zero forecast only
            </label>
            {runOutOnly && (
              <button type="button" className="op-filter-chip" onClick={() => setRunOutOnly(false)}>
                Runs out before SIT only
                <Icon name="close" size={14} />
                <span className="visually-hidden">(remove this filter)</span>
              </button>
            )}
          </div>
        </div>

        {showTable ? (
          <>
            <PlanTable
              plan={result}
              groups={groups}
              mode={mode}
              weeks={mode === 'plan' && columns === 'weeks'}
              stock={mode === 'plan'}
              detail={mode === 'plan' && detail}
              byCity={byCity}
              shown={shown}
              unit={unit}
              selected={selected && shownKey(selected)}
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
                <span className="order-pill op-legend-pill">400</span>{' '}
                {unit === 'pcs' ? 'Pieces' : 'Cartons'} to order, with order dates below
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

      <NeedsAttention run={run} mode={mode} byCity={byCity} runOutOnly={runOutOnly} onShowRunOuts={showRunOuts} />

      {selectedSku && (
        <SkuDetail
          sku={selectedSku}
          planDate={result.plan_date}
          mode={mode}
          unit={unit}
          warnings={selectedWarnings}
          onClose={closeDetail}
          onSaveOrders={editable && !selectedSku.regions ? (changes) => saveOrders(selectedSku, changes) : undefined}
        />
      )}
    </>
  )
}

// ---- Needs attention ------------------------------------------------------------------------------------------

/** Below the plan table, one row of cells: principals with no holding, run-outs, and the run's warnings. */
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
  const hasWarnings = warnings.fileLevel.length + warnings.perSku.length > 0

  if (blocked.length === 0 && runOuts.length === 0 && !hasWarnings) return null

  const rowWord = (n: number) => (byCity ? (n === 1 ? 'row' : 'rows') : n === 1 ? 'SKU' : 'SKUs')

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
      {hasWarnings && <WarningsCell warnings={warnings} runId={run.id} mode={mode} />}
    </section>
  )
}

/** The run's file and SKU warnings: a count, the first file warning, and a link to them all. */
function WarningsCell({
  warnings,
  runId,
  mode,
}: {
  warnings: ReturnType<typeof runWarnings>
  runId: number
  mode: PlanMode
}) {
  const fileCount = warnings.fileLevel.length
  const skuCount = warnings.perSku.length
  const firstFile = warnings.fileLevel[0]?.warning.message.replace(/\.\s*$/, '')

  return (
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
        <Link to={`/runs/${runId}/inputs${modeQuery(mode)}`}>Review warnings</Link>
      </div>
    </div>
  )
}

// ---- Popovers: the explanation and the Columns menu -------------------------------------------------------------

/** Open state for a popover anchored to a button: Esc closes it (focus back on the button), so does a click outside. */
function usePopover<T extends HTMLElement = HTMLDivElement>() {
  const [open, setOpen] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<T>(null)
  // A popover opens from its button's edge; slide it back if it would run off the window's right or under the sidebar
  // on the left (the page column starts where the sidebar ends; at 0 on narrow screens, where the bar is on top).
  useLayoutEffect(() => {
    const el = popRef.current
    if (!open || !el) return
    el.style.translate = ''
    const margin = 8
    const pageLeft = document.querySelector('.shell-main')?.getBoundingClientRect().left ?? 0
    const room = { left: pageLeft + margin, right: document.documentElement.clientWidth - margin }
    const dx = popoverShift(el.getBoundingClientRect(), room)
    if (dx !== 0) el.style.translate = `${dx}px 0`
  }, [open])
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
  return { open, setOpen, wrapRef, buttonRef, popRef }
}

function InfoButton({ mode }: { mode: PlanMode }) {
  const { open, setOpen, wrapRef, buttonRef, popRef } = usePopover()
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
      <div ref={popRef} id={id} className="op-pop op-pop-end op-info" role="region" aria-label={title} hidden={!open}>
        <h3>{title}</h3>
        <p>
          Avg sales is the average of the sales months above zero (months not counted are skipped); buffer = avg sales
          ÷ 30 × holding days, in cartons.
        </p>
        {mode === 'plan' ? (
          <>
            <p>
              Each principal is ordered from every order cycle (in weeks), starting on the plan date. The buffer always
              stays in stock: each order = buffer + the forecast sales until the next order − stock (sellable plus SIT
              still on its way), rounded up, then raised to the MOQ. Stock in transit joins the stock on hand on the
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
  mode,
  onChange,
}: {
  shown: Record<ColumnGroup, boolean>
  mode: PlanMode
  onChange: (shown: Record<ColumnGroup, boolean>) => void
}) {
  const { open, setOpen, wrapRef, buttonRef, popRef } = usePopover<HTMLFieldSetElement>()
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
      <fieldset ref={popRef} id={id} className="op-pop op-columns" hidden={!open}>
        <legend>Show column groups</legend>
        <div className="op-principals-actions">
          <SelectAllButtons
            shown={COLUMN_GROUPS.length}
            selected={COLUMN_GROUPS.filter((g) => shown[g.key]).length}
            onSelect={() => onChange(Object.fromEntries(COLUMN_GROUPS.map((g) => [g.key, true])) as typeof shown)}
            onDeselect={() => onChange(Object.fromEntries(COLUMN_GROUPS.map((g) => [g.key, false])) as typeof shown)}
          />
        </div>
        {COLUMN_GROUPS.map((g) => (
          <label key={g.key}>
            <input
              type="checkbox"
              checked={shown[g.key]}
              onChange={(e) => onChange({ ...shown, [g.key]: e.target.checked })}
            />
            {g.key === 'stock' ? `Inventory, buffer, ${LEVEL_LABEL[mode].toLowerCase()}` : g.label}
          </label>
        ))}
        <p className="op-columns-note">With Actual sales or Sales forecast on, their monthly figures replace the mini chart.</p>
      </fieldset>
    </div>
  )
}

/**
 * BU filter, like the principal and SKU ones: a button that opens a checklist of BUs (PG, PDG, and No BU when some
 * SKUs have none). Ticking none shows every BU; a PG + PDG SKU shows under either.
 */
function BuPicker({
  choices,
  picked,
  onChange,
}: {
  choices: BuChoice[]
  picked: string[]
  onChange: (picked: string[]) => void
}) {
  const { open, setOpen, wrapRef, buttonRef, popRef } = usePopover()
  const id = useId()
  const pickedSet = new Set(picked)

  // Keep the picked BUs in list order.
  function set(next: Set<string>) {
    onChange(choices.filter((c) => next.has(c.key)).map((c) => c.key))
  }

  function toggle(key: string, on: boolean) {
    const next = new Set(pickedSet)
    if (on) next.add(key)
    else next.delete(key)
    set(next)
  }

  return (
    <div className="op-pop-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={picked.length > 0 ? 'op-picker-on' : undefined}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="muted">BU</span> {busLabel(picked)}
        <Icon name="chevronDown" size={14} />
      </button>
      <div ref={popRef} id={id} className="op-pop op-principals op-bus" hidden={!open}>
        <div className="op-principals-actions">
          <SelectAllButtons
            shown={choices.length}
            selected={choices.filter((c) => pickedSet.has(c.key)).length}
            onSelect={() => set(new Set(choices.map((c) => c.key)))}
            onDeselect={() => onChange([])}
          />
        </div>
        <fieldset className="op-principals-list">
          <legend className="visually-hidden">BUs to show</legend>
          {choices.map((c) => (
            <label key={c.key}>
              <input type="checkbox" checked={pickedSet.has(c.key)} onChange={(e) => toggle(c.key, e.target.checked)} />
              <span className="op-principals-name">{c.label}</span>
              <span className="op-principals-count">{c.rows}</span>
            </label>
          ))}
        </fieldset>
        <p className="op-principals-note">
          {picked.length === 0 ? 'None ticked: every BU is shown.' : `${picked.length} ticked.`} Numbers are rows in
          this run.
        </p>
      </div>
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
  const { open, setOpen, wrapRef, buttonRef, popRef } = usePopover()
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
      <div ref={popRef} id={id} className="op-pop op-principals" hidden={!open}>
        <label className="search op-principals-search">
          <span className="visually-hidden">Find a principal</span>
          <Icon name="search" color="var(--muted)" />
          <input type="text" placeholder="Find a principal" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div className="op-principals-actions">
          <SelectAllButtons
            shown={listed.length}
            selected={listed.filter((p) => pickedSet.has(p)).length}
            searching={needle !== ''}
            onSelect={pickListed}
            onDeselect={() => onChange(picked.filter((p) => !listed.includes(p)))}
          />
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

/**
 * SKU filter, like the principal one: a button that opens a checklist of SKUs (description and SAP code), with a
 * search box that matches either. Ticking none shows every SKU; a ticked SKU shows its rows in both regions.
 */
function SkuPicker({
  choices,
  picked,
  onChange,
  narrowed,
}: {
  choices: SkuChoice[]
  picked: string[]
  onChange: (picked: string[]) => void
  narrowed: boolean // only the picked principals' SKUs are listed
}) {
  const { open, setOpen, wrapRef, buttonRef, popRef } = usePopover()
  const [query, setQuery] = useState('')
  const id = useId()
  const pickedSet = new Set(picked)
  const needle = query.trim().toLowerCase()
  const listed =
    needle === ''
      ? choices
      : choices.filter((c) => c.code.toLowerCase().includes(needle) || c.description.toLowerCase().includes(needle))

  // Keep the picked codes in list order.
  function set(next: Set<string>) {
    onChange(choices.filter((c) => next.has(c.code)).map((c) => c.code))
  }

  function toggle(code: string, on: boolean) {
    const next = new Set(pickedSet)
    if (on) next.add(code)
    else next.delete(code)
    set(next)
  }

  return (
    <div className="op-pop-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={picked.length > 0 ? 'op-picker-on' : undefined}
        aria-expanded={open}
        aria-controls={id}
        title={picked.length === 1 ? choices.find((c) => c.code === picked[0])?.description : undefined}
        onClick={() => setOpen(!open)}
      >
        <span className="muted">SKU</span> {skusLabel(picked)}
        <Icon name="chevronDown" size={14} />
      </button>
      <div ref={popRef} id={id} className="op-pop op-principals op-skus" hidden={!open}>
        <label className="search op-principals-search">
          <span className="visually-hidden">Find a SKU</span>
          <Icon name="search" color="var(--muted)" />
          <input
            type="text"
            placeholder="Find a SAP code or description"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="op-principals-actions">
          <SelectAllButtons
            shown={listed.length}
            selected={listed.filter((c) => pickedSet.has(c.code)).length}
            searching={needle !== ''}
            onSelect={() => set(new Set([...pickedSet, ...listed.map((c) => c.code)]))}
            onDeselect={() => {
              const off = new Set(listed.map((c) => c.code))
              set(new Set(picked.filter((code) => !off.has(code))))
            }}
          />
        </div>
        <fieldset className="op-principals-list">
          <legend className="visually-hidden">SKUs to show</legend>
          {listed.map((c) => (
            <label key={c.code} title={c.supplier}>
              <input type="checkbox" checked={pickedSet.has(c.code)} onChange={(e) => toggle(c.code, e.target.checked)} />
              <span className="op-skus-code">{c.code}</span>
              <span className="op-principals-name" title={c.description}>
                {c.description}
              </span>
              <span className="op-principals-count">{c.rows}</span>
            </label>
          ))}
          {listed.length === 0 && <p className="muted op-principals-none">No SKU matches “{query.trim()}”.</p>}
        </fieldset>
        <p className="op-principals-note">
          {picked.length === 0 ? 'None ticked: every SKU is shown.' : `${picked.length} ticked.`}
          {narrowed ? ' Only the picked principals’ SKUs are listed.' : ''} Numbers are rows in this run.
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
  stock,
  detail,
  byCity,
  shown,
  unit,
  selected,
  onToggle,
  skuButtons,
  empty,
}: {
  plan: HoldingPlan
  groups: PrincipalGroup[]
  mode: PlanMode
  weeks: boolean
  stock: boolean // period cells also show the stock left at each period's end (order plan only)
  detail: boolean // a row per stock figure under each SKU (order plan only)
  byCity: boolean
  shown: Record<ColumnGroup, boolean>
  unit: QtyUnit
  selected: string | null
  onToggle: (key: string) => void
  skuButtons: Map<string, HTMLButtonElement>
  empty: ReactNode
}) {
  const actualMonths = plan.actual_months
  const forecastMonths = plan.forecast_months
  const weekGroups = useMemo(() => planWeeks(plan.plan_months), [plan.plan_months])
  // Drawing all ~300 SKUs at once (over 100,000 elements in Weeks with Detail) takes seconds, so the table draws a
  // chunk and adds the next when the list is scrolled near its end; Show all draws the rest. A new view or filter
  // starts again from the first chunk.
  const flat = useMemo(() => groups.flatMap((g) => g.rows.map((s, i) => ({ s, key: rowKey(s), principalStart: i === 0 }))), [groups])
  const [limit, setLimit] = useState(ROW_CHUNK)
  const [drawnFor, setDrawnFor] = useState({ groups, weeks, detail })
  if (drawnFor.groups !== groups || drawnFor.weeks !== weeks || drawnFor.detail !== detail) {
    setDrawnFor({ groups, weeks, detail })
    setLimit(ROW_CHUNK)
  }
  const selectedIndex = selected === null ? -1 : flat.findIndex((r) => r.key === selected)
  const drawn = rowsToDraw(flat.length, limit, selectedIndex)
  // Keep what an opened row brought in, so closing it (focus goes back to its button) leaves it on the page.
  if (drawn > limit) setLimit(drawn)
  const moreRef = useRef<HTMLTableSectionElement>(null)
  useEffect(() => {
    const more = moreRef.current
    if (!more) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setLimit((n) => n + ROW_CHUNK)
      },
      { root: more.closest('.op-scroll'), rootMargin: '600px 0px' },
    )
    observer.observe(more)
    return () => observer.disconnect()
  }, [drawn, flat.length])
  // With the Actual sales or Sales forecast group on, their monthly numbers replace the mini chart.
  const numbers = shown.actual || shown.forecast
  const salesCols = numbers
    ? (shown.actual ? actualMonths.length : 0) + (shown.forecast ? forecastMonths.length : 0) + 1
    : 1
  const planCols = weeks ? weekGroups.reduce((n, g) => n + g.weeks.length, 0) : plan.plan_months.length
  const columnCount =
    3 + (byCity ? 1 : 0) + 1 + salesCols + (shown.settings ? 4 : 0) + (shown.stock ? 3 : 0) + (detail ? 1 : 0) + planCols + 2
  // A second header row holds the months of a column group, or the weeks under each month.
  const headRows = numbers || shown.settings || weeks ? 2 : 1
  // The last day of each period column, for the stock lines.
  // Kept between renders, like weekGroups, so the rows see the same props and needn't redraw.
  const periodEnds = useMemo(
    () =>
      stock
        ? weeks
          ? weekGroups.flatMap((g) => g.weeks.map((w) => addDays(w, 6)))
          : plan.plan_months.map(monthEnd)
        : null,
    [stock, weeks, weekGroups, plan.plan_months],
  )

  return (
    <div className="op-scroll">
      <table className="op-table" aria-label={`${MODE_LABEL[mode]}, sorted by principal`}>
        <thead>
          <tr>
            <th rowSpan={headRows} scope="col" className="op-sku op-sku-head">
              SKU
            </th>
            <th rowSpan={headRows} scope="col">
              Principal
            </th>
            <th rowSpan={headRows} scope="col" title="Business unit: from the stock report the SKU is in, else its principal's">
              BU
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
                  <th colSpan={actualMonths.length} scope="colgroup" className="op-gs op-colgroup op-sec-actual">
                    Actual sales
                  </th>
                )}
                {shown.forecast && (
                  <th colSpan={forecastMonths.length} scope="colgroup" className="op-gs op-colgroup op-sec-forecast">
                    Sales forecast
                  </th>
                )}
                <th
                  rowSpan={headRows}
                  scope="col"
                  className={`num${shown.forecast ? ' op-sec-forecast' : ' op-sec-actual'}`}
                  title="Average monthly sales of the months counted"
                >
                  Avg sales
                </th>
              </>
            ) : (
              <th
                rowSpan={headRows}
                scope="col"
                className="op-gs op-sec-actual"
                title={`${actualMonths.length} actual sales months, then ${forecastMonths.length} forecast months`}
              >
                Demand, {actualMonths.length + forecastMonths.length} mo
              </th>
            )}
            {shown.settings && (
              <th colSpan={4} scope="colgroup" className="op-gs op-colgroup op-sec-settings">
                Principal settings
              </th>
            )}
            {shown.stock && (
              <>
                <th
                  rowSpan={headRows}
                  scope="col"
                  className="num op-gs op-sec-stock"
                  title="On hand now (PG + PDG sellable). Stock in transit, commits included, is shown under it and counted in the order"
                >
                  Inventory
                </th>
                <th
                  rowSpan={headRows}
                  scope="col"
                  className="num op-sec-stock"
                  title={`Avg sales ÷ 30 × holding days, in ${unit === 'pcs' ? 'pieces' : 'cartons'}`}
                >
                  Buffer
                </th>
                <th rowSpan={headRows} scope="col" className="num op-sec-stock">
                  {LEVEL_LABEL[mode]}
                </th>
              </>
            )}
            {detail && (
              <th rowSpan={headRows} scope="col" className="op-gs op-measure-head">
                <span className="visually-hidden">Figure</span>
              </th>
            )}
            {weekGroups.map((g, i) => (
              <th
                key={g.month}
                rowSpan={weeks ? 1 : headRows}
                colSpan={weeks ? g.weeks.length : 1}
                scope={weeks ? 'colgroup' : 'col'}
                className={`num ${monthTone(g.month)}${i === 0 || weeks ? ' op-gs' : ''}${weeks ? ' op-week-month' : ''}`}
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
                  <th
                    key={`a-${m}`}
                    scope="col"
                    className={`num op-sec-actual${i === 0 ? ' op-gs' : ''}`}
                    title={monthLabel(m)}
                  >
                    {shortMonth(m)}
                  </th>
                ))}
              {numbers &&
                shown.forecast &&
                forecastMonths.map((m, i) => (
                  <th
                    key={`f-${m}`}
                    scope="col"
                    className={`num op-sec-forecast${i === 0 ? ' op-gs' : ''}`}
                    title={monthLabel(m)}
                  >
                    {shortMonth(m)}
                  </th>
                ))}
              {shown.settings && (
                <>
                  <th scope="col" className="num op-gs op-sec-settings">
                    MOQ
                  </th>
                  <th scope="col" className="num op-sec-settings">
                    Holding
                  </th>
                  <th scope="col" className="num op-sec-settings">
                    Lead time
                  </th>
                  <th scope="col" className="num op-sec-settings">
                    Order cycle
                  </th>
                </>
              )}
              {weeks &&
                weekGroups.flatMap((g) =>
                  g.weeks.map((w, j) => (
                    <th key={w} scope="col" className={`num ${monthTone(g.month)}${j === 0 ? ' op-gs' : ''}`} title={weekRange(w)}>
                      {weekRangeLabel(w)}
                    </th>
                  )),
                )}
            </tr>
          )}
        </thead>

        {groups.length > 0 && (() => {
          const rows = flat.slice(0, drawn).map(({ s, key, principalStart }) => {
                return (
                  <PlanRow
                    key={key}
                    sku={s}
                    plan={plan}
                    mode={mode}
                    weekGroups={weeks ? weekGroups : null}
                    periodEnds={periodEnds}
                    detail={detail}
                    byCity={byCity}
                    shown={shown}
                    unit={unit}
                    principalStart={principalStart}
                    rowId={key}
                    selected={key === selected}
                    onToggle={onToggle}
                    skuButtons={skuButtons}
                  />
                )
              })
          // With stock rows each SKU is its own tbody, so hover and selection cover all of its rows.
          return detail ? rows : <tbody>{rows}</tbody>
        })()}
        {drawn < flat.length && (
          <tbody ref={moreRef}>
            <tr>
              <td colSpan={columnCount} className="op-more">
                Showing {drawn} of {flat.length} rows · more load as you scroll{' '}
                <button type="button" className="link-button" onClick={() => setLimit(Infinity)}>
                  Show all
                </button>
              </td>
            </tr>
          </tbody>
        )}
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

type Figure = 'opening' | 'order' | 'sit' | 'commit' | 'lands' | 'sold' | 'closing' | 'doh'

const FIGURE_LABEL: Record<Figure, string> = {
  opening: 'Opening',
  order: 'Order',
  sit: 'In transit',
  commit: 'Commit',
  lands: 'Order lands',
  sold: 'Sold',
  closing: 'Closing',
  doh: 'DOH',
}

/**
 * One SKU's row (or rows, in Detail). Memoised: the table redraws on every click (opening a SKU, a filter), and a row
 * only redraws when its own props change, which for a click is just the SKU that opens or closes.
 */
const PlanRow = memo(function PlanRow({
  sku: s,
  plan,
  mode,
  weekGroups,
  periodEnds,
  detail,
  byCity,
  shown,
  unit,
  principalStart,
  rowId,
  selected,
  onToggle,
  skuButtons,
}: {
  sku: SkuResult
  plan: HoldingPlan
  mode: PlanMode
  weekGroups: { month: string; weeks: string[] }[] | null // the week columns; null in Months view
  periodEnds: string[] | null // the period columns' last days, for the stock figures; null without them
  detail: boolean // the table shows stock rows under each SKU: this SKU is its own tbody
  byCity: boolean
  shown: Record<ColumnGroup, boolean>
  unit: QtyUnit
  principalStart: boolean // the principal's first row: a stronger line above it
  rowId: string // rowKey(sku)
  selected: boolean
  onToggle: (key: string) => void
  skuButtons: Map<string, HTMLButtonElement> // each row's SKU button, to return focus when its drawer closes
}) {
  const toggle = () => onToggle(rowId)
  const buttonRef = (el: HTMLButtonElement | null) => {
    if (el) skuButtons.set(rowId, el)
    else skuButtons.delete(rowId)
  }
  const view = skuView(s, mode)
  const next = nextOrder(s, mode, plan.plan_date)
  const numbers = shown.actual || shown.forecast
  const committed = commitCartons(s)
  const settings = principalSettingsLine(s)
  // Every quantity in the row in the chosen unit (cartons when the SKU has no UOM).
  const q = qtyFor(unit, s.packing_size)
  const flagOut = (s.avg_sales ?? 0) > 0
  const months = view.months ?? []
  const blocked = months.some((m) => m.order === null)
  const periodStarts = weekGroups ? weekGroups.flatMap((g) => g.weeks) : plan.plan_months.map((m) => `${m}-01`)
  // The period columns: key (Monday or month), the month for its tint, and whether it starts a column group.
  const columns = weekGroups
    ? weekGroups.flatMap((g) => g.weeks.map((w, j) => ({ key: w, month: g.month, gs: j === 0 })))
    : plan.plan_months.map((m, i) => ({ key: m, month: m, gs: i === 0 }))
  // Detail: one row per stock figure, each period's figures adding up down the column. Not for a SKU whose orders
  // aren't calculated (it keeps one row), nor in the demand forecast (no stock figures).
  const ledger =
    detail && periodEnds && !blocked
      ? periodLedger(
          s,
          plan.plan_date,
          mode,
          periodStarts.map((start, i) => ({ key: weekGroups ? start : start.slice(0, 7), start, end: periodEnds[i] })),
          weekGroups ? 'week' : 'month',
        ).map((p) => p && roundLedger(p, q.unit))
      : null
  // Summary (order plan): each period cell shows its orders and the stock it closes with.
  const closingLines = periodEnds
    ? stockAtEnds(s, plan.plan_date, mode, periodEnds).map((value, i) => ({
        start: null,
        end: <StockLine key="end" value={value} end={periodEnds[i]} flagOut={flagOut} q={q} />,
      }))
    : null
  const figures: Figure[] = ledger
    ? [
        'opening',
        'order',
        // Each arrival row only when something arrives that way in a shown column.
        ...(['sit', 'commit', 'lands'] as const).filter((k) => ledger.some((p) => p && p[k] !== 0)),
        'sold',
        'closing',
        'doh', // days of holding of the closing stock
      ]
    : []
  const span = ledger ? figures.length : undefined

  const leftCells = (
    <>
      <td className="op-sku" rowSpan={span}>
        <button
          ref={buttonRef}
          type="button"
          className="op-sku-button"
          aria-expanded={selected}
          onClick={(e) => {
            e.stopPropagation()
            toggle()
          }}
        >
          <span className="op-code mono">{s.sap_code}</span>
          <span className="op-desc" title={s.description}>
            {s.description}
          </span>
          {s.city !== null && <span className="visually-hidden">, {cityLabel(s.city)}</span>}
        </button>
      </td>
      <td className="op-principal" title={settings ?? 'Holding not set'} rowSpan={span}>
        {s.supplier}
      </td>
      <td className="op-region op-bu" rowSpan={span}>
        {s.bu ?? '—'}
      </td>
      {byCity && (
        <td className="op-region" rowSpan={span}>
          {s.regions ? (s.regions.length > 1 ? 'Both' : `${cityLabel(s.regions[0])} only`) : cityLabel(s.city)}
        </td>
      )}
      <NextOrderCell next={next} q={q} rowSpan={span} />
      {numbers ? (
        <SalesCells sku={s} plan={plan} actual={shown.actual} forecast={shown.forecast} q={q} rowSpan={span} />
      ) : (
        <DemandCell sku={s} plan={plan} q={q} rowSpan={span} />
      )}
      {shown.settings && (
        <>
          <td className="num op-gs op-sec-settings" rowSpan={span}>
            <QtyText q={q} cartons={s.moq} />
          </td>
          <td className="num op-sec-settings" rowSpan={span}>
            {fmtHolding(s.holding_days)}
          </td>
          <td className="num op-sec-settings" rowSpan={span}>
            {s.lead_time_days === null ? '—' : `${s.lead_time_days} days`}
          </td>
          <td className="num op-sec-settings" rowSpan={span}>
            {fmtCycleShort(s.order_cycle_weeks)}
          </td>
        </>
      )}
      {shown.stock && (
        <>
          <td className="num op-gs op-sec-stock" rowSpan={span}>
            <QtyText q={q} cartons={s.sellable} />
            {s.sit !== 0 && (
              <div className="op-arrival op-line-sit" title="Stock in transit, commits included: counted in the order with the inventory">
                +<QtyText q={q} cartons={s.sit} /> in transit
              </div>
            )}
          </td>
          <td className="num op-sec-stock" rowSpan={span}>
            {s.buffer === null ? '—' : <QtyText q={q} cartons={s.buffer} />}
          </td>
          <td className="num op-sec-stock" rowSpan={span}>
            {view.level === null ? '—' : <QtyText q={q} cartons={view.level} />}
          </td>
        </>
      )}
    </>
  )

  const endCells = (
    <>
      <td className="num op-gs op-total" rowSpan={span}>
        {view.total === null ? '—' : <QtyText q={q} cartons={view.total} />}
      </td>
      <td className="op-gs" rowSpan={span}>
        <div className="op-status">
          <StatusChip status={view.status} zeroForecast={s.zero_forecast} />
          {s.runs_out_on && (
            <span className="chip chip-red-solid" title={runOutMessage(s) ?? undefined}>
              Runs out before SIT
            </span>
          )}
          {committed > 0 && (
            <span className="chip chip-blue" title={`${q.fmt(committed)} ${q.word} committed`}>
              Commit
            </span>
          )}
          {mode === 'plan' && s.edited && (
            <span className="chip chip-violet" title="An order was changed after the plan was submitted">
              Edited
            </span>
          )}
        </div>
      </td>
    </>
  )

  // One row per SKU: the period cells as before (orders, and in the order plan the closing stock).
  const periodCells = weekGroups ? (
    <WeekCells
      months={months}
      groups={weekGroups}
      arrivals={closingLines ? new Map() : arrivalsByWeek(skuArrivals(s, plan.plan_date))}
      landings={closingLines ? new Map() : orderLandingsByWeek(s, mode)}
      stock={closingLines}
      q={q}
    />
  ) : (
    (() => {
      const byMonth = closingLines ? null : arrivalsByMonth(skuArrivals(s, plan.plan_date))
      const landsByMonth = closingLines ? null : orderLandingsByMonth(s, mode)
      return months.map((m, i) => (
        <MonthCell
          key={m.month}
          month={m}
          groupStart={i === 0}
          arriving={byMonth?.get(m.month)}
          landings={landsByMonth?.get(m.month)}
          stock={closingLines?.[i]}
          q={q}
        />
      ))
    })()
  )

  const rowClass = `op-row${selected ? ' is-selected' : ''}`
  if (!ledger) {
    const row = (
      <tr className={`${rowClass}${principalStart ? ' op-principal-start' : ''}`} onClick={toggle}>
        {leftCells}
        {detail && <td className="op-measure-empty" />}
        {periodCells}
        {endCells}
      </tr>
    )
    return detail ? <tbody className={`op-block${principalStart ? ' op-principal-start' : ''}`}>{row}</tbody> : row
  }

  const byWeek = weekGroups ? ordersByWeek(months) : null
  function orderContent(i: number, key: string): ReactNode {
    if (byWeek) {
      const lines = byWeek.get(key) ?? []
      if (lines.length === 0) return <Dot />
      return lines.map((o) => (
        <div key={o.date} className="op-week-line" title={fmtDate(o.date)}>
          {o.qty > 0 ? (
            <span className="order-pill">
              <LedgerQty q={q} unit={unit} cartons={o.qty} />
            </span>
          ) : (
            <span className="op-muted">0</span>
          )}
          {o.moq_applied && <MoqTag />}
        </div>
      ))
    }
    const m = months[i]
    if (!m || orderCell(m) !== 'order') return <Dot />
    const dates = monthDatesLine(m)
    return (
      <>
        {(m.order ?? 0) > 0 ? (
          <span className="order-pill op-month-pill">
            <LedgerQty q={q} unit={unit} cartons={m.order ?? 0} />
          </span>
        ) : (
          <span className="op-muted">0</span>
        )}
        {(m.moq_applied || placedOrders(m).some((o) => o.moq_applied)) && <MoqTag />}
        {dates && <div className="op-sub">{dates}</div>}
      </>
    )
  }

  function figureCell(f: Figure, i: number, c: { key: string; month: string; gs: boolean }): ReactNode {
    const cls = `num op-led ${monthTone(c.month)}${c.gs ? ' op-gs' : ''}`
    if (f === 'order') return <td key={c.key} className={cls}>{orderContent(i, c.key)}</td>
    const p = ledger![i]
    if (!p) return <td key={c.key} className={cls} />
    if (f === 'opening') return <td key={c.key} className={cls}><LedgerQty q={q} unit={unit} cartons={p.opening} /></td>
    if (f === 'sit' || f === 'commit' || f === 'lands') {
      const value = p[f]
      if (value === 0) return <td key={c.key} className={cls}><Dot /></td>
      const title =
        f === 'sit'
          ? `${q.fmt(value)} ${q.word} in transit, from the Stock in Transit file`
          : f === 'commit'
            ? `${q.fmt(value)} ${q.word} committed on New plan`
            : p.landings.map((l) => `${q.fmt(l.cartons)} ${q.word} ordered ${fmtDate(l.ordered)}, on hand ${fmtDate(l.lands)}`).join('; ')
      return (
        <td key={c.key} className={`${cls} op-led-${f}`} title={title}>
          +<LedgerQty q={q} unit={unit} cartons={value} />
        </td>
      )
    }
    if (f === 'sold') {
      return (
        <td key={c.key} className={`${cls} op-led-sold`} title="Sales over the period: avg sales spread over each month's days">
          {p.sold > 0 ? <>−<LedgerQty q={q} unit={unit} cartons={p.sold} /></> : <Dot />}
        </td>
      )
    }
    const out = flagOut && Math.round(p.closing) <= 0
    if (f === 'doh') {
      const days = daysOfHolding(p.closing, s.avg_sales)
      return (
        <td
          key={c.key}
          className={`${cls} op-led-doh${out ? ' out' : ''}`}
          title={
            days === null
              ? 'No days of holding: the row has no average sales'
              : `Days of holding at the end of ${fmtDate(periodEnds![i])}: closing ${q.fmt(p.closing)} ${q.short} ÷ avg sales ${q.fmt(s.avg_sales!)} ${q.short} × ${DAYS_PER_MONTH}`
          }
        >
          {days === null ? <Dot /> : `${fmtQty(days)}d`}
        </td>
      )
    }
    return (
      <td
        key={c.key}
        className={`${cls} op-led-close${out ? ' out' : ''}`}
        title={out ? `Out of stock by ${fmtDate(periodEnds![i])}` : `Inventory expected on hand at the end of ${fmtDate(periodEnds![i])}`}
      >
        <LedgerQty q={q} unit={unit} cartons={p.closing} />
      </td>
    )
  }

  return (
    <tbody className={`op-block${principalStart ? ' op-principal-start' : ''}`}>
      {figures.map((f, r) => (
        <tr key={f} className={`${rowClass} op-led-row op-led-${f}`} onClick={toggle}>
          {r === 0 && leftCells}
          <th scope="row" className="op-measure">
            {FIGURE_LABEL[f]}
          </th>
          {columns.map((c, i) => figureCell(f, i, c))}
          {r === 0 && endCells}
        </tr>
      ))}
    </tbody>
  )
})

/**
 * A stock row figure: the number alone, as the toolbar names the unit. A SKU with no UOM stays in cartons when pieces
 * are picked, so it says so.
 */
function LedgerQty({ q, unit, cartons }: { q: Qty; unit: QtyUnit; cartons: number }) {
  return <>{q.unit === unit ? q.fmt(cartons) : `${q.fmt(cartons)} ${q.short}`}</>
}

/** A quiet dot for a period with nothing in it. */
function Dot() {
  return (
    <span className="op-muted" aria-hidden="true">
      ·
    </span>
  )
}

function NextOrderCell({ next, q, rowSpan }: { next: ReturnType<typeof nextOrder>; q: Qty; rowSpan?: number }) {
  if (next.kind === 'order') {
    return (
      <td className="num op-gs" rowSpan={rowSpan}>
        <span className="order-pill"><QtyText q={q} cartons={next.qty} /></span>
        {next.moqApplied && <MoqTag />}
        <div className="op-sub">{fmtDayMonth(next.date)}</div>
      </td>
    )
  }
  if (next.kind === 'none') {
    return (
      <td className="num op-gs" rowSpan={rowSpan}>
        <span className="op-muted">None</span>
        {next.nextCheck && <div className="op-sub">Next check {fmtDayMonth(next.nextCheck)}</div>}
      </td>
    )
  }
  return (
    <td className="num op-gs" rowSpan={rowSpan}>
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
function DemandCell({ sku: s, plan, q, rowSpan }: { sku: SkuResult; plan: HoldingPlan; q: Qty; rowSpan?: number }) {
  const bars = demandBars(s, plan.actual_months, plan.forecast_months)
  const title = demandTitle(bars)
  return (
    <td className="op-gs op-demand op-sec-actual" title={title} rowSpan={rowSpan}>
      <div className="op-bars" role="img" aria-label={title}>
        {bars.map((b) => (
          <span
            key={`${b.source}-${b.month}`}
            className={`op-bar ${b.counted ? (b.source === 'actual' ? 'op-bar-actual' : 'op-bar-forecast') : 'op-bar-skipped'}`}
            style={{ height: b.height }}
          />
        ))}
      </div>
      <div className="op-sub">avg {s.avg_sales === null ? '—' : <QtyText q={q} cartons={s.avg_sales} />}</div>
    </td>
  )
}

/** Today's sales figures: a column per actual and / or forecast month, then the average. */
function SalesCells({
  sku: s,
  plan,
  actual,
  forecast,
  q,
  rowSpan,
}: {
  sku: SkuResult
  plan: HoldingPlan
  actual: boolean
  forecast: boolean
  q: Qty
  rowSpan?: number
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
          className={`num ${isActual ? 'op-sec-actual' : 'op-sec-forecast'}${j === 0 || (!isActual && i === nActual) ? ' op-gs' : ''}${d?.valid ? '' : ' op-skipped'}`}
          title={d?.valid ? undefined : 'Not counted in the buffer (zero, negative or missing)'}
          rowSpan={rowSpan}
        >
          {d === null || d.value === null ? '—' : <QtyText q={q} cartons={d.value} />}
        </td>
      ))}
      <td className={`num ${forecast ? 'op-sec-forecast' : 'op-sec-actual'}`} rowSpan={rowSpan}>
        {s.avg_sales === null ? '—' : <QtyText q={q} cartons={s.avg_sales} />}
      </td>
    </>
  )
}

/**
 * One month's order: "—" when no order is calculated, a muted dot in a month without an order, else the month's
 * total as the order pill with its order dates on one line below ("12 · 26 Oct"). Above it the inventory the month
 * opens with; below, the SIT and commits landing in the month ("+143 ctn in transit"), the planned orders landing
 * ("+640 ctn order lands") and the inventory it closes with.
 */
function MonthCell({
  month,
  groupStart,
  arriving,
  landings,
  stock,
  q,
}: {
  month: MonthPlan
  groupStart: boolean
  arriving?: WeekArrivals
  landings?: OrderLanding[]
  stock?: { start: ReactNode; end: ReactNode }
  q: Qty
}) {
  const arrivalLines = (
    <>
      {arriving && <ArrivalLines arriving={arriving} when={`in ${monthLabel(month.month)}`} q={q} />}
      <OrderLandingLines landings={landings ?? []} q={q} />
    </>
  )
  const kind = orderCell(month)
  const gs = ` ${monthTone(month.month)}${groupStart ? ' op-gs' : ''}`
  if (kind === 'blocked') {
    return (
      <td className={`num op-muted${gs}`}>
        <span aria-hidden="true">—</span>
        <span className="visually-hidden">Not calculated</span>
        {arrivalLines}
      </td>
    )
  }
  if (kind === 'not-order-month') {
    return (
      <td className={`num${gs}`} title="Not an order month">
        <span className="op-muted" aria-hidden="true">
          ·
        </span>
        <span className="visually-hidden">Not an order month</span>
        {stock?.start}
        {arrivalLines}
        {stock?.end}
      </td>
    )
  }
  const total = month.order ?? 0
  const dates = monthDatesLine(month)
  const moq = month.moq_applied || placedOrders(month).some((o) => o.moq_applied)
  return (
    <td className={`num${gs}`}>
      {stock?.start}
      {total > 0 ? <span className="order-pill op-month-pill"><QtyText q={q} cartons={total} /></span> : <span className="op-muted">0</span>}
      {moq && <MoqTag />}
      {dates && <div className="op-sub">{dates}</div>}
      {arrivalLines}
      {stock?.end}
    </td>
  )
}

/**
 * The stock left at the end of a period, under its orders: red at 0 when the SKU has demand (a SKU with nothing to
 * sell and no stock is not short); nothing before the plan date or when no order is calculated.
 */
function StockLine({
  value,
  end,
  flagOut,
  q,
}: {
  value: number | null
  end: string
  flagOut: boolean
  q: Qty
}) {
  if (value === null) return null
  const rounded = Math.round(value) // whole cartons: out of stock is judged in cartons, whatever the unit shown
  const out = flagOut && rounded <= 0
  return (
    <div
      className={`op-stock-line${out ? ' out' : ''}`}
      title={out ? `Out of stock by ${fmtDate(end)}` : `Inventory expected on hand at the end of ${fmtDate(end)}`}
    >
      {out ? 'Out of stock' : <>Closing inventory: <QtyText q={q} cartons={q.unit === 'pcs' ? value : rounded} /></>}
    </div>
  )
}

/** The planned orders landing in a week or month column: "+640 ctn order lands". */
function OrderLandingLines({ landings, q }: { landings: OrderLanding[]; q: Qty }) {
  return (
    <>
      {landings.map((l) => (
        <div key={l.ordered} className="op-arrival op-line-lands" title={`Order placed ${fmtDate(l.ordered)} lands ${fmtDate(l.lands)}`}>
          +<QtyText q={q} cartons={l.cartons} /> order lands
        </div>
      ))}
    </>
  )
}

/** The SIT and commits landing in a month or week column: "+143 ctn in transit", "+50 ctn committed". */
function ArrivalLines({ arriving, when, q }: { arriving: WeekArrivals; when: string; q: Qty }) {
  return (
    <>
      {arriving.sit !== 0 && (
        <div className="op-arrival op-line-sit" title={`Stock in transit arriving ${when}`}>
          +<QtyText q={q} cartons={arriving.sit} /> in transit
        </div>
      )}
      {arriving.commit !== 0 && (
        <div className="op-arrival op-line-commit" title={`Commit arriving ${when}`}>
          +<QtyText q={q} cartons={arriving.commit} /> committed
        </div>
      )}
    </>
  )
}

/**
 * The week columns of one SKU's order plan: the orders placed in each Monday-to-Sunday week ("—" in every week when
 * no order is calculated, blank in a week without an order), then the SIT arriving that week ("+5,250 ctn in transit").
 * Each month's first week starts a column group.
 */
function WeekCells({
  months,
  groups,
  arrivals,
  landings,
  stock,
  q,
}: {
  months: MonthPlan[]
  groups: { month: string; weeks: string[] }[]
  arrivals: Map<string, WeekArrivals>
  landings: Map<string, OrderLanding[]> // planned orders by the week they land
  stock: { start: ReactNode; end: ReactNode }[] | null // opening and closing stock lines per week column, in column order
  q: Qty
}) {
  const blocked = months.some((m) => m.order === null)
  const byWeek = ordersByWeek(months)
  const starts = groups.flatMap((g) => g.weeks)
  return (
    <>
      {groups.flatMap((g) =>
        g.weeks.map((w, j) => {
          const weekStock = stock?.[starts.indexOf(w)]
          const gs = ` ${monthTone(g.month)}${j === 0 ? ' op-gs' : ''}`
          const lines = byWeek.get(w) ?? []
          const arriving = arrivals.get(w) ?? { sit: 0, commit: 0 }
          const arrivalLines = <ArrivalLines arriving={arriving} when={`the week of ${fmtDate(w)}`} q={q} />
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
              {weekStock?.start}
              {lines.map((o) => (
                <div key={o.date} className="op-week-line">
                  {o.qty > 0 ? (
                    <span className="order-pill">
                      <QtyText q={q} cartons={o.qty} /> order
                    </span>
                  ) : (
                    <span className="op-muted">0 order</span>
                  )}
                  {o.moq_applied && <MoqTag />}
                </div>
              ))}
              {arrivalLines}
              <OrderLandingLines landings={landings.get(w) ?? []} q={q} />
              {weekStock?.end}
            </td>
          )
        }),
      )}
    </>
  )
}
