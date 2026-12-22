import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { errorText } from '../api'
import { parseActual, type ActualRegion } from '../lib/actuals'
import { fmtQty } from '../lib/format'
import type { City } from '../types'
import '../styles/edits.css'

interface Props {
  label: string // the week, "Dec W1"
  regions: ActualRegion[] // one, or both when the row adds the regions together
  /** Saves the changed regions' actuals (null clears one); throws to show its message. */
  onSave: (changes: { city: City; cartons: number | null }[]) => Promise<void>
}

const BAD = 'Type the cartons sold, 0 or more, with up to 2 decimals (leave it empty to remove the actual).'

const text = (v: number | null) => (v === null ? '' : String(v))

/**
 * A week's actual sales in cartons, typed where the plan shows what the week sells. One region: the cell is an input
 * (Enter or leaving it saves a change, Escape puts the saved value back). Both regions: a button showing the total
 * that opens a small form with a field per region, saved together.
 */
export default function ActualCell({ label, regions, onSave }: Props) {
  return regions.length === 1 ? (
    <OneRegion label={label} region={regions[0]} onSave={onSave} />
  ) : (
    <BothRegions label={label} regions={regions} onSave={onSave} />
  )
}

/** The forecast as text a planner can edit (cartons, up to 2 decimals, no thousands separator). */
const forecastText = (f: number) => String(Math.round(f * 100) / 100)

/** "Saved" shows this long after a save, with the box flashing once. */
const SAVED_MS = 2500

/** Shows "Saved" for a moment after each save. */
function useSavedFlash(): [boolean, () => void, () => void] {
  const [saved, setSaved] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const show = () => {
    clearTimeout(timer.current)
    setSaved(true)
    timer.current = setTimeout(() => setSaved(false), SAVED_MS)
  }
  const hide = () => {
    clearTimeout(timer.current)
    setSaved(false)
  }
  return [saved, show, hide]
}

/** Under a box holding an actual: says so, with the week's forecast to compare. */
function ActualTag({ forecast }: { forecast: number }) {
  return (
    <span className="ac-tag" title={`Actual typed; the forecast for this week was ${fmtQty(forecast)} ctn`}>
      <span>actual</span>
      <span className="ac-tag-fcst">fcst {fmtQty(forecast)}</span>
    </span>
  )
}

function Status({ busy, saved }: { busy: boolean; saved: boolean }) {
  if (!busy && !saved) return null
  return (
    <span className={`ac-status${busy ? '' : ' ac-status-done'}`} role="status">
      {busy ? 'Saving…' : '✓ Saved'}
    </span>
  )
}

function OneRegion({ label, region, onSave }: { label: string; region: ActualRegion; onSave: Props['onSave'] }) {
  const [typed, setTyped] = useState(text(region.value))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, showSaved, hideSaved] = useSavedFlash()
  const input = useRef<HTMLInputElement>(null)
  // The forecast filled into an empty box on focus, while it is still untouched: leaving it then saves nothing.
  const filled = useRef<string | null>(null)
  const selectAll = useRef(false)
  // A save from the server replaces the value: show it.
  useEffect(() => setTyped(text(region.value)), [region.value])
  useLayoutEffect(() => {
    if (selectAll.current) {
      selectAll.current = false
      input.current?.select()
    }
  })

  function onFocus() {
    if (busy) return
    if (region.value === null && typed === '') {
      const f = forecastText(region.forecast)
      filled.current = f
      setTyped(f)
    }
    selectAll.current = true // typing replaces what's there; Backspace clears it
    input.current?.select()
  }

  async function commit(explicit: boolean) {
    if (busy) return
    if (!explicit && filled.current !== null && typed === filled.current) {
      filled.current = null
      setTyped(text(region.value)) // the forecast was only a starting point: leaving it untouched changes nothing
      return
    }
    filled.current = null
    const parsed = parseActual(typed)
    if (parsed === 'invalid') {
      setError(BAD)
      return
    }
    if (parsed === region.value) {
      setError(null)
      return
    }
    setBusy(true)
    hideSaved()
    try {
      await onSave([{ city: region.city, cartons: parsed }])
      setError(null)
      showSaved()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      void commit(true)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      filled.current = null
      setTyped(text(region.value))
      setError(null)
    }
  }

  return (
    <span className="ac" onClick={(e) => e.stopPropagation()}>
      <input
        ref={input}
        type="text"
        inputMode="decimal"
        className={`ac-input${region.value !== null ? ' ac-has' : ''}${error ? ' ac-bad' : ''}${saved ? ' ac-saved' : ''}`}
        aria-label={`Actual sales in ${label}, ${region.label}, cartons`}
        aria-invalid={error ? true : undefined}
        placeholder={fmtQty(region.forecast)}
        title={`Forecast ${fmtQty(region.forecast)} ctn. Click and type what was really sold (cartons), then Enter; empty removes it.`}
        value={typed}
        readOnly={busy} // not disabled: that drops focus, so Escape would miss it and the blur would save again
        aria-busy={busy || undefined}
        onFocus={onFocus}
        onChange={(e) => {
          filled.current = null
          hideSaved()
          setTyped(e.target.value)
        }}
        onKeyDown={onKeyDown}
        onBlur={() => void commit(false)}
      />
      {region.value !== null && !busy && !saved && <ActualTag forecast={region.forecast} />}
      <Status busy={busy} saved={saved} />
      {error && (
        <span className="ac-error" role="alert">
          {error}
        </span>
      )}
    </span>
  )
}

function BothRegions({ label, regions, onSave }: { label: string; regions: ActualRegion[]; onSave: Props['onSave'] }) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState(() => regions.map((r) => text(r.value)))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, showSaved, hideSaved] = useSavedFlash()
  const first = useRef<HTMLInputElement>(null)
  // Per field, the forecast filled in on focus while it is untouched: it isn't saved (Tab passes through fields).
  const filled = useRef<(string | null)[]>(regions.map(() => null))
  const anyActual = regions.some((r) => r.value !== null)
  const total = regions.reduce((s, r) => s + (r.value ?? r.forecast), 0)

  useEffect(() => {
    if (open) first.current?.focus()
  }, [open])

  function show() {
    setTyped(regions.map((r) => text(r.value)))
    filled.current = regions.map(() => null)
    setError(null)
    hideSaved()
    setOpen(true)
  }

  function fillOnFocus(i: number, el: HTMLInputElement) {
    if (regions[i].value === null && typed[i] === '') {
      const f = forecastText(regions[i].forecast)
      filled.current[i] = f
      const next = [...typed]
      next[i] = f
      setTyped(next)
      requestAnimationFrame(() => el.select())
    } else {
      el.select()
    }
  }

  async function save() {
    if (busy) return
    const parsed = typed.map((t, i) => (filled.current[i] !== null && t === filled.current[i] ? regions[i].value : parseActual(t)))
    if (parsed.includes('invalid')) {
      setError(BAD)
      return
    }
    const changes = regions.flatMap((r, i) =>
      parsed[i] === r.value ? [] : [{ city: r.city, cartons: parsed[i] as number | null }],
    )
    if (changes.length === 0) {
      setOpen(false)
      return
    }
    setBusy(true)
    try {
      await onSave(changes)
      setOpen(false)
      showSaved()
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="ac" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        className={`ac-button${anyActual ? ' ac-has' : ''}${saved ? ' ac-saved' : ''}`}
        aria-label={`Actual sales in ${label}, Yangon and Mandalay`}
        aria-expanded={open}
        title="Actual sales are kept per region: click to type Yangon and Mandalay"
        onClick={() => (open ? setOpen(false) : show())}
      >
        {fmtQty(total)}
      </button>
      {anyActual && !saved && <ActualTag forecast={regions.reduce((s, r) => s + r.forecast, 0)} />}
      {!open && <Status busy={false} saved={saved} />}
      {open && (
        <span
          className="ac-form"
          role="group"
          aria-label={`Actual sales in ${label}`}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              setOpen(false)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              void save()
            }
          }}
        >
          {regions.map((r, i) => (
            <label key={r.city} className="ac-field">
              <span>{r.label}</span>
              <input
                ref={i === 0 ? first : undefined}
                type="text"
                inputMode="decimal"
                className="ac-input"
                aria-label={r.label}
                placeholder={fmtQty(r.forecast)}
                value={typed[i]}
                onFocus={(e) => fillOnFocus(i, e.currentTarget)}
                onChange={(e) => {
                  filled.current[i] = null
                  const next = [...typed]
                  next[i] = e.target.value
                  setTyped(next)
                }}
              />
            </label>
          ))}
          {error && (
            <span className="ac-error" role="alert">
              {error}
            </span>
          )}
          <span className="ac-form-actions">
            <button type="button" className="btn primary" disabled={busy} onClick={() => void save()}>
              {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="btn" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </span>
        </span>
      )}
    </span>
  )
}
