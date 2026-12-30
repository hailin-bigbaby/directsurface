import { describe, expect, it, vi } from 'vitest'
import { ImGuiDarkTheme } from '../../theme/default_theme'
import { GridDataModel } from './grid_data_model'
import { GridStateController } from './grid_state_controller'
import type { EditState, GridColumnDef } from './grid_types'

interface RowData {
  id: number
  name: string
  active: boolean
}

function createHarness(options: { groupBy?: Array<{ key: keyof RowData & string; order?: 'asc' | 'desc' }> } = {}) {
  const columns: GridColumnDef<RowData>[] = [
    { key: 'id', title: 'ID', type: 'number', sortable: true, fixed: true },
    { key: 'name', title: 'Name', type: 'text', sortable: true, fixed: true },
    { key: 'active', title: 'Active', type: 'checkbox', sortable: true },
  ]
  const rows: RowData[] = [
    { id: 1, name: 'Alpha', active: true },
    { id: 2, name: 'Beta', active: false },
    { id: 3, name: 'Gamma', active: true },
  ]
  const dataModel = new GridDataModel<RowData>({
    columns,
    rows,
    groupBy: options.groupBy,
    sortable: true,
  })

  const viewport = {
    colWidths: [100, 120, 80],
    normalizeColumnMoveTarget: vi.fn((_columns: GridColumnDef<RowData>[], _fromIndex: number, toIndex: number) => toIndex),
    resetColumnWidths: vi.fn(),
    initColumnWidths: vi.fn(),
    replaceColumnWidths(widths: number[]) { this.colWidths = widths },
    clampScrollOffsets: vi.fn(),
    setScrollY: vi.fn(),
    colAtX: vi.fn(() => 1),
  }

  const editing: {
    state: EditState | null
    handleVisibleRowsChanged: any
    refreshOverlayPosition: any
  } = {
    state: null,
    handleVisibleRowsChanged: vi.fn(() => false),
    refreshOverlayPosition: vi.fn(),
  }

  const selectedRows = new Set<number>()
  const selectedSourceRows = new Set<number>()
  const rowSelection = {
    clearRange: vi.fn(),
  }

  const interaction: any = {
    selectedRows,
    selectedSourceRows,
    rowSelection,
    focusedItemIndex: -1,
    focusedColIndex: -1,
    hoveredItemIndex: -1,
    clearSelectionState: vi.fn(() => {
      selectedRows.clear()
      selectedSourceRows.clear()
      rowSelection.clearRange(null)
    }),
    syncVisibleState: vi.fn(),
    replaceSelectedSourceRows: vi.fn((sourceRows: Iterable<number>) => {
      selectedSourceRows.clear()
      for (const sourceRow of sourceRows) selectedSourceRows.add(sourceRow)
    }),
  }
  interaction.restoreProjectionState = vi.fn((focusedItemIndex, hoveredItemIndex, preferredColIndex) => {
    const focusedItem = dataModel.visibleItemAt(focusedItemIndex)
    interaction.focusedItemIndex = focusedItem ? focusedItemIndex : -1
    interaction.focusedColIndex = focusedItem?.kind === 'data' ? preferredColIndex : -1
    interaction.hoveredItemIndex = dataModel.visibleItemAt(hoveredItemIndex) ? hoveredItemIndex : -1
  })

  const onSyncEditingViewportState = vi.fn()
  const onInteractionStateChange = vi.fn()
  const onMarkNeedsPaint = vi.fn()
  const onMarkNeedsLayout = vi.fn()
  const structureEditing = {
    validationRevision: 0,
    commitVisibleCell: vi.fn(() => false),
    commitVisibleValue: vi.fn(() => false),
    commitSourceValue: vi.fn(() => false),
    clearCellErrors: vi.fn(() => false),
  }

  const controller = new GridStateController<RowData>({
    dataModel,
    viewport: viewport as any,
    editing: editing as any,
    interaction: interaction as any,
    structureEditing: structureEditing as any,
    sortable: () => true,
    getColumns: () => dataModel.columns,
    getCurrentTheme: () => ImGuiDarkTheme,
    getGlobalOffset: () => ({ x: 0, y: 0 }),
    onSyncEditingViewportState,
    onInteractionStateChange,
    onMarkNeedsPaint,
    onMarkNeedsLayout,
  })

  return {
    columns,
    dataModel,
    viewport,
    editing,
    interaction,
    structureEditing,
    onSyncEditingViewportState,
    onInteractionStateChange,
    onMarkNeedsPaint,
    onMarkNeedsLayout,
    controller,
  }
}

describe('GridStateController', () => {
  it('preserves row identity and clears coordinate selection when sort changes', () => {
    const harness = createHarness()
    harness.interaction.selectedRows.add(1)
    harness.interaction.selectedSourceRows.add(1)
    harness.interaction.focusedItemIndex = 2
    harness.interaction.hoveredItemIndex = 1

    expect(harness.controller.setSortState({ key: 'name', order: 'asc' })).toBe(true)
    harness.controller.handleVisibleRowsInvalidated('sort')

    expect(harness.dataModel.sortState).toEqual({ key: 'name', order: 'asc' })
    expect(harness.interaction.syncVisibleState).toHaveBeenCalledWith(3, 3, {
      clearSelection: false,
      clearCellSelection: true,
      clearFocus: false,
    })
    expect(harness.viewport.setScrollY).toHaveBeenCalledWith(3, 0)
  })

  it('keeps freshly calculated widths when reordering before first layout', () => {
    const harness = createHarness()
    harness.viewport.colWidths = []
    harness.viewport.initColumnWidths.mockImplementation(() => { harness.viewport.colWidths = [80, 90, 110] })
    expect(harness.controller.moveColumn(2, 1)).toBe(true)
    expect(harness.viewport.colWidths).toEqual([80, 90, 110])
  })

  it('reorders columns, preserves width order, and retargets the active edit column', () => {
    const harness = createHarness()
    harness.editing.state = {
      row: 0,
      col: 2,
      originalValue: true,
      text: '',
      dragging: false,
    }

    expect(harness.controller.moveColumn(2, 1)).toBe(true)

    expect(harness.dataModel.columns.map(column => column.key)).toEqual(['id', 'active', 'name'])
    expect(harness.viewport.colWidths).toEqual([100, 80, 120])
    expect(harness.editing.state?.col).toBe(1)
    expect(harness.viewport.resetColumnWidths).toHaveBeenCalledTimes(1)
    expect(harness.viewport.initColumnWidths).toHaveBeenCalledWith(harness.dataModel.columns, ImGuiDarkTheme)
    expect(harness.onMarkNeedsLayout).toHaveBeenCalledTimes(1)
  })

  it('resets vertical scroll on filter invalidation and syncs the interaction projection', () => {
    const harness = createHarness()

    harness.controller.handleVisibleRowsInvalidated('filter')

    expect(harness.editing.handleVisibleRowsChanged).toHaveBeenCalledWith(3, true)
    expect(harness.interaction.syncVisibleState).toHaveBeenCalledWith(3, 3, {
      clearSelection: false,
      clearCellSelection: true,
      clearFocus: false,
    })
    expect(harness.viewport.setScrollY).toHaveBeenCalledWith(3, 0)
    expect(harness.viewport.clampScrollOffsets).not.toHaveBeenCalled()
    expect(harness.onSyncEditingViewportState).toHaveBeenCalledTimes(1)
    expect(harness.onMarkNeedsPaint).toHaveBeenCalledTimes(1)
  })

  it('still syncs projection state when invalidation ends an out-of-range edit', () => {
    const harness = createHarness()
    harness.editing.handleVisibleRowsChanged.mockReturnValue(true)

    harness.controller.handleVisibleRowsInvalidated('filter')

    expect(harness.interaction.syncVisibleState).toHaveBeenCalledWith(3, 3, {
      clearSelection: false,
      clearCellSelection: true,
      clearFocus: false,
    })
    expect(harness.viewport.setScrollY).toHaveBeenCalledWith(3, 0)
    expect(harness.onSyncEditingViewportState).toHaveBeenCalledTimes(1)
    expect(harness.onMarkNeedsPaint).toHaveBeenCalledTimes(1)
  })

  it('routes cell updates through structure editing and marks paint when the value changes', () => {
    const harness = createHarness()
    harness.structureEditing.commitVisibleValue.mockReturnValue(true)

    expect(harness.controller.setCellValue(0, 'name', 'Echo')).toBe(true)

    expect(harness.structureEditing.commitVisibleValue).toHaveBeenCalledWith(
      0,
      'name',
      'Echo',
      { origin: 'api' },
    )
    expect(harness.onMarkNeedsPaint).toHaveBeenCalledTimes(1)
  })

  it('marks paint when validation state changes without committing a value', () => {
    const harness = createHarness()
    let revision = 0
    Object.defineProperty(harness.structureEditing, 'validationRevision', {
      get: () => revision,
    })
    harness.structureEditing.commitVisibleValue.mockImplementation(() => {
      revision++
      return false
    })

    expect(harness.controller.setCellValue(0, 'name', 'Echo')).toBe(false)

    expect(harness.onMarkNeedsPaint).toHaveBeenCalledTimes(1)
  })

  it('clears cell validation errors when row or column identity changes', () => {
    const harness = createHarness()

    harness.controller.handleVisibleRowsInvalidated('rows')

    expect(harness.structureEditing.clearCellErrors).toHaveBeenCalledTimes(1)
  })

  it('adds and removes rows through the shared state path', () => {
    const harness = createHarness()

    expect(harness.controller.addRows([{ id: 4, name: 'Delta', active: false }])).toBe(true)
    expect(harness.dataModel.rows.map(row => row.name)).toEqual(['Alpha', 'Beta', 'Gamma', 'Delta'])

    expect(harness.controller.removeRows([1])).toBe(true)
    expect(harness.dataModel.rows.map(row => row.name)).toEqual(['Alpha', 'Gamma', 'Delta'])
    expect(harness.onMarkNeedsPaint).toHaveBeenCalledTimes(2)
  })

  it('detects changes to value-set filters without reporting identical values as changed', () => {
    const harness = createHarness()

    expect(harness.controller.setFilters([{ key: 'name', operator: 'in', values: ['Alpha'] }])).toBe(true)
    expect(harness.controller.setFilters([{ key: 'name', operator: 'in', values: ['Alpha'] }])).toBe(false)
    expect(harness.controller.setFilters([{ key: 'name', operator: 'in', values: ['Beta'] }])).toBe(true)
    expect(harness.dataModel.visibleRows().map(row => row.name)).toEqual(['Beta'])
  })

  it('preserves group focus by identity and clears stale hover across batch collapse and expand', () => {
    const harness = createHarness({ groupBy: [{ key: 'active', order: 'asc' }] })
    const focusedItemIndex = harness.dataModel.visibleItems().findIndex(item =>
      item.kind === 'data' && item.row.name === 'Gamma')
    const hoveredItemIndex = harness.dataModel.visibleItems().findIndex(item =>
      item.kind === 'data' && item.row.name === 'Beta')
    harness.interaction.focusedItemIndex = focusedItemIndex
    harness.interaction.focusedColIndex = 1
    harness.interaction.hoveredItemIndex = hoveredItemIndex

    expect(harness.controller.collapseAllGroups()).toBe(true)
    expect(harness.dataModel.visibleItems().map(item => item.kind)).toEqual(['group', 'group'])
    expect(harness.dataModel.visibleItemAt(harness.interaction.focusedItemIndex)).toMatchObject({
      kind: 'group',
      groupValue: true,
    })
    expect(harness.interaction.focusedColIndex).toBe(-1)
    expect(harness.interaction.hoveredItemIndex).toBe(-1)

    expect(harness.controller.expandAllGroups()).toBe(true)
    expect(harness.dataModel.visibleItemAt(harness.interaction.focusedItemIndex)).toMatchObject({
      kind: 'group',
      groupValue: true,
    })
    expect(harness.onInteractionStateChange).toHaveBeenCalledTimes(2)
  })
})
