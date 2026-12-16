import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { createPos, errorText, listPos } from '../api'
import { fmtQty } from '../lib/format'
import { principalOrders } from '../lib/purchaseOrders'
import type { SkuResult } from '../types'
import Icon from './Icon'
import SelectAllButtons from './SelectAllButtons'
import '../styles/pos.css'

interface Props {
  runId: number
  skus: SkuResult[]
  onClose: () => void
}

/**
 * "Create POs" on a plan: every principal with a next order in the order plan, ticked, except one that already has
 * a live (not cancelled) PO from this plan — it can be ticked again on purpose. Creating goes to Purchase orders.
 */
export default function CreatePosDialog({ runId, skus, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const navigate = useNavigate()
  const principals = useMemo(() => principalOrders(skus), [skus])
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(principals.map((p) => p.supplier)))
  const [existing, setExisting] = useState<Map<string, string[]>>(new Map())
  // The existing POs drive the "already has" guard, so Create waits for them (and stays off if they can't be read).
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  useEffect(() => {
    let live = true
    listPos()
      .then((pos) => {
        if (!live) return
        const bySupplier = new Map<string, string[]>()
        for (const po of pos) {
          if (po.run_id !== runId || po.status === 'Cancelled') continue
          bySupplier.set(po.supplier, [...(bySupplier.get(po.supplier) ?? []), po.id])
        }
        setExisting(bySupplier)
        setLoaded(true)
        setTicked((prev) => new Set([...prev].filter((s) => !bySupplier.has(s))))
      })
      .catch((err) => live && setError(errorText(err)))
    return () => {
      live = false
    }
  }, [runId])

  function toggle(supplier: string) {
    setTicked((prev) => {
      const next = new Set(prev)
      if (next.has(supplier)) next.delete(supplier)
      else next.add(supplier)
      return next
    })
  }

  async function create() {
    setBusy(true)
    setError(null)
    try {
      await createPos(
        runId,
        principals.map((p) => p.supplier).filter((s) => ticked.has(s)),
      )
      navigate('/pos')
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }

  const n = ticked.size
  return (
    // Escape closes it through onCancel. Not onClose: the "close" event also fires, a moment late, for the close()
    // in the effect's cleanup, which React runs once on mount in development.
    <dialog
      ref={ref}
      className="po-dialog"
      aria-labelledby="create-pos-title"
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
    >
      <header className="po-dialog-head">
        <div>
          <h2 id="create-pos-title">Create purchase orders</h2>
          <p className="muted">
            One draft per principal, holding this plan&apos;s next order for each of its SKUs and regions.
          </p>
        </div>
        <button type="button" className="po-close" aria-label="Close" onClick={onClose}>
          <Icon name="close" />
        </button>
      </header>
      <div className="po-pick-actions">
        <SelectAllButtons
          shown={principals.length}
          selected={ticked.size}
          onSelect={() => setTicked(new Set(principals.map((p) => p.supplier)))}
          onDeselect={() => setTicked(new Set())}
        />
      </div>
      <ul className="po-pick">
        {principals.map((p) => {
          const has = existing.get(p.supplier)
          return (
            <li key={p.supplier}>
              <label>
                <input type="checkbox" checked={ticked.has(p.supplier)} onChange={() => toggle(p.supplier)} />
                <span className="po-pick-name">{p.supplier}</span>
                <span className="po-pick-meta">
                  {p.lines} {p.lines === 1 ? 'line' : 'lines'} · {fmtQty(p.cartons)} ctn
                </span>
                {has && <span className="po-pick-has">already has {has.join(', ')}</span>}
              </label>
            </li>
          )
        })}
      </ul>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      <footer className="po-dialog-foot">
        <button type="button" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={create} disabled={n === 0 || busy || !loaded}>
          <Icon name="box" />
          {busy ? 'Creating…' : `Create ${n} draft ${n === 1 ? 'PO' : 'POs'}`}
        </button>
      </footer>
    </dialog>
  )
}
