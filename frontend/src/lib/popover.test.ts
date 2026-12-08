import { describe, expect, it } from 'vitest'
import { popoverShift } from './popover'

// The room a popover may use: right of the sidebar (here 210px) to the window's right edge, 8px in from each.
const room = { left: 218, right: 1432 }

describe('popoverShift', () => {
  it('leaves a popover that fits alone', () => {
    expect(popoverShift({ left: 300, right: 760 }, room)).toBe(0)
  })

  it('slides a popover out from under the sidebar', () => {
    expect(popoverShift({ left: 85, right: 545 }, room)).toBe(133)
  })

  it('slides a popover back from the right edge', () => {
    expect(popoverShift({ left: 1100, right: 1560 }, room)).toBe(-128)
  })

  it('keeps the left edge in view when the popover is wider than the room', () => {
    expect(popoverShift({ left: 1000, right: 2400 }, room)).toBe(-782)
  })
})
