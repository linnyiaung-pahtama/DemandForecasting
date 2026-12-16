// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SettingsPage from './SettingsPage'

const setting = { supplier: 'CFC', holding_days: 30, moq: 0, lead_time_days: 7, order_cycle_weeks: 4, sku_count: 5 }
let calls: string[]

beforeEach(() => {
  calls = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url === '/api/settings' && init?.method === 'PUT') {
        return new Response(JSON.stringify([{ ...setting, holding_days: 45 }]), { status: 200 })
      }
      const body = url === '/api/settings' ? [setting] : url === '/api/runs' ? [{ id: 9, submitted_at: null }] : []
      return new Response(JSON.stringify(body), { status: 200 })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SettingsPage saving', () => {
  it('saves the settings without recalculating any plan', async () => {
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>,
    )
    fireEvent.change(await screen.findByLabelText('Holding days for CFC'), { target: { value: '45' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save settings' }))
    expect(await screen.findByText(/Saved\. Plans keep their numbers until you recalculate them/)).toBeTruthy()
    expect(calls).toContain('PUT /api/settings')
    expect(calls.some((c) => c.includes('/recalculate'))).toBe(false)
  })
})
