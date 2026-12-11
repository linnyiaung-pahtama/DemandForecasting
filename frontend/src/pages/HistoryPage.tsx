import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { errorText, listRuns } from '../api'
import Icon from '../components/Icon'
import { fmtDate, fmtDayMonth, fmtTime } from '../lib/format'
import { fileSlotText, filesSummary, groupRunsByMonth, latestRunId, runFileSlots, searchRuns } from '../lib/runsList'
import type { RunListItem } from '../types'
import '../styles/runs.css'

const COLUMNS = 6

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/** "12 Oct, 09:14" */
function calculatedAt(iso: string): string {
  const time = fmtTime(iso)
  return time ? `${fmtDayMonth(iso)}, ${time}` : fmtDate(iso)
}

/** Five small blocks, one per input file: solid when the run used it, dashed when it was saved before that file. */
function InputFiles({ run }: { run: RunListItem }) {
  const slots = runFileSlots(run)
  const complete = slots.every((s) => s.name !== null)
  return (
    <div className="rn-files" title={slots.map(fileSlotText).join('\n')}>
      <span className="rn-blocks" aria-hidden="true">
        {slots.map((s) => (
          <span key={s.label} className={s.name === null ? 'rn-block rn-block-off' : 'rn-block'} title={fileSlotText(s)} />
        ))}
      </span>
      <span className={complete ? 'rn-files-text' : 'rn-files-text rn-files-partial'}>{filesSummary(slots)}</span>
      <ul className="visually-hidden">
        {slots.map((s) => (
          <li key={s.label}>{fileSlotText(s)}</li>
        ))}
      </ul>
    </div>
  )
}

export default function HistoryPage() {
  const [runs, setRuns] = useState<RunListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    let cancelled = false
    listRuns()
      .then((r) => {
        if (!cancelled) setRuns(r)
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const latest = useMemo(() => latestRunId(runs ?? []), [runs])
  const found = useMemo(() => searchRuns(runs ?? [], query), [runs, query])
  const groups = useMemo(() => groupRunsByMonth(found), [found])
  const searching = query.trim() !== ''

  return (
    <>
      <div className="page-title-row">
        <div className="page-title">
          <h1>Plans</h1>
          <p>Every plan you've calculated, exactly as it was. Open one to see its plan, summary and files.</p>
        </div>
        <Link to="/" className="btn primary large">
          <Icon name="plus" size={15} />
          New plan
        </Link>
      </div>

      {error && (
        <div className="alert error" role="alert">
          {error}
        </div>
      )}

      {!runs ? (
        !error && <p className="muted">Loading plans…</p>
      ) : runs.length === 0 ? (
        <section className="panel" aria-label="Plans">
          <p className="rn-empty muted">
            No runs yet. <Link to="/">Upload files</Link> to create one.
          </p>
        </section>
      ) : (
        <section className="panel" aria-label="Plans">
          <div className="rn-toolbar">
            <label className="search">
              <span className="visually-hidden">Search plans</span>
              <Icon name="search" color="var(--muted)" />
              <input
                type="search"
                placeholder="Search by file name or plan number"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </label>
            <span className="rn-count" aria-live="polite">
              {searching ? `${found.length} of ${plural(runs.length, 'plan', 'plans')}` : plural(runs.length, 'plan', 'plans')}
            </span>
          </div>

          <div className="rn-table-wrap">
            <table className="rn-table">
              <thead>
                <tr>
                  <th scope="col">Plan</th>
                  <th scope="col">Plan date</th>
                  <th scope="col">Calculated</th>
                  <th scope="col">Input files</th>
                  <th scope="col" className="num">
                    SKUs
                  </th>
                  <th scope="col">
                    <span className="visually-hidden">Open</span>
                  </th>
                </tr>
              </thead>
              {groups.length === 0 ? (
                <tbody>
                  <tr>
                    <td colSpan={COLUMNS} className="rn-no-match muted">
                      No runs match “{query.trim()}”.
                    </td>
                  </tr>
                </tbody>
              ) : (
                groups.map((g) => (
                  <tbody key={g.key}>
                    <tr className="rn-month">
                      <th scope="colgroup" colSpan={COLUMNS}>
                        {g.label}
                      </th>
                    </tr>
                    {g.runs.map((r) => (
                      <tr key={r.id}>
                        <td>
                          <Link to={`/runs/${r.id}`} className="rn-id">
                            #{r.id}
                          </Link>
                        </td>
                        <td>
                          <span className="rn-plan">
                            <strong>{fmtDate(r.plan_date)}</strong>
                            {r.id === latest && <span className="chip chip-green">Latest</span>}
                            {r.submitted_at && (
                              <span className="chip chip-blue" title={`Submitted ${calculatedAt(r.submitted_at)}`}>
                                Submitted
                              </span>
                            )}
                          </span>
                        </td>
                        <td className="rn-created">{calculatedAt(r.created_at)}</td>
                        <td>
                          <InputFiles run={r} />
                        </td>
                        <td className="num">{r.sku_count.toLocaleString('en-US')}</td>
                        <td>
                          <span className="rn-actions">
                            <Link to={`/runs/${r.id}`} className="btn rn-open" aria-label={`Open plan ${r.id}`}>
                              Open plan
                            </Link>
                            <Link
                              to={`/runs/${r.id}/suppliers`}
                              className="btn rn-summary"
                              aria-label={`Summary of plan ${r.id}`}
                            >
                              Summary
                            </Link>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                ))
              )}
            </table>
          </div>

          <div className="rn-legend">
            <span>
              <span className="rn-block rn-legend-block" aria-hidden="true" /> File included
            </span>
            <span>
              <span className="rn-block rn-block-off rn-legend-block" aria-hidden="true" /> Saved before this file was
              used
            </span>
          </div>
        </section>
      )}
    </>
  )
}
