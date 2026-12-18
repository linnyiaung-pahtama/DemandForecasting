import { describe, expect, it } from 'vitest'
import { centerFigures, monthlyStack, planLink, readPlanFilters, salesSeries, topPrincipals } from './commandCenter'
import type { DemandValue, HoldingPlan, SkuResult, SupplierSummary } from '../types'

function sku(over: Partial<SkuResult>): SkuResult {
  return {
    sap_code: '1',
    supplier: 'Alpha',
    description: 'item',
    city: 'YGN',
    plan_order_qty: 0,
    available: 0,
    avg_sales: null,
    runs_out_on: null,
    zero_forecast: false,
    order_plan: [],
    demand_values: [],
    ...over,
  } as SkuResult
}

function plan(skus: SkuResult[], over: Partial<HoldingPlan> = {}): HoldingPlan {
  return {
    plan_date: '2026-12-14',
    actual_months: ['2026-10', '2026-11'],
    forecast_months: ['2026-12', '2027-01'],
    plan_months: [],
    skus,
    settings_used: [],
    blocked_suppliers: [],
    counts: {},
    plan_counts: null,
    ...over,
  }
}

const dv = (month: string, source: 'actual' | 'forecast', value: number | null, valid = true): DemandValue => ({
  month,
  source,
  value,
  valid,
})

describe('centerFigures', () => {
  it('adds up the next orders, lines and principals like the PO list does', () => {
    const f = centerFigures(
      plan([
        sku({ sap_code: '1', supplier: 'Alpha', plan_order_qty: 10 }),
        sku({ sap_code: '1', supplier: 'Alpha', city: 'MDY', plan_order_qty: 4 }),
        sku({ sap_code: '2', supplier: 'Beta', plan_order_qty: 6 }),
        sku({ sap_code: '3', supplier: 'Gamma', plan_order_qty: 0 }),
        sku({ sap_code: '4', supplier: 'Gamma', plan_order_qty: null }),
      ]),
    )
    expect(f.toOrder).toBe(20)
    expect(f.lines).toBe(3)
    expect(f.principals).toBe(2)
    expect(f.regions).toEqual({ YGN: 16, MDY: 4 })
  })

  it('counts SKUs, not rows, for run-outs and zero forecasts', () => {
    const f = centerFigures(
      plan(
        [
          sku({ sap_code: '1', runs_out_on: '2026-12-20' }),
          sku({ sap_code: '1', city: 'MDY', runs_out_on: '2026-12-22' }),
          sku({ sap_code: '2', zero_forecast: true }),
          sku({ sap_code: '2', city: 'MDY', zero_forecast: true }),
          sku({ sap_code: '3', zero_forecast: true }),
        ],
        { blocked_suppliers: ['Zeta'], blocked_skus: ['7', '8', '9'] },
      ),
    )
    expect(f.runOutSkus).toBe(1)
    expect(f.zeroForecastSkus).toBe(2)
    expect(f.blocked).toBe(3) // SKUs with no holding, not principals
  })

  it('weighs stock cover by sales: total available over total monthly sales, in days', () => {
    const f = centerFigures(
      plan([
        sku({ available: 100, avg_sales: 100 }), // 1 month
        sku({ sap_code: '2', available: 50, avg_sales: 10 }), // 5 months, but a small seller
        sku({ sap_code: '3', available: 999, avg_sales: 0 }), // no sales: left out
        sku({ sap_code: '4', available: 999, avg_sales: null }),
      ]),
    )
    expect(f.coverDays).toBe(41) // 150 / 110 × 30 = 40.9
  })

  it('has no cover, regions or order figures when there is nothing to base them on', () => {
    const f = centerFigures(plan([sku({ city: null, order_plan: null, plan_order_qty: null })]))
    expect(f.coverDays).toBeNull()
    expect(f.regions).toBeNull()
    expect(f.hasOrderPlan).toBe(false)
  })
})

describe('salesSeries', () => {
  it('totals actuals then forecasts per month, invalid values as 0, joining the lines at the last actual', () => {
    const s = salesSeries(
      plan([
        sku({
          demand_values: [
            dv('2026-10', 'actual', 10),
            dv('2026-11', 'actual', 20),
            dv('2026-12', 'forecast', 30),
            dv('2027-01', 'forecast', 40),
          ],
        }),
        sku({
          sap_code: '2',
          demand_values: [
            dv('2026-10', 'actual', 5, false),
            dv('2026-11', 'actual', 1),
            dv('2026-12', 'forecast', null),
            dv('2027-01', 'forecast', 2),
          ],
        }),
      ]),
    )
    // The bridge joins the two lines; it is drawn but kept out of the tooltip (it is not a forecast).
    expect(s).toEqual([
      { month: '2026-10', actual: 10, forecast: null, bridge: null },
      { month: '2026-11', actual: 21, forecast: null, bridge: 21 },
      { month: '2026-12', actual: null, forecast: 30, bridge: 30 },
      { month: '2027-01', actual: null, forecast: 42, bridge: null },
    ])
  })
})

describe('topPrincipals', () => {
  it('lists principals by cartons ordered, largest first, at most n', () => {
    const p = plan([
      sku({ supplier: 'Alpha', plan_order_qty: 5 }),
      sku({ supplier: 'Beta', plan_order_qty: 9 }),
      sku({ supplier: 'Alpha', sap_code: '2', plan_order_qty: 6 }),
      sku({ supplier: 'Gamma', plan_order_qty: 1 }),
    ])
    expect(topPrincipals(p, 2)).toEqual([
      { name: 'Alpha', cartons: 11 },
      { name: 'Beta', cartons: 9 },
    ])
  })
})

describe('monthlyStack', () => {
  const sum = (supplier: string, monthly: (number | null)[] | null): SupplierSummary =>
    ({
      supplier,
      plan_monthly_order_qty: monthly,
      plan_twelve_month_total: monthly ? monthly.reduce<number>((a, b) => a + (b ?? 0), 0) : null,
    }) as SupplierSummary

  it('keeps the largest principals and puts the rest in Others, months without orders as 0', () => {
    const s = monthlyStack([sum('A', [1, 1]), sum('B', [10, null]), sum('C', [0, 3]), sum('D', null)], ['2027-01', '2027-02'], 2)
    expect(s?.keys).toEqual(['B', 'C', 'Others'])
    expect(s?.rows).toEqual([
      { month: '2027-01', B: 10, C: 0, Others: 1 },
      { month: '2027-02', B: 0, C: 3, Others: 1 },
    ])
  })

  it('has no Others when every principal fits, and nothing when no principal has an order plan', () => {
    expect(monthlyStack([sum('A', [1])], ['2027-01'], 5)?.keys).toEqual(['A'])
    expect(monthlyStack([sum('A', null)], ['2027-01'], 5)).toBeNull()
  })
})

describe('plan page links', () => {
  it('builds a link the plan page reads back as filters', () => {
    const link = planLink(7, { principal: 'A & B', runout: true, zero: true })
    expect(link.startsWith('/runs/7?')).toBe(true)
    const params = new URLSearchParams(link.split('?')[1])
    expect(readPlanFilters(params)).toEqual({ principal: 'A & B', runout: true, zero: true })
    expect(planLink(7)).toBe('/runs/7')
    // a plan without an order plan only has a table in forecast mode
    expect(planLink(7, { zero: true, forecast: true })).toBe('/runs/7?zero=1&mode=forecast')
    expect(readPlanFilters(new URLSearchParams('mode=plan'))).toBeNull()
  })
})
