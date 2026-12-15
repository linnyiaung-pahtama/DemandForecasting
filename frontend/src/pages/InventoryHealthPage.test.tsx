// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import InventoryHealthPage from './InventoryHealthPage'
import type { RunListItem, RunRecord, SkuResult } from '../types'

const item = (id: number): RunListItem =>
  ({ id, plan_date: '2026-12-11', created_at: '2026-12-11T08:00:00', sku_count: 2, submitted_at: null }) as RunListItem

function sku(over: Partial<SkuResult>): SkuResult {
  return {
    sap_code: '1',
    supplier: 'Alpha',
    description: 'item',
    city: 'YGN',
    sellable: 0,
    sit: 0,
    available: 0,
    avg_sales: null,
    buffer: null,
    holding_days: 30,
    plan_order_qty: 0,
    runs_out_on: null,
    runs_out_arrival: null,
    ...over,
  } as SkuResult
}

let records: Record<number, RunRecord>

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

beforeEach(() => {
  records = {
    9: {
      id: 9,
      result: {
        plan_date: '2026-12-11',
        skus: [
          sku({ sap_code: '7', description: 'Coffee', sellable: 20, sit: 40, available: 60, avg_sales: 90, buffer: 90,
            runs_out_on: '2026-12-15', runs_out_arrival: '2026-12-22', plan_order_qty: 50 }),
          sku({ sap_code: '7', description: 'Coffee', city: 'MDY', sellable: 300, available: 300, avg_sales: 30, buffer: 30 }),
          sku({ sap_code: '8', description: 'Tea', sellable: 900, available: 900, avg_sales: 30, buffer: 30 }),
        ],
      },
    } as unknown as RunRecord,
    5: { id: 5, result: { plan_date: '2026-11-01', skus: [] } } as unknown as RunRecord,
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body = url === '/api/runs' ? [item(5), item(9)] : records[Number(url.split('/').pop())]
      return new Response(JSON.stringify(body), { status: 200 })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function show(path = '/inventory') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/inventory" element={<InventoryHealthPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('InventoryHealthPage', () => {
  it('shows the latest plan: run-outs, moves between cities and overstock, each opening its row', async () => {
    show()
    const runOuts = await screen.findByRole('region', { name: /Runs out before stock in transit/ }, { timeout: 5000 })
    const row = within(runOuts).getAllByRole('row')[1]
    expect(row.textContent).toContain('Coffee')
    expect(row.textContent).toContain('15 Dec 2026')
    expect(row.textContent).toContain('7 d')
    expect(within(row).getByRole('link').getAttribute('href')).toBe('/runs/9?row=7%7CYGN')

    const moves = screen.getByRole('region', { name: /Move between cities/ })
    expect(within(moves).getAllByRole('row')[1].textContent).toMatch(/Mandalay → Yangon.*90/) // a month of sales (90) is more than the order (50)

    const over = screen.getByRole('region', { name: /Overstock/ })
    expect(within(over).getAllByRole('row')[1].textContent).toContain('Tea')
    expect(screen.getByText(/Stock on hand/).closest('.cc-tile')?.textContent).toContain('1,220')
  })

  it('says when a list is empty, and switches plans with the picker', async () => {
    show()
    fireEvent.change(await screen.findByRole('combobox', { name: 'Plan' }, { timeout: 5000 }), { target: { value: '5' } })
    const runOuts = await screen.findByRole('region', { name: /Runs out before stock in transit/ })
    expect(await within(runOuts).findByText('None.')).toBeTruthy()
  })
})
