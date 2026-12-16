import { describe, it, expect } from 'vitest'
import {
  flaggedSkus,
  monthBars,
  monthRangeLabel,
  nameList,
  poLinesTsv,
  principalFlags,
  runOutCounts,
  settingsLabel,
  settingsTitle,
  splitPrincipals,
  summaryTotals,
} from './principalSummary'
import type { SkuResult, SupplierSummary } from '../types'

function principal(supplier: string, extra: Partial<SupplierSummary> = {}): SupplierSummary {
  return {
    supplier,
    holding_days: 30,
    sku_count: 5,
    skus_to_order: 2,
    total_order_qty: 100,
    blocked_skus: 0,
    no_demand_skus: 0,
    zero_forecast_skus: 0,
    moq: 50,
    lead_time_days: 45,
    monthly_order_qty: null,
    twelve_month_total: null,
    order_cycle_weeks: 4,
    plan_skus_to_order: 2,
    plan_total_order_qty: 200,
    plan_monthly_order_qty: null,
    plan_twelve_month_total: null,
    ...extra,
  }
}

function sku(code: string, supplier: string, extra: Partial<SkuResult> = {}): SkuResult {
  return {
    sap_code: code,
    supplier,
    description: `item ${code}`,
    order_qty: 10,
    moq_applied: false,
    plan_order_qty: 20,
    plan_moq_applied: false,
    runs_out_on: null,
    city: null,
    ...extra,
  } as SkuResult
}

describe('settingsLabel / settingsTitle', () => {
  it('reads holding, MOQ, lead time and cycle compactly', () => {
    expect(settingsLabel(principal('A'))).toBe('30 d · 50 · 45 d · 4 wk')
    expect(settingsTitle(principal('A'))).toBe('Holding 30 days · MOQ 50 · Lead time 45 days · Every 4 weeks')
  })

  it('shows dashes for settings an older run did not record', () => {
    const s = principal('A', { moq: null, lead_time_days: null, order_cycle_weeks: null })
    expect(settingsLabel(s)).toBe('30 d · — · — · —')
  })

  it('is null when the holding is not set', () => {
    expect(settingsLabel(principal('A', { holding_days: null }))).toBeNull()
    expect(settingsTitle(principal('A', { holding_days: null }))).toMatch(/Holding not set/)
  })
})

describe('runOutCounts', () => {
  it('counts distinct SKUs per principal, whatever the region', () => {
    const counts = runOutCounts([
      sku('1', 'A', { runs_out_on: '2026-10-20', city: 'YGN' }),
      sku('1', 'A', { runs_out_on: '2026-10-22', city: 'MDY' }),
      sku('2', 'A', { runs_out_on: '2026-10-25' }),
      sku('3', 'A'),
      sku('4', 'B'),
    ])
    expect(counts.get('A')).toBe(2)
    expect(counts.has('B')).toBe(false)
  })
})

describe('principalFlags', () => {
  it('lists only the flags above 0, run-outs first', () => {
    const s = principal('A', { blocked_skus: 0, no_demand_skus: 9, zero_forecast_skus: 31 })
    expect(principalFlags(s, 3)).toEqual([
      { label: '3 run out before SIT', tone: 'red-solid' },
      { label: '9 no demand', tone: 'grey' },
      { label: '31 zero forecast', tone: 'amber' },
    ])
    expect(principalFlags(principal('B', { blocked_skus: 1 }), 1)).toEqual([
      { label: '1 runs out before SIT', tone: 'red-solid' },
      { label: '1 SKU blocked', tone: 'red' },
    ])
    expect(principalFlags(principal('C'), 0)).toEqual([])
  })
})

describe('splitPrincipals', () => {
  const big = principal('Big', { plan_total_order_qty: 900, total_order_qty: 10 })
  const small = principal('Small', { plan_total_order_qty: 50, total_order_qty: 500 })
  const idle = principal('Idle', { plan_total_order_qty: 0, total_order_qty: 0 })
  const blocked = principal('Blocked', { holding_days: null, plan_total_order_qty: null, total_order_qty: 0 })

  it('lists the largest purchase order first, then principals without holding; folds away the rest', () => {
    const split = splitPrincipals([idle, blocked, small, big], 'plan', false)
    expect(split.shown.map((s) => s.supplier)).toEqual(['Big', 'Small', 'Blocked'])
    expect(split.idle.map((s) => s.supplier)).toEqual(['Idle'])
  })

  it("orders by the chosen mode's purchase order", () => {
    expect(splitPrincipals([big, small], 'forecast', false).shown.map((s) => s.supplier)).toEqual(['Small', 'Big'])
  })

  it('lists every principal when an older run has no order plan', () => {
    const split = splitPrincipals([blocked, small, idle, big], 'plan', true)
    expect(split.shown.map((s) => s.supplier)).toEqual(['Big', 'Idle', 'Small', 'Blocked'])
    expect(split.idle).toEqual([])
  })
})

describe('summaryTotals', () => {
  it('adds up the cartons, the principals with a PO and the PO lines', () => {
    const summary = [
      principal('A', { plan_total_order_qty: 300 }),
      principal('B', { plan_total_order_qty: 0 }),
      principal('C', { holding_days: null, plan_total_order_qty: null }),
      principal('D', { holding_days: null, plan_total_order_qty: null }),
    ]
    const lines = new Map([['A', [sku('1', 'A'), sku('2', 'A', { city: 'YGN' }), sku('2', 'A', { city: 'MDY' })]]])
    expect(summaryTotals(summary, lines, 'plan')).toEqual({
      cartons: 300,
      principalsWithPo: 1,
      lines: 3,
      blocked: ['C', 'D'],
    })
  })
})

describe('nameList', () => {
  it('joins names and shortens a long list', () => {
    expect(nameList([])).toBe('')
    expect(nameList(['OMI'])).toBe('OMI')
    expect(nameList(['OMI', 'CFC'])).toBe('OMI and CFC')
    expect(nameList(['A', 'B', 'C', 'D', 'E'])).toBe('A, B and 3 more')
    expect(nameList(['A', 'B', 'C'], 3)).toBe('A, B and C')
  })
})

describe('monthRangeLabel', () => {
  it('names the first and last plan month', () => {
    expect(monthRangeLabel(['2026-10', '2026-11', '2027-09'])).toBe('Next 3 months, Oct to Sep')
    expect(monthRangeLabel([])).toBe('Next 12 months')
  })
})

describe('monthBars', () => {
  const months = ['2026-10', '2026-11', '2026-12', '2027-01']

  it('scales order months to the largest, keeps empty months flat and marks the first month', () => {
    const bars = monthBars([200, null, 0, 100], months, 20)
    expect(bars.map((b) => [b.kind, b.height, b.first])).toEqual([
      ['order', 20, true],
      ['not-order', 3, false],
      ['zero', 3, false],
      ['order', 10, false],
    ])
    expect(bars.map((b) => b.title)).toEqual([
      'Oct 2026: 200 cartons',
      'Nov 2026: no order date',
      'Dec 2026: 0 cartons',
      'Jan 2027: 100 cartons',
    ])
  })

  it('draws flat bars when nothing is calculated', () => {
    const bars = monthBars(null, months)
    expect(bars.every((b) => b.kind === 'none' && b.height === 3 && !b.first)).toBe(true)
    expect(bars[0].title).toBe('Oct 2026: not calculated')
  })

  it('never draws a tiny order below the flat bar height', () => {
    expect(monthBars([1000, 1], months.slice(0, 2), 26)[1].height).toBe(3)
  })
})

describe('poLinesTsv', () => {
  const lines = [
    sku('3202111001', 'A', { description: 'Fish\tpaste\n(1x5)', plan_order_qty: 1400, city: 'YGN' }),
    sku('3202111002', 'A', { plan_order_qty: 540, order_qty: 7, city: 'MDY' }),
  ]

  it('writes a header row and one tab-separated row per line, with the region for split runs', () => {
    expect(poLinesTsv(lines, 'plan', true, '2026-10-12')).toBe(
      [
        'SAP Code\tDescription\tRegion\tCartons\tOrder date',
        '3202111001\tFish paste (1x5)\tYangon\t1400\t2026-10-12',
        '3202111002\titem 3202111002\tMandalay\t540\t2026-10-12',
      ].join('\n'),
    )
  })

  it("leaves out the region for a run that isn't split and uses the chosen mode's quantity", () => {
    expect(poLinesTsv(lines.slice(1), 'forecast', false, '2026-10-12')).toBe(
      'SAP Code\tDescription\tCartons\tOrder date\n3202111002\titem 3202111002\t7\t2026-10-12',
    )
  })
})

describe('flaggedSkus', () => {
  it('lists each flagged SKU once, with the same rules as the counts, run-outs first', () => {
    const list = flaggedSkus([
      sku('1', 'A', { city: 'YGN', status: 'TO_ORDER', runs_out_on: '2026-10-20', runs_out_arrival: '2026-10-26' }),
      sku('1', 'A', { city: 'MDY', status: 'TO_ORDER', zero_forecast: true }),
      sku('2', 'A', { city: 'YGN', status: 'NO_DEMAND_DATA' }),
      sku('2', 'A', { city: 'MDY', status: 'NO_DEMAND_DATA' }),
      sku('3', 'A', { city: 'YGN', status: 'NO_DEMAND_DATA' }), // demand in Mandalay: not "no demand"
      sku('3', 'A', { city: 'MDY', status: 'TO_ORDER' }),
      sku('4', 'A', { city: 'YGN', status: 'HOLDING_NOT_SET' }),
    ])
    expect(list.map((f) => [f.sap_code, f.flags.map((x) => x.label)])).toEqual([
      ['1', ['Runs out before SIT', 'Zero forecast']],
      ['4', ['Blocked']],
      ['2', ['No demand']],
    ])
    expect(list[0].flags[0].note).toBe('Yangon: runs out 20 Oct, before SIT arriving 26 Oct')
    expect(list[0].row.city).toBe('YGN') // the link opens the flagged region
  })
})