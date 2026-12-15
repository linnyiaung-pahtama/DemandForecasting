import { Link } from 'react-router-dom'
import { cityLabel, fmtDate, fmtDayMonth, fmtQty, fmtTime } from '../lib/format'
import { ROW_PARAM, useRun } from '../lib/runContext'
import '../styles/edits.css'

/**
 * Every change made to a submitted plan's orders, newest first: when, which order, and its quantity as submitted,
 * before the change and after it. Each SAP code opens its row on the Order plan.
 */
export default function EditsPage() {
  const { run } = useRun()
  const log = run.edit_log ?? []
  const count = run.edit_count ?? 0

  return (
    <section className="ed card" aria-labelledby="ed-title">
      <h2 id="ed-title">Edits</h2>
      <p className="ed-intro">
        A submitted plan stays as it was submitted. Its orders can still be changed in the order plan (open a SKU,
        then its 12 months tab); the changes make the <b>updated order plan</b>, which the Principal summary, Excel
        and new POs use.{' '}
        {count > 0 && (
          <>
            {count === 1 ? '1 order differs' : `${fmtQty(count)} orders differ`} from the plan as submitted.
          </>
        )}
      </p>
      {log.length === 0 ? (
        <p className="ed-empty">No orders changed yet.</p>
      ) : (
        <div className="ed-wrap">
          <table className="ed-table">
            <thead>
              <tr>
                <th scope="col">When</th>
                <th scope="col">SKU</th>
                <th scope="col">Region</th>
                <th scope="col">Order date</th>
                <th scope="col" className="num">
                  Submitted
                </th>
                <th scope="col" className="num">
                  From
                </th>
                <th scope="col" className="num">
                  To
                </th>
              </tr>
            </thead>
            <tbody>
              {log.map((e, i) => (
                <tr key={`${e.at}-${i}`}>
                  <td>
                    {fmtDayMonth(e.at)}, {fmtTime(e.at)}
                  </td>
                  <td>
                    <Link
                      className="mono"
                      to={`/runs/${run.id}?${ROW_PARAM}=${encodeURIComponent(`${e.sap_code}|${e.city ?? ''}`)}`}
                      title={`Open ${e.sap_code} on the order plan`}
                    >
                      {e.sap_code}
                    </Link>{' '}
                    <span>{e.description}</span>
                    <span className="ed-principal">{e.supplier}</span>
                  </td>
                  <td>{cityLabel(e.city)}</td>
                  <td>{fmtDate(e.date)}</td>
                  <td className="num ed-dim">{fmtQty(e.original)}</td>
                  <td className="num ed-dim">{fmtQty(e.old)}</td>
                  <td className="num">
                    <b>{fmtQty(e.new)}</b>
                    {e.below_moq && <span className="chip chip-amber tag">Below MOQ</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
