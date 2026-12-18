import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  deleteSettings,
  errorText,
  getSettings,
  getSettingsLog,
  readSettingsFile,
  saveSettings,
  SETTINGS_EXPORT_URL,
  SETTINGS_SAMPLE_URL,
  SETTINGS_TEMPLATE_URL,
} from '../api'
import { BuFilter, PrincipalFilter, SkuFilter } from '../components/FilterPickers'
import Icon from '../components/Icon'
import { fmtCycle, fmtQty, fmtTime } from '../lib/format'
import { buChoices } from '../lib/planView'
import {
  changedSettings,
  filterSettingsRows,
  groupLogByDay,
  logFieldLabel,
  logSubject,
  logValue,
  mergeImport,
  missingHoldingFirst,
  ORDER_CYCLE_MAX,
  ORDER_CYCLE_MIN,
  settingFieldView,
  settingsPrincipals,
  settingsSkuChoices,
  validateHolding,
  validateLeadTime,
  validateMoq,
  validateOrderCycle,
  type EditedSettings,
  type FieldView,
  type Parsed,
  type SettingsFilter,
  type SettingsPicks,
} from '../lib/settings'
import type { SettingsLogEntry, SkuSettings, SkuSettingView } from '../types'
import '../styles/settings.css'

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

function toDraft(r: SkuSettings): Draft {
  return {
    holding: r.holding_days === null ? '' : String(r.holding_days),
    moq: String(r.moq ?? 0),
    lead: r.lead_time_days === null ? '' : String(r.lead_time_days),
    cycle: String(r.order_cycle_weeks),
  }
}

const SKU_COUNT_NOTE = 'Numbers are SKUs.'

const CYCLE_OPTIONS = Array.from({ length: ORDER_CYCLE_MAX - ORDER_CYCLE_MIN + 1 }, (_, i) => ORDER_CYCLE_MIN + i)

/** The three number inputs of a row, in column order. */
const NUMBER_INPUTS: { key: 'holding' | 'moq' | 'lead'; label: (sku: string) => string }[] = [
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

function days(n: number): string {
  return `${fmtQty(n)} day${n === 1 ? '' : 's'}`
}

/** Today as "YYYY-MM-DD" in the browser's time zone, for the change log's "Today" heading. */
function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A SKU as buttons and inputs name it: "Milk 1L (3102111001)", or the SAP code alone when no plan has the SKU. */
function skuLabel(r: Pick<SkuSettingView, 'sap_code' | 'description'>): string {
  return r.description ? `${r.description} (${r.sap_code})` : r.sap_code
}

/** The SKU is in a plan (so it has a name, and gets no orders while its holding is not set). */
function inPlan(r: SkuSettingView): boolean {
  return r.description !== null
}

/** The note under a SKU's name, from its saved settings. */
function rowNote(r: SkuSettingView, added: boolean): { text: string; danger: boolean } | null {
  if (added) return { text: 'New from the file: not in any plan', danger: false }
  if (r.holding_days === null && r.lead_time_days === null) return { text: 'Holding and lead time not set', danger: true }
  if (r.holding_days === null) return { text: 'Holding not set', danger: true }
  if (r.lead_time_days === null) return { text: 'Lead time not set: no next calculation date', danger: false }
  if (!inPlan(r)) return { text: 'Not in any plan', danger: false }
  return null
}

const NO_PICKS: SettingsPicks = { principals: [], skus: [], bus: [] }

export default function SettingsPage() {
  const idBase = useId()
  const fileInput = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<SkuSettingView[] | null>(null)
  // Only the rows being edited have a draft; the rest show their saved values.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  // SKUs the imported file added that are not saved yet: they leave the list if their edit is cancelled.
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set())
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null) // what is being saved or deleted, for the status line
  const [status, setStatus] = useState<string | null>(null)
  const [fileNote, setFileNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)
  const [reading, setReading] = useState(false)
  const [log, setLog] = useState<SettingsLogEntry[] | null>(null)
  const [logError, setLogError] = useState<string | null>(null)
  const [picks, setPicks] = useState<SettingsPicks>(NO_PICKS)
  const [filter, setFilter] = useState<SettingsFilter>('all')

  useEffect(() => {
    let cancelled = false
    getSettings()
      .then((r) => {
        if (!cancelled) setRows(r)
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
    return () => {
      cancelled = true
    }
  }, [])

  // Drafts stay as text so a half-typed value like "1." is not rewritten under the cursor.
  const checks = useMemo(() => {
    const out: Record<string, Checks> = {}
    for (const [code, d] of Object.entries(drafts)) {
      out[code] = {
        holding: validateHolding(d.holding),
        moq: validateMoq(d.moq),
        lead: validateLeadTime(d.lead),
        cycle: validateOrderCycle(d.cycle),
      }
    }
    return out
  }, [drafts])

  const views = useMemo(() => {
    const out: Record<string, Views> = {}
    for (const r of rows ?? []) {
      const c = checks[r.sap_code]
      if (!c) continue
      out[r.sap_code] = {
        holding: settingFieldView('holding', r.holding_days, c.holding, inPlan(r)),
        moq: settingFieldView('moq', r.moq, c.moq, inPlan(r)),
        lead: settingFieldView('lead', r.lead_time_days, c.lead, inPlan(r)),
        cycle: settingFieldView('cycle', r.order_cycle_weeks, c.cycle, inPlan(r)),
      }
    }
    return out
  }, [rows, checks])

  const hasError = (code: string) => {
    const c = checks[code]
    return !!c && !!(c.holding.error || c.moq.error || c.lead.error || c.cycle.error)
  }
  const hasErrors = Object.keys(checks).some(hasError)

  const changes = useMemo(() => {
    const edited: Record<string, EditedSettings> = {}
    for (const [code, c] of Object.entries(checks)) {
      if (!c.holding.error && !c.moq.error && !c.lead.error && c.moq.value !== null && c.cycle.value !== null) {
        edited[code] = {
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
    for (const [code, v] of Object.entries(views)) {
      const fields = [v.holding, v.moq, v.lead, v.cycle]
      if (fields.some((f) => f.changed)) set.add(code)
      changed += fields.filter((f) => f.changed && f.state !== 'invalid').length
      errors += fields.filter((f) => f.state === 'invalid').length
    }
    return { editedSet: set, changeCount: changed, errorCount: errors }
  }, [views])

  const ordered = useMemo(() => missingHoldingFirst(rows ?? []), [rows])
  const shown = useMemo(() => filterSettingsRows(ordered, picks, filter, editedSet), [ordered, picks, filter, editedSet])
  const principalList = useMemo(() => settingsPrincipals(rows ?? []), [rows])
  const skuList = useMemo(() => settingsSkuChoices(rows ?? [], picks.principals), [rows, picks.principals])
  const buList = useMemo(() => buChoices(rows ?? []), [rows])
  const names = useMemo(
    () => new Map((rows ?? []).flatMap((r) => (r.description ? [[r.sap_code, r.description] as const] : []))),
    [rows],
  )
  const labels = useMemo(() => new Map((rows ?? []).map((r) => [r.sap_code, skuLabel(r)])), [rows])
  const nameOf = (code: string) => labels.get(code) ?? code
  const missingCount = ordered.filter((r) => r.holding_days === null).length
  const openCount = Object.keys(drafts).length
  const logDays = useMemo(() => groupLogByDay(log ?? [], localToday()), [log])

  function edit(code: string, field: keyof Draft, value: string) {
    setDrafts((prev) => ({ ...prev, [code]: { ...prev[code], [field]: value } }))
    setStatus(null)
  }

  function open(r: SkuSettingView) {
    setDrafts((prev) => ({ ...prev, [r.sap_code]: toDraft(r) }))
    setConfirmDelete(null)
    setStatus(null)
  }

  /** Close the given rows' edits; SKUs the file added and never saved leave the list. */
  function close(codes: string[]) {
    const gone = new Set(codes)
    setDrafts((prev) => Object.fromEntries(Object.entries(prev).filter(([s]) => !gone.has(s))))
    const unsaved = codes.filter((s) => added.has(s))
    if (unsaved.length > 0) {
      setRows((prev) => (prev ? prev.filter((r) => !unsaved.includes(r.sap_code)) : prev))
      setAdded((prev) => new Set([...prev].filter((s) => !gone.has(s))))
    }
  }

  function discardAll() {
    close(Object.keys(drafts))
    setSaveError(null)
    setFileNote(null)
  }

  async function refreshLog() {
    try {
      setLog(await getSettingsLog())
      setLogError(null)
    } catch (err) {
      setLogError(errorText(err))
    }
  }

  /** Save the given rows' changes (all open rows when none are named) and close those rows. */
  async function save(only?: string[]) {
    const codes = only ?? Object.keys(drafts)
    if (!rows || codes.some(hasError)) return
    const items = changes.filter((c) => codes.includes(c.sap_code))
    if (items.length === 0) {
      close(codes)
      return
    }
    setBusy('Saving…')
    setSaveError(null)
    setStatus(null)
    try {
      // Only the settings: no plan is recalculated. A plan uses them once recalculated, and a new plan from the start.
      const fresh = await saveSettings(items)
      const gone = new Set(codes)
      // SKUs the file added that are still open stay listed until they are saved or cancelled.
      setRows([...fresh, ...rows.filter((r) => added.has(r.sap_code) && !gone.has(r.sap_code))])
      setDrafts((prev) => Object.fromEntries(Object.entries(prev).filter(([s]) => !gone.has(s))))
      setAdded((prev) => new Set([...prev].filter((s) => !gone.has(s))))
      setStatus(
        `Saved ${items.length === 1 ? nameOf(items[0].sap_code) : plural(items.length, 'SKU', 'SKUs')}. ` +
          'Plans keep their numbers until you recalculate them; new plans use these settings.',
      )
      if (!only) setFileNote(null)
      await refreshLog()
    } catch (err) {
      // A 422 detail already names the SKU, so it is shown as is.
      setSaveError(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  async function remove(code: string) {
    setBusy('Deleting…')
    setSaveError(null)
    setStatus(null)
    try {
      const fresh = await deleteSettings(code)
      setRows([...fresh, ...(rows ?? []).filter((r) => added.has(r.sap_code))])
      setConfirmDelete(null)
      setStatus(`Deleted ${nameOf(code)}'s settings.`)
      await refreshLog()
    } catch (err) {
      setSaveError(errorText(err))
    } finally {
      setBusy(null)
    }
  }

  async function onFile(file: File) {
    if (!rows) return
    setReading(true)
    setFileNote(null)
    setStatus(null)
    try {
      const imported = await readSettingsFile(file)
      const merged = mergeImport(rows, imported)
      setRows(merged.rows)
      setAdded((prev) => new Set([...prev, ...merged.added]))
      const byCode = new Map(imported.map((s) => [s.sap_code, s]))
      setDrafts((prev) => {
        const next = { ...prev }
        for (const code of merged.changed) next[code] = toDraft(byCode.get(code)!)
        return next
      })
      setConfirmDelete(null)
      if (merged.changed.length === 0) {
        setFileNote({ kind: 'ok', text: `${file.name} matches the saved settings: nothing to change.` })
      } else {
        const newOnes = merged.added.length > 0 ? ` (${merged.added.length} new)` : ''
        setFileNote({
          kind: 'ok',
          text:
            `${file.name}: ${plural(merged.changed.length, 'SKU', 'SKUs')} to change${newOnes}, open below. ` +
            'Check them, then save. Nothing is saved yet.',
        })
        setFilter('edited')
      }
    } catch (err) {
      setFileNote({ kind: 'error', text: errorText(err) })
    } finally {
      setReading(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const intro =
    'Holding, MOQ, lead time and order cycle per SKU. Saving changes no plan: new plans use these settings, ' +
    'and a plan already made uses them once you recalculate it.'

  return (
    <>
      <div className="page-title">
        <h1>SKU settings</h1>
        <p>{intro}</p>
        <details className="st-how">
          <summary>How these settings are used</summary>
          <p>
            Holding is how many days of stock to keep of each SKU: buffer = average monthly sales ÷ 30 × holding days,
            and each order covers the buffer plus the sales until the next order. An order above 0 but below the SKU's
            MOQ is raised to the MOQ (0 = no minimum). Lead time only sets the next calculation date. Order cycle is how
            often the SKU is ordered, in weeks: 4 means one order every four weeks from the plan date (4 is the default
            until you enter a SKU's cycle). A SKU with no holding gets no orders.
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
          ) : (
            <>
              <div className="st-toolbar">
                <div className="st-pickers">
                  <PrincipalFilter
                    principals={principalList.principals}
                    rowCounts={principalList.counts}
                    picked={picks.principals}
                    onChange={(principals) => setPicks((p) => ({ ...p, principals }))}
                    countNote={SKU_COUNT_NOTE}
                  />
                  <SkuFilter
                    choices={skuList}
                    picked={picks.skus}
                    onChange={(skus) => setPicks((p) => ({ ...p, skus }))}
                    narrowed={picks.principals.length > 0}
                    countNote=""
                  />
                  <BuFilter
                    choices={buList}
                    picked={picks.bus}
                    onChange={(bus) => setPicks((p) => ({ ...p, bus }))}
                    countNote={SKU_COUNT_NOTE}
                  />
                </div>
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
                    Holding not set <span className="st-filter-count">{missingCount}</span>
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
                <div className="st-file">
                  <a className="btn" href={SETTINGS_EXPORT_URL} download>
                    <Icon name="download" size={14} />
                    Export
                  </a>
                  <button type="button" className="btn" onClick={() => fileInput.current?.click()} disabled={reading || !!busy}>
                    <Icon name="upload" size={14} />
                    {reading ? 'Reading…' : 'Import'}
                  </button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".xlsx"
                    hidden
                    aria-label="SKU settings Excel file"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) void onFile(file)
                    }}
                  />
                  <span className="st-file-links">
                    <a href={SETTINGS_TEMPLATE_URL} download>
                      Template
                    </a>
                    {' · '}
                    <a href={SETTINGS_SAMPLE_URL} download aria-label="SKU settings sample">
                      Sample
                    </a>
                  </span>
                </div>
              </div>
              {fileNote && (
                <p
                  className={fileNote.kind === 'error' ? 'st-file-note st-file-note-error' : 'st-file-note'}
                  role={fileNote.kind === 'error' ? 'alert' : 'status'}
                >
                  {fileNote.text}
                </p>
              )}

              {rows.length === 0 ? (
                <p className="st-empty muted">
                  No SKUs yet. They appear here after you <Link to="/">make a plan</Link>, or import a settings file.
                </p>
              ) : (
                <div className="st-table-wrap">
                  <table className="st-table">
                    <thead>
                      <tr>
                        <th scope="col">SAP code</th>
                        <th scope="col">SKU name</th>
                        <th scope="col">Principal</th>
                        <th scope="col">BU</th>
                        <th scope="col">Holding (days)</th>
                        <th scope="col">MOQ (cartons)</th>
                        <th scope="col">Lead time (days)</th>
                        <th scope="col">Order cycle</th>
                        <th scope="col">
                          <span className="visually-hidden">Actions</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.length === 0 && (
                        <tr>
                          <td colSpan={9} className="st-no-match muted">
                            {filter === 'edited' && editedSet.size === 0
                              ? 'No edited SKUs.'
                              : filter === 'missing' && missingCount === 0
                                ? 'Every SKU has a holding.'
                                : 'No SKUs match the filters.'}
                          </td>
                        </tr>
                      )}
                      {shown.map((r) => {
                        const d = drafts[r.sap_code]
                        const isAdded = added.has(r.sap_code)
                        const label = skuLabel(r)
                        const note = rowNote(r, isAdded)
                        const rowClass = [
                          r.holding_days === null && !d ? 'st-row-missing' : '',
                          d ? 'st-row-open' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')
                        return (
                          <tr key={r.sap_code} className={rowClass || undefined}>
                            <td className="st-code">{r.sap_code}</td>
                            <th scope="row" className="st-name">
                              <strong>{r.description ?? <span className="muted">Not in any plan</span>}</strong>
                              {note && (
                                <span className={note.danger ? 'st-note st-note-danger' : 'st-note'}>{note.text}</span>
                              )}
                            </th>
                            <td className="st-principal">{r.supplier ?? <span className="muted">—</span>}</td>
                            <td className="st-bu">{r.bu ?? <span className="muted">—</span>}</td>
                            {d ? (
                              <EditCells
                                code={r.sap_code}
                                label={label}
                                rowId={`${idBase}-${ordered.indexOf(r)}`}
                                draft={d}
                                views={views[r.sap_code]}
                                onEdit={edit}
                              />
                            ) : (
                              <>
                                <td className={`num st-value${r.holding_days === null ? ' st-value-missing' : ''}`}>
                                  {r.holding_days === null ? 'Not set' : days(r.holding_days)}
                                </td>
                                <td className="num st-value">{r.moq === 0 ? 'No minimum' : fmtQty(r.moq)}</td>
                                <td className={`num st-value${r.lead_time_days === null ? ' st-value-blank' : ''}`}>
                                  {r.lead_time_days === null ? 'Not set' : days(r.lead_time_days)}
                                </td>
                                <td className="st-value">{capitalise(fmtCycle(r.order_cycle_weeks))}</td>
                              </>
                            )}
                            <td className="st-actions">
                              {d ? (
                                <span className="st-row-buttons">
                                  <button
                                    type="button"
                                    className="btn st-row-save"
                                    onClick={() => void save([r.sap_code])}
                                    disabled={!!busy || hasError(r.sap_code)}
                                    aria-label={`Save ${label}`}
                                  >
                                    <Icon name="check" size={14} />
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    className="btn"
                                    onClick={() => close([r.sap_code])}
                                    disabled={!!busy}
                                    aria-label={`Cancel editing ${label}`}
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : confirmDelete === r.sap_code ? (
                                <span className="st-confirm" role="group" aria-label={`Delete ${label}'s settings?`}>
                                  <span className="st-confirm-text">
                                    {inPlan(r)
                                      ? 'Delete? It gets no orders until a holding is set again.'
                                      : 'Delete? It leaves this list.'}
                                  </span>
                                  <span className="st-row-buttons">
                                    <button type="button" className="btn" onClick={() => setConfirmDelete(null)} disabled={!!busy}>
                                      Keep
                                    </button>
                                    <button
                                      type="button"
                                      className="btn st-delete-yes"
                                      onClick={() => void remove(r.sap_code)}
                                      disabled={!!busy}
                                      aria-label={`Yes, delete ${label}'s settings`}
                                    >
                                      {busy === 'Deleting…' ? 'Deleting…' : 'Delete'}
                                    </button>
                                  </span>
                                </span>
                              ) : (
                                <span className="st-row-buttons">
                                  <button
                                    type="button"
                                    className="btn"
                                    onClick={() => open(r)}
                                    disabled={!!busy}
                                    aria-label={`Edit ${label}`}
                                  >
                                    <Icon name="edit" size={14} />
                                    Edit
                                  </button>
                                  {r.saved && (
                                    <button
                                      type="button"
                                      className="btn st-delete"
                                      onClick={() => {
                                        setConfirmDelete(r.sap_code)
                                        setStatus(null)
                                      }}
                                      disabled={!!busy}
                                      aria-label={`Delete ${label}'s settings`}
                                    >
                                      <Icon name="trash" size={14} />
                                    </button>
                                  )}
                                </span>
                              )}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {(openCount > 0 || status || saveError || busy) && (
                <div className="st-save-bar">
                  <div className="st-save-status">
                    {busy ? (
                      <span role="status">{busy}</span>
                    ) : changeCount > 0 ? (
                      <span className="st-unsaved">
                        <span className="st-dot" aria-hidden="true" />
                        {plural(changeCount, 'unsaved change', 'unsaved changes')} in{' '}
                        {plural(editedSet.size, 'SKU', 'SKUs')}
                      </span>
                    ) : status ? (
                      <span role="status">{status}</span>
                    ) : openCount > 0 ? (
                      <span className="st-quiet">No unsaved changes</span>
                    ) : null}
                    {errorCount > 0 && (
                      <span className="st-bar-error">{plural(errorCount, 'value to fix first', 'values to fix first')}</span>
                    )}
                    {saveError && (
                      <span className="st-bar-error" role="alert">
                        {saveError}
                      </span>
                    )}
                  </div>
                  {openCount > 1 && (
                    <div className="st-save-actions">
                      <button type="button" className="large st-discard" onClick={discardAll} disabled={!!busy}>
                        Cancel all
                      </button>
                      <button
                        type="button"
                        className="large st-save"
                        onClick={() => void save()}
                        disabled={hasErrors || !!busy || changes.length === 0}
                      >
                        Save all
                      </button>
                    </div>
                  )}
                </div>
              )}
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
                          <strong>{logSubject(e, names)}</strong> · {logFieldLabel(e.field)}
                        </span>
                        {e.field === 'deleted' ? (
                          <span className="st-log-values">Settings removed (had {logValue(e.field, e.old_value)})</span>
                        ) : (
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
                        )}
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

/** The four inputs of a row being edited. */
function EditCells({
  code,
  label,
  rowId,
  draft,
  views,
  onEdit,
}: {
  code: string
  label: string // the SKU as the inputs' labels name it
  rowId: string
  draft: Draft
  views: Views | undefined
  onEdit: (code: string, field: keyof Draft, value: string) => void
}) {
  const cycleView = views?.cycle
  const cycleValue = Number(draft.cycle)
  const cycleOptions =
    CYCLE_OPTIONS.includes(cycleValue) || draft.cycle === '' ? CYCLE_OPTIONS : [...CYCLE_OPTIONS, cycleValue]
  return (
    <>
      {NUMBER_INPUTS.map((input) => {
        const view = views?.[input.key]
        const state = view?.state ?? 'plain'
        const id = `${rowId}-${input.key}`
        return (
          <td key={input.key} className="st-cell">
            <label className="visually-hidden" htmlFor={id}>
              {input.label(label)}
            </label>
            <input
              id={id}
              type="text"
              inputMode="numeric"
              className={`st-input is-${state}`}
              placeholder={input.key === 'holding' ? 'Required' : input.key === 'lead' ? 'Not set' : undefined}
              aria-invalid={state === 'invalid' || state === 'missing'}
              aria-describedby={view?.hint ? `${id}-hint` : undefined}
              value={draft[input.key]}
              onChange={(e) => onEdit(code, input.key, e.target.value)}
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
          {`Order cycle for ${label}`}
        </label>
        <select
          id={`${rowId}-cycle`}
          className={`st-select is-${cycleView?.state ?? 'plain'}`}
          aria-invalid={cycleView?.state === 'invalid'}
          aria-describedby={cycleView?.hint ? `${rowId}-cycle-hint` : undefined}
          value={draft.cycle}
          onChange={(e) => onEdit(code, 'cycle', e.target.value)}
        >
          {draft.cycle === '' && <option value="">Choose…</option>}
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
    </>
  )
}
