// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import HistoryPage from './HistoryPage'
import type { RunListItem } from '../types'

function plan(id: number, submitted: string | null = null): RunListItem {
  return {
    id,
    created_at: '2026-12-14T09:57:00',
    file_name: 'data.xlsx',
    sales_file_name: 'sales.xlsx',
    pg_file_name: 'pg.xlsx',
    pdg_file_name: 'pdg.xlsx',
    sit_file_name: 'sit.xlsx',
    plan_date: '2026-10-12',
    sku_count: 212,
    submitted_at: submitted,
  }
}

const calls: { url: string; method: string }[] = []

beforeEach(() => {
  calls.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push({ url, method })
      if (method === 'DELETE') return new Response(null, { status: 204 })
      return new Response(JSON.stringify([plan(2), plan(1, '2026-12-10T10:00:00')]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function show() {
  render(
    <MemoryRouter>
      <HistoryPage />
    </MemoryRouter>,
  )
}

describe('Plans page', () => {
  it('links every plan to its Excel download', async () => {
    show()
    const card = await screen.findByRole('article', { name: 'Plan 2' })
    expect(within(card).getByRole('link', { name: 'Download Excel of plan 2' }).getAttribute('href')).toBe(
      '/api/runs/2/export',
    )
  })

  it('offers Delete on submitted plans too, with a stronger warning', async () => {
    show()
    const submitted = await screen.findByRole('article', { name: 'Plan 1' })
    fireEvent.click(within(submitted).getByRole('button', { name: 'Delete plan 1' }))
    expect(within(submitted).getByText(/^Delete this submitted plan\?/).textContent).toBe(
      'Delete this submitted plan? Its submitted orders and their edits go with it. This can’t be undone.',
    )
  })

  it('shows why the server kept a plan, and keeps its card', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === 'DELETE') {
          const detail = 'Plan 1 has 1 purchase order (PO-1-1). Delete it on Purchase orders first, then delete the plan.'
          return new Response(JSON.stringify({ detail }), { status: 409, headers: { 'Content-Type': 'application/json' } })
        }
        return new Response(JSON.stringify([plan(2), plan(1, '2026-12-10T10:00:00')]), { status: 200 })
      }),
    )
    show()
    const submitted = await screen.findByRole('article', { name: 'Plan 1' })
    fireEvent.click(within(submitted).getByRole('button', { name: 'Delete plan 1' }))
    fireEvent.click(within(submitted).getByRole('button', { name: 'Yes, delete plan 1' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Delete it on Purchase orders first/)
    expect(screen.getByRole('article', { name: 'Plan 1' })).toBeTruthy()
  })

  it('asks before deleting, then removes the plan', async () => {
    show()
    const card = await screen.findByRole('article', { name: 'Plan 2' })
    fireEvent.click(within(card).getByRole('button', { name: 'Delete plan 2' }))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)

    fireEvent.click(within(card).getByRole('button', { name: 'Yes, delete plan 2' }))
    await waitFor(() => expect(screen.queryByRole('article', { name: 'Plan 2' })).toBeNull())
    expect(calls).toContainEqual({ url: '/api/runs/2', method: 'DELETE' })
    expect(screen.getByRole('article', { name: 'Plan 1' })).toBeTruthy()
  })

  it('keeps the plan when the delete is cancelled', async () => {
    show()
    const card = await screen.findByRole('article', { name: 'Plan 2' })
    fireEvent.click(within(card).getByRole('button', { name: 'Delete plan 2' }))
    fireEvent.click(within(card).getByRole('button', { name: 'Cancel' }))
    expect(within(card).getByRole('button', { name: 'Delete plan 2' })).toBeTruthy()
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
  })
})
