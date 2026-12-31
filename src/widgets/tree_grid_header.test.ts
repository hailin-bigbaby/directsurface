// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PopupManager } from '../core/popup_manager'
import { InputComposer } from '../core/input_composer'
import { FocusManager } from '../core/focus_manager'
import { ImGuiLightTheme } from '../theme/default_theme'
import { RenderTreeGrid } from './tree_grid'
import { RenderDataGrid } from './grid_view'
import type { GridColumnDef } from './grid/grid_types'
import type { MenuPopup } from './menu_popup'

type Row = { name: string; qty: number; team: string }
const columns: GridColumnDef<Row>[] = [
  { key: 'name', title: 'Name', type: 'text', width: 140, sortable: true, filterable: true },
  { key: 'qty', title: 'Quantity', type: 'number', width: 120, sortable: true, filterable: true },
  { key: 'team', title: 'Team', type: 'text', width: 200, filterable: true },
]
const roots = [{ key: 'parent', row: { name: 'Group', qty: 0, team: '' }, children: [
  { key: 'a', row: { name: 'Alice', qty: 2, team: 'North' } },
  { key: 'b', row: { name: 'Ben', qty: 11, team: 'South' } },
] }]
const grids: Array<RenderTreeGrid<Row> | RenderDataGrid<Row>> = []

function layout(grid: RenderTreeGrid<Row> | RenderDataGrid<Row>) {
  grid.layout({ minWidth: 360, maxWidth: 360, minHeight: 180, maxHeight: 180 }, false, { theme: ImGuiLightTheme })
}
function create(owner = false) {
  const grid = new RenderTreeGrid<Row>({ columns, roots, treeColumnKey: 'name',
    editable: true, autoFitColumns: true, focusMode: owner ? 'owner' : 'self' })
  grids.push(grid)
  layout(grid)
  return grid
}
function choose(key: string) {
  const menu = PopupManager.instance.current as MenuPopup
  const rect = menu.itemRect(key)!
  expect(rect).toBeTruthy()
  menu.onPointerDown({ type: 'down', pointerId: 1, position: { x: rect.x + 8, y: rect.y + 8 } }, PopupManager.instance.context)
}
beforeEach(() => {
  PopupManager.instance.setContextProvider(() => ({ theme: ImGuiLightTheme, viewport: { width: 960, height: 800, dpr: 1 } }))
})
afterEach(() => {
  for (const grid of grids.splice(0)) grid.dispose()
  PopupManager.disposeInstance()
  InputComposer.disposeInstance()
  FocusManager.disposeInstance()
  vi.restoreAllMocks()
})

describe('Shared grid header commands', () => {
  for (const type of ['tree', 'flat']) it(type + ' pins, hides, restores, sorts and clears filters', () => {
    const grid = type === 'tree' ? create() : new RenderDataGrid<Row>({ columns, rows: [roots[0]!.row], sortable: true })
    if (type === 'flat') grids.push(grid)
    layout(grid)
    expect(grid.onContextMenu({ x: 165, y: 55 })).toBe(false)
    expect(grid.onContextMenu({ x: 165, y: 10 })).toBe(true)
    choose('pin-right')
    layout(grid)
    expect(grid.visibleColumns.map(c => c.key)).toEqual(['name', 'team', 'qty'])
    expect(grid.onContextMenu({ x: 320, y: 10 })).toBe(true)
    choose('sort-desc')
    expect(grid.sortState).toMatchObject({ key: 'qty', order: 'desc' })
    grid.openColumnMenu('qty')
    choose('pin-left')
    layout(grid)
    expect(grid.visibleColumns[0]!.key).toBe('qty')
    grid.openColumnMenu('qty')
    choose('unpin')
    grid.openColumnMenu('team')
    choose('hide-column')
    layout(grid)
    expect(grid.visibleColumns.map(c => c.key)).toEqual(['name', 'qty'])
    grid.openColumnMenu('qty')
    choose('show-all-columns')
    grid.setFilterValue('name', 'absent')
    grid.filters = [{ key: 'qty', operator: 'gte', value: 2 }]
    grid.openColumnMenu('name')
    choose('clear-all-filters')
    expect(grid.getFilters()).toEqual([])
    expect(grid.getFilterValue('name')).toBe('')
    expect(grid.visibleColumns).toHaveLength(3)
  })

  it('retains ancestor paths, selection and original expansion across typed and text filters', () => {
    const tree = create()
    tree.selectedKey = 'parent'
    tree.filters = [{ key: 'qty', operator: 'between', value: 5, valueTo: 15 }]
    expect(tree.debugState().visibleKeys).toEqual(['parent', 'b'])
    expect(tree.distinctFilterValues('team').values.map(v => v.value)).toEqual(['South'])
    tree.setColumnFilters([{ key: 'team', value: 'north' }])
    expect(tree.effectiveDataState).toBe('empty')
    tree.clearColumnFilter('team')
    tree.setQuickFilter('BEN')
    expect(tree.debugState().visibleKeys).toEqual(['parent', 'b'])
    tree.clearAllFilters()
    expect(tree.expandedKeys).toEqual([])
    expect(tree.selectedKey).toBe('parent')
    expect(tree.debugState().visibleKeys).toEqual(['parent'])
  })

  it('supports value rules, removes stale column filters and prevents hiding the hierarchy', () => {
    const tree = create()
    tree.setFilters([{ key: 'team', operator: 'in', values: ['North'] }])
    tree.setColumnState([{ key: 'name', hidden: true }, { key: 'team', hidden: true }])
    expect(tree.visibleColumns.map(c => c.key)).toEqual(['name', 'qty'])
    expect(tree.debugState().visibleKeys).toEqual(['parent', 'a'])
    tree.columns = columns.slice(0, 2)
    expect(tree.filters).toEqual([])
    expect(tree.debugState().visibleKeys).toEqual(['parent'])
  })

  it('offers filtering with no matches and dismisses popups on replacement or detach', () => {
    const tree = create()
    tree.setFilterValue('name', 'no matches')
    expect(tree.openColumnMenu('qty')).toBe(true)
    choose('filter-column')
    expect(tree.debugPopupState().filter).toMatchObject({ visible: true, columnKey: 'qty' })
    tree.roots = []
    expect(PopupManager.instance.current).toBeNull()
    tree.openColumnMenu('name')
    tree.detach()
    expect(PopupManager.instance.current).toBeNull()
  })

  it('opens the focused column from the keyboard and keeps lookup navigation with its owner', () => {
    const tree = create()
    tree.focusIn()
    tree.focusCell(0, 1)
    expect(tree.onKeyDown(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true }))).toBe(true)
    expect(tree.debugPopupState().columnMenu.columnKey).toBe('qty')
    tree.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true }))
    expect(tree.debugPopupState().filter.columnKey).toBe('qty')
    tree.visible = false
    expect(PopupManager.instance.current).toBeNull()
    const embedded = create(true)
    expect(embedded.openColumnMenu(0)).toBe(false)
    expect(embedded.openFilterPopup('name')).toBe(false)
  })

  it('does not discard invalid edits and restores original widths after best fit', () => {
    const tree = create()
    expect(tree.beginEdit(roots[0]!, 'name')).toBe(true)
    const commit = vi.spyOn(tree.editing, 'commitEdit').mockReturnValue(false)
    expect(tree.openColumnMenu('name')).toBe(false)
    expect(tree.openFilterPopup('team')).toBe(false)
    expect(tree.editing.state).toBeTruthy()
    commit.mockRestore()
    tree.cancelEdit()
    tree.openColumnMenu('team')
    choose('best-fit-column')
    expect(tree.columns[2]?.width).not.toBe(200)
    tree.resetColumnWidths()
    expect(tree.columns[2]?.width).toBe(200)
  })
})

describe('Grid projection invariants', () => {
  it('keeps column policy and numeric conversion when a column or row is hidden', () => {
    const tree = create()
    const copy = structuredClone(roots)
    tree.roots = copy
    tree.columns = columns.map(c => c.key === 'team' ? { ...c, editable: false } : c)
    tree.setColumnState([{ key: 'team', hidden: true }, { key: 'qty', hidden: true }])
    for (const row of [copy[0]!, copy[0]!.children[0]!]) {
      const before = row.row.team
      expect(tree.setCellValue(row, 'team', 'blocked')).toBe(false)
      expect(row.row.team).toBe(before)
      expect(tree.setCellValue(row, 'qty', '42')).toBe(true)
      expect(row.row.qty).toBe(42)
    }
  })

  it('keeps the same node through sibling sort, filtering, refresh and F2', () => {
    const tree = create()
    tree.expandAll()
    tree.focusIn()
    tree.focusCell(1, 'name', { select: true })
    tree.sortState = { key: 'qty', order: 'desc' }
    expect(tree.getFocusedNode()?.key).toBe('a')
    tree.setFilterValue('team', 'North')
    expect(tree.getFocusedNode()?.key).toBe('a')
    tree.clearAllFilters()
    tree.roots = structuredClone(roots)
    tree.onKeyDown(new KeyboardEvent('keydown', { key: 'F2' }))
    expect(tree.editingCell?.node.key).toBe('a')
    tree.cancelEdit()
    tree.collapseAll()
    expect(tree.getFocusedNode()).toBeNull()
  })

  for (const type of ['tree', 'flat']) {
    it(type + ' commits text before applying a filter and leaves state unchanged on failure', () => {
      const row = { ...roots[0]!.row }
      const grid = type === 'tree' ? create() : new RenderDataGrid<Row>({ columns, rows: [row], editable: true })
      if (grid instanceof RenderTreeGrid) grid.roots = [{ key: 'root', row }]
      else grids.push(grid)
      layout(grid)
      expect(grid.beginEdit(0, 'name')).toBe(true)
      const edit = grid.editing.state!
      edit.text = 'updated'
      const commit = vi.spyOn(grid.editing, 'commitEdit').mockReturnValue(false)
      grid.filters = [{ key: 'qty', operator: 'gt', value: 50 }]
      grid.setQuickFilter('none')
      grid.setFilterValue('team', 'none')
      grid.setColumnFilters([{ key: 'name', value: 'none' }])
      expect(grid.filters).toEqual([])
      expect(grid.getColumnFilters()).toEqual([])
      expect(grid.quickFilter).toBe('')
      expect(grid.editing.state?.text).toBe('updated')
      commit.mockRestore()
      grid.filters = [{ key: 'qty', operator: 'gt', value: 50 }]
      expect(row.name).toBe('updated')
      expect(grid.editing.state).toBeNull()
    })

    it(type + ' keeps column identity across pin, hide, restore and keyboard menu', () => {
      const grid = type === 'tree' ? create() : new RenderDataGrid<Row>({ columns, rows: [roots[0]!.row], selectionMode: 'cell' })
      if (grid instanceof RenderDataGrid) grids.push(grid)
      layout(grid)
      grid.focusIn()
      if (grid instanceof RenderTreeGrid) grid.focusCell(0, 'qty')
      else grid.selectCell(0, 'qty')
      grid.setColumnState(grid.getColumnState().map(c => c.key === 'qty' ? { ...c, pinned: 'right' } : c))
      layout(grid)
      expect(grid.getFocusedKey()).toBe('qty')
      if (grid instanceof RenderDataGrid) expect(grid.getCurrentKey()).toBe('qty')
      grid.onKeyDown(new KeyboardEvent('keydown', { shiftKey: true, key: 'F10' }))
      expect(grid.debugPopupState().columnMenu?.columnKey).toBe('qty')
      choose('hide-column')
      layout(grid)
      expect(grid.getFocusedKey()).not.toBe('qty')
      grid.resetColumnState()
      expect(grid.visibleColumns).toHaveLength(3)
    })
  }

  it('matches node labels, retains raw typed values and invalidates the candidate cache', () => {
    const tree = new RenderTreeGrid<Row>({
      columns, roots: structuredClone(roots), treeColumnKey: 'name',
      getCellDisplayText: ({ column, node, defaultDisplayText }) =>
        column.key === 'team' ? 'Team ' + node.row.team : defaultDisplayText,
    })
    grids.push(tree)
    const first = tree.distinctFilterValues('team')
    expect(first.values.find(v => v.value === 'North')?.text).toBe('Team North')
    expect(tree.distinctFilterValues('team')).toBe(first)
    tree.filters = [{ key: 'team', operator: 'contains', value: 'Team North' }]
    expect(tree.debugState().visibleKeys).toEqual(['parent', 'a'])
    tree.filters = [{ key: 'team', operator: 'in', values: ['South'] }]
    expect(tree.debugState().visibleKeys).toEqual(['parent', 'b'])
    tree.setFilterValue('name', 'Alice')
    expect(tree.distinctFilterValues('team').values.map(v => v.value)).toEqual(['North'])
    tree.clearAllFilters()
    tree.setCellValue(tree.roots[0]!.children![0]!, 'team', 'East')
    expect(tree.distinctFilterValues('team').values.map(v => v.value)).toContain('East')
    const node = tree.roots[0]!.children![0]!
    node.row = { ...node.row, team: 'West' }
    tree.refreshNode(node)
    expect(tree.distinctFilterValues('team').values.map(v => v.value)).toContain('West')
  })

  it('blocks pinning an additional wide column but allows unpinning', () => {
    const tree = create()
    tree.setColumnState([{ key: 'name', pinned: 'left', width: 220 }])
    layout(tree)
    tree.openColumnMenu('team')
    choose('pin-right')
    expect(tree.getColumnState().find(c => c.key === 'team')?.pinned).toBe(false)
    tree.openColumnMenu('name')
    choose('unpin')
    expect(tree.getColumnState().find(c => c.key === 'name')?.pinned).toBe(false)
  })

  it('keeps existing rules and text when clearing filters fails validation', () => {
    const tree = create()
    tree.setFilterValue('name', 'Group')
    tree.filters = [{ key: 'qty', operator: 'equals', value: 0 }]
    expect(tree.beginEdit(0, 'name')).toBe(true)
    vi.spyOn(tree.editing, 'commitEdit').mockReturnValue(false)
    tree.clearColumnFilter('name')
    expect(tree.clearAllFilters()).toBe(false)
    expect(tree.getFilterValue('name')).toBe('Group')
    expect(tree.filters).toHaveLength(1)
    expect(tree.editing.state).toBeTruthy()
  })

  it('temporarily releases oversized pins and restores them on widening', () => {
    const tree = create()
    tree.setColumnState([{ key: 'name', width: 220, pinned: 'left' }, { key: 'team', width: 210, pinned: 'right' }])
    layout(tree)
    const viewport = tree['_viewport']
    expect(viewport.scrollableViewWidth(tree.visibleColumns)).toBeGreaterThanOrEqual(32)
    expect(viewport.rightFixedColumnCount(tree.visibleColumns)).toBe(0)
    expect(tree.getColumnState().find(c => c.key === 'team')?.pinned).toBe('right')
    viewport.setScrollX(tree.visibleColumns, 1000)
    expect(viewport.scrollX).toBeGreaterThan(0)
    tree.layout({ minWidth: 700, maxWidth: 700, minHeight: 180, maxHeight: 180 }, false, { theme: ImGuiLightTheme })
    expect(viewport.rightFixedColumnCount(tree.visibleColumns)).toBe(1)
    expect(viewport.scrollX).toBe(0)
  })
})

describe('Header mutations across editing, filtering and layout', () => {
  function flatGrid() {
    const grid = new RenderDataGrid<Row>({
      columns, rows: [{ name: 'Alice', team: 'North', qty: 2 }], editable: true, autoFitColumns: true,
      validateCell: ({ value }) => value === 'bad' ? 'Rejected' : true,
    })
    grids.push(grid)
    layout(grid)
    return grid
  }

  it('validates the entire preset before altering layout, sort or any filter', () => {
    const grid = flatGrid()
    const original = grid.getViewPreset()
    const next = grid.getViewPreset()
    next.columns[1]!.pinned = 'right'
    next.sort = [{ key: 'qty', order: 'desc' }]
    next.quickFilter = 'missing'
    next.filters = [{ key: 'qty', operator: 'gt', value: 2 }]
    next.columnFilters = [{ key: 'team', value: 'South' }]
    expect(grid.beginEdit(0, 'name')).toBe(true)
    grid.editing.state!.text = 'bad'
    grid.applyViewPreset(next)
    expect(grid.getViewPreset()).toEqual(original)
    expect(grid.editingCell?.text).toBe('bad')
    expect(grid.getCellErrors()).toHaveLength(1)
    expect(grid.rows[0]?.name).toBe('Alice')
    grid.editing.state!.text = 'Saved'
    grid.applyViewPreset(next)
    expect(grid.editingCell).toBeNull()
    expect(grid.rows[0]?.name).toBe('Saved')
    expect(grid.quickFilter).toBe('missing')
    expect(grid.visibleColumns.at(-1)?.key).toBe('qty')
  })

  for (const kind of ['flat', 'tree']) {
    it(kind + ' ignores identical rules, text sets, quick searches and empty clears during editing', () => {
      const grid = kind === 'flat' ? flatGrid() : create()
      expect(grid.beginEdit(0, 'name')).toBe(true)
      const commit = vi.spyOn(grid.editing, 'commitEdit')
      grid.editing.state!.text = 'draft'
      grid.setFilters([{ key: 'absent', operator: 'empty' }])
      grid.setQuickFilter('')
      grid.setFilterValue('team', '')
      grid.setColumnFilters([{ key: 'team', value: 'old' }, { key: 'team', value: '' }])
      grid.clearColumnFilter('team')
      grid.clearAllFilters()
      expect(commit).not.toHaveBeenCalled()
      expect(grid.editingCell?.text).toBe('draft')
      grid.cancelEdit()
      grid.filters = [{ key: 'qty', operator: 'in', values: [0, 2] }]
      grid.setColumnFilters([{ key: 'name', value: kind === 'flat' ? 'Alice' : 'Group' }])
      expect(grid.beginEdit(0, 'name')).toBe(true)
      commit.mockClear()
      grid.filters = grid.getFilters()
      grid.setColumnFilters(grid.getColumnFilters())
      expect(commit).not.toHaveBeenCalled()
      expect(grid.editingCell).not.toBeNull()
    })

    it(kind + ' dismisses the old column menu when moving its target', () => {
      const grid = kind === 'flat' ? flatGrid() : create()
      expect(grid.openColumnMenu('qty')).toBe(true)
      grid.setColumnState(grid.getColumnState().map(c => c.key === 'qty' ? { ...c, pinned: 'right' } : c))
      expect(PopupManager.instance.current).toBeNull()
      expect(grid.visibleColumns.at(-1)?.key).toBe('qty')
      layout(grid)
      grid.openColumnMenu('qty')
      choose('filter-column')
      expect(grid.debugPopupState().filter?.columnKey).toBe('qty')
    })
  }

  it('resolves a still-open command by key even when the model changes behind the menu', () => {
    const grid = flatGrid()
    grid.openColumnMenu('qty')
    grid.dataModel.columns = [columns[0]!, columns[2]!, columns[1]!]
    choose('filter-column')
    expect(grid.debugPopupState().filter?.columnKey).toBe('qty')
  })

  it('dismisses stale value snapshots on updates, node refresh and full refresh', () => {
    const tree = create()
    tree.roots = structuredClone(roots)
    const row = tree.roots[0]!
    for (const change of [
      () => tree.setCellValue(row, 'name', 'Updated'),
      () => { row.row.name = 'External'; tree.refreshNode(row) },
      () => { row.row.name = 'Reloaded'; tree.refreshData() },
    ]) {
      tree.openFilterPopup('name')
      change()
      expect(PopupManager.instance.current).toBeNull()
      expect(tree.distinctFilterValues('name').values.map(v => v.text)).toContain(row.row.name)
    }
  })

  it('restores keyboard focus after the filter clears unless another row was chosen or the original was removed', () => {
    const tree = create()
    tree.expandAll()
    tree.focusIn()
    tree.focusCell(1, 'name', { select: true })
    tree.quickFilter = 'Ben'
    expect(tree.getFocusedNode()).toBeNull()
    tree.clearAllFilters()
    tree.onKeyDown(new KeyboardEvent('keydown', { key: 'F2' }))
    expect(tree.editingCell?.node.key).toBe('a')
    tree.cancelEdit()
    tree.quickFilter = 'Ben'
    tree.focusCell(1, 'name', { select: true })
    tree.clearAllFilters()
    expect(tree.getFocusedNode()?.key).toBe('b')
    tree.quickFilter = 'Alice'
    tree.roots = []
    tree.roots = structuredClone(roots)
    tree.clearAllFilters()
    expect(tree.getFocusedNode()).toBeNull()
  })

  it('scrolls to the focused node after sorting without overriding a later manual scroll', () => {
    const tree = create()
    tree.roots = Array.from({ length: 100 }, (_, i) => ({
      key: 'k' + i, row: { name: String(i), qty: i, team: '' },
    }))
    layout(tree)
    tree.focusIn()
    tree.focusCell(0, 'qty')
    tree.sortState = { key: 'qty', order: 'desc' }
    layout(tree)
    expect(tree.getFocusedNode()?.key).toBe('k0')
    expect(tree.debugState().scrollY).toBeGreaterThan(0)
    tree['_viewport'].setScrollY(100, 0)
    tree.refreshData()
    expect(tree.debugState().scrollY).toBe(0)
  })

  it('groups aliases by raw value, honors blank captions and preserves typed selection', () => {
    const tree = new RenderTreeGrid<Row>({
      columns, treeColumnKey: 'name',
      roots: ['first', 'second', 'third', 'pending'].map((key, index) => ({
        key, row: { name: index === 3 ? '' : 'same', team: '', qty: index },
      })),
      getCellDisplayText: ({ node }) => node.key === 'third' ? 'first' : node.key,
    })
    grids.push(tree)
    const values = tree.distinctFilterValues('name').values
    expect(values).toHaveLength(2)
    expect(values.find(v => v.blank)).toMatchObject({ text: 'pending', value: null })
    expect(values.find(v => !v.blank)).toMatchObject({ text: 'first / second', value: 'same', count: 3 })
    tree.filters = [{ key: 'name', operator: 'in', values: ['same'] }]
    expect(tree.debugState().visibleKeys).toEqual(['first', 'second', 'third'])
    tree.filters = [{ key: 'name', operator: 'contains', value: 'second' }]
    expect(tree.debugState().visibleKeys).toEqual(['second'])
  })
})
