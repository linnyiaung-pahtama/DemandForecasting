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
 * (Enter or leaving it saves a change, Escape puts the saved value back). Both regions: the total, read-only.
 */
export default function ActualCell({ label, regions, onSave }: Props) {
  return regions.length === 1 ? (
    <OneRegion label={label} region={regions[0]} onSave={onSave} />
  ) : (
    <BothRegions label={label} regions={regions} />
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
  const [focused, setFocused] = useState(false)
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
    setFocused(true)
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

  function undo() {
    filled.current = null
    setTyped(text(region.value))
    setError(null)
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      void commit(true)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      undo()
    }
  }

  // While the box holds something other than the saved value, Save and Cancel show under it (as Enter and Escape do).
  const changing = focused && !busy && typed !== text(region.value)
  // Pressing a button mustn't take focus from the box: its blur would save (or drop the filled forecast) first.
  const keepFocus = (e: { preventDefault: () => void }) => e.preventDefault()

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
        title={`Forecast ${fmtQty(region.forecast)} ctn. Click and type what was really sold (cartons), then Save (or Enter); empty removes it.`}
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
        onBlur={() => {
          setFocused(false)
          void commit(false)
        }}
      />
      {changing && (
        <span className="ac-actions">
          <button
            type="button"
            tabIndex={-1} // Enter and Escape are the keyboard's way; tabbing out of the box saves a change
            className="ac-save"
            title="Save this week's actual (Enter)"
            onMouseDown={keepFocus}
            onClick={() => void commit(true)}
          >
            Save
          </button>
          <button
            type="button"
            tabIndex={-1}
            className="ac-cancel"
            aria-label="Cancel"
            title="Cancel: put the saved value back (Esc)"
            onMouseDown={keepFocus}
            onClick={undo}
          >
            ✕
          </button>
        </span>
      )}
      {region.value !== null && !busy && !saved && !changing && <span className="ac-tag">actual</span>}
      <Status busy={busy} saved={saved} />
      {error && (
        <span className="ac-error" role="alert">
          {error}
        </span>
      )}
    </span>
  )
}

/**
 * A row adding Yangon and Mandalay together: actuals are kept per region, so it can't take one. It shows the week's
 * total (each region's actual, or its forecast without one), read-only, and says where to type them.
 */
function BothRegions({ label, regions }: { label: string; regions: ActualRegion[] }) {
  const anyActual = regions.some((r) => r.value !== null)
  const total = regions.reduce((s, r) => s + (r.value ?? r.forecast), 0)
  return (
    <span
      className="ac ac-readonly"
      title={`${label}: ${regions.map((r) => `${r.label} ${fmtQty(r.value ?? r.forecast)}${r.value !== null ? ' (actual)' : ''}`).join(' + ')}. Actual sales are kept per region: pick Yangon or Mandalay to type them.`}
    >
      <span className="ac-total">{fmtQty(total)}</span>
      {anyActual && <span className="ac-tag">actual</span>}
    </span>
  )
}