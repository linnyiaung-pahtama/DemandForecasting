import { describe, expect, it } from 'vitest'
import type { RunRecord } from '../types'
import { fileAction, runFiles } from './runInfo'

function run(over: Partial<RunRecord> = {}): RunRecord {
  return {
    file_name: 'f.xlsx',
    sales_file_name: 's.xlsx',
    pg_file_name: 'pg.xlsx',
    pdg_file_name: null,
    sit_file_name: 'sit.xlsx',
    submitted_at: null,
    stock: { warnings: [] },
    ...over,
  } as unknown as RunRecord
}

describe('fileAction', () => {
  it('replaces a file the plan has and adds the stock report it was made without', () => {
    expect(fileAction(run(), 'sales')).toEqual({ label: 'Replace', blocked: null })
    expect(fileAction(run(), 'pdg')).toEqual({ label: 'Add', blocked: null })
  })

  it('has no button for the Sales Forecast: a new forecast is a new plan', () => {
    expect(fileAction(run(), 'forecast')).toBeNull()
  })

  it('blocks every file of a submitted plan', () => {
    expect(fileAction(run({ submitted_at: '2026-12-08T09:40:00' }), 'sales')?.blocked).toBe(
      'A submitted plan can’t be changed. Make a new plan to use a new file.',
    )
  })

  it('blocks the stock files of a plan made before the stock reports were used', () => {
    const old = run({ stock: null, pg_file_name: null })
    expect(fileAction(old, 'pg')?.blocked).toBe('This plan was made before the stock reports were used. Make a new plan instead.')
    expect(fileAction(old, 'sit')?.blocked).not.toBeNull()
    expect(fileAction(old, 'sales')?.blocked).toBeNull()
  })
})

describe('runFiles', () => {
  it('names each file’s kind', () => {
    expect(runFiles(run()).map((f) => f.kind)).toEqual(['forecast', 'sales', 'pg', 'pdg', 'sit'])
  })
})
