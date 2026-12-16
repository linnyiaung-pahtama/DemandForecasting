/**
 * "Select all" and "Deselect all" for a checklist, the same everywhere one lets you tick several things. While a
 * search narrows the list they act on what it shows: "Select 3 shown". Each is off when it has nothing to do.
 */
export default function SelectAllButtons({
  shown,
  selected,
  searching = false,
  disabled = false,
  onSelect,
  onDeselect,
}: {
  shown: number // items the list shows (all of them unless a search narrows it)
  selected: number // how many of those are ticked
  searching?: boolean
  disabled?: boolean
  onSelect: () => void
  onDeselect: () => void
}) {
  return (
    <>
      <button type="button" className="link-button" onClick={onSelect} disabled={disabled || selected >= shown}>
        {searching ? `Select ${shown} shown` : 'Select all'}
      </button>
      <button type="button" className="link-button" onClick={onDeselect} disabled={disabled || selected === 0}>
        {searching ? `Deselect ${shown} shown` : 'Deselect all'}
      </button>
    </>
  )
}
