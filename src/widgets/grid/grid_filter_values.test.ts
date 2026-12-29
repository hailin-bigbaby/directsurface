import { describe, expect, it, vi } from 'vitest'
import { GridDataModel } from './grid_data_model'
import {
  gridFilterValueKey,
  gridFilterValueKeyForColumn,
  sameGridFilterValue,
} from './grid_filter_values'

describe('grid filter value semantics', () => {
  const customColumn = {
    key: 'meta',
    title: 'Meta',
    type: 'custom' as const,
    render: (value: any) => String(value),
  }

  it('keeps local and registry symbols distinct even with identical descriptions', () => {
    const local = Symbol('key')
    const registered = Symbol.for('key')
    const keys = [local, Symbol('key'), registered, Symbol.for(''), 'key', Symbol.iterator]
    expect(new Set(keys.map(value => gridFilterValueKey(value))).size).toBe(keys.length)
    expect(gridFilterValueKey(local)).toBe(gridFilterValueKey(local))
    expect(gridFilterValueKey(registered)).toBe(gridFilterValueKey(Symbol.for('key')))
    expect(sameGridFilterValue(local, Symbol('key'), customColumn)).toBe(false)
    expect(sameGridFilterValue(registered, Symbol.for('key'), customColumn)).toBe(true)
  })

  it('preserves distinct counts, active filters and group identity through row refresh', () => {
    const kept = Symbol('same')
    const model = new GridDataModel({
      columns: [customColumn], rows: [{meta:kept}], groupBy: [{key:'meta'}],
      filters: [{key:'meta', operator:'in', values:[kept]}],
    })
    const path = model.groupPathKeyForRow({meta:kept})
    for (let i = 0; i < 40; i++) {
      const other = Symbol('same')
      model.rows = [{meta:other}, {meta:kept}, {meta:kept}]
      expect(model.groupPathKeyForRow({meta:kept})).toBe(path)
      expect(model.groupPathKeyForRow({meta:other})).not.toBe(path)
      expect(model.visibleRows()).toHaveLength(2)
      expect(model.distinctFilterValues('meta').values.find(item => item.value === kept)?.count).toBe(2)
    }
    model.dispose()
  })

  it('bounds the compatibility map to live symbols and clears it on dispose', async () => {
    vi.resetModules()
    class LegacyWeakMap extends WeakMap<object, unknown> {
      override set(key: object, value: unknown): this {
        if (typeof key === 'symbol') throw new TypeError('Unsupported weak key')
        return super.set(key, value)
      }
    }
    vi.stubGlobal('WeakMap', LegacyWeakMap)
    try {
      const { GridDataModel: LegacyModel } = await import('./grid_data_model')
      const held = Symbol('same')
      const model = new LegacyModel<{meta:symbol}>({
        columns: [customColumn], rows: [{meta:held}],
        filters: [{key:'meta', operator:'in', values:[held]}],
      })
      const key = model.distinctFilterValues('meta').values[0]!.key
      const ids = model['symbolFallback']!
      for (let i = 0; i < 100; ++i) {
        model.rows = [{meta:Symbol('same')}, {meta:Symbol.for('registered')}]
        model.distinctFilterValues('meta')
        expect(ids.size).toBe(2)
      }
      model.rows = [{meta:held}]
      expect(model.distinctFilterValues('meta').values[0]!.key).toBe(key)
      model.filters = []
      model.rows = []
      expect(ids.size).toBe(0)
      model.rows = [{meta:held}]
      model.distinctFilterValues('meta')
      expect(ids.size).toBe(1)
      model.dispose()
      expect(ids.size).toBe(0)
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  it('uses property-order-independent structural keys for serializable objects', () => {
    expect(gridFilterValueKey({ code: 1, label: 'One' })).toBe(
      gridFilterValueKey({ label: 'One', code: 1 }),
    )
    expect(gridFilterValueKey({ code: 1 })).not.toBe(gridFilterValueKey({ code: 2 }))
    expect(sameGridFilterValue(
      { code: 1, label: 'One' },
      { label: 'One', code: 1 },
      customColumn,
    )).toBe(true)
  })

  it('falls back to stable identity for cyclic values', () => {
    const first: { self?: unknown } = {}
    first.self = first
    const second: { self?: unknown } = {}
    second.self = second

    expect(gridFilterValueKey(first)).toBe(gridFilterValueKey(first))
    expect(gridFilterValueKey(first)).not.toBe(gridFilterValueKey(second))
  })

  it('uses the same strict canonical semantics for numeric keys and matching', () => {
    const numberColumn = { key: 'qty', title: 'Qty', type: 'number' as const }

    expect(gridFilterValueKeyForColumn(1, numberColumn)).toBe(
      gridFilterValueKeyForColumn('01.0', numberColumn),
    )
    expect(sameGridFilterValue(1, '01.0', numberColumn)).toBe(true)
    expect(gridFilterValueKeyForColumn('2025-01-01', numberColumn)).not.toBe(
      gridFilterValueKeyForColumn(Date.parse('2025-01-01'), numberColumn),
    )
    expect(sameGridFilterValue('2025-01-01', Date.parse('2025-01-01'), numberColumn)).toBe(false)
  })

  it('uses the same strict canonical semantics for date keys and matching', () => {
    const dateColumn = { key: 'due', title: 'Due', type: 'date' as const }
    const localDate = new Date(2025, 1, 1)

    expect(gridFilterValueKeyForColumn(localDate, dateColumn)).toBe(
      gridFilterValueKeyForColumn('2025-02-01', dateColumn),
    )
    expect(sameGridFilterValue(localDate, '2025-02-01', dateColumn)).toBe(true)
    expect(gridFilterValueKeyForColumn(localDate, dateColumn)).toBe(
      gridFilterValueKeyForColumn(localDate.toJSON(), dateColumn),
    )
    expect(sameGridFilterValue(localDate, localDate.toJSON(), dateColumn)).toBe(true)
    expect(gridFilterValueKeyForColumn('2025-02-30', dateColumn)).not.toBe(
      gridFilterValueKeyForColumn(new Date('2025-03-02T00:00:00.000Z'), dateColumn),
    )
    expect(sameGridFilterValue(
      '2025-02-30',
      new Date('2025-03-02T00:00:00.000Z'),
      dateColumn,
    )).toBe(false)
  })

  it('uses clock time rather than source formatting for time equality', () => {
    const timeColumn = { key: 'at', title: 'At', type: 'time' as const }

    expect(gridFilterValueKeyForColumn('08:30', timeColumn)).toBe(
      gridFilterValueKeyForColumn('08:30:00', timeColumn),
    )
    expect(sameGridFilterValue('08:30', '08:30:00', timeColumn)).toBe(true)
    expect(sameGridFilterValue('08:30', '08:30:01', timeColumn)).toBe(false)
  })

  it('uses the configured time precision for canonical equality', () => {
    const timeColumn = {
      key: 'at',
      title: 'At',
      type: 'time' as const,
      precision: 'minute' as const,
    }

    expect(gridFilterValueKeyForColumn('08:30:59', timeColumn)).toBe('time:30600')
    expect(sameGridFilterValue('08:30', '08:30:59', timeColumn)).toBe(true)
  })
})
