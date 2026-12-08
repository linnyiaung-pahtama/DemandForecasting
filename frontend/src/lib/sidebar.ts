/** Whether the sidebar is folded to icons, kept in the browser's local storage. It starts open. */
export const SIDEBAR_KEY = 'orderplan.sidebar'

export function readFolded(raw: string | null): boolean {
  return raw === 'folded'
}

export function foldedValue(folded: boolean): 'folded' | 'open' {
  return folded ? 'folded' : 'open'
}
