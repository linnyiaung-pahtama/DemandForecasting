import { describe, expect, it } from 'vitest'
import {
  blockedSkus,
  buChoices,
  busLabel,
  principalsLabel,
  skuChoices,
  skusLabel,
  DEFAULT_COLUMNS,
  readColumns,
  BAR_FLAT,
  BAR_MAX,
  BAR_MIN,
  demandBars,
  demandTitle,
  groupByPrincipal,
  listNames,
  monthDatesLine,
  nextOrder,
  poCartons,
  skuSettingsLine, ROW_CHUNK, rowsToDraw } from './planView'
import type { DemandValue, MonthPlan, OrderLine, SkuResult } from '../types'

const line = (date: string, qty: number, moq_applied = false): OrderLine => ({ date, qty, moq_applied })

const month = (key: string, order: number | null, orders: OrderLine[] = [], order_month = true): MonthPlan => ({
  month: key,
  opening: 0,
  demand: 0,
  order,
  moq_applied: false,
  closing: 0,
  order_month,
  orders,
  arrivals: null,
})

function sku(code: string, supplier: string, extra: Partial<SkuResult> = {}): SkuResult {
  return {
    sap_code: code,
    supplier,
    description: `item ${code}`,
    city: null,
    holding_days: 30,
    moq: 50,
    lead_time_days: 45,
    order_cycle_weeks: 4,
    status: 'TO_ORDER',
    order_qty: 0,
    moq_applied: false,
    monthly: [month('2026-10', 0)],
    plan_status: 'TO_ORDER',
    plan_order_qty: 0,
    plan_moq_applied: false,
    order_plan: [month('2026-10', 0, [line('2026-10-12', 0)])],
    next_calc_date: '2026-11-26',
    demand_values: [],
    zero_forecast: false,
    runs_out_on: null,
    ...extra,
  } as SkuResult
}

describe('poCartons', () => {
  it('sums the next-order quantities of the chosen mode, ignoring rows not calculated', () => {
    const rows = [
      sku('1', 'A', { plan_order_qty: 400, order_qty: 100 }),
      sku('2', 'A', { plan_order_qty: 0, order_qty: 50 }),
      sku('3', 'A', { plan_order_qty: null, order_qty: null }),
    ]
    expect(poCartons(rows, 'plan')).toBe(400)
    expect(poCartons(rows, 'forecast')).toBe(150)
    expect(poCartons([], 'plan')).toBe(0)
  })
})

describe('groupByPrincipal', () => {
  it('groups rows by principal, largest purchase order first, keeping row order inside a group', () => {
    const rows = [
      sku('1', 'Small', { plan_order_qty: 300 }),
      sku('2', 'Big', { plan_order_qty: 200 }),
      sku('3', 'Big', { plan_order_qty: 200 }),
      sku('4', 'Blocked', { plan_order_qty: null, holding_days: null }),
      sku('5', 'Nothing', { plan_order_qty: 0 }),
      sku('6', 'Small', { plan_order_qty: 0 }),
    ]
    const groups = groupByPrincipal(rows, 'plan', ['Blocked'])
    expect(groups.map((g) => [g.supplier, g.poCartons, g.blocked])).toEqual([
      ['Big', 400, false],
      ['Small', 300, false],
      ['Blocked', 0, true],
      ['Nothing', 0, false],
    ])
    expect(groups[1].rows.map((s) => s.sap_code)).toEqual(['1', '6'])
  })

  it('treats a principal whose rows all lack holding as blocked', () => {
    const groups = groupByPrincipal([sku('1', 'X', { holding_days: null })], 'plan')
    expect(groups[0].blocked).toBe(true)
  })
})

describe('skuSettingsLine', () => {
  it('lists holding, MOQ, lead time and order cycle', () => {
    expect(skuSettingsLine(sku('1', 'A'))).toBe('Holding 30 d · MOQ 50 · Lead time 45 d · Every 4 weeks')
    expect(skuSettingsLine(sku('1', 'A', { order_cycle_weeks: 1, lead_time_days: null, moq: 1000 }))).toBe(
      'Holding 30 d · MOQ 1,000 · Lead time not set · Every week',
    )
  })

  it('leaves out the order cycle for runs saved before it, and is null when holding is not set', () => {
    expect(skuSettingsLine(sku('1', 'A', { order_cycle_weeks: null }))).toBe(
      'Holding 30 d · MOQ 50 · Lead time 45 d',
    )
    expect(skuSettingsLine(sku('1', 'A', { holding_days: null }))).toBeNull()
  })
})

describe('nextOrder', () => {
  const plan = [
    month('2026-10', 400, [line('2026-10-12', 400, true), line('2026-11-09', 0)]),
    month('2026-11', 300, [line('2026-11-09', 300)]),
  ]

  it('is the first order of the order plan with its date', () => {
    const s = sku('1', 'A', { plan_order_qty: 400, plan_moq_applied: true, order_plan: plan })
    expect(nextOrder(s, 'plan', '2026-10-12')).toEqual({ kind: 'order', qty: 400, date: '2026-10-12', moqApplied: true })
  })

  it('is none with the next order date as the next check when the first order is 0', () => {
    const s = sku('1', 'A', {
      plan_order_qty: 0,
      order_plan: [month('2026-10', 0, [line('2026-10-12', 0), line('2026-11-09', 120)])],
    })
    expect(nextOrder(s, 'plan', '2026-10-12')).toEqual({ kind: 'none', nextCheck: '2026-11-09' })
    const single = sku('2', 'A', { plan_order_qty: 0, order_plan: [month('2026-10', 0, [line('2026-10-12', 0)])] })
    expect(nextOrder(single, 'plan', '2026-10-12')).toEqual({ kind: 'none', nextCheck: null })
  })

  it('is not calculated when holding is not set', () => {
    const s = sku('1', 'A', { holding_days: null, plan_order_qty: null, order_plan: [month('2026-10', null)] })
    expect(nextOrder(s, 'plan', '2026-10-12')).toEqual({ kind: 'blocked' })
    expect(nextOrder(sku('2', 'A', { order_qty: null }), 'forecast', '2026-10-12')).toEqual({ kind: 'blocked' })
  })

  it('uses the first month order and the next calculation date in the forecast', () => {
    const s = sku('1', 'A', { order_qty: 150, moq_applied: false, monthly: [month('2026-10', 150)] })
    expect(nextOrder(s, 'forecast', '2026-10-12')).toEqual({
      kind: 'order',
      qty: 150,
      date: '2026-10-12',
      moqApplied: false,
    })
    expect(nextOrder(sku('2', 'A'), 'forecast', '2026-10-12')).toEqual({ kind: 'none', nextCheck: '2026-11-26' })
  })
})

describe('demandBars', () => {
  const value = (m: string, source: DemandValue['source'], v: number | null, valid = v !== null && v > 0) => ({
    month: m,
    source,
    value: v,
    valid,
  })
  const s = sku('1', 'A', {
    demand_values: [
      value('2026-07', 'actual', 100),
      value('2026-08', 'actual', 0),
      value('2026-09', 'actual', 200),
      value('2026-10', 'forecast', 50),
      value('2026-11', 'forecast', 1),
      // 2026-12 missing
    ],
  })
  const bars = demandBars(s, ['2026-07', '2026-08', '2026-09'], ['2026-10', '2026-11', '2026-12'])

  it('scales counted values to the largest one, with a minimum height', () => {
    expect(bars.map((b) => b.height)).toEqual([BAR_MAX / 2, BAR_FLAT, BAR_MAX, Math.round(BAR_MAX / 4), BAR_MIN, BAR_FLAT])
  })

  it('marks the source and whether each value is counted', () => {
    expect(bars.map((b) => b.source)).toEqual(['actual', 'actual', 'actual', 'forecast', 'forecast', 'forecast'])
    expect(bars.map((b) => b.counted)).toEqual([true, false, true, true, true, false])
    expect(bars[5].value).toBeNull()
  })

  it('draws flat bars only when nothing is counted', () => {
    const empty = demandBars(sku('2', 'A'), ['2026-07'], ['2026-10'])
    expect(empty.map((b) => [b.height, b.counted])).toEqual([
      [BAR_FLAT, false],
      [BAR_FLAT, false],
    ])
  })

  it('lists the six values for the hover text', () => {
    expect(demandTitle(bars)).toBe(
      'Actual sales: Jul 2026 100, Aug 2026 0 (not counted), Sep 2026 200. ' +
        'Forecast: Oct 2026 50, Nov 2026 1, Dec 2026 — (not counted)',
    )
  })
})

describe('monthDatesLine', () => {
  it('lists the days of the orders above 0 with the month once', () => {
    expect(monthDatesLine(month('2026-10', 500, [line('2026-10-12', 300), line('2026-10-26', 200)]))).toBe('12 · 26 Oct')
    expect(monthDatesLine(month('2026-10', 300, [line('2026-10-12', 300), line('2026-10-26', 0)]))).toBe('12 Oct')
  })

  it('lists every order date when all orders are 0, and nothing without dated orders', () => {
    expect(monthDatesLine(month('2027-03', 0, [line('2027-03-01', 0), line('2027-03-29', 0)]))).toBe('1 · 29 Mar')
    expect(monthDatesLine(month('2026-10', 150))).toBe('')
  })
})

describe('listNames', () => {
  it('joins names in a sentence, cutting long lists short', () => {
    expect(listNames([])).toBe('')
    expect(listNames(['OMI'])).toBe('OMI')
    expect(listNames(['OMI', 'CFC'])).toBe('OMI and CFC')
    expect(listNames(['A', 'B', 'C'])).toBe('A, B and C')
    expect(listNames(['A', 'B', 'C', 'D', 'E'])).toBe('A, B, C and 2 more')
  })
})

describe('readColumns', () => {
  it('shows actual sales, sales forecast and stock as numbers by default', () => {
    expect(DEFAULT_COLUMNS).toEqual({ actual: true, forecast: true, stock: true, settings: false })
    expect(readColumns(null)).toEqual(DEFAULT_COLUMNS)
  })

  it("restores the planner's saved choice", () => {
    const saved = JSON.stringify({ actual: false, forecast: true, stock: false, settings: true })
    expect(readColumns(saved)).toEqual({ actual: false, forecast: true, stock: false, settings: true })
  })

  it('falls back to the default for each group missing or not true/false', () => {
    expect(readColumns(JSON.stringify({ actual: false, stock: 'yes' }))).toEqual({
      actual: false,
      forecast: true,
      stock: true,
      settings: false,
    })
  })

  it('ignores a value that is not a JSON object', () => {
    expect(readColumns('not json')).toEqual(DEFAULT_COLUMNS)
    expect(readColumns('[true]')).toEqual(DEFAULT_COLUMNS)
    expect(readColumns('null')).toEqual(DEFAULT_COLUMNS)
  })
})

describe('principalsLabel', () => {
  it('says all principals when none is picked', () => {
    expect(principalsLabel([])).toBe('All principals')
  })

  it('names a single principal', () => {
    expect(principalsLabel(['OMI'])).toBe('OMI')
  })

  it('counts two or more', () => {
    expect(principalsLabel(['OMI', 'CFC'])).toBe('2 principals')
    expect(principalsLabel(['OMI', 'CFC', 'Honesty'])).toBe('3 principals')
  })
})

describe('skuChoices', () => {
  const skus = [
    sku('3', 'B', { description: 'Cola' }),
    sku('1', 'A', { description: 'Tea', city: 'YGN' }),
    sku('1', 'A', { description: 'Tea', city: 'MDY' }),
    sku('2', 'A', { description: 'Coffee' }),
  ]

  it('lists each SKU once, by principal then description, with its rows in the run', () => {
    expect(skuChoices(skus, [])).toEqual([
      { code: '2', description: 'Coffee', supplier: 'A', rows: 1 },
      { code: '1', description: 'Tea', supplier: 'A', rows: 2 },
      { code: '3', description: 'Cola', supplier: 'B', rows: 1 },
    ])
  })

  it('lists only the picked principals\' SKUs when principals are picked', () => {
    expect(skuChoices(skus, ['B']).map((c) => c.code)).toEqual(['3'])
  })
})

describe('skusLabel', () => {
  it('says all SKUs when none is picked', () => {
    expect(skusLabel([])).toBe('All SKUs')
  })

  it('names a single SKU by its SAP code', () => {
    expect(skusLabel(['3401111006'])).toBe('3401111006')
  })

  it('counts two or more', () => {
    expect(skusLabel(['1', '2'])).toBe('2 SKUs')
  })
})

describe('buChoices', () => {
  it('lists PG and PDG with their rows (a PG + PDG row counts in both), and No BU only when some row has none', () => {
    const rows = [{ bu: 'PG' }, { bu: 'PG' }, { bu: 'PDG' }, { bu: 'PG + PDG' }, { bu: null }, {}] as SkuResult[]
    expect(buChoices(rows)).toEqual([
      { key: 'PG', label: 'PG', rows: 3 },
      { key: 'PDG', label: 'PDG', rows: 2 },
      { key: 'NONE', label: 'No BU', rows: 2 },
    ])
    expect(buChoices([{ bu: 'PDG' }] as SkuResult[]).map((c) => c.key)).toEqual(['PG', 'PDG'])
  })
})

describe('busLabel', () => {
  it('reads "All BUs", or the picked BUs by name', () => {
    expect(busLabel([])).toBe('All BUs')
    expect(busLabel(['PDG'])).toBe('PDG')
    expect(busLabel(['PG', 'NONE'])).toBe('PG, No BU')
  })
})

describe('rowsToDraw', () => {
  it('draws the first chunk of rows, and more as they are asked for', () => {
    expect(rowsToDraw(293, ROW_CHUNK, -1)).toBe(ROW_CHUNK)
    expect(rowsToDraw(293, ROW_CHUNK * 2, -1)).toBe(ROW_CHUNK * 2)
  })

  it('never more than there are', () => {
    expect(rowsToDraw(12, ROW_CHUNK, -1)).toBe(12)
    expect(rowsToDraw(293, Infinity, -1)).toBe(293)
  })

  it('always reaches the open row, so a link to a SKU far down still shows it', () => {
    expect(rowsToDraw(293, ROW_CHUNK, 200)).toBe(201)
  })
})

describe('blockedSkus', () => {
  const row = (sap_code: string, supplier: string, holding_days: number | null, city: 'YGN' | 'MDY' | null = null) =>
    ({ sap_code, supplier, holding_days, city }) as SkuResult

  it('counts the SKUs with no holding by principal, a principal with only some of them included', () => {
    const skus = [row('1', 'CFC', null, 'YGN'), row('1', 'CFC', null, 'MDY'), row('2', 'CFC', 30), row('3', 'OMI', null)]
    expect(blockedSkus(skus, ['1', '3'])).toEqual({
      skus: 2,
      rows: 3,
      principals: [
        { supplier: 'CFC', skus: 1 },
        { supplier: 'OMI', skus: 1 },
      ],
    })
  })

  it('goes by the rows with no holding for a plan saved before SKU settings', () => {
    expect(blockedSkus([row('1', 'CFC', null), row('2', 'CFC', 30)], undefined)).toEqual({
      skus: 1,
      rows: 1,
      principals: [{ supplier: 'CFC', skus: 1 }],
    })
  })
})