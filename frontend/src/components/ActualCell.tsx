import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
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

function OneRegion({ label, region, onSave }: { label: string; region: ActualRegion; onSave: Props['onSave'] }) {
  const [typed, setTyped] = useState(text(region.value))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // A save from the server replaces the value: show it.
  useEffect(() => setTyped(text(region.value)), [region.value])

  async function commit() {
    if (busy) return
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
    try {
      await onSave([{ city: region.city, cartons: parsed }])
      setError(null)
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter') {
      e.preventDefault()
      void commit()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setTyped(text(region.value))
      setError(null)
    }
  }

  return (
    <span className="ac" onClick={(e) => e.stopPropagation()}>
      <input
        type="text"
        inputMode="decimal"
        className={`ac-input${region.value !== null ? ' ac-has' : ''}${error ? ' ac-bad' : ''}`}
        aria-label={`Actual sales in ${label}, ${region.label}, cartons`}
        aria-invalid={error ? true : undefined}
        placeholder={fmtQty(region.forecast)}
        title={`Forecast ${fmtQty(region.forecast)} ctn. Type what was really sold (cartons); empty removes it.`}
        value={typed}
        readOnly={busy} // not disabled: that drops focus, so Escape would miss it and the blur would save again
        aria-busy={busy || undefined}
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => void commit()}
      />
      {region.value !== null && <span className="ac-tag">actual</span>}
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
  const first = useRef<HTMLInputElement>(null)
  const anyActual = regions.some((r) => r.value !== null)
  const total = regions.reduce((s, r) => s + (r.value ?? r.forecast), 0)

  useEffect(() => {
    if (open) first.current?.focus()
  }, [open])

  function show() {
    setTyped(regions.map((r) => text(r.value)))
    setError(null)
    setOpen(true)
  }

  async function save() {
    const parsed = typed.map(parseActual)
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
        className={`ac-button${anyActual ? ' ac-has' : ''}`}
        aria-label={`Actual sales in ${label}, Yangon and Mandalay`}
        aria-expanded={open}
        title="Actual sales are kept per region: click to type Yangon and Mandalay"
        onClick={() => (open ? setOpen(false) : show())}
      >
        {fmtQty(total)}
      </button>
      {anyActual && <span className="ac-tag">actual</span>}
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
                onChange={(e) => {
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
