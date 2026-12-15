import { describe, expect, it } from 'vitest'
import { readTheme } from './theme'

describe('readTheme', () => {
  it('is dark unless light was picked', () => {
    expect(readTheme(null)).toBe('dark')
    expect(readTheme('dark')).toBe('dark')
    expect(readTheme('nonsense')).toBe('dark')
    expect(readTheme('light')).toBe('light')
  })
})
