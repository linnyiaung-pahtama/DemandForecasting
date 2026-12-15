import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { errorText, listRuns } from '../api'
import { fmtDate } from '../lib/format'
import { latestRunId } from '../lib/runsList'
import type { RunListItem } from '../types'

/**
 * The plan a one-plan page shows: the one in ?run=, else the latest. Pages like the Command Center and Inventory
 * health use it with <PlanPicker>.
 */
// eslint-disable-next-line react-refresh/only-export-components
export function usePickedPlan() {
  const [params, setParams] = useSearchParams()
  const [runs, setRuns] = useState<RunListItem[] | null>(null)
  const [error, setError] = useState<string | null>(null) // the plans list could not be read

  useEffect(() => {
    listRuns().then(setRuns, (e) => setError(errorText(e)))
  }, [])

  const asked = Number(params.get('run'))
  const runId = runs === null ? null : runs.some((r) => r.id === asked) ? asked : latestRunId(runs)
  const newest = useMemo(() => (runs ? [...runs].sort((a, b) => b.id - a.id) : []), [runs])
  const pick = (id: number) => setParams({ run: String(id) }, { replace: true })
  return { runs, runId, newest, error, pick }
}

export default function PlanPicker({
  newest,
  runId,
  onPick,
}: {
  newest: RunListItem[]
  runId: number | null
  onPick: (id: number) => void
}) {
  if (newest.length === 0 || runId === null) return null
  return (
    <label className="cc-pick">
      <span>Plan</span>
      <select aria-label="Plan" value={runId} onChange={(e) => onPick(Number(e.target.value))}>
        {newest.map((r) => (
          <option key={r.id} value={r.id}>
            #{r.id} · {fmtDate(r.plan_date)}
          </option>
        ))}
      </select>
    </label>
  )
}
