import { useId, useMemo } from 'react'
import { commitCode, type CommitLine } from '../lib/commits'
import type { City, SkuOption } from '../types'
import Icon from './Icon'
import '../styles/commits-editor.css'

interface Props {
  lines: CommitLine[]
  onChange: (lines: CommitLine[]) => void
  skus: SkuOption[] // the SKUs a commit can be for (the plan's Sales Forecast SKUs)
  weeks: { monday: string; label: string }[] // the arrival weeks offered
  disabled?: boolean
  issue: string | null // what stops the lines being used, shown under them
}

/**
 * The commit lines editor (New plan, and Edit commits on a calculated plan): a grid of SAP code (picked from the SKUs,
 * its description below), cartons, estimated arrival week and region per line, with Add commit and a remove button.
 */
export default function CommitEditor({ lines, onChange, skus, weeks, disabled = false, issue }: Props) {
  const listId = useId()
  const issueId = useId()
  const skuByCode = useMemo(() => new Map(skus.map((s) => [s.sap_code, s])), [skus])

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
                    <option key={w.monday} value={w.monday}>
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
      <button
        type="button"
        className="ce-add"
        onClick={() => onChange([...lines, { sap_code: '', cartons: '', arrival_week: '', region: 'YGN' }])}
        disabled={disabled}
      >
        <Icon name="plus" size={15} />
        Add commit
      </button>
      {issue && (
        <p className="field-error ce-issue" id={issueId}>
          {issue}
        </p>
      )}
    </div>
  )
}
