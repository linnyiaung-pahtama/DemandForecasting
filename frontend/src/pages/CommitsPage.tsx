import { useNavigate } from 'react-router-dom'
import CommitsPanel from '../components/CommitsPanel'
import { ROW_PARAM, useRun } from '../lib/runContext'
import { usePlanMode } from '../lib/usePlanMode'
import '../styles/inputs.css'

/** The run's Commits tab: view, add, change or remove commits; a commit opens its SKU in the order plan. */
export default function CommitsPage() {
  const { run, setRun } = useRun()
  const [mode] = usePlanMode()
  const navigate = useNavigate()

  function openRow(key: string | null) {
    if (key === null) return
    const params = new URLSearchParams()
    if (mode === 'forecast') params.set('mode', 'forecast')
    params.set(ROW_PARAM, key)
    navigate(`/runs/${run.id}?${params.toString()}`)
  }

  return <CommitsPanel run={run} selected={null} onSelect={openRow} onSaved={setRun} />
}
