import { useEffect, useMemo, useRef, useState } from 'react'
import {
  deleteWarehouse,
  errorText,
  getWarehouses,
  readWarehouseFile,
  saveWarehouses,
  WAREHOUSES_EXPORT_URL,
  WAREHOUSES_SAMPLE_URL,
  WAREHOUSES_TEMPLATE_URL,
} from '../api'
import Icon from '../components/Icon'
import {
  cleanName,
  fileCounts,
  filterWarehouses,
  importChanges,
  nameProblem,
  type FileFilter,
} from '../lib/warehouses'
import type { StockSource, Warehouse } from '../types'
import '../styles/settings.css'
import '../styles/warehouses.css'

const FILE_NAMES: Record<StockSource, string> = { PG: 'PG Expiry Check', PDG: 'PDG Stock List' }

function label(w: Pick<Warehouse, 'source' | 'name'>): string {
  return `${w.source} ${w.name}`
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

function StockWord({ sellable }: { sellable: boolean }) {
  return <span className={sellable ? 'wh-pill wh-pill-yes' : 'wh-pill wh-pill-no'}>{sellable ? 'Sellable' : 'Non-sellable'}</span>
}

/** A Sellable / Non-sellable pick, as "yes" / "no". */
function StockSelect({ id, value, onChange, labelText }: {
  id: string
  value: boolean
  onChange: (sellable: boolean) => void
  labelText: string
}) {
  return (
    <>
      <label className="visually-hidden" htmlFor={id}>
        {labelText}
      </label>
      <select id={id} className="st-select" value={value ? 'yes' : 'no'} onChange={(e) => onChange(e.target.value === 'yes')}>
        <option value="yes">Sellable</option>
        <option value="no">Non-sellable</option>
      </select>
    </>
  )
}

interface Review {
  file: string
  added: Warehouse[]
  changed: Warehouse[]
  same: number
}

export default function WarehousesPage() {
  const fileInput = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<Warehouse[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [file, setFile] = useState<FileFilter>('all')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<{ source: StockSource; name: string; sellable: boolean } | null>(null)
  const [adding, setAdding] = useState<{ source: StockSource; name: string; sellable: boolean } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null)
  const [review, setReview] = useState<Review | null>(null)
  const [busy, setBusy] = useState(false)
  const [reading, setReading] = useState(false)
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getWarehouses()
      .then((r) => {
        if (!cancelled) setRows(r)
      })
      .catch((err) => {
        if (!cancelled) setLoadError(errorText(err))
      })
    return () => {
      cancelled = true
    }
  }, [])

  const counts = useMemo(() => fileCounts(rows ?? []), [rows])
  const shown = useMemo(() => filterWarehouses(rows ?? [], file, search), [rows, file, search])
  const addProblem = adding && rows ? nameProblem(adding.name, adding.source, rows) : null

  async function save(items: Warehouse[], done: string) {
    setBusy(true)
    setError(null)
    setStatus(null)
    try {
      setRows(await saveWarehouses(items))
      setEditing(null)
      setAdding(null)
      setReview(null)
      setStatus(`${done} New plans, and stock files replaced on a draft plan, use the list; plans already made keep their numbers.`)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  async function remove(w: Warehouse) {
    setBusy(true)
    setError(null)
    setStatus(null)
    try {
      setRows(await deleteWarehouse(w))
      setConfirmDelete(null)
      setStatus(`Deleted ${label(w)}. Its stock now counts as non-sellable, with a warning on the plan.`)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  async function onFile(f: File) {
    if (!rows) return
    setReading(true)
    setError(null)
    setStatus(null)
    try {
      const got = importChanges(rows, await readWarehouseFile(f))
      if (got.added.length + got.changed.length === 0) {
        setReview(null)
        setStatus(`${f.name} matches the list: nothing to change.`)
      } else {
        setReview({ file: f.name, ...got })
        setEditing(null)
        setAdding(null)
      }
    } catch (err) {
      setError(errorText(err))
    } finally {
      setReading(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const rowKey = (w: Warehouse) => `${w.source}:${w.name}`

  return (
    <>
      <div className="page-title">
        <h1>Warehouses</h1>
        <p>
          Which warehouses hold sellable stock. The {FILE_NAMES.PG} is read by its Whs Code and the {FILE_NAMES.PDG} by
          its Location, and each row's stock is sellable or not as its warehouse is here. A warehouse not on the list
          counts as non-sellable, and the plan names it so you can add it.
        </p>
      </div>

      {loadError && (
        <div className="alert error" role="alert">
          {loadError}
        </div>
      )}

      <section className="panel st-panel wh-panel" aria-label="Warehouse list">
        {!rows ? (
          !loadError && <p className="st-empty muted">Loading warehouses…</p>
        ) : (
          <>
            <div className="st-toolbar">
              <div role="group" aria-label="File" className="st-filters">
                {(['all', 'PG', 'PDG'] as const).map((f) => (
                  <button key={f} type="button" className="st-filter" aria-pressed={file === f} onClick={() => setFile(f)}>
                    {f === 'all' ? 'All' : f} <span className="st-filter-count">{counts[f]}</span>
                  </button>
                ))}
              </div>
              <label className="wh-search">
                <Icon name="search" size={14} />
                <span className="visually-hidden">Find a warehouse</span>
                <input type="search" placeholder="Find a warehouse" value={search} onChange={(e) => setSearch(e.target.value)} />
              </label>
              <div className="st-file">
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setAdding({ source: file === 'PDG' ? 'PDG' : 'PG', name: '', sellable: true })
                    setEditing(null)
                    setStatus(null)
                    setError(null)
                  }}
                  disabled={busy || !!adding || !!review}
                >
                  <Icon name="plus" size={14} />
                  Add warehouse
                </button>
                <a className="btn" href={WAREHOUSES_EXPORT_URL} download>
                  <Icon name="download" size={14} />
                  Export
                </a>
                <button type="button" className="btn" onClick={() => fileInput.current?.click()} disabled={reading || busy}>
                  <Icon name="upload" size={14} />
                  {reading ? 'Reading…' : 'Import'}
                </button>
                <input
                  ref={fileInput}
                  type="file"
                  accept=".xlsx"
                  hidden
                  aria-label="Warehouse list Excel file"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void onFile(f)
                  }}
                />
                <span className="st-file-links">
                  <a href={WAREHOUSES_TEMPLATE_URL} download>
                    Template
                  </a>
                  {' · '}
                  <a href={WAREHOUSES_SAMPLE_URL} download aria-label="Warehouse list sample">
                    Sample
                  </a>
                </span>
              </div>
            </div>

            {review && (
              <section className="wh-review" aria-label={`Changes from ${review.file}`}>
                <p>
                  <strong>{review.file}</strong>: {review.added.length} new and {review.changed.length} changed
                  {review.same > 0 ? ` (${plural(review.same, 'warehouse', 'warehouses')} already as the file says)` : ''}.
                  Check them, then save. Warehouses not in the file stay as they are.
                </p>
                <ul>
                  {[...review.added.map((w) => ({ w, isNew: true })), ...review.changed.map((w) => ({ w, isNew: false }))].map(
                    ({ w, isNew }) => (
                      <li key={rowKey(w)}>
                        <span className="wh-file-tag">{w.source}</span>
                        <span className="wh-name">{w.name}</span>
                        <span className="muted">{isNew ? 'new:' : 'becomes'}</span>
                        <StockWord sellable={w.sellable} />
                      </li>
                    ),
                  )}
                </ul>
                <div className="st-row-buttons">
                  <button type="button" className="btn" onClick={() => setReview(null)} disabled={busy}>
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn st-row-save"
                    disabled={busy}
                    onClick={() =>
                      void save(
                        [...review.added, ...review.changed],
                        `Saved ${plural(review.added.length + review.changed.length, 'warehouse', 'warehouses')} from ${review.file}.`,
                      )
                    }
                  >
                    {`Save ${plural(review.added.length + review.changed.length, 'change', 'changes')}`}
                  </button>
                </div>
              </section>
            )}

            {(status || error) && (
              <p className={error ? 'st-file-note st-file-note-error' : 'st-file-note'} role={error ? 'alert' : 'status'}>
                {error ?? status}
              </p>
            )}

            <div className="st-table-wrap">
              <table className="st-table wh-table">
                <thead>
                  <tr>
                    <th scope="col">File</th>
                    <th scope="col">Warehouse</th>
                    <th scope="col">Stock</th>
                    <th scope="col">
                      <span className="visually-hidden">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {adding && (
                    <tr className="st-row-open">
                      <td>
                        <label className="visually-hidden" htmlFor="wh-new-file">
                          File of the new warehouse
                        </label>
                        <select
                          id="wh-new-file"
                          className="st-select"
                          value={adding.source}
                          onChange={(e) => setAdding({ ...adding, source: e.target.value as StockSource })}
                        >
                          <option value="PG">PG</option>
                          <option value="PDG">PDG</option>
                        </select>
                      </td>
                      <td>
                        <label className="visually-hidden" htmlFor="wh-new-name">
                          New warehouse
                        </label>
                        <input
                          id="wh-new-name"
                          className={`st-input wh-name-input${adding.name && addProblem ? ' is-invalid' : ''}`}
                          placeholder={adding.source === 'PG' ? 'Whs Code, e.g. DC-YGN01' : 'Location, e.g. Event Warehouse - Yangon'}
                          value={adding.name}
                          aria-invalid={!!adding.name && !!addProblem}
                          aria-describedby={adding.name && addProblem ? 'wh-new-hint' : undefined}
                          onChange={(e) => setAdding({ ...adding, name: e.target.value })}
                          autoFocus
                        />
                        {adding.name && addProblem && (
                          <span id="wh-new-hint" className="st-hint is-invalid">
                            {addProblem}
                          </span>
                        )}
                      </td>
                      <td>
                        <StockSelect
                          id="wh-new-stock"
                          labelText="Stock in the new warehouse"
                          value={adding.sellable}
                          onChange={(sellable) => setAdding({ ...adding, sellable })}
                        />
                      </td>
                      <td className="st-actions">
                        <span className="st-row-buttons">
                          <button
                            type="button"
                            className="btn st-row-save"
                            disabled={busy || !!addProblem}
                            onClick={() => {
                              const w = { ...adding, name: cleanName(adding.name) }
                              void save([w], `Added ${label(w)} as ${w.sellable ? 'sellable' : 'non-sellable'}.`)
                            }}
                          >
                            Add
                          </button>
                          <button type="button" className="btn" onClick={() => setAdding(null)} disabled={busy}>
                            Cancel
                          </button>
                        </span>
                      </td>
                    </tr>
                  )}
                  {shown.length === 0 && (
                    <tr>
                      <td colSpan={4} className="st-no-match muted">
                        {rows.length === 0 ? 'No warehouses yet. Add one, or import a list.' : 'No warehouses match.'}
                      </td>
                    </tr>
                  )}
                  {shown.map((w) => {
                    const key = rowKey(w)
                    const open = editing && editing.source === w.source && editing.name === w.name ? editing : null
                    return (
                      <tr key={key} className={open ? 'st-row-open' : undefined}>
                        <td>
                          <span className="wh-file-tag" title={FILE_NAMES[w.source]}>
                            {w.source}
                          </span>
                        </td>
                        <th scope="row" className="wh-name">
                          {w.name}
                        </th>
                        <td>
                          {open ? (
                            <StockSelect
                              id={`wh-stock-${shown.indexOf(w)}`}
                              labelText={`Stock in ${label(w)}`}
                              value={open.sellable}
                              onChange={(sellable) => setEditing({ ...open, sellable })}
                            />
                          ) : (
                            <StockWord sellable={w.sellable} />
                          )}
                        </td>
                        <td className="st-actions">
                          {open ? (
                            <span className="st-row-buttons">
                              <button
                                type="button"
                                className="btn st-row-save"
                                disabled={busy}
                                aria-label={`Save ${label(w)}`}
                                onClick={() =>
                                  open.sellable === w.sellable
                                    ? setEditing(null)
                                    : void save(
                                        [{ source: w.source, name: w.name, sellable: open.sellable }],
                                        `Saved ${label(w)} as ${open.sellable ? 'sellable' : 'non-sellable'}.`,
                                      )
                                }
                              >
                                <Icon name="check" size={14} />
                                Save
                              </button>
                              <button type="button" className="btn" onClick={() => setEditing(null)} disabled={busy}>
                                Cancel
                              </button>
                            </span>
                          ) : confirmDelete === key ? (
                            <span className="st-confirm" role="group" aria-label={`Delete ${label(w)}?`}>
                              <span className="st-confirm-text">Delete? Its stock will count as non-sellable.</span>
                              <span className="st-row-buttons">
                                <button type="button" className="btn" onClick={() => setConfirmDelete(null)} disabled={busy}>
                                  Keep
                                </button>
                                <button
                                  type="button"
                                  className="btn st-delete-yes"
                                  onClick={() => void remove(w)}
                                  disabled={busy}
                                  aria-label={`Yes, delete ${label(w)}`}
                                >
                                  Delete
                                </button>
                              </span>
                            </span>
                          ) : (
                            <span className="st-row-buttons">
                              <button
                                type="button"
                                className="btn"
                                onClick={() => {
                                  setEditing({ ...w })
                                  setConfirmDelete(null)
                                  setStatus(null)
                                  setError(null)
                                }}
                                disabled={busy || !!review}
                                aria-label={`Edit ${label(w)}`}
                              >
                                <Icon name="edit" size={14} />
                                Edit
                              </button>
                              <button
                                type="button"
                                className="btn st-delete"
                                onClick={() => {
                                  setConfirmDelete(key)
                                  setStatus(null)
                                  setError(null)
                                }}
                                disabled={busy || !!review}
                                aria-label={`Delete ${label(w)}`}
                              >
                                <Icon name="trash" size={14} />
                              </button>
                            </span>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </>
  )
}
