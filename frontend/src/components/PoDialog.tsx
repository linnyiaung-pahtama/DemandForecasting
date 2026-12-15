import { useEffect, useRef, useState } from 'react'
import { deletePo, errorText, poExportUrl, updatePo } from '../api'
import { cityLabel, fmtDayMonth, fmtQty, fmtTime } from '../lib/format'
import { linePieces, STATUS_CLASS } from '../lib/purchaseOrders'
import type { POStatus, PurchaseOrder } from '../types'
import Icon from './Icon'
import '../styles/pos.css'

interface Props {
  po: PurchaseOrder
  onClose: () => void
  onChanged: (po: PurchaseOrder) => void
  onDeleted: (id: string) => void
}

/** The next step for a PO in each status: the button that moves it on. */
const NEXT: Partial<Record<POStatus, { label: string; status: POStatus }>> = {
  Approved: { label: 'Mark sent', status: 'Sent to principal' },
  'Sent to principal': { label: 'Mark received', status: 'Received' },
  Cancelled: { label: 'Back to draft', status: 'Draft' },
}

/** One purchase order: its lines (cartons editable while it is a draft), its history, Excel, status moves, delete. */
export default function PoDialog({ po, onClose, onChanged, onDeleted }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const draft = po.status === 'Draft'
  const [qty, setQty] = useState(() => po.lines.map((l) => String(l.cartons)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  // A fresh copy of the quantities whenever the PO itself changes (saved, moved back to draft).
  useEffect(() => setQty(po.lines.map((l) => String(l.cartons))), [po])

  /** The edited lines, or null (with the error shown) when a quantity isn't a whole number of cartons. */
  function editedLines() {
    if (qty.some((q) => !/^\d+$/.test(q.trim()))) {
      setError('Cartons must be a whole number, 0 or more.')
      return null
    }
    return po.lines.map((l, i) => ({ sap_code: l.sap_code, city: l.city, cartons: Number(qty[i].trim()) }))
  }

  async function run(step: () => Promise<PurchaseOrder>) {
    setBusy(true)
    setError(null)
    try {
      onChanged(await step())
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  function save(then?: POStatus) {
    const lines = editedLines()
    if (!lines) return
    // One request: the server saves the lines before it changes the status.
    void run(() => updatePo(po.id, then ? { lines, status: then } : { lines }))
  }

  function move(status: POStatus) {
    void run(() => updatePo(po.id, { status }))
  }

  async function remove() {
    setBusy(true)
    setError(null)
    try {
      await deletePo(po.id)
      onDeleted(po.id)
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  const cartons = po.lines.reduce((sum, l, i) => sum + (draft ? Number(qty[i]) || 0 : l.cartons), 0)
  const pieces = po.lines.map((l, i) => linePieces(draft ? { ...l, cartons: Number(qty[i]) || 0 } : l))
  const known = pieces.filter((p): p is number => p !== null)
  const next = NEXT[po.status]
  const dirty = draft && qty.some((q, i) => q.trim() !== String(po.lines[i]?.cartons))

  return (
    // Escape closes it through onCancel; see CreatePosDialog for why not onClose.
    <dialog
      ref={ref}
      className="po-dialog"
      aria-labelledby="po-dialog-title"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <header className="po-dialog-head">
        <div>
          <h2 id="po-dialog-title">
            {po.id}
            <span className="po-status-chip">
              <span className={`po-dot ${STATUS_CLASS[po.status]}`} aria-hidden="true" />
              {po.status}
            </span>
          </h2>
          <p className="muted">
            {po.supplier} · order {fmtDayMonth(po.order_date)} · from plan #{po.run_id}
          </p>
        </div>
        <button type="button" className="po-close" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <div className="po-dialog-body">
        <table className="po-lines">
          <thead>
            <tr>
              <th>SKU</th>
              <th>Region</th>
              <th className="num">Cartons</th>
              <th className="num">Pieces</th>
            </tr>
          </thead>
          <tbody>
            {po.lines.map((l, i) => (
              <tr key={`${l.sap_code}|${l.city ?? ''}`}>
                <td>
                  <span className="po-code">{l.sap_code}</span>
                  {l.description} {l.moq_applied && <span className="po-moq">MOQ</span>}
                </td>
                <td>{l.city ? cityLabel(l.city) : '—'}</td>
                <td className="num">
                  {draft ? (
                    <input
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      aria-label={`Cartons of ${l.sap_code}${l.city ? ` (${l.city})` : ''}`}
                      value={qty[i] ?? ''}
                      onChange={(e) => setQty((prev) => prev.map((q, j) => (j === i ? e.target.value : q)))}
                    />
                  ) : (
                    fmtQty(l.cartons)
                  )}
                </td>
                <td className="num">{pieces[i] === null ? '—' : fmtQty(pieces[i])}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={2}>Total</td>
              <td className="num">{fmtQty(cartons)}</td>
              <td className="num">{known.length ? fmtQty(known.reduce((a, b) => a + b, 0)) : '—'}</td>
            </tr>
          </tfoot>
        </table>
        <ol className="po-history" aria-label="Status history">
          {po.history.map((h, i) => (
            <li key={i}>
              {h.status} {fmtDayMonth(h.at)}, {fmtTime(h.at)}
            </li>
          ))}
        </ol>
      </div>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      <footer className="po-dialog-foot">
        {confirmDelete ? (
          <div className="po-confirm" role="group" aria-label="Delete this purchase order">
            <span>Delete {po.id}? This can&apos;t be undone.</span>
            <button type="button" onClick={() => setConfirmDelete(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="po-danger-solid"
              aria-label={`Delete ${po.id}`}
              onClick={remove}
              disabled={busy}
            >
              <Icon name="trash" />
              Delete PO
            </button>
          </div>
        ) : (
          <>
            <div className="po-foot-left">
              {dirty ? (
                // The file holds the saved quantities, so it waits until the edits are saved.
                <button type="button" disabled title="Save quantities first">
                  <Icon name="download" />
                  Excel
                </button>
              ) : (
                <a className="btn" href={poExportUrl(po.id)}>
                  <Icon name="download" />
                  Excel
                </a>
              )}
              <button type="button" className="po-danger" onClick={() => setConfirmDelete(true)} disabled={busy}>
                <Icon name="trash" />
                Delete
              </button>
            </div>
            {po.status !== 'Received' && po.status !== 'Cancelled' && (
              <button type="button" onClick={() => move('Cancelled')} disabled={busy}>
                Cancel PO
              </button>
            )}
            {draft && (
              <>
                <button type="button" onClick={() => save()} disabled={busy}>
                  Save quantities
                </button>
                <button type="button" className="primary" onClick={() => save('Approved')} disabled={busy}>
                  <Icon name="check" />
                  Approve
                </button>
              </>
            )}
            {next && (
              <button type="button" className="primary" onClick={() => move(next.status)} disabled={busy}>
                {next.label}
              </button>
            )}
          </>
        )}
      </footer>
    </dialog>
  )
}
