import { describe, expect, it } from 'vitest'
import type { MonthPlan, SkuResult } from '../types'
import { combineRegions } from './combine'

function month(m: string, order: number | null, orders: MonthPlan['orders'] = []): MonthPlan {
  return { month: m, opening: 10, demand: 4, order, moq_applied: false, closing: 6 + (order ?? 0), order_month: true, orders, arrivals: 0 }
}

function row(city: 'YGN' | 'MDY' | null, over: Partial<SkuResult> = {}): SkuResult {
  return {
    sap_code: '1',
    supplier: 'A',
    description: 'Tea',
    packing_size: 12,
    lead_time_days: 7,
    moq: 0,
    sellable: 100,
    sit: 20,
    available: 120,
    pg_sellable: 100,
    pdg_sellable: 0,
    pg_non_sellable: 1,
    pdg_non_sellable: 0,
    demand_values: [
      { month: '2026-11', source: 'actual', value: 30, valid: true },
      { month: '2026-12', source: 'forecast', value: null, valid: false },
    ],
    valid_count: 1,
    avg_sales: 30,
    buffer: 45,
    holding_days: 45,
    target: 45,
    required: 0,
    order_qty: 0,
    moq_applied: false,
    stock_cover_months: 4,
    next_calc_date: '2026-12-15',
    status: 'NO_ORDER_NEEDED',
    zero_forecast: true,
    monthly: [month('2026-12', 0)],
    order_cycle_weeks: 4,
    order_plan: [month('2026-12', 5, [{ date: '2026-12-08', qty: 5, moq_applied: false, cover: 28, counted: 120 }])],
    plan_order_up_to: 73,
    plan_cover: 28,
    plan_required: 0,
    plan_order_qty: 5,
    plan_moq_applied: false,
    plan_status: 'TO_ORDER',
    sit_arrivals: [{ date: '2026-12-14', cartons: 20 }],
    runs_out_on: null,
    runs_out_arrival: null,
    city,
    bu: 'PG',
    ...over,
  } as SkuResult
}

describe('combineRegions with actual sales', () => {
  it('adds up both regions’ actual weeks by week', () => {
    const w1 = { start: '2026-12-01', end: '2026-12-07' }
    const [both] = combineRegions([
      row('YGN', { actual_weeks: [{ ...w1, cartons: 3, forecast: 5 }] }),
      row('MDY', {
        actual_weeks: [
          { ...w1, cartons: 4, forecast: 6 },
          { start: '2026-12-08', end: '2026-12-14', cartons: 1, forecast: 2 },
        ],
      }),
    ])
    expect(both.actual_weeks).toEqual([
      { ...w1, cartons: 7, forecast: 11 },
      { start: '2026-12-08', end: '2026-12-14', cartons: 1, forecast: 2 },
    ])
  })

  it('has none when neither region has any', () => {
    expect(combineRegions([row('YGN'), row('MDY')])[0].actual_weeks).toBeNull()
  })
})

describe('combineRegions', () => {
  const ygn = row('YGN')
  const mdy = row('MDY', {
    sellable: 50,
    sit: 0,
    available: 50,
    pg_sellable: 50,
    avg_sales: 10,
    buffer: 15,
    target: 15,
    required: 0,
    plan_cover: 9,
    plan_order_up_to: 24,
    plan_order_qty: 0,
    plan_status: 'NO_ORDER_NEEDED',
    zero_forecast: false,
    demand_values: [
      { month: '2026-11', source: 'actual', value: 10, valid: true },
      { month: '2026-12', source: 'forecast', value: 12, valid: true },
    ],
    valid_count: 2,
    order_plan: [month('2026-12', 0, [{ date: '2026-12-08', qty: 0, moq_applied: false, cover: 9, counted: 50 }])],
    sit_arrivals: [{ date: '2026-12-14', cartons: 3 }],
    runs_out_on: '2026-12-10',
    runs_out_arrival: '2026-12-14',
  })
  const [both] = combineRegions([ygn, mdy])

  it('makes one row per SKU, with the regions it adds up', () => {
    expect(combineRegions([ygn, mdy])).toHaveLength(1)
    expect(both.city).toBeNull()
    expect(both.regions).toEqual(['YGN', 'MDY'])
  })

  it('adds the stock, sales, buffer and order figures', () => {
    expect([both.sellable, both.sit, both.available, both.pg_sellable]).toEqual([150, 20, 170, 150])
    expect([both.avg_sales, both.buffer, both.target, both.plan_cover, both.plan_order_up_to]).toEqual([40, 60, 60, 37, 97])
    expect(both.plan_order_qty).toBe(5)
    expect(both.demand_values.map((d) => [d.value, d.valid])).toEqual([
      [40, true],
      [12, true],
    ])
    expect(both.stock_cover_months).toBeCloseTo(170 / 40)
  })

  it('adds the months and the orders placed on the same date', () => {
    const dec = both.order_plan![0]
    expect([dec.opening, dec.demand, dec.order, dec.closing]).toEqual([20, 8, 5, 17])
    expect(dec.orders).toEqual([{ date: '2026-12-08', qty: 5, moq_applied: false, cover: 37, counted: 170 }])
    expect(both.sit_arrivals).toEqual([{ date: '2026-12-14', cartons: 23 }])
  })

  it('is to order when either region is, and flags the earliest run-out', () => {
    expect(both.plan_status).toBe('TO_ORDER')
    expect(both.status).toBe('NO_ORDER_NEEDED')
    expect([both.runs_out_on, both.runs_out_arrival]).toEqual(['2026-12-10', '2026-12-14'])
    expect(both.zero_forecast).toBe(false)
  })

  it('keeps a SKU planned in one region only as one row for that region', () => {
    const [only] = combineRegions([row('MDY', { sap_code: '2' })])
    expect(only.regions).toEqual(['MDY'])
    expect(only.sellable).toBe(100)
  })

  it('leaves the rows of a plan made before the region split alone', () => {
    const old = row(null)
    expect(combineRegions([old])[0]).toBe(old)
  })
})
