import { useId, useMemo, useRef, useState } from 'react'
import { errorText, readCommitFile } from '../api'
import {
  addFromFile,
  commitCode,
  COMMITS_SAMPLE_URL,
  COMMITS_TEMPLATE_URL,
  type CommitLine,
} from '../lib/commits'
import { plural } from '../lib/newPlan'
import type { City, SkuOption } from '../types'
import Icon from './Icon'
import '../styles/commits-editor.css'

interface Props {
  lines: CommitLine[]
  onChange: (lines: CommitLine[]) => void
  skus: SkuOption[] // the SKUs a commit can be for (the plan's Sales Forecast SKUs)
  weeks: { start: string; label: string }[] // the arrival weeks offered, by their first day
  disabled?: boolean
  issue: string | null // what stops the lines being used, shown under them
}

/**
 * The commit lines editor (New plan, and Edit commits on a calculated plan): a grid of SAP code (picked from the SKUs,
 * its description below), cartons, estimated arrival week and region per line, with Add commit and a remove button.
 * Upload Excel adds the lines of a commits file (the Commits template) under them, to check before they're used.
 */
export default function CommitEditor({ lines, onChange, skus, weeks, disabled = false, issue }: Props) {
  const listId = useId()
  const issueId = useId()
  const skuByCode = useMemo(() => new Map(skus.map((s) => [s.sap_code, s])), [skus])
  const fileInput = useRef<HTMLInputElement>(null)
  const [reading, setReading] = useState(false)
  const [fileNote, setFileNote] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null)

  async function onFile(file: File) {
    setReading(true)
    setFileNote(null)
    try {
      const read = await readCommitFile(file)
      onChange(addFromFile(lines, read))
      setFileNote({ kind: 'ok', text: `Added ${plural(read.length, 'commit')} from ${file.name}. Check them before they're used.` })
    } catch (err) {
      setFileNote({ kind: 'error', text: errorText(err) })
    } finally {
      setReading(false)
      if (fileInput.current) fileInput.current.value = '' // the same file can be picked again
    }
  }

  function update(i: number, change: Partial<CommitLine>) {
    onChange(lines.map((c, j) => (j === i ? { ...c, ...change } : c)))
  }

  return (
    <div className="ce">
      <datalist id={listId}>
        {skus.map((s) => (
          <option key={s.sap_code} value={`${s.sap_code} — ${s.description} (${s.supplier})`} />
        ))}
      </datalist>
      {lines.length > 0 && (
        <div className="ce-grid">
          <div className="ce-row ce-head" aria-hidden="true">
            <span>SKU</span>
            <span className="ce-num">Cartons</span>
            <span>Arrival week</span>
            <span>Region</span>
            <span />
          </div>
          {lines.map((c, i) => {
            const picked = skuByCode.get(commitCode(c.sap_code))
            return (
              <div className="ce-row" key={i}>
                <div className="ce-sku">
                  <input
                    type="text"
                    className="mono"
                    list={listId}
                    aria-label={`SAP code for commit ${i + 1}`}
                    aria-describedby={issue ? issueId : undefined}
                    placeholder="Type a code or description"
                    value={c.sap_code}
                    onChange={(e) => {
                      // A pick from the list ("code — description (principal)") keeps just the code; the
                      // description shows on the line below.
                      const code = commitCode(e.target.value)
                      const value = e.target.value.includes('—') && skuByCode.has(code) ? code : e.target.value
                      update(i, { sap_code: value })
                    }}
                    disabled={disabled}
                  />
                  {picked && (
                    <span className="ce-desc" title={`${picked.description} (${picked.supplier})`}>
                      {picked.description} · {picked.supplier}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  className="ce-cartons"
                  inputMode="decimal"
                  placeholder="Cartons"
                  aria-label={`Cartons for commit ${i + 1}`}
                  value={c.cartons}
                  onChange={(e) => update(i, { cartons: e.target.value })}
                  disabled={disabled}
                />
                <select
                  aria-label={`Arrival week for commit ${i + 1}`}
                  value={c.arrival_week}
                  onChange={(e) => update(i, { arrival_week: e.target.value })}
                  disabled={disabled}
                >
                  <option value="">Choose week</option>
                  {weeks.map((w) => (
                    <option key={w.start} value={w.start}>
                      {w.label}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={`Region for commit ${i + 1}`}
                  value={c.region}
                  onChange={(e) => update(i, { region: e.target.value as City })}
                  disabled={disabled}
                >
                  <option value="YGN">Yangon</option>
                  <option value="MDY">Mandalay</option>
                </select>
                <button
                  type="button"
                  className="icon-button ce-remove"
                  aria-label={`Remove commit ${i + 1}`}
                  title="Remove commit"
                  onClick={() => onChange(lines.filter((_, j) => j !== i))}
                  disabled={disabled}
                >
                  <Icon name="trash" />
                </button>
              </div>
            )
          })}
        </div>
      )}
      <div className="ce-actions">
        <button
          type="button"
          className="ce-add"
          onClick={() => onChange([...lines, { sap_code: '', cartons: '', arrival_week: '', region: 'YGN' }])}
          disabled={disabled || reading}
        >
          <Icon name="plus" size={15} />
          Add commit
        </button>
        <button
          type="button"
          className="ce-add"
          onClick={() => fileInput.current?.click()}
          disabled={disabled || reading}
          title="Add the commits in an Excel file under these lines"
        >
          <Icon name="upload" size={15} />
          {reading ? 'Reading…' : 'Upload Excel'}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".xlsx"
          hidden
          aria-label="Commits Excel file"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void onFile(file)
          }}
        />
        <span className="ce-links">
          <a href={COMMITS_TEMPLATE_URL} download>
            Template
          </a>
          {' · '}
          <a href={COMMITS_SAMPLE_URL} download aria-label="Commits sample">
            Sample
          </a>
        </span>
      </div>
      {fileNote && (
        <p className={fileNote.kind === 'error' ? 'field-error ce-issue' : 'muted ce-file-note'} role={fileNote.kind === 'error' ? 'alert' : 'status'}>
          {fileNote.text}
        </p>
      )}
      {issue && (
        <p className="field-error ce-issue" id={issueId}>
          {issue}
        </p>
      )}
    </div>
  )
}
