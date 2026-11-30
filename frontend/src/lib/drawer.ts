import { skuArrivals, skuView, type PlanMode } from './mode'
import { addDays } from './stockByWeek'
import type { SkuResult } from '../types'

/** The day an order placed on `date` lands: date + lead time; null when lead time is not set. */
export function landsOn(date: string, leadTimeDays: number | null): string | null {
  return leadTimeDays === null ? null : addDays(date, leadTimeDays)
}

export type NextOrder =
  | { state: 'recalculate' } // an older run without an order plan, in plan mode
  | { state: 'not-calculated' } // holding not set
  | { state: 'none'; nextCheck: string | null } // the order on the plan date is 0
  | { state: 'order'; qty: number; date: string; moqApplied: boolean }

/**
 * The drawer's Next order figure in the page's mode: the order plan's first order (placed on the plan date), or the
 * forecast's this-month order. When it is 0, `nextCheck` is the next order date (plan) or next calculation date.
 */
export function nextOrder(sku: SkuResult, planDate: string, mode: PlanMode): NextOrder {
  if (mode === 'plan' && sku.order_plan === null) return { state: 'recalculate' }
  const view = skuView(sku, mode)
  if (view.orderQty === null) return { state: 'not-calculated' }
  const lines = mode === 'plan' ? (view.months ?? []).flatMap((m) => m.orders) : []
  if (view.orderQty <= 0) {
    return { state: 'none', nextCheck: mode === 'plan' ? (lines[1]?.date ?? null) : sku.next_calc_date }
  }
  return { state: 'order', qty: view.orderQty, date: lines[0]?.date ?? planDate, moqApplied: view.moqApplied }
}

/** One dated line of "Coming in and going out": stock arriving (SIT or a commit) or an order to place. */
export interface FlowEvent {
  kind: 'sit' | 'commit' | 'order'
  date: string // ISO date: the day it lands (SIT, commit) or is placed (order)
  month?: string // forecast-mode orders after the first: the month only ("YYYY-MM"), as the forecast has no days
  cartons: number
  landsOn?: string | null // orders: date + lead time; null when lead time is not set
  today?: boolean // orders: placed on the plan date
}

/**
 * SIT and commits by the day they land, then the orders above 0 in the page's mode, sorted by date (arrivals before
 * orders on the same day). The order plan's orders carry their dates; the forecast's are monthly, so its first
 * order sits on the plan date and the rest on their month.
 */
export function flowEvents(sku: SkuResult, planDate: string, mode: PlanMode): FlowEvent[] {
  const arrivals: FlowEvent[] = skuArrivals(sku, planDate).map((a) => ({
    kind: a.source === 'commit' ? 'commit' : 'sit',
    date: a.date,
    cartons: a.cartons,
  }))
  const lead = sku.lead_time_days
  const view = skuView(sku, mode)
  let orders: FlowEvent[] = []
  if (mode === 'plan') {
    orders = (view.months ?? [])
      .flatMap((m) => m.orders)
      .filter((o) => o.qty > 0)
      .map((o) => ({ kind: 'order', date: o.date, cartons: o.qty, landsOn: landsOn(o.date, lead), today: o.date === planDate }))
  } else if (sku.holding_days !== null) {
    orders = (view.months ?? []).flatMap((m, i): FlowEvent[] => {
      if ((m.order ?? 0) <= 0) return []
      return i === 0
        ? [{ kind: 'order', date: planDate, cartons: m.order ?? 0, landsOn: landsOn(planDate, lead), today: true }]
        : [{ kind: 'order', date: `${m.month}-01`, month: m.month, cartons: m.order ?? 0 }]
    })
  }
  return [...arrivals, ...orders].sort(
    (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) || (a.kind === 'order' ? 1 : 0) - (b.kind === 'order' ? 1 : 0),
  )
}

/** The events to list: every arrival, and only the first `firstOrders` orders unless `showAll`. */
export function visibleEvents(events: FlowEvent[], showAll: boolean, firstOrders = 3): FlowEvent[] {
  if (showAll) return events
  let seen = 0
  return events.filter((e) => e.kind !== 'order' || ++seen <= firstOrders)
}

/** Cartons landing on the run-out flag's arrival day (SIT and commits); 0 when the SKU is not flagged. */
export function runOutArrivalCartons(sku: SkuResult, planDate: string): number {
  if (!sku.runs_out_arrival) return 0
  return skuArrivals(sku, planDate)
    .filter((a) => a.date === sku.runs_out_arrival)
    .reduce((sum, a) => sum + a.cartons, 0)
}

/** "every 4 weeks" -> "Every 4 weeks". */
export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1)
}
