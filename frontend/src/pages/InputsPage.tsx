import WarningsPanel from '../components/WarningsPanel'
import { useRun } from '../lib/runContext'
import { runFiles } from '../lib/runInfo'
import { peakWarnings, runOutWarnings } from '../lib/warnings'
import '../styles/inputs.css'

/** The run's Inputs and warnings tab: the five input files, then every warning grouped by the file it came from. */
export default function InputsPage() {
  const { run } = useRun()
  const files = runFiles(run)
  return (
    <>
      <section className="panel" aria-labelledby="inputs-title">
        <div className="panel-head">
          <h2 id="inputs-title">Input files</h2>
        </div>
        <table className="inputs-files">
          <tbody>
            {files.map((f) => (
              <tr key={f.label}>
                <th scope="row">{f.label}</th>
                <td>{f.name !== null ? <span className="mono">{f.name}</span> : <span className="muted">{f.missing}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <WarningsPanel
        dataWarnings={[...run.parsed.warnings, ...peakWarnings(run.result.skus)]}
        salesWarnings={run.actual.warnings}
        stockWarnings={run.stock?.warnings ?? []}
        sitWarnings={[...(run.stock?.sit_warnings ?? []), ...runOutWarnings(run.result.skus)]}
      />
    </>
  )
}
