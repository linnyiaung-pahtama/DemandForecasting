import { describe, expect, it } from 'vitest'
import { addDays, fmtCompact, landingTotals, stockByWeek, type StockProjection } from './stockByWeek'
import type { MonthPlan, OrderLine, SkuResult } from '../types'

// 12 Oct 2026 is a Monday; October and December have 31 days, November 30.
const PLAN_DATE = '2026-10-12'

function planMonth(month: string, orders: OrderLine[]): MonthPlan {
  return {
    month,
    opening: 0,
    demand: 0,
    order: orders.reduce((s, o) => s + o.qty, 0),
    moq_applied: false,
    closing: 0,
    order_month: orders.length > 0,
    orders,
    arrivals: 0,
  }
}

// 310 cartons a month: 10 a day in October and December.
function sku(extra: Partial<SkuResult> = {}): SkuResult {
  return {
    sap_code: '1001',
    supplier: 'Acme',
    description: 'Fish paste',
    sellable: 700,
    sit: 0,
    available: 700,
    avg_sales: 310,
    buffer: 300,
    holding_days: 30,
    lead_time_days: null,
    monthly: null,
    order_plan: null,
    sit_arrivals: [],
    ...extra,
  } as SkuResult
}

function chart(p: StockProjection) {
  if (p.kind !== 'chart') throw new Error(`expected a chart, got ${p.reason}`)
  return p
}

describe('addDays', () => {
  it('crosses month ends', () => {
    expect(addDays('2026-10-30', 3)).toBe('2026-11-02')
    expect(addDays('2026-10-12', 0)).toBe('2026-10-12')
  })
})

describe('stockByWeek', () => {
  it('starts at sellable stock on the plan date and uses a day of demand at a time', () => {
    const p = chart(stockByWeek(sku(), PLAN_DATE, 'plan'))
    expect(p.weeks).toHaveLength(10)
    expect(p.weeks[0]).toMatchObject({ start: '2026-10-12', stock: 700, landings: [] })
    expect(p.weeks[1].start).toBe('2026-10-19')
    expect(p.weeks[1].stock).toBeCloseTo(630)
    expect(p.weeks[0].weekDemand).toBeCloseTo(70)
    expect(p.buffer).toBe(300)
  })

  it('lands SIT and commits on their day, shown on the next week start', () => {
    const p = chart(
      stockByWeek(
        sku({
          sit: 500,
          available: 1200,
          sit_arrivals: [
            { date: '2026-10-21', cartons: 400, source: 'sit' },
            { date: '2026-10-21', cartons: 100, source: 'commit' },
          ],
        }),
        PLAN_DATE,
        'plan',
      ),
    )
    // Not counted in the first two weeks (available includes SIT, so the projection starts from sellable only).
    expect(p.weeks[1].stock).toBeCloseTo(630)
    expect(p.weeks[1].landings).toEqual([])
    // Landed on 21 Oct: 700 - 14 days × 10 + 500.
    expect(p.weeks[2].stock).toBeCloseTo(1060)
    expect(landingTotals(p.weeks[2])).toEqual([
      { kind: 'sit', cartons: 400 },
      { kind: 'commit', cartons: 100 },
    ])
  })

  it('lands SIT dated before the plan date on the plan date', () => {
    const p = chart(
      stockByWeek(sku({ sit: 200, sit_arrivals: [{ date: '2026-10-05', cartons: 200 }] }), PLAN_DATE, 'plan'),
    )
    expect(p.weeks[0].stock).toBe(900)
    expect(landingTotals(p.weeks[0])).toEqual([{ kind: 'sit', cartons: 200 }])
  })

  it('counts all SIT from the plan date for a run saved before the Stock in Transit file', () => {
    const p = chart(stockByWeek(sku({ sit: 250, sit_arrivals: null }), PLAN_DATE, 'plan'))
    expect(p.weeks[0].stock).toBe(950)
  })

  it('lands each planned order on its order date plus the lead time', () => {
    const s = sku({
      lead_time_days: 10,
      order_plan: [
        planMonth('2026-10', [
          { date: '2026-10-12', qty: 300, moq_applied: false },
          { date: '2026-10-26', qty: 0, moq_applied: false },
        ]),
        planMonth('2026-11', [{ date: '2026-11-09', qty: 200, moq_applied: false }]),
      ],
    })
    const p = chart(stockByWeek(s, PLAN_DATE, 'plan'))
    expect(p.ordersIncluded).toBe(true)
    // 12 Oct + 10 days = 22 Oct: shown on the 26 Oct week start.
    expect(p.weeks[1].landings).toEqual([])
    expect(p.weeks[2].landings).toEqual([{ kind: 'order', date: '2026-10-22', cartons: 300, orderedOn: '2026-10-12' }])
    expect(p.weeks[2].stock).toBeCloseTo(700 - 140 + 300)
    // 9 Nov + 10 days = 19 Nov (the 0 order adds nothing).
    expect(p.weeks[6].landings.map((l) => l.date)).toEqual(['2026-11-19'])
  })

  it('lands orders on their order date when the lead time is not set', () => {
    const s = sku({ order_plan: [planMonth('2026-10', [{ date: '2026-10-12', qty: 300, moq_applied: false }])] })
    expect(chart(stockByWeek(s, PLAN_DATE, 'plan')).weeks[0].stock).toBe(1000)
  })

  it('leaves orders out in the order demand forecast', () => {
    const s = sku({ order_plan: [planMonth('2026-10', [{ date: '2026-10-12', qty: 300, moq_applied: false }])] })
    const p = chart(stockByWeek(s, PLAN_DATE, 'forecast'))
    expect(p.ordersIncluded).toBe(false)
    expect(p.weeks[0].stock).toBe(700)
  })

  it('flags weeks below one week of demand and the week stock runs out, never going below 0', () => {
    const p = chart(stockByWeek(sku({ sellable: 100 }), PLAN_DATE, 'plan'))
    expect(p.weeks[0]).toMatchObject({ stock: 100, low: false, runsOut: false })
    // 100 - 70 = 30 left on 19 Oct: below a week's 70, and gone by 22 Oct.
    expect(p.weeks[1].stock).toBeCloseTo(30)
    expect(p.weeks[1].low).toBe(true)
    expect(p.weeks[1].runsOut).toBe(true)
    expect(p.weeks[2]).toMatchObject({ stock: 0, low: true, runsOut: false })
  })

  it('uses the 12-month plan demand of each month when present', () => {
    const monthly = [{ ...planMonth('2026-10', []), demand: 620 }]
    const p = chart(stockByWeek(sku({ monthly }), PLAN_DATE, 'plan'))
    expect(p.weeks[0].weekDemand).toBeCloseTo(140)
  })

  it('shows no chart when holding is not set or there is no demand', () => {
    expect(stockByWeek(sku({ holding_days: null, buffer: null }), PLAN_DATE, 'plan')).toEqual({
      kind: 'none',
      reason: 'blocked',
    })
    expect(stockByWeek(sku({ avg_sales: null }), PLAN_DATE, 'plan')).toEqual({ kind: 'none', reason: 'no-demand' })
    expect(stockByWeek(sku({ avg_sales: 0 }), PLAN_DATE, 'plan')).toEqual({ kind: 'none', reason: 'no-demand' })
  })
})

describe('fmtCompact', () => {
  it('keeps small figures whole and shortens large ones', () => {
    expect(fmtCompact(1600)).toBe('1,600')
    expect(fmtCompact(12_340)).toBe('12.3k')
    expect(fmtCompact(123_400)).toBe('123k')
  })
})
