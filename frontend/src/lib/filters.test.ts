import { describe, it, expect } from 'vitest'
import { filterSkus } from './filters'
import type { SkuFilter } from './filters'
import type { SkuResult, SkuStatus } from '../types'

function sku(
  code: string,
  supplier: string,
  status: SkuStatus,
  order_qty: number | null,
  extra: Partial<SkuResult> = {},
): SkuResult {
  return {
    sap_code: code,
    supplier,
    description: `item ${code}`,
    status,
    order_qty,
    zero_forecast: false,
    ...extra,
  } as SkuResult
}

const skus = [
  sku('1', 'B', 'NO_ORDER_NEEDED', 0),
  sku('2', 'A', 'TO_ORDER', 50),
  sku('3', 'A', 'HOLDING_NOT_SET', null),
  sku('4', 'B', 'TO_ORDER', 300, { zero_forecast: true }),
  sku('5', 'A', 'NO_DEMAND_DATA', 0),
  sku('6', 'A', 'TO_ORDER', 50, { description: 'alpha' }),
]
const none: SkuFilter = { suppliers: [], status: null, zeroForecastOnly: false }
const codes = (rows: SkuResult[]) => rows.map((s) => s.sap_code)

describe('filterSkus', () => {
  it('keeps one BU: a PG + PDG SKU is in both, a SKU without a BU in neither', () => {
    const rows = [
      sku('p', 'A', 'TO_ORDER', 1, { bu: 'PG' }),
      sku('d', 'B', 'TO_ORDER', 2, { bu: 'PDG' }),
      sku('b', 'C', 'TO_ORDER', 3, { bu: 'PG + PDG' }),
      sku('n', 'D', 'TO_ORDER', 4, { bu: null }),
    ]
    expect(codes(filterSkus(rows, { ...none, bus: ['PG'] }))).toEqual(['b', 'p'])
    expect(codes(filterSkus(rows, { ...none, bus: ['PDG'] }))).toEqual(['b', 'd'])
    expect(codes(filterSkus(rows, { ...none, bus: ['NONE'] }))).toEqual(['n'])
    expect(codes(filterSkus(rows, { ...none, bus: ['PDG', 'NONE'] }))).toEqual(['n', 'b', 'd'])
    expect(codes(filterSkus(rows, { ...none, bus: [] }))).toEqual(['n', 'b', 'd', 'p'])
  })

  it('sorts by status, then order qty descending, then supplier, then description', () => {
    // TO_ORDER: 4 (300), then 6 and 2 (50 each, same supplier, "alpha" before "item 2")
    expect(codes(filterSkus(skus, none))).toEqual(['4', '6', '2', '3', '5', '1'])
  })

  it('puts a null order qty after numbers within the same status', () => {
    const rows = [sku('a', 'A', 'HOLDING_NOT_SET', null), sku('b', 'A', 'HOLDING_NOT_SET', 0)]
    expect(codes(filterSkus(rows, none))).toEqual(['b', 'a'])
  })

  it('does not mutate its input', () => {
    const before = codes(skus)
    filterSkus(skus, none)
    expect(codes(skus)).toEqual(before)
  })

  it('filters by one supplier', () => {
    expect(codes(filterSkus(skus, { ...none, suppliers: ['B'] }))).toEqual(['4', '1'])
  })

  it('filters by picked SKUs, keeping the usual order', () => {
    expect(codes(filterSkus(skus, { ...none, skus: ['1', '6'] }))).toEqual(['6', '1'])
    expect(codes(filterSkus(skus, { ...none, skus: [] }))).toEqual(codes(filterSkus(skus, none)))
  })

  it('keeps both regions of a picked SKU', () => {
    const rows = [sku('1', 'A', 'TO_ORDER', 5, { city: 'YGN' }), sku('1', 'A', 'TO_ORDER', 4, { city: 'MDY' }),
      sku('2', 'A', 'TO_ORDER', 3)]
    expect(filterSkus(rows, { ...none, skus: ['1'] }).map((s) => s.city)).toEqual(['YGN', 'MDY'])
  })

  it('combines picked SKUs with picked principals', () => {
    expect(codes(filterSkus(skus, { ...none, suppliers: ['A'], skus: ['1', '6'] }))).toEqual(['6'])
  })

  it('filters by several suppliers, keeping the usual order', () => {
    const more = [...skus, sku('7', 'C', 'TO_ORDER', 100)]
    expect(codes(filterSkus(more, { ...none, suppliers: ['B', 'C'] }))).toEqual(['4', '7', '1'])
  })

  it('shows every supplier when none is picked', () => {
    expect(filterSkus(skus, { ...none, suppliers: [] })).toHaveLength(skus.length)
  })

  it('filters by status', () => {
    expect(codes(filterSkus(skus, { ...none, status: 'TO_ORDER' }))).toEqual(['4', '6', '2'])
  })

  it('filters to zero-forecast SKUs only', () => {
    expect(codes(filterSkus(skus, { ...none, zeroForecastOnly: true }))).toEqual(['4'])
  })

  it('combines filters', () => {
    expect(codes(filterSkus(skus, { ...none, suppliers: ['A'], status: 'TO_ORDER' }))).toEqual(['6', '2'])
  })

  it('filters and sorts on the order plan status and quantity in plan mode', () => {
    const rows = [
      sku('p', 'A', 'NO_ORDER_NEEDED', 0, { plan_status: 'TO_ORDER', plan_order_qty: 200 }),
      sku('q', 'A', 'TO_ORDER', 50, { plan_status: 'TO_ORDER', plan_order_qty: 400 }),
      sku('r', 'A', 'TO_ORDER', 90, { plan_status: 'NO_ORDER_NEEDED', plan_order_qty: 0 }),
    ]
    expect(codes(filterSkus(rows, { ...none, status: 'TO_ORDER' }))).toEqual(['r', 'q'])
    expect(codes(filterSkus(rows, { ...none, status: 'TO_ORDER' }, 'plan'))).toEqual(['q', 'p'])
    expect(codes(filterSkus(rows, none, 'plan'))).toEqual(['q', 'p', 'r'])
  })
})

describe('run-out filter', () => {
  it('keeps only rows that run out before their stock in transit', () => {
    const rows = [
      sku('A', 'P', 'TO_ORDER', 5, { runs_out_on: '2026-10-17' }),
      sku('B', 'P', 'TO_ORDER', 3, { runs_out_on: null }),
      sku('C', 'P', 'TO_ORDER', 1, { runs_out_on: '2026-10-20' }),
    ]
    expect(codes(filterSkus(rows, { ...none, runOutOnly: true }))).toEqual(['A', 'C'])
    expect(filterSkus(rows, { ...none, runOutOnly: false })).toHaveLength(3)
  })
})

describe('city filter', () => {
  it('keeps only the chosen city, and every row with no city filter', () => {
    const rows = [
      sku('A', 'P', 'TO_ORDER', 5, { city: 'YGN' }),
      sku('A', 'P', 'TO_ORDER', 3, { city: 'MDY' }),
      sku('B', 'P', 'TO_ORDER', 1, { city: 'YGN' }),
    ]
    const base = { suppliers: [], status: null, zeroForecastOnly: false }
    expect(filterSkus(rows, { ...base, city: 'MDY' }).map((s) => [s.sap_code, s.city])).toEqual([['A', 'MDY']])
    expect(filterSkus(rows, { ...base, city: null })).toHaveLength(3)
    expect(filterSkus(rows, base)).toHaveLength(3)
  })
})