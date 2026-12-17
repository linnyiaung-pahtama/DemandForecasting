import { describe, expect, it } from 'vitest'
import {
  fileSlotText,
  filesSummary,
  groupRunsByMonth,
  latestRunId,
  monthHeading,
  runFileSlots,
  searchRuns,
} from './runsList'
import type { RunListItem } from '../types'

const run = (id: number, created_at: string, extra: Partial<RunListItem> = {}): RunListItem => ({
  id,
  created_at,
  file_name: `forecast-${id}.xlsx`,
  sales_file_name: `sales-${id}.xlsx`,
  pg_file_name: 'PG Expiry.xlsx',
  pdg_file_name: 'PDG Stock.xlsx',
  sit_file_name: 'SIT.xlsx',
  plan_date: created_at.slice(0, 10),
  sku_count: 10,
  ...extra,
})

describe('runFileSlots and filesSummary', () => {
  it('lists the five files and says which ones the run was saved before', () => {
    const slots = runFileSlots(run(1, '2026-10-12T09:14:00', { sit_file_name: null }))
    expect(slots.map((s) => s.label)).toEqual([
      'Sales Forecast',
      'Actual Sales',
      'PG Expiry Check',
      'PDG Stock List',
      'Stock in Transit',
    ])
    expect(slots[0].name).toBe('forecast-1.xlsx')
    expect(filesSummary(slots)).toBe('4 of 5 · Stock in Transit not used yet')
    expect(fileSlotText(slots[4])).toBe('Stock in Transit: saved before this file was used')
    expect(fileSlotText(slots[1])).toBe('Actual Sales: sales-1.xlsx')
  })

  it('says All 5 when every file was used', () => {
    expect(filesSummary(runFileSlots(run(1, '2026-10-12T09:14:00')))).toBe('All 5')
  })

  it('names every missing file', () => {
    const old = run(1, '2026-08-17T11:25:00', { pg_file_name: null, pdg_file_name: null, sit_file_name: null })
    expect(filesSummary(runFileSlots(old))).toBe('2 of 5 · PG Expiry Check, PDG Stock List, Stock in Transit not used yet')
  })
})

describe('latestRunId', () => {
  it('is the highest id, or null without runs', () => {
    expect(latestRunId([run(3, '2026-10-01'), run(7, '2026-09-01'), run(5, '2026-10-02')])).toBe(7)
    expect(latestRunId([])).toBeNull()
  })
})

describe('searchRuns', () => {
  const runs = [run(4, '2026-10-01T08:00:00'), run(48, '2026-10-12T09:14:00'), run(14, '2026-09-28T10:00:00')]

  it('keeps every run for a blank search', () => {
    expect(searchRuns(runs, '  ')).toEqual(runs)
  })

  it('matches a run number, with or without #', () => {
    expect(searchRuns(runs, '#48').map((r) => r.id)).toEqual([48])
    expect(searchRuns(runs, '# 4').map((r) => r.id)).toEqual([4, 48])
  })

  it('matches part of any file name, ignoring case', () => {
    expect(searchRuns(runs, 'FORECAST-1').map((r) => r.id)).toEqual([14])
    expect(searchRuns(runs, 'sit').map((r) => r.id)).toEqual([4, 48, 14])
    expect(searchRuns(runs, 'nothing like this')).toEqual([])
  })

  it('matches the start of a run number, so a date finds that day\'s runs', () => {
    const files = { file_name: 'forecast.xlsx', sales_file_name: 'sales.xlsx' }
    const dated = [run(261207092204, '2026-12-07T09:22:04', files), run(261129212423, '2026-11-29T21:24:23', files),
      run(261129212410, '2026-11-29T21:24:10', files)]
    expect(searchRuns(dated, '261129').map((r) => r.id)).toEqual([261129212423, 261129212410])
    expect(searchRuns(dated, '#2612').map((r) => r.id)).toEqual([261207092204])
    expect(searchRuns(dated, '129212')).toEqual([])   // the middle of a number is not a match
  })

  it('matches a bare number against the run number and the file names', () => {
    // "4" is run #4 and is also in the file names of #48 and #14
    expect(searchRuns(runs, '4').map((r) => r.id)).toEqual([4, 48, 14])
  })
})

describe('groupRunsByMonth', () => {
  it('groups by the month calculated, newest month and newest run first', () => {
    const groups = groupRunsByMonth([
      run(43, '2026-08-17T11:25:00'),
      run(47, '2026-10-12T08:51:00'),
      run(46, '2026-09-28T10:02:00'),
      run(48, '2026-10-12T09:14:00'),
      run(45, '2026-09-14T09:40:00'),
    ])
    expect(groups.map((g) => g.label)).toEqual(['October 2026', 'September 2026', 'August 2026'])
    expect(groups.map((g) => g.runs.map((r) => r.id))).toEqual([[48, 47], [46, 45], [43]])
  })

  it('puts the higher id first when two runs share a time, and returns nothing for no runs', () => {
    const groups = groupRunsByMonth([run(1, '2026-10-12T09:00:00'), run(2, '2026-10-12T09:00:00')])
    expect(groups[0].runs.map((r) => r.id)).toEqual([2, 1])
    expect(groupRunsByMonth([])).toEqual([])
  })
})

describe('monthHeading', () => {
  it('spells out the month', () => {
    expect(monthHeading('2026-01')).toBe('January 2026')
    expect(monthHeading('2026-12')).toBe('December 2026')
    expect(monthHeading('oops')).toBe('oops')
  })
})

describe('a run made from one stock file', () => {
  it('says the other stock file was not uploaded, not that the run is old', () => {
    const slots = runFileSlots(run(1, '2026-12-17T09:00:00', { pdg_file_name: null }))
    expect(filesSummary(slots)).toBe('4 of 5 · PDG Stock List not uploaded')
    expect(fileSlotText(slots[3])).toBe('PDG Stock List: not uploaded (planned from the PG Expiry Check only)')
  })
})
