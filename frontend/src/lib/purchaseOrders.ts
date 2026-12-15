import { poLines } from './mode'
import type { POLine, POStatus, PurchaseOrder, SkuResult } from '../types'

/** The principals with a next order in the order plan, by name: what "Create POs" offers (same rule as the server). */
export function principalOrders(skus: SkuResult[]): { supplier: string; lines: number; cartons: number }[] {
  return [...poLines(skus, 'plan')]
    .map(([supplier, rows]) => ({
      supplier,
      lines: rows.length,
      cartons: rows.reduce((sum, s) => sum + (s.plan_order_qty ?? 0), 0),
    }))
    .sort((a, b) => a.supplier.localeCompare(b.supplier))
}

/** A line's pieces: cartons x packing size, or null when the packing size is missing. */
export function linePieces(line: POLine): number | null {
  return line.packing_size === null ? null : line.cartons * line.packing_size
}

/** The n of "PO-<plan id>-<n>". */
function poNumber(po: PurchaseOrder): number {
  return Number(po.id.slice(po.id.lastIndexOf('-') + 1)) || 0
}

/** The board's order: the newest plan first, then its POs by number (one batch in the dialog's principal order). */
export function boardOrder(pos: PurchaseOrder[]): PurchaseOrder[] {
  return [...pos].sort((a, b) => b.run_id - a.run_id || poNumber(a) - poNumber(b))
}

export function poCartons(po: PurchaseOrder): number {
  return po.lines.reduce((sum, l) => sum + l.cartons, 0)
}

/** The board's columns, in order; Cancelled is shown only on request. */
export const BOARD_STATUSES: POStatus[] = ['Draft', 'Approved', 'Sent to principal', 'Received']

/** Each status's dot colour class (pos.css). */
export const STATUS_CLASS: Record<POStatus, string> = {
  Draft: 's-draft',
  Approved: 's-approved',
  'Sent to principal': 's-sent',
  Received: 's-received',
  Cancelled: 's-cancelled',
}
