import { describe, expect, it } from 'vitest'
import { groupByPrincipal, matchesSku, toggleCodes } from './skuSelection'
import type { SkuOption } from '../types'

const sku = (sap_code: string, supplier: string, description = `item ${sap_code}`): SkuOption => ({
  sap_code,
  supplier,
  description,
})

describe('groupByPrincipal', () => {
  it('groups the SKUs by principal, both in name order', () => {
    const groups = groupByPrincipal([sku('3', 'Pai', 'Cheese Ring'), sku('1', 'CFC', 'Wafer'), sku('2', 'Pai', 'Cheese Ball')])
    expect(groups.map((g) => [g.supplier, g.skus.map((s) => s.sap_code)])).toEqual([
      ['CFC', ['1']],
      ['Pai', ['2', '3']],
    ])
  })
})

describe('matchesSku', () => {
  it('matches the SAP code, description or principal, ignoring case', () => {
    const s = sku('4801111002', 'Pai', 'Pai Cheese Ball 10g')
    expect(matchesSku(s, '48011')).toBe(true)
    expect(matchesSku(s, 'cheese ball')).toBe(true)
    expect(matchesSku(s, 'PAI')).toBe(true)
    expect(matchesSku(s, 'wafer')).toBe(false)
    expect(matchesSku(s, '  ')).toBe(true)
  })
})

describe('toggleCodes', () => {
  it('leaves the codes out when keep is false, and puts them back when true', () => {
    const out = toggleCodes(new Set(['1']), ['2', '3'], false)
    expect([...out].sort()).toEqual(['1', '2', '3'])
    expect([...toggleCodes(out, ['1', '3'], true)]).toEqual(['2'])
  })
})
