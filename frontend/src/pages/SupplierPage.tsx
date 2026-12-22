import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { errorText, getSupplierSummary } from '../api'
import Icon from '../components/Icon'
import ModeSwitch from '../components/ModeSwitch'
import VersionSwitch from '../components/VersionSwitch'
import { cityLabel, fmtDate, fmtDayMonth, fmtQty } from '../lib/format'
import { hasOrderPlan, poLines, rowKey, skuView, summaryView, type PlanMode } from '../lib/mode'
import {
  flaggedSkus,
  isBlocked,
  monthBars,
  monthRangeLabel,
  nameList,
  PERIOD_LABEL,
  PO_HEADER,
  poLinesTsv,
  poQty,
  principalFlags,
  runOutCounts,
  splitPrincipals,
  summaryTotals,
  type FlaggedSku,
} from '../lib/principalSummary'
import { ROW_PARAM } from '../lib/runContext'
import { useRun } from '../lib/runContext'
import { usePlanMode } from '../lib/usePlanMode'
import type { SkuResult, SupplierSummary } from '../types'
import '../styles/summary.css'

const COLUMNS = 6
// PO lines shown before "Show N more lines".
const FIRST_LINES = 10

// The run layout loads the run and is keyed by run id, so switching runs starts this page afresh.
export default function SupplierPage() {
  const { runId, run, version, showVersion } = useRun()
  const [summary, setSummary] = useState<SupplierSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const [showIdle, setShowIdle] = useState(false)
  const [mode, setMode] = usePlanMode()

  // Fetched again whenever the run is replaced (recalculated, commits saved, edited, the other version shown).
  const shown = run.version
  useEffect(() => {
    let cancelled = false
    getSupplierSummary(runId, shown)
      .then((rows) => {
        if (!cancelled) setSummary(rows)
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err))
      })
    return () => {
      cancelled = true
    }
  }, [runId, version, shown])

  // An older run has no order plan: in plan mode its order figures are blank and the page asks for a recalculation.
  const noPlan = mode === 'plan' && !hasOrderPlan(run.result)
  const skus = run.result.skus
  const months = run.result.plan_months

  // SKUs to order on this cycle in the chosen mode, grouped by principal: the lines for one purchase order.
  const linesBySupplier = useMemo(() => poLines(skus, mode), [skus, mode])
  // A run split by city lists each line's city; older runs have one combined line per SKU.
  const byCity = useMemo(() => skus.some((s) => s.city !== null), [skus])
  const runOuts = useMemo(() => runOutCounts(skus), [skus])
  // The SKUs behind each principal's flags, listed when the principal is expanded.
  const flagged = useMemo(() => {
    const bySupplier = new Map<string, SkuResult[]>()
    for (const s of skus) bySupplier.set(s.supplier, [...(bySupplier.get(s.supplier) ?? []), s])
    return new Map([...bySupplier].map(([supplier, rows]) => [supplier, flaggedSkus(rows)]))
  }, [skus])
  const split = useMemo(() => splitPrincipals(summary ?? [], mode, noPlan), [summary, mode, noPlan])
  const totals = useMemo(() => summaryTotals(summary ?? [], linesBySupplier, mode), [summary, linesBySupplier, mode])

  function toggle(supplier: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(supplier)) next.delete(supplier)
      else next.add(supplier)
      return next
    })
  }

  const period = PERIOD_LABEL[mode]

  return (
    <>
      <div className="ps-toolbar">
        <ModeSwitch mode={mode} onChange={setMode} />
        <span className="muted">Largest purchase order first</span>
      </div>
      {/* Only the order plan differs between the versions, so the switch shows in Order plan mode only. */}
      {mode === 'plan' && ((run.actuals?.length ?? 0) > 0 || (run.submitted_at != null && (run.edit_count ?? 0) > 0)) && (
        <div className="ps-toolbar">
          <VersionSwitch run={run} onShow={(v) => void showVersion(v)} />
        </div>
      )}

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}

      {noPlan && (
        <div className="alert warn" role="status">
          Recalculate to see the order plan.
        </div>
      )}

      {!summary ? (
        !error && <p className="muted">Loading…</p>
      ) : (
        <>
          <div className="ps-totals">
            <div className="ps-total">
              <span className="ps-total-label">Cartons to order {period}</span>
              <span className="ps-total-value ps-total-order">{noPlan ? '—' : fmtQty(totals.cartons)}</span>
              <span className="ps-total-note">
                {noPlan
                  ? 'Recalculate to see the order plan'
                  : `on ${totals.principalsWithPo} principal${totals.principalsWithPo === 1 ? "'s purchase order" : "s' purchase orders"}`}
              </span>
            </div>
            <div className="ps-total">
              <span className="ps-total-label">Lines to order</span>
              <span className="ps-total-value">{noPlan ? '—' : fmtQty(totals.lines)}</span>
              <span className="ps-total-note">{byCity ? 'SKU and region pairs' : 'SKUs'}</span>
            </div>
            <div className="ps-total">
              <span className="ps-total-label">Not calculated</span>
              <span className={`ps-total-value${totals.blockedSkus > 0 ? ' ps-total-danger' : ''}`}>
                {fmtQty(totals.blockedSkus)} SKU{totals.blockedSkus === 1 ? '' : 's'}
              </span>
              <span className="ps-total-note">
                {totals.blockedSkus === 0 ? (
                  'Every SKU has a holding set'
                ) : (
                  <>
                    {totals.blocked.length > 0
                      ? `No holding at all: ${nameList(totals.blocked)} · `
                      : `${totals.blockedSkus === 1 ? 'Has' : 'Have'} no holding · `}
                    <Link to="/settings" className="ps-strong-link">
                      Set holding
                    </Link>
                  </>
                )}
              </span>
            </div>
          </div>

          <section className="panel ps-panel" aria-label="Principals">
            <div className="ps-scroll">
              <table className="ps-table">
                <thead>
                  <tr>
                    <th scope="col">Principal</th>
                    <th scope="col" className="num">
                      SKUs
                    </th>
                    <th scope="col" className="num">
                      To order
                    </th>
                    <th scope="col" className="num ps-po-head">
                      {PO_HEADER[mode]}
                    </th>
                    <th scope="col">{monthRangeLabel(months)}</th>
                    <th scope="col">Flags</th>
                  </tr>
                </thead>
                <tbody>
                  {[...split.shown, ...(showIdle ? split.idle : [])].map((s) => (
                    <PrincipalRow
                      key={s.supplier}
                      s={s}
                      mode={mode}
                      noPlan={noPlan}
                      months={months}
                      runOuts={runOuts.get(s.supplier) ?? 0}
                      open={expanded.has(s.supplier)}
                      onToggle={() => toggle(s.supplier)}
                      onOpen={() => !expanded.has(s.supplier) && toggle(s.supplier)}
                      flagged={flagged.get(s.supplier) ?? []}
                      runId={runId}
                      lines={linesBySupplier.get(s.supplier) ?? []}
                      byCity={byCity}
                      planDate={run.result.plan_date}
                    />
                  ))}
                  {split.shown.length === 0 && split.idle.length === 0 && (
                    <tr>
                      <td colSpan={COLUMNS} className="muted">
                        This run has no principals.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {split.idle.length > 0 && (
              <div className="ps-foot">
                <button
                  type="button"
                  className="link-button ps-foot-button"
                  aria-expanded={showIdle}
                  onClick={() => setShowIdle((v) => !v)}
                >
                  {showIdle
                    ? `Hide principals with nothing to order ${period}`
                    : `Show ${split.idle.length} principal${split.idle.length === 1 ? '' : 's'} with nothing to order ${period}`}
                </button>
              </div>
            )}
          </section>
        </>
      )}
    </>
  )
}

interface RowProps {
  s: SupplierSummary
  mode: PlanMode
  noPlan: boolean
  months: string[]
  runOuts: number
  open: boolean
  onToggle: () => void
  onOpen: () => void
  flagged: FlaggedSku[]
  runId: number
  lines: SkuResult[]
  byCity: boolean
  planDate: string
}

function PrincipalRow({
  s,
  mode,
  noPlan,
  months,
  runOuts,
  open,
  onToggle,
  onOpen,
  flagged,
  runId,
  lines,
  byCity,
  planDate,
}: RowProps) {
  const blocked = isBlocked(s)
  const view = summaryView(s, mode)
  const po = poQty(s, mode)
  const bars = monthBars(blocked || noPlan ? null : view.monthly, months)
  const chartTitle = noPlan
    ? 'Recalculate to see the order plan'
    : blocked
      ? 'Not calculated: holding not set'
      : bars.map((b) => b.title).join('\n')
  const flags = principalFlags(s, runOuts)
  const detailId = `ps-lines-${s.supplier.replace(/[^A-Za-z0-9]+/g, '-')}`

  return (
    <Fragment>
      <tr className={`ps-row${open ? ' ps-row-open' : ''}`}>
        <td>
          <div className="ps-name">
            <button
              type="button"
              className="ps-expand"
              aria-expanded={open}
              aria-controls={open ? detailId : undefined}
              aria-label={`PO lines for ${s.supplier}`}
              onClick={onToggle}
            >
              <Icon name="chevronRight" size={14} className="ps-chevron" />
            </button>
            <strong>{s.supplier}</strong>
          </div>
        </td>
        <td className="num">{fmtQty(s.sku_count)}</td>
        <td className="num">{blocked || noPlan || view.skusToOrder === null ? '—' : fmtQty(view.skusToOrder)}</td>
        <td className="num">
          {blocked ? (
            <span className="muted">Not calculated</span>
          ) : noPlan || po === null ? (
            <span className="muted">—</span>
          ) : po > 0 ? (
            <span className="order-pill ps-po">{fmtQty(po)}</span>
          ) : (
            <span className="muted">0</span>
          )}
        </td>
        <td>
          {months.length === 0 ? (
            <span className="muted ps-small">Recalculate to see the 12-month plan</span>
          ) : (
            <div className="ps-chart" role="img" aria-label={chartTitle.replace(/\n/g, '; ')} title={chartTitle}>
              {bars.map((b) => (
                <span
                  key={b.month}
                  className={`ps-bar${b.first ? ' ps-bar-first' : b.kind === 'order' ? '' : ' ps-bar-flat'}`}
                  style={{ height: b.height }}
                  title={b.title}
                />
              ))}
            </div>
          )}
        </td>
        <td>
          {flags.length > 0 && (
            <button
              type="button"
              className="chips ps-flags"
              aria-label={`Show the flagged SKUs for ${s.supplier}`}
              title="Show which SKUs"
              aria-controls={open ? detailId : undefined}
              onClick={onOpen}
            >
              {flags.map((f) => (
                <span key={f.label} className={`chip chip-${f.tone}`}>
                  {f.label}
                </span>
              ))}
            </button>
          )}
        </td>
      </tr>
      {open && (
        <tr className="ps-detail-row" id={detailId}>
          <td colSpan={COLUMNS}>
            <PoLines s={s} mode={mode} noPlan={noPlan} lines={lines} byCity={byCity} planDate={planDate} />
            {flagged.length > 0 && <FlaggedList supplier={s.supplier} flagged={flagged} runId={runId} />}
          </td>
        </tr>
      )}
    </Fragment>
  )
}

/** The SKUs behind the principal's flags, each linked to its row on the order plan. */
function FlaggedList({ supplier, flagged, runId }: { supplier: string; flagged: FlaggedSku[]; runId: number }) {
  return (
    <div className="ps-detail ps-flagged">
      <div className="ps-detail-head">
        <strong>
          Flagged SKUs · {flagged.length}
        </strong>
      </div>
      <div className="ps-lines-wrap">
        <table className="ps-lines" aria-label={`Flagged SKUs for ${supplier}`}>
          <thead>
            <tr>
              <th scope="col">SAP code</th>
              <th scope="col">Description</th>
              <th scope="col">Flags</th>
            </tr>
          </thead>
          <tbody>
            {flagged.map((f) => (
              <tr key={f.sap_code}>
                <td className="mono ps-code">
                  <Link
                    to={`/runs/${runId}?${ROW_PARAM}=${encodeURIComponent(rowKey(f.row))}`}
                    title="Open this SKU on the order plan"
                  >
                    {f.sap_code}
                  </Link>
                </td>
                <td className="ps-desc" title={f.description}>
                  {f.description}
                </td>
                <td>
                  <div className="ps-flag-list">
                    {f.flags.map((x) => (
                      <span key={x.label} className="ps-flag-item">
                        <span className={`chip chip-${x.tone}`}>{x.label}</span>
                        {x.note && <span className="ps-flag-note">{x.note}</span>}
                      </span>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

type CopyState = { kind: 'idle' } | { kind: 'copied'; count: number } | { kind: 'error' }

function PoLines({
  s,
  mode,
  noPlan,
  lines,
  byCity,
  planDate,
}: {
  s: SupplierSummary
  mode: PlanMode
  noPlan: boolean
  lines: SkuResult[]
  byCity: boolean
  planDate: string
}) {
  const [showAll, setShowAll] = useState(false)
  const [copy, setCopy] = useState<CopyState>({ kind: 'idle' })
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  if (noPlan) return <p className="muted ps-detail-note">Recalculate to see the order plan.</p>
  if (lines.length === 0) {
    return (
      <p className="muted ps-detail-note">
        {isBlocked(s) ? 'None of its SKUs has a holding set, so no orders are calculated.' : 'No SKUs to order.'}
      </p>
    )
  }

  const cartons = lines.reduce((sum, l) => sum + (skuView(l, mode).orderQty ?? 0), 0)
  const visible = showAll ? lines : lines.slice(0, FIRST_LINES)
  const hidden = lines.length - FIRST_LINES

  async function onCopy() {
    window.clearTimeout(timer.current)
    const ok = await copyText(poLinesTsv(lines, mode, byCity, planDate))
    setCopy(ok ? { kind: 'copied', count: lines.length } : { kind: 'error' })
    if (ok) timer.current = window.setTimeout(() => setCopy({ kind: 'idle' }), 2500)
  }

  return (
    <div className="ps-detail">
      <div className="ps-detail-head">
        <strong>
          PO lines for {fmtDayMonth(planDate)} · {lines.length} line{lines.length === 1 ? '' : 's'} · {fmtQty(cartons)}{' '}
          carton{cartons === 1 ? '' : 's'}
        </strong>
        <div className="ps-detail-actions">
          <span className={`ps-copy-status${copy.kind === 'error' ? ' ps-copy-error' : ''}`} aria-live="polite">
            {copy.kind === 'copied' && (
              <>
                <Icon name="check" size={14} /> Copied {copy.count} line{copy.count === 1 ? '' : 's'}
              </>
            )}
            {copy.kind === 'error' && "Couldn't reach the clipboard. Select the lines and copy them by hand."}
          </span>
          <button type="button" onClick={onCopy} aria-label={`Copy lines for ${s.supplier}`}>
            <Icon name="copy" size={15} />
            Copy lines
          </button>
        </div>
      </div>
      <div className="ps-lines-wrap">
        <table className="ps-lines">
          <thead>
            <tr>
              <th scope="col">SAP code</th>
              <th scope="col">Description</th>
              {byCity && <th scope="col">Region</th>}
              <th scope="col" className="num">
                Order qty
              </th>
              <th scope="col">Next calc date</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((sku) => {
              const line = skuView(sku, mode)
              return (
                <tr key={rowKey(sku)}>
                  <td className="mono ps-code">{sku.sap_code}</td>
                  <td className="ps-desc" title={sku.description}>
                    {sku.description}
                  </td>
                  {byCity && <td>{cityLabel(sku.city)}</td>}
                  <td className="num">
                    <span className="order-pill">{fmtQty(line.orderQty ?? 0)}</span>
                    {line.moqApplied && (
                      <span className="chip chip-grey tag" title="Rounded up to the MOQ">
                        MOQ
                      </span>
                    )}
                  </td>
                  <td>{sku.next_calc_date === null ? '—' : fmtDate(sku.next_calc_date)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        {hidden > 0 && (
          <button type="button" className="ps-more" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
            {showAll ? 'Show fewer lines' : `Show ${hidden} more line${hidden === 1 ? '' : 's'}`}
          </button>
        )}
      </div>
    </div>
  )
}

/** Puts text on the clipboard; false when the browser refuses (no clipboard API outside HTTPS, or permission denied). */
async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // Fall through to the older way below.
  }
  // Pages served over plain HTTP have no clipboard API: copy through a hidden text area instead.
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  const active = document.activeElement as HTMLElement | null
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {
    ok = false
  }
  document.body.removeChild(area)
  active?.focus()
  return ok
}
