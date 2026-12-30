import { expect, it } from 'vitest'
import * as api from './index'

it('exposes the browser controls from the root entry and supports both paging models', () => {
  for (const control of [api.RenderIconPicker, api.RenderTreeGrid, api.RenderNavigationMenu,
    api.RenderTextBox, api.RenderPasswordField, api.RenderCard, api.RenderPlainTextEditor]) {
    expect(typeof control).toBe('function')
  }
  const legacy = new api.RenderPagination({ totalPages: 4, currentPage: 2 })
  const records = new api.RenderPagination({ total: 41, pageSize: 10, currentPage: 1 })
  expect(legacy.totalPages).toBe(4)
  expect(records.totalPages).toBe(5)
  legacy.dispose()
  records.dispose()
})
