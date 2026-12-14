import type { SkuOption } from '../types'

/** The New plan page's SKU picker: every SKU is in the plan unless it is unticked (left out). */

export interface PrincipalGroup {
  supplier: string
  skus: SkuOption[]
}

/** The SKUs by principal, principals and their SKUs in name order. */
export function groupByPrincipal(skus: SkuOption[]): PrincipalGroup[] {
  const groups = new Map<string, SkuOption[]>()
  for (const s of skus) groups.set(s.supplier, [...(groups.get(s.supplier) ?? []), s])
  return [...groups.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([supplier, list]) => ({
      supplier,
      skus: [...list].sort((a, b) => a.description.localeCompare(b.description) || a.sap_code.localeCompare(b.sap_code)),
    }))
}

/** Whether a SKU matches the search: part of its SAP code, description or principal, case ignored; blank matches all. */
export function matchesSku(sku: SkuOption, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (q === '') return true
  return [sku.sap_code, sku.description, sku.supplier].some((text) => text.toLowerCase().includes(q))
}

/** The left-out codes after ticking (keep) or unticking the given codes. */
export function toggleCodes(leftOut: Set<string>, codes: string[], keep: boolean): Set<string> {
  const next = new Set(leftOut)
  for (const c of codes) {
    if (keep) next.delete(c)
    else next.add(c)
  }
  return next
}
