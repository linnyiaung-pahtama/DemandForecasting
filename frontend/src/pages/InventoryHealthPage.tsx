import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { errorText, getRun } from '../api'
import PlanPicker, { usePickedPlan } from '../components/PlanPicker'
import { coverBuckets, inventoryHealth, OVERSTOCK_TIMES, SHORT_DAYS } from '../lib/inventoryHealth'
import { cityLabel, fmtDate, fmtQty } from '../lib/format'
import { ROW_PARAM } from '../lib/runContext'
import type { RunRecord, SkuResult } from '../types'
import '../styles/runs.css'
import '../styles/center.css'
import '../styles/edits.css'

const AXIS = { stroke: 'var(--line-strong)', tick: { fill: 'var(--muted)', fontSize: 12 } }

/**
 * Where a plan's stock is wrong: rows that run out before their stock in transit lands, stock that could move
 * between Yangon and Mandalay instead of ordering, and overstock. Cartons, from the plan as the plan page shows it.
 */
export default function InventoryHealthPage() {
  const { runs, runId, newest, error, pick } = usePickedPlan()
  const [loaded, setLoaded] = useState<RunRecord | null>(null)
  const [planError, setPlanError] = useState<{ id: number; text: string } | null>(null)

  useEffect(() => {
    if (runId === null) return
    let live = true
    getRun(runId).then(
      (run) => live && setLoaded(run),
      (e) => live && setPlanError({ id: runId, text: errorText(e) }),
    )
    return () => {
      live = false
    }
  }, [runId])

  const shown = loaded && loaded.id === runId ? loaded : null
  return (
    <div className="cc-page">
      <header className="rn-head">
        <div>
          <span className="rn-eyebrow">Overview</span>
          <h1>Inventory health</h1>
          <p>Where a plan&apos;s stock is wrong: run-outs, stock to move between cities, and overstock.</p>
        </div>
        <PlanPicker newest={newest} runId={runId} onPick={pick} />
      </header>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : runs !== null && runs.length === 0 ? (
        <div className="cc-empty card">
          <p>No plans yet. Make one on New plan.</p>
          <Link className="btn primary" to="/">
            New plan
          </Link>
        </div>
      ) : planError && planError.id === runId ? (
        <p className="error" role="alert">
          {planError.text}
        </p>
      ) : shown ? (
        <Health run={shown} />
      ) : (
        <p className="cc-loading">Loading the plan…</p>
      )}
    </div>
  )
}

function Health({ run }: { run: RunRecord }) {
  const h = useMemo(() => inventoryHealth(run.result), [run])
  const buckets = useMemo(() => coverBuckets(run.result.skus), [run])
  const rowLink = (s: SkuResult) => `/runs/${run.id}?${ROW_PARAM}=${encodeURIComponent(`${s.sap_code}|${s.city ?? ''}`)}`

  return (
    <>
      <div className="cc-tiles">
        <Figure label="Stock on hand" tone="action" value={fmtQty(h.sellable + h.sit)}
          sub={`${fmtQty(h.sellable)} sellable + ${fmtQty(h.sit)} in transit, cartons`} />
        <Figure label="Runs out before SIT" tone="danger" value={fmtQty(h.runOutSkus)}
          sub={run.sit_file_name ? 'SKUs short before stock in transit lands' : 'no Stock in Transit file in this plan'} />
        <Figure label="Move between cities" tone="ok" value={fmtQty(h.transfers.length)}
          sub="rows short where the other city has spare stock" />
        <Figure label="Overstock" tone="violet" value={fmtQty(h.overstock.length)}
          sub={`rows with more than ${OVERSTOCK_TIMES} × their holding days of stock`} />
      </div>

      <section className="card cc-card" aria-labelledby="ih-cover">
        <h2 id="ih-cover">Stock cover</h2>
        <p className="cc-card-sub">Rows with sales, by days of sellable + in-transit stock at the average sales rate</p>
        <div className="cc-chart">
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={buckets} margin={{ top: 10, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid stroke="var(--line)" vertical={false} />
              <XAxis dataKey="label" {...AXIS} />
              <YAxis allowDecimals={false} {...AXIS} width={44} />
              <Tooltip
                cursor={{ fill: 'var(--line)' }}
                contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line-strong)', borderRadius: 10 }}
                labelStyle={{ color: 'var(--muted)' }}
                formatter={(v) => [fmtQty(Number(v)), 'Rows']}
              />
              <Bar dataKey="count" name="Rows" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                {buckets.map((b) => (
                  <Cell key={b.label} fill={b.tone} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <div className="ih-lists">
        <List
          id="ih-runouts"
          title="Runs out before stock in transit"
          sub="Expedite the stock in transit, or move stock from the other city"
          heads={['SKU', 'Region', 'Runs out', 'SIT lands', 'Gap']}
          rows={h.runOuts.map((r) => ({
            sku: r.sku,
            cells: [
              cityLabel(r.sku.city),
              fmtDate(r.sku.runs_out_on!),
              r.sku.runs_out_arrival ? fmtDate(r.sku.runs_out_arrival) : '—',
              `${r.gapDays} d`,
            ],
          }))}
          rowLink={rowLink}
        />
        <List
          id="ih-moves"
          title="Move between cities"
          sub={`Short (runs out, or under ${SHORT_DAYS} days of cover) where the other city has stock above its buffer and a month of sales`}
          heads={['SKU', 'From → to', 'Cartons']}
          rows={h.transfers.map((t) => ({
            sku: t.sku,
            cells: [`${cityLabel(t.from)} → ${cityLabel(t.sku.city)}`, fmtQty(t.qty)],
          }))}
          rowLink={rowLink}
        />
        <List
          id="ih-over"
          title="Overstock"
          sub={`More than ${OVERSTOCK_TIMES} × the holding days of stock, most cartons first`}
          heads={['SKU', 'Region', 'Cover', 'Holding', 'Cartons']}
          rows={h.overstock.map((o) => ({
            sku: o.sku,
            cells: [cityLabel(o.sku.city), `${fmtQty(o.coverDays)} d`, `${o.sku.holding_days} d`, fmtQty(o.sku.available)],
          }))}
          rowLink={rowLink}
        />
      </div>
      <p className="cc-card-sub ih-note">
        Stock that will expire before it sells isn&apos;t shown: the app doesn&apos;t keep the stock lots&apos; expiry dates.
      </p>
    </>
  )
}

function Figure({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div className={`card cc-tile tone-${tone}`}>
      <span className="cc-tile-label">
        <span className="cc-tile-dot" aria-hidden="true" />
        {label}
      </span>
      <span className="cc-tile-value">{value}</span>
      <span className="cc-tile-sub">{sub}</span>
    </div>
  )
}

const SHOWN = 80

function List({
  id,
  title,
  sub,
  heads,
  rows,
  rowLink,
}: {
  id: string
  title: string
  sub: string
  heads: string[]
  rows: { sku: SkuResult; cells: string[] }[]
  rowLink: (s: SkuResult) => string
}) {
  return (
    <section className="card cc-card ih-list" aria-labelledby={id}>
      <h2 id={id}>
        {title} <span className="ih-count">{fmtQty(rows.length)}</span>
      </h2>
      <p className="cc-card-sub">{sub}</p>
      <div className="ih-wrap">
        <table className="ed-table">
          <thead>
            <tr>
              {heads.map((h, i) => (
                <th key={h} scope="col" className={i > 1 ? 'num' : undefined}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={heads.length} className="ed-dim">
                  None.
                </td>
              </tr>
            ) : (
              rows.slice(0, SHOWN).map(({ sku, cells }) => (
                <tr key={`${sku.sap_code}|${sku.city ?? ''}`}>
                  <td>
                    <Link className="mono" to={rowLink(sku)} title={`Open ${sku.sap_code} on the order plan`}>
                      {sku.sap_code}
                    </Link>{' '}
                    {sku.description}
                    <span className="ed-principal">{sku.supplier}</span>
                  </td>
                  {cells.map((c, i) => (
                    <td key={i} className={i > 0 ? 'num' : undefined}>
                      {c}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {rows.length > SHOWN && <p className="cc-card-sub">The first {SHOWN} of {fmtQty(rows.length)}.</p>}
    </section>
  )
}
