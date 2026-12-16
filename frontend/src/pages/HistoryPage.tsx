import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { deleteRun, errorText, exportUrl, listRuns } from '../api'
import Icon from '../components/Icon'
import { fmtDate, fmtDayMonth, fmtTime } from '../lib/format'
import { fileSlotText, filesSummary, groupRunsByMonth, latestRunId, runFileSlots, searchRuns } from '../lib/runsList'
import type { RunListItem } from '../types'
import '../styles/runs.css'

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

/**
 * One plan on the timeline: a glowing dot on the line, and a card with its number, facts, file names and buttons.
 * Delete asks once more on the card before anything is deleted, more firmly for a submitted plan. The server keeps a
 * plan that POs were made from; the page then shows why.
 */
function PlanCard({
  run: r,
  latest,
  onDelete,
}: {
  run: RunListItem
  latest: boolean
  onDelete: (id: number) => Promise<boolean>
}) {
  const [confirming, setConfirming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const names = runFileSlots(r)
    .map((s) => s.name)
    .filter((n): n is string => n !== null)

  async function remove() {
    setDeleting(true)
    // On success the card goes away; on failure the page shows why and the card stays.
    if (!(await onDelete(r.id))) {
      setDeleting(false)
      setConfirming(false)
    }
  }
  return (
    <li className={`rn-item${latest ? ' rn-item-latest' : ''}`}>
      <span className={`rn-dot${r.submitted_at ? ' rn-dot-submitted' : ''}`} aria-hidden="true" />
      <article className="rn-card" aria-label={`Plan ${r.id}`}>
        <div className="rn-card-top">
          <Link to={`/runs/${r.id}`} className="rn-id mono">
            #{r.id}
          </Link>
          {latest && <span className="chip chip-green">Latest</span>}
          {r.submitted_at && (
            <span className="chip chip-blue" title={`Submitted ${calculatedAt(r.submitted_at)}`}>
              Submitted
            </span>
          )}
          <span className="rn-created">calculated {calculatedAt(r.created_at)}</span>
        </div>
        <dl className="rn-stats">
          <div>
            <dt>Plan date</dt>
            <dd>{fmtDate(r.plan_date)}</dd>
          </div>
          <div>
            <dt>SKUs</dt>
            <dd>{r.sku_count.toLocaleString('en-US')}</dd>
          </div>
          <div>
            <dt>Input files</dt>
            <dd>
              <InputFiles run={r} />
            </dd>
          </div>
        </dl>
        <div className="rn-card-bottom">
          <span className="rn-names" title={names.join('\n')}>
            {names.join(' · ')}
          </span>
          {confirming ? (
            <span className="rn-actions rn-confirm" role="group" aria-label={`Delete plan ${r.id}`}>
              <span className="rn-confirm-text">
                {r.submitted_at
                  ? 'Delete this submitted plan? Its submitted orders and their edits go with it. This can’t be undone.'
                  : 'Delete this plan? This can’t be undone.'}
              </span>
              <button type="button" className="btn" onClick={() => setConfirming(false)} disabled={deleting}>
                Cancel
              </button>
              <button
                type="button"
                className="btn rn-delete-yes"
                onClick={remove}
                disabled={deleting}
                aria-label={`Yes, delete plan ${r.id}`}
              >
                {deleting ? 'Deleting…' : 'Delete plan'}
              </button>
            </span>
          ) : (
            <span className="rn-actions">
              <Link to={`/runs/${r.id}`} className="btn rn-open" aria-label={`Open plan ${r.id}`}>
                Open plan
              </Link>
              <Link to={`/runs/${r.id}/suppliers`} className="btn rn-summary" aria-label={`Summary of plan ${r.id}`}>
                Summary
              </Link>
              <a className="btn rn-excel" href={exportUrl(r.id)} aria-label={`Download Excel of plan ${r.id}`}>
                <Icon name="download" size={14} />
                Excel
              </a>
              <button
                type="button"
                className="btn rn-delete"
                onClick={() => setConfirming(true)}
                aria-label={`Delete plan ${r.id}`}
              >
                Delete
              </button>
            </span>
          )}
        </div>
      </article>
    </li>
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

  /** Delete a plan; true when it was deleted (and is taken off the list), false when the server refused. */
  async function removePlan(id: number): Promise<boolean> {
    setError(null)
    try {
      await deleteRun(id)
      setRuns((prev) => (prev ? prev.filter((r) => r.id !== id) : prev))
      return true
    } catch (err) {
      setError(errorText(err))
      return false
    }
  }

  return (
    <>
      <div className="rn-head">
        <div>
          <div className="rn-eyebrow">History</div>
          <h1>Plans</h1>
          <p>
            Every plan you&apos;ve saved, exactly as it was. Open one to see its plan, summary and files. A newly
            calculated plan shows here once you press Save plan on it.
          </p>
        </div>
        <Link to="/" className="btn primary">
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
        <p className="rn-empty muted">
          No runs yet. <Link to="/">Upload files</Link> to create one.
        </p>
      ) : (
        <section className="rn-list" aria-label="Plans">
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
            <span className="rn-legend">
              <span>
                <span className="rn-block rn-legend-block" aria-hidden="true" /> File included
              </span>
              <span>
                <span className="rn-block rn-block-off rn-legend-block" aria-hidden="true" /> Saved before this file
                was used
              </span>
            </span>
            <span className="rn-count" aria-live="polite">
              {searching ? `${found.length} of ${plural(runs.length, 'plan', 'plans')}` : plural(runs.length, 'plan', 'plans')}
            </span>
          </div>

          {groups.length === 0 ? (
            <p className="rn-no-match muted">No runs match “{query.trim()}”.</p>
          ) : (
            groups.map((g) => (
              <section key={g.key} className="rn-month" aria-labelledby={`rn-month-${g.key}`}>
                <h2 id={`rn-month-${g.key}`}>{g.label}</h2>
                <ol className="rn-timeline">
                  {g.runs.map((r) => (
                    <PlanCard key={r.id} run={r} latest={r.id === latest} onDelete={removePlan} />
                  ))}
                </ol>
              </section>
            ))
          )}
        </section>
      )}
    </>
  )
}
