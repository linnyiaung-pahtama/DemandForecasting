import { describe, expect, it } from 'vitest'
import {
  addDays,
  fmtCompact,
  landingTotals,
  monthEnd,
  orderLandingsByMonth,
  orderLandingsByWeek,
  projectionNote,
  salesInPeriods,
  stockAtEnds,
  stockAtPeriodStarts,
  stockAtWeekStarts,
  stockByWeek,
  type StockProjection,
} from './stockByWeek'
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

describe('monthEnd', () => {
  it('gives the last day of the month, leap years included', () => {
    expect(monthEnd('2026-11')).toBe('2026-11-30')
    expect(monthEnd('2026-12')).toBe('2026-12-31')
    expect(monthEnd('2028-02')).toBe('2028-02-29')
  })
})

describe('actual sales weeks', () => {
  // Oct W3 is 15–21 Oct; 12–14 Oct sell 10 a day, leaving 670.
  const withActual = (cartons: number) =>
    sku({ actual_weeks: [{ start: '2026-10-15', end: '2026-10-21', cartons, forecast: 70 }] })

  it('sells the actual on the week’s last day instead of the forecast', () => {
    const s = withActual(30)
    const [mid, end] = stockAtEnds(s, PLAN_DATE, 'plan', ['2026-10-20', '2026-10-21'])
    expect(mid).toBeCloseTo(670)
    expect(end).toBeCloseTo(640)
    expect(salesInPeriods(s, PLAN_DATE, 'plan', [{ start: '2026-10-15', end: '2026-10-21' }])[0]).toBeCloseTo(30)
  })

  it('an actual of 0 sells nothing that week', () => {
    expect(stockAtEnds(withActual(0), PLAN_DATE, 'plan', ['2026-10-21'])[0]).toBeCloseTo(670)
  })
})

describe('stockAtEnds', () => {
  it('gives the stock left at the end of each period day', () => {
    // 20 days of October at 10 a day, then November's 310.
    const [oct, nov] = stockAtEnds(sku(), PLAN_DATE, 'plan', ['2026-10-31', '2026-11-30'])
    expect(oct).toBeCloseTo(500)
    expect(nov).toBeCloseTo(190)
  })

  it('counts the plan date’s own demand, and has no figure for a period ending before the plan date', () => {
    const [before, first] = stockAtEnds(sku(), PLAN_DATE, 'plan', ['2026-10-04', '2026-10-12'])
    expect(before).toBeNull()
    expect(first).toBeCloseTo(690)
  })

  it('adds SIT and commits on the day they land', () => {
    const s = sku({
      sit: 500,
      available: 1200,
      sit_arrivals: [
        { date: '2026-10-21', cartons: 400, source: 'sit' },
        { date: '2026-10-21', cartons: 100, source: 'commit' },
      ],
    })
    const [early, late] = stockAtEnds(s, PLAN_DATE, 'plan', ['2026-10-20', '2026-10-31'])
    expect(early).toBeCloseTo(610)
    expect(late).toBeCloseTo(1000)
  })

  it('adds planned orders on their order date plus the lead time, in the order plan only', () => {
    const s = sku({
      lead_time_days: 10,
      order_plan: [planMonth('2026-10', [{ date: '2026-10-15', qty: 400, moq_applied: false }])],
    })
    expect(stockAtEnds(s, PLAN_DATE, 'plan', ['2026-10-24', '2026-10-25'])[0]).toBeCloseTo(570)
    expect(stockAtEnds(s, PLAN_DATE, 'plan', ['2026-10-25'])[0]).toBeCloseTo(960)
    expect(stockAtEnds(s, PLAN_DATE, 'forecast', ['2026-10-25'])[0]).toBeCloseTo(560)
  })

  it('never goes below 0', () => {
    expect(stockAtEnds(sku({ sellable: 100 }), PLAN_DATE, 'plan', ['2026-10-31'])).toEqual([0])
  })

  it('has no figures when holding is not set', () => {
    expect(stockAtEnds(sku({ holding_days: null }), PLAN_DATE, 'plan', ['2026-10-31', '2026-11-30'])).toEqual([
      null,
      null,
    ])
  })
})

describe('stockAtWeekStarts', () => {
  it('is the stock before the week’s first landings and sales, so the previous week’s end', () => {
    const s = sku({ sit: 100, available: 800, sit_arrivals: [{ date: '2026-10-19', cartons: 100, source: 'sit' }] })
    const [first, second] = stockAtWeekStarts(s, PLAN_DATE, 'plan', ['2026-10-12', '2026-10-19'])
    expect(first).toBeCloseTo(700) // sellable on the plan date
    expect(second).toBeCloseTo(stockAtEnds(s, PLAN_DATE, 'plan', ['2026-10-18'])[0]!) // 630, before the SIT lands
  })

  it('starts a week holding the plan date on the plan date, and has none for a week before it', () => {
    expect(stockAtWeekStarts(sku(), '2026-10-14', 'plan', ['2026-10-05', '2026-10-12'])).toEqual([null, 700])
  })

  it('has no figures when holding is not set', () => {
    expect(stockAtWeekStarts(sku({ holding_days: null }), PLAN_DATE, 'plan', ['2026-10-12'])).toEqual([null])
  })
})

describe('stockAtPeriodStarts', () => {
  it('gives each month’s opening stock: the plan date’s sellable in the first, then the month before’s end', () => {
    const starts = stockAtPeriodStarts(sku(), PLAN_DATE, 'plan', [
      { start: '2026-09-01', end: '2026-09-30' },
      { start: '2026-10-01', end: '2026-10-31' },
      { start: '2026-11-01', end: '2026-11-30' },
    ])
    expect(starts[0]).toBeNull() // all before the plan date
    expect(starts[1]).toBeCloseTo(700)
    expect(starts[2]).toBeCloseTo(500) // 20 October days at 10
  })
})

describe('stock figures reused between calls', () => {
  it('gives the same answers for a short horizon, then a longer one, then the short one again', () => {
    const s = sku()
    const [oct] = stockAtEnds(s, PLAN_DATE, 'plan', ['2026-10-31'])
    const [oct2, dec] = stockAtEnds(s, PLAN_DATE, 'plan', ['2026-10-31', '2026-12-31'])
    expect(oct2).toBe(oct)
    expect(dec).toBeCloseTo(0) // 500 at the end of October, then 310 + 310 sold: run out
    expect(stockAtEnds(sku(), PLAN_DATE, 'plan', ['2026-12-31'])[0]).toBe(dec) // a fresh SKU agrees
  })

  it('keeps the order plan and the forecast apart for the same SKU', () => {
    const s = sku({
      lead_time_days: 0,
      order_plan: [planMonth('2026-10', [{ date: '2026-10-20', qty: 400, moq_applied: false }])],
    })
    const [inPlan] = stockAtEnds(s, PLAN_DATE, 'plan', ['2026-10-31'])
    const [inForecast] = stockAtEnds(s, PLAN_DATE, 'forecast', ['2026-10-31'])
    expect(inPlan).toBeCloseTo(900)
    expect(inForecast).toBeCloseTo(500)
  })

  it('counts days right across month ends and a leap day', () => {
    // 2028 is a leap year: 29 Feb is a day like any other.
    const s = sku({ sellable: 10000, monthly: null, avg_sales: 290 })
    const [feb] = stockAtEnds(s, '2028-02-01', 'plan', ['2028-02-29'])
    expect(feb).toBeCloseTo(10000 - 290)
  })
})

describe('salesInPeriods', () => {
  it('adds up each period’s sales from the plan date', () => {
    const sold = salesInPeriods(sku(), PLAN_DATE, 'plan', [
      { start: '2026-10-05', end: '2026-10-11' },
      { start: '2026-10-12', end: '2026-10-18' },
      { start: '2026-10-01', end: '2026-10-31' },
    ])
    expect(sold[0]).toBeNull() // all before the plan date
    expect(sold[1]).toBeCloseTo(70) // 7 days at 10
    expect(sold[2]).toBeCloseTo(200) // 12–31 Oct only
  })

  it('sells only what is on hand once stock runs out', () => {
    const sold = salesInPeriods(sku({ sellable: 100 }), PLAN_DATE, 'plan', [
      { start: '2026-10-12', end: '2026-10-18' },
      { start: '2026-10-19', end: '2026-10-25' },
    ])
    expect(sold[0]).toBeCloseTo(70)
    expect(sold[1]).toBeCloseTo(30) // only 30 left
  })

  it('has none when holding is not set', () => {
    expect(salesInPeriods(sku({ holding_days: null }), PLAN_DATE, 'plan', [{ start: PLAN_DATE, end: PLAN_DATE }])).toEqual([null])
  })
})

describe('orderLandingsByMonth', () => {
  it('puts each planned order in the month it lands', () => {
    const s = sku({
      lead_time_days: 30,
      order_plan: [planMonth('2026-10', [{ date: '2026-10-12', qty: 640, moq_applied: false }])],
    })
    expect(orderLandingsByMonth(s, 'plan').get('2026-11')).toEqual([
      { ordered: '2026-10-12', lands: '2026-11-11', cartons: 640 },
    ])
    expect(orderLandingsByMonth(s, 'plan').has('2026-10')).toBe(false)
  })
})

describe('orderLandingsByWeek', () => {
  it('puts each planned order in the week it lands (order date + lead time), order plan only', () => {
    const s = sku({
      lead_time_days: 14,
      order_plan: [
        planMonth('2026-10', [{ date: '2026-10-12', qty: 640, moq_applied: false }]),
        planMonth('2026-11', [
          { date: '2026-11-09', qty: 0, moq_applied: false },
          { date: '2026-11-10', qty: 50, moq_applied: false },
        ]),
      ],
    })
    const weeks = orderLandingsByWeek(s, 'plan')
    expect(weeks.get('2026-10-22')).toEqual([{ ordered: '2026-10-12', lands: '2026-10-26', cartons: 640 }])
    expect(weeks.get('2026-11-22')).toEqual([{ ordered: '2026-11-10', lands: '2026-11-24', cartons: 50 }])
    expect(weeks.size).toBe(2) // an order of 0 lands nothing
    expect(orderLandingsByWeek(s, 'forecast').size).toBe(0)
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

describe('stockByWeek with the weekly forecast', () => {
  it('uses the weekly demand when the SKU has it', () => {
    // October 2026's forecast weeks: 1-3, 4-10, 11-17, 18-24, 25-31; all 300 cartons in the last one (26-31 Oct)
    const weeks = [
      { start: '2026-10-01', end: '2026-10-03', cartons: 0 },
      { start: '2026-10-04', end: '2026-10-10', cartons: 0 },
      { start: '2026-10-11', end: '2026-10-17', cartons: 0 },
      { start: '2026-10-18', end: '2026-10-24', cartons: 0 },
      { start: '2026-10-25', end: '2026-10-31', cartons: 300 },
    ]
    const p = chart(stockByWeek(sku({ sellable: 1000, available: 1000, demand_weeks: weeks }), '2026-10-18', 'forecast', 2))
    expect(p.weeks[0].weekDemand).toBeCloseTo(0)
    expect(p.weeks[1].weekDemand).toBeCloseTo(300)
    expect(p.weeks[1].stock).toBeCloseTo(1000) // nothing used before 26 Oct: 25 Oct is a Sunday
  })
})

describe('projectionNote', () => {
  it('names the weekly forecast for a shaped SKU, and avg sales otherwise', () => {
    expect(projectionNote(sku())).toBe(
      'A projection from sellable stock, avg sales and the stock in transit landing on its day.',
    )
    expect(projectionNote(sku({ demand_weeks: [{ start: '2026-10-01', end: '2026-10-03', cartons: 12 }] }))).toBe(
      'A projection from sellable stock, the demand placed by the weekly forecast and the stock in transit landing on its day.',
    )
  })
})