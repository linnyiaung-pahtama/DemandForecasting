import { describe, expect, it } from 'vitest'
import { qtyFor, readUnit } from './units'

describe('qtyFor', () => {
  it('leaves cartons as they are', () => {
    const q = qtyFor('ctn', 30)
    expect(q.unit).toBe('ctn')
    expect(q.short).toBe('ctn')
    expect(q.of(8.8)).toBe(8.8)
    expect(q.fmt(8.8)).toBe('8.8')
    expect(q.fmt(1000)).toBe('1,000')
    expect(q.exact(38.15)).toBe('38.15')
  })

  it('shows pieces as cartons times the UOM, in whole pieces', () => {
    const q = qtyFor('pcs', 30)
    expect(q.unit).toBe('pcs')
    expect(q.short).toBe('pcs')
    expect(q.word).toBe('pieces')
    expect(q.of(1000)).toBe(30000)
    expect(q.fmt(1000)).toBe('30,000')
    expect(q.fmt(8.8)).toBe('264')
    expect(q.fmt(39.4)).toBe('1,182')
    expect(q.fmt(0.11)).toBe('3') // 3.3 pieces: never a fraction of a piece
    expect(q.exact(38.15)).toBe('1,145') // 1,144.5 rounds up
  })

  it('never shows minus zero', () => {
    expect(qtyFor('pcs', 30).fmt(-0.001)).toBe('0')
  })

  it('keeps a SKU without a usable UOM in cartons', () => {
    for (const packing of [null, 0, -5]) {
      const q = qtyFor('pcs', packing)
      expect(q.unit).toBe('ctn')
      expect(q.short).toBe('ctn') // so its figures say ctn even with Pcs picked
      expect(q.fmt(8.8)).toBe('8.8')
    }
  })
})

describe('readUnit', () => {
  it('is pieces only when pieces were saved', () => {
    expect(readUnit('pcs')).toBe('pcs')
    expect(readUnit('ctn')).toBe('ctn')
    expect(readUnit(null)).toBe('ctn')
    expect(readUnit('boxes')).toBe('ctn')
  })
})
