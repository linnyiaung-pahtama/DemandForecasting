import type { RunListItem } from '../types'

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

export interface RunFileSlot {
  label: string
  name: string | null // null: the run was saved before this file was used
}

/** A run's five input files in upload order; a null name means the run was saved before that file was used. */
export function runFileSlots(run: RunListItem): RunFileSlot[] {
  return [
    { label: 'Sales Forecast', name: run.file_name },
    { label: 'Actual Sales', name: run.sales_file_name },
    { label: 'PG Expiry Check', name: run.pg_file_name },
    { label: 'PDG Stock List', name: run.pdg_file_name },
    { label: 'Stock in Transit', name: run.sit_file_name },
  ]
}

/** "All 5", or e.g. "4 of 5 · Stock in Transit not used yet". */
export function filesSummary(slots: RunFileSlot[]): string {
  const missing = slots.filter((s) => s.name === null).map((s) => s.label)
  if (missing.length === 0) return `All ${slots.length}`
  return `${slots.length - missing.length} of ${slots.length} · ${missing.join(', ')} not used yet`
}

/** One line per file, e.g. "PG Expiry Check: pg.xlsx" or "Stock in Transit: saved before this file was used". */
export function fileSlotText(slot: RunFileSlot): string {
  return `${slot.label}: ${slot.name ?? 'saved before this file was used'}`
}

/** The newest run's id (the highest), or null when there are none. */
export function latestRunId(runs: RunListItem[]): number | null {
  return runs.reduce<number | null>((max, r) => (max === null || r.id > max ? r.id : max), null)
}

/**
 * Runs matching the search: a run number ("48" or "#48", exact) or part of any input file name (case-insensitive).
 * A blank search keeps every run.
 */
export function searchRuns(runs: RunListItem[], query: string): RunListItem[] {
  const q = query.trim().toLowerCase()
  if (!q) return runs
  const number = q.replace(/^#\s*/, '')
  return runs.filter(
    (r) =>
      (number !== '' && String(r.id).startsWith(number)) ||   // run numbers are yymmddhhmmss: "261129" = 29 Nov 2026
      (!q.startsWith('#') &&
        runFileSlots(r).some((s) => s.name !== null && s.name.toLowerCase().includes(q))),
  )
}

/** "2026-10" -> "October 2026". */
export function monthHeading(key: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(key)
  const name = match ? MONTH_NAMES[Number(match[2]) - 1] : undefined
  return match && name ? `${name} ${match[1]}` : key
}

/** Runs grouped by the month they were calculated in, newest month and newest run first. */
export function groupRunsByMonth(runs: RunListItem[]): { key: string; label: string; runs: RunListItem[] }[] {
  const sorted = [...runs].sort((a, b) =>
    a.created_at === b.created_at ? b.id - a.id : a.created_at < b.created_at ? 1 : -1,
  )
  const groups: { key: string; label: string; runs: RunListItem[] }[] = []
  for (const r of sorted) {
    const key = r.created_at.slice(0, 7)
    const last = groups[groups.length - 1]
    if (last && last.key === key) last.runs.push(r)
    else groups.push({ key, label: monthHeading(key), runs: [r] })
  }
  return groups
}
