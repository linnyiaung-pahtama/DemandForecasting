import { useMemo, useState } from 'react'
import { groupByPrincipal, matchesSku, toggleCodes } from '../lib/skuSelection'
import type { SkuOption } from '../types'

/** A checkbox that can show "some ticked" (a principal with only part of its SKUs in the plan). */
function GroupBox({ checked, mixed, label, onChange, disabled }: {
  checked: boolean
  mixed: boolean
  label: string
  onChange: (keep: boolean) => void
  disabled: boolean
}) {
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={checked}
      disabled={disabled}
      ref={(el) => {
        if (el) el.indeterminate = mixed
      }}
      onChange={(e) => onChange(e.target.checked)}
    />
  )
}

/**
 * The New plan page's SKU step: every SKU from the files, grouped by principal, all ticked. Unticking leaves a SKU
 * out of the plan; a principal's box ticks or unticks all its SKUs that match the search.
 */
export default function SkuPicker({ skus, leftOut, onChange, disabled }: {
  skus: SkuOption[]
  leftOut: Set<string>
  onChange: (leftOut: Set<string>) => void
  disabled: boolean
}) {
  const [query, setQuery] = useState('')
  // The principals opened to show their SKUs; all folded at first. A search opens every principal with a match.
  const [open, setOpen] = useState<Set<string>>(new Set())
  const groups = useMemo(() => groupByPrincipal(skus), [skus])
  const shown = groups
    .map((g) => ({ ...g, skus: g.skus.filter((s) => matchesSku(s, query)) }))
    .filter((g) => g.skus.length > 0)
  const shownCodes = shown.flatMap((g) => g.skus.map((s) => s.sap_code))
  const inPlan = skus.length - leftOut.size
  const searching = query.trim() !== ''

  return (
    <div className="np-skus">
      <div className="np-skus-bar">
        <label className="np-skus-search">
          <span className="visually-hidden">Search SKUs</span>
          <input
            type="search"
            placeholder="Search by SAP code, description or principal"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={disabled}
          />
        </label>
        <span className="np-skus-count" aria-live="polite">
          {inPlan === skus.length ? `All ${skus.length} SKUs in the plan` : `${inPlan} of ${skus.length} SKUs in the plan`}
        </span>
        <button
          type="button"
          className="link-button"
          disabled={disabled || shownCodes.every((c) => !leftOut.has(c))}
          onClick={() => onChange(toggleCodes(leftOut, shownCodes, true))}
        >
          {searching ? 'Tick shown' : 'Tick all'}
        </button>
        <button
          type="button"
          className="link-button"
          disabled={disabled || shownCodes.every((c) => leftOut.has(c))}
          onClick={() => onChange(toggleCodes(leftOut, shownCodes, false))}
        >
          {searching ? 'Untick shown' : 'Untick all'}
        </button>
      </div>
      {shown.length === 0 ? (
        <p className="np-intro">No SKU matches “{query.trim()}”.</p>
      ) : (
        <div className="np-skus-list">
          {shown.map((g) => {
            const codes = g.skus.map((s) => s.sap_code)
            const out = codes.filter((c) => leftOut.has(c)).length
            const expanded = searching || open.has(g.supplier)
            return (
              <fieldset key={g.supplier} className="np-skus-group">
                <legend>
                  {!searching && (
                    <button
                      type="button"
                      className="np-skus-toggle"
                      aria-expanded={expanded}
                      aria-label={`${expanded ? 'Hide' : 'Show'} ${g.supplier} SKUs`}
                      onClick={() =>
                        setOpen((prev) => {
                          const next = new Set(prev)
                          if (next.has(g.supplier)) next.delete(g.supplier)
                          else next.add(g.supplier)
                          return next
                        })
                      }
                    >
                      <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
                    </button>
                  )}
                  <label>
                    <GroupBox
                      checked={out === 0}
                      mixed={out > 0 && out < codes.length}
                      label={`${g.supplier}: all shown SKUs`}
                      disabled={disabled}
                      onChange={(keep) => onChange(toggleCodes(leftOut, codes, keep))}
                    />
                    <strong>{g.supplier}</strong>
                    <span className="np-skus-n">
                      {out === 0 ? codes.length : `${codes.length - out} of ${codes.length}`}
                    </span>
                  </label>
                </legend>
                {expanded && g.skus.map((s) => (
                  <label key={s.sap_code} className={`np-skus-row${leftOut.has(s.sap_code) ? ' out' : ''}`}>
                    <input
                      type="checkbox"
                      checked={!leftOut.has(s.sap_code)}
                      disabled={disabled}
                      onChange={(e) => onChange(toggleCodes(leftOut, [s.sap_code], e.target.checked))}
                    />
                    <span className="mono">{s.sap_code}</span>
                    <span>{s.description}</span>
                  </label>
                ))}
              </fieldset>
            )
          })}
        </div>
      )}
    </div>
  )
}
