import type { QtyUnit } from '../lib/units'

const UNITS: { unit: QtyUnit; label: string; title: string }[] = [
  { unit: 'ctn', label: 'Ctn', title: 'Show quantities in cartons' },
  { unit: 'pcs', label: 'Pcs', title: 'Show quantities in pieces (cartons × UOM)' },
]

/** Ctn | Pcs: the unit the plan table and the SKU detail show quantities in. The plan itself is in cartons. */
export default function UnitSwitch({ unit, onChange }: { unit: QtyUnit; onChange: (unit: QtyUnit) => void }) {
  return (
    <div className="segmented" role="group" aria-label="Quantity unit">
      {UNITS.map((u) => (
        <button key={u.unit} type="button" aria-pressed={unit === u.unit} title={u.title} onClick={() => onChange(u.unit)}>
          {u.label}
        </button>
      ))}
    </div>
  )
}
