import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  cityLabel,
  DAYS_PER_MONTH,
  fmtCycle,
  fmtDate,
  fmtDayMonth,
  fmtHolding,
  fmtQty,
  monthLabel,
  orderExplanation,
} from '../lib/format'
import { commitCartons, LEVEL_LABEL, MODE_LABEL, orderCell, rowKey, skuView, type PlanMode } from '../lib/mode'
import {
  capitalise,
  flowEvents,
  landsOn,
  nextOrder,
  runOutArrivalCartons,
  visibleEvents,
  type FlowEvent,
} from '../lib/drawer'
import {
  fmtCompact,
  landingTotals,
  projectionNote,
  stockByWeek,
  type ArrivalKind,
  type StockProjection,
} from '../lib/stockByWeek'
import type { City, ParseWarning, SkuResult } from '../types'
import { qtyFor, type Qty, type QtyUnit } from '../lib/units'
import { weekLabel, type ActualRegion } from '../lib/actuals'
import { weekEnd } from '../lib/mode'
import ActualCell from './ActualCell'
import Icon from './Icon'
import QtyText from './QtyText'
import OrderEditor from './OrderEditor'
import StatusChip from './StatusChip'
import '../styles/drawer.css'

interface Props {
  sku: SkuResult
  planDate: string
  mode: PlanMode // the page's mode: the order, status, arithmetic and 12 months shown are that plan's
  unit: QtyUnit // the unit quantities show in; the Arithmetic tab stays in cartons, as calculated
  warnings: ParseWarning[] // warnings for this SAP code only
  onClose: () => void
  // Given for a submitted plan's updated order plan: the 12 months tab lets the planner change its orders.
  onSaveOrders?: (changes: { date: string; qty: number }[]) => Promise<void>
  // Given for a saved plan's row that takes actual sales: the weeks that can take one (first days), each week's
  // regions, and the save.
  actualSales?: ActualSalesProps
}

export interface ActualSalesProps {
  weeks: string[]
  regions: (week: string) => ActualRegion[]
  onSave: (week: string, changes: { city: City; cartons: number | null }[]) => Promise<void>
}

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'arithmetic', label: 'Arithmetic' },
  { id: 'months', label: '12 months' },
  { id: 'warnings', label: 'Warnings' },
] as const

type TabId = (typeof TABS)[number]['id']

const FIRST_ORDERS = 3 // orders listed under "Coming in and going out" before "Show all"

/** The SKU detail drawer: slides over the plan table from the right; Esc or the close button closes it. */
export default function SkuDetail({ sku, planDate, mode, unit, warnings, onClose, onSaveOrders, actualSales }: Props) {
  const id = useId()
  const headingId = `${id}-title`
  const headingRef = useRef<HTMLHeadingElement>(null)
  const [tab, setTab] = useState<TabId>('overview')
  const key = rowKey(sku)

  // Focus moves into the drawer when it opens and when another row is picked; the plan page returns it to the row.
  useEffect(() => {
    headingRef.current?.focus()
  }, [key])

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault()
        onClose()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const view = skuView(sku, mode)
  const q = qtyFor(unit, sku.packing_size)
  // An older run has no order plan: say so rather than show blanks next to the forecast's status.
  const noPlan = mode === 'plan' && sku.order_plan === null
  const sub = [
    sku.supplier,
    sku.city !== null
      ? cityLabel(sku.city)
      : sku.regions
        ? sku.regions.map((c) => cityLabel(c)).join(' and ') + (sku.regions.length > 1 ? ' added together' : ' only')
        : null,
    sku.packing_size !== null ? `${fmtQty(sku.packing_size)} pcs per carton` : null,
    unit === 'pcs' && q.unit === 'ctn' ? 'no UOM, so shown in cartons' : null,
  ].filter(Boolean)

  return (
    <div className="dr" role="dialog" aria-modal="false" aria-labelledby={headingId}>
      <header className="dr-head">
        <div className="dr-head-row">
          <div className="dr-title">
            <span className="mono dr-code">{sku.sap_code}</span>
            <h2 id={headingId} ref={headingRef} tabIndex={-1}>
              {sku.description}
            </h2>
            <span className="dr-sub">{sub.join(' · ')}</span>
          </div>
          <button type="button" className="icon-button dr-close" onClick={onClose} aria-label="Close details">
            <Icon name="close" />
          </button>
        </div>
        {!noPlan && (
          <div className="dr-chips">
            <StatusChip status={view.status} zeroForecast={sku.zero_forecast} />
            {sku.runs_out_on && <span className="chip chip-red-solid">Runs out before SIT</span>}
            {commitCartons(sku) > 0 && (
              <span
                className="chip chip-blue"
                title="Has a commit: stock agreed with the principal, not from the Stock in Transit file"
              >
                Commit
              </span>
            )}
            {mode === 'plan' && sku.edited && (
              <span className="chip chip-violet" title="An order was changed after the plan was submitted">
                Edited
              </span>
            )}
          </div>
        )}
      </header>

      <div className="dr-body">
        {noPlan && <div className="alert warn">Recalculate to see the order plan.</div>}
        <RunOutAlert sku={sku} planDate={planDate} q={q} />
        {sku.zero_forecast && (
          <div className="alert warn">
            Zero forecast: all 3 forecast months are zero or missing. The order is calculated from actual sales only,
            so review it before ordering.
          </div>
        )}

        <KeyFigures sku={sku} planDate={planDate} mode={mode} q={q} />
        {actualSales && actualSales.weeks.length > 0 && <ActualSales key={key} {...actualSales} />}

        <Tabs id={id} tab={tab} onChange={setTab} warningCount={warnings.length}>
          {(t) =>
            t === 'overview' ? (
              <Overview key={key} sku={sku} planDate={planDate} mode={mode} q={q} />
            ) : t === 'arithmetic' ? (
              <Arithmetic sku={sku} planDate={planDate} mode={mode} inPieces={q.unit === 'pcs'} />
            ) : t === 'months' ? (
              <Months sku={sku} mode={mode} noPlan={noPlan} q={q} onSaveOrders={onSaveOrders} />
            ) : (
              <Warnings warnings={warnings} />
            )
          }
        </Tabs>
      </div>
    </div>
  )
}

/* ---- Run-out alert ------------------------------------------------------------------------- */

function RunOutAlert({ sku, planDate, q }: { sku: SkuResult; planDate: string; q: Qty }) {
  if (!sku.runs_out_on || !sku.runs_out_arrival) return null
  const cartons = runOutArrivalCartons(sku, planDate)
  const lands = landsOn(planDate, sku.lead_time_days)
  let order: string
  if (lands === null) order = 'Lead time is not set, so chase the delivery: a new order may not arrive before it.'
  else if (lands > sku.runs_out_arrival)
    order = `An order placed today lands about ${fmtDayMonth(lands)}, so chase the delivery.`
  else order = `An order placed today lands about ${fmtDayMonth(lands)}.`
  return (
    <div className="dr-runout" role="status">
      <Icon name="clock" size={20} color="var(--danger)" />
      <div>
        <strong>Runs out about {fmtDayMonth(sku.runs_out_on)}</strong>
        <span>
          {cartons > 0 ? `${q.fmt(cartons)} ${q.word} of stock in transit arrive` : 'Its stock in transit arrives'} the
          week of {fmtDayMonth(sku.runs_out_arrival)}. {order}
        </span>
      </div>
    </div>
  )
}

/* ---- Key figures --------------------------------------------------------------------------- */

function Figure({ label, value, note, tone }: { label: string; value: ReactNode; note?: ReactNode; tone?: 'order' }) {
  return (
    <div className={`dr-fig${tone ? ` dr-fig-${tone}` : ''}`}>
      <dt>{label}</dt>
      <dd>
        <span className="dr-fig-value">{value}</span>
        {note && <span className="dr-fig-note">{note}</span>}
      </dd>
    </div>
  )
}

function KeyFigures({ sku, planDate, mode, q }: { sku: SkuResult; planDate: string; mode: PlanMode; q: Qty }) {
  const view = skuView(sku, mode)
  const next = nextOrder(sku, planDate, mode)
  const lead = sku.lead_time_days
  const leadText = lead === null ? 'lead time not set' : `lead time ${fmtQty(lead)} d`

  let nextFigure: ReactNode
  if (next.state === 'order') {
    const lands = landsOn(next.date, lead)
    nextFigure = (
      <Figure
        tone="order"
        label={`Next order · ${fmtDayMonth(next.date)}`}
        value={
          <>
            <QtyText q={q} cartons={next.qty} />
          </>
        }
        note={
          next.moqApplied && sku.moq > 0
            ? `Rounded up to MOQ ${q.fmt(sku.moq)} ${q.short}`
            : lands !== null
              ? `Lands about ${fmtDayMonth(lands)}`
              : 'Lead time not set'
        }
      />
    )
  } else if (next.state === 'none') {
    nextFigure = (
      <Figure
        label="Next order"
        value="None"
        note={next.nextCheck ? `Next check ${fmtDayMonth(next.nextCheck)}` : 'No order on the plan date'}
      />
    )
  } else if (next.state === 'not-calculated') {
    nextFigure = <Figure label="Next order" value="—" note="Not calculated: holding not set" />
  } else {
    nextFigure = <Figure label="Next order" value="—" note="Recalculate to see the order plan" />
  }

  // Inventory is on hand only; stock in transit (commits included) is noted under it.
  const breakdown =
    (sku.pg_sellable !== null && sku.pdg_sellable !== null
      ? `PG ${q.fmt(sku.pg_sellable)} ${q.short} + PDG ${q.fmt(sku.pdg_sellable)} ${q.short}`
      : `Sellable ${q.fmt(sku.sellable)} ${q.short}`) +
    (sku.sit !== 0 ? ` · +${q.fmt(sku.sit)} ${q.short} in transit` : '')
  const nonSellable =
    sku.pg_non_sellable !== null && sku.pdg_non_sellable !== null
      ? `Not sellable: PG ${q.fmt(sku.pg_non_sellable)} ${q.short} · PDG ${q.fmt(sku.pdg_non_sellable)} ${q.short}`
      : null

  const bufferNote =
    sku.holding_days === null
      ? 'Holding not set'
      : sku.avg_sales === null
        ? 'No demand data'
        : `avg ${q.fmt(sku.avg_sales)} ${q.short} ÷ ${DAYS_PER_MONTH} × ${fmtHolding(sku.holding_days)}`

  const levelNote =
    mode === 'plan' ? `${capitalise(fmtCycle(sku.order_cycle_weeks))} · ${leadText}` : `Every month · ${leadText}`

  return (
    <dl className="dr-figs">
      {nextFigure}
      <Figure
        label="Inventory"
        value={<QtyText q={q} cartons={sku.sellable} />}
        note={
          <>
            {breakdown}
            {nonSellable && (
              <>
                <br />
                {nonSellable}
              </>
            )}
          </>
        }
      />
      <Figure label="Buffer" value={sku.buffer === null ? '—' : <QtyText q={q} cartons={sku.buffer} />} note={bufferNote} />
      <Figure
        label={LEVEL_LABEL[mode]}
        value={view.level === null ? '—' : <QtyText q={q} cartons={view.level} />}
        note={levelNote}
      />
    </dl>
  )
}

/* ---- Actual sales -------------------------------------------------------------------------- */

function ActualSales({ weeks, regions, onSave }: ActualSalesProps) {
  const headingId = `${useId()}-actuals`
  return (
    <section className="dr-section" aria-labelledby={headingId}>
      <div className="dr-section-head">
        <h3 id={headingId}>Actual sales</h3>
        <span>cartons sold in each week that has started</span>
      </div>
      <table className="dr-table">
        <thead>
          <tr>
            <th scope="col">Week</th>
            <th scope="col" className="num">
              Forecast (ctn)
            </th>
            <th scope="col" className="num">
              Actual (ctn)
            </th>
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => {
            const label = weekLabel(week)
            const rs = regions(week)
            return (
              <tr key={week}>
                <td>
                  {label} <span className="dr-note">{fmtDayMonth(week)}–{fmtDayMonth(weekEnd(week))}</span>
                </td>
                <td className="num">{fmtQty(rs.reduce((s, r) => s + r.forecast, 0))}</td>
                <td className="num">
                  <ActualCell label={label} regions={rs} onSave={(changes) => onSave(week, changes)} />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="dr-note">
        A week with actual sales sells that number instead of the forecast, and the orders after it are worked out
        again. Empty a field to remove its actual.
      </p>
    </section>
  )
}

/* ---- Tabs ---------------------------------------------------------------------------------- */

function Tabs({
  id,
  tab,
  onChange,
  warningCount,
  children,
}: {
  id: string
  tab: TabId
  onChange: (t: TabId) => void
  warningCount: number
  children: (t: TabId) => ReactNode
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])

  function onKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    const i = TABS.findIndex((t) => t.id === tab)
    let next = -1
    if (e.key === 'ArrowRight') next = (i + 1) % TABS.length
    else if (e.key === 'ArrowLeft') next = (i - 1 + TABS.length) % TABS.length
    else if (e.key === 'Home') next = 0
    else if (e.key === 'End') next = TABS.length - 1
    if (next < 0) return
    e.preventDefault()
    onChange(TABS[next].id)
    refs.current[next]?.focus()
  }

  return (
    <div className="dr-tabs-wrap">
      <div className="dr-tabs" role="tablist" aria-label="Detail sections" onKeyDown={onKeyDown}>
        {TABS.map((t, i) => (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="tab"
            id={`${id}-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`${id}-panel-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => onChange(t.id)}
          >
            {t.label}
            {t.id === 'warnings' && warningCount > 0 && (
              <span className="count-badge warn" aria-label={`${warningCount} warnings`}>
                {warningCount}
              </span>
            )}
          </button>
        ))}
      </div>
      {TABS.map((t) => (
        <div
          key={t.id}
          role="tabpanel"
          id={`${id}-panel-${t.id}`}
          aria-labelledby={`${id}-tab-${t.id}`}
          hidden={tab !== t.id}
          tabIndex={0}
          className="dr-panel"
        >
          {tab === t.id && children(t.id)}
        </div>
      ))}
    </div>
  )
}

/* ---- Overview ------------------------------------------------------------------------------ */

function Overview({ sku, planDate, mode, q }: { sku: SkuResult; planDate: string; mode: PlanMode; q: Qty }) {
  return (
    <>
      <StockChart projection={stockByWeek(sku, planDate, mode)} mode={mode} note={projectionNote(sku)} q={q} />
      <DemandInputs sku={sku} q={q} />
      <ComingAndGoing sku={sku} planDate={planDate} mode={mode} q={q} />
      <SettingsUsed sku={sku} q={q} />
    </>
  )
}

const TAG_TEXT: Record<ArrivalKind, string> = { sit: 'SIT', commit: 'commit', order: 'order' }
const TAG_LANE = 19 // px per row of tags above the bars
const PLOT_HEIGHT = 140 // px for the tallest bar

function StockChart({
  projection,
  mode,
  note,
  q,
}: {
  projection: StockProjection
  mode: PlanMode
  note: string
  q: Qty
}) {
  const headingId = `${useId()}-stock`
  let body: ReactNode
  if (projection.kind === 'none') {
    body = (
      <p className="dr-note">
        {projection.reason === 'blocked'
          ? 'No projection: holding is not set for this principal, so no orders are calculated.'
          : 'No projection: this SKU has no sales above zero to project from.'}
      </p>
    )
  } else {
    const { weeks, buffer } = projection
    const max = Math.max(buffer ?? 0, ...weeks.map((w) => w.stock), 1)
    const scale = PLOT_HEIGHT / max
    // Each week's tags; a week right after one with tags starts its tags one row higher so they don't overlap.
    const tags = weeks.map((w) => [
      ...(w.runsOut ? [{ key: 'out', text: 'Runs out', tone: 'out' }] : []),
      ...landingTotals(w).map((t) => ({
        key: t.kind,
        text: `+${fmtCompact(q.of(t.cartons))} ${TAG_TEXT[t.kind]}`,
        tone: t.kind,
      })),
    ])
    const lanes: number[] = []
    for (let i = 0; i < tags.length; i++) {
      lanes.push(i > 0 && tags[i - 1].length > 0 && lanes[i - 1] === 0 ? tags[i - 1].length : 0)
    }
    const laneRows = Math.max(1, ...tags.map((t, i) => (t.length ? lanes[i] + t.length : 0)))
    const ordersNote = projection.ordersIncluded
      ? projection.leadTimeDays === null
        ? 'Lead time is not set, so orders are shown landing on their order date.'
        : `Planned orders land ${fmtQty(projection.leadTimeDays)} days after they are placed.`
      : mode === 'forecast'
        ? 'The order demand forecast has no order dates, so new orders are left out.'
        : 'New orders are left out: recalculate to see the order plan.'
    body = (
      <>
        <div className="dr-chart" aria-hidden="true">
          <div
            className="dr-plot"
            style={{ paddingTop: laneRows * TAG_LANE + 4, height: laneRows * TAG_LANE + 4 + PLOT_HEIGHT + 18 }}
          >
            {buffer !== null && (
              <div className="dr-buffer" style={{ bottom: buffer * scale }}>
                <span>Buffer <QtyText q={q} cartons={buffer} /></span>
              </div>
            )}
            {weeks.map((w, i) => (
              <div key={w.start} className="dr-week">
                {tags[i].map((t, j) => (
                  <span
                    key={t.key}
                    className={`dr-tag dr-tag-${t.tone}`}
                    style={{ top: -(lanes[i] + j + 1) * TAG_LANE - 2 }}
                  >
                    {t.text}
                  </span>
                ))}
                <span className="dr-bar-label">{fmtCompact(q.of(w.stock))}</span>
                <span className={`dr-bar${w.low ? ' low' : ''}`} style={{ height: Math.max(3, w.stock * scale) }} />
              </div>
            ))}
          </div>
          <div className="dr-axis">
            {weeks.map((w) => (
              <span key={w.start}>{fmtDayMonth(w.start)}</span>
            ))}
          </div>
        </div>
        <table className="visually-hidden">
          <caption>Projected stock at the start of each week, in {q.word}</caption>
          <thead>
            <tr>
              <th scope="col">Week starting</th>
              <th scope="col">Stock</th>
              <th scope="col">Landed that week</th>
              <th scope="col">Note</th>
            </tr>
          </thead>
          <tbody>
            {weeks.map((w) => (
              <tr key={w.start}>
                <td>{fmtDate(w.start)}</td>
                <td><QtyText q={q} cartons={w.stock} /></td>
                <td>
                  {landingTotals(w)
                    .map((t) => `${q.fmt(t.cartons)} ${q.short} ${TAG_TEXT[t.kind]}`)
                    .join(', ') || 'Nothing'}
                </td>
                <td>
                  {[w.low ? "Below one week's demand" : '', w.runsOut ? 'Runs out this week' : '']
                    .filter(Boolean)
                    .join('; ')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="dr-legend" aria-hidden="true">
          <span>
            <i className="dr-key-bar" /> Stock
          </span>
          <span>
            <i className="dr-key-bar low" /> Below one week&apos;s demand
          </span>
          {buffer !== null && (
            <span>
              <i className="dr-key-line" /> Buffer
            </span>
          )}
        </div>
        <p className="dr-note">
          {note} {ordersNote}
        </p>
      </>
    )
  }
  return (
    <section className="dr-section" aria-labelledby={headingId}>
      <div className="dr-section-head">
        <h3 id={headingId}>Stock by week</h3>
        {projection.kind === 'chart' && <span>projected {q.word} at the start of each week</span>}
      </div>
      {body}
    </section>
  )
}

function DemandInputs({ sku, q }: { sku: SkuResult; q: Qty }) {
  const headingId = `${useId()}-demand`
  return (
    <section className="dr-section" aria-labelledby={headingId}>
      <div className="dr-section-head">
        <h3 id={headingId}>Demand inputs</h3>
        <span>
          {sku.avg_sales === null ? 'no values above zero' : `avg of values above zero = ${q.fmt(sku.avg_sales)} ${q.short}`}
        </span>
      </div>
      <ul className="dr-demand">
        {sku.demand_values.map((d) => (
          <li
            key={`${d.source}-${d.month}`}
            className={`dr-demand-tile ${d.source}${d.valid ? '' : ' skipped'}`}
            title={`${monthLabel(d.month)}, ${d.source === 'actual' ? 'actual sales' : 'sales forecast'}: ${
              d.value === null ? 'no value' : `${q.exact(d.value)} ${q.word}`
            }${d.valid ? '' : ' (not counted)'}`}
          >
            <span className="dr-demand-month">{monthLabel(d.month).slice(0, 3)}</span>
            <span className="dr-demand-value">{d.value === null ? '—' : q.fmt(d.value)}</span>
            <span className="dr-demand-source">{d.source === 'actual' ? 'Actual' : 'Fcst'}</span>
            {!d.valid && <span className="visually-hidden">, not counted</span>}
          </li>
        ))}
      </ul>
      <p className="dr-note">Only values above zero are counted; struck-out values are skipped.</p>
    </section>
  )
}

const EVENT_TAG: Record<FlowEvent['kind'], { label: string; className: string }> = {
  sit: { label: 'SIT', className: 'chip chip-blue' },
  commit: { label: 'Commit', className: 'chip chip-blue' },
  order: { label: 'Order', className: 'chip chip-order' },
}

function eventText(e: FlowEvent): string {
  if (e.kind === 'sit') return 'From the Stock in Transit file'
  if (e.kind === 'commit') return 'Agreed with the principal'
  if (e.month) return 'This month in the forecast'
  const place = e.today ? 'Place today' : 'Place'
  return e.landsOn ? `${place} · lands about ${fmtDayMonth(e.landsOn)}` : `${place} · lead time not set`
}

function ComingAndGoing({ sku, planDate, mode, q }: { sku: SkuResult; planDate: string; mode: PlanMode; q: Qty }) {
  const headingId = `${useId()}-flow`
  const [showAll, setShowAll] = useState(false)
  const events = flowEvents(sku, planDate, mode)
  const orderCount = events.filter((e) => e.kind === 'order').length
  const shown = visibleEvents(events, showAll, FIRST_ORDERS)
  return (
    <section className="dr-section" aria-labelledby={headingId}>
      <h3 id={headingId}>Coming in and going out</h3>
      {events.length === 0 ? (
        <p className="dr-note">No stock in transit, commits or orders.</p>
      ) : (
        <ul className="dr-flow">
          {shown.map((e) => (
            <li key={`${e.kind}|${e.date}`}>
              <span className="dr-flow-date">{e.month ? monthLabel(e.month) : fmtDayMonth(e.date)}</span>
              <span className="dr-flow-what">
                <span className={EVENT_TAG[e.kind].className}>{EVENT_TAG[e.kind].label}</span>
                <span className="dr-flow-text">{eventText(e)}</span>
              </span>
              <span className={`dr-flow-qty ${e.kind === 'order' ? 'order' : 'in'}`}>
                {e.kind === 'order' ? '' : '+'}
                <QtyText q={q} cartons={e.cartons} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {orderCount > FIRST_ORDERS && (
        <button
          type="button"
          className="link-button dr-show-all"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll ? `Show the first ${FIRST_ORDERS} orders` : `Show all ${orderCount} orders`}
        </button>
      )}
      {(sku.sit !== 0 || commitCartons(sku) > 0) && (
        <p className="dr-note">
          {sku.sit_arrivals === null
            ? 'Saved before the Stock in Transit file, so all SIT counts from the plan date.'
            : 'Each delivery lands on the first day of its arrival week (the plan date if that is earlier).'}
        </p>
      )}
    </section>
  )
}

function SettingsUsed({ sku, q }: { sku: SkuResult; q: Qty }) {
  const headingId = `${useId()}-settings`
  return (
    <section className="dr-section" aria-labelledby={headingId}>
      <div className="dr-section-head">
        <h3 id={headingId}>SKU settings used</h3>
        <Link to="/settings" className="dr-edit" aria-label={`Edit settings for ${sku.supplier}`}>
          <Icon name="edit" size={14} />
          Edit
        </Link>
      </div>
      <dl className="dr-settings">
        <div>
          <dt>Holding</dt>
          <dd className={sku.holding_days === null ? 'dr-missing' : undefined}>{fmtHolding(sku.holding_days, 'Not set')}</dd>
        </div>
        <div>
          <dt>MOQ</dt>
          <dd>
            {sku.moq <= 0
              ? 'None'
              : q.unit === 'pcs'
                ? `${fmtQty(sku.moq)} ctn (${q.fmt(sku.moq)} pcs)` // set in cartons
                : `${fmtQty(sku.moq)} ctn`}
          </dd>
        </div>
        <div>
          <dt>Lead time</dt>
          <dd>{sku.lead_time_days === null ? 'Not set' : `${fmtQty(sku.lead_time_days)} days`}</dd>
        </div>
        <div>
          <dt>Order cycle</dt>
          <dd>{capitalise(fmtCycle(sku.order_cycle_weeks))}</dd>
        </div>
      </dl>
    </section>
  )
}

/* ---- Arithmetic, 12 months, warnings ------------------------------------------------------- */

function Arithmetic({
  sku,
  planDate,
  mode,
  inPieces,
}: {
  sku: SkuResult
  planDate: string
  mode: PlanMode
  inPieces: boolean
}) {
  return (
    <section className="dr-section" aria-label="How this is worked out">
      {inPieces && <p className="dr-note">In cartons, as the plan is calculated.</p>}
      <ol className="dr-steps">
        {(sku.regions
          ? [
              'Yangon and Mandalay added together. Orders are worked out per region, from each region’s own stock: ' +
                'pick Yangon or Mandalay to see the arithmetic.',
            ]
          : orderExplanation(sku, planDate, mode)
        ).map((line, i) => (
          <li key={i}>{line}</li>
        ))}
      </ol>
    </section>
  )
}

function Months({
  sku,
  mode,
  noPlan,
  q,
  onSaveOrders,
}: {
  sku: SkuResult
  mode: PlanMode
  noPlan: boolean
  q: Qty
  onSaveOrders?: Props['onSaveOrders']
}) {
  const id = useId()
  const view = skuView(sku, mode)
  const cycle = sku.order_cycle_weeks
  if (view.months === null) {
    return (
      <p className="dr-note">{noPlan ? 'Recalculate to see the order plan.' : 'Recalculate to see the 12-month plan.'}</p>
    )
  }
  const orderLines = view.months.flatMap((m) => m.orders)
  // Each order's arithmetic, kept since orders keep the whole buffer (older plans have none until recalculated).
  const breakdown = orderLines.some((o) => o.cover != null)
  const ordersHeadingId = `${id}-orders`
  return (
    <>
      <section className="dr-section" aria-label={MODE_LABEL[mode]}>
        <p className="dr-note">
          {sku.demand_weeks
            ? "Demand follows the weekly forecast: each week sells the Sales Forecast file's number for it."
            : 'Demand each month = avg sales (the average of the values above zero).'}
          {mode === 'plan' &&
            cycle !== null &&
            ` Orders are placed ${fmtCycle(cycle)} from the plan date; each month is the total of its orders, and · marks months without one.`}
        </p>
        <div className="dr-table-wrap">
          <table className="dr-table">
            <thead>
              <tr>
                <th scope="col">Month</th>
                <th scope="col" className="num">
                  Opening ({q.short})
                </th>
                {mode === 'plan' && (
                  <th scope="col" className="num">
                    Arrivals ({q.short})
                  </th>
                )}
                <th scope="col" className="num">
                  Demand ({q.short})
                </th>
                <th scope="col" className="num">
                  Order
                </th>
                <th scope="col" className="num">
                  Closing ({q.short})
                </th>
              </tr>
            </thead>
            <tbody>
              {view.months.map((m) => {
                const kind = orderCell(m)
                return (
                  <tr key={m.month} className={kind === 'not-order-month' ? 'muted' : undefined}>
                    <td>{monthLabel(m.month)}</td>
                    <td className="num">{q.exact(m.opening)}</td>
                    {mode === 'plan' && <td className="num">{m.arrivals == null ? '—' : q.exact(m.arrivals)}</td>}
                    <td className="num">{q.exact(m.demand)}</td>
                    <td className="num" title={kind === 'not-order-month' ? 'Not an order month' : undefined}>
                      {kind === 'blocked' ? (
                        '—'
                      ) : kind === 'not-order-month' ? (
                        '·'
                      ) : (m.order ?? 0) > 0 ? (
                        <span className="order-pill"><QtyText q={q} cartons={m.order ?? 0} /></span>
                      ) : (
                        '0'
                      )}
                      {m.moq_applied && <span className="chip chip-grey tag">MOQ</span>}
                    </td>
                    <td className="num">{q.exact(m.closing)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </section>

      {mode === 'plan' && orderLines.length > 0 && (
        <section className="dr-section" aria-labelledby={ordersHeadingId}>
          <h3 id={ordersHeadingId}>Orders</h3>
          {onSaveOrders ? (
            <OrderEditor
              key={orderLines.map((o) => `${o.date}:${o.qty}`).join(',')}
              orders={orderLines}
              moq={sku.moq}
              onSave={onSaveOrders}
            />
          ) : (
          <div className="dr-table-wrap">
            {breakdown && (
              <p className="dr-note">
                Each order = buffer + sales until the next order − stock and in transit, rounded up, then raised to the
                MOQ. The buffer is still in stock when the next order is placed.
              </p>
            )}
            <table className="dr-table">
              <thead>
                <tr>
                  <th scope="col">Date</th>
                  {breakdown && (
                    <>
                      <th scope="col" className="num">
                        Sales to next order ({q.short})
                      </th>
                      <th scope="col" className="num">
                        Buffer ({q.short})
                      </th>
                      <th scope="col" className="num">
                        Stock + in transit ({q.short})
                      </th>
                    </>
                  )}
                  <th scope="col" className="num">
                    Quantity
                  </th>
                </tr>
              </thead>
              <tbody>
                {orderLines.map((o) => (
                  <tr key={o.date} className={o.qty === 0 ? 'muted' : undefined}>
                    <td>
                      {fmtDate(o.date)}
                      {o.original_qty != null && (
                        <span className="oe-was">
                          Submitted: {fmtQty(o.original_qty)}
                          {o.recalculated && ' · now from actual sales'}
                        </span>
                      )}
                    </td>
                    {breakdown && (
                      <>
                        <td className="num">{o.cover == null ? '—' : q.exact(o.cover)}</td>
                        <td className="num">{sku.buffer === null ? '—' : q.exact(sku.buffer)}</td>
                        <td className="num">{o.counted == null ? '—' : q.exact(o.counted)}</td>
                      </>
                    )}
                    <td className="num">
                      {o.qty > 0 ? <span className="order-pill"><QtyText q={q} cartons={o.qty} /></span> : '0'}
                      {o.moq_applied && <span className="chip chip-grey tag">MOQ</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          )}
        </section>
      )}
    </>
  )
}

function Warnings({ warnings }: { warnings: ParseWarning[] }) {
  if (warnings.length === 0) return <p className="dr-note">No warnings for this SKU.</p>
  return (
    <ul className="dr-warnings">
      {warnings.map((w, i) => (
        <li key={i}>
          <Icon name="alert" size={16} color="var(--warn)" />
          <span>
            {w.column && <strong>{w.column}: </strong>}
            {w.message}
          </span>
        </li>
      ))}
    </ul>
  )
}
