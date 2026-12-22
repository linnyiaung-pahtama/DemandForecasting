// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import VersionSwitch from './VersionSwitch'
import type { RunRecord } from '../types'

const plan = (over: Partial<RunRecord>) => ({ submitted_at: null, saved_at: '2026-12-16T10:00:00', ...over }) as RunRecord

afterEach(cleanup)

describe('VersionSwitch', () => {
  it('shows the submitted plan beside the updated one when only actual sales changed it', () => {
    render(
      <VersionSwitch
        run={plan({
          submitted_at: '2026-12-16T11:00:00',
          edit_count: 0,
          version: 'updated',
          actuals: [{ sap_code: '1', city: 'YGN', week: '2026-12-15', cartons: 3 }],
        })}
        onShow={() => {}}
      />,
    )
    const group = screen.getByRole('group', { name: 'Which plan' })
    expect(group.textContent).toMatch(/Submitted plan/)
    expect(group.textContent).toMatch(/1 week of actual sales/)
  })

  it('lets a draft with actual sales be seen as saved (forecast only) or edited, and back', () => {
    const onShow = vi.fn()
    const actuals = [
      { sap_code: '1', city: 'YGN' as const, week: '2026-12-15', cartons: 3 },
      { sap_code: '1', city: 'YGN' as const, week: '2026-12-22', cartons: 4 },
    ]
    render(<VersionSwitch run={plan({ version: 'updated', actuals })} onShow={onShow} />)
    const withActuals = screen.getByRole('button', { name: /Edited plan · 2 weeks of actual sales/ })
    expect(withActuals.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Saved plan' }))
    expect(onShow).toHaveBeenCalledWith('original')
    cleanup()
    render(<VersionSwitch run={plan({ version: 'original', actuals })} onShow={onShow} />)
    expect(screen.getByRole('button', { name: 'Saved plan' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /Edited plan/ }))
    expect(onShow).toHaveBeenCalledWith('updated')
  })

  it('shows nothing for a plan whose orders never changed', () => {
    render(<VersionSwitch run={plan({ version: 'original', actuals: [] })} onShow={() => {}} />)
    render(<VersionSwitch run={plan({ submitted_at: '2026-12-16T11:00:00', edit_count: 0, actuals: [] })} onShow={() => {}} />)
    expect(screen.queryByRole('group', { name: 'Which plan' })).toBeNull()
  })
})
