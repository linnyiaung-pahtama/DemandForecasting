// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import RunHeader from './RunHeader'
import type { RunRecord } from '../types'

function plan(over: Partial<RunRecord>): RunRecord {
  return {
    id: 261216100000,
    created_at: '2026-12-16T10:00:00',
    file_name: 'data.xlsx',
    sales_file_name: 'sales.xlsx',
    pg_file_name: 'pg.xlsx',
    pdg_file_name: 'pdg.xlsx',
    sit_file_name: 'sit.xlsx',
    plan_date: '2026-12-16',
    sku_count: 1,
    submitted_at: null,
    saved_at: null,
    parsed: { skus: [], warnings: [], commits: [], excluded_skus: [] },
    actual: { warnings: [] },
    stock: null,
    result: { plan_date: '2026-12-16', skus: [{ supplier: 'CFC', city: null, order_plan: [] }], plan_months: [], settings_used: [] },
    ...over,
  } as unknown as RunRecord
}

function show(
  run: RunRecord,
  handlers: { onSave?: () => void; onSubmit?: () => void; onShowVersion?: (v: 'original' | 'updated') => void } = {},
) {
  render(
    <MemoryRouter>
      <RunHeader
        run={run}
        isLatest={false}
        mode="plan"
        busy={false}
        submitting={false}
        saving={false}
        onRecalculate={() => {}}
        onSubmit={handlers.onSubmit ?? (() => {})}
        onSave={handlers.onSave ?? (() => {})}
        onShowVersion={handlers.onShowVersion ?? (() => {})}
      />
    </MemoryRouter>,
  )
}

afterEach(cleanup)

describe('RunHeader version switch', () => {
  it('shows the submitted plan beside the updated one when only actual sales changed it', () => {
    show(
      plan({
        saved_at: '2026-12-16T10:00:00',
        submitted_at: '2026-12-16T11:00:00',
        edit_count: 0,
        version: 'updated',
        actuals: [{ sap_code: '1', city: 'YGN', week: '2026-12-15', cartons: 3 }],
      }),
    )
    const group = screen.getByRole('group', { name: 'Which plan' })
    expect(group.textContent).toMatch(/Submitted plan/)
    expect(group.textContent).toMatch(/1 week of actual sales/)
  })

  it('lets a draft with actual sales be seen on its forecast only, and back', () => {
    const onShowVersion = vi.fn()
    const actuals = [
      { sap_code: '1', city: 'YGN' as const, week: '2026-12-15', cartons: 3 },
      { sap_code: '1', city: 'YGN' as const, week: '2026-12-22', cartons: 4 },
    ]
    show(plan({ saved_at: '2026-12-16T10:00:00', version: 'updated', actuals }), { onShowVersion })
    const group = screen.getByRole('group', { name: 'Which plan' })
    const forecast = screen.getByRole('button', { name: 'Forecast only' })
    const withActuals = screen.getByRole('button', { name: /With actual sales · 2 weeks/ })
    expect(group.contains(forecast) && group.contains(withActuals)).toBe(true)
    expect(withActuals.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(forecast)
    expect(onShowVersion).toHaveBeenCalledWith('original')
    cleanup()
    show(plan({ saved_at: '2026-12-16T10:00:00', version: 'original', actuals }), { onShowVersion })
    expect(screen.getByRole('button', { name: 'Forecast only' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /With actual sales/ }))
    expect(onShowVersion).toHaveBeenCalledWith('updated')
  })

  it('shows no switch on a draft without actual sales', () => {
    show(plan({ saved_at: '2026-12-16T10:00:00', version: 'original', actuals: [] }))
    expect(screen.queryByRole('group', { name: 'Which plan' })).toBeNull()
  })
})

describe('RunHeader tabs', () => {
  it('names the tabs Plan, Principal summary, Commits, Inputs and warnings', () => {
    show(plan({}))
    const tabs = screen.getByRole('navigation', { name: 'Plan sections' }).querySelectorAll('a')
    expect([...tabs].map((a) => a.textContent?.replace(/\d+/g, '').trim())).toEqual([
      'Plan',
      'Principal summary',
      'Commits',
      'Inputs and warnings',
    ])
  })
})

describe('RunHeader Create POs', () => {
  it('is off until the plan is submitted, and says so', () => {
    show(plan({ saved_at: '2026-12-16T10:05:00' }))
    const button = screen.getByRole('button', { name: 'Create POs' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(button.title).toBe('Submit the plan first to make POs from it.')
  })

  it('is on once the plan is submitted', () => {
    show(plan({ saved_at: '2026-12-16T10:05:00', submitted_at: '2026-12-16T11:00:00' }))
    expect((screen.getByRole('button', { name: 'Create POs' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe('RunHeader one submitted plan per date', () => {
  it('turns Submit off and links to the plan already submitted for the date', () => {
    show(plan({ saved_at: '2026-12-16T10:05:00', date_submitted_by: 261216090000 }))
    const submit = screen.getByRole('button', { name: 'Submit' }) as HTMLButtonElement
    expect(submit.disabled).toBe(true)
    expect(screen.getByText(/is already submitted for this plan date/).textContent).toMatch(
      /Plan #261216090000 is already submitted for this plan date, so this plan can’t be submitted\./,
    )
    expect(screen.getByRole('link', { name: 'Plan #261216090000' }).getAttribute('href')).toBe('/runs/261216090000')
  })
})

describe('RunHeader settings note', () => {
  it('says how many SKUs’ settings changed since the plan was calculated, and their principals', () => {
    const run = plan({ saved_at: '2026-12-16T10:05:00', settings_changed: ['1', '2', '3'] })
    const row = (sap_code: string, supplier: string) => ({ sap_code, supplier, city: null, order_plan: [] })
    run.result = { ...run.result, skus: [row('1', 'Nestle'), row('2', 'CFC'), row('3', 'CFC'), row('4', 'OMI')] } as unknown as RunRecord['result']
    show(run)
    expect(screen.getByRole('status').textContent).toMatch(
      /SKU settings changed since this plan was calculated \(3 SKUs: CFC and Nestle\)\. Recalculate to use them\./,
    )
  })

  it('stays quiet when nothing changed or the plan is submitted', () => {
    show(plan({ settings_changed: [] }))
    expect(screen.queryByText(/settings changed/)).toBeNull()
    cleanup()
    show(plan({ submitted_at: '2026-12-16T11:00:00', settings_changed: ['CFC'] }))
    expect(screen.queryByText(/settings changed/)).toBeNull()
  })
})

describe('RunHeader saving', () => {
  it('a working copy is marked Not saved and offers Save, not Submit', () => {
    const onSave = vi.fn()
    show(plan({}), { onSave })
    expect(screen.getByText('Not saved')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Submit/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save plan' }))
    expect(onSave).toHaveBeenCalledOnce()
  })

  it('a saved plan offers Submit and no Save', () => {
    const onSubmit = vi.fn()
    show(plan({ saved_at: '2026-12-16T10:05:00' }), { onSubmit })
    expect(screen.queryByText('Not saved')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Save plan' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }))
    fireEvent.click(screen.getByRole('button', { name: 'Submit plan' }))
    expect(onSubmit).toHaveBeenCalledOnce()
  })
})
