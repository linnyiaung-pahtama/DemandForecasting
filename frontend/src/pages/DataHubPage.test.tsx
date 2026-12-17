// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DataHubPage from './DataHubPage'

let months: string[]
let posted: FormData | null
let importReply: { status: number; body: unknown }

beforeEach(() => {
  months = ['2026-07', '2026-08', '2026-09']
  posted = null
  importReply = { status: 200, body: { series: 150, months: ['2025-01', '2025-12'], skipped: ['9'] } }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/history' && init?.method === 'POST') {
        posted = init.body as FormData
        months = ['2025-01', '2025-12', ...months]
        return new Response(JSON.stringify(importReply.body), { status: importReply.status })
      }
      const body =
        url === '/api/history'
          ? { keys: 120, months }
          : url === '/api/runs'
            ? [{ id: 1 }, { id: 2 }]
            : url === '/api/pos'
              ? [{ id: 'PO-1' }]
              : url === '/api/settings'
                ? [{ supplier: 'A' }, { supplier: 'B' }, { supplier: 'C' }]
                : [{}, {}, {}, {}]
      return new Response(JSON.stringify(body), { status: 200 })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const show = () =>
  render(
    <MemoryRouter>
      <DataHubPage />
    </MemoryRouter>,
  )

describe('DataHubPage', () => {
  it('shows the sales history, the templates and what is stored', async () => {
    show()
    const history = await screen.findByRole('region', { name: 'Sales history' })
    expect(await within(history).findByText('3 months')).toBeTruthy()
    expect(within(history).getByText('Jul 2026 to Sep 2026')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Stock in Transit' }).getAttribute('href')).toBe('/api/templates/sit')
    expect(screen.getByRole('link', { name: 'Stock in Transit sample' }).getAttribute('href')).toBe(
      '/api/templates/sit/sample',
    )
    expect(screen.getByRole('link', { name: 'Commits' }).getAttribute('href')).toBe('/api/templates/commits')
    expect(screen.getByRole('link', { name: 'Commits sample' }).getAttribute('href')).toBe('/api/templates/commits/sample')
    const stored = screen.getByRole('region', { name: 'Stored' })
    expect(await within(stored).findByText('Purchase orders')).toBeTruthy()
    expect(stored.textContent).toMatch(/Plans2.*Purchase orders1.*Principals3.*Audit trail lines4/)
  })

  it('imports a longer sales export and says what it added', async () => {
    show()
    const input = await screen.findByLabelText('Import a sales export')
    const file = new File(['x'], 'sales 2025.xlsx')
    fireEvent.change(input, { target: { files: [file] } })
    expect(await screen.findByText(/Imported 2 months \(Jan 2025 to Dec 2025\) for 150 SKU-region series/)).toBeTruthy()
    expect(screen.getByText(/1 item left out/)).toBeTruthy()
    expect((posted!.get('file') as File).name).toBe('sales 2025.xlsx')
    expect(await screen.findByText('5 months')).toBeTruthy() // the summary read again
  })

  it('says why an import was refused', async () => {
    importReply = { status: 422, body: { detail: 'The sales export has no BranchName column.' } }
    show()
    fireEvent.change(await screen.findByLabelText('Import a sales export'), {
      target: { files: [new File(['x'], 'bad.xlsx')] },
    })
    expect((await screen.findByRole('alert')).textContent).toContain('no BranchName column')
  })
})
