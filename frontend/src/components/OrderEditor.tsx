import { useState } from 'react'
import { errorText } from '../api'
import { poQty } from '../lib/actuals'
import { fmtDate, fmtQty } from '../lib/format'
import type { OrderLine } from '../types'
import '../styles/edits.css'

interface Props {
  orders: OrderLine[] // the row's orders in the updated order plan
  moq: number
  /** Saves the changed orders (whole cartons); throws to show its message. */
  onSave: (changes: { date: string; qty: number }[]) => Promise<void>
}

const WHOLE = /^\d+$/

/**
 * A submitted plan's orders for one row, each quantity editable. Only orders whose quantity changed are saved; an
 * edited order shows what it was when submitted. The parent keys it by the orders, so a save starts it afresh.
 */
export default function OrderEditor({ orders, moq, onSave }: Props) {
  // An order worked out again from actual sales starts at its submitted quantity, the one POs use.
  const [qty, setQty] = useState(() => orders.map((o) => String(poQty(o))))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const changed = orders.flatMap((o, i) => (qty[i].trim() !== String(poQty(o)) ? [i] : []))
  const setAt = (i: number, value: string) => {
    const next = [...qty]
    next[i] = value
    setQty(next)
  }
  const belowMoq = changed.some((i) => WHOLE.test(qty[i].trim()) && Number(qty[i]) > 0 && Number(qty[i]) < moq)

  async function save() {
    if (changed.some((i) => !WHOLE.test(qty[i].trim()))) {
      setError('Each quantity must be a whole number of cartons, 0 or more.')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onSave(changed.map((i) => ({ date: orders[i].date, qty: Number(qty[i].trim()) })))
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="oe">
      <table className="dr-table">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col" className="num">
              Cartons
            </th>
          </tr>
        </thead>
        <tbody>
          {orders.map((o, i) => (
            <tr key={o.date} className={o.original_qty != null && !o.recalculated ? 'oe-edited' : undefined}>
              <td>
                {fmtDate(o.date)}
                {o.recalculated ? (
                  <span className="oe-was">
                    From actual sales: now {fmtQty(o.qty)}{' '}
                    {qty[i].trim() !== String(o.qty) && (
                      <button type="button" className="link-button" onClick={() => setAt(i, String(o.qty))}>
                        Use new quantity
                      </button>
                    )}
                  </span>
                ) : (
                  o.original_qty != null && <span className="oe-was">Submitted: {fmtQty(o.original_qty)}</span>
                )}
              </td>
              <td className="num">
                <input
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  className="oe-input"
                  aria-label={`Cartons ordered on ${fmtDate(o.date)}`}
                  value={qty[i]}
                  onChange={(e) => setAt(i, e.target.value)}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {belowMoq && <p className="oe-note">A changed order is below the MOQ of {fmtQty(moq)} cartons.</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <div className="oe-actions">
        <button type="button" className="btn primary" disabled={changed.length === 0 || busy} onClick={() => void save()}>
          {busy ? 'Saving…' : changed.length > 1 ? `Save ${changed.length} changes` : 'Save change'}
        </button>
        <span className="oe-hint">The plan as submitted is kept; this changes the updated order plan.</span>
      </div>
    </div>
  )
}
