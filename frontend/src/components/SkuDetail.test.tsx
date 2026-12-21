// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SkuDetail from './SkuDetail'
import type { SkuResult } from '../types'

afterEach(cleanup)

// Holding not set: no orders and no ledger, but the row can still take actual sales.
const sku = {
  sap_code: '3102111001',
  supplier: 'CFC',
  description: 'Fish paste',
  packing_size: null,
  lead_time_days: null,
  moq: 0,
  sellable: 100,
  sit: 0,
  available: 100,
  pg_sellable: null,
  pdg_sellable: null,
  pg_non_sellable: null,
  pdg_non_sellable: null,
  demand_values: [],
  valid_count: 0,
  avg_sales: 310,
  buffer: null,
  holding_days: null,
  target: null,
  required: null,
  order_qty: null,
  moq_applied: false,
  stock_cover_months: null,
  next_calc_date: null,
  status: 'HOLDING_NOT_SET',
  zero_forecast: false,
  monthly: null,
  order_cycle_weeks: null,
  order_plan: null,
  plan_order_up_to: null,
  plan_required: null,
  plan_order_qty: null,
  plan_moq_applied: false,
  plan_status: 'HOLDING_NOT_SET',
  sit_arrivals: [],
  runs_out_on: null,
  runs_out_arrival: null,
  city: 'YGN',
} as SkuResult

describe('SkuDetail actual sales', () => {
  it('lists the weeks that can take an actual with their forecast, and saves one', async () => {
    const onSave = vi.fn(async () => {})
    render(
      <MemoryRouter>
        <SkuDetail
          sku={sku}
          planDate="2026-12-01"
          mode="plan"
          unit="ctn"
          warnings={[]}
          onClose={() => {}}
          actualSales={{
            weeks: ['2026-12-01'],
            regions: () => [{ city: 'YGN', label: 'Yangon', value: null, forecast: 70 }],
            onSave,
          }}
        />
      </MemoryRouter>,
    )
    expect(screen.getByRole('heading', { name: 'Actual sales' })).toBeTruthy()
    expect(screen.getByText('Dec W1')).toBeTruthy()
    const box = screen.getByRole('textbox', { name: /Dec W1/ })
    expect((box as HTMLInputElement).placeholder).toBe('70')
    fireEvent.change(box, { target: { value: '38' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(onSave).toHaveBeenCalledWith('2026-12-01', [{ city: 'YGN', cartons: 38 }]))
  })
})
