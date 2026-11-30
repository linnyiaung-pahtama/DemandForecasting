import { describe, expect, it } from 'vitest'
import { capitalise, flowEvents, landsOn, nextOrder, runOutArrivalCartons, visibleEvents } from './drawer'
import type { MonthPlan, OrderLine, SkuResult } from '../types'

const PLAN_DATE = '2026-10-12'

function month(key: string, order: number | null, orders: OrderLine[] = []): MonthPlan {
  return {
    month: key,
    opening: 0,
    demand: 0,
    order,
    moq_applied: false,
    closing: 0,
    order_month: order !== null && (orders.length > 0 || order > 0),
    orders,
    arrivals: null,
  }
}

const line = (date: string, qty: number, moq_applied = false): OrderLine => ({ date, qty, moq_applied })

function sku(extra: Partial<SkuResult> = {}): SkuResult {
  return {
    sap_code: '1001',
    supplier: 'Acme',
    holding_days: 30,
    lead_time_days: 45,
    order_qty: 120,
    moq_applied: false,
    next_calc_date: '2026-11-26',
    monthly: [month('2026-10', 120), month('2026-11', 0), month('2026-12', 90)],
    order_cycle_weeks: 4,
    order_plan: [
      month('2026-10', 400, [line('2026-10-12', 400, true)]),
      month('2026-11', 300, [line('2026-11-09', 300)]),
      month('2026-12', 0, [line('2026-12-07', 0)]),
    ],
    plan_order_qty: 400,
    plan_moq_applied: true,
    sit: 500,
    sit_arrivals: [
      { date: '2026-11-09', cartons: 400, source: 'sit' },
      { date: '2026-10-19', cartons: 100, source: 'commit' },
    ],
    runs_out_on: null,
    runs_out_arrival: null,
    ...extra,
  } as SkuResult
}

describe('landsOn', () => {
  it('adds the lead time, or is null without one', () => {
    expect(landsOn('2026-10-12', 45)).toBe('2026-11-26')
    expect(landsOn('2026-10-12', null)).toBeNull()
  })
})

describe('nextOrder', () => {
  it("is the order plan's first order with its MOQ flag", () => {
    expect(nextOrder(sku(), PLAN_DATE, 'plan')).toEqual({ state: 'order', qty: 400, date: '2026-10-12', moqApplied: true })
  })

  it("is the forecast's this-month order on the plan date", () => {
    expect(nextOrder(sku(), PLAN_DATE, 'forecast')).toEqual({ state: 'order', qty: 120, date: PLAN_DATE, moqApplied: false })
  })

  it('is none with the next order date (plan) or next calculation date (forecast) when 0', () => {
    const plan = sku({
      plan_order_qty: 0,
      order_plan: [month('2026-10', 0, [line('2026-10-12', 0)]), month('2026-11', 50, [line('2026-11-09', 50)])],
    })
    expect(nextOrder(plan, PLAN_DATE, 'plan')).toEqual({ state: 'none', nextCheck: '2026-11-09' })
    expect(nextOrder(sku({ order_qty: 0 }), PLAN_DATE, 'forecast')).toEqual({ state: 'none', nextCheck: '2026-11-26' })
  })

  it('is not calculated when holding is not set, and asks to recalculate an older run', () => {
    expect(nextOrder(sku({ plan_order_qty: null }), PLAN_DATE, 'plan')).toEqual({ state: 'not-calculated' })
    expect(nextOrder(sku({ order_plan: null }), PLAN_DATE, 'plan')).toEqual({ state: 'recalculate' })
  })
})

describe('flowEvents', () => {
  it('lists arrivals and the order plan orders above 0 by date', () => {
    const events = flowEvents(sku(), PLAN_DATE, 'plan')
    expect(events.map((e) => [e.kind, e.date, e.cartons])).toEqual([
      ['order', '2026-10-12', 400],
      ['commit', '2026-10-19', 100],
      ['sit', '2026-11-09', 400],
      ['order', '2026-11-09', 300],
    ])
    expect(events[0]).toMatchObject({ today: true, landsOn: '2026-11-26' })
    expect(events[3]).toMatchObject({ today: false, landsOn: '2026-12-24' })
  })

  it("lists the forecast's monthly orders, the first on the plan date", () => {
    const orders = flowEvents(sku({ sit_arrivals: [], sit: 0 }), PLAN_DATE, 'forecast')
    expect(orders).toEqual([
      { kind: 'order', date: PLAN_DATE, cartons: 120, landsOn: '2026-11-26', today: true },
      { kind: 'order', date: '2026-12-01', month: '2026-12', cartons: 90 },
    ])
  })

  it('has no orders when holding is not set', () => {
    const blocked = sku({ holding_days: null, monthly: [month('2026-10', null)], order_plan: [month('2026-10', null)] })
    expect(flowEvents(blocked, PLAN_DATE, 'forecast').every((e) => e.kind !== 'order')).toBe(true)
    expect(flowEvents(blocked, PLAN_DATE, 'plan').every((e) => e.kind !== 'order')).toBe(true)
  })
})

describe('visibleEvents', () => {
  it('keeps every arrival and only the first orders until all are shown', () => {
    const events = flowEvents(sku(), PLAN_DATE, 'plan')
    expect(visibleEvents(events, false, 1).map((e) => e.kind)).toEqual(['order', 'commit', 'sit'])
    expect(visibleEvents(events, true, 1)).toHaveLength(4)
  })
})

describe('runOutArrivalCartons', () => {
  it("adds up what lands on the run-out flag's arrival day", () => {
    const flagged = sku({
      runs_out_on: '2026-11-03',
      runs_out_arrival: '2026-11-09',
      sit_arrivals: [
        { date: '2026-11-09', cartons: 400, source: 'sit' },
        { date: '2026-11-09', cartons: 50, source: 'commit' },
      ],
    })
    expect(runOutArrivalCartons(flagged, PLAN_DATE)).toBe(450)
    expect(runOutArrivalCartons(sku(), PLAN_DATE)).toBe(0)
  })
})

describe('capitalise', () => {
  it('capitalises the first letter', () => {
    expect(capitalise('every 4 weeks')).toBe('Every 4 weeks')
  })
})
