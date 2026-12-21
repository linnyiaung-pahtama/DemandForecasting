import type { StockSource, Warehouse } from '../types'

export const MAX_NAME = 200 // as the server allows

export type FileFilter = 'all' | StockSource

/** A warehouse as shown and saved: its runs of spaces (non-breaking ones too) made one plain space. */
export function cleanName(name: string): string {
  return name.replace(/\s+/g, ' ').trim()
}

/** How warehouses are matched, as the server does (parsing._norm: casefold, curly apostrophes as plain ones): case
 * and extra spaces don't matter. */
export function warehouseKey(name: string): string {
  return cleanName(name).replace(/[\u2018\u2019]/g, "'").toLowerCase().replace(/ß/g, 'ss').replace(/ς/g, 'σ')
}

function id(w: Pick<Warehouse, 'source' | 'name'>): string {
  return `${w.source}\u0000${warehouseKey(w.name)}`
}

/** The rows of one file (or all) whose name, or "sellable" / "non-sellable", contains the search. */
export function filterWarehouses(rows: Warehouse[], file: FileFilter, search: string): Warehouse[] {
  const q = warehouseKey(search)
  return rows.filter((w) => {
    if (file !== 'all' && w.source !== file) return false
    if (!q) return true
    return warehouseKey(w.name).includes(q) || (w.sellable ? 'sellable' : 'non-sellable') === q
  })
}

export function fileCounts(rows: Warehouse[]): Record<FileFilter, number> {
  return {
    all: rows.length,
    PG: rows.filter((w) => w.source === 'PG').length,
    PDG: rows.filter((w) => w.source === 'PDG').length,
  }
}

/** What an imported file would do to the list: warehouses it adds, ones whose answer it changes (named as on the
 * list), and how many it leaves as they are. The import never deletes. */
export function importChanges(
  rows: Warehouse[],
  imported: Warehouse[],
): { added: Warehouse[]; changed: Warehouse[]; same: number } {
  const byId = new Map(rows.map((w) => [id(w), w]))
  const added: Warehouse[] = []
  const changed: Warehouse[] = []
  let same = 0
  for (const w of imported) {
    const old = byId.get(id(w))
    if (!old) added.push(w)
    else if (old.sellable !== w.sellable) changed.push({ ...old, sellable: w.sellable })
    else same += 1
  }
  return { added, changed, same }
}

/** What is wrong with a new warehouse's name, or null. */
export function nameProblem(name: string, source: StockSource, rows: Warehouse[]): string | null {
  const clean = cleanName(name)
  if (!clean) return 'Enter the warehouse.'
  if (clean.length > MAX_NAME) return `Keep it to ${MAX_NAME} characters.`
  const there = rows.find((w) => id(w) === id({ source, name: clean }))
  return there ? `${source} ${there.name} is on the list already: edit it there.` : null
}
