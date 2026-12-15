// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import AuditPage from './AuditPage'
import type { AuditEntry } from '../types'

let entries: AuditEntry[]

beforeEach(() => {
  entries = [
    { at: '2026-12-15T11:05:00', action: 'PO Approved', detail: 'PO-0003 · Alpha', run_id: null },
    { at: '2026-12-15T10:00:00', action: 'Plan submitted', detail: 'Plan 9', run_id: 9 },
    { at: '2026-12-14T09:30:00', action: 'Plan calculated', detail: 'Plan 9 · plan date 11 Dec 2026', run_id: 9 },
  ]
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(entries), { status: 200 })))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const show = () =>
  render(
    <MemoryRouter>
      <AuditPage />
    </MemoryRouter>,
  )

describe('AuditPage', () => {
  it('lists the changes by day, newest first, each plan linking to it', async () => {
    show()
    const days = await screen.findAllByRole('list', { name: /^1[45] Dec 2026$/ })
    expect(days.map((d) => d.getAttribute('aria-label'))).toEqual(['15 Dec 2026', '14 Dec 2026'])
    const first = within(days[0]).getAllByRole('listitem')
    expect(first.map((li) => li.textContent)).toEqual([
      expect.stringMatching(/11:05.*PO Approved.*PO-0003 · Alpha/),
      expect.stringMatching(/10:00.*Plan submitted.*Plan 9/),
    ])
    expect(within(first[1]).getByRole('link', { name: 'Open plan 9' }).getAttribute('href')).toBe('/runs/9')
  })

  it('narrows the list to one kind of change', async () => {
    show()
    fireEvent.change(await screen.findByLabelText('Show'), { target: { value: 'Plans' } })
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringContaining('Plan submitted'),
      expect.stringContaining('Plan calculated'),
    ])
  })

  it('says when nothing has been recorded yet', async () => {
    entries = []
    show()
    expect(await screen.findByText(/Nothing recorded yet/)).toBeTruthy()
  })
})
