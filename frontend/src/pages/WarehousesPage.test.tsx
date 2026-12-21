// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Warehouse } from '../types'
import WarehousesPage from './WarehousesPage'

const list: Warehouse[] = [
  { source: 'PG', name: 'DC-YGN01', sellable: true },
  { source: 'PG', name: 'WD-YGN01', sellable: false },
  { source: 'PDG', name: 'Event Warehouse - Yangon', sellable: true },
]
let calls: string[]
let puts: Warehouse[][]

beforeEach(() => {
  calls = []
  puts = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`)
      if (url === '/api/warehouses' && init?.method === 'PUT') {
        const items = JSON.parse(String(init.body)) as Warehouse[]
        puts.push(items)
        const rest = list.filter((w) => !items.some((i) => i.source === w.source && i.name === w.name))
        return new Response(JSON.stringify([...rest, ...items]), { status: 200 })
      }
      if (url.startsWith('/api/warehouses/PG/') && init?.method === 'DELETE') {
        return new Response(JSON.stringify(list.filter((w) => w.name !== 'WD-YGN01')), { status: 200 })
      }
      if (url === '/api/warehouses/read') {
        const read: Warehouse[] = [
          { source: 'PG', name: 'dc-ygn01', sellable: false },
          { source: 'PG', name: 'WD-YGN01', sellable: false },
          { source: 'PDG', name: 'New Warehouse', sellable: true },
        ]
        return new Response(JSON.stringify(read), { status: 200 })
      }
      return new Response(JSON.stringify(list), { status: 200 })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function show() {
  return render(
    <MemoryRouter>
      <WarehousesPage />
    </MemoryRouter>,
  )
}

describe('WarehousesPage', () => {
  it('lists the warehouses with their file and answer, and filters by file', async () => {
    show()
    const row = (await screen.findByText('WD-YGN01')).closest('tr')!
    expect(within(row).getByText('PG')).toBeTruthy()
    expect(within(row).getByText('Non-sellable')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^PDG/ }))
    expect(screen.queryByText('WD-YGN01')).toBeNull()
    expect(screen.getByText('Event Warehouse - Yangon')).toBeTruthy()
  })

  it('changes a warehouse to sellable and saves it', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Edit PG WD-YGN01' }))
    fireEvent.change(screen.getByLabelText('Stock in PG WD-YGN01'), { target: { value: 'yes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save PG WD-YGN01' }))
    expect(await screen.findByText(/Saved PG WD-YGN01/)).toBeTruthy()
    expect(puts).toEqual([[{ source: 'PG', name: 'WD-YGN01', sellable: true }]])
  })

  it('adds a warehouse, refusing one already on the list', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Add warehouse' }))
    const name = screen.getByLabelText('New warehouse')
    fireEvent.change(name, { target: { value: 'dc-ygn01' } })
    expect(screen.getByText('PG DC-YGN01 is on the list already: edit it there.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Add' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(name, { target: { value: '  WX-NEW ' } })
    fireEvent.change(screen.getByLabelText('Stock in the new warehouse'), { target: { value: 'no' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByText(/Added PG WX-NEW/)).toBeTruthy()
    expect(puts).toEqual([[{ source: 'PG', name: 'WX-NEW', sellable: false }]])
  })

  it('deletes a warehouse after asking', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Delete PG WD-YGN01' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes, delete PG WD-YGN01' }))
    expect(await screen.findByText(/Deleted PG WD-YGN01/)).toBeTruthy()
    expect(calls).toContain('DELETE /api/warehouses/PG/WD-YGN01')
    expect(screen.queryByText('WD-YGN01')).toBeNull()
  })

  it('shows an imported file as changes to check, and saves only those', async () => {
    show()
    await screen.findByText('WD-YGN01')
    const input = screen.getByLabelText('Warehouse list Excel file')
    fireEvent.change(input, { target: { files: [new File(['x'], 'list.xlsx')] } })
    const review = await screen.findByRole('region', { name: 'Changes from list.xlsx' })
    expect(within(review).getByText(/1 new and 1 changed/)).toBeTruthy()
    expect(within(review).getByText('New Warehouse')).toBeTruthy()
    // While the file's changes wait to be checked, single-row edits are off, so nothing can drop them
    expect((screen.getByRole('button', { name: 'Add warehouse' }) as HTMLButtonElement).disabled).toBe(true)
    expect((screen.getByRole('button', { name: 'Edit PG WD-YGN01' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(review).getByRole('button', { name: 'Save 2 changes' }))
    expect(await screen.findByText(/Saved 2 warehouses/)).toBeTruthy()
    expect(puts).toEqual([
      [
        { source: 'PDG', name: 'New Warehouse', sellable: true },
        { source: 'PG', name: 'DC-YGN01', sellable: false },
      ],
    ])
  })
})
