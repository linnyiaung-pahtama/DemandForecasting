// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SelectAllButtons from './SelectAllButtons'

afterEach(cleanup)

describe('SelectAllButtons', () => {
  it('selects and deselects all, each off when there is nothing left to do', () => {
    const onSelect = vi.fn()
    const onDeselect = vi.fn()
    render(<SelectAllButtons shown={5} selected={5} onSelect={onSelect} onDeselect={onDeselect} />)
    const select = screen.getByRole('button', { name: 'Select all' }) as HTMLButtonElement
    const deselect = screen.getByRole('button', { name: 'Deselect all' }) as HTMLButtonElement
    expect(select.disabled).toBe(true) // all 5 already selected
    fireEvent.click(deselect)
    expect(onDeselect).toHaveBeenCalledTimes(1)
    cleanup()

    render(<SelectAllButtons shown={5} selected={0} onSelect={onSelect} onDeselect={onDeselect} />)
    expect((screen.getByRole('button', { name: 'Deselect all' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Select all' }))
    expect(onSelect).toHaveBeenCalledTimes(1)
  })

  it('names how many a search shows', () => {
    render(<SelectAllButtons shown={3} selected={1} searching onSelect={() => {}} onDeselect={() => {}} />)
    expect(screen.getByRole('button', { name: 'Select 3 shown' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Deselect 3 shown' })).toBeTruthy()
  })

  it('is all off when disabled', () => {
    render(<SelectAllButtons shown={3} selected={1} disabled onSelect={() => {}} onDeselect={() => {}} />)
    for (const b of screen.getAllByRole('button')) expect((b as HTMLButtonElement).disabled).toBe(true)
  })
})
