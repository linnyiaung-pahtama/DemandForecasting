/** The colour theme, kept in the browser's local storage. It starts dark; base.css has both palettes. */
export const THEME_KEY = 'orderplan.theme'

export type Theme = 'dark' | 'light'

export function readTheme(raw: string | null): Theme {
  return raw === 'light' ? 'light' : 'dark'
}

export function loadTheme(): Theme {
  try {
    return readTheme(localStorage.getItem(THEME_KEY))
  } catch {
    return 'dark' // storage blocked
  }
}

/** Shows the theme (on <html data-theme>) and remembers it. */
export function applyTheme(theme: Theme, save = true) {
  document.documentElement.dataset.theme = theme
  if (!save) return
  try {
    localStorage.setItem(THEME_KEY, theme)
  } catch {
    // storage blocked: the choice lasts until the page reloads
  }
}
