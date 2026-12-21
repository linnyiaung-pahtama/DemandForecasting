import { describe, expect, it } from 'vitest'
import { daysOfHolding, periodLedger, roundLedger } from './ledger'
import type { MonthPlan, OrderLine, SkuResult } from '../types'

// The plan date, 12 Oct 2026, is in Oct W2 (8-14 Oct). 310 cartons a month: 10 a day in October.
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

// 700 on hand; 20 in transit on 14 Oct and a commit of 5 on 21 Oct; a 1,000 order on 12 Oct landing a week later.
function sku(extra: Partial<SkuResult> = {}): SkuResult {
  return {
    sap_code: '1001',
    supplier: 'Acme',
    description: 'Fish paste',
    sellable: 700,
    sit: 25,
    available: 725,
    avg_sales: 310,
    buffer: 300,
    holding_days: 30,
    lead_time_days: 7,
    monthly: null,
    order_plan: [planMonth('2026-10', [{ date: '2026-10-12', qty: 1000, moq_applied: true }])],
    sit_arrivals: [
      { date: '2026-10-14', cartons: 20, source: 'sit' },
      { date: '2026-10-21', cartons: 5, source: 'commit' },
    ],
    ...extra,
  } as SkuResult
}

const WEEKS = [
  { key: '2026-10-01', start: '2026-10-01', end: '2026-10-07' }, // before the plan date
  { key: '2026-10-08', start: '2026-10-08', end: '2026-10-14' }, // holds the plan date: counted from it
  { key: '2026-10-15', start: '2026-10-15', end: '2026-10-21' },
]

describe('periodLedger', () => {
  it('gives each week its opening, arrivals, sales and closing, which add up', () => {
    const [before, first, second] = periodLedger(sku(), PLAN_DATE, 'plan', WEEKS, 'week')
    expect(before).toBeNull()
    expect(first).toMatchObject({ opening: 700, sit: 20, commit: 0, lands: 0, sold: 30, closing: 690 })
    expect(second).toMatchObject({ opening: 690, sit: 0, commit: 5, lands: 1000, sold: 70, closing: 1625 })
    expect(second!.landings).toEqual([{ ordered: '2026-10-12', lands: '2026-10-19', cartons: 1000 }])
    for (const p of [first!, second!]) expect(p.opening + p.sit + p.commit + p.lands - p.sold).toBeCloseTo(p.closing)
  })

  it('works by month too, from the plan date', () => {
    const [oct] = periodLedger(sku(), PLAN_DATE, 'plan', [{ key: '2026-10', start: '2026-10-01', end: '2026-10-31' }], 'month')
    expect(oct).toMatchObject({ opening: 700, sit: 20, commit: 5, lands: 1000, sold: 200, closing: 1525 })
  })

  it('has nothing when holding is not set', () => {
    expect(periodLedger(sku({ holding_days: null }), PLAN_DATE, 'plan', WEEKS, 'week')).toEqual([null, null, null])
  })
})

describe('roundLedger', () => {
  const p = { opening: 19.4, sit: 2, commit: 0, lands: 0, landings: [], sold: 6.6, closing: 14.8 }

  it('rounds to whole cartons and takes sold from the rest, so the column still adds up', () => {
    expect(roundLedger(p, 'ctn')).toMatchObject({ opening: 19, sit: 2, sold: 6, closing: 15 })
  })

  it('leaves pieces as they are', () => {
    expect(roundLedger(p, 'pcs')).toEqual(p)
  })
})

describe('daysOfHolding', () => {
  it('is stock over average monthly sales times 30, in whole days', () => {
    expect(daysOfHolding(64, 96)).toBe(20) // 64 / 96 * 30 = 20
    expect(daysOfHolding(150, 90)).toBe(50)
    expect(daysOfHolding(10, 7)).toBe(43) // 42.86 rounds to 43
  })

  it('is 0 with no stock left', () => {
    expect(daysOfHolding(0, 90)).toBe(0)
  })

  it('has no value without sales', () => {
    expect(daysOfHolding(64, null)).toBeNull()
    expect(daysOfHolding(64, 0)).toBeNull()
  })
})
