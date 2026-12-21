// Weekly actual sales typed into a saved plan (backend app/actuals.py): week names, which weeks can take one, reading
// a typed number, and the quantity a PO uses for an order worked out again from actuals.
import { weekEnd } from './mode'
import type { OrderLine } from '../types'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function daysInMonth(month: string): number {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
}

/** "Dec W1": the month's short name and the week's number in it (`start` is the week's first day). */
export function weekLabel(start: string): string {
  const day = Number(start.slice(8, 10))
  return `${MONTHS[Number(start.slice(5, 7)) - 1]} W${Math.floor((day - 1) / 7) + 1}`
}

/**
 * The first days of the weeks that can take an actual: weeks of the plan months that end on or after the plan date
 * and have started by `today` (all ISO dates).
 */
export function actualWeeks(planDate: string, planMonths: string[], today: string): string[] {
  const weeks: string[] = []
  for (const month of planMonths) {
    for (let day = 1; day <= daysInMonth(month); day += 7) {
      const start = `${month}-${String(day).padStart(2, '0')}`
      if (start > today) return weeks
      // the plan's days of the week (from the plan date) must have started
      if (weekEnd(start) >= planDate && (start > planDate ? start : planDate) <= today) weeks.push(start)
    }
  }
  return weeks
}

/** A typed actual: cartons (0 or more, up to 2 decimals, commas allowed), null for blank (clear it), or 'invalid'. */
export function parseActual(text: string): number | null | 'invalid' {
  const t = text.trim().replace(/,/g, '')
  if (t === '') return null
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return 'invalid'
  return Number(t)
}

/** The quantity a PO uses for an order: the submitted one when it was worked out again from actuals, else its own. */
export function poQty(order: OrderLine): number {
  return order.recalculated && order.original_qty != null ? order.original_qty : order.qty
}
