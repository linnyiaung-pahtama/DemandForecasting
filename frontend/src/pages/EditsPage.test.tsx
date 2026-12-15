// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { afterEach, describe, expect, it } from 'vitest'
import EditsPage from './EditsPage'
import type { RunContext } from '../lib/runContext'
import type { EditLogEntry, RunRecord } from '../types'

const entry = (over: Partial<EditLogEntry>): EditLogEntry => ({
  at: '2026-12-15T10:05:00',
  sap_code: '100',
  city: 'YGN',
  description: 'Coffee 1kg',
  supplier: 'CFC',
  date: '2027-01-04',
  original: 30,
  old: 30,
  new: 45,
  below_moq: false,
  ...over,
})

function show(run: Partial<RunRecord>) {
  const context = { runId: 7, run: { id: 7, submitted_at: '2026-12-14T09:00:00', ...run } } as unknown as RunContext
  render(
    <MemoryRouter initialEntries={['/runs/7/edits']}>
      <Routes>
        <Route path="/runs/:id" element={<Outlet context={context} />}>
          <Route path="edits" element={<EditsPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

afterEach(cleanup)

describe('EditsPage', () => {
  it('lists every change, newest first, with the quantity as submitted, before and after', () => {
    show({
      edit_count: 1,
      edit_log: [
        entry({ at: '2026-12-15T11:00:00', old: 45, new: 12, below_moq: true }),
        entry({}),
      ],
    })
    const rows = within(screen.getByRole('table')).getAllByRole('row').slice(1)
    expect(rows).toHaveLength(2)
    const first = within(rows[0])
    expect(first.getByText('15 Dec, 11:00')).toBeTruthy()
    expect(first.getByText('Coffee 1kg')).toBeTruthy()
    expect(first.getByText('Yangon')).toBeTruthy()
    expect(first.getByText('4 Jan 2027')).toBeTruthy()
    expect(rows[0].textContent).toMatch(/30.*45.*12/)
    expect(first.getByText('Below MOQ')).toBeTruthy()
    expect(within(rows[0]).getByRole('link', { name: /100/ }).getAttribute('href')).toBe('/runs/7?row=100%7CYGN')
    expect(screen.getByText(/1 order differs from the plan as submitted/)).toBeTruthy()
  })

  it('explains how to edit when nothing was changed yet', () => {
    show({ edit_count: 0, edit_log: [] })
    expect(screen.getByText(/No orders changed yet/)).toBeTruthy()
  })
})
