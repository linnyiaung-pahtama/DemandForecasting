import type { PlanVersion, RunRecord } from '../types'

/**
 * Which version of the order plan is shown, for a plan whose orders changed after it was made: a submitted plan with
 * order edits or actual sales (Submitted plan / Updated order plan), or a draft with actual sales (Saved plan / Edited
 * plan). Only the order plan differs between them, so it is shown in Order plan mode only. Nothing otherwise.
 */
export default function VersionSwitch({ run, onShow }: { run: RunRecord; onShow: (version: PlanVersion) => void }) {
  const edits = run.edit_count ?? 0
  const actualCount = run.actuals?.length ?? 0
  const original = run.version === 'original'
  const weeks = `${actualCount} ${actualCount === 1 ? 'week' : 'weeks'}`

  if (run.submitted_at != null) {
    if (edits === 0 && actualCount === 0) return null
    const changes = [edits > 0 ? `${edits} ${edits === 1 ? 'edit' : 'edits'}` : null, actualCount > 0 ? `${weeks} of actual sales` : null]
      .filter(Boolean)
      .join(' · ')
    return (
      <div className="segmented run-version" role="group" aria-label="Which plan">
        <button type="button" aria-pressed={original} title="The plan exactly as it was submitted" onClick={() => onShow('original')}>
          Submitted plan
        </button>
        <button
          type="button"
          aria-pressed={!original}
          title="The submitted plan with the orders changed since, by edits or actual sales"
          onClick={() => onShow('updated')}
        >
          Updated order plan · {changes}
        </button>
      </div>
    )
  }

  if (actualCount === 0) return null
  return (
    <div className="segmented run-version" role="group" aria-label="Which plan">
      <button
        type="button"
        aria-pressed={original}
        title="The plan as it was saved: worked out from the forecast alone, without the actual sales typed since"
        onClick={() => onShow('original')}
      >
        Saved plan
      </button>
      <button
        type="button"
        aria-pressed={!original}
        title="The saved plan with the actual sales typed in: stock follows them and later orders are worked out again"
        onClick={() => onShow('updated')}
      >
        Edited plan · {weeks} of actual sales
      </button>
    </div>
  )
}
