import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { errorText, getAccuracy, getBaseline, getHistory } from '../api'
import PlanPicker, { usePickedPlan } from '../components/PlanPicker'
import { cityLabel, fmtQty, monthLabel } from '../lib/format'
import { ROW_PARAM } from '../lib/runContext'
import type { Accuracy, Baseline, HistorySummary } from '../types'
import '../styles/runs.css'
import '../styles/center.css'
import '../styles/edits.css'
import '../styles/scenario.css'

const AXIS = { stroke: 'var(--line-strong)', tick: { fill: 'var(--muted)', fontSize: 12 } }
const TIP = {
  contentStyle: { background: 'var(--surface)', border: '1px solid var(--line-strong)', borderRadius: 10 },
  labelStyle: { color: 'var(--muted)' },
}
const SERIES = ['var(--action)', 'var(--violet)', 'var(--pink)', 'var(--warn)', 'var(--ok)', 'var(--dim)']
const REVIEW_GAP = 0.35 // a plan forecast this far from the baseline is worth a second look
const SHOWN = 60

const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n * 100)}%`)
const signedPct = (n: number | null) => (n === null ? '—' : `${n > 0 ? '+' : ''}${Math.round(n * 100)}%`)

function biasText(bias: number | null): string {
  if (bias === null) return 'nothing scored yet'
  return bias > 0.03 ? 'over-forecasting: more stock than needed' : bias < -0.03 ? 'under-forecasting: run-outs' : 'balanced'
}

/**
 * Is the forecast any good? Past plans' forecasts scored against the sales that came later, and a statistical
 * forecast from the sales history beside the picked plan's forecast.
 */
export default function ForecastIntelligencePage() {
  const { runs, runId, newest, error, pick } = usePickedPlan()
  const [scores, setScores] = useState<{ accuracy: Accuracy; history: HistorySummary } | null>(null)
  const [base, setBase] = useState<{ id: number; baseline: Baseline } | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    Promise.all([getAccuracy(), getHistory()]).then(
      ([accuracy, history]) => setScores({ accuracy, history }),
      (e) => setFailed(errorText(e)),
    )
  }, [])

  useEffect(() => {
    if (runId === null) return
    let live = true
    getBaseline(runId).then(
      (baseline) => live && setBase({ id: runId, baseline }),
      (e) => live && setFailed(errorText(e)),
    )
    return () => {
      live = false
    }
  }, [runId])

  const baseline = base && base.id === runId ? base.baseline : null
  return (
    <div className="cc-page">
      <header className="rn-head">
        <div>
          <span className="rn-eyebrow">Overview</span>
          <h1>Forecast intelligence</h1>
          <p>Is the forecast any good? Past forecasts scored against the sales that came later, and a statistical check.</p>
        </div>
        <PlanPicker newest={newest} runId={runId} onPick={pick} />
      </header>
      {error || failed ? (
        <p className="error" role="alert">
          {error ?? failed}
        </p>
      ) : runs !== null && runs.length === 0 ? (
        <div className="cc-empty card">
          <p>No plans yet. Make one on New plan.</p>
          <Link className="btn primary" to="/">
            New plan
          </Link>
        </div>
      ) : scores && baseline && runId !== null ? (
        <Intelligence runId={runId} accuracy={scores.accuracy} history={scores.history} baseline={baseline} />
      ) : (
        <p className="cc-loading">Loading…</p>
      )}
    </div>
  )
}

function Intelligence({
  runId,
  accuracy,
  history,
  baseline,
}: {
  runId: number
  accuracy: Accuracy
  history: HistorySummary
  baseline: Baseline
}) {
  const above = baseline.rows.filter((r) => r.gap > REVIEW_GAP).length
  const below = baseline.rows.filter((r) => r.gap < -REVIEW_GAP).length
  const models = useMemo(
    () => Object.entries(baseline.models).sort((a, b) => b[1] - a[1]).map(([name, value]) => ({ name, value })),
    [baseline],
  )
  const rowLink = (code: string, city: string | null) =>
    `/runs/${runId}?${ROW_PARAM}=${encodeURIComponent(`${code}|${city ?? ''}`)}`
  const span = history.months.length
    ? `${monthLabel(history.months[0])} to ${monthLabel(history.months[history.months.length - 1])}`
    : 'no months yet'

  return (
    <>
      <div className="cc-tiles">
        <Figure label="Forecast accuracy" tone="ok" value={pct(accuracy.accuracy)}
          sub={`1 − WMAPE over ${fmtQty(accuracy.points)} SKU-months from ${accuracy.plans} ${accuracy.plans === 1 ? 'plan' : 'plans'}`} />
        <Figure label="Forecast bias" tone="warn" value={signedPct(accuracy.bias)} sub={biasText(accuracy.bias)} />
        <Figure label="Statistical accuracy" tone="violet" value={pct(baseline.stat_accuracy)}
          sub="the best of 6 models per row, on the months held back" />
        <Figure label="Forecasts to review" tone="pink" value={fmtQty(above + below)}
          sub={`${above} above, ${below} below the statistical forecast by more than ${REVIEW_GAP * 100}%`} />
      </div>

      {accuracy.points === 0 && (
        <div className="card cc-notice">
          <p>
            Accuracy needs a past plan whose forecast months now have sales. It fills in as each month&apos;s plan
            brings in that month&apos;s sales file.
          </p>
        </div>
      )}
      {baseline.history_months < 6 && (
        <div className="card cc-notice">
          <p>
            The statistical forecast needs at least 6 months of sales history; the history holds{' '}
            {baseline.history_months} {baseline.history_months === 1 ? 'month' : 'months'} before this plan (
            {fmtQty(history.keys)} SKU-region series, {span}). It grows with every plan&apos;s sales file.
          </p>
        </div>
      )}

      {accuracy.points > 0 && (
        <div className="cc-grid">
          <section className="card cc-card" aria-labelledby="fi-lag">
            <h2 id="fi-lag">Accuracy by lag</h2>
            <p className="cc-card-sub">How far ahead the forecast was made (0 = the plan&apos;s own month)</p>
            <div className="cc-chart">
              <ResponsiveContainer width="100%" height={220}>
                <BarChart data={accuracy.by_lag.map((b) => ({ lag: `Lag ${b.key}`, accuracy: Math.round((b.accuracy ?? 0) * 100) }))}
                  margin={{ top: 10, right: 16, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="lag" {...AXIS} />
                  <YAxis {...AXIS} width={44} domain={[0, 100]} tickFormatter={(v) => `${v}%`} />
                  <Tooltip cursor={{ fill: 'var(--line)' }} {...TIP} formatter={(v) => [`${v}%`, 'Accuracy']} />
                  <Bar dataKey="accuracy" fill="var(--ok)" radius={[6, 6, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
          <section className="card cc-card" aria-labelledby="fi-month">
            <h2 id="fi-month">Forecast and sales by month</h2>
            <p className="cc-card-sub">Cartons forecast and sold, every SKU scored</p>
            <div className="cc-chart">
              <ResponsiveContainer width="100%" height={220}>
                <LineChart data={accuracy.by_month.map((b) => ({ month: monthLabel(b.key), Sold: b.actual, Forecast: b.forecast }))}
                  margin={{ top: 10, right: 16, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="var(--line)" vertical={false} />
                  <XAxis dataKey="month" {...AXIS} />
                  <YAxis {...AXIS} width={56} tickFormatter={(v) => fmtQty(Number(v))} />
                  <Tooltip {...TIP} formatter={(v) => `${fmtQty(Number(v))} ctn`} />
                  <Legend wrapperStyle={{ color: 'var(--muted)', fontSize: 12 }} />
                  <Line dataKey="Sold" stroke="var(--action)" strokeWidth={2} isAnimationActive={false} />
                  <Line dataKey="Forecast" stroke="var(--pink)" strokeWidth={2} strokeDasharray="5 4" isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      )}

      {baseline.rows.length > 0 && (
        <div className="cc-grid">
          <section className="card cc-card ih-list" aria-labelledby="fi-gaps">
            <h2 id="fi-gaps">Biggest disagreements</h2>
            <p className="cc-card-sub">
              {baseline.months.map(monthLabel).join(', ')}: this plan&apos;s forecast and the statistical one, most cartons
              apart first. Worth a second look before ordering.
            </p>
            <div className="ih-wrap">
              <table className="ed-table" aria-label="Biggest disagreements">
                <thead>
                  <tr>
                    <th scope="col">SKU</th>
                    <th scope="col">Region</th>
                    <th scope="col" className="num">Plan</th>
                    <th scope="col" className="num">Statistical</th>
                    <th scope="col" className="num">Gap</th>
                    <th scope="col">Model</th>
                  </tr>
                </thead>
                <tbody>
                  {baseline.rows.slice(0, SHOWN).map((r) => (
                    <tr key={`${r.sap_code}|${r.city ?? ''}`}>
                      <td>
                        <Link className="mono" to={rowLink(r.sap_code, r.city)} title={`Open ${r.sap_code} on the order plan`}>
                          {r.sap_code}
                        </Link>{' '}
                        {r.description}
                        <span className="ed-principal">{r.supplier}</span>
                      </td>
                      <td>{cityLabel(r.city)}</td>
                      <td className="num">{fmtQty(r.planner_3m)}</td>
                      <td className="num ed-dim">{fmtQty(r.stat_3m)}</td>
                      <td className={`num ${r.gap > REVIEW_GAP ? 'sl-up' : r.gap < -REVIEW_GAP ? 'sl-down' : ''}`}>
                        {signedPct(r.gap)}
                      </td>
                      <td>
                        {r.label}
                        <span className="ed-principal">{pct(r.accuracy)} on the months held back</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="card cc-card" aria-labelledby="fi-models">
            <h2 id="fi-models">Winning models</h2>
            <p className="cc-card-sub">Which statistical model did best on each row&apos;s months held back</p>
            <div className="cc-chart">
              <ResponsiveContainer width="100%" height={240}>
                <PieChart>
                  <Pie data={models} dataKey="value" nameKey="name" innerRadius={55} outerRadius={85} isAnimationActive={false}>
                    {models.map((m, i) => (
                      <Cell key={m.name} fill={SERIES[i % SERIES.length]} stroke="var(--surface)" />
                    ))}
                  </Pie>
                  <Tooltip {...TIP} formatter={(v) => `${fmtQty(Number(v))} rows`} />
                  <Legend wrapperStyle={{ color: 'var(--muted)', fontSize: 12 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </section>
        </div>
      )}

      {accuracy.points > 0 && (
        <div className="cc-grid">
          <section className="card cc-card ih-list" aria-labelledby="fi-principals">
            <h2 id="fi-principals">Accuracy by principal</h2>
            <p className="cc-card-sub">Past plans, every lag</p>
            <div className="ih-wrap">
              <table className="ed-table" aria-label="Accuracy by principal">
                <thead>
                  <tr>
                    <th scope="col">Principal</th>
                    <th scope="col" className="num">Accuracy</th>
                    <th scope="col" className="num">Bias</th>
                    <th scope="col" className="num">SKU-months</th>
                  </tr>
                </thead>
                <tbody>
                  {accuracy.by_principal.map((b) => (
                    <tr key={b.key}>
                      <td>{b.key}</td>
                      <td className="num">{pct(b.accuracy)}</td>
                      <td className={`num ${(b.bias ?? 0) > 0.15 ? 'sl-up' : (b.bias ?? 0) < -0.15 ? 'sl-down' : ''}`}>
                        {signedPct(b.bias)}
                      </td>
                      <td className="num ed-dim">{fmtQty(b.points)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <section className="card cc-card ih-list" aria-labelledby="fi-misses">
            <h2 id="fi-misses">Largest misses</h2>
            <p className="cc-card-sub">SKU-regions with the most cartons missed across past plans</p>
            <div className="ih-wrap">
              <table className="ed-table" aria-label="Largest misses">
                <thead>
                  <tr>
                    <th scope="col">SKU</th>
                    <th scope="col">Region</th>
                    <th scope="col" className="num">Forecast</th>
                    <th scope="col" className="num">Sold</th>
                    <th scope="col" className="num">Bias</th>
                  </tr>
                </thead>
                <tbody>
                  {accuracy.worst.map((w) => (
                    <tr key={`${w.sap_code}|${w.city ?? ''}`}>
                      <td>
                        <span className="mono">{w.sap_code}</span> {w.description}
                        <span className="ed-principal">{w.supplier}</span>
                      </td>
                      <td>{cityLabel(w.city)}</td>
                      <td className="num">{fmtQty(w.forecast)}</td>
                      <td className="num">{fmtQty(w.actual)}</td>
                      <td className={`num ${w.bias === null || w.bias > 0 ? 'sl-up' : 'sl-down'}`}>
                        {w.bias === null ? 'none sold' : signedPct(w.bias)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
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
