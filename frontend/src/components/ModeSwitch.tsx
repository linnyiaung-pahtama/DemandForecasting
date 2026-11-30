import type { PlanMode } from '../lib/mode'

const MODES: PlanMode[] = ['plan', 'forecast']

// Shorter than MODE_LABEL so the switch fits a toolbar.
const SWITCH_LABEL: Record<PlanMode, string> = { plan: 'Order plan', forecast: 'Demand forecast' }

/** Order plan | Demand forecast: which plan every order figure on the page comes from. */
export default function ModeSwitch({ mode, onChange }: { mode: PlanMode; onChange: (mode: PlanMode) => void }) {
  return (
    <div className="segmented" role="group" aria-label="Order figures">
      {MODES.map((m) => (
        <button key={m} type="button" aria-pressed={mode === m} onClick={() => onChange(m)}>
          {SWITCH_LABEL[m]}
        </button>
      ))}
    </div>
  )
}
