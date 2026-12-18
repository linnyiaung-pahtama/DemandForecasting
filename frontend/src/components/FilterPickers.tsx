import { useId, useState } from 'react'
import Icon from './Icon'
import SelectAllButtons from './SelectAllButtons'
import { busLabel, principalsLabel, skusLabel, type BuChoice, type SkuChoice } from '../lib/planView'
import { usePopover } from '../lib/usePopover'
import '../styles/pickers.css'

// The Principal, SKU and BU filters of the plan page, also used on SKU settings.

const ROWS_NOTE = 'Numbers are rows in this run.'


/**
 * BU filter, like the principal and SKU ones: a button that opens a checklist of BUs (PG, PDG, and No BU when some
 * SKUs have none). Ticking none shows every BU; a PG + PDG SKU shows under either.
 */
export function BuFilter({
  choices,
  picked,
  onChange,
  countNote = ROWS_NOTE,
}: {
  choices: BuChoice[]
  picked: string[]
  onChange: (picked: string[]) => void
  countNote?: string
}) {
  const { open, setOpen, wrapRef, buttonRef, popRef } = usePopover()
  const id = useId()
  const pickedSet = new Set(picked)

  // Keep the picked BUs in list order.
  function set(next: Set<string>) {
    onChange(choices.filter((c) => next.has(c.key)).map((c) => c.key))
  }

  function toggle(key: string, on: boolean) {
    const next = new Set(pickedSet)
    if (on) next.add(key)
    else next.delete(key)
    set(next)
  }

  return (
    <div className="op-pop-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={picked.length > 0 ? 'op-picker-on' : undefined}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="muted">BU</span> {busLabel(picked)}
        <Icon name="chevronDown" size={14} />
      </button>
      <div ref={popRef} id={id} className="op-pop op-principals op-bus" hidden={!open}>
        <div className="op-principals-actions">
          <SelectAllButtons
            shown={choices.length}
            selected={choices.filter((c) => pickedSet.has(c.key)).length}
            onSelect={() => set(new Set(choices.map((c) => c.key)))}
            onDeselect={() => onChange([])}
          />
        </div>
        <fieldset className="op-principals-list">
          <legend className="visually-hidden">BUs to show</legend>
          {choices.map((c) => (
            <label key={c.key}>
              <input type="checkbox" checked={pickedSet.has(c.key)} onChange={(e) => toggle(c.key, e.target.checked)} />
              <span className="op-principals-name">{c.label}</span>
              <span className="op-principals-count">{c.rows}</span>
            </label>
          ))}
        </fieldset>
        <p className="op-principals-note">
          {picked.length === 0 ? 'None ticked: every BU is shown.' : `${picked.length} ticked.`} {countNote}
        </p>
      </div>
    </div>
  )
}

/**
 * Principal filter: a button that opens a checklist of principals (with a search box for long lists). Ticking
 * none shows every principal; the table keeps its grouping by principal either way.
 */
export function PrincipalFilter({
  principals,
  rowCounts,
  picked,
  onChange,
  countNote = ROWS_NOTE,
}: {
  principals: string[]
  rowCounts: Map<string, number>
  picked: string[]
  onChange: (picked: string[]) => void
  countNote?: string
}) {
  const { open, setOpen, wrapRef, buttonRef, popRef } = usePopover()
  const [query, setQuery] = useState('')
  const id = useId()
  const pickedSet = new Set(picked)
  const needle = query.trim().toLowerCase()
  const listed = needle === '' ? principals : principals.filter((p) => p.toLowerCase().includes(needle))

  function toggle(name: string, on: boolean) {
    const next = new Set(pickedSet)
    if (on) next.add(name)
    else next.delete(name)
    onChange(principals.filter((p) => next.has(p)))
  }

  function pickListed() {
    const next = new Set([...pickedSet, ...listed])
    onChange(principals.filter((p) => next.has(p)))
  }

  return (
    <div className="op-pop-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={picked.length > 0 ? 'op-picker-on' : undefined}
        aria-expanded={open}
        aria-controls={id}
        title={picked.length > 1 ? picked.join(', ') : undefined}
        onClick={() => setOpen(!open)}
      >
        <span className="muted">Principal</span> {principalsLabel(picked)}
        <Icon name="chevronDown" size={14} />
      </button>
      <div ref={popRef} id={id} className="op-pop op-principals" hidden={!open}>
        <label className="search op-principals-search">
          <span className="visually-hidden">Find a principal</span>
          <Icon name="search" color="var(--muted)" />
          <input type="text" placeholder="Find a principal" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <div className="op-principals-actions">
          <SelectAllButtons
            shown={listed.length}
            selected={listed.filter((p) => pickedSet.has(p)).length}
            searching={needle !== ''}
            onSelect={pickListed}
            onDeselect={() => onChange(picked.filter((p) => !listed.includes(p)))}
          />
        </div>
        <fieldset className="op-principals-list">
          <legend className="visually-hidden">Principals to show</legend>
          {listed.map((p) => (
            <label key={p}>
              <input type="checkbox" checked={pickedSet.has(p)} onChange={(e) => toggle(p, e.target.checked)} />
              <span className="op-principals-name">{p}</span>
              <span className="op-principals-count">{rowCounts.get(p) ?? 0}</span>
            </label>
          ))}
          {listed.length === 0 && <p className="muted op-principals-none">No principal matches “{query.trim()}”.</p>}
        </fieldset>
        <p className="op-principals-note">
          {picked.length === 0 ? 'None ticked: every principal is shown.' : `${picked.length} ticked.`} {countNote}
        </p>
      </div>
    </div>
  )
}

/**
 * SKU filter, like the principal one: a button that opens a checklist of SKUs (description and SAP code), with a
 * search box that matches either. Ticking none shows every SKU; a ticked SKU shows its rows in both regions.
 */
export function SkuFilter({
  choices,
  picked,
  onChange,
  narrowed,
  countNote = ROWS_NOTE,
}: {
  choices: SkuChoice[]
  picked: string[]
  onChange: (picked: string[]) => void
  narrowed: boolean // only the picked principals' SKUs are listed
  countNote?: string
}) {
  const { open, setOpen, wrapRef, buttonRef, popRef } = usePopover()
  const [query, setQuery] = useState('')
  const id = useId()
  const pickedSet = new Set(picked)
  const needle = query.trim().toLowerCase()
  const listed =
    needle === ''
      ? choices
      : choices.filter((c) => c.code.toLowerCase().includes(needle) || c.description.toLowerCase().includes(needle))

  // Keep the picked codes in list order.
  function set(next: Set<string>) {
    onChange(choices.filter((c) => next.has(c.code)).map((c) => c.code))
  }

  function toggle(code: string, on: boolean) {
    const next = new Set(pickedSet)
    if (on) next.add(code)
    else next.delete(code)
    set(next)
  }

  return (
    <div className="op-pop-wrap" ref={wrapRef}>
      <button
        ref={buttonRef}
        type="button"
        className={picked.length > 0 ? 'op-picker-on' : undefined}
        aria-expanded={open}
        aria-controls={id}
        title={picked.length === 1 ? choices.find((c) => c.code === picked[0])?.description : undefined}
        onClick={() => setOpen(!open)}
      >
        <span className="muted">SKU</span> {skusLabel(picked)}
        <Icon name="chevronDown" size={14} />
      </button>
      <div ref={popRef} id={id} className="op-pop op-principals op-skus" hidden={!open}>
        <label className="search op-principals-search">
          <span className="visually-hidden">Find a SKU</span>
          <Icon name="search" color="var(--muted)" />
          <input
            type="text"
            placeholder="Find a SAP code or description"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <div className="op-principals-actions">
          <SelectAllButtons
            shown={listed.length}
            selected={listed.filter((c) => pickedSet.has(c.code)).length}
            searching={needle !== ''}
            onSelect={() => set(new Set([...pickedSet, ...listed.map((c) => c.code)]))}
            onDeselect={() => {
              const off = new Set(listed.map((c) => c.code))
              set(new Set(picked.filter((code) => !off.has(code))))
            }}
          />
        </div>
        <fieldset className="op-principals-list">
          <legend className="visually-hidden">SKUs to show</legend>
          {listed.map((c) => (
            <label key={c.code} title={c.supplier}>
              <input type="checkbox" checked={pickedSet.has(c.code)} onChange={(e) => toggle(c.code, e.target.checked)} />
              <span className="op-skus-code">{c.code}</span>
              <span className="op-principals-name" title={c.description}>
                {c.description}
              </span>
              <span className="op-principals-count">{c.rows}</span>
            </label>
          ))}
          {listed.length === 0 && <p className="muted op-principals-none">No SKU matches “{query.trim()}”.</p>}
        </fieldset>
        <p className="op-principals-note">
          {picked.length === 0 ? 'None ticked: every SKU is shown.' : `${picked.length} ticked.`}
          {narrowed ? ' Only the picked principals’ SKUs are listed.' : ''} {countNote}
        </p>
      </div>
    </div>
  )
}
