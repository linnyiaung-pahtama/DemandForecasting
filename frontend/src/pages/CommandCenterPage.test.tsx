// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import CommandCenterPage from './CommandCenterPage'
import type { HoldingPlan, RunListItem, RunRecord, SkuResult, SupplierSummary } from '../types'

function item(id: number, over: Partial<RunListItem> = {}): RunListItem {
  return {
    id,
    created_at: '2026-12-11T08:47:40',
    file_name: 'Forecast Dec.xlsx',
    sales_file_name: 'Sales.xlsx',
    pg_file_name: 'PG.xlsx',
    pdg_file_name: 'PDG.xlsx',
    sit_file_name: null,
    plan_date: '2026-12-11',
    sku_count: 3,
    submitted_at: null,
    ...over,
  }
}

function sku(over: Partial<SkuResult>): SkuResult {
  return {
    sap_code: '1',
    supplier: 'Alpha',
    description: 'item',
    city: 'YGN',
    plan_order_qty: 0,
    available: 0,
    avg_sales: null,
    runs_out_on: null,
    zero_forecast: false,
    order_plan: [],
    demand_values: [],
    ...over,
  } as SkuResult
}

function record(id: number, skus: SkuResult[], over: Partial<HoldingPlan> = {}): RunRecord {
  return {
    ...(runs.find((r) => r.id === id) ?? item(id)),
    result: {
      plan_date: '2026-12-11',
      actual_months: ['2026-11'],
      forecast_months: ['2026-12'],
      plan_months: ['2027-01'],
      skus,
      settings_used: [],
      blocked_suppliers: ['Zeta'],
    blocked_skus: ['9'],
      counts: {},
      plan_counts: null,
      ...over,
    },
  } as RunRecord
}

let runs: RunListItem[]
let records: Record<number, RunRecord>
let summary: SupplierSummary[]

beforeAll(() => {
  // Recharts' responsive charts watch their size; jsdom has no ResizeObserver.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

beforeEach(() => {
  runs = [item(5), item(9, { submitted_at: '2026-12-12T10:00:00', sit_file_name: 'SIT.xlsx' })]
  records = {
    9: record(9, [
      sku({ sap_code: '1', supplier: 'Alpha', plan_order_qty: 30, runs_out_on: '2026-12-20', available: 60, avg_sales: 30 }),
      sku({ sap_code: '1', supplier: 'Alpha', city: 'MDY', plan_order_qty: 10, runs_out_on: '2026-12-21' }),
      sku({ sap_code: '2', supplier: 'Beta & Co', plan_order_qty: 5, zero_forecast: true }),
    ]),
    5: record(5, [sku({ order_plan: null, plan_order_qty: null })], { blocked_suppliers: [] }),
  }
  summary = [
    { supplier: 'Alpha', plan_monthly_order_qty: [40], plan_twelve_month_total: 40 } as SupplierSummary,
  ]
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body =
        url === '/api/runs'
          ? runs
          : url.endsWith('/suppliers')
            ? summary
            : records[Number(url.split('/').pop())]
      return new Response(JSON.stringify(body), { status: 200 })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function Where() {
  const loc = useLocation()
  return <output data-testid="where">{loc.pathname + loc.search}</output>
}

function show(path = '/center') {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/center" element={<CommandCenterPage />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('CommandCenterPage', () => {
  it('shows the latest plan: its cycle, steps and what it orders', async () => {
    show()
    // The first render also loads the chart library: allow it more than the default second on a slow machine.
    expect(await screen.findByRole('heading', { name: 'December 2026 planning cycle' }, { timeout: 5000 })).toBeTruthy()
    const band = screen.getByRole('region', { name: 'This cycle' })
    expect(within(band).getByText(/Plan #9/)).toBeTruthy()
    expect(within(band).getByText('45')).toBeTruthy() // cartons to order
    expect(within(band).getByText(/3 SKU lines · 2 principals/)).toBeTruthy()
    const steps = within(band).getByRole('list', { name: 'Steps' })
    expect(within(steps).getByText('SIT.xlsx')).toBeTruthy()
    expect(within(steps).getByText(/^Submitted/)).toBeTruthy()
    expect(within(band).getByRole('link', { name: /Open order plan/ }).getAttribute('href')).toBe('/runs/9')
  })

  it('links its tiles to the plan page with the matching filter, counting SKUs', async () => {
    show()
    const runOut = await screen.findByRole('link', { name: /Runs out before SIT/ })
    expect(within(runOut).getByText('1')).toBeTruthy()
    expect(runOut.getAttribute('href')).toBe('/runs/9?runout=1')
    const zero = screen.getByRole('link', { name: /Zero forecast/ })
    expect(zero.getAttribute('href')).toBe('/runs/9?zero=1')
    const blocked = screen.getByRole('link', { name: /Blocked SKUs/ })
    expect(within(blocked).getByText('1')).toBeTruthy()
    expect(blocked.getAttribute('href')).toBe('/settings')
    expect(within(screen.getByRole('link', { name: /Average stock cover/ })).getByText('60 days')).toBeTruthy()
  })

  it('lists principals by cartons, each linking to its filtered order plan', async () => {
    show()
    const list = await screen.findByRole('list', { name: 'Orders by principal' })
    const links = within(list).getAllByRole('link')
    expect(links.map((a) => a.textContent)).toEqual(['Alpha40', 'Beta & Co5'])
    expect(links[1].getAttribute('href')).toBe('/runs/9?principal=Beta+%26+Co')
  })

  it('shows a chosen plan, and sends a plan saved before order plans to be recalculated', async () => {
    show('/center?run=5')
    expect(await screen.findByText(/saved before order plans/)).toBeTruthy()
    expect(screen.queryByRole('list', { name: 'Orders by principal' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Open plan' }).getAttribute('href')).toBe('/runs/5')
    expect((screen.getByRole('combobox', { name: 'Plan' }) as HTMLSelectElement).value).toBe('5')
    // its tiles open the forecast, the only table such a plan has
    expect(screen.getByRole('link', { name: /Zero forecast/ }).getAttribute('href')).toBe('/runs/5?zero=1&mode=forecast')
    // no Stock in Transit file: no run-out figure
    expect(within(screen.getByRole('link', { name: /Runs out before SIT/ })).getByText('—')).toBeTruthy()
  })

  it('keeps the picker when one plan cannot be read, and recovers on picking another', async () => {
    const ok = globalThis.fetch
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) =>
        url === '/api/runs/9' ? new Response(JSON.stringify({ detail: 'Plan 9 is broken.' }), { status: 500 }) : ok(url, init),
      ),
    )
    show()
    expect((await screen.findByRole('alert')).textContent).toMatch(/broken/)
    const pick = screen.getByRole('combobox', { name: 'Plan' })
    fireEvent.change(pick, { target: { value: '5' } })
    expect(await screen.findByText(/saved before order plans/)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('points to New plan when there are no plans', async () => {
    runs = []
    show()
    expect(await screen.findByText(/No plans yet/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'New plan' }).getAttribute('href')).toBe('/')
  })

  it('says so when the plans cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'down' }), { status: 500 })))
    show()
    expect(await screen.findByRole('alert')).toBeTruthy()
  })
})
