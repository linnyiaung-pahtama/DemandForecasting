import type { RunListItem, RunRecord } from '../types'
import { groupWarnings, runOutWarnings } from './warnings'

/** Why a stock report has no name: left out (planned from the other) or a run from before the stock reports. */
function stockMissing(otherName: string | null, other: string): string {
  return otherName !== null ? `Not uploaded: planned from the ${other} only` : 'Saved before the stock reports were used'
}

/** An input file of a plan; the API's name for it when replacing it (POST /api/runs/:id/files/:kind). */
export type FileKind = 'forecast' | 'sales' | 'pg' | 'pdg' | 'sit'

/** The run's input files: label, file name, or why it has none (runs saved before that file was used). */
export function runFiles(run: RunListItem): { kind: FileKind; label: string; name: string | null; missing: string }[] {
  return [
    { kind: 'forecast', label: 'Sales Forecast', name: run.file_name, missing: '' },
    { kind: 'sales', label: 'Actual Sales', name: run.sales_file_name, missing: '' },
    { kind: 'pg', label: 'PG Expiry Check', name: run.pg_file_name, missing: stockMissing(run.pdg_file_name, 'PDG Stock List') },
    { kind: 'pdg', label: 'PDG Stock List', name: run.pdg_file_name, missing: stockMissing(run.pg_file_name, 'PG Expiry Check') },
    { kind: 'sit', label: 'Stock in Transit', name: run.sit_file_name, missing: 'Saved before the Stock in Transit file was used' },
  ]
}

/**
 * The button that swaps one input file of a plan for a new copy and recalculates the plan: Add for the stock report
 * it was made without, and why it can't be used, if so. None for the Sales Forecast: its rows are the plan's rows, so a
 * new forecast is a new plan.
 */
export function fileAction(run: RunRecord, kind: FileKind): { label: 'Replace' | 'Add'; blocked: string | null } | null {
  if (kind === 'forecast') return null
  const name = runFiles(run).find((f) => f.kind === kind)?.name ?? null
  const label = name === null ? 'Add' : 'Replace'
  if (run.submitted_at) return { label, blocked: 'A submitted plan can’t be changed. Make a new plan to use a new file.' }
  if (kind !== 'sales' && !run.stock) {
    return { label, blocked: 'This plan was made before the stock reports were used. Make a new plan instead.' }
  }
  return { label, blocked: null }
}

/** File and SKU warnings of a run, as the Inputs and warnings tab lists them (run-out flags included). */
export function runWarnings(run: RunRecord) {
  return groupWarnings(run.parsed.warnings, run.actual.warnings, run.stock?.warnings ?? [], [
    ...(run.stock?.sit_warnings ?? []),
    ...runOutWarnings(run.result.skus),
  ])
}
