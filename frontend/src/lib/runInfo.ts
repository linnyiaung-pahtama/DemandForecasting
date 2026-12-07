import type { RunListItem, RunRecord } from '../types'
import { groupWarnings, peakWarnings, runOutWarnings } from './warnings'

/** The run's input files: label, file name, or why it has none (runs saved before that file was used). */
export function runFiles(run: RunListItem): { label: string; name: string | null; missing: string }[] {
  return [
    { label: 'Sales Forecast', name: run.file_name, missing: '' },
    { label: 'Actual Sales', name: run.sales_file_name, missing: '' },
    { label: 'PG Expiry Check', name: run.pg_file_name, missing: 'Saved before the stock reports were used' },
    { label: 'PDG Stock List', name: run.pdg_file_name, missing: 'Saved before the stock reports were used' },
    { label: 'Stock in Transit', name: run.sit_file_name, missing: 'Saved before the Stock in Transit file was used' },
  ]
}

/** File and SKU warnings of a run, as the Inputs and warnings tab lists them (run-out and peak flags included). */
export function runWarnings(run: RunRecord) {
  return groupWarnings([...run.parsed.warnings, ...peakWarnings(run.result.skus)], run.actual.warnings, run.stock?.warnings ?? [], [
    ...(run.stock?.sit_warnings ?? []),
    ...runOutWarnings(run.result.skus),
  ])
}
