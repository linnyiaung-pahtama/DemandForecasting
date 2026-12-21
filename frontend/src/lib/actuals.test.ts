import { describe, expect, it } from 'vitest'
import { actualWeeks, parseActual, poQty, weekLabel } from './actuals'
import type { OrderLine } from '../types'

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

describe('poQty', () => {
  it('is the submitted quantity for an order worked out again, else its own', () => {
    expect(poQty({ qty: 96, original_qty: 110, recalculated: true } as OrderLine)).toBe(110)
    expect(poQty({ qty: 20, original_qty: 14 } as OrderLine)).toBe(20)
    expect(poQty({ qty: 5 } as OrderLine)).toBe(5)
  })
})
