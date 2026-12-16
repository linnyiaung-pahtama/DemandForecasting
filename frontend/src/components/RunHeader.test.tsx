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

function show(run: RunRecord, handlers: { onSave?: () => void; onSubmit?: () => void } = {}) {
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
        onShowVersion={() => {}}
      />
    </MemoryRouter>,
  )
}

afterEach(cleanup)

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
