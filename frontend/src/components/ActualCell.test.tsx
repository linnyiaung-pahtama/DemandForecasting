// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ActualCell from './ActualCell'

afterEach(cleanup)

const ygn = (value: number | null) => [{ city: 'YGN' as const, label: 'Yangon', value, forecast: 55 }]
const box = () => screen.getByRole('textbox', { name: /Dec W1/ }) as HTMLInputElement

describe('ActualCell, one region', () => {
  it('shows the forecast until an actual is typed, and saves on Enter', async () => {
    const onSave = vi.fn(async () => {})
    render(<ActualCell label="Dec W1" regions={ygn(null)} onSave={onSave} />)
    expect(box().value).toBe('')
    expect(box().placeholder).toBe('55')
    fireEvent.change(box(), { target: { value: '38' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    await waitFor(() => expect(onSave).toHaveBeenCalledWith([{ city: 'YGN', cartons: 38 }]))
  })

  it('marks an actual and clears it when emptied', async () => {
    const onSave = vi.fn(async () => {})
    render(<ActualCell label="Dec W1" regions={ygn(38)} onSave={onSave} />)
    expect(box().value).toBe('38')
    expect(screen.getByText('actual')).toBeTruthy()
    expect(screen.getByText('fcst 55')).toBeTruthy()
    fireEvent.change(box(), { target: { value: '' } })
    fireEvent.blur(box())
    await waitFor(() => expect(onSave).toHaveBeenCalledWith([{ city: 'YGN', cartons: null }]))
  })

  it('does not save an unchanged value, and Escape puts the saved one back', () => {
    const onSave = vi.fn(async () => {})
    render(<ActualCell label="Dec W1" regions={ygn(38)} onSave={onSave} />)
    fireEvent.blur(box())
    fireEvent.change(box(), { target: { value: '40' } })
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(box().value).toBe('38')
    expect(onSave).not.toHaveBeenCalled()
  })

  it('refuses text that is not cartons, and shows a refused save’s message keeping the typed text', async () => {
    const onSave = vi.fn(async () => {
      throw new Error('3102111001 Yangon: only 20 ctn were in stock in Dec W1.')
    })
    render(<ActualCell label="Dec W1" regions={ygn(null)} onSave={onSave} />)
    box().focus()
    fireEvent.change(box(), { target: { value: '-3' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(screen.getByRole('alert').textContent).toMatch(/0 or more/)
    expect(onSave).not.toHaveBeenCalled()
    fireEvent.change(box(), { target: { value: '30' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect((await screen.findByRole('alert')).textContent).toMatch(/only 20 ctn/)
    expect(box().value).toBe('30')
    expect(document.activeElement).toBe(box()) // still focused, so Escape reaches it
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(box().value).toBe('')
  })

  it('fills an empty box with the forecast, selected, when it gets focus, so typing or Backspace replaces it', () => {
    const onSave = vi.fn(async () => {})
    render(<ActualCell label="Dec W1" regions={ygn(null)} onSave={onSave} />)
    fireEvent.focus(box())
    expect(box().value).toBe('55')
    expect([box().selectionStart, box().selectionEnd]).toEqual([0, 2])
  })

  it('saves nothing when the filled-in forecast is left untouched, but Enter takes it as the actual', async () => {
    const onSave = vi.fn(async () => {})
    render(<ActualCell label="Dec W1" regions={ygn(null)} onSave={onSave} />)
    fireEvent.focus(box())
    fireEvent.blur(box())
    expect(onSave).not.toHaveBeenCalled()
    expect(box().value).toBe('')
    fireEvent.focus(box())
    fireEvent.keyDown(box(), { key: 'Enter' })
    await waitFor(() => expect(onSave).toHaveBeenCalledWith([{ city: 'YGN', cartons: 55 }]))
  })

  it('says it is saving, then that it saved', async () => {
    let finish = () => {}
    const onSave = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    render(<ActualCell label="Dec W1" regions={ygn(null)} onSave={onSave} />)
    fireEvent.focus(box())
    fireEvent.change(box(), { target: { value: '12' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(screen.getByRole('status').textContent).toMatch(/Saving/)
    finish()
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Saved/))
  })

  it('saves once when Enter is followed by leaving the cell while saving', async () => {
    let finish = () => {}
    const onSave = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
    render(<ActualCell label="Dec W1" regions={ygn(null)} onSave={onSave} />)
    box().focus()
    fireEvent.change(box(), { target: { value: '12' } })
    fireEvent.keyDown(box(), { key: 'Enter' })
    fireEvent.blur(box())
    finish()
    await waitFor(() => expect(box().readOnly).toBe(false))
    expect(onSave).toHaveBeenCalledTimes(1)
  })
})

describe('ActualCell, both regions', () => {
  it('opens a form with a field per region and saves both in one call', async () => {
    const onSave = vi.fn(async () => {})
    render(
      <ActualCell
        label="Dec W1"
        regions={[
          { city: 'YGN', label: 'Yangon', value: 10, forecast: 12 },
          { city: 'MDY', label: 'Mandalay', value: null, forecast: 8 },
        ]}
        onSave={onSave}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Dec W1/ }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Yangon' }), { target: { value: '11' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Mandalay' }), { target: { value: '7' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([
        { city: 'YGN', cartons: 11 },
        { city: 'MDY', cartons: 7 },
      ]),
    )
    await waitFor(() => expect(screen.getByRole('status').textContent).toMatch(/Saved/))
  })

  it('shows the two regions’ forecast beside an actual', () => {
    render(
      <ActualCell
        label="Dec W1"
        regions={[
          { city: 'YGN', label: 'Yangon', value: 10, forecast: 12 },
          { city: 'MDY', label: 'Mandalay', value: null, forecast: 8 },
        ]}
        onSave={vi.fn(async () => {})}
      />,
    )
    expect(screen.getByText('fcst 20')).toBeTruthy()
  })
})
