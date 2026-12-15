// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import PurchaseOrdersPage from './PurchaseOrdersPage'
import type { POLine, POStatus, PurchaseOrder } from '../types'

const line: POLine = {
  sap_code: '100',
  description: 'Item 100',
  city: 'YGN',
  cartons: 4,
  packing_size: 24,
  moq_applied: true,
  order_date: '2026-12-14',
}

function po(id: string, supplier: string, status: POStatus): PurchaseOrder {
  return {
    id,
    run_id: 261211084740,
    supplier,
    status,
    order_date: '2026-12-14',
    created_at: '2026-12-15T10:02:00',
    lines: [line, { ...line, city: 'MDY', cartons: 2, packing_size: null, moq_applied: false }],
    history: [{ status: 'Draft', at: '2026-12-15T10:02:00' }],
  }
}

let pos: PurchaseOrder[]
const calls: { url: string; method: string; body?: unknown }[] = []

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    setTimeout(() => this.dispatchEvent(new Event('close')), 0)
  }
})

beforeEach(() => {
  pos = [po('PO-1-1', 'Alpha', 'Draft'), po('PO-1-2', 'Beta', 'Approved'), po('PO-1-3', 'Gamma', 'Cancelled')]
  calls.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(init.body as string) : undefined
      calls.push({ url, method, body })
      const json = (v: unknown) =>
        new Response(JSON.stringify(v), { status: 200, headers: { 'Content-Type': 'application/json' } })
      if (method === 'DELETE') return new Response(null, { status: 204 })
      if (method === 'PATCH') {
        const id = decodeURIComponent(url.split('/').pop()!)
        const current = pos.find((p) => p.id === id)!
        const next: PurchaseOrder = {
          ...current,
          status: body.status ?? current.status,
          lines: body.lines
            ? current.lines.map((l) => ({
                ...l,
                cartons: body.lines.find((c: POLine) => c.sap_code === l.sap_code && c.city === l.city).cartons,
              }))
            : current.lines,
        }
        pos = pos.map((p) => (p.id === id ? next : p))
        return json(next)
      }
      return json(pos)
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
      <PurchaseOrdersPage />
    </MemoryRouter>,
  )
}

const lane = (name: string) => screen.getByRole('region', { name })

describe('PurchaseOrdersPage', () => {
  it('puts each PO in its status column and hides cancelled ones', async () => {
    show()
    await screen.findByRole('button', { name: /PO-1-1/ })
    expect(within(lane('Draft')).getByRole('button', { name: /Alpha/ })).toBeTruthy()
    expect(within(lane('Approved')).getByRole('button', { name: /Beta/ })).toBeTruthy()
    expect(within(lane('Draft')).getByText('2 lines · 6 ctn')).toBeTruthy()
    expect(screen.queryByText('Gamma')).toBeNull()
    expect(screen.getByText(/1 cancelled hidden/)).toBeTruthy()
  })

  it('shows cancelled POs in their own column on request', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Show cancelled' }))
    expect(within(lane('Cancelled')).getByRole('button', { name: /Gamma/ })).toBeTruthy()
  })

  it('drops the Cancelled column once nothing is cancelled', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: 'Show cancelled' }))
    fireEvent.click(within(lane('Cancelled')).getByRole('button', { name: /Gamma/ }))
    const dialog = screen.getByRole('dialog', { name: /PO-1-3/ })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete PO-1-3' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Cancelled' })).toBeNull())
  })

  it('edits a draft’s quantities and approves it', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
    const dialog = screen.getByRole('dialog', { name: /PO-1-1/ })
    // 4 cartons x 24 pieces, on the line and as the total (the other line has no packing size)
    expect(within(dialog).getAllByText('96')).toHaveLength(2)
    expect(within(dialog).getAllByText('—').length).toBeGreaterThan(0)
    const inputs = within(dialog).getAllByRole('spinbutton')
    expect(inputs).toHaveLength(2)
    fireEvent.change(inputs[0], { target: { value: '9' } })
    // Unsaved quantities: no Excel download of the old ones
    expect(within(dialog).queryByRole('link', { name: /Excel/ })).toBeNull()
    expect((within(dialog).getByRole('button', { name: /Excel/ }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1))
    const [approve] = calls.filter((c) => c.method === 'PATCH')
    expect(approve.url).toBe('/api/pos/PO-1-1')
    expect(approve.body).toEqual({
      lines: [
        { sap_code: '100', city: 'YGN', cartons: 9 },
        { sap_code: '100', city: 'MDY', cartons: 2 },
      ],
      status: 'Approved',
    })
    await waitFor(() => expect(within(lane('Approved')).getByRole('button', { name: /Alpha/ })).toBeTruthy())
  })

  it('refuses a quantity that is not a whole number of cartons', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: /Alpha/ }))
    const dialog = screen.getByRole('dialog', { name: /PO-1-1/ })
    fireEvent.change(within(dialog).getAllByRole('spinbutton')[0], { target: { value: '2.5' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save quantities' }))
    expect(within(dialog).getByRole('alert').textContent).toMatch(/whole number/)
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(0)
  })

  it('an approved PO has no inputs and can be marked sent', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: /Beta/ }))
    const dialog = screen.getByRole('dialog', { name: /PO-1-2/ })
    expect(within(dialog).queryAllByRole('spinbutton')).toHaveLength(0)
    expect(within(dialog).getByRole('link', { name: /Excel/ }).getAttribute('href')).toBe('/api/pos/PO-1-2/export')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Mark sent' }))
    await waitFor(() =>
      expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ status: 'Sent to principal' }),
    )
  })

  it('deletes a PO after asking', async () => {
    show()
    fireEvent.click(await screen.findByRole('button', { name: /Beta/ }))
    const dialog = screen.getByRole('dialog', { name: /PO-1-2/ })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete PO-1-2' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'DELETE')?.url).toBe('/api/pos/PO-1-2'))
    await waitFor(() => expect(screen.queryByRole('button', { name: /Beta/ })).toBeNull())
  })

  it('moves a card dropped on another column', async () => {
    show()
    const card = await screen.findByRole('button', { name: /Alpha/ })
    const data = new Map<string, string>()
    const dataTransfer = {
      setData: (k: string, v: string) => data.set(k, v),
      getData: (k: string) => data.get(k) ?? '',
      effectAllowed: 'move',
      dropEffect: 'move',
    }
    fireEvent.dragStart(card, { dataTransfer })
    fireEvent.dragOver(lane('Received'), { dataTransfer })
    fireEvent.drop(lane('Received'), { dataTransfer })
    await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ status: 'Received' }))
  })

  it('says how to make one when there are none', async () => {
    pos = []
    show()
    expect(await screen.findByText(/No purchase orders yet/)).toBeTruthy()
  })
})
