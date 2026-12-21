import { describe, expect, it } from 'vitest'
import { actualKey, actualRegions, actualWeeks, olderFormula, parseActual, poQty, regionKey, weekLabel } from './actuals'
import type { HoldingPlan, OrderLine, SkuResult } from '../types'

const DEC_ON = ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08',
  '2027-09', '2027-10', '2027-11']

describe('weekLabel', () => {
  it('names the week of the month', () => {
    expect(weekLabel('2026-12-01')).toBe('Dec W1')
    expect(weekLabel('2026-12-29')).toBe('Dec W5')
  })
})

describe('actualWeeks', () => {
  it('lists the started weeks from the plan date’s week', () => {
    expect(actualWeeks('2026-12-03', DEC_ON, '2026-12-08')).toEqual(['2026-12-01', '2026-12-08'])
    expect(actualWeeks('2026-12-03', DEC_ON, '2026-12-07')).toEqual(['2026-12-01'])
  })

  it('stops at the last plan month and is empty before the plan date', () => {
    expect(actualWeeks('2026-12-03', DEC_ON, '2026-12-02')).toEqual([])
    expect(actualWeeks('2026-12-01', ['2026-12'], '2027-03-01')).toHaveLength(5)
  })
})

describe('parseActual', () => {
  it('reads cartons with up to 2 decimals, blank as clear', () => {
    expect(parseActual('')).toBeNull()
    expect(parseActual('  ')).toBeNull()
    expect(parseActual('38')).toBe(38)
    expect(parseActual('1,200.5')).toBe(1200.5)
    expect(parseActual('1.234')).toBe('invalid')
    expect(parseActual('-1')).toBe('invalid')
    expect(parseActual('abc')).toBe('invalid')
  })
})

describe('actualRegions', () => {
  // 10 a day in December from the plan date.
  const row = (city: 'YGN' | 'MDY', extra: Partial<SkuResult> = {}) =>
    ({ sap_code: '1', city, avg_sales: 310, sellable: 0, sit: 0, monthly: null, order_plan: null, ...extra }) as SkuResult
  const ygn = row('YGN', { actual_weeks: [{ start: '2026-12-01', end: '2026-12-07', cartons: 38, forecast: 70 }] })
  const mdy = row('MDY')
  const rows = new Map([
    [regionKey('1', 'YGN'), ygn],
    [regionKey('1', 'MDY'), mdy],
  ])
  const values = new Map([[actualKey('1', 'YGN', '2026-12-01'), 38]])

  it('gives a region its actual and the forecast it replaced, or the week’s forecast from the plan date', () => {
    expect(actualRegions(ygn, '2026-12-01', rows, values, '2026-12-03')).toEqual([
      { city: 'YGN', label: 'Yangon', value: 38, forecast: 70 },
    ])
    expect(actualRegions(mdy, '2026-12-01', rows, values, '2026-12-03')).toEqual([
      { city: 'MDY', label: 'Mandalay', value: null, forecast: 50 },
    ])
  })

  it('gives both regions for a row adding them together, and none for a row with no region', () => {
    const both = { ...ygn, city: null, regions: ['YGN', 'MDY'] } as SkuResult
    expect(actualRegions(both, '2026-12-01', rows, values, '2026-12-03')!.map((r) => r.city)).toEqual(['YGN', 'MDY'])
    expect(actualRegions({ ...ygn, city: null } as SkuResult, '2026-12-01', rows, values, '2026-12-03')).toBeNull()
  })
})

describe('olderFormula', () => {
  const plan = (cover: number | null | undefined) =>
    ({ skus: [{ order_plan: [{ orders: [{ date: '2026-12-01', qty: 5, moq_applied: false, cover }] }] }] }) as unknown as HoldingPlan
  it('is true when an order has no breakdown, as before orders kept the whole buffer', () => {
    expect(olderFormula(plan(12))).toBe(false)
    expect(olderFormula(plan(null))).toBe(true)
    expect(olderFormula(plan(undefined))).toBe(true)
  })
})

describe('poQty', () => {
  it('is the submitted quantity for an order worked out again, else its own', () => {
    expect(poQty({ qty: 96, original_qty: 110, recalculated: true } as OrderLine)).toBe(110)
    expect(poQty({ qty: 20, original_qty: 14 } as OrderLine)).toBe(20)
    expect(poQty({ qty: 5 } as OrderLine)).toBe(5)
  })
})
