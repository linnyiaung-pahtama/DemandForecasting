// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import ForecastIntelligencePage from './ForecastIntelligencePage'
import type { Accuracy, Baseline, HistorySummary, RunListItem } from '../types'

const item = (id: number): RunListItem =>
  ({ id, plan_date: '2026-12-11', created_at: '2026-12-11T08:00:00', sku_count: 2, submitted_at: null }) as RunListItem

let accuracy: Accuracy
let base: Baseline
let history: HistorySummary

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

beforeEach(() => {
  accuracy = {
    plans: 2,
    points: 40,
    accuracy: 0.82,
    bias: 0.06,
    by_lag: [{ key: '0', accuracy: 0.8, bias: 0.1, points: 20, forecast: 110, actual: 100 }],
    by_month: [{ key: '2026-10', accuracy: 0.8, bias: 0.1, points: 20, forecast: 110, actual: 100 }],
    by_principal: [{ key: 'Alpha', accuracy: 0.9, bias: -0.2, points: 12, forecast: 80, actual: 100 }],
    worst: [
      { sap_code: '7', city: 'YGN', description: 'Coffee', supplier: 'Alpha', forecast: 300, actual: 120, wmape: 1.5, bias: 1.5 },
      { sap_code: '8', city: 'MDY', description: 'Tea', supplier: 'Alpha', forecast: 90, actual: 0, wmape: null, bias: null },
    ],
  }
  base = {
    history_months: 14,
    months: ['2026-12', '2027-01', '2027-02'],
    stat_accuracy: 0.74,
    models: { 'Exponential smoothing': 3, 'Seasonal naive': 1 },
    rows: [
      { sap_code: '7', city: 'YGN', description: 'Coffee', supplier: 'Alpha', planner_3m: 450, stat_3m: 300, gap: 0.5,
        model: 'SES', label: 'Exponential smoothing', accuracy: 0.81, history_months: 14 },
      { sap_code: '8', city: 'MDY', description: 'Tea', supplier: 'Beta', planner_3m: 90, stat_3m: 100, gap: -0.1,
        model: 'SNAIVE', label: 'Seasonal naive', accuracy: 0.7, history_months: 14 },
    ],
  }
  history = { keys: 120, months: ['2025-10', '2026-11'] }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const body =
        url === '/api/runs'
          ? [item(9)]
          : url === '/api/accuracy'
            ? accuracy
            : url === '/api/history'
              ? history
              : base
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
    <MemoryRouter initialEntries={['/forecast']}>
      <Routes>
        <Route path="/forecast" element={<ForecastIntelligencePage />} />
      </Routes>
    </MemoryRouter>,
  )
}

const tile = (label: string) => screen.getByText(label).closest('.cc-tile')!.textContent

describe('ForecastIntelligencePage', () => {
  it('scores past forecasts and lists where the plan disagrees with the statistical baseline', async () => {
    show()
    const gaps = await screen.findByRole('table', { name: 'Biggest disagreements' }, { timeout: 5000 })
    expect(tile('Forecast accuracy')).toMatch(/82%.*40 SKU-months from 2 plans/)
    expect(tile('Forecast bias')).toMatch(/\+6%.*over-forecasting/)
    expect(tile('Statistical accuracy')).toContain('74%')
    expect(tile('Forecasts to review')).toMatch(/1.*1 above, 0 below/)

    const row = within(gaps).getAllByRole('row')[1]
    expect(row.textContent).toMatch(/Coffee.*Yangon.*450.*300.*\+50%.*Exponential smoothing/)
    expect(within(row).getByRole('link').getAttribute('href')).toBe('/runs/9?row=7%7CYGN')
    expect(within(screen.getByRole('table', { name: 'Accuracy by principal' })).getAllByRole('row')[1].textContent).toMatch(
      /Alpha.*90%.*-20%.*12/,
    )
    expect(within(screen.getByRole('table', { name: 'Largest misses' })).getAllByRole('row')[1].textContent).toMatch(
      /Coffee.*300.*120/,
    )
    expect(within(screen.getByRole('table', { name: 'Largest misses' })).getAllByRole('row')[2].textContent).toMatch(
      /Tea.*90.*0none sold/,
    )
  })

  it('explains what is missing before there is anything to score', async () => {
    accuracy = { ...accuracy, plans: 1, points: 0, accuracy: null, bias: null, by_lag: [], by_month: [], by_principal: [], worst: [] }
    base = { ...base, history_months: 3, stat_accuracy: null, models: {}, rows: [] }
    history = { keys: 120, months: ['2026-09', '2026-10', '2026-11'] }
    show()
    expect(await screen.findByText(/needs a past plan whose forecast months now have sales/, {}, { timeout: 5000 })).toBeTruthy()
    expect(screen.getByText(/at least 6 months of sales history.*holds 3 months/)).toBeTruthy()
  })
})
