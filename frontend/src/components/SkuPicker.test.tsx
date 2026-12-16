// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SkuPicker from './SkuPicker'

afterEach(cleanup)

const skus = [
  { sap_code: '4801111002', supplier: 'Pai', description: 'Pai Cheese Ball 10g' },
  { sap_code: '4801111001', supplier: 'Pai', description: 'Pai Cheese Ring 10g' },
  { sap_code: '3102111001', supplier: 'CFC', description: 'Wafer' },
]

describe('SkuPicker', () => {
  it('unticks a whole principal from its box', () => {
    const onChange = vi.fn()
    render(<SkuPicker skus={skus} leftOut={new Set()} onChange={onChange} disabled={false} />)
    expect(screen.getByText('All 3 SKUs in the plan')).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Pai: all shown SKUs'))
    expect([...onChange.mock.calls[0][0]].sort()).toEqual(['4801111001', '4801111002'])
  })

  it('shows a part-ticked principal and the count left in the plan', () => {
    render(<SkuPicker skus={skus} leftOut={new Set(['4801111002'])} onChange={() => {}} disabled={false} />)
    expect(screen.getByText('2 of 3 SKUs in the plan')).toBeTruthy()
    expect((screen.getByLabelText('Pai: all shown SKUs') as HTMLInputElement).indeterminate).toBe(true)
  })

  it('starts with each principal folded, and opens one from its toggle', () => {
    render(<SkuPicker skus={skus} leftOut={new Set()} onChange={() => {}} disabled={false} />)
    expect(screen.queryByText('Pai Cheese Ball 10g')).toBeNull()
    const toggle = screen.getByRole('button', { name: 'Show Pai SKUs' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(screen.getByText('Pai Cheese Ball 10g')).toBeTruthy()
    expect(screen.queryByText('Wafer')).toBeNull() // CFC stays folded
    fireEvent.click(screen.getByRole('button', { name: 'Hide Pai SKUs' }))
    expect(screen.queryByText('Pai Cheese Ball 10g')).toBeNull()
  })

  it('opens the principals with matches while searching', () => {
    render(<SkuPicker skus={skus} leftOut={new Set()} onChange={() => {}} disabled={false} />)
    fireEvent.change(screen.getByPlaceholderText(/Search by SAP code/), { target: { value: 'ring' } })
    expect(screen.getByText('Pai Cheese Ring 10g')).toBeTruthy()
  })

  it('deselects all, then selects all again', () => {
    const onChange = vi.fn()
    const { rerender } = render(<SkuPicker skus={skus} leftOut={new Set()} onChange={onChange} disabled={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Deselect all' }))
    expect([...onChange.mock.calls[0][0]].sort()).toEqual(['3102111001', '4801111001', '4801111002'])
    rerender(<SkuPicker skus={skus} leftOut={new Set(onChange.mock.calls[0][0])} onChange={onChange} disabled={false} />)
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect([...onChange.mock.calls[1][0]]).toEqual([])
  })

  it('deselect applies only to the SKUs the search shows', () => {
    const onChange = vi.fn()
    render(<SkuPicker skus={skus} leftOut={new Set()} onChange={onChange} disabled={false} />)
    fireEvent.change(screen.getByPlaceholderText(/Search by SAP code/), { target: { value: 'ring' } })
    fireEvent.click(screen.getByRole('button', { name: 'Deselect 1 shown' }))
    expect([...onChange.mock.calls[0][0]]).toEqual(['4801111001'])
  })
})
