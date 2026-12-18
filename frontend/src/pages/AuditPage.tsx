import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { errorText, getAudit } from '../api'
import { fmtDate, fmtTime } from '../lib/format'
import type { AuditEntry } from '../types'
import '../styles/runs.css'
import '../styles/audit.css'

const KINDS: Record<string, (e: AuditEntry) => boolean> = {
  Plans: (e) => /^(Plan |Submitted plan|Commits)/.test(e.action),
  'Purchase orders': (e) => e.action.startsWith('PO'),
  // SKU settings, and the principal settings lines from before settings were per SKU
  Settings: (e) => /^(SKU|Principal) settings/.test(e.action),
}

/** Every change to plans, settings and POs, newest first, by day. */
export default function AuditPage() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [kind, setKind] = useState('')

  useEffect(() => {
    getAudit().then(setEntries, (e) => setError(errorText(e)))
  }, [])

  const days = useMemo(() => {
    const shown = (entries ?? []).filter((e) => !kind || KINDS[kind](e))
    const out: { day: string; items: AuditEntry[] }[] = []
    for (const e of shown) {
      const day = e.at.slice(0, 10)
      if (out.length === 0 || out[out.length - 1].day !== day) out.push({ day, items: [] })
      out[out.length - 1].items.push(e)
    }
    return out
  }, [entries, kind])

  return (
    <div className="au-page">
      <header className="rn-head">
        <div>
          <span className="rn-eyebrow">System</span>
          <h1>Audit trail</h1>
          <p>Every plan calculated, recalculated, submitted, edited or deleted, every settings change and every PO change.</p>
        </div>
        {entries && entries.length > 0 && (
          <label className="au-filter">
            <span>Show</span>
            <select aria-label="Show" value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="">Everything</option>
              {Object.keys(KINDS).map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : entries === null ? (
        <p className="au-empty">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="card au-empty">Nothing recorded yet. Changes made from now on are listed here.</p>
      ) : days.length === 0 ? (
        <p className="card au-empty">No changes of that kind.</p>
      ) : (
        days.map(({ day, items }) => (
          <section key={day} className="card au-day">
            <h2>{fmtDate(day)}</h2>
            <ul aria-label={fmtDate(day)}>
              {items.map((e, i) => (
                <li key={`${e.at}-${i}`}>
                  <span className="au-time mono">{fmtTime(e.at)}</span>
                  <b>{e.action}</b>
                  <span className="au-detail">{e.detail}</span>
                  {e.run_id !== null && e.action !== 'Plan deleted' && (
                    <Link className="au-open" to={`/runs/${e.run_id}`} aria-label={`Open plan ${e.run_id}`}>
                      Open
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  )
}
