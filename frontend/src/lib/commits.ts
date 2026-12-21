import type { City, Commit } from '../types'

/** One commit line as typed on the New plan page (cartons as text, the SAP code possibly "code — description"). */
export interface CommitLine {
  sap_code: string
  cartons: string
  arrival_week: string // the week's first day, or '' before one is chosen
  region: City
}

/** The SAP code of a typed or picked entry: the text before " — " (the picker shows "code — description"). */
export function commitCode(text: string): string {
  return text.split('—')[0].trim()
}

function cartons(text: string): number {
  const n = Number(text.replace(/,/g, '').trim())
  return Number.isFinite(n) ? n : NaN
}

/** What stops the commits being sent, for the first line that is incomplete; null when all are ready. */
export function commitProblem(
  lines: CommitLine[],
  codes: Set<string>,
  weeks: Set<string>,
  leftOut: Set<string> = new Set(),
): string | null {
  for (const [i, l] of lines.entries()) {
    const where = `Commit ${i + 1}: `
    if (leftOut.has(commitCode(l.sap_code))) {
      return `${where}${commitCode(l.sap_code)} is left out of the plan. Tick it under SKUs, or remove this commit.`
    }
    if (!codes.has(commitCode(l.sap_code))) return `${where}choose a SAP code from the Sales Forecast file.`
    if (!(cartons(l.cartons) > 0)) return `${where}enter cartons above 0.`
    if (!weeks.has(l.arrival_week)) return `${where}choose an arrival week.`
  }
  return null
}

/**
 * Saved commits as editor lines, to change them on a calculated plan. A commit dated before `firstWeek` (the plan
 * date's week; an old Monday week can be read as the week of the month before it) opens in that week, as it counts.
 */
export function fromCommits(commits: Commit[], firstWeek?: string): CommitLine[] {
  return commits.map((c) => ({
    sap_code: c.sap_code,
    cartons: String(c.cartons),
    arrival_week: firstWeek && c.arrival_week < firstWeek ? firstWeek : c.arrival_week,
    region: c.region,
  }))
}

/**
 * The lines with the commits read from an Excel file added under them. Lines left completely empty (an Add commit
 * line never filled in) are dropped, so they don't sit above the file's lines.
 */
export function addFromFile(lines: CommitLine[], read: Commit[]): CommitLine[] {
  const kept = lines.filter((l) => l.sap_code.trim() !== '' || l.cartons.trim() !== '' || l.arrival_week !== '')
  return [...kept, ...fromCommits(read)]
}

/** Where to download the commits file's template and sample. */
export const COMMITS_TEMPLATE_URL = '/api/templates/commits'
export const COMMITS_SAMPLE_URL = '/api/templates/commits/sample'

/** The lines as commits for the API. */
export function toCommits(lines: CommitLine[]): Commit[] {
  return lines.map((l) => ({
    sap_code: commitCode(l.sap_code),
    cartons: cartons(l.cartons),
    arrival_week: l.arrival_week,
    region: l.region,
  }))
}
