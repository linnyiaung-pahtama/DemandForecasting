import { describe, expect, it } from 'vitest'
import {
  changedSettings,
  filterSettingsRows,
  groupLogByDay,
  logDayLabel,
  logFieldLabel,
  logValue,
  mergeImport,
  missingHoldingFirst,
  savedValueText,
  settingFieldView,
  validateHolding,
  validateLeadTime,
  validateMoq,
  validateOrderCycle,
} from './settings'
import type { SupplierSettingView } from '../types'

const HOLDING_ERROR = 'Holding must be a whole number of days from 15 to 720, or blank.'

describe('validateHolding', () => {
  it('treats blank as not set', () => {
    expect(validateHolding('')).toEqual({ value: null, error: null })
    expect(validateHolding('   ')).toEqual({ value: null, error: null })
  })

  it('accepts whole days inside the range, including both ends', () => {
    expect(validateHolding('60')).toEqual({ value: 60, error: null })
    expect(validateHolding('15')).toEqual({ value: 15, error: null })
    expect(validateHolding('720')).toEqual({ value: 720, error: null })
    expect(validateHolding(' 45 ')).toEqual({ value: 45, error: null })
  })

  it('rejects out-of-range, fractional and non-numeric text', () => {
    for (const text of ['0', '14', '721', '45.5', '-1', 'abc', '1,5', '1e1', '0x10', 'NaN']) {
      expect(validateHolding(text)).toEqual({ value: null, error: HOLDING_ERROR })
    }
  })
})

const MOQ_ERROR = 'MOQ must be a whole number of cartons, 0 or more.'
const LEAD_ERROR = 'Lead time must be a whole number of days from 0 to 365, or blank.'

describe('validateMoq', () => {
  it('accepts whole numbers of 0 or more, with thousands separators', () => {
    expect(validateMoq('8,000')).toEqual({ value: 8000, error: null })
    expect(validateMoq(' 0 ')).toEqual({ value: 0, error: null })
    expect(validateMoq('150')).toEqual({ value: 150, error: null })
  })

  it('rejects blank, negative, fractional and non-numeric text', () => {
    for (const text of ['', '  ', '-1', '1.5', 'abc', '1e3', '8,00', '1 0 0', '80,00,0', ',800']) {
      expect(validateMoq(text)).toEqual({ value: null, error: MOQ_ERROR })
    }
  })
})

describe('validateLeadTime', () => {
  it('treats blank as not set and accepts 0 to 365 days', () => {
    expect(validateLeadTime('')).toEqual({ value: null, error: null })
    expect(validateLeadTime('14')).toEqual({ value: 14, error: null })
    expect(validateLeadTime('0')).toEqual({ value: 0, error: null })
    expect(validateLeadTime('365')).toEqual({ value: 365, error: null })
  })

  it('rejects out-of-range, fractional and non-numeric text', () => {
    for (const text of ['366', '-1', '2.5', 'abc', '1e2']) {
      expect(validateLeadTime(text)).toEqual({ value: null, error: LEAD_ERROR })
    }
  })
})

const view = (
  supplier: string,
  holding_days: number | null,
  moq = 0,
  lead_time_days: number | null = null,
  order_cycle_weeks = 4,
): SupplierSettingView => ({ supplier, holding_days, moq, lead_time_days, order_cycle_weeks, sku_count: 1, saved: true })

describe('mergeImport', () => {
  const setting = (supplier: string, holding_days: number | null, moq = 0, lead_time_days: number | null = null, order_cycle_weeks = 4) =>
    ({ supplier, holding_days, moq, lead_time_days, order_cycle_weeks })

  it('names the principals the file changes and adds, leaving the rest out', () => {
    const rows = [view('A', 60), view('B', null, 0, 14)]
    const out = mergeImport(rows, [setting('A', 60), setting('B', 30, 0, 14), setting('New Co', 45, 10, 7, 2)])
    expect(out.changed).toEqual(['B', 'New Co'])
    expect(out.added).toEqual(['New Co'])
    expect(out.rows.map((r) => r.supplier)).toEqual(['A', 'B', 'New Co'])
    // a new principal is listed unsaved, with nothing set, so all its values show as changes
    expect(out.rows[2]).toEqual({ ...setting('New Co', null), sku_count: 0, saved: false })
  })

  it('does not add a principal already listed', () => {
    const rows = [view('A', 60)]
    expect(mergeImport(rows, [setting('A', 90)]).rows).toBe(rows)
  })
})

describe('deleted settings in the change log', () => {
  it('reads as Deleted, from the holding it had', () => {
    expect(logFieldLabel('deleted')).toBe('Deleted')
    expect(logValue('deleted', 60)).toBe('holding 60 days')
    expect(logValue('deleted', null)).toBe('saved settings')
  })
})

describe('changedSettings', () => {
  it('returns the full row for suppliers with any field changed', () => {
    const original = [view('A', 60), view('B', null, 0, 14), view('C', 90, 100, 7), view('D', 90), view('E', 60)]
    const edited = {
      A: { holding_days: 75, moq: 0, lead_time_days: null, order_cycle_weeks: 4 },
      B: { holding_days: null, moq: 0, lead_time_days: null, order_cycle_weeks: 4 },
      C: { holding_days: 90, moq: 100, lead_time_days: 7, order_cycle_weeks: 4 },
      D: { holding_days: 90, moq: 8000, lead_time_days: null, order_cycle_weeks: 4 },
      E: { holding_days: 60, moq: 0, lead_time_days: null, order_cycle_weeks: 3 },
    }
    expect(changedSettings(original, edited)).toEqual([
      { supplier: 'A', holding_days: 75, moq: 0, lead_time_days: null, order_cycle_weeks: 4 },
      { supplier: 'B', holding_days: null, moq: 0, lead_time_days: null, order_cycle_weeks: 4 },
      { supplier: 'D', holding_days: 90, moq: 8000, lead_time_days: null, order_cycle_weeks: 4 },
      { supplier: 'E', holding_days: 60, moq: 0, lead_time_days: null, order_cycle_weeks: 3 },
    ])
  })

  it('skips suppliers that are not in the edited set and ignores unknown ones', () => {
    const edited = { Z: { holding_days: 150, moq: 0, lead_time_days: null, order_cycle_weeks: 4 } }
    expect(changedSettings([view('A', null)], edited)).toEqual([])
  })
})

describe('logValue', () => {
  it('formats each setting the way the change log shows it', () => {
    expect(logValue('lead_time_days', 14)).toBe('14 days')
    expect(logValue('lead_time_days', null)).toBe('blank')
    expect(logValue('moq', 0)).toBe('0')
    expect(logValue('moq', 8000)).toBe('8,000')
    expect(logValue('holding_days', null)).toBe('not set')
    expect(logValue('holding_days', 60)).toBe('60 days')
    // lines written before the holding moved to days keep reading in months
    expect(logValue('holding_months', null)).toBe('not set')
    expect(logValue('holding_months', 1.5)).toBe('1.5 months')
    expect(logValue('order_cycle_weeks', 4)).toBe('4 weeks')
    expect(logValue('order_cycle_weeks', 1)).toBe('1 week')
    // lines written before the cycle moved to weeks keep reading in months
    expect(logValue('order_cycle_months', 3)).toBe('3 months')
    expect(logValue('order_cycle_months', 1)).toBe('1 month')
  })
})
const CYCLE_ERROR = 'Order cycle must be a whole number of weeks from 1 to 52.'

describe('validateOrderCycle', () => {
  it('accepts whole weeks from 1 to 52', () => {
    expect(validateOrderCycle('1')).toEqual({ value: 1, error: null })
    expect(validateOrderCycle(' 4 ')).toEqual({ value: 4, error: null })
    expect(validateOrderCycle('52')).toEqual({ value: 52, error: null })
  })

  it('rejects blank, out-of-range, fractional and non-numeric text', () => {
    for (const text of ['', ' ', '0', '53', '1.5', '-1', 'abc', '1e1']) {
      expect(validateOrderCycle(text)).toEqual({ value: null, error: CYCLE_ERROR })
    }
  })
})
describe('settingFieldView', () => {
  it('is plain when the value equals the saved one', () => {
    expect(settingFieldView('moq', 8000, validateMoq('8,000'), 5)).toEqual({ state: 'plain', changed: false, hint: null })
    expect(settingFieldView('lead', null, validateLeadTime(''), 5)).toEqual({ state: 'plain', changed: false, hint: null })
  })

  it('is edited with the saved value under it', () => {
    expect(settingFieldView('holding', 21, validateHolding('30'), 5)).toEqual({ state: 'edited', changed: true, hint: 'was 21' })
    expect(settingFieldView('moq', 1200, validateMoq('50'), 5)).toEqual({ state: 'edited', changed: true, hint: 'was 1,200' })
    expect(settingFieldView('lead', null, validateLeadTime('14'), 5)).toEqual({ state: 'edited', changed: true, hint: 'was not set' })
    expect(settingFieldView('cycle', 2, validateOrderCycle('4'), 5)).toEqual({
      state: 'edited',
      changed: true,
      hint: 'was every 2 weeks',
    })
  })

  it('is missing when the holding is blank, with the blocked SKU count', () => {
    expect(settingFieldView('holding', null, validateHolding(''), 12)).toEqual({
      state: 'missing',
      changed: false,
      hint: 'Required: 12 SKUs blocked',
    })
    expect(settingFieldView('holding', null, validateHolding(''), 1).hint).toBe('Required: 1 SKU blocked')
    expect(settingFieldView('holding', null, validateHolding(''), 0).hint).toBe('Required')
  })

  it('is missing and changed when a saved holding is cleared', () => {
    expect(settingFieldView('holding', 30, validateHolding(' '), 3)).toEqual({
      state: 'missing',
      changed: true,
      hint: 'was 30 · Required: 3 SKUs blocked',
    })
  })

  it('is invalid with the validation message', () => {
    expect(settingFieldView('moq', 20, validateMoq('-20'), 5)).toEqual({ state: 'invalid', changed: true, hint: MOQ_ERROR })
    expect(settingFieldView('holding', null, validateHolding('5'), 5)).toEqual({
      state: 'invalid',
      changed: true,
      hint: HOLDING_ERROR,
    })
  })
})

describe('savedValueText', () => {
  it('reads each setting the way the "was" hint shows it', () => {
    expect(savedValueText('holding', null)).toBe('not set')
    expect(savedValueText('moq', 8000)).toBe('8,000')
    expect(savedValueText('cycle', 1)).toBe('every week')
  })
})

describe('missingHoldingFirst and filterSettingsRows', () => {
  const rows = [view('Alpha', 30), view('Beta', null), view('Gamma', 45), view('Delta', null)]

  it('lists principals with no holding first and keeps the order otherwise', () => {
    expect(missingHoldingFirst(rows).map((r) => r.supplier)).toEqual(['Beta', 'Delta', 'Alpha', 'Gamma'])
  })

  it('filters by name, holding missing and edited', () => {
    const edited = new Set(['Gamma', 'Delta'])
    expect(filterSettingsRows(rows, '', 'all', edited)).toHaveLength(4)
    expect(filterSettingsRows(rows, ' ALP ', 'all', edited).map((r) => r.supplier)).toEqual(['Alpha'])
    expect(filterSettingsRows(rows, '', 'missing', edited).map((r) => r.supplier)).toEqual(['Beta', 'Delta'])
    expect(filterSettingsRows(rows, '', 'edited', edited).map((r) => r.supplier)).toEqual(['Gamma', 'Delta'])
    expect(filterSettingsRows(rows, 'del', 'missing', edited).map((r) => r.supplier)).toEqual(['Delta'])
  })
})

describe('change log by day', () => {
  it('labels today, this year and earlier years', () => {
    expect(logDayLabel('2026-11-26', '2026-11-26')).toBe('Today, 26 Nov')
    expect(logDayLabel('2026-11-25', '2026-11-26')).toBe('25 Nov')
    expect(logDayLabel('2025-12-31', '2026-11-26')).toBe('31 Dec 2025')
  })

  it('groups entries by day in the order given', () => {
    const entries = [
      { id: 4, changed_at: '2026-11-26T09:02:00' },
      { id: 3, changed_at: '2026-11-25T16:40:00' },
      { id: 2, changed_at: '2026-11-25T11:15:00' },
      { id: 1, changed_at: '2026-11-18T14:20:00' },
    ]
    const groups = groupLogByDay(entries, '2026-11-26')
    expect(groups.map((g) => g.label)).toEqual(['Today, 26 Nov', '25 Nov', '18 Nov'])
    expect(groups.map((g) => g.entries.map((e) => e.id))).toEqual([[4], [3, 2], [1]])
    expect(groupLogByDay([], '2026-11-26')).toEqual([])
  })

  it('names each setting briefly', () => {
    expect(logFieldLabel('lead_time_days')).toBe('Lead time')
    expect(logFieldLabel('order_cycle_months')).toBe('Order cycle (months)')
  })
})
