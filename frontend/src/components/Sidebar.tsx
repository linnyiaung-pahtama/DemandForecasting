import { useEffect, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { foldedValue, readFolded, SIDEBAR_KEY } from '../lib/sidebar'
import { applyTheme, loadTheme, type Theme } from '../lib/theme'
import Icon, { BrandMark, type IconName } from './Icon'

interface Page {
  to: string
  name: string
  icon: IconName
  end?: boolean
}

/** The pages in their groups, in order. New pages go here. */
const GROUPS: { name: string; pages: Page[] }[] = [
  {
    name: 'Cycle',
    pages: [
      { to: '/center', name: 'Command Center', icon: 'gauge' },
      { to: '/', name: 'New plan', icon: 'plus', end: true },
      { to: '/history', name: 'Plans', icon: 'list' },
    ],
  },
  {
    name: 'Intelligence',
    pages: [
      { to: '/forecast', name: 'Forecast intelligence', icon: 'target' },
      { to: '/inventory', name: 'Inventory health', icon: 'pulse' },
      { to: '/scenario', name: 'Scenario lab', icon: 'flask' },
    ],
  },
  {
    name: 'Execution',
    pages: [
      { to: '/pos', name: 'Purchase orders', icon: 'box' },
      { to: '/settings', name: 'SKU settings', icon: 'settings' },
      { to: '/warehouses', name: 'Warehouses', icon: 'warehouse' },
    ],
  },
  {
    name: 'System',
    pages: [
      { to: '/data', name: 'Data hub', icon: 'database' },
      { to: '/audit', name: 'Audit trail', icon: 'clock' },
    ],
  },
]

function loadFolded(): boolean {
  try {
    return readFolded(localStorage.getItem(SIDEBAR_KEY))
  } catch {
    return false // storage blocked: start open
  }
}

function saveFolded(folded: boolean) {
  try {
    localStorage.setItem(SIDEBAR_KEY, foldedValue(folded))
  } catch {
    // storage blocked: the choice lasts until the page reloads
  }
}

/**
 * The sidebar: the brand, a link per page in four groups (Cycle, Intelligence, Execution, System), a dark/light theme switch and a button that folds it to icons (both
 * remembered in the browser).
 * Folded, the group names give way to thin lines and each link names its page on hover. On narrow screens (base.css) it is a slim bar whose menu button opens
 * the links as a panel; picking a page closes it. "Plans" is also the active item on a run's pages.
 */
export default function Sidebar() {
  const { pathname } = useLocation()
  const onRun = pathname.startsWith('/runs/')
  const [folded, setFolded] = useState(loadFolded)
  const [menuOpen, setMenuOpen] = useState(false)
  const [theme, setTheme] = useState<Theme>(loadTheme)
  const asideRef = useRef<HTMLElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)

  // The narrow-screen menu closes on Esc (focus back on its button) and on a click outside the bar.
  useEffect(() => {
    if (!menuOpen) return
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault() // taken here, so the SKU drawer (which ignores a handled Esc) stays open
        setMenuOpen(false)
        menuButtonRef.current?.focus()
      }
    }
    function onPointer(e: PointerEvent) {
      if (!asideRef.current?.contains(e.target as Node)) setMenuOpen(false)
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer)
    }
  }, [menuOpen])

  // Shows the remembered theme on load (main.tsx sets it before the first paint, so this only keeps them in step).
  useEffect(() => applyTheme(theme, false), [theme])

  function toggleTheme() {
    const next: Theme = theme === 'dark' ? 'light' : 'dark'
    applyTheme(next)
    setTheme(next)
  }

  function toggleFolded() {
    saveFolded(!folded)
    setFolded(!folded)
  }

  return (
    <aside ref={asideRef} className="sidebar" data-folded={folded || undefined} data-menu-open={menuOpen || undefined}>
      <div className="sidebar-head">
        <span className="brand">
          <BrandMark />
          <span className="sidebar-label">
            Order <b>Plan</b>
          </span>
        </span>
        <button
          ref={menuButtonRef}
          type="button"
          className="sidebar-menu"
          aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen}
          aria-controls="main-nav"
          onClick={() => setMenuOpen((open) => !open)}
        >
          <Icon name={menuOpen ? 'close' : 'menu'} size={20} />
        </button>
      </div>
      <nav id="main-nav" aria-label="Main">
        {GROUPS.map((g) => (
          <div key={g.name} className="sidebar-group" role="group" aria-label={g.name}>
            <span className="sidebar-group-name sidebar-label" aria-hidden="true">
              {g.name}
            </span>
            {g.pages.map((p) => (
              <NavLink
                key={p.to}
                to={p.to}
                end={p.end}
                title={folded ? p.name : undefined}
                aria-label={folded ? p.name : undefined}
                className={({ isActive }) => (isActive || (p.to === '/history' && onRun) ? 'active' : undefined)}
                onClick={() => setMenuOpen(false)}
              >
                <Icon name={p.icon} size={18} />
                <span className="sidebar-label">{p.name}</span>
              </NavLink>
            ))}
          </div>
        ))}
      </nav>
      <button
        type="button"
        className="sidebar-fold sidebar-theme"
        aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        title={folded ? (theme === 'dark' ? 'Light theme' : 'Dark theme') : undefined}
        onClick={toggleTheme}
      >
        <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
        <span className="sidebar-label">{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
      </button>
      <button
        type="button"
        className="sidebar-fold"
        aria-label={folded ? 'Expand sidebar' : 'Collapse sidebar'}
        title={folded ? 'Expand sidebar' : undefined}
        onClick={toggleFolded}
      >
        <Icon name="chevronLeft" size={18} />
        <span className="sidebar-label">Collapse</span>
      </button>
    </aside>
  )
}
