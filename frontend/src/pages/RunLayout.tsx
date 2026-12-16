import { useEffect, useRef, useState } from 'react'
import { Outlet, useParams } from 'react-router-dom'
import { errorText, getRun, listRuns, recalculate, saveRun, submitRun } from '../api'
import RunHeader from '../components/RunHeader'
import type { RunContext } from '../lib/runContext'
import { usePlanMode } from '../lib/usePlanMode'
import type { PlanVersion, RunRecord } from '../types'

// Keyed by run id so switching runs remounts the layout and its tab: no stale run, filters or selection carry over.
export default function RunLayout() {
  const { id } = useParams()
  return <RunView key={id} runId={Number(id)} />
}

/** Loads the run once for all its tabs; the header's Recalculate replaces it for every tab. */
function RunView({ runId }: { runId: number }) {
  const [run, setRunState] = useState<RunRecord | null>(null)
  const [version, setVersion] = useState(0)
  const [latestId, setLatestId] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [mode] = usePlanMode()
  // Ignore a slow response that arrives after the page has moved to another run.
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    getRun(runId)
      .then((r) => {
        if (mounted.current) setRunState(r)
      })
      .catch((err) => {
        if (mounted.current) setError(errorText(err))
      })
    // Only for the "Latest run" badge: a failure here just leaves the badge off.
    listRuns()
      .then((runs) => {
        if (mounted.current) setLatestId(runs.reduce<number | null>((max, r) => (max === null || r.id > max ? r.id : max), null))
      })
      .catch(() => {})
    return () => {
      mounted.current = false
    }
  }, [runId])

  function setRun(next: RunRecord) {
    setRunState(next)
    setVersion((v) => v + 1)
  }

  // A submitted plan with edits: show it as submitted, or with its edits (the updated order plan).
  async function showVersion(next: PlanVersion) {
    setError(null)
    try {
      const fresh = await getRun(runId, next)
      if (mounted.current) setRun(fresh)
    } catch (err) {
      if (mounted.current) setError(errorText(err))
    }
  }

  async function onSubmit() {
    setSubmitting(true)
    setError(null)
    try {
      const done = await submitRun(runId)
      if (mounted.current) setRun(done)
    } catch (err) {
      if (mounted.current) setError(errorText(err))
    } finally {
      if (mounted.current) setSubmitting(false)
    }
  }

  async function onSave() {
    setSaving(true)
    setError(null)
    try {
      const done = await saveRun(runId)
      if (mounted.current) {
        setRun(done)
        setLatestId((max) => (max === null || done.id > max ? done.id : max)) // now listed, it may be the latest
      }
    } catch (err) {
      if (mounted.current) setError(errorText(err))
    } finally {
      if (mounted.current) setSaving(false)
    }
  }

  async function onRecalculate() {
    setBusy(true)
    setError(null)
    try {
      const fresh = await recalculate(runId)
      if (mounted.current) setRun(fresh)
    } catch (err) {
      if (mounted.current) setError(errorText(err))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  if (!run) {
    return (
      <main className="run-page">
        {error ? (
          <div className="alert error" role="alert">
            {error}
          </div>
        ) : (
          <p className="muted">Loading plan…</p>
        )}
      </main>
    )
  }

  const context: RunContext = { runId, run, setRun, version, showVersion }
  return (
    <>
      <RunHeader
        run={run}
        isLatest={latestId === run.id}
        mode={mode}
        busy={busy}
        submitting={submitting}
        saving={saving}
        onRecalculate={onRecalculate}
        onSubmit={onSubmit}
        onSave={() => void onSave()}
        onShowVersion={(v) => void showVersion(v)}
      />
      <main className="run-page">
        {error && (
          <div className="alert error" role="alert">
            {error}
          </div>
        )}
        <Outlet context={context} />
      </main>
    </>
  )
}
