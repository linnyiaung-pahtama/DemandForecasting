// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import ScenarioLabPage from './ScenarioLabPage'
import type { RunListItem, ScenarioFigures } from '../types'

const item = (id: number): RunListItem =>
  ({ id, plan_date: '2026-12-11', created_at: '2026-12-11T08:00:00', sku_count: 2, submitted_at: null }) as RunListItem

const figs = (to: number, over: Partial<ScenarioFigures> = {}): ScenarioFigures => ({
  to_order: to,
  lines: 4,
  run_out_skus: 2,
  blocked: 1,
  twelve_month: to * 10,
  monthly: [to, to],
  principals: [
    { supplier: 'Alpha', order_qty: to, twelve_month: to * 10 },
    { supplier: 'Beta', order_qty: 0, twelve_month: 0 },
  ],
  ...over,
})

let asked: string[]

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

beforeEach(() => {
  asked = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (url === '/api/runs') return new Response(JSON.stringify([item(9)]), { status: 200 })
      asked.push(url)
      const demand = Number(new URL(url, 'http://x').searchParams.get('demand_pct'))
      const body = { plan_months: ['2027-01', '2027-02'], base: figs(100), scenario: figs(100 + demand * 2, { blocked: 0 }) }
      return new Response(JSON.stringify(body), { status: 200 })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function show() {
  render(
    <MemoryRouter initialEntries={['/scenario']}>
      <Routes>
        <Route path="/scenario" element={<ScenarioLabPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

const impactRow = (name: string) =>
  within(screen.getByRole('table', { name: 'Impact' }))
    .getAllByRole('row')
    .find((r) => r.textContent?.startsWith(name))!

describe('ScenarioLabPage', () => {
  it('compares the plan as it is with the scenario, and asks again when a preset is picked', async () => {
    show()
    await screen.findByRole('table', { name: 'Impact' }, { timeout: 5000 })
    expect(asked[0]).toBe('/api/runs/9/scenario?demand_pct=0&holding_pct=0&apply_moq=true')
    expect(impactRow('Next orders').textContent).toMatch(/100.*100/)

    fireEvent.click(screen.getByRole('button', { name: 'Festive peak' }))
    expect((screen.getByLabelText(/Demand change/) as HTMLInputElement).value).toBe('30')
    await within(screen.getByRole('table', { name: 'Impact' })).findByText('160', {}, { timeout: 3000 })
    expect(asked[asked.length - 1]).toBe('/api/runs/9/scenario?demand_pct=30&holding_pct=20&apply_moq=true')
    expect(impactRow('Next orders').textContent).toContain('+60%')
    expect(impactRow('SKUs blocked').textContent).toMatch(/1.*0/)
    const alpha = within(screen.getByRole('table', { name: 'By principal' })).getAllByRole('row')[1]
    expect(alpha.textContent).toMatch(/Alpha.*100.*160/)
  })

  it('sends the order cycle, MOQ and the holding for SKUs whose holding is not set', async () => {
    show()
    await screen.findByRole('table', { name: 'Impact' }, { timeout: 5000 })
    fireEvent.change(screen.getByLabelText('Order cycle'), { target: { value: '2' } })
    fireEvent.click(screen.getByLabelText('Apply MOQ'))
    fireEvent.change(screen.getByLabelText(/Holding for SKUs whose holding isn.t set/), { target: { value: '45' } })
    await vi.waitFor(
      () =>
        expect(asked[asked.length - 1]).toBe(
          '/api/runs/9/scenario?demand_pct=0&holding_pct=0&apply_moq=false&cycle_weeks=2&default_holding_days=45',
        ),
      { timeout: 3000 },
    )
  })
})
