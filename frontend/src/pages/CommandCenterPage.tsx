import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { errorText, getRun, getSupplierSummary, listRuns } from '../api'
import Icon from '../components/Icon'
import { centerFigures, monthlyStack, planLink, salesSeries, topPrincipals } from '../lib/commandCenter'
import { fmtDate, fmtDayMonth, fmtQty, fmtTime, monthLabel } from '../lib/format'
import { runFiles } from '../lib/runInfo'
import { latestRunId } from '../lib/runsList'
import type { RunListItem, RunRecord, SupplierSummary } from '../types'
import '../styles/runs.css'
import '../styles/center.css'

// Series colours: the redesign's CSS variables, so the light theme recolours the charts too.
const SERIES = ['var(--action)', 'var(--violet)', 'var(--pink)', 'var(--warn)', 'var(--ok)', 'var(--dim)']
const AXIS = { stroke: 'var(--line-strong)', tick: { fill: 'var(--muted)', fontSize: 12 } }
const TOOLTIP = {
  contentStyle: {
    background: 'var(--surface)',
    border: '1px solid var(--line-strong)',
    borderRadius: 10,
    color: 'var(--text)',
  },
  labelStyle: { color: 'var(--muted)' },
  formatter: (v: unknown) => fmtQty(Number(v)) + ' ctn',
}

/** "2026-12-11" -> "December 2026" */
function cycleName(iso: string): string {
  const [y, m] = iso.split('-').map(Number)
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })
}

function stamp(iso: string): string {
  const time = fmtTime(iso)
  return time ? `${fmtDayMonth(iso)}, ${time}` : fmtDate(iso)
}

const plural = (n: number, one: string, many: string) => `${fmtQty(n)} ${n === 1 ? one : many}`

/**
 * One plan at a glance (the latest, or the one picked): where the cycle stands, what it orders and from whom, and
 * what needs attention. Everything is worked out from the plan as the plan page shows it (order plan, cartons).
 */
export default function CommandCenterPage() {
  const [params, setParams] = useSearchParams()
  const [runs, setRuns] = useState<RunListItem[] | null>(null)
  const [loaded, setLoaded] = useState<{ run: RunRecord; summary: SupplierSummary[] } | null>(null)
  const [error, setError] = useState<string | null>(null) // the plans list could not be read
  // A plan that could not be read: its id and why, so the picker stays and another plan can be chosen.
  const [planError, setPlanError] = useState<{ id: number; text: string } | null>(null)

  useEffect(() => {
    listRuns().then(setRuns, (e) => setError(errorText(e)))
  }, [])

  const asked = Number(params.get('run'))
  const runId = runs === null ? null : runs.some((r) => r.id === asked) ? asked : latestRunId(runs)

  useEffect(() => {
    if (runId === null) return
    let live = true
    Promise.all([getRun(runId), getSupplierSummary(runId)]).then(
      ([run, summary]) => live && setLoaded({ run, summary }),
      (e) => live && setPlanError({ id: runId, text: errorText(e) }),
    )
    return () => {
      live = false
    }
  }, [runId])

  const newest = useMemo(() => (runs ? [...runs].sort((a, b) => b.id - a.id) : []), [runs])

  if (error) {
    return (
      <div className="cc-page">
        <p className="error" role="alert">
          {error}
        </p>
      </div>
    )
  }
  if (runs !== null && runs.length === 0) {
    return (
      <div className="cc-page">
        <Head />
        <div className="cc-empty card">
          <p>No plans yet. Make one on New plan.</p>
          <Link className="btn primary" to="/">
            New plan
          </Link>
        </div>
      </div>
    )
  }
  const shown = loaded && loaded.run.id === runId ? loaded : null

  return (
    <div className="cc-page">
      <Head>
        {newest.length > 0 && runId !== null && (
          <label className="cc-pick">
            <span>Plan</span>
            <select
              aria-label="Plan"
              value={runId}
              onChange={(e) => setParams({ run: e.target.value }, { replace: true })}
            >
              {newest.map((r) => (
                <option key={r.id} value={r.id}>
                  #{r.id} · {fmtDate(r.plan_date)}
                </option>
              ))}
            </select>
          </label>
        )}
      </Head>
      {planError && planError.id === runId ? (
        <p className="error" role="alert">
          {planError.text}
        </p>
      ) : shown ? (
        <Center run={shown.run} summary={shown.summary} />
      ) : (
        <p className="cc-loading">Loading the plan…</p>
      )}
    </div>
  )
}

function Head({ children }: { children?: React.ReactNode }) {
  return (
    <header className="rn-head">
      <div>
        <span className="rn-eyebrow">Overview</span>
        <h1>Command Center</h1>
        <p>One plan at a glance: what it orders, from whom, and what needs a look.</p>
      </div>
      {children}
    </header>
  )
}

function Center({ run, summary }: { run: RunRecord; summary: SupplierSummary[] }) {
  const plan = run.result
  const f = useMemo(() => centerFigures(plan), [plan])
  const sales = useMemo(() => salesSeries(plan), [plan])
  const top = useMemo(() => topPrincipals(plan), [plan])
  const stack = useMemo(() => monthlyStack(summary, plan.plan_months), [summary, plan])
  const topMax = Math.max(1, ...top.map((p) => p.cartons))
  const forecast = !f.hasOrderPlan // such a plan's page only has a table in forecast mode

  return (
    <>
      <section className="cc-band card" aria-label="This cycle">
        <div className="cc-band-l">
          <span className="cc-caption">Order cycle · Plan #{run.id}</span>
          <h2 className="cc-title">{cycleName(plan.plan_date)} planning cycle</h2>
          <p className="cc-sub">Plan date {fmtDate(plan.plan_date)}</p>
          <ol className="cc-steps" aria-label="Steps">
            {runFiles(run).map((file) => (
              <li key={file.label} className={file.name ? 'cc-step done' : 'cc-step off'} title={file.name ?? file.missing}>
                <span className="cc-dot" aria-hidden="true" />
                <b>{file.label}</b>
                <small>{file.name ?? 'Not used'}</small>
              </li>
            ))}
            <li className="cc-step done">
              <span className="cc-dot" aria-hidden="true" />
              <b>Calculated</b>
              <small>{stamp(run.created_at)}</small>
            </li>
            <li className={run.submitted_at ? 'cc-step done sub' : 'cc-step wait'}>
              <span className="cc-dot" aria-hidden="true" />
              <b>{run.submitted_at ? `Submitted` : 'Draft'}</b>
              <small>{run.submitted_at ? stamp(run.submitted_at) : 'Not submitted yet'}</small>
            </li>
          </ol>
        </div>
        <div className="cc-band-r">
          {f.hasOrderPlan ? (
            <>
              <small>Next orders</small>
              <div className="cc-mega">
                <span>{fmtQty(f.toOrder)}</span>
                <em>ctn</em>
              </div>
              <p className="cc-sub">
                {plural(f.lines, 'SKU line', 'SKU lines')} · {plural(f.principals, 'principal', 'principals')}
              </p>
            </>
          ) : (
            <p className="cc-sub">No order plan in this plan.</p>
          )}
          <div className="cc-actions">
            <Link className="btn primary" to={planLink(run.id, { forecast })}>
              <Icon name="list" />
              Open order plan
            </Link>
            <Link className="btn" to="/">
              <Icon name="plus" />
              New plan
            </Link>
          </div>
        </div>
      </section>

      <div className="cc-tiles">
        {run.sit_file_name ? (
          <Tile label="Runs out before SIT" value={fmtQty(f.runOutSkus)} tone="danger"
            to={planLink(run.id, { runout: true, forecast })} sub="SKUs short before stock in transit lands" />
        ) : (
          <Tile label="Runs out before SIT" value="—" tone="danger" to={planLink(run.id, { forecast })}
            sub="No Stock in Transit file in this plan" />
        )}
        <Tile label="Blocked principals" value={fmtQty(f.blocked)} tone="pink" to="/settings" sub="Holding not set: no order calculated" />
        <Tile label="Average stock cover" value={f.coverDays === null ? '—' : `${fmtQty(f.coverDays)} days`} tone="action"
          to={planLink(run.id, { forecast })} sub="Sellable + SIT over monthly sales, weighted by sales" />
        <Tile label="Zero forecast" value={fmtQty(f.zeroForecastSkus)} tone="warn" to={planLink(run.id, { zero: true, forecast })}
          sub="No usable forecast: ordered on actual sales" />
      </div>

      {!f.hasOrderPlan && (
        <div className="cc-notice card">
          <Icon name="alert" />
          <p>This plan was saved before order plans. Open it and recalculate to see its orders here.</p>
          <Link className="btn" to={planLink(run.id)}>
            Open plan
          </Link>
        </div>
      )}

      <div className="cc-grid">
        <section className="card cc-card cc-wide" aria-label="Sales and forecast">
          <h3>Sales and forecast</h3>
          <p className="cc-card-sub">All SKUs, cartons: actual sales, then the planners&apos; forecast</p>
          <div className="cc-chart">
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={sales} margin={{ top: 10, right: 16, bottom: 0, left: 0 }}>
                <CartesianGrid stroke="var(--line)" vertical={false} />
                <XAxis dataKey="month" tickFormatter={monthLabel} {...AXIS} />
                <YAxis tickFormatter={(v: number) => fmtQty(v)} width={64} {...AXIS} />
                <Tooltip {...TOOLTIP} labelFormatter={(m) => monthLabel(String(m))} />
                <Legend wrapperStyle={{ color: 'var(--muted)', fontSize: 12 }} />
                {plan.actual_months.length > 0 && (
                  <ReferenceLine x={plan.actual_months[plan.actual_months.length - 1]} stroke="var(--line-strong)" strokeDasharray="4 4" />
                )}
                <Line name="Actual" dataKey="actual" stroke="var(--action)" strokeWidth={2.5} dot={false} connectNulls={false} />
                <Line name="Planners' forecast" dataKey="forecast" stroke="var(--pink)" strokeWidth={2.5} strokeDasharray="6 5" dot={false} />
                <Line dataKey="bridge" stroke="var(--pink)" strokeWidth={2.5} strokeDasharray="6 5" dot={false}
                  tooltipType="none" legendType="none" activeDot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        {f.hasOrderPlan && (
          <section className="card cc-card" aria-labelledby="cc-principals">
            <h3 id="cc-principals">Orders by principal</h3>
            <p className="cc-card-sub">Next orders, cartons</p>
            {top.length === 0 ? (
              <p className="cc-card-sub">Nothing to order in this plan.</p>
            ) : (
              <ul className="cc-bars" aria-label="Orders by principal">
                {top.map((p) => (
                  <li key={p.name}>
                    <Link to={planLink(run.id, { principal: p.name })} title={`Open ${p.name}'s order plan`}>
                      <span className="cc-bar-name">{p.name}</span>
                      <span className="cc-bar-track" aria-hidden="true">
                        <i style={{ width: `${(p.cartons / topMax) * 100}%` }} />
                      </span>
                      <span className="cc-bar-val">{fmtQty(p.cartons)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        {f.hasOrderPlan && f.regions && f.toOrder > 0 && (
          <section className="card cc-card" aria-label="Region split">
            <h3>Region split</h3>
            <p className="cc-card-sub">Next orders by warehouse, cartons</p>
            <div className="cc-donut">
              <ResponsiveContainer width="100%" height={200}>
                <PieChart>
                  <Pie
                    data={[
                      { name: 'Yangon', value: f.regions.YGN },
                      { name: 'Mandalay', value: f.regions.MDY },
                    ]}
                    dataKey="value"
                    innerRadius={62}
                    outerRadius={88}
                    paddingAngle={2}
                    stroke="none"
                  >
                    <Cell fill="var(--action)" />
                    <Cell fill="var(--violet)" />
                  </Pie>
                  <Tooltip {...TOOLTIP} />
                </PieChart>
              </ResponsiveContainer>
              <div className="cc-donut-mid" aria-hidden="true">
                <b>{Math.round((f.regions.YGN / f.toOrder) * 100)}%</b>
                <small>Yangon</small>
              </div>
            </div>
            <ul className="cc-legend">
              <li>
                <i style={{ background: 'var(--action)' }} />
                Yangon <b>{fmtQty(f.regions.YGN)}</b>
              </li>
              <li>
                <i style={{ background: 'var(--violet)' }} />
                Mandalay <b>{fmtQty(f.regions.MDY)}</b>
              </li>
            </ul>
          </section>
        )}

        {f.hasOrderPlan && stack && (
          <section className="card cc-card cc-wide" aria-label="12-month order plan">
            <h3>12-month order plan</h3>
            <p className="cc-card-sub">Cartons ordered each month on each principal&apos;s order cycle; largest principals stacked</p>
            <div className="cc-chart">
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={stack.rows} margin={{ top: 10, right: 16, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="month" tickFormatter={monthLabel} {...AXIS} />
                  <YAxis tickFormatter={(v: number) => fmtQty(v)} width={64} {...AXIS} />
                  <Tooltip {...TOOLTIP} labelFormatter={(m) => monthLabel(String(m))} cursor={{ fill: 'var(--hover)' }} />
                  <Legend wrapperStyle={{ color: 'var(--muted)', fontSize: 12 }} />
                  {stack.keys.map((k, i) => (
                    <Bar key={k} dataKey={k} stackId="plan" fill={SERIES[i % SERIES.length]} maxBarSize={44} />
                  ))}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}
      </div>
    </>
  )
}

function Tile({ label, value, sub, tone, to }: { label: string; value: string; sub: string; tone: string; to: string }) {
  return (
    <Link className={`card cc-tile tone-${tone}`} to={to}>
      <span className="cc-tile-label">
        <span className="cc-tile-dot" aria-hidden="true" />
        {label}
      </span>
      <span className="cc-tile-value">{value}</span>
      <span className="cc-tile-sub">{sub}</span>
    </Link>
  )
}
