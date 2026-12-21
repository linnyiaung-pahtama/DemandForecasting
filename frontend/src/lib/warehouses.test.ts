import { describe, expect, it } from 'vitest'
import type { Warehouse } from '../types'
import { cleanName, fileCounts, filterWarehouses, importChanges, nameProblem, warehouseKey } from './warehouses'

const list: Warehouse[] = [
  { source: 'PG', name: 'DC-YGN01', sellable: true },
  { source: 'PG', name: 'WD-YGN01', sellable: false },
  { source: 'PDG', name: 'Damage Warehouse Pinlon - Yangon', sellable: false },
  { source: 'PDG', name: 'DC-YGN01', sellable: true },
]

describe('warehouseKey', () => {
  it('ignores case and runs of spaces, non-breaking ones too', () => {
    expect(warehouseKey('Damage\u00a0Warehouse  Pinlon - YANGON ')).toBe(warehouseKey('damage warehouse pinlon - yangon'))
    expect(cleanName('  Event\u00a0 Warehouse ')).toBe('Event Warehouse')
  })
  it('matches curly apostrophes and ß as the server does', () => {
    expect(warehouseKey('Kyaw\u2019s Store')).toBe(warehouseKey("kyaw's store"))
    expect(warehouseKey('Straße')).toBe(warehouseKey('STRASSE'))
  })
})

describe('filterWarehouses', () => {
  it('keeps one file and matches the search anywhere in the name', () => {
    expect(filterWarehouses(list, 'PDG', '').map((w) => w.name)).toEqual(['Damage Warehouse Pinlon - Yangon', 'DC-YGN01'])
    expect(filterWarehouses(list, 'all', 'ygn01').map((w) => `${w.source} ${w.name}`)).toEqual([
      'PG DC-YGN01',
      'PG WD-YGN01',
      'PDG DC-YGN01',
    ])
    expect(filterWarehouses(list, 'all', 'non-sellable').map((w) => w.name)).toEqual([
      'WD-YGN01',
      'Damage Warehouse Pinlon - Yangon',
    ])
  })
  it('counts per file', () => {
    expect(fileCounts(list)).toEqual({ all: 4, PG: 2, PDG: 2 })
  })
})

describe('importChanges', () => {
  it('splits a file into new and changed warehouses, matched by file and key', () => {
    const got = importChanges(list, [
      { source: 'PG', name: 'dc-ygn01', sellable: true },
      { source: 'PG', name: 'wd-ygn01', sellable: true },
      { source: 'PG', name: 'WX-NEW', sellable: false },
      { source: 'PDG', name: 'WD-YGN01', sellable: true },
    ])
    expect(got.changed).toEqual([{ source: 'PG', name: 'WD-YGN01', sellable: true }])
    expect(got.added).toEqual([
      { source: 'PG', name: 'WX-NEW', sellable: false },
      { source: 'PDG', name: 'WD-YGN01', sellable: true },
    ])
    expect(got.same).toBe(1)
  })
})

describe('nameProblem', () => {
  it('needs a name that is not on the list already for that file', () => {
    expect(nameProblem('  ', 'PG', list)).toBe('Enter the warehouse.')
    expect(nameProblem('dc-ygn01 ', 'PG', list)).toBe('PG DC-YGN01 is on the list already: edit it there.')
    expect(nameProblem('DC-YGN02', 'PG', list)).toBeNull()
    expect(nameProblem('x'.repeat(201), 'PDG', list)).toBe('Keep it to 200 characters.')
  })
})
