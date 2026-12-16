// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import CreatePosDialog from './CreatePosDialog'
import type { PurchaseOrder, SkuResult } from '../types'

const RUN = 261211084740

function sku(code: string, supplier: string, qty: number): SkuResult {
  return { sap_code: code, supplier, description: `item ${code}`, city: 'YGN', plan_order_qty: qty } as SkuResult
}

const skus = [sku('1', 'Alpha', 5), sku('2', 'Beta', 8), sku('3', 'Beta', 2)]

function po(id: string, supplier: string, status = 'Draft', run_id = RUN): PurchaseOrder {
  return { id, run_id, supplier, status, order_date: '2026-12-14', created_at: '', lines: [], history: [] } as PurchaseOrder
}

const calls: { url: string; method: string; body?: string }[] = []

beforeAll(() => {
  // jsdom has no <dialog> methods; like a browser, close() fires its "close" event a moment later
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
    setTimeout(() => this.dispatchEvent(new Event('close')), 0)
  }
})

beforeEach(() => {
  calls.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      calls.push({ url, method, body: init?.body as string | undefined })
      const body =
        method === 'POST'
          ? [po(`PO-${RUN}-3`, 'Alpha')]
          : [po(`PO-${RUN}-1`, 'Beta'), po(`PO-${RUN}-2`, 'Alpha', 'Cancelled'), po('PO-1-1', 'Alpha', 'Draft', 1)]
      return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }),
  )
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function show(onClose = vi.fn()) {
  render(
    <MemoryRouter>
      <CreatePosDialog runId={RUN} skus={skus} onClose={onClose} />
    </MemoryRouter>,
  )
}

describe('CreatePosDialog', () => {
  it('ticks principals with an order, but not one that already has a live PO from this plan', async () => {
    show()
    const alpha = await screen.findByRole('checkbox', { name: /Alpha/ })
    const beta = screen.getByRole('checkbox', { name: /Beta/ })
    await waitFor(() => expect((beta as HTMLInputElement).checked).toBe(false))
    expect((alpha as HTMLInputElement).checked).toBe(true) // its only PO from this plan is cancelled; PO-1-1 is another plan's
    expect(screen.getByText(/already has PO-261211084740-1/)).toBeTruthy()
    expect(screen.getByText('2 lines · 10 ctn')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create 1 draft PO' })).toBeTruthy()
  })

  it('creates POs for the ticked principals', async () => {
    show()
    await waitFor(() => expect((screen.getByRole('checkbox', { name: /Beta/ }) as HTMLInputElement).checked).toBe(false))
    fireEvent.click(screen.getByRole('checkbox', { name: /Beta/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Create 2 draft POs' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true))
    const post = calls.find((c) => c.method === 'POST')!
    expect(post.url).toBe(`/api/runs/${RUN}/pos`)
    expect(JSON.parse(post.body!)).toEqual({ suppliers: ['Alpha', 'Beta'] })
  })

  it('stays open when React mounts it twice (development), and closes on Escape', async () => {
    const onClose = vi.fn()
    render(
      <StrictMode>
        <MemoryRouter>
          <CreatePosDialog runId={RUN} skus={skus} onClose={onClose} />
        </MemoryRouter>
      </StrictMode>,
    )
    await screen.findByRole('checkbox', { name: /Alpha/ })
    await new Promise((r) => setTimeout(r, 20))
    expect(onClose).not.toHaveBeenCalled()
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('waits for the existing POs before allowing create, and stays off if they could not be read', async () => {
    let fail: () => void = () => {}
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            fail = () => resolve(new Response(JSON.stringify({ detail: 'down' }), { status: 500 }))
          }),
      ),
    )
    show()
    const create = () => screen.getByRole('button', { name: /Create \d+ draft/ }) as HTMLButtonElement
    expect(create().disabled).toBe(true)
    fail()
    await screen.findByRole('alert')
    expect(create().disabled).toBe(true)
  })

  it('selects and deselects every principal at once', async () => {
    show()
    await waitFor(() => expect((screen.getByRole('checkbox', { name: /Beta/ }) as HTMLInputElement).checked).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(screen.getAllByRole('checkbox').every((c) => (c as HTMLInputElement).checked)).toBe(true)
    expect(screen.getByRole('button', { name: 'Create 2 draft POs' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Deselect all' }))
    expect(screen.getAllByRole('checkbox').some((c) => (c as HTMLInputElement).checked)).toBe(false)
    expect((screen.getByRole('button', { name: 'Create 0 draft POs' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('cannot create with nothing ticked', async () => {
    show()
    fireEvent.click(await screen.findByRole('checkbox', { name: /Alpha/ }))
    await waitFor(() => expect((screen.getByRole('checkbox', { name: /Beta/ }) as HTMLInputElement).checked).toBe(false))
    expect((screen.getByRole('button', { name: /Create 0 draft POs/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})
