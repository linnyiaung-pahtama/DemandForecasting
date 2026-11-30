import { groupWarnings, type SourcedWarning, type WarningSource } from '../lib/warnings'
import type { ParseWarning } from '../types'

interface Props {
  dataWarnings: ParseWarning[]
  salesWarnings: ParseWarning[]
  stockWarnings: ParseWarning[]
  sitWarnings?: ParseWarning[] // the Stock in Transit file's warnings and the run-out flags
}

/** Per-SKU warnings grouped by the file they came from, in the order the files are listed. */
function bySource(warnings: SourcedWarning[]): [WarningSource, SourcedWarning[]][] {
  const groups = new Map<WarningSource, SourcedWarning[]>()
  for (const w of warnings) groups.set(w.source, [...(groups.get(w.source) ?? []), w])
  return [...groups.entries()]
}

/** File-level warnings as rows (file | message); per-SKU ones behind a toggle, grouped by file. */
export default function WarningsPanel({ dataWarnings, salesWarnings, stockWarnings, sitWarnings = [] }: Props) {
  const { fileLevel, perSku } = groupWarnings(dataWarnings, salesWarnings, stockWarnings, sitWarnings)
  const total = fileLevel.length + perSku.length

  return (
    <section className="panel warnings-list" aria-labelledby="warnings-title">
      <div className="panel-head">
        <h2 id="warnings-title">
          Warnings <span className={`count-badge${total > 0 ? ' warn' : ''}`}>{total}</span>
        </h2>
      </div>
      {total === 0 && <p className="panel-body muted">No warnings: every file was read cleanly.</p>}
      {fileLevel.length > 0 && (
        <table>
          <caption className="visually-hidden">Warnings about the files</caption>
          <thead>
            <tr>
              <th scope="col">File</th>
              <th scope="col">Warning</th>
            </tr>
          </thead>
          <tbody>
            {fileLevel.map(({ source, warning }, i) => (
              <tr key={i}>
                <td className="warning-source">{source}</td>
                <td>
                  {warning.column ? `${warning.column}: ` : ''}
                  {warning.message}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {perSku.length > 0 && (
        <details className="sku-warnings">
          <summary>
            Show {perSku.length} SKU {perSku.length === 1 ? 'warning' : 'warnings'}, grouped by file
          </summary>
          {bySource(perSku).map(([source, rows]) => (
            <div key={source} className="sku-warning-group">
              <h3>
                {source} <span className="count-badge">{rows.length}</span>
              </h3>
              <table>
                <thead>
                  <tr>
                    <th scope="col">SAP code</th>
                    <th scope="col">Column</th>
                    <th scope="col">Warning</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ warning }, i) => (
                    <tr key={i}>
                      <td className="mono">{warning.sap_code}</td>
                      <td>{warning.column ?? '—'}</td>
                      <td>{warning.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </details>
      )}
    </section>
  )
}
