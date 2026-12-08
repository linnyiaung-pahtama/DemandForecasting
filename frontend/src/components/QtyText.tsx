import type { Qty } from '../lib/units'

/** A carton quantity in the chosen unit, followed by that unit: "1,000 ctn" or "30,000 pcs". */
export default function QtyText({ q, cartons }: { q: Qty; cartons: number }) {
  return (
    <>
      {q.fmt(cartons)}
      <span className="qty-unit"> {q.short}</span>
    </>
  )
}
