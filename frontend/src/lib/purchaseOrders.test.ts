import { describe, expect, it } from 'vitest'
import { linePieces, poCartons, principalOrders } from './purchaseOrders'
import type { POLine, PurchaseOrder, SkuResult } from '../types'

function sku(code: string, supplier: string, qty: number | null, city: 'YGN' | 'MDY' = 'YGN'): SkuResult {
  return { sap_code: code, supplier, description: `item ${code}`, city, plan_order_qty: qty } as SkuResult
}

function line(cartons: number, packing: number | null): POLine {
  return {
    sap_code: '1',
    description: 'x',
    city: 'YGN',
    cartons,
    packing_size: packing,
    moq_applied: false,
    order_date: '2026-12-14',
  }
}

describe('principalOrders', () => {
  it('counts each principal’s lines and cartons, by name, skipping rows without an order', () => {
    const skus = [
      sku('1', 'Zeta', 10),
      sku('2', 'Alpha', 5),
      sku('2', 'Alpha', 7, 'MDY'),
      sku('3', 'Alpha', 0),
      sku('4', 'Beta', null),
    ]
    expect(principalOrders(skus)).toEqual([
      { supplier: 'Alpha', lines: 2, cartons: 12 },
      { supplier: 'Zeta', lines: 1, cartons: 10 },
    ])
  })
})

describe('linePieces', () => {
  it('is cartons times packing size, or null without a packing size', () => {
    expect(linePieces(line(3, 24))).toBe(72)
    expect(linePieces(line(3, null))).toBeNull()
  })
})

describe('poCartons', () => {
  it('adds up a PO’s cartons', () => {
    expect(poCartons({ lines: [line(3, 1), line(4, null)] } as PurchaseOrder)).toBe(7)
  })
})
