// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SupplierPage from './SupplierPage'
import type { RunContext } from '../lib/runContext'
import type { SkuResult, SupplierSummary } from '../types'

const row = (code: string, city: 'YGN' | 'MDY', over: Partial<SkuResult>): SkuResult =>
  ({
    sap_code: code,
    supplier: 'CFC',
    description: `Item ${code}`,
    city,
    status: 'NO_ORDER_NEEDED',
    plan_status: 'NO_ORDER_NEEDED',
    order_qty: 0,
    plan_order_qty: 0,
    moq_applied: false,
    plan_moq_applied: false,
    order_plan: [],
    monthly: [],
    zero_forecast: false,
    runs_out_on: null,
    runs_out_arrival: null,
    next_calc_date: null,
    ...over,
  }) as SkuResult

const summary: SupplierSummary = {
  supplier: 'CFC',
  holding_days: 30,
  sku_count: 3,
  skus_to_order: 0,
  total_order_qty: 0,
  blocked_skus: 0,
  no_demand_skus: 1,
  zero_forecast_skus: 1,
  moq: 0,
  lead_time_days: null,
  monthly_order_qty: null,
  twelve_month_total: null,
  order_cycle_weeks: 4,
  plan_skus_to_order: 0,
  plan_total_order_qty: 0,
  plan_monthly_order_qty: null,
  plan_twelve_month_total: null,
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([summary]), { status: 200 })))
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function show() {
  const skus = [
    row('100', 'YGN', { zero_forecast: true }),
    row('100', 'MDY', {}),
    row('200', 'YGN', { status: 'NO_DEMAND_DATA', plan_status: 'NO_DEMAND_DATA' }),
    row('200', 'MDY', { status: 'NO_DEMAND_DATA', plan_status: 'NO_DEMAND_DATA' }),
    row('300', 'YGN', {}),
  ]
  const run = { id: 7, version: undefined, result: { skus, plan_months: [], plan_date: '2026-12-16' } }
  const context = { runId: 7, run, version: 0 } as unknown as RunContext
  render(
    <MemoryRouter initialEntries={['/runs/7/suppliers']}>
      <Routes>
        <Route path="/runs/:id" element={<Outlet context={context} />}>
          <Route path="suppliers" element={<SupplierPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  )
}

describe('SupplierPage flags', () => {
  it('clicking a principal’s flags lists the SKUs behind them, each linked to the order plan', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: /Show 1 principal with nothing to order/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Show the flagged SKUs for CFC' }))
    const table = screen.getByRole('table', { name: 'Flagged SKUs for CFC' })
    const rows = within(table).getAllByRole('row').slice(1)
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/200.*Item 200.*No demand/),
      expect.stringMatching(/100.*Item 100.*Zero forecast.*Yangon/),
    ])
    expect(within(rows[1]).getByRole('link', { name: /100/ }).getAttribute('href')).toBe('/runs/7?row=100%7CYGN')
  })
})
