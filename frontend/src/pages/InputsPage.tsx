import { useRef, useState } from 'react'
import { errorText, replaceFile } from '../api'
import WarningsPanel from '../components/WarningsPanel'
import { useRun } from '../lib/runContext'
import { fileAction, runFiles, type FileKind } from '../lib/runInfo'
import { runOutWarnings } from '../lib/warnings'
import '../styles/inputs.css'

/**
 * The run's Inputs and warnings tab: the five input files, then every warning grouped by the file it came from. A draft
 * plan can take a new copy of one file (Replace, or Add for the stock report it was made without): the plan is
 * recalculated in place from it and the data it already holds, keeping its plan date, SKUs left out and commits.
 */
export default function InputsPage() {
  const { run, setRun } = useRun()
  const files = runFiles(run)
  const picker = useRef<HTMLInputElement>(null)
  const [target, setTarget] = useState<{ kind: Exclude<FileKind, 'forecast'>; label: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null) // the label of the file being read
  const [done, setDone] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  function pick(kind: Exclude<FileKind, 'forecast'>, label: string) {
    setTarget({ kind, label })
    picker.current?.click()
  }

  async function onPicked(file: File | undefined) {
    if (picker.current) picker.current.value = '' // picking the same file again still fires
    if (!file || !target) return
    setBusy(target.label)
    setDone(null)
    setError(null)
    try {
      setRun(await replaceFile(run.id, target.kind, file))
      setDone(`${target.label} is now ${file.name}. The plan was recalculated with it.`)
    } catch (err) {
      setError(`${target.label} not replaced: ${errorText(err)}`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <section className="panel" aria-labelledby="inputs-title">
        <div className="panel-head">
          <h2 id="inputs-title">Input files</h2>
        </div>
        <table className="inputs-files">
          <tbody>
            {files.map((f) => {
              const action = fileAction(run, f.kind)
              return (
                <tr key={f.label}>
                  <th scope="row">{f.label}</th>
                  <td>{f.name !== null ? <span className="mono">{f.name}</span> : <span className="muted">{f.missing}</span>}</td>
                  <td className="inputs-action">
                    {action === null ? (
                      <span className="muted">A new forecast needs a new plan</span>
                    ) : (
                      <button
                        type="button"
                        disabled={action.blocked !== null || busy !== null}
                        title={action.blocked ?? `Upload a new ${f.label} and recalculate this plan with it`}
                        onClick={() => f.kind !== 'forecast' && pick(f.kind, f.label)}
                      >
                        {busy === f.label ? 'Recalculating…' : action.label}
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <input
          ref={picker}
          type="file"
          accept=".xlsx"
          hidden
          aria-hidden="true"
          tabIndex={-1}
          onChange={(e) => void onPicked(e.target.files?.[0])}
        />
        {error && (
          <div className="alert error inputs-note" role="alert">
            {error}
          </div>
        )}
        {done && !error && (
          <p className="inputs-note muted" role="status">
            {done}
          </p>
        )}
      </section>
      <WarningsPanel
        dataWarnings={run.parsed.warnings}
        salesWarnings={run.actual.warnings}
        stockWarnings={run.stock?.warnings ?? []}
        sitWarnings={[...(run.stock?.sit_warnings ?? []), ...runOutWarnings(run.result.skus)]}
      />
    </>
  )
}
