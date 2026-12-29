// @vitest-environment jsdom

import { afterEach, describe, expect, it } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { InputComposer } from '../core/input_composer'
import { PopupManager } from '../core/popup_manager'
import {
  deriveGridCellStyle,
  deriveGridFilterPopupStyle,
  deriveScrollbarStyle,
} from '../theme/component_styles'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import {
  RenderDataGrid,
  type GridColumnDef,
  type GridFilterRule,
} from './grid_view'
import { resolveGridHeaderActionLayout } from './grid/grid_header_actions'
import {
  resolveGridFilterPopupLayout,
  resolveGridFilterPopupMinimumHeight,
} from './grid/popup/grid_filter_popup'

interface RowData {
  [key: string]: any
  id: number
  name: string
  qty: number
}

const columns: GridColumnDef<RowData>[] = [
  { key: 'id', title: 'ID', type: 'number', width: 60, widthMode: 'fixed' },
  { key: 'name', title: 'Name', type: 'text', width: 80, widthMode: 'fixed', filterable: true },
  { key: 'qty', title: 'Qty', type: 'number', width: 80, widthMode: 'fixed' },
]

const defaultRows = (): RowData[] => [
  { id: 1, name: 'Alpha', qty: 2 },
  { id: 2, name: 'Beta', qty: 4 },
]

function layout(grid: RenderDataGrid<RowData>, width = 320, height = 160): void {
  grid.layout(
    { minWidth: 0, maxWidth: width, minHeight: 0, maxHeight: height },
    false,
    { theme: ImGuiDarkTheme },
  )
}

function setPopupTestContext(): void {
  PopupManager.instance.setContextProvider(() => ({
    theme: ImGuiDarkTheme,
    viewport: { width: 800, height: 600, dpr: 1 },
  }))
}

function filterIconCenter(
  grid: RenderDataGrid<RowData>,
  colIndex: number,
): { x: number; y: number } {
  const column = grid.visibleColumns[colIndex]!
  const tokens = deriveGridCellStyle(ImGuiDarkTheme)
  const groupIndex = grid.groupBy.findIndex(group => group.key === column.key)
  const activeSort = grid.sortState.key === column.key && !!grid.sortState.order
  const actionLayout = resolveGridHeaderActionLayout({
    columnX: grid.viewport.cellX(grid.visibleColumns, grid.globalOffset.x, colIndex),
    columnWidth: grid.viewport.colWidths[colIndex]!,
    headerY: grid.globalOffset.y,
    headerHeight: grid.headerHeight,
    paddingH: tokens.paddingH,
    fontSize: tokens.fontSize,
    metrics: tokens.headerAction,
    showSort: groupIndex >= 0 || (!!column.sortable && (grid.sortable || activeSort)),
    showFilter: true,
    groupIndex,
  })
  const rect = actionLayout.filterRect
  if (!rect) throw new Error(`Missing filter action for column ${colIndex}`)
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }
}

function openNameFilter(grid: RenderDataGrid<RowData>): void {
  layout(grid)
  setPopupTestContext()
  const nameIndex = grid.visibleColumns.findIndex(column => column.key === 'name')
  expect(nameIndex).toBeGreaterThanOrEqual(0)
  grid.onPointerDown({
    pointerId: 0,
    position: filterIconCenter(grid, nameIndex),
    type: 'down',
  })
  expect(grid.debugPopupState().filter).toMatchObject({
    visible: true,
    columnKey: 'name',
  })
}

function createGrid(options: {
  columns?: GridColumnDef<RowData>[]
  rows?: RowData[]
  filters?: GridFilterRule[]
} = {}): RenderDataGrid<RowData> {
  return new RenderDataGrid<RowData>({
    columns: options.columns ?? columns.map(column => ({ ...column })),
    rows: options.rows ?? defaultRows(),
    filters: options.filters,
    rowHeight: 22,
    headerHeight: 26,
  })
}

afterEach(() => {
  PopupManager.instance.dispose()
  FocusManager.instance.dispose()
  InputComposer.instance.dispose()
})

describe('RenderDataGrid filter popup lifecycle', () => {
  const mutationCases: Array<{
    name: string
    filters?: GridFilterRule[]
    mutate: (grid: RenderDataGrid<RowData>) => unknown
  }> = [
    {
      name: 'column replacement',
      mutate: grid => {
        grid.columns = grid.columns.filter(column => column.key !== 'name')
      },
    },
    {
      name: 'column state visibility changes',
      mutate: grid => {
        grid.setColumnState(grid.getColumnState().map(column => (
          column.key === 'name' ? { ...column, hidden: true } : column
        )))
      },
    },
    {
      name: 'column moves',
      mutate: grid => grid.moveColumn(1, 2),
    },
    {
      name: 'filters property replacement',
      mutate: grid => {
        grid.filters = [{ key: 'name', operator: 'contains', value: 'Alpha' }]
      },
    },
    {
      name: 'setFilters',
      mutate: grid => grid.setFilters([{ key: 'name', operator: 'contains', value: 'Alpha' }]),
    },
    {
      name: 'quickFilter property changes',
      mutate: grid => {
        grid.quickFilter = 'Alpha'
      },
    },
    {
      name: 'setQuickFilter',
      mutate: grid => grid.setQuickFilter('Alpha'),
    },
    {
      name: 'legacy column filter changes',
      mutate: grid => grid.setColumnFilters([{ key: 'name', value: 'Alpha' }]),
    },
    {
      name: 'legacy filter value changes',
      mutate: grid => grid.setFilterValue('name', 'Alpha'),
    },
    {
      name: 'clearAllFilters',
      filters: [{ key: 'name', operator: 'contains', value: 'a' }],
      mutate: grid => grid.clearAllFilters(),
    },
    {
      name: 'clearColumnFilter',
      filters: [{ key: 'name', operator: 'contains', value: 'a' }],
      mutate: grid => grid.clearColumnFilter('name'),
    },
    {
      name: 'row replacement',
      mutate: grid => {
        grid.rows = [{ id: 3, name: 'Gamma', qty: 6 }]
      },
    },
    {
      name: 'row insertion',
      mutate: grid => grid.addRows([{ id: 3, name: 'Gamma', qty: 6 }]),
    },
    {
      name: 'row removal',
      mutate: grid => grid.removeRows([grid.rows[0]!]),
    },
    {
      name: 'cell value changes',
      mutate: grid => grid.setCellValue(grid.rows[0]!, 'name', 'Changed'),
    },
    {
      name: 'row refresh',
      mutate: grid => grid.refreshRow(grid.rows[0]!),
    },
    {
      name: 'data refresh',
      mutate: grid => grid.refreshData(),
    },
    {
      name: 'cell display resolver changes',
      mutate: grid => {
        grid.getCellDisplayText = args => args.defaultDisplayText.toUpperCase()
      },
    },
  ]

  it.each(mutationCases)('closes stale drafts after $name', ({ filters, mutate }) => {
    const grid = createGrid({ filters })
    openNameFilter(grid)

    mutate(grid)

    expect(grid.debugPopupState().filter.visible).toBe(false)
    expect(PopupManager.instance.current).toBe(null)
    expect(InputComposer.instance.hasSession).toBe(false)
    grid.dispose()
  })

  it('closes stale candidates when lookup data is explicitly refreshed', () => {
    const lookupRows = [
      { code: 'A', label: 'Alpha' },
      { code: 'B', label: 'Beta' },
    ]
    const lookupColumns: GridColumnDef<RowData>[] = columns.map(column => (
      column.key !== 'name'
        ? column
        : {
            ...column,
            editor: {
              kind: 'lookup',
              columns: [{ key: 'label', title: 'Label' }],
              rows: lookupRows,
              valueKey: 'code',
              labelKey: 'label',
            },
          }
    ))
    const grid = createGrid({ columns: lookupColumns })
    openNameFilter(grid)

    lookupRows[0] = { code: 'A', label: 'Updated Alpha' }
    expect(grid.refreshLookup('name')).toBe(true)

    expect(grid.debugPopupState().filter.visible).toBe(false)
    expect(PopupManager.instance.current).toBe(null)
    grid.dispose()
  })

  it('restores focus to the grid after a pointer-opened filter popup closes', () => {
    const grid = createGrid()
    expect(FocusManager.instance.current).toBe(null)

    openNameFilter(grid)
    expect(PopupManager.instance.current).not.toBe(null)

    const escape = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    expect(PopupManager.instance.handleKeyDown(escape)).toBe(true)
    expect(PopupManager.instance.current).toBe(null)
    expect(FocusManager.instance.current).toBe(grid)
    expect(grid.isFocused).toBe(true)
    grid.dispose()
  })

  it('round-trips a structured filter for a hidden column through a view preset', () => {
    const source = createGrid({
      filters: [{ key: 'name', operator: 'contains', value: 'Alpha' }],
    })
    layout(source)
    source.setColumnState(source.getColumnState().map(column => (
      column.key === 'name' ? { ...column, hidden: true } : column
    )))

    const preset = source.getViewPreset()
    expect(preset.columns.find(column => column.key === 'name')?.hidden).toBe(true)
    expect(preset.filters).toEqual([
      { key: 'name', operator: 'contains', value: 'Alpha' },
    ])
    expect(source.getVisibleRows().map(row => row.name)).toEqual(['Alpha'])

    const restored = createGrid()
    layout(restored)
    restored.applyViewPreset(preset)

    expect(restored.getColumnState().find(column => column.key === 'name')?.hidden).toBe(true)
    expect(restored.getFilters()).toEqual([
      { key: 'name', operator: 'contains', value: 'Alpha' },
    ])
    expect(restored.getVisibleRows().map(row => row.name)).toEqual(['Alpha'])
    source.dispose()
    restored.dispose()
  })

  it('round-trips a date-only value filter through JSON view preset persistence', () => {
    interface DateRow {
      [key: string]: any
      id: number
      due: Date
    }

    const previousTimezone = process.env.TZ
    let source: RenderDataGrid<DateRow> | undefined
    let restored: RenderDataGrid<DateRow> | undefined
    process.env.TZ = 'Asia/Shanghai'
    try {
      const localDate = new Date(2025, 1, 1)
      const rows: DateRow[] = [
        { id: 1, due: localDate },
        { id: 2, due: new Date(2025, 1, 2) },
      ]
      const dateColumns: GridColumnDef<DateRow>[] = [
        { key: 'id', title: 'ID', type: 'number' },
        { key: 'due', title: 'Due', type: 'date', showTime: false, filterable: true },
      ]
      source = new RenderDataGrid<DateRow>({
        columns: dateColumns,
        rows,
        filters: [{ key: 'due', operator: 'in', values: [localDate] }],
      })

      expect(source.getVisibleRows()).toEqual([rows[0]])
      const persistedPreset = JSON.parse(JSON.stringify(source.getViewPreset()))

      const restoredRows: DateRow[] = [
        { id: 1, due: new Date(localDate) },
        { id: 2, due: new Date(2025, 1, 2) },
      ]
      restored = new RenderDataGrid<DateRow>({
        columns: dateColumns.map(column => ({ ...column })),
        rows: restoredRows,
      })
      restored.applyViewPreset(persistedPreset)

      expect(restored.getFilters()).toEqual([{
        key: 'due',
        operator: 'in',
        values: [localDate.toJSON()],
      }])
      expect(restored.getVisibleRows()).toEqual([restoredRows[0]])
    } finally {
      source?.dispose()
      restored?.dispose()
      if (previousTimezone === undefined) delete process.env.TZ
      else process.env.TZ = previousTimezone
    }
  })
})

describe('GridViewport filter popup boundaries', () => {
  it('right-aligns a popup wider than a narrow column before viewport clamping', () => {
    const grid = createGrid({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 80, widthMode: 'fixed' },
        { key: 'name', title: 'Name', type: 'text', width: 44, widthMode: 'fixed', filterable: true },
        { key: 'qty', title: 'Qty', type: 'number', width: 80, widthMode: 'fixed' },
      ],
    })
    layout(grid, 360, 180)
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const globalOffset = { x: 400, y: 80 }
    const columnIndex = 1
    const columnX = grid.viewport.cellX(grid.visibleColumns, globalOffset.x, columnIndex)
    const columnRight = columnX + (grid.viewport.colWidths[columnIndex] ?? 0)

    const popup = grid.viewport.filterPopupLayout(
      grid.visibleColumns,
      globalOffset,
      columnIndex,
      { x: 0, y: 0, width: 1200, height: 800, dpr: 1 },
      style,
      style.maxHeight,
      resolveGridFilterPopupMinimumHeight(style, 'values'),
    )

    expect(popup.w).toBeGreaterThan(grid.viewport.colWidths[columnIndex] ?? 0)
    expect(popup.x).toBeLessThan(columnX)
    expect(popup.x + popup.w).toBe(columnRight)
    grid.dispose()
  })

  it('preserves non-overlapping minimum geometry in extremely constrained viewports', () => {
    const grid = createGrid()
    layout(grid, 220, 100)
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const scrollbarWidth = deriveScrollbarStyle(ImGuiLightTheme).gutterSize
    const viewport = { x: 20, y: 30, width: 90, height: 64, dpr: 1 }
    const globalOffset = { x: 24, y: 42 }

    for (const mode of ['values', 'condition'] as const) {
      const minimumHeight = resolveGridFilterPopupMinimumHeight(style, mode)
      const popup = grid.viewport.filterPopupLayout(
        grid.visibleColumns,
        globalOffset,
        1,
        viewport,
        style,
        minimumHeight,
        minimumHeight,
      )
      const resolved = resolveGridFilterPopupLayout(popup, style, scrollbarWidth)

      expect(popup.w).toBeLessThanOrEqual(viewport.width - style.viewportMargin * 2)
      expect(popup.h).toBeLessThanOrEqual(viewport.height - style.viewportMargin * 2)
      expect(popup.w).toBeGreaterThanOrEqual(0)
      expect(popup.h).toBeGreaterThanOrEqual(0)
      expect(popup.x).toBeGreaterThanOrEqual(viewport.x + style.viewportMargin)
      expect(popup.y).toBeGreaterThanOrEqual(viewport.y + style.viewportMargin)
      for (const rect of Object.values(resolved)) {
        expect(rect.w).toBeGreaterThanOrEqual(0)
        expect(rect.h).toBeGreaterThanOrEqual(0)
      }
      expect(resolved.cancelButton.x + resolved.cancelButton.w + style.sectionGap)
        .toBe(resolved.applyButton.x)
      for (const rect of [
        resolved.title,
        resolved.clearAction,
        resolved.valuesTab,
        resolved.conditionTab,
        resolved.valuesInput,
        resolved.conditionOperator,
        resolved.conditionInput,
        resolved.summary,
        resolved.valuesList,
        resolved.scrollbar,
      ]) {
        expect(rect.y + rect.h).toBeLessThanOrEqual(resolved.footer.y)
      }
    }
    grid.dispose()
  })
})
