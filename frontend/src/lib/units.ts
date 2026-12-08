import { fmtExact, fmtQty } from './format'

/**
 * The unit quantities are shown in. The plan is calculated in cartons; pieces are only for display, worked out per
 * SKU as cartons × its UOM (pieces per carton, from the Sales Forecast file).
 */
export type QtyUnit = 'ctn' | 'pcs'

/** The Ctn | Pcs choice is kept in this browser, like the Columns choice. */
export const UNIT_KEY = 'orderplan.qtyUnit'

export function readUnit(raw: string | null): QtyUnit {
  return raw === 'pcs' ? 'pcs' : 'ctn'
}

/** One SKU's quantities in the chosen unit. */
export interface Qty {
  unit: QtyUnit // the unit actually used: cartons when pieces were asked for but the SKU has no usable UOM
  short: 'ctn' | 'pcs' // shown after each quantity
  word: 'cartons' | 'pieces'
  of: (cartons: number) => number // the figure in this unit
  fmt: (cartons: number) => string // cartons as fmtQty; pieces in whole pieces
  exact: (cartons: number) => string // cartons to 4 decimals (fmtExact); pieces in whole pieces
}

function wholePieces(n: number): string {
  const rounded = Math.round(n)
  return (rounded === 0 ? 0 : rounded).toLocaleString('en-US') // never "-0"
}

const CARTONS: Qty = { unit: 'ctn', short: 'ctn', word: 'cartons', of: (c) => c, fmt: fmtQty, exact: fmtExact }

export function qtyFor(unit: QtyUnit, packing: number | null): Qty {
  if (unit === 'ctn' || packing === null || !(packing > 0)) return CARTONS
  const of = (c: number) => c * packing
  return { unit: 'pcs', short: 'pcs', word: 'pieces', of, fmt: (c) => wholePieces(of(c)), exact: (c) => wholePieces(of(c)) }
}
