// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SettingsPage from './SettingsPage'

const setting = { supplier: 'CFC', holding_days: 30, moq: 0, lead_time_days: 7, order_cycle_weeks: 4, sku_count: 5, saved: true }
const other = { ...setting, supplier: 'OMI', sku_count: 2 }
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
        return new Response(JSON.stringify([{ ...setting, holding_days: 45 }, other]), { status: 200 })
      }
      if (url === '/api/settings/OMI' && init?.method === 'DELETE') {
        return new Response(JSON.stringify([setting]), { status: 200 })
      }
      if (url === '/api/settings/read') {
        const read = [
          { supplier: 'CFC', holding_days: 60, moq: 0, lead_time_days: 7, order_cycle_weeks: 4 },
          { supplier: 'OMI', holding_days: 30, moq: 0, lead_time_days: 7, order_cycle_weeks: 4 },
          { supplier: 'New Co', holding_days: 45, moq: 10, lead_time_days: null, order_cycle_weeks: 2 },
        ]
        return new Response(JSON.stringify(read), { status: 200 })
      }
      const body = url === '/api/settings' ? [setting, other] : []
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

describe('SettingsPage', () => {
  it('shows saved values until Edit, then saves that row without recalculating any plan', async () => {
    renderPage()
    expect(await screen.findAllByText('30 days', { selector: 'td' }, { timeout: 3000 })).toHaveLength(2)
    expect(screen.queryByLabelText('Holding days for CFC')).toBeNull()
    expect(screen.queryByText('SKUs')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Edit CFC' }))
    fireEvent.change(screen.getByLabelText('Holding days for CFC'), { target: { value: '45' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save CFC' }))

    expect(await screen.findByText(/Saved CFC\. Plans keep their numbers until you recalculate them/)).toBeTruthy()
    expect(puts).toEqual([[{ supplier: 'CFC', holding_days: 45, moq: 0, lead_time_days: 7, order_cycle_weeks: 4 }]])
    expect(calls.some((c) => c.includes('/recalculate'))).toBe(false)
    expect(screen.queryByLabelText('Holding days for CFC')).toBeNull()
  })

  it('deletes a principal’s settings after asking', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: "Delete OMI's settings" }))
    expect(screen.getByText(/Its 2 SKUs get no order until a holding is set again/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: "Yes, delete OMI's settings" }))
    expect(await screen.findByText("Deleted OMI's settings.")).toBeTruthy()
    expect(calls).toContain('DELETE /api/settings/OMI')
    expect(screen.queryByText('OMI')).toBeNull()
  })

  it('opens the principals an imported file changes or adds, and saves nothing until Save all', async () => {
    renderPage()
    const input = await screen.findByLabelText('Principal settings Excel file')
    fireEvent.change(input, { target: { files: [new File(['x'], 'settings.xlsx')] } })

    expect(await screen.findByText(/settings\.xlsx: 2 principals to change \(1 new\)/)).toBeTruthy()
    expect((screen.getByLabelText('Holding days for CFC') as HTMLInputElement).value).toBe('60')
    expect((screen.getByLabelText('Holding days for New Co') as HTMLInputElement).value).toBe('45')
    expect(screen.queryByLabelText('Holding days for OMI')).toBeNull() // unchanged: left closed
    expect(calls).not.toContain('PUT /api/settings')

    fireEvent.click(screen.getByRole('button', { name: 'Save all' }))
    expect(await screen.findByText(/Saved 2 principals\./)).toBeTruthy()
    expect(puts).toEqual([
      [
        { supplier: 'CFC', holding_days: 60, moq: 0, lead_time_days: 7, order_cycle_weeks: 4 },
        { supplier: 'New Co', holding_days: 45, moq: 10, lead_time_days: null, order_cycle_weeks: 2 },
      ],
    ])
  })

  it('drops an imported new principal when its edit is cancelled', async () => {
    renderPage()
    const input = await screen.findByLabelText('Principal settings Excel file')
    fireEvent.change(input, { target: { files: [new File(['x'], 'settings.xlsx')] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel editing New Co' }))
    expect(screen.queryByText('New Co')).toBeNull()
  })
})
