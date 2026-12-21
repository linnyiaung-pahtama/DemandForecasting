import type {
  Accuracy,
  AuditEntry,
  Baseline,
  City,
  Commit,
  HistoryImportResult,
  HistorySummary,
  InspectResponse,
  OrderEdit,
  PlanVersion,
  POLineChange,
  POStatus,
  PurchaseOrder,
  RunListItem,
  RunRecord,
  ScenarioRequest,
  ScenarioResult,
  SettingsLogEntry,
  SkuSettings,
  SkuSettingView,
  SupplierSummary,
  Warehouse,
} from './types'

export class ApiError extends Error {
  status: number
  detail: string

  constructor(status: number, detail: string) {
    super(detail)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

// FastAPI errors are {"detail": "text"}; its own 422 validation errors have
// detail as a list of {loc, msg, ...} objects.
function detailText(detail: unknown, fallback: string): string {
  if (typeof detail === 'string') return detail
  if (Array.isArray(detail)) {
    const parts = detail.map((item) => {
      if (typeof item === 'string') return item
      if (item && typeof item === 'object') {
        const { loc, msg } = item as { loc?: unknown; msg?: unknown }
        const where = Array.isArray(loc)
          ? loc.filter((p) => p !== 'body' && p !== 'query').join('.')
          : ''
        const text = typeof msg === 'string' ? msg : JSON.stringify(item)
        return where ? `${where}: ${text}` : text
      }
      return String(item)
    })
    if (parts.length > 0) return parts.join('; ')
  }
  return fallback
}

export function errorText(err: unknown): string {
  if (err instanceof ApiError) return err.detail
  return err instanceof Error ? err.message : String(err)
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, init)
  } catch {
    throw new ApiError(0, 'Could not reach the server. Is the backend running?')
  }
  if (!response.ok) {
    const fallback = `Request failed (${response.status} ${response.statusText}).`
    let detail = fallback
    try {
      const body = (await response.json()) as { detail?: unknown }
      detail = detailText(body?.detail, fallback)
    } catch {
      // body was not JSON; keep the fallback text
    }
    throw new ApiError(response.status, detail)
  }
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export interface UploadFiles {
  data: File
  sales: File
  pg: File | null // one of the two stock reports may be left out (a plan for the other BU)
  pdg: File | null
  sit: File
}

function filesForm(files: UploadFiles): FormData {
  const form = new FormData()
  form.append('data_file', files.data)
  form.append('sales_file', files.sales)
  if (files.pg) form.append('pg_file', files.pg)
  if (files.pdg) form.append('pdg_file', files.pdg)
  form.append('sit_file', files.sit)
  return form
}

export function inspectFiles(files: UploadFiles): Promise<InspectResponse> {
  return request<InspectResponse>('/api/inspect', { method: 'POST', body: filesForm(files) })
}

export function createRun(
  files: UploadFiles,
  planDate?: string,
  commits: Commit[] = [],
  excludedSkus: string[] = [],
): Promise<RunRecord> {
  const form = filesForm(files)
  if (planDate) form.append('plan_date', planDate)
  if (commits.length > 0) form.append('commits', JSON.stringify(commits))
  if (excludedSkus.length > 0) form.append('excluded_skus', JSON.stringify(excludedSkus))
  return request<RunRecord>('/api/runs', { method: 'POST', body: form })
}

/** The commits in an Excel file (the Commits template), as commits for the editor to check. Nothing is saved. */
export function readCommitFile(file: File): Promise<Commit[]> {
  const form = new FormData()
  form.append('file', file)
  return request<Commit[]>('/api/commits/read', { method: 'POST', body: form })
}

/** Replace a calculated plan's commits; the plan is recalculated in place with the current settings. */
export function saveCommits(runId: number, commits: Commit[]): Promise<RunRecord> {
  return request<RunRecord>(`/api/runs/${runId}/commits`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(commits),
  })
}

/** A plan; a submitted plan with edits comes with them laid on top unless `version` is 'original'. */
export function getRun(id: number, version?: PlanVersion): Promise<RunRecord> {
  return request<RunRecord>(`/api/runs/${id}${version ? `?version=${version}` : ''}`)
}

/** Change order quantities of a submitted plan (the plan as submitted is kept); returns the updated plan. */
export function saveEdits(runId: number, edits: OrderEdit[]): Promise<RunRecord> {
  return request<RunRecord>(`/api/runs/${runId}/edits`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(edits),
  })
}

/** Enter, change or clear (cartons null) actual sales by week on a saved plan; all or nothing. */
export function saveActuals(
  runId: number,
  items: { sap_code: string; city: City; week: string; cartons: number | null }[],
): Promise<RunRecord> {
  return request<RunRecord>(`/api/runs/${runId}/actuals`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(items),
  })
}

export function listRuns(): Promise<RunListItem[]> {
  return request<RunListItem[]>('/api/runs')
}

/** Swap one input file of a draft plan for a new copy (or add a missing stock report); the plan is recalculated in place. */
export function replaceFile(id: number, kind: 'sales' | 'pg' | 'pdg' | 'sit', file: File): Promise<RunRecord> {
  const body = new FormData()
  body.append('file', file)
  return request<RunRecord>(`/api/runs/${id}/files/${kind}`, { method: 'POST', body })
}

export function recalculate(id: number): Promise<RunRecord> {
  return request<RunRecord>(`/api/runs/${id}/recalculate`, { method: 'POST' })
}

/** Mark a plan as submitted. A submitted plan is frozen: it can't be recalculated or have its commits changed. */
/** Keep a calculated plan: Plans lists it from then on, and it can be submitted. */
export function saveRun(id: number): Promise<RunRecord> {
  return request<RunRecord>(`/api/runs/${id}/save`, { method: 'POST' })
}

export function submitRun(id: number): Promise<RunRecord> {
  return request<RunRecord>(`/api/runs/${id}/submit`, { method: 'POST' })
}

/** Delete a plan, draft or submitted (refused with a 409 while POs made from it exist). */
export function deleteRun(id: number): Promise<void> {
  return request<void>(`/api/runs/${id}`, { method: 'DELETE' })
}

export function getSupplierSummary(id: number, version?: PlanVersion): Promise<SupplierSummary[]> {
  return request<SupplierSummary[]>(`/api/runs/${id}/suppliers${version ? `?version=${version}` : ''}`)
}

export function getSettings(): Promise<SkuSettingView[]> {
  return request<SkuSettingView[]>('/api/settings')
}

export function saveSettings(items: SkuSettings[]): Promise<SkuSettingView[]> {
  return request<SkuSettingView[]>('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(items),
  })
}

/** Forget a SKU's saved settings; returns the settings list as it is now. */
export function deleteSettings(sapCode: string): Promise<SkuSettingView[]> {
  return request<SkuSettingView[]>(`/api/settings/${encodeURIComponent(sapCode)}`, { method: 'DELETE' })
}

/** The settings Excel file's rows, for review on SKU settings. Nothing is saved. */
export function readSettingsFile(file: File): Promise<SkuSettings[]> {
  const form = new FormData()
  form.append('file', file)
  return request<SkuSettings[]>('/api/settings/read', { method: 'POST', body: form })
}

export const SETTINGS_EXPORT_URL = '/api/settings/export'
export const SETTINGS_TEMPLATE_URL = '/api/templates/settings'
export const SETTINGS_SAMPLE_URL = '/api/templates/settings/sample'

/** The warehouse list: PG then PDG, each by name. */
export function getWarehouses(): Promise<Warehouse[]> {
  return request<Warehouse[]>('/api/warehouses')
}

/** Add or change warehouses; returns the list as it is now. */
export function saveWarehouses(items: Warehouse[]): Promise<Warehouse[]> {
  return request<Warehouse[]>('/api/warehouses', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(items),
  })
}

export function deleteWarehouse(w: Pick<Warehouse, 'source' | 'name'>): Promise<Warehouse[]> {
  return request<Warehouse[]>(`/api/warehouses/${w.source}/${encodeURIComponent(w.name)}`, { method: 'DELETE' })
}

/** The warehouse list Excel file's rows, for review on Warehouses. Nothing is saved. */
export function readWarehouseFile(file: File): Promise<Warehouse[]> {
  const form = new FormData()
  form.append('file', file)
  return request<Warehouse[]>('/api/warehouses/read', { method: 'POST', body: form })
}

export const WAREHOUSES_EXPORT_URL = '/api/warehouses/export'
export const WAREHOUSES_TEMPLATE_URL = '/api/templates/warehouses'
export const WAREHOUSES_SAMPLE_URL = '/api/templates/warehouses/sample'

export function getSettingsLog(): Promise<SettingsLogEntry[]> {
  return request<SettingsLogEntry[]>('/api/settings/log')
}

export function exportUrl(id: number, version?: PlanVersion): string {
  return `/api/runs/${id}/export${version ? `?version=${version}` : ''}`
}

export function listPos(): Promise<PurchaseOrder[]> {
  return request<PurchaseOrder[]>('/api/pos')
}

/** Draft POs from a plan's next orders, one per principal named. */
export function createPos(runId: number, suppliers: string[]): Promise<PurchaseOrder[]> {
  return request<PurchaseOrder[]>(`/api/runs/${runId}/pos`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ suppliers }),
  })
}

/** A new status (added to the PO's history) and/or new line cartons (refused unless the PO is a draft). */
export function updatePo(id: string, change: { status?: POStatus; lines?: POLineChange[] }): Promise<PurchaseOrder> {
  return request<PurchaseOrder>(`/api/pos/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(change),
  })
}

export function deletePo(id: string): Promise<void> {
  return request<void>(`/api/pos/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function poExportUrl(id: string): string {
  return `/api/pos/${encodeURIComponent(id)}/export`
}

/** A plan worked out again with the scenario's changes, beside the plan as it is. Nothing is saved. */
export async function getScenario(runId: number, req: ScenarioRequest, signal?: AbortSignal): Promise<ScenarioResult> {
  const q = new URLSearchParams({
    demand_pct: String(req.demand_pct),
    holding_pct: String(req.holding_pct),
    apply_moq: String(req.apply_moq),
  })
  if (req.cycle_weeks !== null) q.set('cycle_weeks', String(req.cycle_weeks))
  if (req.default_holding_days !== null) q.set('default_holding_days', String(req.default_holding_days))
  return request<ScenarioResult>(`/api/runs/${runId}/scenario?${q}`, { signal })
}

/** Every change to plans, settings and POs, newest first. */
export async function getAudit(): Promise<AuditEntry[]> {
  return request<AuditEntry[]>('/api/audit')
}

/** Past plans' forecasts scored against the sales that came later. */
export async function getAccuracy(): Promise<Accuracy> {
  return request<Accuracy>('/api/accuracy')
}

/** The statistical baseline beside a plan's forecast. */
export async function getBaseline(runId: number): Promise<Baseline> {
  return request<Baseline>(`/api/runs/${runId}/baseline`)
}

/** What the sales history holds. */
export async function getHistory(): Promise<HistorySummary> {
  return request<HistorySummary>('/api/history')
}
/** Add a longer sales export to the sales history. */
export async function importHistory(file: File): Promise<HistoryImportResult> {
  const body = new FormData()
  body.append('file', file)
  return request<HistoryImportResult>('/api/history', { method: 'POST', body })
}