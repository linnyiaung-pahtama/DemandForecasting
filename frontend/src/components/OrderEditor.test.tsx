// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import OrderEditor from './OrderEditor'
import type { OrderLine } from '../types'

const orders: OrderLine[] = [
  { date: '2027-01-04', qty: 30, moq_applied: false },
  { date: '2027-01-18', qty: 50, moq_applied: false, original_qty: 20 },
]

afterEach(cleanup)

const input = (name: RegExp) => screen.getByRole('spinbutton', { name }) as HTMLInputElement
const save = () => screen.getByRole('button', { name: /Save/ }) as HTMLButtonElement

describe('OrderEditor', () => {
  it('shows each order with its quantity, and what an edited one was when submitted', () => {
    render(<OrderEditor orders={orders} moq={0} onSave={vi.fn()} />)
    expect(input(/4 Jan 2027/).value).toBe('30')
    expect(input(/18 Jan 2027/).value).toBe('50')
    expect(screen.getByText(/Submitted: 20/)).toBeTruthy()
    expect(save().disabled).toBe(true) // nothing changed yet
  })

  it('saves only the changed orders, as whole cartons', async () => {
    const onSave = vi.fn(async () => {})
    render(<OrderEditor orders={orders} moq={0} onSave={onSave} />)
    fireEvent.change(input(/4 Jan 2027/), { target: { value: '45' } })
    expect(save().disabled).toBe(false)
    fireEvent.click(save())
    await waitFor(() => expect(onSave).toHaveBeenCalledWith([{ date: '2027-01-04', qty: 45 }]))
  })

  it('refuses a quantity that is not a whole number of cartons', () => {
    const onSave = vi.fn()
    render(<OrderEditor orders={orders} moq={0} onSave={onSave} />)
    fireEvent.change(input(/4 Jan 2027/), { target: { value: '2.5' } })
    fireEvent.click(save())
    expect(screen.getByRole('alert').textContent).toMatch(/whole number/)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('warns when a changed order is below the MOQ', () => {
    render(<OrderEditor orders={orders} moq={40} onSave={vi.fn()} />)
    fireEvent.change(input(/4 Jan 2027/), { target: { value: '12' } })
    expect(screen.getByText(/below the MOQ of 40/)).toBeTruthy()
  })

  it('starts an order worked out again from actual sales at its submitted quantity, and can take the new one', async () => {
    const onSave = vi.fn(async () => {})
    const recalculated: OrderLine[] = [
      { date: '2027-01-04', qty: 96, moq_applied: false, original_qty: 110, recalculated: true },
    ]
    render(<OrderEditor orders={recalculated} moq={0} onSave={onSave} />)
    expect(input(/4 Jan 2027/).value).toBe('110')
    expect(screen.getByText(/now 96/)).toBeTruthy()
    expect(save().disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Use new quantity' }))
    expect(input(/4 Jan 2027/).value).toBe('96')
    fireEvent.click(save())
    await waitFor(() => expect(onSave).toHaveBeenCalledWith([{ date: '2027-01-04', qty: 96 }]))
  })

  it('shows the error when saving fails, keeping the typed quantities', async () => {
    const onSave = vi.fn(async () => {
      throw new Error('Plan 1 could not be saved.')
    })
    render(<OrderEditor orders={orders} moq={0} onSave={onSave} />)
    fireEvent.change(input(/4 Jan 2027/), { target: { value: '45' } })
    fireEvent.click(save())
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be saved/)
    expect(input(/4 Jan 2027/).value).toBe('45')
  })
})
