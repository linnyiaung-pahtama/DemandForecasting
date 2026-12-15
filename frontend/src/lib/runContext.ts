import { useOutletContext } from 'react-router-dom'
import type { PlanVersion, RunRecord } from '../types'

/** What the run layout (header + tabs) shares with the run's tab pages. */
export interface RunContext {
  runId: number
  run: RunRecord
  /** Replace the run, e.g. after commits are saved; the header and every tab update. */
  setRun: (run: RunRecord) => void
  /** Bumps each time the run is replaced (recalculate, saved commits): pages that fetch more data refetch on it. */
  version: number
  /** A submitted plan with edits: load it as submitted ('original') or with its edits ('updated'). */
  showVersion: (version: PlanVersion) => Promise<void>
}

/** The current run, for a page rendered inside the run layout. */
export function useRun(): RunContext {
  return useOutletContext<RunContext>()
}

/** The key of a plan row to open from another tab: `/runs/:id?row=<key>` (see rowKey in lib/mode). */
export const ROW_PARAM = 'row'
