import { describe, expect, it } from 'vitest'
import {
  filesNeeded,
  missingStock,
  uploadFiles,
  blockedPrincipals,
  errorSlot,
  errorWithoutPrefix,
  monthRange,
  planDateNote,
  plural,
  SLOTS,
  slotFact,
  sampleUrl,
  templateUrl,
  slotState,
  slotWarnings,
  splitInspectWarnings,
} from './newPlan'
import type { InspectResponse, ParseWarning } from '../types'

const w = (message: string, sap_code: string | null = null, column: string | null = null): ParseWarning => ({
  sap_code,
  column,
  message,
})

function inspect(over: Partial<InspectResponse> = {}): InspectResponse {
  return {
    file_name: 'forecast.xlsx',
    sales_file_name: 'sales.xlsx',
    pg_file_name: 'pg.xlsx',
    pdg_file_name: 'pdg.xlsx',
    sit_file_name: 'sit.xlsx',
    sku_count: 212,
    supplier_count: 17,
    forecast_months: ['2026-10', '2026-11', '2026-12', '2027-01'],
    actual_months: ['2026-07', '2026-08', '2026-09'],
    forecast_window: ['2026-10', '2026-11', '2026-12'],
    skus_with_sales: 198,
    mtd_label: 'Oct MTD',
    mtd_end: '2026-10-11',
    default_plan_date: '2026-10-12',
    min_plan_date: '2026-10-12',
    max_plan_date: '2026-10-31',
    stock: {
      pg: { source: 'PG', as_of: '2026-10-11', skus_with_stock: 150, sellable_cartons: 11859, non_sellable_cartons: 3 },
      pdg: { source: 'PDG', as_of: null, skus_with_stock: 90, sellable_cartons: 1639, non_sellable_cartons: 0 },
      skus_with_stock: 168,
      warnings: [],
      sit: { skus_with_sit: 42, cartons: 9210, first_arrival: '2026-10-13', last_arrival: '2026-11-24' },
      sit_warnings: [],
    },
    warnings: [],
    skus: [],
    weekly_months: [],
    ...over,
  }
}

describe('slotState', () => {
  const base = { hasFile: true, inspecting: false, read: false, failed: false, warnings: 0 }
  it('follows the file from empty to read', () => {
    expect(slotState({ ...base, hasFile: false })).toBe('empty')
    expect(slotState(base)).toBe('waiting')
    expect(slotState({ ...base, inspecting: true })).toBe('reading')
    expect(slotState({ ...base, read: true })).toBe('read')
    expect(slotState({ ...base, read: true, warnings: 2 })).toBe('warning')
  })

  it('shows the error on the file it names', () => {
    expect(slotState({ ...base, failed: true })).toBe('error')
  })
})

describe('errorSlot', () => {
  it('finds the file an inspect error starts with', () => {
    expect(errorSlot("Sales Forecast file: The workbook has no 'Data' sheet.")).toBe('data')
    expect(errorSlot('Actual Sales file: Could not read the sales export.')).toBe('sales')
    expect(errorSlot('PG Expiry Check: No data rows under the header row.')).toBe('pg')
    expect(errorSlot('PDG Stock List: No data rows under the header row.')).toBe('pdg')
    expect(errorSlot('Stock in Transit file: Could not read the file.')).toBe('sit')
    expect(errorSlot('Could not reach the server. Is the backend running?')).toBeNull()
  })

  it('drops the file name for the row', () => {
    expect(errorWithoutPrefix('PG Expiry Check: No data rows.', 'pg')).toBe('No data rows.')
    expect(errorWithoutPrefix('Something else', 'pg')).toBe('Something else')
  })
})

describe('splitInspectWarnings', () => {
  const data = [w('MOQ and Lead Time columns in the Data sheet are ignored; they come from SKU settings.'), w('negative forecast treated as 0', 'A1', "Oct'26")]
  const sales = [w('No sales rows for Jul 2026 - counted as missing'), w('item is in the sales export but not in the Data sheet; ignored', 'Z9')]
  const stock = [w('PG Expiry Check: 3 stock codes are not in the Data sheet; ignored'), w('negative stock — check the stock report', 'B2', 'Total Sellable')]
  const date = [w('PDG Stock List was printed on 2 Oct 2026, 10 days before the plan date')]
  const sit = [w('4 SKUs in the Sales Forecast file are not in the Stock in Transit file; their SIT is 0')]

  it('splits the one list by file', () => {
    const info = inspect({
      warnings: [...data, ...sales, ...stock, ...date, ...sit],
      stock: { ...inspect().stock, warnings: stock, sit_warnings: sit },
    })
    expect(splitInspectWarnings(info)).toEqual({ data, sales, stock: [...stock, ...date], sit })
  })

  it('treats the warnings before any stock ones as the Sales Forecast file\'s when none look like sales', () => {
    const info = inspect({ warnings: data, stock: { ...inspect().stock, sit_warnings: undefined } })
    expect(splitInspectWarnings(info)).toEqual({ data, sales: [], stock: [], sit: [] })
  })

  it('gives each slot its file-level warnings', () => {
    const info = inspect({
      warnings: [...data, ...sales, ...stock, ...date, ...sit],
      stock: { ...inspect().stock, warnings: stock, sit_warnings: sit },
    })
    expect(slotWarnings(splitInspectWarnings(info))).toEqual({
      data: [data[0]],
      sales: [sales[0]],
      pg: [stock[0]],
      pdg: date,
      sit,
    })
  })
})

describe('slotFact', () => {
  const info = inspect()
  it('names the weekly forecast months on the Sales Forecast row', () => {
    const months = ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05',
      '2027-06', '2027-07', '2027-08', '2027-09']
    expect(slotFact('data', inspect({ weekly_months: months }))).toBe(
      'Data sheet: 212 SKUs, 17 principals, forecast Oct 2026 – Dec 2026 · weekly forecast for Yangon and Mandalay, Oct 2026 – Sep 2027',
    )
  })
  it('says what was read from each file', () => {
    expect(slotFact('data', info)).toBe(
      'Data sheet: 212 SKUs, 17 principals, forecast Oct 2026 – Dec 2026 · no weekly forecast: demand is spread evenly',
    )
    expect(slotFact('sales', info)).toBe('Jul 2026 – Sep 2026 · 198 of 212 SKUs have actual sales')
    // the reports' dates are not read any more, so no date is shown
    expect(slotFact('pg', info)).toBe('11,859 sellable cartons')
    expect(slotFact('pdg', info)).toBe('1,639 sellable cartons')
    expect(slotFact('sit', info)).toBe('42 of 212 SKUs, 9,210 cartons arriving 13 Oct – 24 Nov')
  })

  it('says when there is no stock in transit', () => {
    expect(slotFact('sit', inspect({ stock: { ...info.stock, sit: null } }))).toBe('No stock in transit')
  })
})

describe('monthRange', () => {
  it('names the first and last month', () => {
    expect(monthRange([])).toBe('none')
    expect(monthRange(['2026-07'])).toBe('Jul 2026')
    expect(monthRange(['2026-07', '2026-08', '2026-09'])).toBe('Jul 2026 – Sep 2026')
  })
})

describe('planDateNote', () => {
  it('explains the detected date and the allowed range', () => {
    expect(planDateNote(inspect())).toBe(
      'Detected 12 Oct 2026: sales month-to-date ends on 11 Oct 2026. You can pick any day from 12 Oct 2026 to 31 Oct 2026, the end of that month.',
    )
  })

  it('says when only one date is allowed', () => {
    const info = inspect({ mtd_end: '2026-10-31', default_plan_date: '2026-11-01', min_plan_date: '2026-11-01', max_plan_date: '2026-11-01' })
    expect(planDateNote(info)).toBe(
      'Detected 1 Nov 2026: sales month-to-date ends on 31 Oct 2026. It is the only plan date allowed.',
    )
  })
})

describe('blockedPrincipals', () => {
  const skus = [
    { sap_code: 'A1', description: 'a', supplier: 'Acme' },
    { sap_code: 'B1', description: 'b', supplier: 'Bolt' },
    { sap_code: 'B2', description: 'b', supplier: 'Bolt' },
    { sap_code: 'C1', description: 'c', supplier: 'Cole' },
  ]
  const view = (sap_code: string, holding_days: number | null) => ({
    sap_code,
    description: null,
    supplier: null,
    bu: null,
    holding_days,
    moq: 0,
    lead_time_days: null,
    order_cycle_weeks: 4,
    saved: true,
  })

  it('lists the principals with holding not set or no settings, with their SKU counts', () => {
    // B2 and C1 have no saved settings, B1's holding is not set: only Acme is fully set
    expect(blockedPrincipals(skus, [view('A1', 30), view('B1', null)])).toEqual([
      { supplier: 'Bolt', skus: 2 },
      { supplier: 'Cole', skus: 1 },
    ])
    // one SKU of a principal without holding is enough to list it, with just that SKU counted
    expect(blockedPrincipals(skus, [view('A1', 30), view('B1', 60), view('C1', 15)])).toEqual([
      { supplier: 'Bolt', skus: 1 },
    ])
    expect(blockedPrincipals(skus, [view('A1', 30), view('B1', 60), view('B2', 60), view('C1', 15)])).toEqual([])
  })
})

describe('plural', () => {
  it('adds an s when not 1', () => {
    expect(plural(1, 'commit')).toBe('1 commit')
    expect(plural(0, 'commit')).toBe('0 commits')
    expect(plural(1200, 'SKU')).toBe('1,200 SKUs')
    expect(plural(2, 'principal has', 'principals have')).toBe('2 principals have')
  })
})

describe('templateUrl', () => {
  it('offers a template for every file except the Actual Sales export', () => {
    expect(SLOTS.map((s) => [s.key, templateUrl(s.key)])).toEqual([
      ['data', '/api/templates/forecast'],
      ['sales', null],
      ['pg', '/api/templates/pg'],
      ['pdg', '/api/templates/pdg'],
      ['sit', '/api/templates/sit'],
    ])
  })
})

describe('sampleUrl', () => {
  it('offers a filled-in sample next to each template', () => {
    expect(SLOTS.map((s) => [s.key, sampleUrl(s.key)])).toEqual([
      ['data', '/api/templates/forecast/sample'],
      ['sales', null],
      ['pg', '/api/templates/pg/sample'],
      ['pdg', '/api/templates/pdg/sample'],
      ['sit', '/api/templates/sit/sample'],
    ])
  })
})

describe('choosing one stock file or both', () => {
  const f = (name: string) => new File(['x'], name)
  const three = { data: f('d'), sales: f('s'), sit: f('t') }

  it('reads the files once the other three and one stock file are chosen', () => {
    expect(uploadFiles({ ...three, pg: f('pg'), pdg: null })).toMatchObject({ pg: { name: 'pg' }, pdg: null })
    expect(uploadFiles({ ...three, pg: null, pdg: f('pdg') })).toMatchObject({ pg: null, pdg: { name: 'pdg' } })
    expect(uploadFiles({ ...three, pg: f('pg'), pdg: f('pdg') })).not.toBeNull()
  })

  it('waits while neither stock file, or another file, is missing', () => {
    expect(uploadFiles({ ...three, pg: null, pdg: null })).toBeNull()
    expect(uploadFiles({ ...three, sit: null, pg: f('pg'), pdg: f('pdg') })).toBeNull()
  })

  it('names the stock file left out when the other is chosen', () => {
    expect(missingStock({ ...three, pg: f('pg'), pdg: null })).toBe('pdg')
    expect(missingStock({ ...three, pg: null, pdg: f('pdg') })).toBe('pg')
    expect(missingStock({ ...three, pg: null, pdg: null })).toBeNull()
    expect(missingStock({ ...three, pg: f('pg'), pdg: f('pdg') })).toBeNull()
  })

  it('needs four files with one stock file, five otherwise', () => {
    expect(filesNeeded({ ...three, pg: f('pg'), pdg: null })).toBe(4)
    expect(filesNeeded({ data: null, sales: null, sit: null, pg: null, pdg: null })).toBe(5)
  })
})
