import { useEffect, useId, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { errorText, getSettings, getSettingsLog, listRuns, recalculate, saveSettings } from '../api'
import Icon from '../components/Icon'
import { fmtCycle, fmtTime } from '../lib/format'
import { latestRunId } from '../lib/runsList'
import {
  changedSettings,
  filterSettingsRows,
  groupLogByDay,
  logFieldLabel,
  logValue,
  missingHoldingFirst,
  ORDER_CYCLE_MAX,
  ORDER_CYCLE_MIN,
  settingFieldView,
  validateHolding,
  validateLeadTime,
  validateMoq,
  validateOrderCycle,
  type EditedSettings,
  type FieldView,
  type Parsed,
  type SettingsFilter,
} from '../lib/settings'
import type { RunListItem, SettingsLogEntry, SupplierSettingView } from '../types'
import '../styles/settings.css'

interface Saved {
  runId: number
  file: string
  submitted: boolean // the latest plan was submitted, so it was left as it is
}

interface Draft {
  holding: string
  moq: string
  lead: string
  cycle: string
}

interface Checks {
  holding: Parsed
  moq: Parsed
  lead: Parsed
  cycle: Parsed
}

type Views = Record<keyof Draft, FieldView>

function toDrafts(rows: SupplierSettingView[]): Record<string, Draft> {
  const drafts: Record<string, Draft> = {}
  for (const r of rows) {
    drafts[r.supplier] = {
      holding: r.holding_days === null ? '' : String(r.holding_days),
      moq: String(r.moq),
      lead: r.lead_time_days === null ? '' : String(r.lead_time_days),
      cycle: String(r.order_cycle_weeks),
    }
  }
  return drafts
}

const EMPTY: Draft = { holding: '', moq: '', lead: '', cycle: '' }

const CYCLE_OPTIONS = Array.from({ length: ORDER_CYCLE_MAX - ORDER_CYCLE_MIN + 1 }, (_, i) => ORDER_CYCLE_MIN + i)

/** The three number inputs of a row, in column order. */
const NUMBER_INPUTS: { key: 'holding' | 'moq' | 'lead'; label: (supplier: string) => string }[] = [
  { key: 'holding', label: (s) => `Holding days for ${s}` },
  { key: 'moq', label: (s) => `MOQ cartons for ${s}` },
  { key: 'lead', label: (s) => `Lead time days for ${s}` },
]

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Today as "YYYY-MM-DD" in the browser's time zone, for the change log's "Today" heading. */
function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The note under a principal's name, from its saved settings. */
function rowNote(r: SupplierSettingView): { text: string; danger: boolean } | null {
  if (r.holding_days === null && r.lead_time_days === null) return { text: 'Holding and lead time not set', danger: true }
  if (r.holding_days === null) return { text: 'Holding not set', danger: true }
  if (r.lead_time_days === null) return { text: 'Lead time not set: no next calculation date', danger: false }
  return null
}

export default function SettingsPage() {
  const idBase = useId()
  const [rows, setRows] = useState<SupplierSettingView[] | null>(null)
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<Saved | 'plain' | null>(null)
  const [log, setLog] = useState<SettingsLogEntry[] | null>(null)
  const [logError, setLogError] = useState<string | null>(null)
  // The latest run, recalculated on save: undefined while unknown, null when there are no runs.
  const [latest, setLatest] = useState<RunListItem | null | undefined>(undefined)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<SettingsFilter>('all')

  useEffect(() => {
    let cancelled = false
    getSettings()
      .then((r) => {
        if (cancelled) return
        setRows(r)
        setDrafts(toDrafts(r))
      })
      .catch((err) => {
        if (!cancelled) setLoadError(errorText(err))
      })
    getSettingsLog()
      .then((entries) => {
        if (!cancelled) setLog(entries)
      })
      .catch((err) => {
        if (!cancelled) setLogError(errorText(err))
      })
    // Only for the run number in the intro and on the save button; saving looks the latest run up again.
    listRuns()
      .then((runs) => {
        if (cancelled) return
        const id = latestRunId(runs)
        setLatest(runs.find((r) => r.id === id) ?? null)
      })
      .catch(() => {
        // The page works without it; the copy then says "the latest run".
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Drafts stay as text so a half-typed value like "1." is not rewritten under the cursor.
  const checks = useMemo(() => {
    const out: Record<string, Checks> = {}
    for (const r of rows ?? []) {
      const d = drafts[r.supplier] ?? EMPTY
      out[r.supplier] = {
        holding: validateHolding(d.holding),
        moq: validateMoq(d.moq),
        lead: validateLeadTime(d.lead),
        cycle: validateOrderCycle(d.cycle),
      }
    }
    return out
  }, [rows, drafts])

  const views = useMemo(() => {
    const out: Record<string, Views> = {}
    for (const r of rows ?? []) {
      const c = checks[r.supplier]
      if (!c) continue
      out[r.supplier] = {
        holding: settingFieldView('holding', r.holding_days, c.holding, r.sku_count),
        moq: settingFieldView('moq', r.moq, c.moq, r.sku_count),
        lead: settingFieldView('lead', r.lead_time_days, c.lead, r.sku_count),
        cycle: settingFieldView('cycle', r.order_cycle_weeks, c.cycle, r.sku_count),
      }
    }
    return out
  }, [rows, checks])

  const hasErrors = Object.values(checks).some((c) => c.holding.error || c.moq.error || c.lead.error || c.cycle.error)

  const changes = useMemo(() => {
    const edited: Record<string, EditedSettings> = {}
    for (const r of rows ?? []) {
      const c = checks[r.supplier]
      if (c && !c.holding.error && !c.moq.error && !c.lead.error && c.moq.value !== null && c.cycle.value !== null) {
        edited[r.supplier] = {
          holding_days: c.holding.value,
          moq: c.moq.value,
          lead_time_days: c.lead.value,
          order_cycle_weeks: c.cycle.value,
        }
      }
    }
    return changedSettings(rows ?? [], edited)
  }, [rows, checks])

  const { editedSet, changeCount, errorCount } = useMemo(() => {
    const set = new Set<string>()
    let changed = 0
    let errors = 0
    for (const [supplier, v] of Object.entries(views)) {
      const fields = [v.holding, v.moq, v.lead, v.cycle]
      if (fields.some((f) => f.changed)) set.add(supplier)
      changed += fields.filter((f) => f.changed && f.state !== 'invalid').length
      errors += fields.filter((f) => f.state === 'invalid').length
    }
    return { editedSet: set, changeCount: changed, errorCount: errors }
  }, [views])

  const ordered = useMemo(() => missingHoldingFirst(rows ?? []), [rows])
  const shown = useMemo(() => filterSettingsRows(ordered, query, filter, editedSet), [ordered, query, filter, editedSet])
  const missingCount = ordered.filter((r) => r.holding_days === null).length
  const logDays = useMemo(() => groupLogByDay(log ?? [], localToday()), [log])

  function edit(supplier: string, field: keyof Draft, value: string) {
    setDrafts((prev) => ({ ...prev, [supplier]: { ...(prev[supplier] ?? EMPTY), [field]: value } }))
    setSaved(null)
  }

  function discard() {
    if (rows) setDrafts(toDrafts(rows))
    setSaveError(null)
  }

  async function refreshLog() {
    try {
      setLog(await getSettingsLog())
      setLogError(null)
    } catch (err) {
      setLogError(errorText(err))
    }
  }

  async function onSave() {
    if (!rows || hasErrors || changes.length === 0) return
    setSaving(true)
    setSaveError(null)
    setSaved(null)
    try {
      const fresh = await saveSettings(changes)
      setRows(fresh)
      setDrafts(toDrafts(fresh))
      await refreshLog()
      let newest
      try {
        const runs = await listRuns()
        newest = runs.reduce((a, b) => (b.id > a.id ? b : a), runs[0])
        setLatest(newest ?? null)
      } catch (err) {
        setSaveError(`Saved, but could not look up the latest plan to recalculate: ${errorText(err)}`)
        return
      }
      if (!newest) {
        setSaved('plain')
        return
      }
      // A submitted plan is frozen; the new settings apply to the next plan.
      if (newest.submitted_at) {
        setSaved({ runId: newest.id, file: newest.file_name, submitted: true })
        return
      }
      try {
        await recalculate(newest.id)
        setSaved({ runId: newest.id, file: newest.file_name, submitted: false })
      } catch (err) {
        setSaveError(`Saved, but recalculating the plan for ${newest.file_name} failed: ${errorText(err)}`)
      }
    } catch (err) {
      // A 422 detail already names the supplier, so it is shown as is.
      setSaveError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  const intro =
    latest === null
      ? 'Holding, MOQ, lead time and order cycle per principal.'
      : latest === undefined
        ? 'Holding, MOQ, lead time and order cycle per principal. Saving recalculates the latest plan.'
        : latest.submitted_at
          ? `Holding, MOQ, lead time and order cycle per principal. The latest plan, #${latest.id}, is submitted, so saving doesn't recalculate it; the next plan uses the new settings.`
          : `Holding, MOQ, lead time and order cycle per principal. Saving recalculates the latest plan, #${latest.id}.`
  const saveLabel = saving
    ? 'Saving…'
    : latest === null || latest?.submitted_at
      ? 'Save'
      : latest === undefined
        ? 'Save and recalculate'
        : `Save and recalculate plan #${latest.id}`

  return (
    <>
      <div className="page-title">
        <h1>Principal settings</h1>
        <p>{intro}</p>
        <details className="st-how">
          <summary>How these settings are used</summary>
          <p>
            Holding is how many days of stock to keep for each principal: buffer = average monthly sales ÷ 30 × holding
            days, and the order brings stock (sellable + SIT) up to it. An order above 0 but below the principal's MOQ is
            raised to the MOQ; the MOQ applies to each SKU of the principal on its own (0 = no minimum). Lead time only
            sets the next calculation date. Order cycle is how often each principal is ordered from, in weeks: 4 means
            one order every four weeks from the plan date, each covering the weeks until the next order (4 is the
            default until you enter a principal's cycle).
          </p>
        </details>
      </div>

      {loadError && (
        <div className="alert error" role="alert">
          {loadError}
        </div>
      )}

      <div className="st-layout">
        <section className="panel st-panel" aria-label="Settings">
          {!rows ? (
            !loadError && <p className="st-empty muted">Loading settings…</p>
          ) : rows.length === 0 ? (
            <p className="st-empty muted">
              No principals yet. They appear here after you <Link to="/">upload a forecast</Link>.
            </p>
          ) : (
            <>
              <div className="st-toolbar">
                <label className="search st-search">
                  <span className="visually-hidden">Search principals</span>
                  <Icon name="search" color="var(--muted)" />
                  <input
                    type="search"
                    placeholder="Search principals"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
                <div role="group" aria-label="Show" className="st-filters">
                  <button
                    type="button"
                    className="st-filter"
                    aria-pressed={filter === 'all'}
                    onClick={() => setFilter('all')}
                  >
                    All <span className="st-filter-count">{rows.length}</span>
                  </button>
                  <button
                    type="button"
                    className="st-filter st-filter-missing"
                    aria-pressed={filter === 'missing'}
                    onClick={() => setFilter('missing')}
                  >
                    Holding missing <span className="st-filter-count">{missingCount}</span>
                  </button>
                  <button
                    type="button"
                    className="st-filter st-filter-edited"
                    aria-pressed={filter === 'edited'}
                    onClick={() => setFilter('edited')}
                  >
                    Edited <span className="st-filter-count">{editedSet.size}</span>
                  </button>
                </div>
              </div>

              <div className="st-table-wrap">
                <table className="st-table">
                  <thead>
                    <tr>
                      <th scope="col">Principal</th>
                      <th scope="col" className="num">
                        SKUs
                      </th>
                      <th scope="col">Holding (days)</th>
                      <th scope="col">MOQ (cartons)</th>
                      <th scope="col">Lead time (days)</th>
                      <th scope="col">Order cycle</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.length === 0 && (
                      <tr>
                        <td colSpan={6} className="st-no-match muted">
                          {filter === 'edited' && editedSet.size === 0
                            ? 'No edited principals.'
                            : filter === 'missing' && missingCount === 0
                              ? 'Every principal has a holding.'
                              : 'No principals match the search.'}
                        </td>
                      </tr>
                    )}
                    {shown.map((r) => {
                      const d = drafts[r.supplier] ?? EMPTY
                      const v = views[r.supplier]
                      const note = rowNote(r)
                      const rowId = `${idBase}-${ordered.indexOf(r)}`
                      const cycleView = v?.cycle
                      const cycleValue = Number(d.cycle)
                      const cycleOptions =
                        CYCLE_OPTIONS.includes(cycleValue) || d.cycle === ''
                          ? CYCLE_OPTIONS
                          : [...CYCLE_OPTIONS, cycleValue]
                      return (
                        <tr key={r.supplier} className={r.holding_days === null ? 'st-row-missing' : undefined}>
                          <th scope="row" className="st-name">
                            <strong>{r.supplier}</strong>
                            {note && (
                              <span className={note.danger ? 'st-note st-note-danger' : 'st-note'}>{note.text}</span>
                            )}
                          </th>
                          <td className="num st-skus">{r.sku_count}</td>
                          {NUMBER_INPUTS.map((input) => {
                            const view = v?.[input.key]
                            const state = view?.state ?? 'plain'
                            const id = `${rowId}-${input.key}`
                            return (
                              <td key={input.key} className="st-cell">
                                <label className="visually-hidden" htmlFor={id}>
                                  {input.label(r.supplier)}
                                </label>
                                <input
                                  id={id}
                                  type="text"
                                  inputMode="numeric"
                                  className={`st-input is-${state}`}
                                  placeholder={
                                    input.key === 'holding' ? 'Required' : input.key === 'lead' ? 'Not set' : undefined
                                  }
                                  aria-invalid={state === 'invalid' || state === 'missing'}
                                  aria-describedby={view?.hint ? `${id}-hint` : undefined}
                                  value={d[input.key]}
                                  onChange={(e) => edit(r.supplier, input.key, e.target.value)}
                                />
                                {view?.hint && (
                                  <span id={`${id}-hint`} className={`st-hint is-${state}`}>
                                    {view.hint}
                                  </span>
                                )}
                              </td>
                            )
                          })}
                          <td className="st-cell">
                            <label className="visually-hidden" htmlFor={`${rowId}-cycle`}>
                              {`Order cycle for ${r.supplier}`}
                            </label>
                            <select
                              id={`${rowId}-cycle`}
                              className={`st-select is-${cycleView?.state ?? 'plain'}`}
                              aria-invalid={cycleView?.state === 'invalid'}
                              aria-describedby={cycleView?.hint ? `${rowId}-cycle-hint` : undefined}
                              value={d.cycle}
                              onChange={(e) => edit(r.supplier, 'cycle', e.target.value)}
                            >
                              {d.cycle === '' && <option value="">Choose…</option>}
                              {cycleOptions.map((w) => (
                                <option key={w} value={String(w)}>
                                  {capitalise(fmtCycle(w))}
                                </option>
                              ))}
                            </select>
                            {cycleView?.hint && (
                              <span id={`${rowId}-cycle-hint`} className={`st-hint is-${cycleView.state}`}>
                                {cycleView.hint}
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              <div className="st-save-bar">
                <div className="st-save-status">
                  {saving ? (
                    <span role="status">Saving…</span>
                  ) : changeCount > 0 ? (
                    <span className="st-unsaved">
                      <span className="st-dot" aria-hidden="true" />
                      {plural(changeCount, 'unsaved change', 'unsaved changes')}
                    </span>
                  ) : saved === 'plain' ? (
                    <span role="status">Saved.</span>
                  ) : saved?.submitted ? (
                    <span role="status">
                      Saved. The plan for {saved.file} is submitted, so it wasn&apos;t recalculated.
                    </span>
                  ) : saved ? (
                    <span role="status">
                      Saved. Plan for {saved.file} recalculated.{' '}
                      <Link to={`/runs/${saved.runId}`}>Open the plan</Link>
                    </span>
                  ) : (
                    <span className="st-quiet">No unsaved changes</span>
                  )}
                  {errorCount > 0 && (
                    <span className="st-bar-error">{plural(errorCount, 'value to fix first', 'values to fix first')}</span>
                  )}
                  {saveError && (
                    <span className="st-bar-error" role="alert">
                      {saveError}
                    </span>
                  )}
                </div>
                <div className="st-save-actions">
                  <button
                    type="button"
                    className="large st-discard"
                    onClick={discard}
                    disabled={saving || editedSet.size === 0}
                  >
                    Discard
                  </button>
                  <button
                    type="button"
                    className="large st-save"
                    onClick={onSave}
                    disabled={hasErrors || saving || changes.length === 0}
                  >
                    {saveLabel}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>

        <aside className="panel st-log" aria-labelledby={`${idBase}-log`}>
          <div className="st-log-head">
            <h2 id={`${idBase}-log`}>Change log</h2>
            {log && log.length > 0 && (
              <span className="muted">{log.length >= 200 ? 'newest 200' : plural(log.length, 'change', 'changes')}</span>
            )}
          </div>
          {logError && (
            <div className="alert error" role="alert">
              {logError}
            </div>
          )}
          {!log ? (
            !logError && <p className="muted st-log-empty">Loading change log…</p>
          ) : log.length === 0 ? (
            <p className="muted st-log-empty">No setting changes yet.</p>
          ) : (
            logDays.map((day) => (
              <section key={day.day} className="st-log-day" aria-label={day.label}>
                <h3>{day.label}</h3>
                <ol>
                  {day.entries.map((e) => (
                    <li key={e.id}>
                      <span className="st-log-time">{fmtTime(e.changed_at)}</span>
                      <div className="st-log-body">
                        <span>
                          <strong>{e.supplier}</strong> · {logFieldLabel(e.field)}
                        </span>
                        <span className="st-log-values">
                          <span className="visually-hidden">changed from </span>
                          <s>{logValue(e.field, e.old_value)}</s>
                          <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                            <path
                              d="M5 12h14m-5-5l5 5-5 5"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="2"
                              strokeLinecap="round"
                            />
                          </svg>
                          <span className="visually-hidden"> to </span>
                          <strong>{logValue(e.field, e.new_value)}</strong>
                        </span>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>
            ))
          )}
        </aside>
      </div>
    </>
  )
}
