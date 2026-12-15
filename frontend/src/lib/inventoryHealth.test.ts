import { describe, expect, it } from 'vitest'
import { coverBuckets, coverDays, inventoryHealth } from './inventoryHealth'
import type { HoldingPlan, SkuResult } from '../types'

function sku(over: Partial<SkuResult>): SkuResult {
  return {
    sap_code: '1',
    supplier: 'Alpha',
    description: 'item',
    city: 'YGN',
    sellable: 0,
    sit: 0,
    available: 0,
    avg_sales: null,
    buffer: null,
    holding_days: 30,
    plan_order_qty: 0,
    runs_out_on: null,
    runs_out_arrival: null,
    ...over,
  } as SkuResult
}

const plan = (skus: SkuResult[]) => ({ skus }) as HoldingPlan

describe('coverDays', () => {
  it('is sellable + SIT over a day of average sales, or null with no sales', () => {
    expect(coverDays(sku({ available: 50, avg_sales: 30 }))).toBe(50)
    expect(coverDays(sku({ available: 10, avg_sales: 0 }))).toBeNull()
    expect(coverDays(sku({ available: 10, avg_sales: null }))).toBeNull()
  })
})

describe('coverBuckets', () => {
  it('counts rows with sales into cover bands', () => {
    const b = coverBuckets([
      sku({ available: 0, avg_sales: 30 }), // out
      sku({ available: 10, avg_sales: 30 }), // 10 d
      sku({ available: 45, avg_sales: 30 }), // 45 d
      sku({ available: 400, avg_sales: 30 }), // 400 d
      sku({ available: 9, avg_sales: null }), // no sales: left out
    ])
    expect(b.map((x) => x.count)).toEqual([1, 1, 0, 1, 0, 0, 1])
    expect(b.map((x) => x.label)).toEqual(['Out', '< 2 wk', '2–4 wk', '1–2 mo', '2–3 mo', '3–6 mo', '> 6 mo'])
  })
})

describe('inventoryHealth', () => {
  it('lists run-outs by date, with the gap until the SIT lands', () => {
    const h = inventoryHealth(
      plan([
        sku({ sap_code: '2', runs_out_on: '2026-12-20', runs_out_arrival: '2026-12-27' }),
        sku({ sap_code: '1', runs_out_on: '2026-12-15', runs_out_arrival: '2026-12-16' }),
      ]),
    )
    expect(h.runOuts.map((r) => [r.sku.sap_code, r.gapDays])).toEqual([
      ['1', 1],
      ['2', 7],
    ])
    expect(h.runOutSkus).toBe(2)
  })

  it('flags overstock above 2.5 × holding, most stock first', () => {
    const h = inventoryHealth(
      plan([
        sku({ sap_code: '1', available: 70, avg_sales: 30, holding_days: 30 }), // 70 d: not over 2.5 × 30 = 75
        sku({ sap_code: '2', available: 90, avg_sales: 30, holding_days: 30 }), // 90 d: over
        sku({ sap_code: '3', available: 900, avg_sales: 30, holding_days: 30 }),
        sku({ sap_code: '4', available: 900, avg_sales: 30, holding_days: null }), // no holding: not judged
      ]),
    )
    expect(h.overstock.map((r) => [r.sku.sap_code, r.coverDays])).toEqual([
      ['3', 900],
      ['2', 90],
    ])
  })

  it('suggests moving surplus from the other city to one that runs short', () => {
    const h = inventoryHealth(
      plan([
        // Yangon is short (runs out); Mandalay has 200 sellable, buffer 30, a month of sales 30: surplus 140
        sku({ sap_code: '9', city: 'YGN', avg_sales: 60, buffer: 60, available: 20, plan_order_qty: 100,
          runs_out_on: '2026-12-20', runs_out_arrival: '2026-12-30' }),
        sku({ sap_code: '9', city: 'MDY', avg_sales: 30, buffer: 30, sellable: 200, available: 200 }),
        // short but the other city has no surplus
        sku({ sap_code: '8', city: 'YGN', avg_sales: 30, buffer: 30, available: 5 }),
        sku({ sap_code: '8', city: 'MDY', avg_sales: 30, buffer: 30, sellable: 40, available: 40 }),
      ]),
    )
    expect(h.transfers).toEqual([{ sku: expect.objectContaining({ sap_code: '9', city: 'YGN' }), from: 'MDY', qty: 100 }])
  })

  it('adds up stock on hand and in transit', () => {
    const h = inventoryHealth(plan([sku({ sellable: 10, sit: 5 }), sku({ sap_code: '2', sellable: 7, sit: 0 })]))
    expect([h.sellable, h.sit]).toEqual([17, 5])
  })
})
