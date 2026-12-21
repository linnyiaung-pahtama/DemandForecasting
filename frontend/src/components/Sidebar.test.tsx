// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import Sidebar from './Sidebar'

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar />
    </MemoryRouter>,
  )
}

const sidebar = () => document.querySelector('aside.sidebar') as HTMLElement

describe('Sidebar', () => {
  beforeEach(() => localStorage.clear())
  afterEach(cleanup)

  it('groups the pages into Cycle, Intelligence, Execution and System', () => {
    renderAt('/')
    const groups = screen.getAllByRole('group').map((g) => ({
      name: g.getAttribute('aria-label'),
      links: [...g.querySelectorAll('a')].map((a) => a.textContent?.trim()),
    }))
    expect(groups).toEqual([
      { name: 'Cycle', links: ['Command Center', 'New plan', 'Plans'] },
      { name: 'Intelligence', links: ['Forecast intelligence', 'Inventory health', 'Scenario lab'] },
      { name: 'Execution', links: ['Purchase orders', 'SKU settings', 'Warehouses'] },
      { name: 'System', links: ['Data hub', 'Audit trail'] },
    ])
  })

  it('links to each page', () => {
    renderAt('/')
    const hrefs = {
      'Command Center': '/center',
      'New plan': '/',
      Plans: '/history',
      'Forecast intelligence': '/forecast',
      'Inventory health': '/inventory',
      'Scenario lab': '/scenario',
      'Purchase orders': '/pos',
      'SKU settings': '/settings',
      Warehouses: '/warehouses',
      'Data hub': '/data',
      'Audit trail': '/audit',
    }
    for (const [name, href] of Object.entries(hrefs)) {
      expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(href)
    }
    const order = screen.getAllByRole('link').map((a) => a.textContent?.trim())
    expect(order.filter((t) => t && t in hrefs)).toEqual(Object.keys(hrefs))
  })

  it("keeps Plans active on a plan's pages", () => {
    renderAt('/runs/12/commits')
    expect(screen.getByRole('link', { name: 'Plans' }).classList.contains('active')).toBe(true)
    expect(screen.getByRole('link', { name: 'New plan' }).classList.contains('active')).toBe(false)
  })

  it('switches between the dark and light theme and remembers it', () => {
    renderAt('/')
    expect(document.documentElement.dataset.theme).toBe('dark')
    fireEvent.click(screen.getByRole('button', { name: 'Switch to light theme' }))
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(localStorage.getItem('orderplan.theme')).toBe('light')
    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }))
    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(localStorage.getItem('orderplan.theme')).toBe('dark')
  })

  it('folds and remembers it', () => {
    renderAt('/')
    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }))
    expect(localStorage.getItem('orderplan.sidebar')).toBe('folded')
    expect(sidebar().hasAttribute('data-folded')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Expand sidebar' }))
    expect(localStorage.getItem('orderplan.sidebar')).toBe('open')
    expect(sidebar().hasAttribute('data-folded')).toBe(false)
  })

  // jsdom doesn't load the CSS that hides the labels when folded, so check the names the links carry themselves.
  it('starts folded when saved, naming each link on hover', () => {
    localStorage.setItem('orderplan.sidebar', 'folded')
    renderAt('/')
    expect(sidebar().hasAttribute('data-folded')).toBe(true)
    for (const name of ['New plan', 'Plans', 'SKU settings']) {
      const link = screen.getByRole('link', { name })
      expect(link.getAttribute('aria-label')).toBe(name)
      expect(link.getAttribute('title')).toBe(name)
    }
  })

  it('shows no hover names when open', () => {
    renderAt('/')
    expect(screen.getByRole('link', { name: 'Plans' }).hasAttribute('title')).toBe(false)
  })

  it('closes the narrow-screen menu after picking a page', () => {
    renderAt('/')
    const menu = screen.getByRole('button', { name: 'Open menu' })
    fireEvent.click(menu)
    expect(sidebar().hasAttribute('data-menu-open')).toBe(true)
    expect(screen.getByRole('button', { name: 'Close menu' }).getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('link', { name: 'Plans' }))
    expect(sidebar().hasAttribute('data-menu-open')).toBe(false)
  })

  it('closes the menu on Esc, back on its button', () => {
    renderAt('/')
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(sidebar().hasAttribute('data-menu-open')).toBe(false)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open menu' }))
  })

  it('closes the menu on a click outside it', () => {
    renderAt('/')
    fireEvent.click(screen.getByRole('button', { name: 'Open menu' }))
    fireEvent.pointerDown(document.body)
    expect(sidebar().hasAttribute('data-menu-open')).toBe(false)
  })
})
