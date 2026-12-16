import { useEffect, useState, type CSSProperties, type DragEvent } from 'react'
import { errorText, listPos, updatePo } from '../api'
import PoDialog from '../components/PoDialog'
import { fmtDayMonth, fmtQty } from '../lib/format'
import { BOARD_STATUSES, boardOrder, poCartons, STATUS_CLASS } from '../lib/purchaseOrders'
import type { POStatus, PurchaseOrder } from '../types'
import '../styles/runs.css'
import '../styles/pos.css'

/**
 * Purchase orders: a board with a column per status (Draft, Approved, Sent to principal, Received; Cancelled on
 * request). A card opens the PO; dragging it onto another column moves it there.
 */
export default function PurchaseOrdersPage() {
  const [pos, setPos] = useState<PurchaseOrder[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [showCancelled, setShowCancelled] = useState(false)
  const [dragging, setDragging] = useState<string | null>(null)
  const [dropOn, setDropOn] = useState<POStatus | null>(null)

  useEffect(() => {
    let live = true
    listPos()
      .then((list) => live && setPos(list))
      .catch((err) => live && setError(errorText(err)))
    return () => {
      live = false
    }
  }, [])

  function replace(po: PurchaseOrder) {
    setPos((list) => list?.map((p) => (p.id === po.id ? po : p)) ?? null)
  }

  async function moveTo(id: string, status: POStatus) {
    const po = pos?.find((p) => p.id === id)
    if (!po || po.status === status) return
    setError(null)
    try {
      replace(await updatePo(id, { status }))
    } catch (err) {
      setError(errorText(err))
    }
  }

  function drop(e: DragEvent, status: POStatus) {
    e.preventDefault()
    setDropOn(null)
    const id = e.dataTransfer.getData('text/plain')
    if (id) void moveTo(id, status)
  }

  const cancelled = pos?.filter((p) => p.status === 'Cancelled').length ?? 0
  const columns: POStatus[] = showCancelled && cancelled > 0 ? [...BOARD_STATUSES, 'Cancelled'] : BOARD_STATUSES
  const open = pos?.find((p) => p.id === openId) ?? null

  return (
    <div className="po-page">
      <header className="rn-head">
        <div>
          <span className="rn-eyebrow">Execution</span>
          <h1>Purchase orders</h1>
          <p>
            Drafts come from a plan&apos;s next orders. Download each as Excel and send it to the principal; move it
            along as it goes.
          </p>
        </div>
      </header>

      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}

      {pos === null && !error && <p className="muted">Loading purchase orders…</p>}

      {pos !== null && pos.length === 0 && (
        <div className="po-empty">No purchase orders yet. Open a submitted plan and click Create POs.</div>
      )}

      {pos !== null && pos.length > 0 && (
        <>
          {cancelled > 0 && (
            <div className="po-hidden">
              <span>
                {cancelled} cancelled {showCancelled ? 'shown' : 'hidden'}
              </span>
              <button type="button" className="link-button" onClick={() => setShowCancelled((v) => !v)}>
                {showCancelled ? 'Hide cancelled' : 'Show cancelled'}
              </button>
            </div>
          )}
          <div className="po-board" style={{ '--cols': columns.length } as CSSProperties}>
            {columns.map((status) => {
              const cards = boardOrder(pos.filter((p) => p.status === status))
              return (
                <section
                  key={status}
                  aria-label={status}
                  className={`po-lane${dropOn === status ? ' drop' : ''}`}
                  onDragOver={(e) => {
                    if (!dragging) return
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                    setDropOn(status)
                  }}
                  onDragLeave={() => setDropOn((s) => (s === status ? null : s))}
                  onDrop={(e) => drop(e, status)}
                >
                  <div className="po-lane-head">
                    <span className={`po-dot ${STATUS_CLASS[status]}`} aria-hidden="true" />
                    {status} · {cards.length}
                    <span className="po-lane-total">{fmtQty(cards.reduce((s, p) => s + poCartons(p), 0))} ctn</span>
                  </div>
                  {cards.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      className={`po-card${dragging === p.id ? ' dragging' : ''}`}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', p.id)
                        e.dataTransfer.effectAllowed = 'move'
                        setDragging(p.id)
                      }}
                      onDragEnd={() => {
                        setDragging(null)
                        setDropOn(null)
                      }}
                      onClick={() => setOpenId(p.id)}
                    >
                      <span className="po-card-id">{p.id}</span>
                      <span className="po-card-supplier">{p.supplier}</span>
                      <span className="po-card-meta">
                        {p.lines.length} {p.lines.length === 1 ? 'line' : 'lines'} · {fmtQty(poCartons(p))} ctn
                      </span>
                      <span className="po-card-meta dim">
                        order {fmtDayMonth(p.order_date)} · plan #{p.run_id}
                      </span>
                    </button>
                  ))}
                  {cards.length === 0 && <p className="po-lane-empty">Nothing here</p>}
                </section>
              )
            })}
          </div>
        </>
      )}

      {open && (
        <PoDialog
          key={open.id}
          po={open}
          onClose={() => setOpenId(null)}
          onChanged={replace}
          onDeleted={(id) => {
            setOpenId(null)
            setPos((list) => list?.filter((p) => p.id !== id) ?? null)
          }}
        />
      )}
    </div>
  )
}
