import { useEffect, useId, useMemo, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { createRun, errorText, getSettings, inspectFiles } from '../api'
import CommitEditor from '../components/CommitEditor'
import Icon from '../components/Icon'
import { commitProblem, toCommits, type CommitLine } from '../lib/commits'
import SkuPicker from '../components/SkuPicker'
import { fmtDate, fmtDayMonth, fmtQty } from '../lib/format'
import { commitWeeks } from '../lib/mode'
import {
  blockedPrincipals,
  errorSlot,
  errorWithoutPrefix,
  filesNeeded,
  missingStock,
  monthRange,
  planDateNote,
  plural,
  SLOTS,
  slotFact,
  slotState,
  slotWarnings,
  splitInspectWarnings,
  sampleUrl,
  templateUrl,
  uploadFiles,
  type Files,
  type Slot,
  type SlotState,
} from '../lib/newPlan'
import { groupWarnings, type SourcedWarning, type WarningSource } from '../lib/warnings'
import type { InspectResponse, ParseWarning, SkuSettingView } from '../types'
import '../styles/newplan.css'

const NO_FILES: Files = { data: null, sales: null, pg: null, pdg: null, sit: null }

// The stock reports' names, for saying which one a plan is made from.
const STOCK_NAME = { pg: 'PG Expiry Check', pdg: 'PDG Stock List' } as const

/** A glass card with a small heading, an optional note under it and an optional item on the right. */
function Card({
  id,
  title,
  sub,
  optional = false,
  aside,
  className = '',
  children,
}: {
  id: string
  title: ReactNode
  sub?: ReactNode
  optional?: boolean
  aside?: ReactNode
  className?: string
  children: ReactNode
}) {
  const headingId = `np-${id}`
  return (
    <section className={`np-card ${className}`} aria-labelledby={headingId}>
      <div className="np-card-head">
        <div>
          <h2 id={headingId}>
            {title}
            {optional && <span className="np-optional">optional</span>}
          </h2>
          {sub && <p className="np-card-sub">{sub}</p>}
        </div>
        {aside}
      </div>
      {children}
    </section>
  )
}

const STATE_ICON: Record<SlotState, ReactNode> = {
  empty: <Icon name="file" />,
  waiting: <Icon name="file" />,
  reading: <Icon name="clock" />,
  read: <Icon name="check" size={16} />,
  warning: <Icon name="alert" />,
  error: <Icon name="close" />,
}

const STATE_WORD: Record<SlotState, string> = {
  empty: 'Not chosen',
  waiting: 'Chosen, not read yet',
  reading: 'Reading',
  read: 'Read',
  warning: 'Read with warnings',
  error: 'Could not be read',
}

/** One file slot: its state, the file name, what was read from it, and a Choose / Replace button (a file input). */
function FileSlot({
  slot,
  file,
  state,
  detail,
  warnings,
  error,
  disabled,
  optional = false,
  onFile,
}: {
  slot: Slot
  file: File | null
  optional?: boolean // the stock report not needed because the other one is chosen
  state: SlotState
  detail: string
  warnings: ParseWarning[]
  error: string | null
  disabled: boolean
  onFile: (file: File) => void
}) {
  const inputId = useId()
  const [dragging, setDragging] = useState(false)
  const template = templateUrl(slot.key)
  const sample = sampleUrl(slot.key)

  function onDragOver(e: DragEvent) {
    if (disabled || !e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    setDragging(true)
  }

  function onDrop(e: DragEvent) {
    setDragging(false)
    if (disabled) return
    const dropped = e.dataTransfer.files?.[0]
    if (!dropped) return
    e.preventDefault()
    onFile(dropped)
  }

  return (
    <div
      className={`np-slot ${state}${dragging ? ' dragging' : ''}`}
      onDragOver={onDragOver}
      onDragLeave={(e) => {
        // Moving onto a child of the row also fires dragleave on the row: only clear when leaving the row.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
      }}
      onDrop={onDrop}
    >
      <span className="np-slot-icon" aria-hidden="true">
        {STATE_ICON[state]}
      </span>
      <div className="np-slot-text">
        <div className="np-slot-name">
          <strong>{slot.label}</strong>
          {optional && <span className="np-optional">optional</span>}
          {file ? (
            <span className="mono np-file-name">{file.name}</span>
          ) : (
            <span className="np-no-file">No file chosen</span>
          )}
          <span className="visually-hidden">: {STATE_WORD[state]}</span>
        </div>
        {state === 'error' ? (
          <span className="np-slot-error" role="alert">
            {error}
          </span>
        ) : (
          <span className="np-slot-detail">{detail}</span>
        )}
        {state === 'warning' && warnings.length > 0 && (
          <span className="np-slot-warn">
            {warnings[0].message}
            {warnings.length > 1 && ` (and ${plural(warnings.length - 1, 'more warning')} under Warnings)`}
          </span>
        )}
      </div>
      <div className="np-slot-links">
        {/* The label covers the whole pad (see .np-choose::after), so a click anywhere opens the file dialog. */}
        <label className={`np-choose${disabled ? ' disabled' : ''}`} htmlFor={inputId}>
          <Icon name="upload" size={13} />
          {file ? 'Replace' : 'Choose file'}
          <span className="visually-hidden"> for {slot.label} (.xlsx)</span>
        </label>
        {template && (
          <a className="np-template" href={template} download>
            <Icon name="download" size={13} />
            Template
            <span className="visually-hidden"> for {slot.label}</span>
          </a>
        )}
        {sample && (
          <a className="np-template" href={sample} download>
            <Icon name="download" size={13} />
            Sample
            <span className="visually-hidden"> for {slot.label}</span>
          </a>
        )}
      </div>
      <input
        id={inputId}
        className="visually-hidden np-file-input"
        type="file"
        accept=".xlsx"
        onChange={(e) => {
          // Cancelling the file dialog keeps the file already chosen.
          const picked = e.target.files?.[0]
          if (picked) onFile(picked)
          e.target.value = ''
        }}
        disabled={disabled}
      />
    </div>
  )
}

type Check = 'ok' | 'warn' | 'todo' | 'error'

const CHECK_WORD: Record<Check, string> = { ok: 'Done', warn: 'Check', todo: 'To do', error: 'Fix' }

function CheckItem({ state, children }: { state: Check; children: ReactNode }) {
  return (
    <li className={`np-check ${state}`}>
      <span className="np-check-icon" aria-hidden="true">
        {state === 'ok' && <Icon name="check" size={14} />}
        {state === 'warn' && <span className="np-bang">!</span>}
        {state === 'error' && <Icon name="close" size={14} />}
      </span>
      <span>
        <span className="visually-hidden">{CHECK_WORD[state]}: </span>
        {children}
      </span>
    </li>
  )
}

/** Per-SKU warnings grouped by the file they came from, in the order the files are listed. */
function bySource(warnings: SourcedWarning[]): [WarningSource, SourcedWarning[]][] {
  const groups = new Map<WarningSource, SourcedWarning[]>()
  for (const w of warnings) groups.set(w.source, [...(groups.get(w.source) ?? []), w])
  return [...groups.entries()]
}

function Facts({ info }: { info: InspectResponse }) {
  const sit = info.stock.sit ?? null
  const facts: { label: string; value: string; sub: string }[] = [
    { label: 'SKUs', value: fmtQty(info.sku_count), sub: plural(info.supplier_count, 'principal') },
    {
      label: 'Actual months',
      value: monthRange(info.actual_months),
      sub: `${info.skus_with_sales} of ${info.sku_count} SKUs have actual sales`,
    },
    { label: 'Forecast months', value: monthRange(info.forecast_window), sub: 'Yangon + Mandalay' },
    {
      label: 'SKUs with stock',
      value: `${fmtQty(info.stock.skus_with_stock)} of ${fmtQty(info.sku_count)}`,
      sub: 'In the PG or PDG report',
    },
    {
      label: 'Sellable stock',
      value: `${fmtQty(info.stock.pg.sellable_cartons + info.stock.pdg.sellable_cartons)} cartons`,
      sub:
        info.stock.pg.uploaded === false
          ? 'PDG only · PG Expiry Check not uploaded'
          : info.stock.pdg.uploaded === false
            ? 'PG only · PDG Stock List not uploaded'
            : `PG ${fmtQty(info.stock.pg.sellable_cartons)} · PDG ${fmtQty(info.stock.pdg.sellable_cartons)}`,
    },
    sit === null || sit.skus_with_sit === 0
      ? { label: 'Stock in transit', value: 'None', sub: 'No stock in transit' }
      : {
          label: 'Stock in transit',
          value: `${fmtQty(sit.cartons)} cartons`,
          sub:
            plural(sit.skus_with_sit, 'SKU') +
            (sit.first_arrival && sit.last_arrival
              ? ` · ${fmtDayMonth(sit.first_arrival)} – ${fmtDayMonth(sit.last_arrival)}`
              : ''),
        },
  ]
  return (
    <dl className="np-facts">
      {facts.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd className="np-fact-value">{f.value}</dd>
          <dd className="np-fact-sub">{f.sub}</dd>
        </div>
      ))}
    </dl>
  )
}

export default function UploadPage() {
  const navigate = useNavigate()
  const [files, setFiles] = useState<Files>(NO_FILES)
  const [info, setInfo] = useState<InspectResponse | null>(null)
  const [planDate, setPlanDate] = useState('')
  const [inspecting, setInspecting] = useState(false)
  const [calculating, setCalculating] = useState(false)
  // What went wrong, and whether reading the files or calculating: a file the backend names shows it on its row.
  const [error, setError] = useState<{ text: string; from: 'inspect' | 'calculate' } | null>(null)
  // Commits: stock agreed with a principal that isn't in the Stock in Transit file yet (entered fresh each plan).
  const [commits, setCommits] = useState<CommitLine[]>([])
  // The SAP codes unticked in the SKU step, left out of the plan (every SKU is in by default, fresh each plan).
  const [leftOut, setLeftOut] = useState<Set<string>>(new Set())
  // The SKU settings, to tell which SKUs have no holding; null until loaded (or when they can't be).
  const [settings, setSettings] = useState<SkuSettingView[] | null>(null)

  const weeks = useMemo(
    () => (info && planDate ? commitWeeks(planDate, info.forecast_months) : []),
    [info, planDate],
  )
  const planSkus = useMemo(() => (info ? info.skus.filter((s) => !leftOut.has(s.sap_code)) : []), [info, leftOut])
  const commitIssue = info
    ? commitProblem(
        commits,
        new Set(info.skus.map((s) => s.sap_code)),
        new Set(weeks.map((w) => w.start)),
        leftOut,
      )
    : null

  // Inspect once enough files are chosen (one stock report will do) and whenever any changes. The cleanup flag drops a
  // response that arrives after the files have changed again.
  useEffect(() => {
    setInfo(null)
    setError(null)
    setLeftOut(new Set())
    const all = uploadFiles(files)
    if (!all) {
      setInspecting(false)
      return
    }
    let current = true
    setInspecting(true)
    inspectFiles(all)
      .then((result) => {
        if (!current) return
        setInfo(result)
        // With one stock report, the SKUs it doesn't cover (the other BU's) start unticked.
        setLeftOut(new Set(result.left_out_skus ?? []))
        setPlanDate(result.default_plan_date)
        setInspecting(false)
      })
      .catch((err) => {
        if (!current) return
        setError({ text: errorText(err), from: 'inspect' })
        setInspecting(false)
      })
    return () => {
      current = false
    }
  }, [files])

  // Load the SKU settings now and again when the window regains focus (Set holding opens in a new tab).
  useEffect(() => {
    let current = true
    const load = () =>
      getSettings()
        .then((s) => {
          if (current) setSettings(s)
        })
        .catch(() => {
          // Without settings the checklist leaves out the holding line; the plan itself is unaffected.
        })
    load()
    window.addEventListener('focus', load)
    return () => {
      current = false
      window.removeEventListener('focus', load)
    }
  }, [])

  async function onCalculate() {
    const all = uploadFiles(files)
    if (!all || !info || commitIssue || planSkus.length === 0) return
    setCalculating(true)
    setError(null)
    try {
      const run = await createRun(all, planDate || undefined, toCommits(commits), [...leftOut])
      navigate(`/runs/${run.id}`)
    } catch (err) {
      setError({ text: errorText(err), from: 'calculate' })
      setCalculating(false)
    }
  }

  const split = useMemo(() => (info ? splitInspectWarnings(info) : null), [info])
  const perSlot = split ? slotWarnings(split) : null
  const grouped = split ? groupWarnings(split.data, split.sales, split.stock, split.sit) : null
  const inspectError = error?.from === 'inspect' ? error.text : null
  const failedSlot = inspectError ? errorSlot(inspectError) : null
  const blocked = info && settings ? blockedPrincipals(planSkus, settings) : null
  const chosen = SLOTS.filter((s) => files[s.key] !== null).length
  const needed = filesNeeded(files)
  const skipped = missingStock(files) // the stock report left out, the other one being chosen
  const allChosen = uploadFiles(files) !== null
  const onlyStock = skipped === null ? null : STOCK_NAME[skipped === 'pg' ? 'pdg' : 'pg']
  const suggestedOut = info?.left_out_skus?.length ?? 0
  const canCalculate =
    info !== null && !calculating && planDate !== '' && commitIssue === null && planSkus.length > 0

  function slotDetail(slot: Slot, state: SlotState): string {
    if (info && (state === 'read' || state === 'warning')) return slotFact(slot.key, info)
    if (state === 'reading') return 'Reading…'
    if (state === 'waiting') {
      return allChosen
        ? 'Chosen. It is read again once the file with a problem is replaced.'
        : 'Chosen. Files are read once the others are chosen (one of the two stock reports will do).'
    }
    if (slot.key === skipped && onlyStock) {
      return `Not needed: the plan is made from the ${onlyStock} only, and SKUs it doesn't cover are left out. Add this file to plan both.`
    }
    if (slot.key === 'pg' || slot.key === 'pdg') return 'Choose or drop an .xlsx file. One of the two stock reports is enough.'
    return slot.key === 'data' ? 'Only its Data sheet is read.' : 'Choose or drop an .xlsx file.'
  }

  const fileLevel = grouped?.fileLevel ?? []
  const perSku = grouped?.perSku ?? []
  const warningCount = fileLevel.length + perSku.length
  // The ring fills as files are chosen and is full once they are read (four with one stock report, else five).
  const ringDone = info ? needed : Math.min(chosen, needed)
  const ringWord = info ? 'files read' : inspecting ? 'reading…' : 'files chosen'

  return (
    <>
      <div className="np-head">
        <div>
          <div className="np-eyebrow">New plan · step {info ? 2 : 1} of 2</div>
          <h1>Launch a planning cycle</h1>
          <p>
            Add this cycle&apos;s files (one of the two stock reports is enough), check what was read, then calculate. Nothing is saved until you click
            Calculate plan.
          </p>
        </div>
      </div>

      <section className="np-launch" aria-label="Input files">
        <div
          className="np-ring"
          style={{ '--p': ringDone / needed } as CSSProperties}
          role="img"
          aria-label={`${ringDone} of ${needed} ${ringWord}`}
        >
          <div aria-hidden="true">
            <b>
              {ringDone}/{needed}
            </b>
            <small>{ringWord}</small>
          </div>
        </div>
        <div className="np-slots">
          {SLOTS.map((slot) => {
            const state = slotState({
              hasFile: files[slot.key] !== null,
              inspecting,
              read: info !== null,
              failed: failedSlot === slot.key,
              warnings: perSlot?.[slot.key].length ?? 0,
            })
            return (
              <FileSlot
                key={slot.key}
                slot={slot}
                file={files[slot.key]}
                state={state}
                detail={slotDetail(slot, state)}
                warnings={perSlot?.[slot.key] ?? []}
                error={inspectError && failedSlot === slot.key ? errorWithoutPrefix(inspectError, slot.key) : null}
                disabled={calculating}
                optional={slot.key === skipped}
                onFile={(file) => setFiles((prev) => ({ ...prev, [slot.key]: file }))}
              />
            )
          })}
        </div>
        <span className="visually-hidden" aria-live="polite">
          {info ? `${needed} of ${needed} read` : inspecting ? 'Reading files…' : `${chosen} of ${needed} chosen`}
        </span>
      </section>
      {inspectError && failedSlot === null && (
        <div className="alert error" role="alert">
          {inspectError}
        </div>
      )}

      {info && (
        <>
          <div className="np-pair">
            <Card id="facts" title="What the files say" sub="Read from the Sales Forecast file and the other reports">
              <Facts info={info} />
            </Card>
            <Card id="date" title="Plan date" sub="Order dates and stock projections start here.">
              <div className="np-date-row">
                <label className="np-date">
                  <span className="visually-hidden">Plan date</span>
                  <input
                    type="date"
                    value={planDate}
                    min={info.min_plan_date}
                    max={info.max_plan_date}
                    onChange={(e) => setPlanDate(e.target.value)}
                    disabled={calculating}
                  />
                </label>
                <p className="np-date-note">{planDateNote(info)}</p>
              </div>
            </Card>
          </div>

          {warningCount === 0 ? (
            <Card id="warnings" title="Warnings" className="np-warn-card">
              <p className="np-not-yet">No warnings: every file was read cleanly.</p>
            </Card>
          ) : (
            <Card
              id="warnings"
              className="np-warn-card"
              title={
                <>
                  <Icon name="alert" size={16} /> {plural(warningCount, 'warning')}
                  <span className="np-title-note">None of these stop the plan</span>
                </>
              }
            >
              <div className="np-warnings">
                {fileLevel.length > 0 && (
                  <ul className="np-warning-rows">
                    {fileLevel.map(({ source, warning }, i) => (
                      <li key={i}>
                        <strong>{source}</strong>
                        <span>
                          {warning.column ? `${warning.column}: ` : ''}
                          {warning.message}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {perSku.length > 0 && (
                  <details className="np-sku-warnings">
                    <summary>
                      Show {perSku.length} SKU {perSku.length === 1 ? 'warning' : 'warnings'}, grouped by file
                    </summary>
                    {bySource(perSku).map(([source, rows]) => (
                      <div key={source} className="np-sku-group">
                        <h3>
                          {source} <span className="count-badge">{rows.length}</span>
                        </h3>
                        <div className="np-table-scroll">
                          <table>
                            <thead>
                              <tr>
                                <th scope="col">SAP code</th>
                                <th scope="col">Column</th>
                                <th scope="col">Warning</th>
                              </tr>
                            </thead>
                            <tbody>
                              {rows.map(({ warning }, i) => (
                                <tr key={i}>
                                  <td className="mono">{warning.sap_code}</td>
                                  <td>{warning.column ?? '—'}</td>
                                  <td>{warning.message}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}
                  </details>
                )}
              </div>
            </Card>
          )}

          <Card
            id="skus"
            title="SKUs"
            optional
            sub={
              suggestedOut > 0 && onlyStock ? (
                <>
                  The {plural(suggestedOut, 'SKU')} not in the {onlyStock}, whose principals aren&apos;t in it either,
                  start unticked: their stock isn&apos;t known without the other report. Tick one back to plan it with
                  no stock from that report.
                </>
              ) : (
                <>
                  Every SKU from the files is in the plan. Untick the ones to leave out: they won&apos;t be in the plan,
                  its totals or the Excel export.
                </>
              )
            }
          >
            <SkuPicker skus={info.skus} leftOut={leftOut} onChange={setLeftOut} disabled={calculating} />
          </Card>

          <Card
            id="commits"
            title={
              <>
                Commits <span className="np-count">{commits.length}</span>
              </>
            }
            optional
            sub={
              <>
                Stock already agreed with a principal that isn&apos;t in the Stock in Transit file yet. Each commit
                counts like stock in transit arriving on the first day of its week, in its region, so it isn&apos;t
                ordered again.
              </>
            }
          >
            <CommitEditor
              lines={commits}
              onChange={setCommits}
              skus={planSkus}
              weeks={weeks}
              disabled={calculating}
              issue={commitIssue}
            />
          </Card>
        </>
      )}

      <section className="np-calc" aria-labelledby="np-ready-title">
        <div className="np-calc-text">
          <h2 id="np-ready-title">{info ? 'Ready to calculate' : 'Waiting for the files'}</h2>
          <ul className="np-checklist">
            {info ? (
              <CheckItem state="ok">All {needed} files read</CheckItem>
            ) : inspecting ? (
              <CheckItem state="todo">Reading files…</CheckItem>
            ) : inspectError ? (
              <CheckItem state="error">
                {failedSlot
                  ? `The ${SLOTS.find((s) => s.key === failedSlot)?.label} file could not be read`
                  : 'The files could not be read'}
              </CheckItem>
            ) : (
              <CheckItem state="todo">
                {Math.min(chosen, needed)} of {needed} files chosen
              </CheckItem>
            )}

            {info && onlyStock && (
              <CheckItem state="warn">
                Stock from the {onlyStock} only
                {suggestedOut > 0 && <>: {plural(suggestedOut, 'SKU')} it doesn&apos;t cover start unticked under SKUs</>}
              </CheckItem>
            )}

            {!info ? (
              <CheckItem state="todo">Plan date, once the files are read</CheckItem>
            ) : planDate ? (
              <CheckItem state="ok">Plan date {fmtDate(planDate)}</CheckItem>
            ) : (
              <CheckItem state="error">Choose a plan date</CheckItem>
            )}

            {info &&
              (warningCount === 0 ? (
                <CheckItem state="ok">No warnings</CheckItem>
              ) : (
                <CheckItem state="warn">
                  {[
                    fileLevel.length > 0 ? plural(fileLevel.length, 'file warning') : null,
                    perSku.length > 0 ? plural(perSku.length, 'SKU warning') : null,
                  ]
                    .filter(Boolean)
                    .join(' and ')}{' '}
                  to glance at
                </CheckItem>
              ))}

            {blocked !== null &&
              (blocked.length === 0 ? (
                <CheckItem state="ok">Every SKU has a holding</CheckItem>
              ) : (
                <CheckItem state="warn">
                  {(() => {
                    const n = blocked.reduce((sum, b) => sum + b.skus, 0)
                    return (
                      <>
                        {plural(n, 'SKU has', 'SKUs have')} no holding{' '}
                        <span title={blocked.map((b) => `${b.supplier}: ${plural(b.skus, 'SKU')}`).join('\n')}>
                          (in {plural(blocked.length, 'principal')})
                        </span>
                        : {n === 1 ? 'it' : 'they'} won&apos;t be calculated.{' '}
                      </>
                    )
                  })()}
                  <Link to="/settings" target="_blank" rel="noopener" className="np-link">
                    Set holding
                    <span className="visually-hidden"> (opens in a new tab)</span>
                  </Link>
                </CheckItem>
              ))}

            {!info ? (
              <CheckItem state="todo">SKUs, once the files are read</CheckItem>
            ) : planSkus.length === 0 ? (
              <CheckItem state="error">Every SKU is unticked: tick at least one</CheckItem>
            ) : leftOut.size === 0 ? (
              <CheckItem state="ok">All {plural(info.skus.length, 'SKU')}</CheckItem>
            ) : (
              <CheckItem state="ok">
                {planSkus.length} of {plural(info.skus.length, 'SKU')} ({leftOut.size} left out)
              </CheckItem>
            )}

            {!info ? (
              <CheckItem state="todo">Commits (optional), once the files are read</CheckItem>
            ) : commitIssue ? (
              <CheckItem state="error">{commitIssue}</CheckItem>
            ) : (
              <CheckItem state="ok">{commits.length === 0 ? 'No commits (optional)' : plural(commits.length, 'commit')}</CheckItem>
            )}
          </ul>
          {error?.from === 'calculate' && (
            <div className="alert error" role="alert">
              {error.text}
            </div>
          )}
        </div>

        <div className="np-calc-action">
          <button
            type="button"
            className="primary np-calculate"
            onClick={onCalculate}
            disabled={!canCalculate}
            aria-busy={calculating}
          >
            <Icon name="calculator" size={17} />
            {calculating ? 'Calculating…' : 'Calculate plan'}
          </button>
          <p className="np-ready-note">Saved as a new plan you can reopen from Plans.</p>
        </div>
      </section>
    </>
  )
}
