import { expect, it } from 'vitest'
import { GridDataModel } from './grid_data_model'

it('sorts numeric text consistently in rows and filter choices', () => {
  const model = new GridDataModel({
    columns: [{ key: 'name', type: 'text', title: 'Name', sortable: true }],
    rows: [{ name: 'Item10' }, { name: 'item2' }, { name: 'Item1' }],
    sortable: true, sort: [{ key: 'name', order: 'asc' }],
  })
  const expected = ['Item1', 'item2', 'Item10']
  expect(model.visibleRows().map(row => row.name)).toEqual(expected)
  expect(model.distinctFilterValues('name').values.map(entry => entry.text)).toEqual(expected)
  expect(model.compareValues('Item1', 'item1')).toBe(0)
  model.dispose()
})
