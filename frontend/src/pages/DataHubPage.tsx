import { useCallback, useEffect, useState } from 'react'
import { errorText, getAudit, getHistory, getSettings, importHistory, listPos, listRuns } from '../api'
import { fmtQty, monthLabel } from '../lib/format'
import type { HistoryImportResult, HistorySummary } from '../types'
import '../styles/runs.css'
import '../styles/audit.css'
import '../styles/datahub.css'

const TEMPLATES: [string, string][] = [
  ['Sales Forecast', 'forecast'],
  ['PG Expiry Check', 'pg'],
  ['PDG Stock List', 'pdg'],
  ['Stock in Transit', 'sit'],
  ['Commits', 'commits'],
]

const span = (months: string[]) =>
  months.length ? `${monthLabel(months[0])} to ${monthLabel(months[months.length - 1])}` : 'no months yet'
const plural = (n: number, one: string, many: string) => `${fmtQty(n)} ${n === 1 ? one : many}`

/** The sales history behind Forecast intelligence, blank input templates, and what the app stores. */
export default function DataHubPage() {
  const [history, setHistory] = useState<HistorySummary | null>(null)
  const [counts, setCounts] = useState<[string, number][] | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<HistoryImportResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  const readHistory = useCallback(() => getHistory().then(setHistory, (e) => setError(errorText(e))), [])
  useEffect(() => {
    readHistory()
    Promise.all([listRuns(), listPos(), getSettings(), getAudit()]).then(
      ([runs, pos, settings, audit]) =>
        setCounts([
          ['Plans', runs.length],
          ['Purchase orders', pos.length],
          ['Principals', settings.length],
          ['Audit trail lines', audit.length],
        ]),
      (e) => setError(errorText(e)),
    )
  }, [readHistory])

  async function upload(file: File) {
    setBusy(true)
    setError(null)
    setDone(null)
    try {
      setDone(await importHistory(file))
      await readHistory()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="au-page">
      <header className="rn-head">
        <div>
          <span className="rn-eyebrow">System</span>
          <h1>Data hub</h1>
          <p>The sales history behind Forecast intelligence, blank templates for the input files, and what is stored.</p>
        </div>
      </header>
      <div className="dh-grid">
        <section className="card dh-card" aria-labelledby="dh-history">
          <h2 id="dh-history">Sales history</h2>
          <p className="dh-sub">
            Every plan adds its sales file&apos;s months. Import a longer export from the ERP (same layout as the
            Actual Sales file, e.g. 24 months) to give the statistical forecast more to work with.
          </p>
          {history && (
            <dl className="dh-facts">
              <div>
                <dt>SKU-region series</dt>
                <dd>{fmtQty(history.keys)}</dd>
              </div>
              <div>
                <dt>Months</dt>
                <dd>{plural(history.months.length, 'month', 'months')}</dd>
                <dd className="dh-span">{span(history.months)}</dd>
              </div>
            </dl>
          )}
          <label className={`btn primary dh-upload${busy ? ' is-busy' : ''}`}>
            {busy ? 'Importing…' : 'Import a sales export'}
            <input
              type="file"
              accept=".xlsx"
              aria-label="Import a sales export"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ''
                if (file) upload(file)
              }}
            />
          </label>
          <p className="dh-sub">
            Pieces become cartons with the latest plan&apos;s packing sizes; the current month isn&apos;t complete, so
            it&apos;s left out. A month already in the history is replaced.
          </p>
          {done && (
            <p className="dh-done" role="status">
              Imported {plural(done.months.length, 'month', 'months')} ({span(done.months)}) for{' '}
              {fmtQty(done.series)} SKU-region series.
              {done.skipped.length > 0 &&
                ` ${plural(done.skipped.length, 'item', 'items')} left out: not in the latest plan, or no packing size there.`}
            </p>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </section>

        <section className="card dh-card" aria-labelledby="dh-templates">
          <h2 id="dh-templates">Templates</h2>
          <p className="dh-sub">
            Blank input files with a sheet on how to fill them, each with a sample filled in with made-up SKUs. The sales
            file comes from the ERP.
          </p>
          <ul className="dh-links">
            {TEMPLATES.map(([name, kind]) => (
              <li key={kind}>
                <a href={`/api/templates/${kind}`}>{name}</a>
                {' · '}
                <a href={`/api/templates/${kind}/sample`} aria-label={`${name} sample`}>
                  sample
                </a>
              </li>
            ))}
          </ul>
        </section>

        <section className="card dh-card" aria-labelledby="dh-stored">
          <h2 id="dh-stored">Stored</h2>
          <p className="dh-sub">Kept in the app&apos;s PostgreSQL database.</p>
          {counts && (
            <dl className="dh-facts">
              {counts.map(([name, n]) => (
                <div key={name}>
                  <dt>{name}</dt>
                  <dd>{fmtQty(n)}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </div>
    </div>
  )
}
