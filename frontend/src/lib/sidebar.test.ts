import { describe, expect, it } from 'vitest'
import { foldedValue, readFolded, SIDEBAR_KEY } from './sidebar'

describe('sidebar fold state', () => {
  it('is folded only when "folded" was saved', () => {
    expect(readFolded('folded')).toBe(true)
    expect(readFolded('open')).toBe(false)
    expect(readFolded(null)).toBe(false)
    expect(readFolded('junk')).toBe(false)
  })

  it('saves as "folded" or "open" under its own key', () => {
    expect(foldedValue(true)).toBe('folded')
    expect(foldedValue(false)).toBe('open')
    expect(SIDEBAR_KEY).toBe('orderplan.sidebar')
  })
})
