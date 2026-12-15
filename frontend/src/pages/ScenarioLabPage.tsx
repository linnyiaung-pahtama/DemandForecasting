import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { errorText, getScenario } from '../api'
import PlanPicker, { usePickedPlan } from '../components/PlanPicker'
import { fmtQty, monthLabel } from '../lib/format'
import type { ScenarioRequest, ScenarioResult } from '../types'
import '../styles/runs.css'
import '../styles/center.css'
import '../styles/edits.css'
import '../styles/scenario.css'

const AXIS = { stroke: 'var(--line-strong)', tick: { fill: 'var(--muted)', fontSize: 12 } }
const START: ScenarioRequest = { demand_pct: 0, holding_pct: 0, cycle_weeks: null, apply_moq: true, default_holding_days: null }
const PRESETS: [string, number, number][] = [
  ['Festive peak', 30, 20],
  ['Demand slump', -25, 0],
  ['Lean inventory', 0, -30],
  ['Supply risk buffer', 0, 50],
]
const CYCLES = [1, 2, 4, 6, 8]
const WAIT_MS = 300 // after the last change, before asking the server

const signed = (n: number) => (n > 0 ? `+${n}` : String(n))

/** "+60%" from 100 to 160; blank when the plan has nothing to compare with. */
function change(base: number, alt: number): string {
  if (base === 0) return alt === 0 ? '' : 'new'
  const pct = Math.round(((alt - base) / base) * 100)
  return pct === 0 ? '0%' : `${signed(pct)}%`
}

/**
 * What if…? A plan worked out again from its own inputs and settings with demand, holding days, order cycle and MOQ
 * changed, beside the plan as it is. Nothing is saved.
 */
export default function ScenarioLabPage() {
  const { runs, runId, newest, error, pick } = usePickedPlan()
  const [req, setReq] = useState<ScenarioRequest>(START)
  const [shown, setShown] = useState<{ key: string; result: ScenarioResult } | null>(null)
  const [failed, setFailed] = useState<{ key: string; text: string } | null>(null)
  const key = `${runId}|${JSON.stringify(req)}`

  useEffect(() => {
    if (runId === null) return
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      getScenario(runId, req, ctrl.signal).then(
        (result) => setShown({ key, result }),
        (e) => !ctrl.signal.aborted && setFailed({ key, text: errorText(e) }),
      )
    }, WAIT_MS)
    return () => {
      clearTimeout(t)
      ctrl.abort()
    }
  }, [runId, req, key])

  const set = (patch: Partial<ScenarioRequest>) => setReq((r) => ({ ...r, ...patch }))
  const result = shown?.result ?? null // the last answer stays while the next is worked out
  const busy = shown?.key !== key && failed?.key !== key

  return (
    <div className="cc-page">
      <header className="rn-head">
        <div>
          <span className="rn-eyebrow">Overview</span>
          <h1>Scenario lab</h1>
          <p>What if demand, holding days, the order cycle or MOQ were different? Tried on a copy: nothing is saved.</p>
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
      ) : (
        <>
          <div className="sl-top">
            <section className="card cc-card sl-controls" aria-labelledby="sl-changes">
              <h2 id="sl-changes">Changes</h2>
              <label className="sl-slider">
                <span>
                  Demand change (forecast and actual sales) <b>{signed(req.demand_pct)}%</b>
                </span>
                <input type="range" min={-40} max={60} step={5} value={req.demand_pct}
                  onChange={(e) => set({ demand_pct: Number(e.target.value) })} />
              </label>
              <label className="sl-slider">
                <span>
                  Holding days change (every principal) <b>{signed(req.holding_pct)}%</b>
                </span>
                <input type="range" min={-50} max={100} step={5} value={req.holding_pct}
                  onChange={(e) => set({ holding_pct: Number(e.target.value) })} />
              </label>
              <div className="sl-row">
                <label>
                  <span>Order cycle</span>
                  <select aria-label="Order cycle" value={req.cycle_weeks ?? ''}
                    onChange={(e) => set({ cycle_weeks: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">Each principal&apos;s own</option>
                    {CYCLES.map((c) => (
                      <option key={c} value={c}>
                        Every {c === 1 ? 'week' : `${c} weeks`}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="sl-check">
                  <input type="checkbox" aria-label="Apply MOQ" checked={req.apply_moq}
                    onChange={(e) => set({ apply_moq: e.target.checked })} />
                  Apply MOQ
                </label>
              </div>
              <label className="sl-row">
                <span>Holding for principals not set (days)</span>
                <input type="number" min={1} max={720} placeholder="leave blocked" className="sl-days"
                  value={req.default_holding_days ?? ''}
                  onChange={(e) => {
                    const n = Number(e.target.value)
                    set({ default_holding_days: e.target.value && n > 0 && n <= 720 ? n : null })
                  }} />
              </label>
              <div className="sl-presets" role="group" aria-label="Presets">
                {PRESETS.map(([name, d, h]) => (
                  <button key={name} type="button" className="btn" onClick={() => set({ demand_pct: d, holding_pct: h })}>
                    {name}
                  </button>
                ))}
                <button type="button" className="btn ghost" onClick={() => setReq(START)}>
                  Reset
                </button>
              </div>
            </section>
            <section className="card cc-card" aria-labelledby="sl-impact" aria-busy={busy}>
              <h2 id="sl-impact">Impact {busy && <span className="sl-busy">Working it out…</span>}</h2>
              <p className="cc-card-sub">The plan as it is and the scenario, both worked out now from the plan&apos;s inputs</p>
              {failed?.key === key ? (
                <p className="error" role="alert">
                  {failed.text}
                </p>
              ) : result ? (
                <Impact result={result} />
              ) : (
                <p className="cc-loading">Working it out…</p>
              )}
            </section>
          </div>
          {result && <Months result={result} />}
          {result && <Principals result={result} />}
        </>
      )}
    </div>
  )
}

function Impact({ result }: { result: ScenarioResult }) {
  const { base, scenario } = result
  const rows: [string, number, number][] = [
    ['Next orders (cartons)', base.to_order, scenario.to_order],
    ['Lines ordering', base.lines, scenario.lines],
    ['12-month orders (cartons)', base.twelve_month, scenario.twelve_month],
    ['Runs out before SIT (SKUs)', base.run_out_skus, scenario.run_out_skus],
    ['Principals blocked', base.blocked, scenario.blocked],
  ]
  return (
    <table className="ed-table" aria-label="Impact">
      <thead>
        <tr>
          <th scope="col">Figure</th>
          <th scope="col" className="num">Plan</th>
          <th scope="col" className="num">Scenario</th>
          <th scope="col" className="num">Change</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([name, a, b]) => (
          <tr key={name}>
            <td>{name}</td>
            <td className="num ed-dim">{fmtQty(a)}</td>
            <td className="num">
              <b>{fmtQty(b)}</b>
            </td>
            <td className={`num ${b > a ? 'sl-up' : b < a ? 'sl-down' : ''}`}>{change(a, b)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Months({ result }: { result: ScenarioResult }) {
  const data = result.plan_months.map((m, i) => ({
    month: monthLabel(m),
    Plan: result.base.monthly[i],
    Scenario: result.scenario.monthly[i],
  }))
  return (
    <section className="card cc-card" aria-labelledby="sl-months">
      <h2 id="sl-months">12-month order plan</h2>
      <p className="cc-card-sub">Cartons ordered each month: the plan as it is and the scenario</p>
      <div className="cc-chart">
        <ResponsiveContainer width="100%" height={260}>
          <BarChart data={data} margin={{ top: 10, right: 16, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="var(--line)" vertical={false} />
            <XAxis dataKey="month" {...AXIS} />
            <YAxis {...AXIS} width={56} tickFormatter={(v) => fmtQty(Number(v))} />
            <Tooltip
              cursor={{ fill: 'var(--line)' }}
              contentStyle={{ background: 'var(--surface)', border: '1px solid var(--line-strong)', borderRadius: 10 }}
              labelStyle={{ color: 'var(--muted)' }}
              formatter={(v) => `${fmtQty(Number(v))} ctn`}
            />
            <Legend wrapperStyle={{ color: 'var(--muted)', fontSize: 12 }} />
            <Bar dataKey="Plan" fill="var(--dim)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
            <Bar dataKey="Scenario" fill="var(--action)" radius={[4, 4, 0, 0]} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </section>
  )
}

function Principals({ result }: { result: ScenarioResult }) {
  const alt = new Map(result.scenario.principals.map((p) => [p.supplier, p]))
  return (
    <section className="card cc-card" aria-labelledby="sl-principals">
      <h2 id="sl-principals">By principal</h2>
      <div className="ih-wrap">
        <table className="ed-table" aria-label="By principal">
          <thead>
            <tr>
              <th scope="col">Principal</th>
              <th scope="col" className="num">Next orders, plan</th>
              <th scope="col" className="num">Scenario</th>
              <th scope="col" className="num">Change</th>
              <th scope="col" className="num">12 months, plan</th>
              <th scope="col" className="num">Scenario</th>
            </tr>
          </thead>
          <tbody>
            {result.base.principals.map((p) => {
              const s = alt.get(p.supplier) ?? { order_qty: 0, twelve_month: 0 }
              return (
                <tr key={p.supplier}>
                  <td>{p.supplier}</td>
                  <td className="num ed-dim">{fmtQty(p.order_qty)}</td>
                  <td className="num">
                    <b>{fmtQty(s.order_qty)}</b>
                  </td>
                  <td className={`num ${s.order_qty > p.order_qty ? 'sl-up' : s.order_qty < p.order_qty ? 'sl-down' : ''}`}>
                    {change(p.order_qty, s.order_qty)}
                  </td>
                  <td className="num ed-dim">{fmtQty(p.twelve_month)}</td>
                  <td className="num">{fmtQty(s.twelve_month)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
