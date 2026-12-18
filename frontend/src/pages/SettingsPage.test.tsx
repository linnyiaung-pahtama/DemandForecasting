// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SettingsPage from './SettingsPage'

const milk = {
  sap_code: '100',
  description: 'Milk 1L',
  supplier: 'CFC',
  bu: 'PG',
  holding_days: 30,
  moq: 0,
  lead_time_days: 7,
  order_cycle_weeks: 4,
  saved: true,
}
const tea = { ...milk, sap_code: '200', description: 'Tea 50g', supplier: 'OMI', bu: 'PDG' }
const soap = { ...milk, sap_code: '300', description: 'Soap', holding_days: null, saved: false }
const log = [
  { id: 2, sap_code: '100', supplier: 'CFC', field: 'moq', old_value: 0, new_value: 5, changed_at: '2026-12-01T09:00:00' },
  { id: 1, sap_code: null, supplier: 'OMI', field: 'moq', old_value: 0, new_value: 8, changed_at: '2026-11-01T09:00:00' },
]
let calls: string[]
let puts: unknown[]

beforeEach(() => {
  calls = []
  puts = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url === '/api/settings' && init?.method === 'PUT') {
        puts.push(JSON.parse(String(init.body)))
        return new Response(JSON.stringify([{ ...milk, holding_days: 45 }, tea, soap]), { status: 200 })
      }
      if (url === '/api/settings/200' && init?.method === 'DELETE') {
        return new Response(JSON.stringify([milk, soap]), { status: 200 })
      }
      if (url === '/api/settings/read') {
        const read = [
          { sap_code: '100', holding_days: 60, moq: 0, lead_time_days: 7, order_cycle_weeks: 4 },
          { sap_code: '200', holding_days: 30, moq: 0, lead_time_days: 7, order_cycle_weeks: 4 },
          { sap_code: '999', holding_days: 45, moq: 10, lead_time_days: null, order_cycle_weeks: 2 },
        ]
        return new Response(JSON.stringify(read), { status: 200 })
      }
      if (url === '/api/settings/log') return new Response(JSON.stringify(log), { status: 200 })
      const body = url === '/api/settings' ? [milk, tea, soap] : []
      return new Response(JSON.stringify(body), { status: 200 })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderPage() {
  render(
    <MemoryRouter>
      <SettingsPage />
    </MemoryRouter>,
  )
}

function rowOf(code: string): HTMLElement {
  return screen.getByText(code, { selector: '.st-code' }).closest('tr') as HTMLElement
}

describe('SettingsPage', () => {
  it('lists every SKU with its name, principal and BU, holding not set first', async () => {
    renderPage()
    expect(await screen.findByRole('heading', { name: 'SKU settings' })).toBeTruthy()
    await screen.findAllByText('30 days', { selector: 'td' }, { timeout: 3000 })
    const codes = [...document.querySelectorAll('tbody .st-code')].map((e) => e.textContent)
    expect(codes).toEqual(['300', '100', '200'])
    const tea = within(rowOf('200'))
    expect(tea.getByText('Tea 50g')).toBeTruthy()
    expect(tea.getByText('OMI')).toBeTruthy()
    expect(tea.getByText('PDG')).toBeTruthy()
  })

  it('shows saved values until Edit, then saves that SKU without recalculating any plan', async () => {
    renderPage()
    await screen.findAllByText('30 days', { selector: 'td' }, { timeout: 3000 })
    expect(screen.queryByLabelText('Holding days for Milk 1L (100)')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Edit Milk 1L (100)' }))
    fireEvent.change(screen.getByLabelText('Holding days for Milk 1L (100)'), { target: { value: '45' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save Milk 1L (100)' }))

    expect(await screen.findByText(/Saved Milk 1L \(100\)\. Plans keep their numbers until you recalculate them/)).toBeTruthy()
    expect(puts).toEqual([[{ sap_code: '100', holding_days: 45, moq: 0, lead_time_days: 7, order_cycle_weeks: 4 }]])
    expect(calls.some((c) => c.includes('/recalculate'))).toBe(false)
    expect(screen.queryByLabelText('Holding days for Milk 1L (100)')).toBeNull()
  })

  it('filters by principal', async () => {
    renderPage()
    await screen.findAllByText('30 days', { selector: 'td' }, { timeout: 3000 })
    fireEvent.click(screen.getByRole('button', { name: /Principal/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /OMI/ }))
    const codes = [...document.querySelectorAll('tbody .st-code')].map((e) => e.textContent)
    expect(codes).toEqual(['200'])
  })

  it('deletes a SKU’s settings after asking', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: "Delete Tea 50g (200)'s settings" }))
    expect(screen.getByText(/It gets no orders until a holding is set again/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: "Yes, delete Tea 50g (200)'s settings" }))
    expect(await screen.findByText("Deleted Tea 50g (200)'s settings.")).toBeTruthy()
    expect(calls).toContain('DELETE /api/settings/200')
    expect(screen.queryByText('Tea 50g')).toBeNull()
  })

  it('opens the SKUs an imported file changes or adds, and saves nothing until Save all', async () => {
    renderPage()
    const input = await screen.findByLabelText('SKU settings Excel file')
    fireEvent.change(input, { target: { files: [new File(['x'], 'settings.xlsx')] } })

    expect(await screen.findByText(/settings\.xlsx: 2 SKUs to change \(1 new\)/)).toBeTruthy()
    expect((screen.getByLabelText('Holding days for Milk 1L (100)') as HTMLInputElement).value).toBe('60')
    expect((screen.getByLabelText('Holding days for 999') as HTMLInputElement).value).toBe('45')
    expect(screen.queryByLabelText('Holding days for Tea 50g (200)')).toBeNull() // unchanged: left closed
    expect(calls).not.toContain('PUT /api/settings')

    fireEvent.click(screen.getByRole('button', { name: 'Save all' }))
    expect(await screen.findByText(/Saved 2 SKUs\./)).toBeTruthy()
    expect(puts).toEqual([
      [
        { sap_code: '100', holding_days: 60, moq: 0, lead_time_days: 7, order_cycle_weeks: 4 },
        { sap_code: '999', holding_days: 45, moq: 10, lead_time_days: null, order_cycle_weeks: 2 },
      ],
    ])
  })

  it('drops an imported new SKU when its edit is cancelled', async () => {
    renderPage()
    const input = await screen.findByLabelText('SKU settings Excel file')
    fireEvent.change(input, { target: { files: [new File(['x'], 'settings.xlsx')] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel editing 999' }))
    expect(screen.queryByText('999')).toBeNull()
  })

  it('names SKU lines in the change log by SKU, and older lines by principal', async () => {
    renderPage()
    expect(await screen.findByText('Milk 1L (100)', { selector: '.st-log-body strong' })).toBeTruthy()
    expect(screen.getByText('Principal OMI', { selector: '.st-log-body strong' })).toBeTruthy()
  })
})
