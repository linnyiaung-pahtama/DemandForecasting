import { describe, expect, it } from 'vitest'
import { addFromFile, commitProblem, fromCommits, toCommits, type CommitLine } from './commits'

const codes = new Set(['A1', 'B2'])
const weeks = new Set(['2026-10-12', '2026-10-19'])
const line = (over: Partial<CommitLine> = {}): CommitLine => ({
  sap_code: 'A1',
  cartons: '40',
  arrival_week: '2026-10-19',
  region: 'YGN',
  ...over,
})

describe('commitProblem', () => {
  it('is null when every line is complete, and with no lines', () => {
    expect(commitProblem([line(), line({ sap_code: 'B2', region: 'MDY' })], codes, weeks)).toBeNull()
    expect(commitProblem([], codes, weeks)).toBeNull()
  })

  it('names a line whose SKU is left out of the plan', () => {
    expect(commitProblem([line({ sap_code: 'B2' })], codes, weeks, new Set(['B2']))).toBe(
      'Commit 1: B2 is left out of the plan. Tick it under SKUs, or remove this commit.',
    )
  })

  it('names the first incomplete line', () => {
    expect(commitProblem([line(), line({ sap_code: 'ZZ' })], codes, weeks)).toBe(
      'Commit 2: choose a SAP code from the Sales Forecast file.',
    )
    expect(commitProblem([line({ cartons: '0' })], codes, weeks)).toBe('Commit 1: enter cartons above 0.')
    expect(commitProblem([line({ cartons: 'abc' })], codes, weeks)).toBe('Commit 1: enter cartons above 0.')
    expect(commitProblem([line({ arrival_week: '' })], codes, weeks)).toBe('Commit 1: choose an arrival week.')
    expect(commitProblem([line({ arrival_week: '2026-10-05' })], codes, weeks)).toBe(
      'Commit 1: choose an arrival week.',
    )
  })

  it('takes the code from a picked "code — description" entry', () => {
    expect(commitProblem([line({ sap_code: ' A1 — Noodles (Acme)' })], codes, weeks)).toBeNull()
  })
})

describe('toCommits', () => {
  it('turns the lines into commits for the API', () => {
    expect(toCommits([line({ sap_code: 'A1 — Noodles (Acme)', cartons: '1,250.5' })])).toEqual([
      { sap_code: 'A1', cartons: 1250.5, arrival_week: '2026-10-19', region: 'YGN' },
    ])
  })
})

describe('fromCommits', () => {
  it('turns saved commits back into editor lines, and round-trips with toCommits', () => {
    const saved = [{ sap_code: 'A1', cartons: 1250.5, arrival_week: '2026-10-19', region: 'MDY' as const }]
    expect(fromCommits(saved)).toEqual([{ sap_code: 'A1', cartons: '1250.5', arrival_week: '2026-10-19', region: 'MDY' }])
    expect(toCommits(fromCommits(saved))).toEqual(saved)
  })

  it('opens a saved commit dated before the first week offered in that week, so the plan can be saved', () => {
    const saved = [{ sap_code: 'A1', cartons: 5, arrival_week: '2027-01-01', region: 'YGN' as const }]
    expect(fromCommits(saved, '2027-01-08')[0].arrival_week).toBe('2027-01-08')
    expect(fromCommits(saved, '2027-01-01')[0].arrival_week).toBe('2027-01-01')
  })
})
describe('addFromFile', () => {
  const read = [{ sap_code: '1002', cartons: 20, arrival_week: '2026-12-14', region: 'MDY' as const }]

  it('adds the file lines under the lines already there', () => {
    const typed: CommitLine = { sap_code: '1001', cartons: '5', arrival_week: '2026-12-21', region: 'YGN' }
    expect(addFromFile([typed], read)).toEqual([
      typed,
      { sap_code: '1002', cartons: '20', arrival_week: '2026-12-14', region: 'MDY' },
    ])
  })

  it('drops lines left empty, so an unused Add commit line does not stay above them', () => {
    const empty: CommitLine = { sap_code: '', cartons: '', arrival_week: '', region: 'YGN' }
    expect(addFromFile([empty], read)).toHaveLength(1)
  })
})
