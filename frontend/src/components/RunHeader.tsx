import { useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { exportUrl } from '../api'
import { fmtDate, fmtDayMonth, fmtTime, isLegacyRun } from '../lib/format'
import { hasOrderPlan, modeQuery, type PlanMode } from '../lib/mode'
import { nameList } from '../lib/principalSummary'
import { runFiles, runWarnings } from '../lib/runInfo'
import type { PlanVersion, RunRecord } from '../types'
import CreatePosDialog from './CreatePosDialog'
import Icon from './Icon'
import '../styles/edits.css'

/** "3 SKUs: CFC and Nestle": how many SKUs' settings changed since the plan was calculated, and their principals. */
function changedSkus(run: RunRecord): string {
  const codes = new Set(run.settings_changed ?? [])
  const principals = [...new Set(run.result.skus.filter((s) => codes.has(s.sap_code)).map((s) => s.supplier))].sort(
    (a, b) => a.localeCompare(b),
  )
  const count = `${codes.size} SKU${codes.size === 1 ? '' : 's'}`
  return principals.length > 0 ? `${count}: ${nameList(principals)}` : count
}

interface Props {
  run: RunRecord
  isLatest: boolean
  mode: PlanMode // kept on the tab links, so the plan mode carries over between tabs
  busy: boolean // recalculating
  submitting: boolean
  saving: boolean
  onRecalculate: () => void
  onSubmit: () => void
  onSave: () => void
  onShowVersion: (version: PlanVersion) => void
}

/**
 * The white band on every run page: breadcrumb, title, what the run holds, its input files, the run actions and
 * the tabs (Plan, Principal summary, Commits, Inputs and warnings).
 */
export default function RunHeader({
  run,
  isLatest,
  mode,
  busy,
  submitting,
  saving,
  onRecalculate,
  onSubmit,
  onSave,
  onShowVersion,
}: Props) {
  const edits = run.edit_count ?? 0
  const logged = run.edit_log?.length ?? 0
  // Row-weeks with actual sales: on a submitted plan they work later orders out again, so both versions can be shown.
  const actualCount = run.actuals?.length ?? 0
  const changed = edits > 0 || actualCount > 0
  const changes = [
    edits > 0 ? `${edits} ${edits === 1 ? 'edit' : 'edits'}` : null,
    actualCount > 0 ? `${actualCount} ${actualCount === 1 ? 'week' : 'weeks'} of actual sales` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  const showingOriginal = changed && run.version === 'original'
  const [showFiles, setShowFiles] = useState(false)
  // Submit asks once more first: a submitted plan can't be recalculated or have its commits changed.
  const [confirming, setConfirming] = useState(false)
  const [creatingPos, setCreatingPos] = useState(false)
  const submitted = run.submitted_at ?? null
  // Only one plan per plan date is submitted: the one that already is, if it's another plan.
  const heldBy = submitted ? null : (run.date_submitted_by ?? null)
  // A working copy until saved: Plans doesn't list it, and it can't be submitted or ordered from.
  const saved = run.saved_at != null
  const result = run.result
  const principals = new Set(result.skus.map((s) => s.supplier)).size
  const byCity = result.skus.some((s) => s.city !== null)
  const files = runFiles(run)
  const fileCount = files.filter((f) => f.name !== null).length
  const commits = run.parsed.commits?.length ?? 0
  const { fileLevel, perSku } = runWarnings(run)
  const warningCount = fileLevel.length + perSku.length
  const q = modeQuery(mode)
  const base = `/runs/${run.id}`
  const leftOut = run.parsed.excluded_skus ?? []
  const time = fmtTime(run.created_at)

  return (
    <section className="run-header" aria-label={`Plan ${run.id}`}>
      <div className="run-header-inner">
        <div className="run-header-top">
          <div className="run-header-text">
            <nav className="breadcrumb" aria-label="Breadcrumb">
              <Link to="/history">Plans</Link>
              <Icon name="chevronRight" size={14} color="var(--dim)" />
              <span aria-current="page">Plan #{run.id}</span>
            </nav>
            <div className="run-title">
              <h1>Plan for {fmtDate(result.plan_date)}</h1>
              {isLatest && <span className="chip chip-green">Latest plan</span>}
              {!saved && (
                <span
                  className="chip chip-amber"
                  title="Plans doesn’t list this plan until you save it. Plans never saved are cleared away after a day."
                >
                  Not saved
                </span>
              )}
              {submitted && (
                <span className="chip chip-blue">
                  <Icon name="check" size={14} /> Submitted {fmtDayMonth(submitted)}
                  {fmtTime(submitted) && `, ${fmtTime(submitted)}`}
                </span>
              )}
            </div>
            <div className="run-meta">
              <span>
                {run.sku_count} SKUs · {principals} {principals === 1 ? 'principal' : 'principals'}
                {byCity && ' · Yangon and Mandalay'}
                {leftOut.length > 0 && (
                  <>
                    {' · '}
                    <span
                      className="run-left-out"
                      title={`Left out on New plan:\n${leftOut.map((s) => `${s.sap_code} ${s.description}`).join('\n')}`}
                    >
                      {leftOut.length} {leftOut.length === 1 ? 'SKU' : 'SKUs'} left out
                    </span>
                  </>
                )}
              </span>
              <span>
                Calculated {fmtDayMonth(run.created_at)}
                {time && `, ${time}`}
              </span>
              <button
                type="button"
                className="link-button run-files-toggle"
                aria-expanded={showFiles}
                aria-controls="run-files"
                onClick={() => setShowFiles((v) => !v)}
              >
                <Icon name="file" size={15} /> {fileCount} input {fileCount === 1 ? 'file' : 'files'}
              </button>
            </div>
            {showFiles && (
              <ul className="run-files" id="run-files">
                {files.map((f) => (
                  <li key={f.label}>
                    <span>{f.label}</span>
                    {f.name !== null ? <span className="mono">{f.name}</span> : <span className="muted">{f.missing}</span>}
                  </li>
                ))}
              </ul>
            )}
            {submitted && changed && (
              <div className="segmented run-version" role="group" aria-label="Which plan">
                <button
                  type="button"
                  aria-pressed={run.version === 'original'}
                  title="The plan exactly as it was submitted"
                  onClick={() => onShowVersion('original')}
                >
                  Submitted plan
                </button>
                <button
                  type="button"
                  aria-pressed={run.version !== 'original'}
                  title="The submitted plan with the orders changed since, by edits or actual sales"
                  onClick={() => onShowVersion('updated')}
                >
                  Updated order plan · {changes}
                </button>
              </div>
            )}
            {!submitted && actualCount > 0 && (
              <div className="segmented run-version" role="group" aria-label="Which plan">
                <button
                  type="button"
                  aria-pressed={run.version === 'original'}
                  title="The plan worked out from the forecast alone, as if no actual sales had been typed"
                  onClick={() => onShowVersion('original')}
                >
                  Forecast only
                </button>
                <button
                  type="button"
                  aria-pressed={run.version !== 'original'}
                  title="The plan with the actual sales typed in: stock follows them and later orders are worked out again"
                  onClick={() => onShowVersion('updated')}
                >
                  With actual sales · {actualCount} {actualCount === 1 ? 'week' : 'weeks'}
                </button>
              </div>
            )}
            {!submitted && heldBy !== null && (
              <div className="muted">
                <Link to={`/runs/${heldBy}`}>Plan #{heldBy}</Link> is already submitted for this plan date, so this
                plan can’t be submitted. Only one plan per plan date is submitted.
              </div>
            )}
            {!submitted && (run.settings_changed?.length ?? 0) > 0 && (
              <div className="muted" role="status">
                SKU settings changed since this plan was calculated ({changedSkus(run)}). Recalculate to use them.
              </div>
            )}
            {isLegacyRun(result) && !submitted && (
              <div className="muted">
                Saved before MOQ and lead time were settings. Recalculate to use the current settings.
              </div>
            )}
          </div>
          <div className="run-actions">
            {confirming && !submitted ? (
              <div className="run-confirm" role="group" aria-label="Submit this plan">
                <span>
                  Submit this plan? It can&apos;t be recalculated or have its commits changed afterwards; its orders
                  can still be edited.
                </span>
                <button
                  type="button"
                  className="primary large"
                  onClick={() => {
                    setConfirming(false)
                    onSubmit()
                  }}
                >
                  <Icon name="check" />
                  Submit plan
                </button>
                <button type="button" className="large" onClick={() => setConfirming(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <>
                <button
                  type="button"
                  className="large"
                  onClick={onRecalculate}
                  disabled={busy || submitting || submitted !== null}
                  title={submitted ? 'A submitted plan can’t be recalculated. Make a new plan to change it.' : undefined}
                >
                  <Icon name="refresh" />
                  {busy ? 'Recalculating…' : 'Recalculate'}
                </button>
                {!saved && (
                  <button
                    type="button"
                    className="primary large"
                    onClick={onSave}
                    disabled={busy || saving}
                    title="Keep this plan: Plans lists it, and it can be submitted"
                    aria-label="Save plan"
                  >
                    <Icon name="check" />
                    {saving ? 'Saving…' : 'Save plan'}
                  </button>
                )}
                {saved && !submitted && (
                  <button
                    type="button"
                    className="large"
                    onClick={() => setConfirming(true)}
                    disabled={busy || submitting || heldBy !== null || showingOriginal}
                    title={
                      heldBy !== null
                        ? `Plan #${heldBy} is already submitted for this plan date.`
                        : showingOriginal
                          ? 'The plan is submitted with its actual sales: switch to “With actual sales” first.'
                          : undefined
                    }
                  >
                    <Icon name="check" />
                    {submitting ? 'Submitting…' : 'Submit'}
                  </button>
                )}
                {hasOrderPlan(result) && (
                  <button
                    type="button"
                    className="large"
                    onClick={() => setCreatingPos(true)}
                    disabled={busy || showingOriginal || !submitted}
                    title={
                      !submitted
                        ? 'Submit the plan first to make POs from it.'
                        : showingOriginal
                          ? 'POs are made from the updated order plan: switch to it first.'
                          : undefined
                    }
                  >
                    <Icon name="box" />
                    Create POs
                  </button>
                )}
                <a className={`btn${saved ? ' primary' : ''} large`} href={exportUrl(run.id, showingOriginal ? 'original' : undefined)}>
                  <Icon name="download" />
                  Export to Excel
                </a>
              </>
            )}
          </div>
        </div>
        <nav className="run-tabs" aria-label="Plan sections">
          <NavLink to={`${base}${q}`} end>
            Plan
          </NavLink>
          <NavLink to={`${base}/suppliers${q}`}>Principal summary</NavLink>
          <NavLink to={`${base}/commits${q}`}>
            Commits <span className="count-badge">{commits}</span>
          </NavLink>
          <NavLink to={`${base}/inputs${q}`}>
            Inputs and warnings{' '}
            <span className={`count-badge${warningCount > 0 ? ' warn' : ''}`}>{warningCount}</span>
          </NavLink>
          {submitted && (
            <NavLink to={`${base}/edits${q}`}>
              Edits <span className="count-badge">{logged}</span>
            </NavLink>
          )}
        </nav>
      </div>
      {creatingPos && (
        <CreatePosDialog runId={run.id} skus={result.skus} onClose={() => setCreatingPos(false)} />
      )}
    </section>
  )
}
