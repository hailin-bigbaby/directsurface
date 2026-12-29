import { GraphiteDarkTheme } from '../theme/modern_theme'
import { RenderScrollViewer } from './scroll_view'
import { RenderCard } from './card'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PipelineOwner, type BoxConstraints } from '../core/render_object'
import { InputComposer } from '../core/input_composer'
import { FocusManager } from '../core/focus_manager'
import { KeyboardBindingController } from '../core/keyboard_binding_controller'
import { PopupManager } from '../core/popup_manager'
import { GET_POPUP_ANCHOR_RECT } from '../core/popup_anchor'
import { TextMeasurer } from '../core/text_measurer'
import { EventDispatcher } from '../gestures/recognizers'
import { PaintContext } from '../rendering/paint_context'
import { DrawList } from '../rendering/draw_list'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { ModernCompactLightTheme } from '../theme/modern_theme'
import { deriveDropdownStyle, deriveGridCellStyle, deriveGridFilterPopupStyle, derivePopupStyle, deriveScrollbarStyle, deriveTextInputStyle, deriveWindowChromeStyle, resolveBgColor, resolveTextColor } from '../theme/component_styles'
import { colorToCSS } from '../theme/theme'
import { RenderDataGrid, type GridColumnDef } from './grid_view'
import { GridDataModel } from './grid/grid_data_model'
import { DropdownGridPopup } from './grid/popup/dropdown_grid_popup'
import {
  GridFilterPopup,
  resolveGridFilterPopupLayout,
  resolveGridFilterPopupMinimumHeight,
  resolveGridFilterPopupPreferredHeight,
} from './grid/popup/grid_filter_popup'
import { resolveGridHeaderActionLayout } from './grid/grid_header_actions'

interface RowData {
  [key: string]: any
  id: number
  name: string
  qty: number
  active: boolean
}

const columns: GridColumnDef<RowData>[] = [
  { key: 'id', title: 'ID', type: 'number', width: 40, fixed: true, editable: false },
  { key: 'name', title: 'Name', type: 'text', width: 100, fixed: true },
  { key: 'qty', title: 'Qty', type: 'number', width: 80, min: 0, max: 10, decimals: 1 },
  { key: 'active', title: 'Active', type: 'checkbox', width: 60 },
]

const horizontallyScrollableColumns: GridColumnDef<RowData>[] = [
  { key: 'id', title: 'ID', type: 'number', width: 80, fixed: true, editable: false },
  { key: 'a', title: 'A', type: 'text', width: 100 },
  { key: 'b', title: 'B', type: 'text', width: 100 },
  { key: 'c', title: 'C', type: 'text', width: 100 },
  { key: 'tail', title: 'Tail', type: 'text', width: 80, pinned: 'right' },
]

const horizontallyScrollableRow: RowData = {
  id: 1,
  name: 'Alpha',
  qty: 2,
  active: true,
  a: 'A',
  b: 'B',
  c: 'C',
  tail: 'Tail',
}

function inputElement(): HTMLTextAreaElement {
  const ta = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement | null
  if (!ta) throw new Error('InputComposer textarea was not created')
  return ta
}

function staticAnchor(x: number, y: number, w: number, h: number) {
  return {
    [GET_POPUP_ANCHOR_RECT]: () => ({ x, y, width: w, height: h }),
  }
}

function layout<T extends Record<string, any>>(
  grid: RenderDataGrid<T>,
  width = 320,
  height = 120,
  theme = ImGuiDarkTheme,
): void {
  grid.layout({ minWidth: 0, maxWidth: width, minHeight: 0, maxHeight: height }, false, { theme })
}

function createPointerTestCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: width,
    bottom: height,
    width,
    height,
    toJSON: () => ({}),
  })
  return canvas
}

function dispatchMouseActivation(
  canvas: HTMLCanvasElement,
  position: { x: number; y: number },
  detail: number,
): void {
  canvas.dispatchEvent(new MouseEvent('mousedown', {
    button: 0,
    buttons: 1,
    clientX: position.x,
    clientY: position.y,
    detail,
    bubbles: true,
  }))
  canvas.dispatchEvent(new MouseEvent('mouseup', {
    button: 0,
    buttons: 0,
    clientX: position.x,
    clientY: position.y,
    detail,
    bubbles: true,
  }))
}

const constraints: BoxConstraints = {
  minWidth: 0,
  maxWidth: 320,
  minHeight: 0,
  maxHeight: 120,
}

function createGrid(rows: RowData[], onCellChange = vi.fn(), onRowClick = vi.fn()): RenderDataGrid<RowData> {
  return new RenderDataGrid<RowData>({
    columns: columns.map(c => ({ ...c })),
    rows,
    rowHeight: 20,
    headerHeight: 20,
    editable: true,
    onCellChange,
    onRowClick,
  })
}

function createGroupedPerfRows(
  statusCount: number,
  langCount: number,
  rowsPerLeaf: number,
): Array<RowData & { status: string; lang: string }> {
  const rows: Array<RowData & { status: string; lang: string }> = []
  let id = 1
  for (let statusIndex = 0; statusIndex < statusCount; statusIndex++) {
    for (let langIndex = 0; langIndex < langCount; langIndex++) {
      for (let rowIndex = 0; rowIndex < rowsPerLeaf; rowIndex++) {
        rows.push({
          id: id++,
          name: `Item ${statusIndex}-${langIndex}-${rowIndex}`,
          qty: rowIndex,
          active: rowIndex % 2 === 0,
          status: `status-${statusIndex}`,
          lang: `lang-${langIndex}`,
        })
      }
    }
  }
  return rows
}

function visibleNames(grid: RenderDataGrid<RowData>): string[] {
  return grid.dataModel.visibleRows().map(row => row.name)
}

function visibleItems(grid: RenderDataGrid<RowData>): string[] {
  return grid.dataModel.visibleItems().map(item =>
    item.kind === 'group' ? `group:${String(item.groupValue)}` : `row:${item.row.name}`
  )
}

function rowAt<T extends Record<string, any>>(grid: RenderDataGrid<T>, rowIndex: number): T {
  const row = grid.getVisibleRows()[rowIndex]
  if (!row) throw new Error(`Missing visible row ${rowIndex}`)
  return row
}

function keyAt<T extends Record<string, any>>(grid: RenderDataGrid<T>, colIndex: number): keyof T & string {
  const column = grid.visibleColumns[colIndex]
  if (!column) throw new Error(`Missing visible column ${colIndex}`)
  return column.key as keyof T & string
}

function filterIconCenter<T extends Record<string, any>>(
  grid: RenderDataGrid<T>,
  colIndex: number,
  theme = ImGuiDarkTheme,
): { x: number; y: number } {
  const column = grid.visibleColumns[colIndex]!
  const tokens = deriveGridCellStyle(theme)
  const groupIndex = grid.groupBy.findIndex(group => group.key === column.key)
  const activeSort = grid.sortState.key === column.key && !!grid.sortState.order
  const layout = resolveGridHeaderActionLayout({
    columnX: grid.viewport.cellX(grid.visibleColumns, grid.globalOffset.x, colIndex),
    columnWidth: grid.viewport.colWidths[colIndex]!,
    headerY: grid.globalOffset.y,
    headerHeight: grid.headerHeight,
    paddingH: tokens.paddingH,
    fontSize: tokens.fontSize,
    metrics: tokens.headerAction,
    showSort: groupIndex >= 0 || (!!column.sortable && (grid.sortable || activeSort)),
    showFilter: !!column.filterable,
    groupIndex,
  })
  const rect = layout.filterRect
  if (!rect) throw new Error(`Missing filter action for column ${colIndex}`)
  return { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 }
}

function createCanvasContext(): CanvasRenderingContext2D {
  return {
    arc: vi.fn(),
    beginPath: vi.fn(),
    clearRect: vi.fn(),
    clip: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    lineTo: vi.fn(),
    measureText: vi.fn(text => ({ width: String(text).length * 8 }) as TextMetrics),
    moveTo: vi.fn(),
    rect: vi.fn(),
    restore: vi.fn(),
    roundRect: vi.fn(),
    save: vi.fn(),
    stroke: vi.fn(),
    strokeRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D
}

function createRecordingContext(theme = ImGuiDarkTheme): {
  context: PaintContext
  fillStyles: string[]
  strokeStyles: string[]
  textStyles: string[]
  textCalls: Array<{ text: string; x: number; y: number; color: string; font: string; align: CanvasTextAlign }>
  fillPaths: Array<Array<{ x: number; y: number }>>
  strokePaths: Array<Array<{ x: number; y: number }>>
  ctx: CanvasRenderingContext2D
} {
  const fillStyles: string[] = []
  const strokeStyles: string[] = []
  const textStyles: string[] = []
  const textCalls: Array<{ text: string; x: number; y: number; color: string; font: string; align: CanvasTextAlign }> = []
  const fillPaths: Array<Array<{ x: number; y: number }>> = []
  const strokePaths: Array<Array<{ x: number; y: number }>> = []
  let currentPath: Array<{ x: number; y: number }> = []
  let fillStyle: unknown = ''
  let strokeStyle: unknown = ''
  let font = ''
  let textAlign: CanvasTextAlign = 'left'
  let textBaseline: CanvasTextBaseline = 'alphabetic'
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(() => {
      currentPath = []
    }),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(() => {
      if (typeof fillStyle === 'string' && fillStyle) fillStyles.push(fillStyle)
      if (currentPath.length >= 3) fillPaths.push([...currentPath])
    }),
    stroke: vi.fn(() => {
      if (typeof strokeStyle === 'string' && strokeStyle) strokeStyles.push(strokeStyle)
      if (currentPath.length >= 3) strokePaths.push([...currentPath])
    }),
    fillRect: vi.fn(() => {
      if (typeof fillStyle === 'string' && fillStyle) fillStyles.push(fillStyle)
    }),
    strokeRect: vi.fn(() => {
      if (typeof strokeStyle === 'string' && strokeStyle) strokeStyles.push(strokeStyle)
    }),
    fillText: vi.fn((value, x, y) => {
      if (typeof fillStyle === 'string' && fillStyle) textStyles.push(fillStyle)
      textCalls.push({
        text: String(value),
        x: Number(x),
        y: Number(y),
        color: typeof fillStyle === 'string' ? fillStyle : '',
        font,
        align: textAlign,
      })
    }),
    measureText: vi.fn(text => ({ width: String(text).length * 8 }) as TextMetrics),
    moveTo: vi.fn((x, y) => {
      currentPath.push({ x: Number(x), y: Number(y) })
    }),
    lineTo: vi.fn((x, y) => {
      currentPath.push({ x: Number(x), y: Number(y) })
    }),
    closePath: vi.fn(),
    arc: vi.fn(),
    set fillStyle(value: unknown) { fillStyle = value },
    get fillStyle() { return fillStyle as string },
    set strokeStyle(value: unknown) { strokeStyle = value },
    get strokeStyle() { return strokeStyle as string },
    set font(value: string) { font = value },
    get font() { return font },
    set textAlign(value: CanvasTextAlign) { textAlign = value },
    get textAlign() { return textAlign },
    set textBaseline(value: CanvasTextBaseline) { textBaseline = value },
    get textBaseline() { return textBaseline },
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D
  void textBaseline
  return { context: new PaintContext(ctx, theme), fillStyles, strokeStyles, textStyles, textCalls, fillPaths, strokePaths, ctx }
}

function paintGrid<T extends Record<string, any>>(
  grid: RenderDataGrid<T>,
  theme = ImGuiDarkTheme,
): ReturnType<typeof createRecordingContext> {
  const painted = createRecordingContext(theme)
  grid.paint(painted.context, grid.offset)
  return painted
}

function paintDropdownGridPopup(popup: DropdownGridPopup, theme = ImGuiDarkTheme): ReturnType<typeof createRecordingContext> {
  const painted = createRecordingContext(theme)
  popup.paint(painted.context)
  return painted
}

function paintGridFilterPopup(popup: GridFilterPopup, theme = ImGuiDarkTheme): ReturnType<typeof createRecordingContext> {
  const painted = createRecordingContext(theme)
  popup.paint(painted.context)
  return painted
}

function setPopupTestContext(
  theme = ImGuiDarkTheme,
  viewport = { width: 320, height: 240, dpr: 1 },
  setCursor?: (cursor: string) => void,
): void {
  PopupManager.instance.setContextProvider(() => ({ theme, viewport, setCursor }))
}

afterEach(() => {
  KeyboardBindingController.disposeInstance()
  PopupManager.instance.dispose()
  FocusManager.instance.dispose()
  InputComposer.instance.dispose()
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('RenderDataGrid vertical merge', () => {
  const mergeColumns: GridColumnDef<RowData>[] = [
    { key: 'name', title: 'Name', type: 'text', width: 120, fixed: true, mergeRows: true },
    { key: 'qty', title: 'Qty', type: 'number', width: 90, sortable: true },
  ]

  it('normalizes selection and emits callbacks when policy changes merge runs', () => {
    const rows = [1, 2, 3].map(id => ({ id, name: 'A', qty: id, active: true }))
    const onCurrentCellChange = vi.fn()
    const onSelectionChange = vi.fn()
    const grid = new RenderDataGrid<RowData>({ columns: mergeColumns, rows, editable: true,
      selectionMode: 'cell', onCurrentCellChange, onSelectionChange,
      resolveCellEditPolicy: ({ row }) => row.id === 3
        ? { state: 'readonly', reason: 'third row' } : { state: 'inherit' },
    })
    layout(grid)
    grid.selectCell(2, 0, { scroll: false })
    onCurrentCellChange.mockClear()
    onSelectionChange.mockClear()

    grid.resolveCellEditPolicy = () => ({ state: 'inherit' })

    expect(grid.rowMerges.runs('name')).toMatchObject([{ startItemIndex: 0, endItemIndex: 2 }])
    expect(grid.debugState().currentCell).toEqual({ row: 0, col: 0 })
    expect(grid.debugState().selectedRanges).toEqual([{ startRow: 0, endRow: 2, startCol: 0, endCol: 0 }])
    expect(onCurrentCellChange).toHaveBeenCalledWith(expect.objectContaining({ row: rows[0], key: 'name' }))
    expect(onSelectionChange).toHaveBeenCalledTimes(1)
    grid.dispose()
  })

  it('normalizes selection after an error is cleared without rebuilding the projection', () => {
    const rows = [1, 2, 3].map(id => ({ id, name: 'A', qty: id, active: true }))
    const grid = new RenderDataGrid<RowData>({ columns: mergeColumns, rows, editable: true,
      selectionMode: 'cell', validateCell: ({ value }) => value === 'bad' ? 'Rejected' : true,
    })
    layout(grid)
    expect(grid.structureEditing.commitVisibleCell(1, 0, 'bad')).toBe(false)
    expect(grid.rowMerges.runs('name')).toEqual([])
    grid.selectCell(2, 0, { scroll: false })

    expect(grid.clearCellError(rows[1]!, 'name')).toBe(true)
    expect(grid.debugState().currentCell).toEqual({ row: 0, col: 0 })
    expect(grid.debugState().selectedRanges).toEqual([{ startRow: 0, endRow: 2, startCol: 0, endCol: 0 }])
    grid.dispose()
  })

  it('batches internal validation changes and notifies after the validation operation', async () => {
    const rows = [1, 2, 3].map(id => ({ id, name: 'A', qty: id, active: true }))
    const onCurrentCellChange = vi.fn()
    const grid = new RenderDataGrid<RowData>({ columns: mergeColumns, rows, editable: true,
      selectionMode: 'cell', onCurrentCellChange,
      validateCell: ({ value }) => value === 'bad' ? 'Rejected' : true,
    })
    layout(grid)
    expect(grid.structureEditing.commitVisibleCell(1, 0, 'bad')).toBe(false)
    grid.selectCell(2, 0, { scroll: false })
    onCurrentCellChange.mockClear()

    expect(grid.structureEditing.clearCellErrorForSource(1, 'name')).toBe(true)
    await Promise.resolve()

    expect(grid.debugState().currentCell).toEqual({ row: 0, col: 0 })
    expect(onCurrentCellChange).toHaveBeenCalledTimes(1)
    grid.dispose()
  })

  it('notifies listeners when a non-projection data edit moves the current cell to a merge anchor', () => {
    const rows = [
      { id: 1, name: 'A', qty: 1, active: true },
      { id: 2, name: 'B', qty: 2, active: true },
      { id: 3, name: 'A', qty: 3, active: true },
    ]
    const onCurrentCellChange = vi.fn()
    const onSelectionChange = vi.fn()
    const grid = new RenderDataGrid<RowData>({ columns: mergeColumns, rows, editable: true,
      selectionMode: 'cell', onCurrentCellChange, onSelectionChange })
    layout(grid)
    grid.selectCell(1, 0, { scroll: false })
    onCurrentCellChange.mockClear()
    onSelectionChange.mockClear()

    expect(grid.setCellValue(rows[1]!, 'name', 'A')).toBe(true)

    expect(grid.debugState().currentCell).toEqual({ row: 0, col: 0 })
    expect(grid.debugState().selectedRanges).toEqual([{ startRow: 0, endRow: 2, startCol: 0, endCol: 0 }])
    expect(onCurrentCellChange).toHaveBeenCalledWith(expect.objectContaining({ row: rows[0], key: 'name' }))
    expect(onSelectionChange).toHaveBeenCalledTimes(1)
    grid.dispose()
  })

  it('paints one merged cell when its anchor is far outside the viewport and does not rescan on scroll', () => {
    const compare = vi.fn(({ previousValue, currentValue }) => previousValue === currentValue)
    const rows = Array.from({ length: 5000 }, (_, id) => ({ id, name: 'Shared', qty: id, active: true }))
    const grid = new RenderDataGrid<RowData>({
      columns: [{ ...mergeColumns[0]!, mergeRows: compare }, mergeColumns[1]!],
      rows, rowHeight: 20, headerHeight: 20,
    })
    layout(grid, 210, 120)
    expect(grid.rowMerges.runs('name')).toMatchObject([{ startItemIndex: 0, endItemIndex: 4999 }])
    const comparisons = compare.mock.calls.length
    grid.viewport.setScrollY(grid.dataModel.visibleItemCount(), 40_000)
    const painted = paintGrid(grid)
    expect(painted.textCalls.filter(call => call.text === 'Shared')).toHaveLength(1)
    expect(paintGrid(grid, ImGuiLightTheme).textCalls.filter(call => call.text === 'Shared')).toHaveLength(1)
    expect(compare).toHaveBeenCalledTimes(comparisons)
    expect(grid.interaction.isMergeFullySelected(grid.rowMerges.runs('name')[0]!)).toBe(false)
    grid.setSelectedRows(Array.from({ length: 5000 }, (_, index) => index))
    expect(grid.interaction.isMergeFullySelected(grid.rowMerges.runs('name')[0]!)).toBe(true)
    const selectionChecks = vi.spyOn(grid.interaction.selectedRows, 'has')
    grid.viewport.setScrollY(grid.dataModel.visibleItemCount(), 60_000)
    paintGrid(grid)
    expect(selectionChecks.mock.calls.length).toBeLessThan(20)
    selectionChecks.mockRestore()
    const editStart = performance.now()
    expect(grid.setCellValue(rows[2500]!, 'name', 'Different')).toBe(true)
    expect(grid.rowMerges.runs('name')).toHaveLength(2)
    console.info('grid-merge-edit-profile', {
      rows: rows.length,
      recomputeMs: Math.round((performance.now() - editStart) * 100) / 100,
    })
    grid.dispose()
  })

  it('maps covered cell focus, expands ranges, preserves copy values and blocks direct edit', () => {
    const rows = [1, 2, 3, 4].map(id => ({ id, name: id < 4 ? 'A' : 'B', qty: id, active: true }))
    const grid = new RenderDataGrid<RowData>({ columns: mergeColumns, rows, editable: true,
      selectionMode: 'cell', rowHeight: 20, headerHeight: 20 })
    layout(grid)
    expect(grid.selectCell(2, 0, { scroll: false })).toBe(true)
    expect(grid.debugState().currentCell).toEqual({ row: 0, col: 0 })
    expect(grid.beginEdit(rows[1]!, 'name')).toBe(false)
    grid.selectRange({ startRow: 1, endRow: 1, startCol: 0, endCol: 1 }, { scroll: false })
    expect(grid.debugState().selectedRanges).toEqual([{ startRow: 0, endRow: 2, startCol: 0, endCol: 1 }])
    expect(grid.interaction.copySelection()).toContain('A\t1\nA\t2\nA\t3')
    grid.setCellValue(rows[1]!, 'name', 'B')
    expect(grid.rowMerges.runs('name')).toEqual([])
    grid.dispose()
  })

  it('keeps validation and edit policy boundaries visible', () => {
    const rows = [1, 2, 3, 4].map(id => ({ id, name: 'A', qty: id, active: true }))
    const grid = new RenderDataGrid<RowData>({ columns: mergeColumns, rows, editable: true,
      validateCell: ({ value }) => value === 'bad' ? 'Rejected' : true,
      resolveCellEditPolicy: ({ row }) => row.id === 2
        ? { state: 'readonly', reason: 'different reason' } : { state: 'inherit' },
    })
    layout(grid)
    expect(grid.rowMerges.runs('name')).toMatchObject([{ anchorDataRowIndex: 2, endDataRowIndex: 3 }])
    grid.resolveCellEditPolicy = () => ({ state: 'inherit' })
    expect(grid.rowMerges.runs('name')).toMatchObject([{ anchorDataRowIndex: 0, endDataRowIndex: 3 }])
    expect(grid.structureEditing.commitVisibleCell(1, 0, 'bad')).toBe(false)
    expect(grid.rowMerges.runs('name')).toMatchObject([{ anchorDataRowIndex: 2, endDataRowIndex: 3 }])
    grid.clearCellErrors()
    expect(grid.rowMerges.runs('name')).toMatchObject([{ anchorDataRowIndex: 0, endDataRowIndex: 3 }])
    expect(grid.structureEditing.cellEditPolicy(1, 0)).toEqual({
      state: 'readonly', tabStop: false, reason: '合并区域不可直接编辑',
    })
    grid.resolveCellEditPolicy = () => ({ state: 'disabled', reason: 'original reason' })
    expect(grid.structureEditing.cellEditPolicy(1, 0)).toEqual({
      state: 'disabled', tabStop: false, reason: 'original reason',
    })
    grid.dispose()
  })

  it('keeps row hit identity and skips a merged run with the vertical arrow key', () => {
    const rows = [1, 2, 3, 4].map(id => ({ id, name: id < 4 ? 'A' : 'B', qty: id, active: true }))
    const onRowClick = vi.fn()
    const grid = new RenderDataGrid<RowData>({ columns: mergeColumns, rows, onRowClick,
      selectionMode: 'cell', rowHeight: 20, headerHeight: 20 })
    layout(grid)
    grid.onPointerDown({ pointerId: 1, type: 'down', position: { x: 50, y: 65 } })
    expect(onRowClick).toHaveBeenCalledWith(rows[2], expect.anything())
    expect(grid.debugState().currentCell).toEqual({ row: 0, col: 0 })
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    expect(grid.debugState().currentCell).toEqual({ row: 3, col: 0 })
    grid.sortState = { key: 'qty', order: 'desc' }
    expect(grid.debugState().currentCell).toBeNull()
    grid.dispose()
  })

  it('skips cells merged when paste started but updates other cells', async () => {
    const rows = [
      { id: 1, name: 'A', qty: 1, active: true },
      { id: 2, name: 'A', qty: 2, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({ columns: mergeColumns, rows, editable: true, rowKey: 'id' })
    layout(grid)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      readText: vi.fn(() => Promise.resolve('Name\tQty\nX\t11\nY\t22')),
      writeText: vi.fn(),
    } })
    grid.setSelectedRows([0, 1])
    grid.interaction.pasteFromClipboard()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(rows.map(row => [row.name, row.qty])).toEqual([['A', 11], ['A', 22]])
    grid.dispose()
  })

  it('freezes paste permissions and follows source identity across a sort rebuild', async () => {
    const rows = [
      { id: 1, name: 'A', qty: 1, active: true },
      { id: 2, name: 'B', qty: 2, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({ columns: [
      { key: 'name', title: 'Name', type: 'text', width: 120, sortable: true },
      { key: 'qty', title: 'Qty', type: 'number', width: 90 },
    ], rows, rowKey: 'id', editable: true, sort: [{ key: 'name', order: 'asc' }] })
    layout(grid)
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      readText: vi.fn(() => Promise.resolve('Name\tQty\nZ\t11\nY\t22')),
      writeText: vi.fn(),
    } })
    grid.setSelectedRows([0, 1])
    grid.interaction.pasteFromClipboard()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(rows.map(row => [row.name, row.qty])).toEqual([['Z', 11], ['Y', 22]])
    grid.dispose()
  })
})

describe('RenderDataGrid interactions', () => {
  it('clears the card slot if an editor error propagates after the grid detached', () => {
    const grid = createGrid([])
    const next = createGrid([])
    const card = new RenderCard({ title: 'Data', child: grid })
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    card.attach(owner)
    vi.spyOn(grid.editing, 'endEdit').mockImplementationOnce(() => { throw new Error('end edit') })
    expect(() => card.setChild(next)).toThrow('end edit')
    expect(card.child).toBeUndefined()
    expect(grid.parent).toBeUndefined()
    expect(grid.owner).toBeUndefined()
    expect(next.owner).toBeUndefined()
    card.setChild(next)
    expect(next.owner).toBe(owner)
    expect(next.parent).toBe(card)
    card.dispose()
    grid.dispose()
  })

  it('unregisters a disabled grid and restores focus eligibility even when cancellation fails', () => {
    const grid = createGrid([])
    grid.attach(new PipelineOwner({}, ImGuiDarkTheme))
    const manager = FocusManager.instance
    manager.setFocus(grid)
    expect(manager.current).toBe(grid)
    const first = new Error('edit failed')
    vi.spyOn(grid.editing, 'endEdit').mockImplementationOnce(() => { throw first })
    vi.spyOn(grid.pointer, 'cancelTransientInteraction').mockImplementationOnce(() => { throw new Error('cancel failed') })
    const sync = vi.spyOn(grid.interaction, 'normalizeMergeSelection')
    expect(() => { grid.disabled = true }).toThrow(first)
    expect(grid.disabled).toBe(true)
    expect(grid.isFocused).toBe(false)
    expect(manager.current).not.toBe(grid)
    expect(grid['_focusRegistration'].registered).toBe(false)
    expect(sync).toHaveBeenCalled()
    manager.setFocus(grid)
    expect(manager.current).not.toBe(grid)
    grid.disabled = false
    manager.setFocus(grid)
    expect(manager.current).toBe(grid)
    expect(grid.isFocused).toBe(true)
    grid.dispose()
  })

  it('detaches and releases remaining resources after editor disposal fails', () => {
    const grid = createGrid([])
    grid.attach(new PipelineOwner({}, ImGuiDarkTheme))
    FocusManager.instance.setFocus(grid)
    expect(FocusManager.instance.current).toBe(grid)
    const first = new Error('editor failed')
    vi.spyOn(grid.editing, 'endEdit').mockImplementationOnce(() => { throw first })
    const input = vi.spyOn(grid.editing.input, 'dispose')
    const pointer = vi.spyOn(grid.pointer, 'dispose')
    const model = vi.spyOn(grid.dataModel, 'dispose')
    expect(() => grid.dispose()).toThrow(first)
    expect(input).toHaveBeenCalledOnce()
    expect(pointer).toHaveBeenCalledOnce()
    expect(model).toHaveBeenCalledOnce()
    expect(FocusManager.instance.current).not.toBe(grid)
    expect(grid.owner).toBeUndefined()
  })

  it('defers grouped row projection until an unfocused grid needs visible rows', () => {
    const ensureVisibleCaches = vi.spyOn(GridDataModel.prototype as any, 'ensureVisibleCaches')
    try {
      const grid = new RenderDataGrid<RowData>({
        columns,
        rows: [{ id: 1, name: 'A', qty: 1, active: true }],
        rowKey: 'id',
        groupBy: [{ key: 'active', order: 'asc' }],
      })

      expect(ensureVisibleCaches).not.toHaveBeenCalled()
      expect(grid.interaction.getSelectionState().focusedRow).toBe(-1)
      expect(grid.interaction.hoveredRow).toBe(-1)
      expect(grid.getSelectionState().focusedRow).toBeNull()
      expect(ensureVisibleCaches).not.toHaveBeenCalled()

      expect(grid.dataModel.visibleRows()).toHaveLength(1)
      expect(ensureVisibleCaches).toHaveBeenCalled()
    } finally {
      ensureVisibleCaches.mockRestore()
    }
  })

  it('does not let measure layout clamp the real scroll state', () => {
    const grid = createGrid(Array.from({ length: 40 }, (_, index) => ({
      id: index,
      name: `Row ${index}`,
      qty: index % 10,
      active: index % 2 === 0,
    })))

    layout(grid, 320, 90)
    grid.onWheel({ pointerId: 0, position: { x: 20, y: 60 }, type: 'wheel', deltaX: 0, deltaY: 1 })
    const before = grid.debugState().scrollY

    grid.measure({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 900 }, { theme: ImGuiDarkTheme })

    expect(before).toBeGreaterThan(0)
    expect(grid.debugState().scrollY).toBe(before)
  })

  it('applies configured height constraints on the DataGrid itself', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows,
      height: 180,
      minHeight: 120,
      maxHeight: 260,
    })

    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity })

    expect(grid.height).toBe(180)
    expect(grid.size.height).toBe(180)
    expect(grid.viewport.size.height).toBe(180)
  })

  it('uses DataGrid minHeight for unbounded page layouts and clamps to finite parents', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows,
      minHeight: 520,
    })

    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity })
    expect(grid.size.height).toBe(520)

    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 240 })
    expect(grid.size.height).toBe(240)
  })

  it('defaults to read-only rows with sortable and reorderable grid behavior enabled', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'name', title: 'Name', type: 'text', width: 100 },
        { key: 'qty', title: 'Qty', type: 'number', width: 80, sortable: true },
        { key: 'active', title: 'Active', type: 'checkbox', width: 80 },
      ],
      rows,
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid)

    expect(grid.editable).toBe(false)
    expect(grid.beginEdit(0, 0)).toBe(false)

    grid.stateController.toggleSortAt(10)
    expect(grid.sortState).toEqual({ key: '', order: null })

    grid.stateController.toggleSortAt(120)
    expect(grid.sortState).toEqual({ key: 'qty', order: 'asc' })

    grid.onPointerDown({ pointerId: 1, position: { x: 20, y: 10 }, type: 'down' })
    grid.onPointerMove({ pointerId: 1, position: { x: 120, y: 10 }, type: 'move' })
    grid.onPointerUp({ pointerId: 1, position: { x: 120, y: 10 }, type: 'up' })

    expect(grid.columns.map(column => column.key)).toEqual(['qty', 'name', 'active'])

    grid.dispose()
  })

  it('selects rows and calls onRowClick with row and event', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const onRowClick = vi.fn()
    const clickState: {
      selectedRow: RowData | null
      focusedColumn: GridColumnDef<RowData> | null
    } = { selectedRow: null, focusedColumn: null }
    let grid!: RenderDataGrid<RowData>
    const onRowClickWithState = vi.fn((row: RowData) => {
      onRowClick(row)
      clickState.selectedRow = grid.getSelectedRow()
      clickState.focusedColumn = grid.getFocusedColumn()
    })
    grid = createGrid(rows, vi.fn(), onRowClickWithState)
    layout(grid)

    grid.onPointerDown({ pointerId: 0, position: { x: 50, y: 45 }, type: 'down' })

    expect(onRowClickWithState).toHaveBeenCalledWith(rows[1], expect.objectContaining({
      input: 'pointer',
      key: 'name',
    }))
    expect(grid.selectedRows.has(1)).toBe(true)
    expect(grid.debugState().focusedRow).toBe(1)
    expect(clickState.selectedRow).toBe(rows[1])
    expect(clickState.focusedColumn?.key).toBe('name')

    grid.dispose()
  })

  it('exposes and toggles the filter row without changing body row semantics', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const onRowClick = vi.fn()
    const grid = createGrid(rows, vi.fn(), onRowClick)
    layout(grid)
    const initialViewHeight = grid.viewport.viewHeight

    expect(grid.debugState()).toMatchObject({ filterRowVisible: false, filterRowHeight: 28 })

    grid.filterRowVisible = true

    expect(grid.debugState()).toMatchObject({ filterRowVisible: true, filterRowHeight: 28 })
    expect(grid.viewport.filterRowHeight).toBe(28)
    expect(grid.viewport.viewHeight).toBe(initialViewHeight - 28)

    grid.onPointerDown({ pointerId: 0, position: { x: 20, y: 30 }, type: 'down' })
    expect(onRowClick).not.toHaveBeenCalled()
    expect(grid.selectedRows.size).toBe(0)

    grid.onPointerDown({ pointerId: 0, position: { x: 50, y: 55 }, type: 'down' })
    expect(onRowClick).toHaveBeenCalledWith(rows[0], expect.objectContaining({
      input: 'pointer',
      key: 'name',
    }))
    expect(grid.selectedRows.has(0)).toBe(true)

    grid.filterRowHeight = 24
    expect(grid.debugState()).toMatchObject({ filterRowVisible: true, filterRowHeight: 24 })
    expect(grid.viewport.filterRowHeight).toBe(24)

    grid.filterRowVisible = false
    expect(grid.viewport.filterRowHeight).toBe(0)

    grid.dispose()
  })

  it('extends row selection with Shift+Click', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
      { id: 4, name: 'Delta', qty: 8, active: false },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.onPointerDown({ pointerId: 0, position: { x: 50, y: 45 }, type: 'down' })
    grid.onPointerDown({ pointerId: 0, position: { x: 50, y: 85 }, type: 'down', shiftKey: true })

    expect([...grid.selectedRows].sort((a, b) => a - b)).toEqual([1, 2, 3])

    grid.dispose()
  })

  it('supports Ctrl+A and Shift+Arrow row selection from keyboard', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.onPointerDown({ pointerId: 0, position: { x: 50, y: 25 }, type: 'down' })
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true }))

    expect([...grid.selectedRows].sort((a, b) => a - b)).toEqual([0, 1])

    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }))

    expect([...grid.selectedRows].sort((a, b) => a - b)).toEqual([0, 1, 2])

    grid.dispose()
  })

  it('renders group rows and toggles them with pointer and keyboard interactions', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(col => ({ ...col, sortable: col.key === 'active' || col.key === 'name' })),
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
        { id: 2, name: 'Beta', qty: 4, active: false },
        { id: 3, name: 'Gamma', qty: 6, active: true },
      ],
      groupBy: [{ key: 'active', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      reorderableColumns: false,
    })
    layout(grid)

    expect(visibleItems(grid)).toEqual(['group:false', 'row:Beta', 'group:true', 'row:Alpha', 'row:Gamma'])

    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 30 }, type: 'down' })
    expect(visibleItems(grid)).toEqual(['group:false', 'group:true', 'row:Alpha', 'row:Gamma'])

    grid.onPointerDown({ pointerId: 0, position: { x: 40, y: 30 }, type: 'down' })
    expect(grid.selectedRows.size).toBe(0)
    expect(grid.debugState().focusedItemIndex).toBe(0)

    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(visibleItems(grid)).toEqual(['group:false', 'row:Beta', 'group:true', 'row:Alpha', 'row:Gamma'])

    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(grid.debugState().focusedRow).toBe(0)

    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    expect(grid.debugState().focusedItemIndex).toBe(1)

    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    expect(grid.debugState().focusedItemIndex).toBe(0)

    grid.dispose()
  })

  it('reveals the focused cell when ArrowRight enters an expanded group child', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: horizontallyScrollableColumns.map(column => ({ ...column })),
      rows: [
        { ...horizontallyScrollableRow, id: 1, name: 'Beta', active: false },
        { ...horizontallyScrollableRow, id: 2, name: 'Alpha', active: true },
      ],
      groupBy: [{ key: 'active', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
      reorderableColumns: false,
    })
    layout(grid, 300, 100)
    grid.viewport.setScrollX(grid.columns, 999)
    const rightmostScrollX = grid.debugState().scrollX

    grid.interaction.handleItemPointerDown(0)
    expect(grid.dataModel.visibleItemAt(grid.debugState().focusedItemIndex)?.kind).toBe('group')
    expect(grid.debugState().scrollX).toBe(rightmostScrollX)

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }))).toBe(true)
    expect(grid.getFocusedRow()?.name).toBe('Beta')
    expect(grid.debugState()).toMatchObject({ focusedCol: 1, scrollX: 0 })
    expect(grid.viewport.visibleCellRect(grid.columns, 0, 1).w).toBe(grid.viewport.colWidths[1])
    expect(grid.selectedRows.size).toBe(0)

    grid.dispose()
  })

  it('preserves the focused group identity and clears stale hover during batch group changes', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(col => ({ ...col, sortable: col.key === 'active' })),
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
        { id: 2, name: 'Beta', qty: 4, active: false },
        { id: 3, name: 'Gamma', qty: 6, active: true },
      ],
      groupBy: [{ key: 'active', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      reorderableColumns: false,
    })
    layout(grid)

    grid.interaction.handleItemPointerDown(4, { colIndex: 0 })
    grid.interaction.hoveredItemIndex = 1
    expect(grid.debugState().focusedRow).toBe(2)

    grid.collapseAllGroups()
    expect(visibleItems(grid)).toEqual(['group:false', 'group:true'])
    expect(grid.dataModel.visibleItemAt(grid.debugState().focusedItemIndex)).toMatchObject({
      kind: 'group',
      groupValue: true,
    })
    expect(grid.interaction.hoveredItemIndex).toBe(-1)

    grid.expandAllGroups()
    expect(grid.dataModel.visibleItemAt(grid.debugState().focusedItemIndex)).toMatchObject({
      kind: 'group',
      groupValue: true,
    })
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(grid.getFocusedRow()?.name).toBe('Alpha')

    grid.dispose()
  })

  it('preserves group focus by path and clears hover when filtering changes the projection', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(col => ({
        ...col,
        sortable: col.key === 'active',
        filterable: col.key === 'name',
      })),
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
        { id: 2, name: 'Beta', qty: 4, active: false },
        { id: 3, name: 'Gamma', qty: 6, active: true },
      ],
      groupBy: [{ key: 'active', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      reorderableColumns: false,
    })
    layout(grid)

    grid.interaction.handleItemPointerDown(2)
    grid.interaction.hoveredItemIndex = 1
    expect(grid.dataModel.visibleItemAt(grid.debugState().focusedItemIndex)).toMatchObject({
      kind: 'group',
      groupValue: true,
    })

    grid.setFilters([{ key: 'name', operator: 'equals', value: 'Alpha' }])
    expect(visibleItems(grid)).toEqual(['group:true', 'row:Alpha'])
    expect(grid.debugState().focusedItemIndex).toBe(0)
    expect(grid.dataModel.visibleItemAt(grid.debugState().focusedItemIndex)).toMatchObject({
      kind: 'group',
      groupValue: true,
    })
    expect(grid.interaction.hoveredItemIndex).toBe(-1)

    grid.setFilters([])
    expect(grid.debugState().focusedItemIndex).toBe(2)
    expect(grid.dataModel.visibleItemAt(grid.debugState().focusedItemIndex)).toMatchObject({
      kind: 'group',
      groupValue: true,
    })

    grid.dispose()
  })

  it('clamps virtual scroll when collapsing all groups shrinks the item projection', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(col => ({ ...col, sortable: col.key === 'active' })),
      rows: Array.from({ length: 60 }, (_, index) => ({
        id: index + 1,
        name: `Row ${index + 1}`,
        qty: index,
        active: index % 2 === 0,
      })),
      groupBy: [{ key: 'active', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      reorderableColumns: false,
    })
    layout(grid, 320, 120)
    grid.viewport.setScrollY(grid.dataModel.visibleItemCount(), 800)
    expect(grid.debugState().scrollY).toBeGreaterThan(0)

    grid.collapseAllGroups()

    expect(visibleItems(grid)).toEqual(['group:false', 'group:true'])
    expect(grid.debugState().scrollY).toBe(0)
    expect(grid.effectiveDataState).toBe('ready')

    grid.dispose()
  })

  it('keeps selection data-row only when grouped', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(col => ({ ...col, sortable: col.key === 'active' })),
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
        { id: 2, name: 'Beta', qty: 4, active: false },
        { id: 3, name: 'Gamma', qty: 6, active: true },
      ],
      groupBy: [{ key: 'active', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      editable: true,
      reorderableColumns: false,
    })
    layout(grid)

    grid.onPointerDown({ pointerId: 0, position: { x: 40, y: 30 }, type: 'down' })
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true }))

    expect([...grid.selectedRows].sort((a, b) => a - b)).toEqual([0, 1, 2])

    grid.dispose()
  })

  it('restores selected row highlight after collapsing and expanding its group', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(col => ({ ...col, sortable: col.key === 'active' })),
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
        { id: 2, name: 'Beta', qty: 4, active: false },
        { id: 3, name: 'Gamma', qty: 6, active: true },
      ],
      groupBy: [{ key: 'active', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      editable: true,
      reorderableColumns: false,
    })
    layout(grid)

    grid.onPointerDown({ pointerId: 0, position: { x: 40, y: 50 }, type: 'down' })
    expect([...grid.selectedRows]).toEqual([0])

    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 30 }, type: 'down' })
    expect(grid.selectedRows.size).toBe(0)

    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 30 }, type: 'down' })
    expect(visibleItems(grid)).toEqual(['group:false', 'row:Beta', 'group:true', 'row:Alpha', 'row:Gamma'])
    expect([...grid.selectedRows]).toEqual([0])

    grid.dispose()
  })

  it('toggles grouped-column header order instead of leaf sort', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(col => ({ ...col, sortable: col.key === 'active' || col.key === 'name' })),
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
        { id: 2, name: 'Beta', qty: 4, active: false },
        { id: 3, name: 'Gamma', qty: 6, active: true },
      ],
      groupBy: [{ key: 'active', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      editable: true,
      reorderableColumns: false,
    })
    layout(grid)

    expect(grid.groupBy[0]?.order).toBe('asc')
    expect(visibleItems(grid)[0]).toBe('group:false')

    grid.onPointerDown({ pointerId: 0, position: { x: 250, y: 10 }, type: 'down' })

    expect(grid.groupBy[0]?.order).toBe('desc')
    expect(grid.sortState).toEqual({ key: '', order: null })
    expect(visibleItems(grid)[0]).toBe('group:true')

    grid.dispose()
  })

  it('toggles checkbox cells on edit', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const onCellChange = vi.fn()
    const grid = createGrid(rows, onCellChange)
    layout(grid)

    grid.onDoubleClick({ x: 230, y: 30 })

    expect(rows[0]!.active).toBe(false)
    expect(onCellChange).toHaveBeenCalledWith(rows[0], 'active', false)
    expect(grid.debugState().edit).toBe(null)

    grid.dispose()
  })

  it('toggles a focused checkbox cell with Enter and Space while keeping cell focus', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const onCellChange = vi.fn()
    const grid = createGrid(rows, onCellChange)
    layout(grid)

    FocusManager.instance.setFocus(grid)
    grid.interaction.focusCell(0, 3, { select: true, scroll: false })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: ' ' }))).toBe(true)
    expect(rows[0]!.active).toBe(false)
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 3, edit: null })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true)
    expect(rows[0]!.active).toBe(true)
    expect(onCellChange).toHaveBeenLastCalledWith(rows[0], 'active', true)
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 3, edit: null })

    grid.dispose()
  })

  it('clears hovered row on pointer leave without using cancel semantics', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.onPointerMove({ pointerId: 0, position: { x: 50, y: 45 }, type: 'move' })
    expect(grid.debugState().hoveredRow).toBe(1)

    grid.onPointerLeave({ pointerId: 0, position: { x: 360, y: 45 }, type: 'move' })

    expect(grid.debugState().hoveredRow).toBe(-1)
    grid.dispose()
  })

  it('paints badge, chip and percentage cells while preserving their data values', () => {
    const row = { status: 'Running', kind: 'API', progress: 85 }
    const grid = new RenderDataGrid({
      rows: [row], rowHeight: 34, headerHeight: 28,
      columns: [
        { key: 'status', title: 'Status', type: 'text', width: 104 },
        { key: 'kind', title: 'Kind', type: 'text', width: 78 },
        { key: 'progress', title: 'Progress', type: 'number', width: 134 },
      ],
      getCellDisplayText: ({ column, value }) => column.key === 'progress' ? value + '%' : undefined,
      resolveCellStyle: ({ column }) => {
        if (column.key === 'status') return { content: { kind: 'badge', status: 'success', dot: true } }
        if (column.key === 'kind') return { content: { kind: 'chip' } }
        return { content: { kind: 'progress', fraction: 0.85 } }
      },
    })
    layout(grid, 390, 100, GraphiteDarkTheme)
    const painted = paintGrid(grid, GraphiteDarkTheme)
    expect(painted.textCalls.map(call => call.text)).toEqual(expect.arrayContaining(['Running', 'API', '85%']))
    expect(row.progress).toBe(85)
    grid.dispose()
  })

  it('does not transfer a press when row selection replaces the action under the pointer', () => {
    const canvas = createPointerTestCanvas(320, 120)
    const dispatcher = new EventDispatcher(canvas)
    const edit = vi.fn()
    const remove = vi.fn()
    const rows = [{ id: 1, editing: false }]
    const grid = new RenderDataGrid({
      rows, rowHeight: 40, headerHeight: 30,
      columns: [{ key: 'ops', title: 'Actions', type: 'text', width: 200, align: 'left', actions: [
        { key: 'edit', label: 'Edit', visible: row => !row.editing, invoke: edit },
        { key: 'delete', label: 'Delete', invoke: remove },
      ] }],
      onRowClick: row => { row.editing = true },
    })
    layout(grid)
    dispatcher.addRoot(grid)
    dispatchMouseActivation(canvas, { x: 18, y: 50 }, 1)
    expect(rows[0]!.editing).toBe(true)
    expect(edit).not.toHaveBeenCalled()
    expect(remove).not.toHaveBeenCalled()
    dispatcher.dispose()
    grid.dispose()
  })

  it.each(['Enter', ' '])('returns to grid navigation after a single button handles %s', key => {
    const invoke = vi.fn()
    const grid = new RenderDataGrid({
      rows: [{ id: 1 }], columns: [
        { type: 'text', title: 'Actions', key: 'ops', actions: [{ key: 'view', label: 'View', invoke }] },
        { type: 'text', title: 'ID', key: 'id' },
      ],
    })
    layout(grid)
    grid.focusRow(0)
    const press = (key: string) => grid.onKeyDown(new KeyboardEvent('keydown', { key }))
    press(key)
    press('ArrowRight')
    expect(grid.interaction.focusedColIndex).toBe(1)
    press('Enter')
    expect(invoke).toHaveBeenCalledOnce()
    grid.dispose()
  })

  it('shares cursor and hover work for one sample but checks availability again on click', () => {
    const canvas = createPointerTestCanvas(320, 120)
    const dispatcher = new EventDispatcher(canvas)
    const visible = vi.fn(() => true)
    const label = vi.fn(() => 'View')
    const invoke = vi.fn()
    const rows = [{ locked: false }]
    const grid = new RenderDataGrid({
      rows, rowHeight: 40, headerHeight: 30,
      columns: [{ type: 'text', key: 'ops', title: 'Actions', align: 'left', width: 250, actions: [
        { key: 'view', label, invoke, disabled: row => row.locked },
        { key: 'menu', kind: 'dropdown', label: 'More', items: [{ key: 'log', label: 'Log', visible, invoke }] },
      ] }],
    })
    layout(grid)
    dispatcher.addRoot(grid)
    const position = { x: 15, y: 50 }
    expect(grid.cursorAt(position)).toBe('pointer')
    grid.onPointerMove({ pointerId: 1, type: 'move', position })
    expect(label).toHaveBeenCalledOnce()
    expect(visible).not.toHaveBeenCalled()
    rows[0]!.locked = true
    dispatchMouseActivation(canvas, position, 1)
    expect(invoke).not.toHaveBeenCalled()
    dispatcher.dispose()
    grid.dispose()
  })

  it('routes a pinned action using its painted bounds, ignoring blank space and repeat activation', () => {
    const canvas = createPointerTestCanvas(320, 120)
    const dispatcher = new EventDispatcher(canvas)
    const rows = [{ id: 1 }, { id: 2 }]
    const edit = vi.fn()
    const remove = vi.fn()
    const grid = new RenderDataGrid({
      rows, rowHeight: 36, headerHeight: 24,
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 400 },
        { key: 'ops', title: 'Actions', type: 'text', pinned: 'right', width: 160,
          actions: [
            { key: 'edit', label: 'Edit', invoke: edit },
            { key: 'remove', label: 'Remove', invoke: remove, disabled: row => row.id === 2 },
          ] },
      ],
    })
    layout(grid)
    dispatcher.addRoot(grid)
    grid.viewport.setScrollX(grid.visibleColumns, 100)
    const label = paintGrid(grid).textCalls.find(call => call.text === 'Remove')!
    const point = { x: label.x, y: label.y }
    expect(grid.cursorAt(point)).toBe('pointer')
    dispatchMouseActivation(canvas, point, 1)
    dispatchMouseActivation(canvas, point, 2)
    dispatchMouseActivation(canvas, { x: grid.viewport.viewWidth - 3, y: point.y }, 1)
    dispatchMouseActivation(canvas, { x: point.x, y: point.y + 36 }, 1)
    expect(remove).toHaveBeenCalledOnce()
    expect(remove).toHaveBeenCalledWith(rows[0])
    expect(edit).not.toHaveBeenCalled()
    dispatcher.dispose()
    grid.dispose()
  })

  it('preserves legacy actions with empty arrays and gives nonempty groups precedence', () => {
    const legacy = vi.fn()
    const grouped = vi.fn()
    const diagnostic = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const grid = new RenderDataGrid({
      rows: [{ id: 1 }], columns: [
        { key: 'edit', title: '', type: 'text', width: 120,
          action: { label: 'Edit', invoke: legacy }, actions: [] },
      ],
    })
    layout(grid)
    grid.focusRow(0)
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(legacy).toHaveBeenCalledOnce()
    grid.columns = [{ ...grid.columns[0]!, actions: [{ key: 'new', label: 'View', invoke: grouped }] }]
    layout(grid)
    grid.focusRow(0)
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(grouped).toHaveBeenCalledOnce()
    expect(legacy).toHaveBeenCalledOnce()
    expect(diagnostic).toHaveBeenCalledOnce()
    grid.dispose()
  })

  it('keeps actions read-only and navigates each enabled target without invoking on entry', () => {
    const invoke = vi.fn()
    const blocked = vi.fn()
    const rows = [{ id: 1 }]
    const grid = new RenderDataGrid({
      columns: [{ key: 'ops', title: 'Actions', type: 'text', width: 290, actions: [
        { key: 'first', label: 'First', invoke: blocked },
        { key: 'disabled', label: 'Off', disabled: true, invoke: blocked },
        { key: 'hidden', label: 'Hidden', visible: false, invoke: blocked },
        { key: 'last', label: row => 'Last ' + row.id, invoke },
      ] }], rows, editable: true,
    })
    layout(grid)
    expect(grid.beginEdit(rows[0]!, 'ops')).toBe(false)
    const texts = paintGrid(grid).textCalls.map(call => call.text)
    expect(texts).toContain('Last 1')
    expect(texts).not.toContain('Hidden')
    grid.focusRow(0)
    const press = (key: string) => grid.onKeyDown(new KeyboardEvent('keydown', { key }))
    press('Enter')
    press('ArrowRight')
    press(' ')
    expect(invoke).toHaveBeenCalledWith(rows[0])
    expect(blocked).not.toHaveBeenCalled()
    expect(press('Escape')).toBe(true)
    grid.dispose()
  })

  it('keeps split actions independent and revalidates an open menu before dispatch', () => {
    setPopupTestContext()
    const invoke = vi.fn()
    const primary = vi.fn()
    const rows = [{ id: 1, locked: false }]
    const grid = new RenderDataGrid({
      columns: [{ key: 'ops', title: 'Actions', type: 'text', width: 170, actions: [
        { key: 'edit', kind: 'split', label: 'Edit', invoke: primary,
          items: [{ key: 'reset', label: 'Reset', disabled: row => row.locked, invoke }] },
      ] }], rows,
    })
    layout(grid)
    grid.focusRow(0)
    const press = (key: string, altKey = false) => grid.onKeyDown(new KeyboardEvent('keydown', { key, altKey }))
    press('Enter')
    press('Enter')
    expect(primary).toHaveBeenCalledOnce()
    press('ArrowDown', true)
    expect(PopupManager.instance.hasOpen).toBe(true)
    press('ArrowDown')
    rows[0]!.locked = true
    press('Enter')
    expect(invoke).not.toHaveBeenCalled()
    expect(PopupManager.instance.hasOpen).toBe(false)
    rows[0]!.locked = false
    press('ArrowRight')
    press('Enter')
    press('ArrowDown')
    press('Enter')
    expect(invoke).toHaveBeenCalledWith(rows[0])
    press('Enter')
    expect(PopupManager.instance.hasOpen).toBe(true)
    grid.rows = [{ id: 2, locked: false }]
    expect(PopupManager.instance.hasOpen).toBe(false)
    grid.dispose()
  })

  it('reuses the overflow menu for narrow columns and closes it on scroll', () => {
    setPopupTestContext()
    const invoke = vi.fn()
    const rows = Array.from({ length: 100 }, (_, id) => ({ id }))
    const grid = new RenderDataGrid({
      columns: [{ key: 'ops', title: 'Actions', type: 'text', width: 44, pinned: 'right', actions: [
        { key: 'first', label: 'First command', invoke },
        { key: 'second', label: 'Second command', invoke: vi.fn() },
      ] }], rows,
    })
    layout(grid)
    grid.focusRow(0)
    const press = (key: string) => grid.onKeyDown(new KeyboardEvent('keydown', { key }))
    press('Enter')
    press('Enter')
    expect(PopupManager.instance.hasOpen).toBe(true)
    press('ArrowDown')
    press('Enter')
    expect(invoke).toHaveBeenCalledWith(rows[0])
    press('Enter')
    expect(PopupManager.instance.hasOpen).toBe(true)
    grid.viewport.setScrollY(rows.length, 32)
    expect(PopupManager.instance.hasOpen).toBe(false)
    grid.dispose()
  })

  it('evaluates action labels only for painted rows, even with 10000 records', () => {
    const label = vi.fn(() => 'Edit')
    const grid = new RenderDataGrid({
      columns: [{ key: 'ops', title: 'Actions', type: 'text', width: 160,
        actions: [{ key: 'edit', label, invoke: vi.fn() }] }],
      rows: Array.from({ length: 10000 }, (_, id) => ({ id })), rowHeight: 30, headerHeight: 30,
    })
    layout(grid, 320, 150)
    paintGrid(grid)
    expect(label.mock.calls.length).toBeGreaterThan(0)
    expect(label.mock.calls.length).toBeLessThanOrEqual(6)
    grid.dispose()
  })

  it('only raises a quiet action inside its button bounds', () => {
    const grid = new RenderDataGrid({
      columns: [{ key: 'id', title: 'ID', type: 'number', width: 80 }, {
        key: 'open', title: 'Open', type: 'text', width: 120, align: 'center',
        action: { label: 'Edit', appearance: 'quiet', invoke: vi.fn() },
      }],
      rows: [{ id: 1 }], rowHeight: 40, headerHeight: 30,
    })
    const surface = vi.spyOn(DrawList.prototype, 'fillAndStrokeRect')
    const paintsButton = (x: number) => {
      surface.mockClear()
      grid.onPointerMove({ pointerId: 1, position: { x, y: 50 }, type: 'move' })
      const painted = paintGrid(grid, GraphiteDarkTheme)
      expect(painted.textCalls.find(call => call.text === 'Open')?.align).toBe('center')
      return surface.mock.calls.some(call => call[2] === 96)
    }
    try {
      layout(grid, 240, 110, GraphiteDarkTheme)
      expect(paintsButton(50)).toBe(false)
      expect(paintsButton(82)).toBe(false)
      expect(paintsButton(135)).toBe(true)
      expect(paintsButton(190)).toBe(false)
    } finally {
      surface.mockRestore()
      grid.dispose()
    }
  })

  it('activates the focused action only on explicit keyboard input and respects disabled rows', () => {
    const invoke = vi.fn()
    const rows = [{ id: 1 }, { id: 2 }]
    const grid = new RenderDataGrid({
      columns: [{ key: 'id', type: 'text', title: 'Action', width: 100,
        action: { label: 'Open', invoke, disabled: row => row.id === 2 } }],
      rows, rowHeight: 32, headerHeight: 24,
    })
    layout(grid)
    grid.focusRow(0)
    expect(invoke).not.toHaveBeenCalled()
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(invoke).toHaveBeenCalledWith(rows[0])
    grid.onKeyDown(new KeyboardEvent('keydown', { key: ' ', repeat: true }))
    grid.focusRow(1)
    grid.onKeyDown(new KeyboardEvent('keydown', { key: ' ' }))
    expect(invoke).toHaveBeenCalledOnce()
    grid.dispose()
  })

  it('keeps the selection visible across custom cell fills', () => {
    const grid = createGrid([{ id: 1, name: 'Selected', qty: 2, active: true }])
    const custom = { r: 12, g: 88, b: 42, a: 1 }
    grid.selectionMode = 'range'
    grid.resolveCellStyle = ({ column }) => column.key === 'name' ? { backgroundColor: custom } : null
    layout(grid)
    expect(paintGrid(grid).fillStyles).toContain(colorToCSS(custom))
    expect(grid.selectRange({ startRow: 0, startCol: 0, endRow: 0, endCol: 2 })).toBe(true)
    const fills = paintGrid(grid).fillStyles
    expect(fills).toContain(colorToCSS(deriveGridCellStyle(ImGuiDarkTheme).selectionBg))
    expect(fills).not.toContain(colorToCSS(custom))
    grid.dispose()
  })

  it('paints a selected cell with the theme checkmark and suppresses disabled and high contrast sheen', () => {
    const grid = createGrid([{ id: 1, name: 'Alpha', qty: 2, active: true }])
    const mark = vi.spyOn(DrawList.prototype, 'drawCheckmark')
    const surface = vi.spyOn(DrawList.prototype, 'fillAndStrokeRect')
    try {
      const paint = (theme = GraphiteDarkTheme) => {
        surface.mockClear()
        layout(grid, 320, 120, theme)
        paintGrid(grid, theme)
        return surface.mock.calls.find(call => call[2] === theme.fontSize && call[3] === theme.fontSize)
      }
      expect(paint()?.[8]?.sheen).toBeDefined()
      expect(mark.mock.calls.at(-1)?.[3]).toEqual(GraphiteDarkTheme.textOnAccent)
      expect(paint({ ...GraphiteDarkTheme, contrastMode: 'high' })?.[8]).toEqual({ hairline: true })
      grid.disabled = true
      expect(paint()?.[8]).toEqual({ hairline: true })
    } finally {
      mark.mockRestore()
      surface.mockRestore()
      grid.dispose()
    }
  })

  it('requests an immediate repaint when double-click toggles a checkbox cell', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)
    grid.paint(new PaintContext(createCanvasContext()), grid.offset)

    expect(grid.needsPaint).toBe(false)

    grid.onDoubleClick({ x: 230, y: 30 })

    expect(rows[0]!.active).toBe(false)
    expect(grid.needsPaint).toBe(true)

    grid.dispose()
  })

  it('balances body clip state after painting', () => {
    const grid = createGrid([{ id: 1, name: 'Alpha', qty: 2, active: true }])
    layout(grid)
    const ctx = createCanvasContext()

    grid.paint(new PaintContext(ctx), grid.offset)

    expect(ctx.save).toHaveBeenCalledTimes(vi.mocked(ctx.restore).mock.calls.length)

    grid.dispose()
  })

  it.each([true, false])('follows a focused last row on horizontal overflow only at the bottom=%s', atBottom => {
    const grid = new RenderDataGrid({
      columns: [{ key: 'id', title: 'ID', type: 'number', width: 205 },
        { key: 'name', title: 'Name', type: 'text', width: 170 }],
      rows: Array.from({ length: 40 }, (_, id) => ({ id, name: 'Row ' + id })),
      rowHeight: 30, headerHeight: 30,
    })
    layout(grid, 400, 180)
    grid.viewport.setScrollY(40, 1050)
    grid.onPointerDown({ type: 'down', pointerId: 1, position: { x: 260, y: 170 } })
    grid.onPointerUp({ type: 'up', pointerId: 1, position: { x: 260, y: 170 } })
    if (!atBottom) grid.onWheel({ type: 'wheel', pointerId: 1, position: { x: 260, y: 100 }, deltaX: 0, deltaY: -1 })
    const before = grid.viewport.scrollY
    if (!atBottom) expect(before).toBeLessThan(1050)
    grid.onPointerDown({ type: 'down', pointerId: 1, position: { x: 205, y: 10 } })
    grid.onPointerUp({ type: 'up', pointerId: 1, position: { x: 252, y: 10 } })
    layout(grid, 400, 180)
    expect(grid.viewport.viewHeight).toBe(150 - grid.viewport.scrollbarWidth())
    expect(grid.debugState()).toMatchObject({ focusedRow: 39,
      scrollY: atBottom ? 1050 + grid.viewport.scrollbarWidth() : before })
    grid.dispose()
  })

  it('uses the bottom gutter for rows until the center columns overflow', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 60, pinned: 'left' },
        { key: 'name', title: 'Name', type: 'text', width: 180 },
        { key: 'qty', title: 'Qty', type: 'number', width: 60, pinned: 'right' },
      ],
      rows: [],
      rowHeight: 20, headerHeight: 20, fitRows: 4,
    })
    const viewport = grid.viewport
    const gutter = viewport.scrollbarWidth(ImGuiDarkTheme)
    for (const width of [300, 299, 300]) {
      layout(grid, width + gutter, 140)
      const height = width === 300 ? 120 : 120 - gutter
      expect(viewport.viewWidth).toBe(width)
      expect(viewport.viewHeight).toBe(height)
      expect(viewport.rowHeight).toBe(Math.floor(height / 4))
      expect(viewport.rowAtY(139, { x: 0, y: 0 }, 4)).toBe(width === 300 ? 3 : -1)
    }
    grid.dispose()
  })

  it('preserves automatic horizontal reservation on readback and reuses the overflow result', () => {
    const grid = createGrid([])
    layout(grid, 320, 120)
    const viewport = grid.viewport
    const reserved = viewport.reserveScrollbars
    viewport.reserveScrollbars = reserved
    expect(viewport.viewHeight).toBe(100)
    const measure = vi.spyOn(viewport, 'scrollableContentWidth')
    for (let i = 0; i < 100; i++) expect(viewport.viewHeight).toBe(100)
    expect(measure).not.toHaveBeenCalled()

    layout(grid, 280, 120)
    expect(viewport.viewHeight).toBe(100 - viewport.scrollbarWidth())
    measure.mockClear()
    expect(viewport.viewHeight).toBe(100 - viewport.scrollbarWidth())
    expect(measure).not.toHaveBeenCalled()
    measure.mockRestore()
    grid.dispose()
  })

  it('keeps explicit scrollbar reservation policies for content that fits', () => {
    for (const reserveScrollbars of [true, false]) {
      const grid = new RenderDataGrid<RowData>({
        columns: [{ key: 'id', title: 'ID', type: 'number', width: 60 }],
        rows: [], headerHeight: 20, reserveScrollbars,
      })
      layout(grid, 320, 120)
      const gutter = reserveScrollbars ? grid.viewport.scrollbarWidth() : 0
      expect(grid.viewport.viewWidth).toBe(320 - gutter)
      expect(grid.viewport.viewHeight).toBe(100 - gutter)
      grid.dispose()
    }
  })

  it('paints the horizontal scrollbar below the filter row when it is visible', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
        { id: 2, name: 'Beta', qty: 4, active: false },
      ],
      rowHeight: 20,
      headerHeight: 20,
      filterRowVisible: true,
      filterRowHeight: 24,
    })
    layout(grid, 160, 120)

    const painted = paintGrid(grid)
    const rects = [
      ...vi.mocked(painted.ctx.fillRect).mock.calls,
      ...vi.mocked(painted.ctx.roundRect).mock.calls,
    ].map(call => ({
      x: Number(call[0]),
      y: Number(call[1]),
      w: Number(call[2]),
      h: Number(call[3]),
    }))
    const scrollbarWidth = grid.viewport.scrollbarWidth(ImGuiDarkTheme)
    const expectedTrackY = grid.viewport.headerSectionHeight + grid.viewport.viewHeight + grid.viewport.footerHeight
    const oldTrackY = grid.viewport.headerHeight + grid.viewport.viewHeight + grid.viewport.footerHeight

    expect(rects.some(rect => rect.y === expectedTrackY && rect.h === scrollbarWidth)).toBe(true)
    expect(rects.some(rect => rect.y === oldTrackY && rect.h === scrollbarWidth)).toBe(false)

    grid.dispose()
  })

  it('paints only the virtualized visible item range for large datasets', () => {
    const rows = Array.from({ length: 200 }, (_, index) => ({
      id: index + 1,
      name: `Row ${index + 1}`,
      qty: index,
      active: index % 2 === 0,
    }))
    const grid = createGrid(rows)
    layout(grid, 320, 120)
    grid.viewport.setScrollY(grid.dataModel.visibleItemCount(), 800)

    const readCellSpy = vi.spyOn(grid.painter as any, 'paintReadCell')
    const groupRowSpy = vi.spyOn(grid.painter as any, 'paintGroupRow')

    paintGrid(grid)

    const visibleItemCount = grid.dataModel.visibleItemCount()
    const range = grid.viewport.visibleVirtualRange(visibleItemCount)
    const paintedItemRows = groupRowSpy.mock.calls.length + (readCellSpy.mock.calls.length / grid.columns.length)

    expect(range.startIndex).toBeGreaterThanOrEqual(0)
    expect(paintedItemRows).toBe(range.endIndex - range.startIndex + 1)
    expect(paintedItemRows).toBeLessThan(visibleItemCount / 10)

    grid.dispose()
  })

  it('profiles two-level group toggle and keeps paint work bounded to visible rows', () => {
    const perfColumns: GridColumnDef<RowData & { status: string; lang: string }>[] = [
      { key: 'id', title: 'ID', type: 'number', width: 40, fixed: true, editable: false },
      { key: 'name', title: 'Name', type: 'text', width: 100, fixed: true },
      { key: 'qty', title: 'Qty', type: 'number', width: 80, min: 0, max: 10, decimals: 1 },
      { key: 'active', title: 'Active', type: 'checkbox', width: 60 },
      { key: 'status', title: 'Status', type: 'text', width: 100, sortable: true },
      { key: 'lang', title: 'Lang', type: 'text', width: 100, sortable: true },
    ]
    const rows = createGroupedPerfRows(24, 8, 12)
    const grid = new RenderDataGrid<RowData & { status: string; lang: string }>({
      columns: perfColumns,
      rows,
      groupBy: [
        { key: 'status', order: 'asc' },
        { key: 'lang', order: 'asc' },
      ],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
    })
    layout(grid, 480, 120)

    const ensureVisibleCachesSpy = vi.spyOn(grid.dataModel as any, 'ensureVisibleCaches')
    const readCellSpy = vi.spyOn(grid.painter as any, 'paintReadCell')
    const groupRowSpy = vi.spyOn(grid.painter as any, 'paintGroupRow')
    const pathKey = grid.dataModel.visibleItems().find(item => item.kind === 'group' && item.depth === 0)?.pathKey

    expect(pathKey).toBeTruthy()

    const toggleStart = performance.now()
    expect(grid.stateController.toggleGroup(pathKey!)).toBe(true)
    const toggleDurationMs = performance.now() - toggleStart

    const paintStart = performance.now()
    paintGrid(grid)
    const paintDurationMs = performance.now() - paintStart

    const visibleItemCount = grid.dataModel.visibleItemCount()
    const range = grid.viewport.visibleVirtualRange(visibleItemCount)
    const paintedItemRows = groupRowSpy.mock.calls.length + (readCellSpy.mock.calls.length / perfColumns.length)

    console.info('grid-toggle-profile', JSON.stringify({
      rowCount: rows.length,
      visibleItemCount,
      virtualRange: range,
      paintedItemRows,
      ensureVisibleCachesCalls: ensureVisibleCachesSpy.mock.calls.length,
      toggleDurationMs: Number(toggleDurationMs.toFixed(3)),
      paintDurationMs: Number(paintDurationMs.toFixed(3)),
    }))

    expect(paintedItemRows).toBe(range.endIndex - range.startIndex + 1)
    expect(paintedItemRows).toBeLessThan(visibleItemCount / 20)
    expect(ensureVisibleCachesSpy.mock.calls.length).toBeGreaterThan(0)

    grid.dispose()
  })


  it('uses getCellDisplayText for supported body cells and popup edit labels', () => {
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [
        { key: 'name', title: 'Name', type: 'text', width: 100 },
        { key: 'qty', title: 'Qty', type: 'number', width: 80 },
        {
          key: 'status',
          title: 'Status',
          type: 'select',
          width: 100,
          options: [{ value: 'open', label: 'Open' }],
        },
        {
          key: 'owner',
          title: 'Owner',
          type: 'select-grid',
          width: 120,
          columns: [{ key: 'id', title: 'ID', width: 80 }, { key: 'name', title: 'Name', width: 100 }],
          rows: [{ id: 'u1', name: 'Alice' }],
          valueKey: 'id',
          labelKey: 'name',
        },
        { key: 'due', title: 'Due', type: 'date', width: 120 },
        {
          key: 'label',
          title: 'Label',
          type: 'custom',
          width: 100,
          render: value => `raw:${String(value)}`,
        },
      ],
      rows: [{
        name: 'Alpha',
        qty: 2,
        status: 'open',
        owner: 'u1',
        due: '2026-04-22',
        label: 'VIP',
      }],
      rowHeight: 20,
      headerHeight: 20,
      cellTextOverflow: 'clip',
      editable: true,
      getCellDisplayText: ({ column, defaultDisplayText }) => `${column.key}:${defaultDisplayText}`,
    })
    layout(grid, 760, 80)
    setPopupTestContext()

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 2))).toBe(true)

    const painted = paintGrid(grid)
    const texts = painted.textCalls.map(call => call.text)

    expect(texts).toContain('name:Alpha')
    expect(texts).toContain('qty:2')
    expect(texts).toContain('status:Open')
    expect(texts).toContain('owner:Alice')
    expect(texts).toContain('due:2026-04-22')
    expect(texts).toContain('label:raw:VIP')

    grid.dispose()
  })

  it('falls back to default display text when getCellDisplayText returns undefined', () => {
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 120 }],
      rows: [{ name: 'Alpha' }],
      rowHeight: 20,
      headerHeight: 20,
      getCellDisplayText: () => undefined,
    })
    layout(grid, 200, 80)

    const painted = paintGrid(grid)

    expect(painted.textCalls.map(call => call.text)).toContain('Alpha')

    grid.dispose()
  })

  it('ellipsizes overflowing read-only cell text by default', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 56 }],
      rows: [{ id: 1, name: 'Alphabet', qty: 1, active: true }],
      rowHeight: 20,
      headerHeight: 20,
    })

    layout(grid, 100, 60)
    const painted = paintGrid(grid)

    expect(painted.textCalls.map(call => call.text)).toContain('Al...')
    expect(painted.textCalls.some(call => call.text === 'Alphabet')).toBe(false)
    grid.dispose()
  })

  it('ellipsizes overflowing header text', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'name', title: 'Alphabet', type: 'text', width: 56 }],
      rows: [],
      rowHeight: 20,
      headerHeight: 20,
    })

    layout(grid, 100, 40)
    const painted = paintGrid(grid)

    expect(painted.textCalls.map(call => call.text)).toContain('Alp...')
    expect(painted.textCalls.some(call => call.text === 'Alphabet')).toBe(false)
    grid.dispose()
  })

  it('ellipsizes overflowing filter row text', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 56, filterable: true }],
      rows: [],
      rowHeight: 20,
      headerHeight: 20,
      filterRowVisible: true,
      filterRowHeight: 24,
    })
    grid.setFilterValue('name', 'Alphabet')

    layout(grid, 100, 60)
    const painted = paintGrid(grid)

    expect(painted.textCalls.some(call => call.text === 'A...')).toBe(true)
    expect(painted.textCalls.some(call => call.text === 'Alphabet')).toBe(false)
    grid.dispose()
  })

  it('keeps clipped read-only cell text when Grid overflow is configured as clip', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 56 }],
      rows: [{ id: 1, name: 'Alphabet', qty: 1, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      cellTextOverflow: 'clip',
    })

    layout(grid, 100, 60)
    const painted = paintGrid(grid)

    expect(painted.textCalls.some(call => call.text === 'Alphabet')).toBe(true)
    expect(painted.textCalls.some(call => call.text === 'Al...')).toBe(false)
    grid.dispose()
  })

  it('lets column overflow override the Grid overflow behavior', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 56, cellTextOverflow: 'ellipsis' }],
      rows: [{ id: 1, name: 'Alphabet', qty: 1, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      cellTextOverflow: 'clip',
    })

    layout(grid, 100, 60)
    const painted = paintGrid(grid)

    expect(painted.textCalls.some(call => call.text === 'Al...')).toBe(true)
    grid.dispose()
  })

  it('preserves the numeric summary and exposes its full label on hover', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'qty', title: 'Qty', type: 'number', width: 64 }],
      rows: [{ id: 1, name: 'Alpha', qty: 12, active: true }],
      summary: [{ key: 'qty', aggregate: 'sum', label: 'Total quantity' }],
    })
    layout(grid, 100, 120)
    expect(paintGrid(grid).textCalls.filter(call => call.text === '12')).toHaveLength(2)
    const y = grid.viewport.headerSectionHeight + grid.viewport.viewHeight + 3
    grid.onPointerMove({ type: 'move', pointerId: 0, position: { x: 12, y } })
    expect(grid.tooltip).toBe('Total quantity: 12')
    grid.dispose()
  })

  it('ellipsizes overflowing summary footer text', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'qty', title: 'Qty', type: 'number', width: 64 }],
      rows: [{ id: 1, name: 'Alpha', qty: 12, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      summary: [{
        key: 'qty',
        aggregate: 'sum',
        formatter: () => 'Summary total value',
      }],
    })

    layout(grid, 100, 90)
    const painted = paintGrid(grid)

    expect(painted.textCalls.some(call => call.text === 'Sum...')).toBe(true)
    expect(painted.textCalls.some(call => call.text === 'Summary total value')).toBe(false)
    grid.dispose()
  })

  it('exposes full body cell text as tooltip only when the cell text overflows', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'name', title: 'Name', type: 'text', width: 56 },
        { key: 'qty', title: 'Qty', type: 'number', width: 120 },
      ],
      rows: [{ id: 1, name: 'Alphabet', qty: 1, active: true }],
      rowHeight: 20,
      headerHeight: 20,
    })

    layout(grid, 220, 60)

    grid.onPointerMove({ pointerId: 0, position: { x: 10, y: 30 }, type: 'move' })
    expect(grid.tooltip).toBe('Alphabet')

    grid.onPointerMove({ pointerId: 0, position: { x: 80, y: 30 }, type: 'move' })
    expect(grid.tooltip).toBeUndefined()

    grid.onPointerLeave({ pointerId: 0, position: { x: 240, y: 30 }, type: 'move' })
    expect(grid.tooltip).toBeUndefined()
    grid.dispose()
  })

  it('reserves the leading symbol when detecting a clipped label', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'name', title: 'Name', type: 'text', widthMode: 'fixed', width: 85 }],
      rows: [{ id: 1, name: 'Alphabet', qty: 1, active: true }],
      rowHeight: 30, headerHeight: 24,
    })
    try {
      layout(grid, 220, 90)
      const event = { pointerId: 0, position: { x: 10, y: 36 }, type: 'move' as const }
      grid.onPointerMove(event)
      expect(grid.tooltip).toBeUndefined()
      grid.resolveCellStyle = () => ({ content: { kind: 'symbol', glyph: '*' } })
      grid.onPointerMove(event)
      expect(grid.tooltip).toBe('Alphabet')
    } finally { grid.dispose() }
  })

  it('shows merged anchor text and the edit reason together when the text overflows', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const rows = [
      { id: 1, name: 'Alphabet', qty: 1, active: true },
      { id: 2, name: 'Alphabet', qty: 2, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 56, mergeRows: true }],
      rows, editable: true, rowHeight: 20, headerHeight: 20,
    })
    layout(grid, 100, 80)

    grid.onPointerMove({ pointerId: 0, position: { x: 10, y: 50 }, type: 'move' })
    expect(grid.tooltip).toBe('Alphabet\n合并区域不可直接编辑')

    grid.columns = [{ key: 'name', title: 'Name', type: 'text', width: 160, mergeRows: true }]
    layout(grid, 180, 80)
    grid.onPointerMove({ pointerId: 0, position: { x: 10, y: 50 }, type: 'move' })
    expect(grid.tooltip).toBe('合并区域不可直接编辑')
    grid.dispose()
  })

  it('does not expose overflow tooltips for checkbox cells', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(() => 1000)
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'active', title: 'Active', type: 'checkbox', width: 40 }],
      rows: [{ id: 1, name: 'Alpha', qty: 1, active: true }],
      rowHeight: 20,
      headerHeight: 20,
    })

    layout(grid, 100, 60)
    grid.onPointerMove({ pointerId: 0, position: { x: 10, y: 30 }, type: 'move' })

    expect(grid.tooltip).toBeUndefined()
    grid.dispose()
  })

  it('uses getGroupDisplayText for grouped row labels', () => {
    const getGroupDisplayText = vi.fn(({ groupValueText, childCount, defaultDisplayText }) =>
      `${groupValueText} · ${childCount} rows · ${defaultDisplayText}`
    )
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        key: 'status',
        title: 'Status',
        type: 'select',
        width: 120,
        options: [
          { value: 'open', label: 'Open' },
          { value: 'closed', label: 'Closed' },
        ],
      }],
      rows: [
        { status: 'open' },
        { status: 'open' },
        { status: 'closed' },
      ],
      groupBy: [{ key: 'status', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
      getGroupDisplayText,
    })
    layout(grid, 360, 120)

    const painted = paintGrid(grid)
    const texts = painted.textCalls.map(call => call.text)

    expect(texts).toContain('Open · 2 rows · Status: Open (2)')
    expect(getGroupDisplayText).toHaveBeenCalledWith(expect.objectContaining({
      groupKey: 'status',
      groupValue: 'open',
      groupValueText: 'Open',
      childCount: 2,
      depth: 0,
      expanded: true,
      defaultDisplayText: 'Status: Open (2)',
    }))

    grid.dispose()
  })

  it('uses canonical time precision for edit drafts, text filters, and group labels', () => {
    interface TimeRow {
      id: number
      at: string
    }
    const rows: TimeRow[] = [
      { id: 1, at: '08:30:45' },
      { id: 2, at: '08:30' },
      { id: 3, at: '08:31:00' },
    ]
    const grid = new RenderDataGrid<TimeRow>({
      columns: [{
        key: 'at',
        title: 'At',
        type: 'time',
        precision: 'minute',
        width: 140,
        editable: true,
        filterable: true,
      }],
      rows,
      editable: true,
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 360, 120)

    expect(grid.beginEdit(0, 'at')).toBe(true)
    expect(grid.editingCell?.text).toBe('08:30')
    grid.cancelEdit()

    grid.setFilterValue('at', '45')
    expect(grid.getVisibleRows()).toEqual([])
    grid.setFilterValue('at', '08:30')
    expect(grid.getVisibleRows()).toEqual([rows[0], rows[1]])
    grid.setFilterValue('at', '')

    grid.setQuickFilter('45')
    expect(grid.getVisibleRows()).toEqual([])
    grid.setQuickFilter('08:30')
    expect(grid.getVisibleRows()).toEqual([rows[0], rows[1]])
    grid.setQuickFilter('')

    grid.groupBy = [{ key: 'at', order: 'asc' }]
    layout(grid, 360, 120)
    const texts = paintGrid(grid).textCalls.map(call => call.text)
    expect(texts).toContain('At: 08:30 (2)')
    expect(texts).not.toContain('At: 08:30:45 (2)')

    grid.dispose()
  })

  it('ellipsizes overflowing group row labels', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{ key: 'status', title: 'Status', type: 'text', width: 80 }],
      rows: [{ status: 'open' }],
      groupBy: [{ key: 'status', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
      getGroupDisplayText: () => 'Alphabet',
    })

    layout(grid, 80, 40)
    const painted = paintGrid(grid)

    expect(painted.textCalls.map(call => call.text)).toContain('A...')
    expect(painted.textCalls.some(call => call.text === 'Alphabet')).toBe(false)
    grid.dispose()
  })

  it('falls back to default group display text when getGroupDisplayText returns undefined', () => {
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{ key: 'active', title: 'Active', type: 'checkbox', width: 90 }],
      rows: [
        { active: true },
        { active: true },
      ],
      groupBy: [{ key: 'active', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
      getGroupDisplayText: () => undefined,
    })
    layout(grid, 180, 80)

    const painted = paintGrid(grid)

    expect(painted.textCalls.map(call => call.text)).toContain('Active: true (2)')

    grid.dispose()
  })

  it('applies resolveRowStyle to row background text border and fonts', () => {
    const backgroundColor = { r: 12, g: 34, b: 56, a: 1 }
    const textColor = { r: 90, g: 140, b: 220, a: 1 }
    const borderColor = { r: 210, g: 80, b: 40, a: 1 }
    const grid = createGrid([{ id: 1, name: 'Alpha', qty: 2, active: true }])
    grid.resolveRowStyle = () => ({
      backgroundColor,
      textColor,
      borderColor,
      fontSize: 21,
      fontFamily: 'RowFont',
    })
    layout(grid)
    grid.setSelectedRows([0])
    grid.interaction.focusedItemIndex = grid.dataModel.visibleItemIndexForVisibleRow(0)

    const painted = paintGrid(grid)
    const rowText = painted.textCalls.find(call => call.text === 'Alpha')

    expect(painted.fillStyles).toContain(colorToCSS(backgroundColor))
    expect(painted.strokeStyles).toContain(colorToCSS(borderColor))
    expect(painted.textStyles).toContain(colorToCSS(textColor))
    expect(rowText?.font).toBe('21px RowFont')

    grid.dispose()
  })

  it('applies resolveCellStyle after resolveRowStyle and honors cell alignment', () => {
    const rowBackground = { r: 20, g: 30, b: 40, a: 1 }
    const rowText = { r: 200, g: 80, b: 40, a: 1 }
    const rowBorder = { r: 180, g: 90, b: 30, a: 1 }
    const cellBackground = { r: 30, g: 100, b: 160, a: 1 }
    const cellText = { r: 240, g: 250, b: 120, a: 1 }
    const cellBorder = { r: 80, g: 220, b: 160, a: 1 }
    const grid = createGrid([{ id: 1, name: 'Alpha', qty: 2, active: true }])
    grid.resolveRowStyle = () => ({
      backgroundColor: rowBackground,
      textColor: rowText,
      borderColor: rowBorder,
      fontSize: 17,
      fontFamily: 'RowFont',
    })
    grid.resolveCellStyle = ({ column }) => column.key === 'name'
      ? {
          backgroundColor: cellBackground,
          textColor: cellText,
          borderColor: cellBorder,
          fontSize: 19,
          fontFamily: 'CellFont',
          align: 'center',
        }
      : null
    layout(grid)

    const painted = paintGrid(grid)
    const nameCall = painted.textCalls.find(call => call.text === 'Alpha')

    expect(painted.fillStyles).toContain(colorToCSS(rowBackground))
    expect(painted.fillStyles).toContain(colorToCSS(cellBackground))
    expect(painted.strokeStyles).toContain(colorToCSS(rowBorder))
    expect(painted.strokeStyles).toContain(colorToCSS(cellBorder))
    expect(nameCall?.color).toBe(colorToCSS(cellText))
    expect(nameCall?.font).toBe('19px CellFont')
    expect(nameCall?.align).toBe('center')

    grid.dispose()
  })

  it('lets resolveCellStyle override legacy custom renderColor', () => {
    const legacyColor = { r: 30, g: 220, b: 90, a: 1 }
    const overrideColor = { r: 250, g: 180, b: 40, a: 1 }
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        key: 'label',
        title: 'Label',
        type: 'custom',
        width: 120,
        render: value => String(value),
        renderColor: () => legacyColor,
      }],
      rows: [{ label: 'VIP' }],
      rowHeight: 20,
      headerHeight: 20,
      resolveCellStyle: () => ({ textColor: overrideColor }),
    })
    layout(grid, 200, 80)

    const painted = paintGrid(grid)
    const valueCall = painted.textCalls.find(call => call.text === 'VIP')

    expect(valueCall?.color).toBe(colorToCSS(overrideColor))

    grid.dispose()
  })

  it('keeps sort and filter semantics based on raw values when display text is customized', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'name', title: 'Name', type: 'text', width: 120, sortable: true, filterable: true },
        { key: 'qty', title: 'Qty', type: 'number', width: 80 },
      ],
      rows: [
        { id: 1, name: 'Beta', qty: 2, active: true },
        { id: 2, name: 'Alpha', qty: 4, active: false },
      ],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      getCellDisplayText: ({ column }) => column.key === 'name' ? 'ZZZ' : undefined,
    })
    layout(grid, 240, 100)

    grid.sortState = { key: 'name', order: 'asc' }
    expect(visibleNames(grid)).toEqual(['Alpha', 'Beta'])

    grid.setFilterValue('name', 'alp')
    expect(visibleNames(grid)).toEqual(['Alpha'])

    grid.dispose()
  })

  it('invokes presentation hooks only for visible virtualized cells', () => {
    const wideColumns = Array.from({ length: 12 }, (_, index) => ({
      key: `c${index}`,
      title: `C${index}`,
      type: 'text' as const,
      width: 80,
    }))
    const rows = Array.from({ length: 200 }, (_, rowIndex) => Object.fromEntries(
      wideColumns.map((column, columnIndex) => [column.key, `R${rowIndex}C${columnIndex}`]),
    ))
    const getCellDisplayText = vi.fn(({ defaultDisplayText }) => defaultDisplayText)
    const resolveRowStyle = vi.fn(() => null)
    const resolveCellStyle = vi.fn(() => null)
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: wideColumns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      getCellDisplayText,
      resolveRowStyle,
      resolveCellStyle,
    })
    layout(grid, 240, 120)
    grid.viewport.setScrollX(grid.columns, 240)
    grid.viewport.setScrollY(grid.dataModel.visibleItemCount(), 800)

    paintGrid(grid)

    const range = grid.viewport.visibleVirtualRange(grid.dataModel.visibleItemCount())
    const visibleItemCount = range.endIndex - range.startIndex + 1
    const visibleColumnCount = grid.columns.reduce((count, _column, index) => {
      const columnX = grid.viewport.cellX(grid.columns, grid.offset.x, index)
      const region = grid.viewport.columnRegion(grid.columns, index, grid.offset.x)
      const columnWidth = grid.viewport.colWidths[index] ?? 0
      return count + (region.w > 0 && columnX + columnWidth > region.x && columnX < region.x + region.w ? 1 : 0)
    }, 0)

    expect(resolveRowStyle).toHaveBeenCalledTimes(visibleItemCount)
    expect(getCellDisplayText).toHaveBeenCalledTimes(visibleItemCount * visibleColumnCount)
    expect(resolveCellStyle).toHaveBeenCalledTimes(visibleItemCount * visibleColumnCount)

    grid.dispose()
  })

  it('keeps edit text measurement aligned with resolved edit fonts', () => {
    const measureWidth = vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = createGrid([{ id: 1, name: 'Alpha', qty: 2, active: true }])
    grid.resolveCellStyle = ({ column, editing }) => column.key === 'name' && editing
      ? { fontSize: 22, fontFamily: 'EditFont' }
      : null
    layout(grid)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)
    grid.editing.input.setSelection(5, 5, { cursorPos: 5, syncComposer: false })
    measureWidth.mockClear()

    grid.editing.refreshOverlayPosition()
    const painted = paintGrid(grid)
    const textCall = painted.textCalls.find(call => call.text === 'Alpha')

    expect(measureWidth).toHaveBeenCalledWith('Alpha', 22, 'EditFont')
    expect(textCall?.font).toBe('22px EditFont')

    grid.dispose()
  })

  it('keeps right-aligned number text right-aligned inside the editing area', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [{ qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [{ key: 'qty', title: 'Qty', type: 'number', width: 80, align: 'right' }],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 120, 80)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const painted = paintGrid(grid)
    const textCall = painted.textCalls.find(call => call.text === '2')
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const tokens = deriveGridCellStyle(ImGuiDarkTheme)

    expect(textCall).toBeDefined()
    expect(textCall!.x + 8).toBe(
      rect.x + rect.w - tokens.paddingH - tokens.numberStepper.width,
    )

    grid.dispose()
  })

  it('keeps IME composition text aligned with the DataGrid editing caret', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')
    const rows = [{ qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [{ key: 'qty', title: 'Qty', type: 'number', width: 80, align: 'right' }],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 120, 80)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const ta = inputElement()
    ta.dispatchEvent(new CompositionEvent('compositionstart'))
    ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: '中' }))

    const painted = paintGrid(grid)
    const valueCall = painted.textCalls.find(call => call.text === '2')
    const compositionCall = painted.textCalls.find(call => call.text === '中')
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const tokens = deriveGridCellStyle(ImGuiDarkTheme)
    const right = rect.x + rect.w - tokens.paddingH - tokens.numberStepper.width

    expect(valueCall).toBeUndefined()
    expect(compositionCall).toBeDefined()
    expect(compositionCall!.x + 8).toBe(right)
    expect(updatePosition).toHaveBeenLastCalledWith(right, rect.y + tokens.paddingH + 5)

    grid.dispose()
  })

  it('refreshes the active text editor when resolveRowStyle changes at runtime', () => {
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation((text, fontSize = 0) => text.length * fontSize)
    const grid = createGrid([{ id: 1, name: 'LongEditableValue', qty: 2, active: true }])
    layout(grid)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)
    grid.editing.input.setSelection(17, 17, { cursorPos: 17, syncComposer: false })
    updatePosition.mockClear()

    grid.resolveRowStyle = ({ editing }) => editing ? { fontSize: 24, fontFamily: 'EditFont' } : null

    expect(grid.editing.input.scrollX).toBeGreaterThan(0)
    expect(updatePosition).toHaveBeenCalled()

    grid.dispose()
  })

  it('refreshes the active text editor when resolveCellStyle changes at runtime', () => {
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation((text, fontSize = 0) => text.length * fontSize)
    const grid = createGrid([{ id: 1, name: 'LongEditableValue', qty: 2, active: true }])
    layout(grid)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)
    grid.editing.input.setSelection(17, 17, { cursorPos: 17, syncComposer: false })
    updatePosition.mockClear()

    grid.resolveCellStyle = ({ column, editing }) => column.key === 'name' && editing
      ? { fontSize: 24, fontFamily: 'EditFont' }
      : null

    expect(grid.editing.input.scrollX).toBeGreaterThan(0)
    expect(updatePosition).toHaveBeenCalled()

    grid.dispose()
  })

  it('commits text edits from InputComposer', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const onCellChange = vi.fn()
    const grid = createGrid(rows, onCellChange)
    layout(grid)

    grid.onPointerDown({ pointerId: 0, position: { x: 50, y: 30 }, type: 'down' })
    grid.onDoubleClick({ x: 50, y: 30 })
    const ta = inputElement()
    ta.value = 'Gamma'
    ta.dispatchEvent(new Event('input'))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

    expect(rows[0]!.name).toBe('Gamma')
    expect(onCellChange).toHaveBeenCalledWith(rows[0], 'name', 'Gamma')
    expect(grid.debugState().edit).toBe(null)
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 1 })
    expect(FocusManager.instance.current).toBe(grid)
    expect(InputComposer.instance.hasSession).toBe(false)

    grid.dispose()
  })

  it('positions grid edit composer in logical pixels when devicePixelRatio is greater than 1', () => {
    vi.stubGlobal('devicePixelRatio', 2)
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')
    const style = deriveGridCellStyle(ImGuiDarkTheme)

    grid.offset = { x: 20, y: 30 }
    layout(grid)
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    const rect = grid.editingGeometry.cellGlobalRect(0, 1) as { x: number; y: number }
    expect(updatePosition).toHaveBeenLastCalledWith(
      rect.x + style.paddingH + 'Alpha'.length * 8,
      rect.y + style.paddingH + 5,
    )

    grid.dispose()
  })

  it('keeps the edit caret visible in a wide scrollable cell beside a fixed column', () => {
    const name = 'A very long editable name that exceeds the visible cell fragment'
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 60, fixed: true, editable: false },
        { key: 'name', title: 'Name', type: 'text', width: 480 },
        { key: 'qty', title: 'Qty', type: 'number', width: 80 },
      ],
      rows: [{ id: 1, name, qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')
    const style = deriveGridCellStyle(ImGuiDarkTheme)
    layout(grid, 300)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    const fullRect = grid.editingGeometry.cellGlobalRect(0, 1)
    const visibleRect = grid.editingGeometry.cellVisibleGlobalRect(0, 1)
    const textX = fullRect.x + style.paddingH - grid.editing.input.scrollX
    const caretX = textX + name.length * 8

    expect(fullRect.w).toBeGreaterThan(visibleRect.w)
    expect(grid.editing.input.scrollX).toBeGreaterThan(0)
    expect(caretX).toBeGreaterThanOrEqual(visibleRect.x + style.paddingH)
    expect(caretX).toBeLessThanOrEqual(visibleRect.x + visibleRect.w - style.paddingH)
    expect(updatePosition).toHaveBeenLastCalledWith(caretX, fullRect.y + style.paddingH + 5)

    const painted = paintGrid(grid)
    expect(painted.textCalls).toContainEqual(expect.objectContaining({ text: name, x: textX }))

    grid.dispose()
  })

  it('reveals the edit caret when an oversized cell starts before the visible scroll region', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 60, fixed: true, editable: false },
        { key: 'name', title: 'Name', type: 'text', width: 480 },
        { key: 'qty', title: 'Qty', type: 'number', width: 1000 },
      ],
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')
    const style = deriveGridCellStyle(ImGuiDarkTheme)
    layout(grid, 300)
    grid.viewport.setScrollX(grid.columns, 475)
    const beforeScrollX = grid.debugState().scrollX

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    const fullRect = grid.editingGeometry.cellGlobalRect(0, 1)
    const visibleRect = grid.editingGeometry.cellVisibleGlobalRect(0, 1)
    const caretX = fullRect.x + style.paddingH + 'Alpha'.length * 8 - grid.editing.input.scrollX

    expect(beforeScrollX).toBeGreaterThan(0)
    expect(grid.debugState().scrollX).toBeLessThan(beforeScrollX)
    expect(caretX).toBeGreaterThanOrEqual(visibleRect.x + style.paddingH)
    expect(caretX).toBeLessThanOrEqual(visibleRect.x + visibleRect.w - style.paddingH)
    expect(updatePosition).toHaveBeenLastCalledWith(caretX, fullRect.y + style.paddingH + 5)

    grid.dispose()
  })

  it('keeps a newly typed long value visible inside the clipped edit viewport', () => {
    const typedName = 'WideName'.repeat(30)
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 60, fixed: true, editable: false },
        { key: 'name', title: 'Name', type: 'text', width: 480 },
        { key: 'qty', title: 'Qty', type: 'number', width: 80 },
      ],
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    const style = deriveGridCellStyle(ImGuiDarkTheme)
    layout(grid, 300)
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    const ta = inputElement()
    ta.value = typedName
    ta.selectionStart = typedName.length
    ta.selectionEnd = typedName.length
    ta.dispatchEvent(new Event('input'))

    const fullRect = grid.editingGeometry.cellGlobalRect(0, 1)
    const visibleRect = grid.editingGeometry.cellVisibleGlobalRect(0, 1)
    const caretX = fullRect.x + style.paddingH + typedName.length * 8 - grid.editing.input.scrollX

    expect(grid.editing.input.scrollX).toBeGreaterThan(0)
    expect(caretX).toBeGreaterThanOrEqual(visibleRect.x + style.paddingH)
    expect(caretX).toBeLessThanOrEqual(visibleRect.x + visibleRect.w - style.paddingH)

    grid.dispose()
  })

  it('revalidates the edit caret after horizontal scrolling changes the visible cell fragment', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 60, fixed: true, editable: false },
        { key: 'name', title: 'Name', type: 'text', width: 480 },
        { key: 'qty', title: 'Qty', type: 'number', width: 80 },
      ],
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    const style = deriveGridCellStyle(ImGuiDarkTheme)
    layout(grid, 300)
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    grid.viewport.setScrollX(grid.columns, 300)
    grid.editingGeometry.syncEditingViewportState()

    const correctedScrollX = grid.debugState().scrollX
    const fullRect = grid.editingGeometry.cellGlobalRect(0, 1)
    const visibleRect = grid.editingGeometry.cellVisibleGlobalRect(0, 1)
    const caretX = fullRect.x + style.paddingH + 'Alpha'.length * 8 - grid.editing.input.scrollX

    expect(correctedScrollX).toBeLessThan(300)
    expect(caretX).toBeGreaterThanOrEqual(visibleRect.x + style.paddingH)
    expect(caretX).toBeLessThanOrEqual(visibleRect.x + visibleRect.w - style.paddingH)

    grid.editingGeometry.syncEditingViewportState()
    expect(grid.debugState().scrollX).toBe(correctedScrollX)

    grid.dispose()
  })

  it('reveals the start of an oversized editor when the caret moves home after scrolling', () => {
    const name = 'A long editable name used to move the caret between both ends'
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 60, fixed: true, editable: false },
        { key: 'name', title: 'Name', type: 'text', width: 480 },
        { key: 'qty', title: 'Qty', type: 'number', width: 80 },
      ],
      rows: [{ id: 1, name, qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    const style = deriveGridCellStyle(ImGuiDarkTheme)
    layout(grid, 300)
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    grid.viewport.setScrollX(grid.columns, 300)
    grid.editing.input.setSelection(0, 0, { cursorPos: 0, syncComposer: false })
    grid.editing.refreshActiveTextPresentation()

    const fullRect = grid.editingGeometry.cellGlobalRect(0, 1)
    const visibleRect = grid.editingGeometry.cellVisibleGlobalRect(0, 1)
    const caretX = fullRect.x + style.paddingH - grid.editing.input.scrollX

    expect(grid.editing.input.scrollX).toBe(0)
    expect(caretX).toBeGreaterThanOrEqual(visibleRect.x + style.paddingH)
    expect(caretX).toBeLessThanOrEqual(visibleRect.x + visibleRect.w - style.paddingH)

    grid.dispose()
  })

  it('reveals a later edit cell when its start caret is completely outside the right viewport edge', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 60, fixed: true, editable: false },
        { key: 'name', title: 'Name', type: 'text', width: 480 },
        { key: 'qty', title: 'Qty', type: 'number', width: 80 },
        { key: 'active', title: 'Active', type: 'checkbox', width: 80 },
      ],
      rows: [{ id: 1, name: 'Alpha', qty: 9000, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    const style = deriveGridCellStyle(ImGuiDarkTheme)
    layout(grid, 300)
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 2))).toBe(true)
    grid.editing.input.setSelection(0, 0, { cursorPos: 0, syncComposer: false })

    grid.viewport.setScrollX(grid.columns, 0)
    const hiddenRect = grid.editingGeometry.cellVisibleGlobalRect(0, 2)
    expect(hiddenRect.w).toBe(0)
    grid.editingGeometry.syncEditingViewportState()

    const fullRect = grid.editingGeometry.cellGlobalRect(0, 2)
    const visibleRect = grid.editingGeometry.cellVisibleGlobalRect(0, 2)
    const caretX = fullRect.x + style.paddingH - grid.editing.input.scrollX

    expect(grid.debugState().scrollX).toBeGreaterThan(0)
    expect(caretX).toBeGreaterThanOrEqual(visibleRect.x)
    expect(caretX).toBeLessThan(visibleRect.x + visibleRect.w)

    const correctedScrollX = grid.debugState().scrollX
    grid.editingGeometry.syncEditingViewportState()
    expect(grid.debugState().scrollX).toBe(correctedScrollX)

    grid.dispose()
  })

  it('does not over-scroll a later number editor when its start caret remains in a narrow visible sliver', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 60, fixed: true, editable: false },
        { key: 'name', title: 'Name', type: 'text', width: 480 },
        { key: 'qty', title: 'Qty', type: 'number', width: 80 },
        { key: 'active', title: 'Active', type: 'checkbox', width: 80 },
      ],
      rows: [{ id: 1, name: 'Alpha', qty: 9000, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    const style = deriveGridCellStyle(ImGuiDarkTheme)
    layout(grid, 300)
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 2))).toBe(true)
    grid.editing.input.setSelection(0, 0, { cursorPos: 0, syncComposer: false })

    const scrollableRight = grid.viewport.scrollableViewWidth(grid.columns)
    const qtyStart = grid.viewport.colX(2) - grid.viewport.fixedContentWidth(grid.columns)
    grid.viewport.setScrollX(grid.columns, qtyStart - scrollableRight + 20)
    const beforeScrollX = grid.debugState().scrollX
    const narrowRect = grid.editingGeometry.cellVisibleGlobalRect(0, 2)
    expect(narrowRect.w).toBe(20)
    grid.editingGeometry.syncEditingViewportState()

    const fullRect = grid.editingGeometry.cellGlobalRect(0, 2)
    const visibleRect = grid.editingGeometry.cellVisibleGlobalRect(0, 2)
    const caretX = fullRect.x + style.paddingH - grid.editing.input.scrollX

    expect(grid.debugState().scrollX).toBe(beforeScrollX)
    expect(caretX).toBeGreaterThanOrEqual(visibleRect.x)
    expect(caretX).toBeLessThan(visibleRect.x + visibleRect.w)

    grid.dispose()
  })

  it('recalculates text scrolling when the editing viewport becomes narrower', () => {
    const name = 'A very long editable name that remains active while the grid becomes narrower'
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 60, fixed: true, editable: false },
        { key: 'name', title: 'Name', type: 'text', width: 480 },
        { key: 'qty', title: 'Qty', type: 'number', width: 80 },
      ],
      rows: [{ id: 1, name, qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')
    const style = deriveGridCellStyle(ImGuiDarkTheme)
    layout(grid, 300)
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)
    const beforeInputScrollX = grid.editing.input.scrollX

    layout(grid, 200)

    const fullRect = grid.editingGeometry.cellGlobalRect(0, 1)
    const visibleRect = grid.editingGeometry.cellVisibleGlobalRect(0, 1)
    const caretX = fullRect.x + style.paddingH + name.length * 8 - grid.editing.input.scrollX

    expect(grid.editing.input.scrollX).toBeGreaterThan(beforeInputScrollX)
    expect(caretX).toBeGreaterThanOrEqual(visibleRect.x + style.paddingH)
    expect(caretX).toBeLessThanOrEqual(visibleRect.x + visibleRect.w - style.paddingH)
    expect(updatePosition).toHaveBeenLastCalledWith(caretX, fullRect.y + style.paddingH + 5)

    grid.dispose()
  })

  it('syncs initial edit selection to InputComposer when editing starts', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    const ta = inputElement()
    expect(ta.value).toBe('Alpha')
    expect(ta.selectionStart).toBe(0)
    expect(ta.selectionEnd).toBe('Alpha'.length)

    grid.dispose()
  })

  it('keeps text selection dragging active when the pointer briefly leaves the grid', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)
    const rect = grid.editingGeometry.cellGlobalRect(0, 1)
    const pointer = { x: rect.x + 20, y: rect.y + rect.h / 2 }

    grid.onPointerDown({ pointerId: 1, position: pointer, type: 'down' })
    expect(grid.editing.state?.dragging).toBe(true)

    grid.onPointerLeave({ pointerId: 1, position: { x: rect.x + rect.w + 10, y: pointer.y }, type: 'move' })
    expect(grid.editing.state?.dragging).toBe(true)

    grid.onPointerUp({ pointerId: 1, position: pointer, type: 'up' })
    expect(grid.editing.state?.dragging).toBe(false)

    grid.dispose()
  })

  it('paints the edit selection highlight for text cells', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)
    grid.editing.input.setSelection(1, 4, { cursorPos: 4, syncComposer: false })

    const painted = paintGrid(grid)
    const selectionBg = colorToCSS(deriveGridCellStyle(ImGuiDarkTheme).selectionBg)

    expect(painted.fillStyles).toContain(selectionBg)

    grid.dispose()
  })

  it('clamps and rounds number edits before committing', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const onCellChange = vi.fn()
    const grid = createGrid(rows, onCellChange)
    layout(grid)

    grid.onDoubleClick({ x: 160, y: 30 })
    const ta = inputElement()
    ta.value = '12.34'
    ta.dispatchEvent(new Event('input'))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

    expect(rows[0]!.qty).toBe(10)
    expect(onCellChange).toHaveBeenCalledWith(rows[0], 'qty', 10)
    expect(InputComposer.instance.hasSession).toBe(false)

    grid.dispose()
  })

  it('steps a number draft from the cell buttons and commits only when editing ends', () => {
    const rows = [{ id: 1, qty: 2 }]
    const onCellChange = vi.fn()
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, min: 0, max: 3, decimals: 1 },
      ],
      rows,
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
      onCellChange,
    })
    layout(grid, 180, 100)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
    const upperButton = {
      x: rect.x + rect.w - stepperWidth / 2,
      y: rect.y + rect.h / 4,
    }
    grid.onPointerDown({ pointerId: 1, position: upperButton, type: 'down' })

    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'qty', text: '2' })
    expect(rows[0]!.qty).toBe(2)
    expect(onCellChange).not.toHaveBeenCalled()
    const painted = paintGrid(grid)
    const stepperLeft = rect.x + rect.w - stepperWidth
    const stepperArrowPaths = painted.strokePaths.filter(path =>
      path.length === 3 &&
      path.every(point =>
        point.x >= stepperLeft &&
        point.x <= rect.x + rect.w &&
        point.y >= rect.y &&
        point.y <= rect.y + rect.h,
      ),
    )
    expect(stepperArrowPaths).toHaveLength(2)

    grid.onPointerUp({ pointerId: 1, position: upperButton, type: 'up' })
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'qty', text: '2.5' })
    inputElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

    expect(rows[0]!.qty).toBe(2.5)
    expect(onCellChange).toHaveBeenCalledWith(rows[0], 'qty', 2.5)
    expect(grid.editingCell).toBeNull()

    grid.dispose()
  })

  it('keeps rapid number stepper clicks owned by the stepper instead of restarting cell edit', () => {
    const canvas = createPointerTestCanvas(180, 100)
    const dispatcher = new EventDispatcher(canvas)
    const rows = [{ id: 1, qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, decimals: 1 },
      ],
      rows,
      rowKey: 'id',
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)
    dispatcher.addRoot(grid)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
    const upperButton = {
      x: rect.x + rect.w - stepperWidth / 2,
      y: rect.y + rect.h / 4,
    }
    const cellDoubleClick = vi.spyOn(grid.pointer, 'onDoubleClick')

    dispatchMouseActivation(canvas, upperButton, 1)
    expect(grid.editingCell?.text).toBe('2.5')

    dispatchMouseActivation(canvas, upperButton, 2)
    canvas.dispatchEvent(new MouseEvent('dblclick', {
      button: 0,
      clientX: upperButton.x,
      clientY: upperButton.y,
      detail: 2,
      bubbles: true,
    }))

    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'qty', text: '3' })
    expect(rows[0]!.qty).toBe(2)
    expect(cellDoubleClick).not.toHaveBeenCalled()
    expect(inputElement().selectionStart).toBe(1)
    expect(inputElement().selectionEnd).toBe(1)

    dispatcher.dispose()
    grid.dispose()
  })

  it('does not retain a pending number step when activation is rejected by movement slop', () => {
    const canvas = createPointerTestCanvas(180, 100)
    const dispatcher = new EventDispatcher(canvas)
    const rows = [{ id: 1, qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, decimals: 1 },
      ],
      rows,
      rowKey: 'id',
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)
    dispatcher.addRoot(grid)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
    const upperButton = {
      x: rect.x + rect.w - stepperWidth / 2,
      y: rect.y + rect.h / 4,
    }

    canvas.dispatchEvent(new MouseEvent('mousedown', {
      button: 0,
      buttons: 1,
      clientX: upperButton.x,
      clientY: upperButton.y,
      detail: 1,
      bubbles: true,
    }))
    canvas.dispatchEvent(new MouseEvent('mousemove', {
      button: 0,
      buttons: 1,
      clientX: upperButton.x - 8,
      clientY: upperButton.y,
      bubbles: true,
    }))
    canvas.dispatchEvent(new MouseEvent('mousemove', {
      button: 0,
      buttons: 1,
      clientX: upperButton.x,
      clientY: upperButton.y,
      bubbles: true,
    }))
    canvas.dispatchEvent(new MouseEvent('mouseup', {
      button: 0,
      buttons: 0,
      clientX: upperButton.x,
      clientY: upperButton.y,
      detail: 1,
      bubbles: true,
    }))

    expect(grid.editingCell?.text).toBe('2')
    expect(grid.editing.state?.numberStepperPressed).toBeNull()

    dispatchMouseActivation(canvas, upperButton, 1)
    expect(grid.editingCell?.text).toBe('2.5')

    dispatcher.dispose()
    grid.dispose()
  })

  it('keeps the first number stepper press as owner until it terminates', () => {
    const rows = [{ id: 1, qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, decimals: 1 },
      ],
      rows,
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
    const x = rect.x + rect.w - stepperWidth / 2
    const upperButton = { x, y: rect.y + rect.h / 4 }
    const lowerButton = { x, y: rect.y + rect.h * 3 / 4 }

    grid.onPointerDown({
      pointerId: 7,
      pointerType: 'touch',
      position: upperButton,
      type: 'down',
    })
    const foreignPreventActivation = vi.fn()
    grid.onPointerDown({
      pointerId: 8,
      pointerType: 'touch',
      position: lowerButton,
      type: 'down',
      preventActivation: foreignPreventActivation,
    })

    grid.onPointerUp({
      pointerId: 7,
      pointerType: 'touch',
      position: upperButton,
      type: 'up',
    })
    expect(grid.editingCell?.text).toBe('2.5')

    grid.onPointerUp({
      pointerId: 8,
      pointerType: 'touch',
      position: lowerButton,
      type: 'up',
    })
    expect(grid.editingCell?.text).toBe('2.5')
    expect(foreignPreventActivation).toHaveBeenCalledOnce()

    grid.onPointerDown({
      pointerId: 8,
      pointerType: 'touch',
      position: lowerButton,
      type: 'down',
    })
    grid.onPointerUp({
      pointerId: 8,
      pointerType: 'touch',
      position: lowerButton,
      type: 'up',
    })
    expect(grid.editingCell?.text).toBe('2')

    grid.dispose()
  })

  it('does not confuse pointer types that share an id while enforcing first-owner wins', () => {
    const rows = [{ id: 1, qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, decimals: 1 },
      ],
      rows,
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
    const x = rect.x + rect.w - stepperWidth / 2
    const upperButton = { x, y: rect.y + rect.h / 4 }
    const lowerButton = { x, y: rect.y + rect.h * 3 / 4 }

    grid.onPointerDown({
      pointerId: 0,
      pointerType: 'mouse',
      position: upperButton,
      type: 'down',
    })
    const foreignPreventActivation = vi.fn()
    grid.onPointerDown({
      pointerId: 0,
      pointerType: 'touch',
      position: lowerButton,
      type: 'down',
      preventActivation: foreignPreventActivation,
    })

    grid.onPointerUp({
      pointerId: 0,
      pointerType: 'mouse',
      position: upperButton,
      type: 'up',
    })
    expect(grid.editingCell?.text).toBe('2.5')

    grid.onPointerUp({
      pointerId: 0,
      pointerType: 'touch',
      position: lowerButton,
      type: 'up',
    })
    expect(grid.editingCell?.text).toBe('2.5')
    expect(foreignPreventActivation).toHaveBeenCalledOnce()

    grid.onPointerDown({
      pointerId: 0,
      pointerType: 'touch',
      position: lowerButton,
      type: 'down',
    })
    grid.onPointerUp({
      pointerId: 0,
      pointerType: 'touch',
      position: lowerButton,
      type: 'up',
    })
    expect(grid.editingCell?.text).toBe('2')

    grid.dispose()
  })

  it('blocks a foreign logical number stepper target while a grid drag owner is active', () => {
    const rows = [{ id: 1, qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, decimals: 1 },
      ],
      rows,
      rowKey: 'id',
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)
    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)

    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
    const upperButton = {
      x: rect.x + rect.w - stepperWidth / 2,
      y: rect.y + rect.h / 4,
    }
    const registry = (grid as any)._interactionTargets
    const hit = (grid as any).resolveCellInteractionHit(upperButton)
    const entry = registry.createHitTestEntry(hit, upperButton, grid)
    const stepperTarget = entry.target
    const ownerReleasePointerCapture = vi.fn()

    grid.onPointerDown({
      pointerId: 0,
      pointerType: 'touch',
      type: 'down',
      button: 0,
      position: { x: rect.x + rect.w, y: 10 },
      setPointerCapture: vi.fn(),
      releasePointerCapture: ownerReleasePointerCapture,
    })
    expect((grid.pointer as any)._dragPointerKey).toBe('touch:0')

    const preventActivation = vi.fn()
    stepperTarget.onPointerDown?.({
      pointerId: 0,
      pointerType: 'mouse',
      type: 'down',
      button: 0,
      position: upperButton,
      hitTestEntry: entry,
      preventActivation,
      stopPropagation: vi.fn(),
    })
    stepperTarget.onPointerActivate?.({
      pointerId: 0,
      pointerType: 'mouse',
      type: 'activate',
      button: 0,
      clickCount: 1,
      position: upperButton,
      currentEntry: entry,
      stopPropagation: vi.fn(),
    } as any)

    expect(preventActivation).toHaveBeenCalledTimes(1)
    expect(grid.editing.state?.numberStepperPressed).toBeFalsy()
    expect(grid.editingCell?.text).toBe('2')

    grid.onPointerCancel({
      pointerId: 0,
      pointerType: 'touch',
      type: 'cancel',
      position: { x: rect.x + rect.w, y: 10 },
    })
    expect(ownerReleasePointerCapture).toHaveBeenCalledTimes(1)

    grid.dispose()
  })

  it.each(['up', 'cancel'] as const)(
    'keeps a logical number stepper owner through a foreign body down until owner %s',
    terminal => {
      const rows = [{ id: 1, qty: 2 }]
      const grid = new RenderDataGrid<(typeof rows)[number]>({
        columns: [
          { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, decimals: 1 },
        ],
        rows,
        rowKey: 'id',
        rowHeight: 24,
        headerHeight: 20,
        editable: true,
      })
      layout(grid, 180, 100)
      expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)

      const rect = grid.editingGeometry.cellGlobalRect(0, 0)
      const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
      const upperButton = {
        x: rect.x + rect.w - stepperWidth / 2,
        y: rect.y + rect.h / 4,
      }
      const registry = (grid as any)._interactionTargets
      const hit = (grid as any).resolveCellInteractionHit(upperButton)
      const entry = registry.createHitTestEntry(hit, upperButton, grid)
      const stepperTarget = entry.target
      const ownerSetPointerCapture = vi.fn()
      const ownerReleasePointerCapture = vi.fn()

      stepperTarget.onPointerDown?.({
        pointerId: 0,
        pointerType: 'touch',
        type: 'down',
        button: 0,
        position: upperButton,
        hitTestEntry: entry,
        setPointerCapture: ownerSetPointerCapture,
        releasePointerCapture: ownerReleasePointerCapture,
        stopPropagation: vi.fn(),
      })

      expect(grid.editing.state?.numberStepperPressed).toBe('up')
      expect((grid.pointer as any)._dragPointerKey).toBe('touch:0')

      const foreignSetPointerCapture = vi.fn()
      const foreignPreventActivation = vi.fn()
      const resizeHandle = { x: rect.x + rect.w, y: 10 }
      grid.onPointerDown({
        pointerId: 0,
        pointerType: 'mouse',
        type: 'down',
        button: 0,
        position: resizeHandle,
        setPointerCapture: foreignSetPointerCapture,
        preventActivation: foreignPreventActivation,
      })

      expect(foreignPreventActivation).toHaveBeenCalledOnce()
      expect(foreignSetPointerCapture).not.toHaveBeenCalled()
      expect(grid.viewport.resizingCol).toBe(-1)
      expect(grid.editing.state?.numberStepperPressed).toBe('up')

      const ownerTerminalReleasePointerCapture = vi.fn()
      const terminalEvent = {
        pointerId: 0,
        pointerType: 'touch' as const,
        type: terminal,
        button: 0,
        position: upperButton,
        hitTestEntry: entry,
        releasePointerCapture: ownerTerminalReleasePointerCapture,
        preventActivation: vi.fn(),
        stopPropagation: vi.fn(),
      }
      if (terminal === 'up') {
        stepperTarget.onPointerUp?.(terminalEvent)
      } else {
        stepperTarget.onPointerCancel?.(terminalEvent)
      }

      expect(ownerSetPointerCapture).toHaveBeenCalledOnce()
      expect(ownerReleasePointerCapture).toHaveBeenCalledOnce()
      expect(ownerTerminalReleasePointerCapture).not.toHaveBeenCalled()
      expect(grid.editing.state?.numberStepperPressed).toBeFalsy()
      expect((grid.pointer as any)._dragPointerKey).toBeUndefined()

      const nextSetPointerCapture = vi.fn()
      grid.onPointerDown({
        pointerId: 0,
        pointerType: 'mouse',
        type: 'down',
        button: 0,
        position: resizeHandle,
        setPointerCapture: nextSetPointerCapture,
        releasePointerCapture: vi.fn(),
      })
      expect(nextSetPointerCapture).toHaveBeenCalledOnce()
      expect(grid.viewport.resizingCol).toBe(0)
      grid.onPointerCancel({
        pointerId: 0,
        pointerType: 'mouse',
        type: 'cancel',
        position: resizeHandle,
      })

      grid.dispose()
    },
  )

  it('releases number stepper ownership on matching cancel', () => {
    const rows = [{ id: 1, qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, decimals: 1 },
      ],
      rows,
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
    const x = rect.x + rect.w - stepperWidth / 2
    const upperButton = { x, y: rect.y + rect.h / 4 }
    const lowerButton = { x, y: rect.y + rect.h * 3 / 4 }

    grid.onPointerDown({
      pointerId: 7,
      pointerType: 'touch',
      position: upperButton,
      type: 'down',
    })
    grid.onPointerDown({
      pointerId: 8,
      pointerType: 'touch',
      position: lowerButton,
      type: 'down',
    })
    grid.onPointerCancel({
      pointerId: 7,
      pointerType: 'touch',
      position: upperButton,
      type: 'cancel',
    })
    grid.onPointerUp({
      pointerId: 8,
      pointerType: 'touch',
      position: lowerButton,
      type: 'up',
    })

    expect(grid.editingCell?.text).toBe('2')

    grid.onPointerDown({
      pointerId: 8,
      pointerType: 'touch',
      position: lowerButton,
      type: 'down',
    })
    grid.onPointerUp({
      pointerId: 8,
      pointerType: 'touch',
      position: lowerButton,
      type: 'up',
    })

    expect(grid.editingCell?.text).toBe('1.5')

    grid.dispose()
  })

  it('does not scan visible rows while syncing number stepper hover', () => {
    const rows = Array.from({ length: 100_000 }, (_, index) => ({
      id: index + 1,
      qty: index,
    }))
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 1 },
      ],
      rows,
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const visibleRows = grid.dataModel.visibleRows()
    const indexOf = vi.spyOn(visibleRows, 'indexOf')

    ;(grid as unknown as { syncNumberStepperRowHover(): void })
      .syncNumberStepperRowHover()

    expect(indexOf).not.toHaveBeenCalled()
    expect(grid.interaction.hoveredItemIndex).toBe(0)

    indexOf.mockRestore()
    grid.dispose()
  })

  it('keeps number stepper increase and decrease as separate activation targets', () => {
    const canvas = createPointerTestCanvas(180, 100)
    const dispatcher = new EventDispatcher(canvas)
    const rows = [{ id: 1, qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, decimals: 1 },
      ],
      rows,
      rowKey: 'id',
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)
    dispatcher.addRoot(grid)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
    const x = rect.x + rect.w - stepperWidth / 2
    const upperButton = { x, y: rect.y + rect.h / 4 }
    const lowerButton = { x, y: rect.y + rect.h * 3 / 4 }
    const cellDoubleClick = vi.spyOn(grid.pointer, 'onDoubleClick')

    dispatchMouseActivation(canvas, upperButton, 1)
    dispatchMouseActivation(canvas, lowerButton, 2)
    canvas.dispatchEvent(new MouseEvent('dblclick', {
      button: 0,
      clientX: lowerButton.x,
      clientY: lowerButton.y,
      detail: 2,
      bubbles: true,
    }))

    expect(grid.editingCell?.text).toBe('2')
    expect(rows[0]!.qty).toBe(2)
    expect(cellDoubleClick).not.toHaveBeenCalled()

    dispatcher.dispose()
    grid.dispose()
  })

  it('does not let a release from an old number edit session mutate a replacement editor', () => {
    const canvas = createPointerTestCanvas(180, 100)
    const dispatcher = new EventDispatcher(canvas)
    const rows = [{ id: 1, qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, decimals: 1 },
      ],
      rows,
      rowKey: 'id',
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)
    dispatcher.addRoot(grid)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const firstSession = grid.editing.editSessionKey
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
    const upperButton = {
      x: rect.x + rect.w - stepperWidth / 2,
      y: rect.y + rect.h / 4,
    }
    canvas.dispatchEvent(new MouseEvent('mousedown', {
      button: 0,
      buttons: 1,
      clientX: upperButton.x,
      clientY: upperButton.y,
      detail: 1,
      bubbles: true,
    }))
    expect(grid.editing.state?.numberStepperPressed).toBe('up')

    grid.cancelEdit()
    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    expect(grid.editing.editSessionKey).not.toBe(firstSession)
    canvas.dispatchEvent(new MouseEvent('mouseup', {
      button: 0,
      buttons: 0,
      clientX: upperButton.x,
      clientY: upperButton.y,
      detail: 1,
      bubbles: true,
    }))

    expect(grid.editingCell?.text).toBe('2')
    expect(grid.editing.state?.numberStepperPressed).toBeNull()
    expect(rows[0]!.qty).toBe(2)

    dispatcher.dispose()
    grid.dispose()
  })

  it('does not activate a number stepper after layout cancels its pressed state', () => {
    const canvas = createPointerTestCanvas(180, 100)
    const dispatcher = new EventDispatcher(canvas)
    const rows = [{ id: 1, qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, decimals: 1 },
      ],
      rows,
      rowKey: 'id',
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)
    dispatcher.addRoot(grid)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
    const upperButton = {
      x: rect.x + rect.w - stepperWidth / 2,
      y: rect.y + rect.h / 4,
    }
    canvas.dispatchEvent(new MouseEvent('mousedown', {
      button: 0,
      buttons: 1,
      clientX: upperButton.x,
      clientY: upperButton.y,
      detail: 1,
      bubbles: true,
    }))
    expect(grid.editing.state?.numberStepperPressed).toBe('up')

    layout(grid, 180, 100)
    expect(grid.editing.state?.numberStepperPressed).toBeNull()
    canvas.dispatchEvent(new MouseEvent('mouseup', {
      button: 0,
      buttons: 0,
      clientX: upperButton.x,
      clientY: upperButton.y,
      detail: 1,
      bubbles: true,
    }))

    expect(grid.editingCell?.text).toBe('2')
    expect(rows[0]!.qty).toBe(2)

    dispatcher.dispose()
    grid.dispose()
  })

  it('clears number stepper hover and press when the editing viewport scrolls', () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
      id: index + 1,
      qty: index + 2,
    }))
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [
        { key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5, decimals: 1 },
      ],
      rows,
      rowKey: 'id',
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepperWidth = deriveGridCellStyle(ImGuiDarkTheme).numberStepper.width
    const upperButton = {
      x: rect.x + rect.w - stepperWidth / 2,
      y: rect.y + rect.h / 4,
    }
    grid.onPointerMove({
      pointerId: 1,
      position: upperButton,
      type: 'move',
    })
    grid.onPointerDown({
      pointerId: 1,
      position: upperButton,
      type: 'down',
    })
    expect(grid.editing.state).toMatchObject({
      numberStepperHovered: 'up',
      numberStepperPressed: 'up',
    })

    grid.onWheel({
      pointerId: 1,
      position: upperButton,
      type: 'wheel',
      deltaX: 0,
      deltaY: 1,
    })
    grid.onPointerUp({
      pointerId: 1,
      position: upperButton,
      type: 'up',
    })

    expect(grid.editing.state).toMatchObject({
      numberStepperHovered: null,
      numberStepperPressed: null,
    })
    expect(grid.editingCell?.text).toBe('2')

    grid.dispose()
  })

  it('still starts cell editing from a framework-owned body double activation', () => {
    const canvas = createPointerTestCanvas(180, 100)
    const dispatcher = new EventDispatcher(canvas)
    const rows = [{ id: 1, name: 'Alpha' }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 120 }],
      rows,
      rowKey: 'id',
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)
    dispatcher.addRoot(grid)

    const body = { x: 30, y: 32 }
    const cellDoubleClick = vi.spyOn(grid.pointer, 'onDoubleClick')
    dispatchMouseActivation(canvas, body, 1)
    dispatchMouseActivation(canvas, body, 2)
    canvas.dispatchEvent(new MouseEvent('dblclick', {
      button: 0,
      clientX: body.x,
      clientY: body.y,
      detail: 2,
      bubbles: true,
    }))

    expect(cellDoubleClick).toHaveBeenCalledTimes(1)
    expect(grid.editingCell).toMatchObject({
      row: rows[0],
      key: 'name',
      text: 'Alpha',
    })

    dispatcher.dispose()
    grid.dispose()
  })

  it('uses ArrowUp and ArrowDown to step only while a number cell is editing', () => {
    const rows = [{ id: 1, qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [{ key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.25, decimals: 2 }],
      rows,
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const ta = inputElement()
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    expect(grid.editingCell?.text).toBe('2.25')

    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    expect(grid.editingCell?.text).toBe('2')

    ta.value = 'bad'
    ta.dispatchEvent(new Event('input'))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    expect(grid.editingCell?.text).toBe('bad')
    expect(rows[0]!.qty).toBe(2)

    grid.cancelEdit()
    grid.dispose()
  })

  it('repaints number stepper press feedback when an invalid draft cannot be stepped', () => {
    const rows = [{ id: 1, qty: 2 }]
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [{ key: 'qty', title: 'Qty', type: 'number', width: 120, step: 0.5 }],
      rows,
      rowHeight: 24,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 180, 100)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const ta = inputElement()
    ta.value = 'bad'
    ta.dispatchEvent(new Event('input'))
    paintGrid(grid)
    expect(grid.needsPaint).toBe(false)

    const rect = grid.editingGeometry.cellGlobalRect(0, 0)
    const stepper = deriveGridCellStyle(ImGuiDarkTheme).numberStepper
    const upperButton = {
      x: rect.x + rect.w - stepper.width / 2,
      y: rect.y + rect.h / 4,
    }
    grid.onPointerDown({ pointerId: 1, position: upperButton, type: 'down' })

    expect(grid.editingCell?.text).toBe('bad')
    expect(grid.needsPaint).toBe(true)
    expect(paintGrid(grid).fillStyles).toContain(colorToCSS(resolveBgColor(stepper.background, 'pressed')))

    grid.onPointerUp({ pointerId: 1, position: upperButton, type: 'up' })
    grid.cancelEdit()
    grid.dispose()
  })

  it('supports programmatic beginEdit and commitEdit', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const onCellChange = vi.fn()
    const grid = createGrid(rows, onCellChange)
    layout(grid)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'name', text: 'Alpha' })

    const ta = inputElement()
    ta.value = 'Delta'
    ta.dispatchEvent(new Event('input'))
    grid.commitEdit()

    expect(rows[0]!.name).toBe('Delta')
    expect(onCellChange).toHaveBeenCalledWith(rows[0], 'name', 'Delta')
    expect(grid.editingCell).toBe(null)

    grid.dispose()
  })

  it('brings a programmatic edit target into the visible viewport before opening its lookup', () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
      id: index + 1,
      itemCode: '',
    }))
    const grid = new RenderDataGrid<(typeof rows)[number]>({
      columns: [{
        key: 'itemCode',
        title: 'Item',
        type: 'text',
        width: 140,
        editable: true,
        editor: {
          kind: 'lookup',
          columns: [{ key: 'name', title: 'Name', width: 120 }],
          rows: [{ code: 'A', name: 'Alpha' }],
          valueKey: 'code',
          labelKey: 'name',
        },
      }],
      rows,
      rowKey: 'id',
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 240, 80)
    setPopupTestContext()

    expect(grid.debugState().scrollY).toBe(0)
    expect(grid.beginEdit(rows[0]!, 'itemCode')).toBe(true)
    expect(grid.debugState().scrollY).toBe(0)
    grid.cancelEdit()

    expect(grid.beginEdit(rows.at(-1)!, 'itemCode')).toBe(true)
    expect(grid.debugState().scrollY).toBeGreaterThan(0)
    expect(grid.editingCell).toMatchObject({ row: rows.at(-1), key: 'itemCode' })
    expect(grid.debugPopupState()).toMatchObject({
      activePopup: 'dropdown-grid',
      dropdownGrid: { visible: true },
    })

    grid.dispose()
  })

  it('does not scroll or edit a row excluded from the visible projection', () => {
    const rows = [
      { id: 1, name: 'Visible', qty: 1, active: true },
      { id: 2, name: 'Filtered', qty: 2, active: false },
    ]
    const grid = createGrid(rows)
    layout(grid, 240, 80)
    grid.setFilters([{ key: 'id', operator: 'equals', value: 1 }])

    expect(grid.beginEdit(rows[1]!, 'name')).toBe(false)
    expect(grid.debugState().scrollY).toBe(0)
    expect(grid.editingCell).toBeNull()

    grid.dispose()
  })

  it('rechecks the target policy after committing the previous editor', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column })),
      rows,
      editable: true,
      resolveCellEditPolicy: ({ row, column }) =>
        row.name === 'Locked' && column.key === 'active'
          ? { state: 'disabled' }
          : { state: 'inherit' },
    })
    layout(grid)

    expect(grid.beginEdit(rows[0]!, 'name')).toBe(true)
    const ta = inputElement()
    ta.value = 'Locked'
    ta.dispatchEvent(new Event('input'))

    expect(grid.beginEdit(rows[0]!, 'active')).toBe(false)
    expect(rows[0]).toMatchObject({ name: 'Locked', active: true })
    expect(grid.editingCell).toBe(null)

    grid.dispose()
  })

  it('indexes lookup display values once across repeated paint and pointer feedback', () => {
    let valueReads = 0
    const lookupRows = Array.from({ length: 20_000 }, (_, index) => ({
      get code() {
        valueReads += 1
        return `ITEM-${index}`
      },
      name: `Item ${index}`,
    }))
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        type: 'text',
        key: 'itemCode',
        title: 'Item',
        width: 180,
        editor: {
          kind: 'lookup',
          columns: [{ key: 'name', title: 'Name' }],
          rows: lookupRows,
          valueKey: 'code',
          labelKey: 'name',
        },
      }],
      rows: [
        ...Array.from({ length: 11 }, (_, index) => ({ itemCode: `ITEM-${19_999 - index}` })),
        { itemCode: 'MISSING' },
      ],
      rowHeight: 20,
      headerHeight: 20,
    })
    expect(valueReads).toBe(lookupRows.length)

    layout(grid, 240, 120)
    paintGrid(grid)
    paintGrid(grid)
    grid.onPointerMove({ pointerId: 0, position: { x: 40, y: 40 }, type: 'move' })
    grid.onPointerDown({ pointerId: 0, position: { x: 40, y: 40 }, type: 'down' })

    expect(valueReads).toBe(lookupRows.length)
    grid.dispose()
  })

  it('refreshes a same-length in-place lookup update explicitly', () => {
    const lookupRows = [{ code: 'A', name: 'Alpha' }]
    const rows = [{ itemCode: 'A' }]
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        type: 'text',
        key: 'itemCode',
        title: 'Item',
        width: 180,
        editor: {
          kind: 'lookup',
          columns: [{ key: 'name', title: 'Name' }],
          rows: lookupRows,
          valueKey: 'code',
          labelKey: 'name',
        },
      }],
      rows,
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 240, 80)
    expect(paintGrid(grid).textCalls.map(call => call.text)).toContain('Alpha')

    lookupRows[0] = { code: 'B', name: 'Beta' }
    rows[0]!.itemCode = 'B'
    expect(grid.refreshLookup('itemCode')).toBe(true)
    expect(grid.refreshLookup('missing')).toBe(false)
    expect(paintGrid(grid).textCalls.map(call => call.text)).toContain('Beta')

    grid.dispose()
  })

  it('finishes active editing before moving or replacing columns', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [{ name: 'Alpha', qty: 2 }]
    const grid = new RenderDataGrid<typeof rows[number]>({
      columns: [
        { key: 'name', title: 'Name', type: 'text' },
        { key: 'qty', title: 'Qty', type: 'number' },
      ],
      rows,
      editable: true,
    })
    layout(grid)

    expect(grid.beginEdit(rows[0]!, 'name')).toBe(true)
    let ta = inputElement()
    ta.value = 'Moved safely'
    ta.dispatchEvent(new Event('input'))
    expect(grid.moveColumn(0, 1)).toBe(true)
    expect(rows[0]).toEqual({ name: 'Moved safely', qty: 2 })
    expect(grid.editingCell).toBe(null)

    expect(grid.beginEdit(rows[0]!, 'name')).toBe(true)
    ta = inputElement()
    ta.value = 'Discarded replacement'
    ta.dispatchEvent(new Event('input'))
    grid.columns = [
      { key: 'qty', title: 'Quantity', type: 'number' },
      { key: 'name', title: 'Display name', type: 'text' },
    ]
    expect(rows[0]).toEqual({ name: 'Moved safely', qty: 2 })
    expect(grid.editingCell).toBe(null)

    grid.dispose()
  })

  it('tracks a focused cell separately from the selected row', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)

    grid.onPointerDown({
      pointerId: 0,
      position: { x: 170, y: 30 },
      type: 'down',
    })

    expect(grid.debugState()).toMatchObject({
      focusedRow: 0,
      focusedCol: 2,
      focusedItemIndex: 0,
      edit: null,
    })

    grid.dispose()
  })

  it('starts popup editing from the focused cell and keeps cell focus after closing', () => {
    const rows = [{ id: 1, name: 'Alpha', due: '2026-04-13', qty: 2 }]
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40, editable: false },
        { key: 'name', title: 'Name', type: 'text', width: 100 },
        { key: 'due', title: 'Due', type: 'date', width: 120 },
        { key: 'qty', title: 'Qty', type: 'number', width: 80 },
      ],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 420, 120)

    FocusManager.instance.setFocus(grid)
    grid.interaction.focusCell(0, 2, { select: true, scroll: false })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true)
    expect(grid.debugPopupState().datePicker.visible).toBe(true)
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'due' })

    const popup = ((grid as any)._cellPopupEditors as any).datePickerPopup as any
    popup._selectDate({ year: 2026, month: 4, day: 18 })
    popup._confirmAndClose()

    expect(rows[0]!.due).toBe('2026-04-18')
    expect(grid.editingCell).toBe(null)
    expect(grid.debugState()).toMatchObject({
      focusedRow: 0,
      focusedCol: 2,
      edit: null,
    })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab' }))).toBe(true)
    expect(grid.debugState()).toMatchObject({
      focusedRow: 0,
      focusedCol: 3,
      edit: null,
    })

    grid.dispose()
  })

  it('moves focused cells with Tab and Shift+Tab when not editing', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.interaction.focusCell(0, 1, { select: true, scroll: false })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab' }))).toBe(true)
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 2, edit: null })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }))).toBe(true)
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 1, edit: null })

    grid.dispose()
  })

  it('reveals the next cell horizontally when Tab moves focus', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: horizontallyScrollableColumns.map(column => ({ ...column })),
      rows: [{ ...horizontallyScrollableRow }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 300, 100)
    grid.selectCell(0, 1, { scroll: false })

    expect(grid.debugState().scrollX).toBe(0)
    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab' }))).toBe(true)
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 2 })
    expect(grid.debugState().scrollX).toBeGreaterThan(0)
    expect(grid.viewport.visibleCellRect(grid.columns, 0, 2).w).toBe(grid.viewport.colWidths[2])

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }))).toBe(true)
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 1, scrollX: 0 })

    grid.dispose()
  })

  it('honors scroll false and keeps pinned cells independent of horizontal reveal', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: horizontallyScrollableColumns.map(column => ({ ...column })),
      rows: Array.from({ length: 20 }, (_, index) => ({
        ...horizontallyScrollableRow,
        id: index + 1,
      })),
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 300, 100)

    expect(grid.selectCell(15, 3, { scroll: false })).toBe(true)
    expect(grid.debugState()).toMatchObject({ scrollX: 0, scrollY: 0 })
    expect(grid.selectCell(15, 3)).toBe(true)
    expect(grid.debugState().scrollX).toBeGreaterThan(0)
    expect(grid.debugState().scrollY).toBeGreaterThan(0)

    const centerScrollX = grid.debugState().scrollX
    expect(grid.selectCell(15, 4)).toBe(true)
    expect(grid.debugState().scrollX).toBe(centerScrollX)

    grid.viewport.setScrollX(grid.columns, 0)
    expect(grid.selectRange({ startRow: 15, startCol: 1, endRow: 15, endCol: 3 })).toBe(true)
    expect(grid.debugState().scrollX).toBeGreaterThan(0)

    grid.dispose()
  })

  it('reveals ordinary cells reached with arrows and Home or End', () => {
    const navigationColumns: GridColumnDef<RowData>[] = ['a', 'b', 'c', 'tail'].map(key => ({
      key,
      title: key.toUpperCase(),
      type: 'text',
      width: 100,
    }))
    const grid = new RenderDataGrid<RowData>({
      columns: navigationColumns,
      rows: [{ ...horizontallyScrollableRow }],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 220, 100)
    grid.selectCell(0, 0, { scroll: false })

    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    expect(grid.debugState()).toMatchObject({ focusedCol: 2 })
    expect(grid.debugState().scrollX).toBeGreaterThan(0)
    expect(grid.viewport.visibleCellRect(grid.columns, 0, 2).w).toBe(grid.viewport.colWidths[2])

    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    expect(grid.debugState()).toMatchObject({ focusedCol: 0, scrollX: 0 })

    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'End' }))
    expect(grid.debugState().focusedCol).toBe(3)
    expect(grid.debugState().scrollX).toBeGreaterThan(0)
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Home' }))
    expect(grid.debugState()).toMatchObject({ focusedCol: 0, scrollX: 0 })

    grid.dispose()
  })

  it('reveals the editor cell horizontally before editing starts', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: horizontallyScrollableColumns.map(column => ({ ...column })),
      rows: [{ ...horizontallyScrollableRow }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 300, 100)

    expect(grid.beginEdit(0, 3)).toBe(true)
    expect(grid.debugState().scrollX).toBeGreaterThan(0)
    expect(grid.editingCell).toMatchObject({ key: 'c' })
    expect(grid.viewport.visibleCellRect(grid.columns, 0, 3).w).toBe(grid.viewport.colWidths[3])

    grid.dispose()
  })

  it('reveals the next editor horizontally when Tab commits an edit', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: horizontallyScrollableColumns.map(column => ({ ...column })),
      rows: [{ ...horizontallyScrollableRow }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 300, 100)

    expect(grid.beginEdit(0, 1)).toBe(true)
    expect(grid.debugState().scrollX).toBe(0)
    inputElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))

    expect(grid.editingCell).toMatchObject({ key: 'b' })
    expect(grid.debugState().scrollX).toBeGreaterThan(0)
    expect(grid.viewport.visibleCellRect(grid.columns, 0, 2).w).toBe(grid.viewport.colWidths[2])

    grid.dispose()
  })

  it.each([
    { width: 320, target: 7, selection: [7, 8, 9, 10] },
    { width: 280, target: 8, selection: [8, 9, 10] },
  ])('moves focus with Home End PageUp and PageDown at width $width', ({ width, target, selection }) => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
      id: index + 1,
      name: `Row ${index + 1}`,
      qty: index,
      active: index % 2 === 0,
    }))
    const grid = createGrid(rows)
    layout(grid, width, 100)

    grid.interaction.focusCell(10, 1, { select: true, scroll: false })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Home' }))).toBe(true)
    expect(grid.debugState().focusedRow).toBe(0)
    expect([...grid.selectedRows]).toEqual([0])

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'End' }))).toBe(true)
    expect(grid.debugState().focusedRow).toBe(19)
    expect([...grid.selectedRows]).toEqual([19])

    grid.interaction.focusCell(10, 1, { select: true, scroll: false })
    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'PageUp' }))).toBe(true)
    expect(grid.debugState().focusedRow).toBe(target)
    expect([...grid.selectedRows]).toEqual([target])

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'PageDown', shiftKey: true }))).toBe(true)
    expect(grid.debugState().focusedRow).toBe(10)
    expect([...grid.selectedRows].sort((a, b) => a - b)).toEqual(selection)

    grid.dispose()
  })

  it('uses Home and End for cell boundaries in range mode', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      selectionMode: 'range',
    })
    layout(grid)

    grid.selectCell(1, 2, { scroll: false })
    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Home' }))).toBe(true)
    expect(grid.interaction.getSelectionState()).toMatchObject({
      currentCell: { row: 1, col: 0 },
      selectedRanges: [{ startRow: 1, startCol: 0, endRow: 1, endCol: 0 }],
      focusedRow: 1,
      focusedCol: 0,
    })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'End' }))).toBe(true)
    expect(grid.interaction.getSelectionState()).toMatchObject({
      currentCell: { row: 1, col: 3 },
      selectedRanges: [{ startRow: 1, startCol: 3, endRow: 1, endCol: 3 }],
      focusedRow: 1,
      focusedCol: 3,
    })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Home', ctrlKey: true }))).toBe(true)
    expect(grid.interaction.getSelectionState()).toMatchObject({
      currentCell: { row: 0, col: 0 },
      focusedRow: 0,
      focusedCol: 0,
    })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'End', ctrlKey: true }))).toBe(true)
    expect(grid.interaction.getSelectionState()).toMatchObject({
      currentCell: { row: 2, col: 3 },
      focusedRow: 2,
      focusedCol: 3,
    })

    grid.selectRange({ startRow: 2, startCol: 3, endRow: 2, endCol: 3 }, { scroll: false })
    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Home', shiftKey: true }))).toBe(true)
    expect(grid.interaction.getSelectionState().selectedRanges).toEqual([
      { startRow: 2, startCol: 0, endRow: 2, endCol: 3 },
    ])

    grid.dispose()
  })

  it('uses F2 Escape and Tab for text editing lifecycle', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const onCellChange = vi.fn()
    const grid = createGrid(rows, onCellChange)
    layout(grid)

    FocusManager.instance.setFocus(grid)
    grid.interaction.focusCell(0, 1, { select: true, scroll: false })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'F2' }))).toBe(true)
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'name', text: 'Alpha' })

    let ta = inputElement()
    ta.value = 'Delta'
    ta.dispatchEvent(new Event('input'))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    expect(rows[0]!.name).toBe('Alpha')
    expect(grid.editingCell).toBe(null)
    expect(FocusManager.instance.current).toBe(grid)

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'F2' }))).toBe(true)
    ta = inputElement()
    ta.value = 'Delta'
    ta.dispatchEvent(new Event('input'))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))

    expect(rows[0]!.name).toBe('Delta')
    expect(onCellChange).toHaveBeenCalledWith(rows[0], 'name', 'Delta')
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'qty' })
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 2 })

    grid.dispose()
  })

  it('routes keyboard input to an open popup before grid navigation', () => {
    const rows = [{ id: 1, name: 'Alpha', due: '2026-04-13', qty: 2 }]
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40, editable: false },
        { key: 'name', title: 'Name', type: 'text', width: 100 },
        { key: 'due', title: 'Due', type: 'date', width: 120 },
        { key: 'qty', title: 'Qty', type: 'number', width: 80 },
      ],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 420, 120)

    FocusManager.instance.setFocus(grid)
    grid.interaction.focusCell(0, 2, { select: true, scroll: false })
    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true)
    expect(grid.debugPopupState().datePicker.visible).toBe(true)

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown' }))).toBe(true)
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 2 })
    expect(grid.debugPopupState().datePicker.visible).toBe(true)

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }))).toBe(true)
    expect(grid.editingCell).toBe(null)
    expect(grid.debugPopupState().datePicker.visible).toBe(false)

    grid.dispose()
  })

  it('commits plain text edits without invalidating visible row caches', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)
    const invalidateVisibleRows = vi.spyOn(grid.dataModel, 'invalidateVisibleRows')

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    const ta = inputElement()
    ta.value = 'Delta'
    ta.dispatchEvent(new Event('input'))
    grid.commitEdit()

    expect(rows[0]!.name).toBe('Delta')
    expect(invalidateVisibleRows).not.toHaveBeenCalledWith('cell')

    grid.dispose()
  })

  it('supports programmatic cancelEdit without mutating the row', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const onCellChange = vi.fn()
    const grid = createGrid(rows, onCellChange)
    layout(grid)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    const ta = inputElement()
    ta.value = 'Delta'
    ta.dispatchEvent(new Event('input'))
    grid.cancelEdit()

    expect(rows[0]!.name).toBe('Alpha')
    expect(onCellChange).not.toHaveBeenCalled()
    expect(grid.editingCell).toBe(null)

    grid.dispose()
  })

  it('supports programmatic setCellValue through the shared update path', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const onCellChange = vi.fn()
    const grid = createGrid(rows, onCellChange)
    layout(grid)

    expect(grid.setCellValue(rowAt(grid, 0), 'name', 'Echo')).toBe(true)
    expect(rows[0]!.name).toBe('Echo')
    expect(onCellChange).toHaveBeenCalledWith(rows[0], 'name', 'Echo')
    expect(grid.setCellValue(rowAt(grid, 0), 'name', 'Echo')).toBe(false)

    grid.dispose()
  })

  it('keeps text editing active when validation rejects the commit', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const onCellChange = vi.fn()
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
      onCellChange,
      validateCell: ({ key, value }) => key === 'name' && value === 'Bad' ? 'Name is not allowed' : true,
    })
    layout(grid)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)
    const ta = inputElement()
    ta.value = 'Bad'
    ta.dispatchEvent(new Event('input'))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

    expect(rows[0]!.name).toBe('Alpha')
    expect(onCellChange).not.toHaveBeenCalled()
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'name', text: 'Bad' })
    expect(InputComposer.instance.hasSession).toBe(true)
    expect(grid.getCellErrors()).toMatchObject([
      { row: rows[0], key: 'name', message: 'Name is not allowed', value: 'Bad', visible: true },
    ])
    expect(grid.debugState().cellErrors).toMatchObject([{ key: 'name', message: 'Name is not allowed' }])

    ta.value = 'Delta'
    ta.dispatchEvent(new Event('input'))
    expect(grid.commitEdit()).toBe(true)

    expect(rows[0]!.name).toBe('Delta')
    expect(grid.editingCell).toBe(null)
    expect(grid.getCellErrors()).toEqual([])

    grid.dispose()
  })

  it('records validation errors for programmatic updates and paints the error border', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      validateCell: ({ key, value }) => key === 'qty' && value > 5 ? false : true,
    })
    layout(grid)

    expect(grid.setCellValue(rowAt(grid, 0), 'qty', 8)).toBe(false)
    expect(rows[0]!.qty).toBe(2)
    expect(grid.getCellErrors()).toMatchObject([
      { row: rows[0], key: 'qty', message: 'Invalid value', value: 8, visible: true },
    ])

    grid.onPointerMove({ pointerId: 0, position: { x: 160, y: 30 }, type: 'move' })
    expect(grid.tooltip).toBe('Invalid value')

    const painted = paintGrid(grid)
    expect(painted.strokeStyles).toContain(colorToCSS(deriveGridCellStyle(ImGuiDarkTheme).cellErrorBorder))

    expect(grid.setCellValue(rowAt(grid, 0), 'qty', 5)).toBe(true)
    expect(rows[0]!.qty).toBe(5)
    expect(grid.getCellErrors()).toEqual([])

    grid.dispose()
  })

  it('validates programmatic updates to hidden columns', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true, internalCode: 'A1' }]
    const grid = new RenderDataGrid<RowData & { internalCode: string }>({
      columns: [
        ...columns.map(c => ({ ...c })),
        { key: 'internalCode', title: 'Internal Code', type: 'text', hidden: true },
      ],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      validateCell: ({ key, value }) => key === 'internalCode' && value === '' ? 'Internal code required' : true,
    })
    layout(grid)

    expect(grid.setCellValue(rowAt(grid, 0), 'internalCode', '')).toBe(false)
    expect(rows[0]!.internalCode).toBe('A1')
    expect(grid.getCellErrors()).toMatchObject([
      { row: rows[0], key: 'internalCode', message: 'Internal code required', value: '', visible: true },
    ])

    grid.dispose()
  })

  it('keeps row selection and validation errors attached to rowKey across rows refresh', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows,
      rowKey: 'id',
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
      validateCell: ({ key, value }) => key === 'name' && value === '' ? 'Name required' : true,
    })
    layout(grid)

    grid.setSelectedRows([1])
    expect(grid.setCellValue(rowAt(grid, 1), 'name', '')).toBe(false)
    expect(grid.beginEdit(1, 1)).toBe(true)

    grid.rows = [
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
      { id: 1, name: 'Alpha', qty: 2, active: true },
    ]
    layout(grid)

    expect(grid.getSelectionState()).toMatchObject({
      selectedRows: [grid.rows[0]],
      selectedRowIds: [2],
      focusedRow: grid.rows[0],
    })
    expect(grid.editingCell).toBe(null)
    expect(grid.getCellErrors()).toMatchObject([
      { row: grid.rows[0], rowId: 2, key: 'name', message: 'Name required', visible: true },
    ])

    grid.dispose()
  })

  it('clears one cell error without discarding unrelated validation feedback', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column })),
      rows,
      validateCell: ({ key, value }) => {
        if (key === 'name' && value === '') return 'Name required'
        if (key === 'qty' && value > 5) return 'Quantity too large'
        return true
      },
    })

    expect(grid.setCellValue(rows[0]!, 'name', '')).toBe(false)
    expect(grid.setCellValue(rows[0]!, 'qty', 8)).toBe(false)
    expect(grid.getCellErrors().map(error => error.key).sort()).toEqual(['name', 'qty'])

    expect(grid.clearCellError(rows[0]!, 'qty')).toBe(true)
    expect(grid.getCellErrors()).toMatchObject([{ row: rows[0], key: 'name', message: 'Name required' }])
    expect(grid.clearCellError(rows[0]!, 'qty')).toBe(false)

    grid.dispose()
  })

  it('rejects invalid stored dates during full validation', () => {
    const rows = [{ id: 1, dueAt: '2026-02-30' }]
    const grid = new RenderDataGrid({
      columns: [{ key: 'dueAt', title: 'Due', type: 'date' }],
      rows,
    })
    layout(grid)

    expect(grid.validate()).toMatchObject({
      valid: false,
      errors: [{ row: rows[0], key: 'dueAt', message: '请输入有效日期', value: '2026-02-30' }],
    })
    grid.dispose()
  })

  it('allows built-in editor validation messages to be overridden per grid', () => {
    const rows = [{ id: 1, dueAt: '2026-02-30', qty: 'bad' }]
    const grid = new RenderDataGrid({
      columns: [
        { key: 'dueAt', title: 'Due', type: 'date' },
        { key: 'qty', title: 'Qty', type: 'number' },
      ],
      rows,
      editorValidationMessages: {
        invalidDate: '日期格式无效',
        invalidNumber: '数量必须是数字',
      },
    })
    layout(grid)

    expect(grid.validate()).toMatchObject({
      valid: false,
      errors: [
        { row: rows[0], key: 'dueAt', message: '日期格式无效' },
        { row: rows[0], key: 'qty', message: '数量必须是数字' },
      ],
    })
    grid.dispose()
  })

  it('rejects partially numeric editor text with built-in validation', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const onCellChange = vi.fn()
    const grid = createGrid(rows, onCellChange)
    layout(grid)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const input = inputElement()
    input.value = '12abc'
    input.dispatchEvent(new Event('input'))
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

    expect(rows[0]!.qty).toBe(2)
    expect(onCellChange).not.toHaveBeenCalled()
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'qty', text: '12abc' })
    expect(grid.getCellErrors()).toMatchObject([
      { row: rows[0], key: 'qty', message: '请输入有效数字', value: '12abc' },
    ])

    input.value = '3.5'
    input.dispatchEvent(new Event('input'))
    expect(grid.commitEdit()).toBe(true)
    expect(rows[0]!.qty).toBe(3.5)
    expect(grid.getCellErrors()).toEqual([])
    grid.dispose()
  })

  it('validates every source row with cell row and built-in rules', () => {
    const rows: RowData[] = [
      { id: 1, name: '', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 0, active: true },
      { id: 3, name: 'Gamma', qty: '12abc' as any, active: false },
    ]
    const validateRow = vi.fn(({ row }: { row: RowData }) =>
      row.active && row.qty <= 0 ? { qty: 'Quantity must be positive' } : undefined
    )
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column })),
      rows,
      rowKey: 'id',
      quickFilter: 'Alpha does not match',
      validateCell: ({ key, value }) => key === 'name' && value === '' ? 'Name required' : true,
      validateRow,
    })
    layout(grid)

    const result = grid.validate()

    expect(result.valid).toBe(false)
    expect(result.errors).toMatchObject([
      { row: rows[0], rowId: 1, key: 'name', message: 'Name required', visible: false },
      { row: rows[1], rowId: 2, key: 'qty', message: 'Quantity must be positive', visible: false },
      { row: rows[2], rowId: 3, key: 'qty', message: '请输入有效数字', visible: false },
    ])
    expect(grid.getCellErrors()).toEqual(result.errors)
    expect(validateRow).toHaveBeenNthCalledWith(2, { row: rows[1], rowId: 2, sourceRowIndex: 1 })
    expect(grid.focusFirstError()).toBe(false)
    grid.dispose()
  })

  it('keeps an invalid active editor error while validating the remaining grid', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: '', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column })),
      rows,
      rowKey: 'id',
      editable: true,
      validateCell: ({ key, value }) => key === 'name' && value === '' ? 'Name required' : true,
    })
    layout(grid)
    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    const input = inputElement()
    input.value = 'bad'
    input.dispatchEvent(new Event('input'))

    const result = grid.validate()

    expect(result.valid).toBe(false)
    expect(result.errors).toMatchObject([
      { row: rows[0], key: 'qty', message: '请输入有效数字', value: 'bad' },
      { row: rows[1], key: 'name', message: 'Name required' },
    ])
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'qty', text: 'bad' })
    grid.dispose()
  })

  it('focuses the first visible validation error', () => {
    const rows = [
      { id: 1, name: '', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column })),
      rows,
      rowKey: 'id',
      selectionMode: 'cell',
      validateCell: ({ key, value }) => key === 'name' && value === '' ? 'Name required' : true,
    })
    layout(grid)

    expect(grid.validate().valid).toBe(false)
    expect(grid.focusFirstError()).toBe(true)
    expect(grid.getCurrentCell()).toMatchObject({ row: rows[0], key: 'name' })
    grid.dispose()
  })

  it('keeps non-editable columns out of the default Tab path', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)
    grid.interaction.focusCell(0, 1, { select: true, scroll: false })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true }))).toBe(false)
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 1, edit: null })

    grid.dispose()
  })

  it('reports a successful immediate checkbox edit from beginEdit', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)

    expect(grid.beginEdit(rows[0]!, 'active')).toBe(true)
    expect(rows[0]!.active).toBe(false)
    expect(grid.editingCell).toBe(null)

    grid.dispose()
  })

  it('resolves editable readonly and disabled states per cell without blocking programmatic writes', () => {
    const rows = [
      { id: 1, name: 'Locked', qty: 2, active: true },
      { id: 2, name: 'Open', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
      resolveCellEditPolicy: ({ row, column }) => {
        if (row.id !== 1) return { state: 'inherit' }
        if (column.key === 'name') return { state: 'readonly', reason: '已审核，不可修改' }
        if (column.key === 'active') return { state: 'disabled', reason: '当前状态不可用' }
        return { state: 'inherit' }
      },
    })
    layout(grid)

    expect(grid.beginEdit(rows[0]!, 'name')).toBe(false)
    expect(grid.beginEdit(rows[0]!, 'active')).toBe(false)
    expect(grid.beginEdit(rows[1]!, 'name')).toBe(true)
    grid.cancelEdit()

    expect(grid.setCellValue(rows[0]!, 'name', 'System update')).toBe(true)
    expect(rows[0]!.name).toBe('System update')

    grid.onPointerMove({ pointerId: 0, position: { x: 60, y: 30 }, type: 'move' })
    expect(grid.tooltip).toBe('已审核，不可修改')

    const painted = paintGrid(grid)
    expect(painted.fillStyles).toContain(colorToCSS(deriveGridCellStyle(ImGuiDarkTheme).disabledOverlay))
    grid.dispose()
  })

  it('infers the outer row type for inline lookup query processors', () => {
    type IsAny<T> = 0 extends (1 & T) ? true : false
    const lookupColumns: GridColumnDef<RowData>[] = [{
      key: 'name',
      title: 'Name',
      type: 'text',
      editor: {
        kind: 'lookup',
        columns: [{ key: 'name', title: 'Name' }],
        rows: [{ code: 'a', name: 'Alpha' }],
        valueKey: 'code',
        labelKey: 'name',
        queryProcessor: context => {
          const inferredAsAny: IsAny<typeof context.cell.row> = false
          const rowId: number = context.cell.row.id
          return {
            rows: inferredAsAny || rowId < 0 ? [] : [...context.rows],
          }
        },
      },
    }]

    expect(lookupColumns).toHaveLength(1)
  })

  it('does not let a cell policy elevate grid or column readonly boundaries', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => column.key === 'qty'
        ? { ...column, editable: false }
        : { ...column }),
      rows,
      editable: true,
      readonly: true,
      resolveCellEditPolicy: () => ({ state: 'editable' }),
    })
    layout(grid)

    expect(grid.beginEdit(rows[0]!, 'name')).toBe(false)
    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(false)

    grid.readonly = false
    expect(grid.beginEdit(rows[0]!, 'name')).toBe(true)
    grid.cancelEdit()
    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(false)
    expect(grid.setCellValue(rows[0]!, 'qty', 7)).toBe(true)
    expect(rows[0]!.qty).toBe(7)
    grid.dispose()
  })

  it('ends an active edit when its cell policy becomes readonly', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)
    let locked = false
    grid.resolveCellEditPolicy = ({ column }) =>
      locked && column.key === 'name' ? { state: 'readonly', reason: '审批完成' } : undefined

    expect(grid.beginEdit(rows[0]!, 'name')).toBe(true)
    locked = true
    expect(grid.refreshRow(rows[0]!)).toBe(true)

    expect(grid.editingCell).toBe(null)
    expect(rows[0]!.name).toBe('Alpha')
    grid.dispose()
  })

  it('rechecks the active policy after programmatic cell and projection changes', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column, sortable: column.key === 'name' })),
      rows,
      editable: true,
      sortable: true,
      resolveCellEditPolicy: ({ row, rowIndex, column }) => {
        if (column.key !== 'qty') return { state: 'inherit' }
        if (row.name === 'Locked' || rowIndex > 0) return { state: 'disabled' }
        return { state: 'editable' }
      },
    })
    layout(grid)

    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    expect(grid.setCellValue(rows[0]!, 'name', 'Locked')).toBe(true)
    expect(grid.editingCell).toBe(null)

    expect(grid.setCellValue(rows[0]!, 'name', 'Alpha')).toBe(true)
    expect(grid.beginEdit(rows[0]!, 'qty')).toBe(true)
    grid.sort = [{ key: 'name', order: 'desc' }]
    expect(grid.editingCell).toBe(null)

    grid.dispose()
  })

  it('uses tabStop independently from editability when navigating cells', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
      resolveCellEditPolicy: ({ column }) => {
        if (column.key === 'qty') return { state: 'disabled' }
        if (column.key === 'active') return { state: 'readonly', tabStop: true }
        return { state: 'inherit' }
      },
    })
    layout(grid)
    grid.interaction.focusCell(0, 1, { select: true, scroll: false })

    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab' }))).toBe(true)
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 3, edit: null })
    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true)
    expect(grid.editingCell).toBe(null)
    grid.dispose()
  })

  it('moves an active editor across rows that have no tab stops', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const rows = [
      { id: 1, name: 'First', qty: 2, active: true },
      { id: 2, name: 'Skipped', qty: 4, active: false },
      { id: 3, name: 'Third', qty: 6, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column })),
      rows,
      editable: true,
      resolveCellEditPolicy: ({ row, column }) => {
        if (row.id === 2) return { state: 'disabled' }
        if (column.key === 'name') return { state: 'editable' }
        return { state: 'disabled' }
      },
    })
    layout(grid)

    expect(grid.beginEdit(rows[0]!, 'name')).toBe(true)
    inputElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))

    expect(grid.editingCell).toMatchObject({ row: rows[2], key: 'name' })
    expect(grid.debugState()).toMatchObject({ focusedRow: 2, focusedCol: 1 })

    inputElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }))
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'name' })
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 1 })
    grid.dispose()
  })

  it('falls back to readonly when the cell edit policy resolver throws', () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {})
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column })),
      rows,
      editable: true,
      resolveCellEditPolicy: () => { throw new Error('policy failure') },
    })
    layout(grid)

    expect(grid.beginEdit(rows[0]!, 'name')).toBe(false)
    paintGrid(grid)
    paintGrid(grid)
    expect(errorLog).toHaveBeenCalledTimes(1)
    grid.dispose()
  })

  it('keeps collapsed group headers visible and interactive after the last data group closes', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(col => ({ ...col, sortable: col.key === 'active' })),
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
        { id: 2, name: 'Beta', qty: 4, active: false },
        { id: 3, name: 'Gamma', qty: 6, active: true },
      ],
      groupBy: [{ key: 'active', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid)

    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 30 }, type: 'down' })
    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 50 }, type: 'down' })

    expect(grid.dataModel.visibleRowCount()).toBe(0)
    expect(visibleItems(grid)).toEqual(['group:false', 'group:true'])
    expect(grid.effectiveDataState).toBe('ready')
    const painted = paintGrid(grid)
    expect(painted.textCalls.map(call => call.text)).toEqual(expect.arrayContaining([
      'Active: false (1)',
      'Active: true (2)',
    ]))

    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 30 }, type: 'down' })
    expect(visibleItems(grid)).toEqual(['group:false', 'row:Beta', 'group:true'])
    grid.dispose()
  })

  it('treats assigning rows without rowKey as a fresh binding', () => {
    const rows = [
      { id: 1, name: 'Alpha', vendor: 'a' },
      { id: 2, name: 'Beta', vendor: 'a' },
    ]
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [
        {
          key: 'vendor',
          title: 'Vendor',
          type: 'select-grid',
          width: 120,
          valueKey: 'id',
          labelKey: 'name',
          columns: [{ key: 'name', title: 'Name', width: 120 }],
          rows: [
            { id: 'a', name: 'Alpha' },
            { id: 'b', name: 'Beta' },
          ],
        },
        { key: 'name', title: 'Name', type: 'text', width: 120 },
      ],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
      validateCell: ({ key, value }) => key === 'name' && value === '' ? 'Name required' : true,
    })
    layout(grid, 320, 120)

    grid.setSelectedRows([1])
    expect(grid.setCellValue(rowAt(grid, 1), 'name', '')).toBe(false)
    grid.onDoubleClick({ x: 20, y: 50 })
    expect(grid.debugPopupState().activePopup).toBe('dropdown-grid')

    grid.rows = [
      { id: 1, name: 'Alpha 2', vendor: 'a' },
      { id: 2, name: 'Beta 2', vendor: 'a' },
    ]
    layout(grid, 320, 120)

    expect(grid.getSelectionState()).toMatchObject({
      selectedRows: [],
      selectedRowIds: [],
      focusedRow: null,
    })
    expect(grid.editingCell).toBe(null)
    expect(grid.debugPopupState().activePopup).toBe('none')
    expect(grid.getCellErrors()).toEqual([])

    grid.dispose()
  })

  it('refreshes visible rows when rows is assigned with the same array reference', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows,
      rowKey: 'id',
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid)
    expect(grid.dataModel.visibleRows().map(row => row.name)).toEqual(['Alpha'])

    rows.push({ id: 2, name: 'Beta', qty: 4, active: false })
    grid.rows = rows
    layout(grid)

    expect(grid.dataModel.visibleRows().map(row => row.name)).toEqual(['Alpha', 'Beta'])

    grid.dispose()
  })

  it('can select rows by the new rowKey value after rowKey edits', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => c.key === 'id' ? { ...c, editable: true } : { ...c }),
      rows,
      rowKey: 'id',
      rowHeight: 20,
      headerHeight: 20,
      validateCell: ({ key, value }) => key === 'name' && value === '' ? 'Name required' : true,
    })
    layout(grid)

    grid.setSelectedRowIds([2])
    expect(grid.setCellValue(rowAt(grid, 1), 'name', '')).toBe(false)
    expect(grid.getCellErrors()).toMatchObject([
      { row: rows[1], rowId: 2, key: 'name', visible: true },
    ])
    expect(grid.getSelectionState()).toMatchObject({
      selectedRows: [rows[1]],
      selectedRowIds: [2],
    })

    expect(grid.setCellValue(rowAt(grid, 1), 'id', 20)).toBe(true)
    grid.setSelectedRowIds([20])

    expect(grid.getSelectionState()).toMatchObject({
      selectedRows: [rows[1]],
      selectedRowIds: [20],
    })
    expect(grid.getCellErrors()).toEqual([])

    grid.dispose()
  })

  it('refreshes direct row object mutations', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows,
      filters: [{ key: 'name', operator: 'equals', value: 'zhangsan' }],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid)

    expect(grid.dataModel.visibleRows()).toHaveLength(0)

    rows[1]!.name = 'zhangsan'
    expect(grid.refreshRow(rows[1]!)).toBe(true)

    expect(grid.dataModel.visibleRows().map(row => row.id)).toEqual([2])
    expect(grid.refreshRow({ id: 99, name: 'Detached', qty: 1, active: true })).toBe(false)

    grid.dispose()
  })

  it('refreshes row mutations resolved through rowKey', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows,
      rowKey: 'id',
      filters: [{ key: 'name', operator: 'equals', value: 'zhangsan' }],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid)

    expect(grid.getVisibleRows()).toHaveLength(0)

    rows[1]!.name = 'zhangsan'
    expect(grid.refreshRow({ id: 2, name: 'Detached', qty: 0, active: true })).toBe(true)

    expect(grid.getVisibleRows()).toEqual([rows[1]])

    grid.dispose()
  })

  it('updates filtered-out row objects through setCellValue', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const validateCell = vi.fn(() => true)
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows,
      rowKey: 'id',
      filters: [{ key: 'name', operator: 'equals', value: 'zhangsan' }],
      rowHeight: 20,
      headerHeight: 20,
      validateCell,
    })
    layout(grid)

    expect(grid.getVisibleRows()).toHaveLength(0)
    expect(grid.setCellValue(rows[1]!, 'name', 'zhangsan')).toBe(true)

    expect(validateCell).toHaveBeenCalledWith(expect.objectContaining({
      row: rows[1],
      rowId: 2,
      key: 'name',
      value: 'zhangsan',
    }))
    expect(grid.getVisibleRows()).toEqual([rows[1]])

    grid.dispose()
  })

  it('refreshes bulk direct data mutations', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows,
      filters: [{ key: 'name', operator: 'contains', value: 'batch' }],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid)

    expect(grid.dataModel.visibleRows()).toHaveLength(0)

    rows[0]!.name = 'batch-alpha'
    rows[2]!.name = 'batch-gamma'
    grid.refreshData()

    expect(grid.dataModel.visibleRows().map(row => row.id)).toEqual([1, 3])

    grid.dispose()
  })

  it('normalizes programmatic updates to hidden number columns before validation', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true, internalScore: 1 }]
    const validateCell = vi.fn(() => true)
    const grid = new RenderDataGrid<RowData & { internalScore: number }>({
      columns: [
        ...columns.map(c => ({ ...c })),
        { key: 'internalScore', title: 'Internal Score', type: 'number', hidden: true, min: 0, max: 10, decimals: 1 },
      ],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      validateCell,
    })
    layout(grid)

    expect(grid.setCellValue(rowAt(grid, 0), 'internalScore', '99.49')).toBe(true)
    expect(validateCell).toHaveBeenCalledWith(expect.objectContaining({
      key: 'internalScore',
      value: 10,
      originalValue: 1,
      column: expect.objectContaining({ key: 'internalScore' }),
    }))
    expect(rows[0]!.internalScore).toBe(10)

    grid.dispose()
  })

  it('does not let disposed edits close another active input session', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const first = createGrid([{ id: 1, name: 'Alpha', qty: 2, active: true }])
    const second = createGrid([{ id: 2, name: 'Beta', qty: 4, active: false }])
    layout(first)
    layout(second)

    first.onDoubleClick({ x: 50, y: 30 })
    second.onDoubleClick({ x: 50, y: 30 })
    first.dispose()

    expect(InputComposer.instance.hasSession).toBe(true)
    expect(InputComposer.instance.value).toBe('Beta')

    second.dispose()
  })

  it('closes the popup it opened when disposed', () => {
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        key: 'vendor',
        title: 'Vendor',
        type: 'select-grid',
        width: 120,
        valueKey: 'id',
        labelKey: 'name',
        columns: [{ key: 'name', title: 'Name', width: 120 }],
        rows: [{ id: 'a', name: 'Alpha' }],
      }],
      rows: [{ vendor: 'a' }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 120 })

    grid.onDoubleClick({ x: 20, y: 30 })

    expect(grid.debugPopupState().dropdownGrid.visible).toBe(true)

    grid.dispose()

    expect(grid.debugPopupState().dropdownGrid.visible).toBe(false)
  })

  it('closes an owned popup and clears edit state when detached', () => {
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        key: 'vendor',
        title: 'Vendor',
        type: 'select-grid',
        width: 120,
        valueKey: 'id',
        labelKey: 'name',
        columns: [{ key: 'name', title: 'Name', width: 120 }],
        rows: [{ id: 'a', name: 'Alpha' }],
      }],
      rows: [{ vendor: 'a' }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 120 })

    grid.onDoubleClick({ x: 20, y: 30 })

    expect(grid.debugPopupState().dropdownGrid.visible).toBe(true)
    expect(grid.editingCell).toMatchObject({ row: rowAt(grid, 0), key: 'vendor' })
    expect(grid.debugPopupState().activePopup).toBe('dropdown-grid')

    grid.detach()

    expect(grid.debugPopupState().dropdownGrid.visible).toBe(false)
    expect(grid.editingCell).toBe(null)
    expect(grid.debugPopupState().activePopup).toBe('none')
  })

  it('reanchors an open select-grid popup when the grid scrolls', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ vendor: 'a', label: `Row ${i}` }))
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        key: 'vendor',
        title: 'Vendor',
        type: 'select-grid',
        width: 120,
        valueKey: 'id',
        labelKey: 'name',
        columns: [{ key: 'name', title: 'Name', width: 120 }],
        rows: [{ id: 'a', name: 'Alpha' }],
      }],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 120 })

    grid.onDoubleClick({ x: 20, y: 85 })

    expect(grid.debugPopupState().dropdownGrid.visible).toBe(true)
    const before = grid.debugPopupState().dropdownGrid.state!

    grid.onWheel({ pointerId: 0, position: { x: 20, y: 60 }, type: 'wheel', deltaX: 0, deltaY: 1 })

    const after = grid.debugPopupState().dropdownGrid.state!
    expect(after.anchorRect.y).toBe(before.anchorRect.y - 60)
    expect(after.panelY).toBe(before.panelY - 60)

    grid.dispose()
  })

  for (const rejected of [false, true]) it(`confirms an unchanged date only when validation accepts it (rejected=${rejected})`, () => {
    const onCellChange = vi.fn()
    const validateCell = vi.fn(() => rejected ? 'Date is not allowed' : true)
    const grid = new RenderDataGrid({
      columns: [{ key: 'due', title: 'Due', type: 'date', width: 120 }],
      rows: [{ due: '2026-04-13' }], editable: true,
      rowHeight: 20, headerHeight: 20, onCellChange, validateCell,
    })
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 120 })
    grid.onDoubleClick({ x: 20, y: 30 })
    expect(grid.debugPopupState().datePicker.visible).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    expect(validateCell).toHaveBeenCalledOnce()
    expect(grid.debugPopupState().datePicker.visible).toBe(rejected)
    if (!rejected) expect(grid.editingCell).toBe(null)
    expect(onCellChange).not.toHaveBeenCalled()
    grid.dispose()
  })

  it('reanchors an open date popup when the grid scrolls', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ due: '2026-04-13', label: `Row ${i}` }))
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{ key: 'due', title: 'Due', type: 'date', width: 120 }],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 120 })

    grid.onDoubleClick({ x: 20, y: 85 })

    expect(grid.debugPopupState().datePicker.visible).toBe(true)
    const before = grid.debugPopupState().datePicker.state!

    grid.onWheel({ pointerId: 0, position: { x: 20, y: 60 }, type: 'wheel', deltaX: 0, deltaY: 1 })

    const after = grid.debugPopupState().datePicker.state!
    expect(after.anchorRect.y).toBe(before.anchorRect.y - 60)
    expect(after.panelY).toBe(before.panelY - 60)

    grid.dispose()
  })

  it('commits select-grid choices without invalidating visible row caches', () => {
    const rows = [{ vendor: 'a' }]
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        key: 'vendor',
        title: 'Vendor',
        type: 'select-grid',
        width: 120,
        valueKey: 'id',
        labelKey: 'name',
        columns: [{ key: 'name', title: 'Name', width: 120 }],
        rows: [
          { id: 'a', name: 'Alpha' },
          { id: 'b', name: 'Beta' },
        ],
      }],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    const invalidateVisibleRows = vi.spyOn(grid.dataModel, 'invalidateVisibleRows')
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 120 })

    grid.onDoubleClick({ x: 20, y: 30 })
    expect(grid.debugPopupState().dropdownGrid.visible).toBe(true)
    const dropdownGridPopup = PopupManager.instance.current as DropdownGridPopup

    ;(dropdownGridPopup as any)._select({ id: 'b', name: 'Beta' })

    expect(rows[0]!.vendor).toBe('b')
    expect(invalidateVisibleRows).not.toHaveBeenCalledWith('cell')
    expect(FocusManager.instance.current).toBe(grid)
    expect(grid.debugState()).toMatchObject({ focusedRow: 0, focusedCol: 0, edit: null })

    grid.dispose()
  })

  it('commits popup editor choices to the edited row after sorting changes the visible index', () => {
    const rows = [
      { id: 1, vendor: 'a', name: 'Zulu' },
      { id: 2, vendor: 'a', name: 'Alpha' },
    ]
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [
        {
          key: 'vendor',
          title: 'Vendor',
          type: 'select-grid',
          width: 120,
          valueKey: 'id',
          labelKey: 'name',
          columns: [{ key: 'name', title: 'Name', width: 120 }],
          rows: [
            { id: 'a', name: 'Alpha' },
            { id: 'b', name: 'Beta' },
          ],
        },
        { key: 'name', title: 'Name', type: 'text', width: 120, sortable: true },
      ],
      rows,
      rowKey: 'id',
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      editable: true,
    })
    layout(grid, 360, 120)

    grid.onDoubleClick({ x: 20, y: 30 })
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'vendor' })
    expect(grid.debugPopupState().dropdownGrid.visible).toBe(true)

    grid.sortState = { key: 'name', order: 'asc' }
    expect(grid.getVisibleRows().map(row => row.id)).toEqual([2, 1])
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'vendor' })

    const dropdownGridPopup = PopupManager.instance.current as DropdownGridPopup
    ;(dropdownGridPopup as any)._select({ id: 'b', name: 'Beta' })

    expect(rows[0]!.vendor).toBe('b')
    expect(rows[1]!.vendor).toBe('a')

    grid.dispose()
  })

  it('commits popup editor choices to the edited object after sorting without rowKey', () => {
    const rows = [
      { id: 1, vendor: 'a', name: 'Zulu' },
      { id: 2, vendor: 'a', name: 'Alpha' },
    ]
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [
        {
          key: 'vendor',
          title: 'Vendor',
          type: 'select-grid',
          width: 120,
          valueKey: 'id',
          labelKey: 'name',
          columns: [{ key: 'name', title: 'Name', width: 120 }],
          rows: [
            { id: 'a', name: 'Alpha' },
            { id: 'b', name: 'Beta' },
          ],
        },
        { key: 'name', title: 'Name', type: 'text', width: 120, sortable: true },
      ],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid, 360, 120)

    grid.onDoubleClick({ x: 20, y: 30 })
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'vendor' })
    expect(grid.debugPopupState().dropdownGrid.visible).toBe(true)

    grid.sortState = { key: 'name', order: 'asc' }
    expect(grid.getVisibleRows().map(row => row.id)).toEqual([2, 1])
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'vendor' })

    const dropdownGridPopup = PopupManager.instance.current as DropdownGridPopup
    ;(dropdownGridPopup as any)._select({ id: 'b', name: 'Beta' })

    expect(rows[0]!.vendor).toBe('b')
    expect(rows[1]!.vendor).toBe('a')

    grid.dispose()
  })

  it('does not update grid hover while moving inside an open date popup', () => {
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 320, bottom: 120, width: 320, height: 120, toJSON: () => ({}),
    })
    const dispatcher = new EventDispatcher(canvas)
    const rows = Array.from({ length: 10 }, (_, i) => ({ due: '2026-04-13', label: `Row ${i}` }))
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{ key: 'due', title: 'Due', type: 'date', width: 120 }],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 120 })
    dispatcher.addRoot(grid)
    grid.onDoubleClick({ x: 20, y: 85 })

    expect(grid.debugPopupState().datePicker.visible).toBe(true)

    const popupState = grid.debugPopupState().datePicker.state!
    canvas.dispatchEvent(new MouseEvent('mousemove', {
      clientX: popupState.panelX + 10,
      clientY: popupState.panelY + 5,
    }))

    expect(grid.debugState().hoveredRow).toBe(-1)

    dispatcher.dispose()
    grid.dispose()
  })

  it('supports horizontal wheel scrolling when columns overflow', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid, 200, 120)
    const fixedW = 140
    const scrollableContentW = 140
    const maxScrollX = Math.max(0, scrollableContentW - (200 - ImGuiDarkTheme.scrollbarSize - fixedW))

    for (let i = 0; i < 10; i++) {
      grid.onWheel({ pointerId: 0, position: { x: 20, y: 40 }, type: 'wheel', deltaX: 1, deltaY: 0 })
    }

    expect(grid.debugState().scrollX).toBe(maxScrollX)
    grid.dispose()
  })

  it('limits frozen lines to populated rows and paints separate footer boundaries for left and right frozen columns', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40, pinned: 'left' },
        { key: 'name', title: 'Name', type: 'text', width: 180, filterable: true },
        { key: 'qty', title: 'Qty', type: 'number', width: 120 },
        { key: 'active', title: 'Active', type: 'checkbox', width: 60, pinned: 'right' },
      ],
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      filterRowVisible: true,
      filterRowHeight: 24,
      summary: [{ key: 'qty', aggregate: 'sum', label: 'Total' }],
    })
    layout(grid, 240, 160, ImGuiLightTheme)

    const painted = paintGrid(grid, ImGuiLightTheme)
    const leftX = grid.viewport.fixedRegionWidth(grid.visibleColumns)
    const rightX = grid.viewport.viewWidth - grid.viewport.rightFixedRegionWidth(grid.visibleColumns)
    const boundaryHeight = grid.viewport.headerSectionHeight + grid.viewport.totalContentHeight(1)
    const fullHeightShadowRects = vi.mocked(painted.ctx.fillRect).mock.calls.filter(call =>
      Number(call[2]) === 1 && Number(call[3]) === boundaryHeight)

    expect(fullHeightShadowRects.filter(call =>
      Number(call[0]) > leftX && Number(call[0]) <= leftX + 3)).toHaveLength(0)
    expect(fullHeightShadowRects.filter(call =>
      Number(call[0]) < rightX && Number(call[0]) >= rightX - 4)).toHaveLength(4)
    expect(vi.mocked(painted.ctx.lineTo).mock.calls.some(call =>
      Math.abs(Number(call[0]) - leftX) <= 0.5 && Number(call[1]) === boundaryHeight)).toBe(true)
    expect(vi.mocked(painted.ctx.lineTo).mock.calls.some(call =>
      Math.abs(Number(call[0]) - rightX) <= 0.5 && Number(call[1]) === boundaryHeight)).toBe(true)
    expect(painted.strokeStyles).toContain(colorToCSS(ImGuiLightTheme.borderDataStrong))
    expect(painted.fillStyles).not.toContain(colorToCSS({ ...ImGuiLightTheme.elevation.popupShadowColor, a: 0.075 }))
    expect(painted.fillStyles).toContain(colorToCSS({ ...ImGuiLightTheme.elevation.popupShadowColor, a: 0.14 }))

    grid.dispose()
  })

  it('strengthens frozen column shadows only while content continues beneath them', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40, pinned: 'left' },
        { key: 'name', title: 'Name', type: 'text', width: 180 },
        { key: 'qty', title: 'Qty', type: 'number', width: 120 },
        { key: 'active', title: 'Active', type: 'checkbox', width: 60, pinned: 'right' },
      ],
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 240, 120)
    const boundaryHeight = grid.viewport.headerSectionHeight + grid.viewport.totalContentHeight(1)
    const leftX = grid.viewport.fixedRegionWidth(grid.visibleColumns)
    const rightX = grid.viewport.viewWidth - grid.viewport.rightFixedRegionWidth(grid.visibleColumns)
    const shadowRectCount = (
      painted: ReturnType<typeof createRecordingContext>,
      minX: number,
      maxX: number,
    ) => vi.mocked(painted.ctx.fillRect).mock.calls.filter(call =>
      Number(call[0]) >= minX &&
      Number(call[0]) <= maxX &&
      Number(call[2]) === 1 &&
      Number(call[3]) === boundaryHeight
    ).length

    const initialPaint = paintGrid(grid)
    expect(shadowRectCount(initialPaint, leftX + 1, leftX + 4)).toBe(0)
    expect(shadowRectCount(initialPaint, rightX - 4, rightX - 1)).toBe(4)

    grid.viewport.setScrollX(grid.visibleColumns, 60)
    const middlePaint = paintGrid(grid)
    expect(shadowRectCount(middlePaint, leftX + 1, leftX + 4)).toBe(4)
    expect(shadowRectCount(middlePaint, rightX - 4, rightX - 1)).toBe(4)

    grid.viewport.setScrollX(grid.visibleColumns, Number.POSITIVE_INFINITY)
    const endPaint = paintGrid(grid)
    expect(shadowRectCount(endPaint, leftX + 1, leftX + 4)).toBe(4)
    expect(shadowRectCount(endPaint, rightX - 4, rightX - 1)).toBe(0)

    grid.dispose()
  })

  it('does not paint a frozen boundary without a frozen column', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 100 },
        { key: 'name', title: 'Name', type: 'text', width: 180 },
        { key: 'qty', title: 'Qty', type: 'number', width: 120 },
      ],
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 200, 120)

    const painted = paintGrid(grid)

    expect(painted.fillStyles).not.toContain(colorToCSS({ ...ImGuiDarkTheme.elevation.popupShadowColor, a: 0.075 }))
    expect(painted.fillStyles).not.toContain(colorToCSS({ ...ImGuiDarkTheme.elevation.popupShadowColor, a: 0.14 }))

    grid.dispose()
  })

  it('does not paint a frozen boundary when every visible column is frozen', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 80, pinned: 'left' },
        { key: 'name', title: 'Name', type: 'text', width: 120, pinned: 'left' },
      ],
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 240, 120)

    const painted = paintGrid(grid)

    expect(painted.fillStyles).not.toContain(colorToCSS({ ...ImGuiDarkTheme.elevation.popupShadowColor, a: 0.075 }))
    expect(painted.strokeStyles).not.toContain(colorToCSS(ImGuiDarkTheme.borderDataStrong))

    grid.dispose()
  })

  it('does not consume wheel when the grid does not overflow', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid, 320, 120)

    const consumed = grid.onWheel({
      pointerId: 0,
      position: { x: 20, y: 40 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 1,
    })

    expect(consumed).toBe(false)
    expect(grid.debugState().scrollX).toBe(0)
    expect(grid.debugState().scrollY).toBe(0)
    grid.dispose()
  })

  it('contains wheel events at scroll boundaries when the grid overflows', () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      id: index,
      name: `Row ${index}`,
      qty: index,
      active: index % 2 === 0,
    }))
    const grid = createGrid(rows)
    layout(grid, 320, 120)

    const topConsumed = grid.onWheel({
      pointerId: 0,
      position: { x: 20, y: 60 },
      type: 'wheel',
      deltaX: 0,
      deltaY: -1,
    })
    expect(topConsumed).toBe(true)
    expect(grid.debugState().scrollY).toBe(0)

    for (let i = 0; i < 20; i++) {
      grid.onWheel({ pointerId: 0, position: { x: 20, y: 60 }, type: 'wheel', deltaX: 0, deltaY: 1 })
    }
    const bottom = grid.debugState().scrollY
    const bottomConsumed = grid.onWheel({
      pointerId: 0,
      position: { x: 20, y: 60 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 1,
    })

    expect(bottomConsumed).toBe(true)
    expect(grid.debugState().scrollY).toBe(bottom)
    grid.dispose()
  })

  it('repositions the text editor overlay when horizontally scrolled', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid, 200, 120)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 2))).toBe(true)
    const beforeLeft = inputElement().style.left

    grid.onWheel({ pointerId: 0, position: { x: 20, y: 40 }, type: 'wheel', deltaX: 1, deltaY: 0 })

    expect(inputElement().style.left).not.toBe(beforeLeft)
    const visibleRect = grid.editingGeometry.cellVisibleGlobalRect(0, 2)
    const composerX = parseFloat(inputElement().style.left)
    expect(composerX).toBeGreaterThanOrEqual(visibleRect.x)
    expect(composerX).toBeLessThanOrEqual(visibleRect.x + visibleRect.w)
    grid.dispose()
  })

  it('keeps fixed column editor overlay anchored during horizontal scroll', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid, 200, 120)

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)
    const beforeLeft = inputElement().style.left

    grid.onWheel({ pointerId: 0, position: { x: 20, y: 40 }, type: 'wheel', deltaX: 1, deltaY: 0 })

    expect(inputElement().style.left).toBe(beforeLeft)
grid.dispose()
  })
})

describe('RenderDataGrid column reordering', () => {
  it('does not move fixed columns across the boundary', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)

    expect(grid.moveColumn(0, 2)).toBe(false)

    expect(grid.columns[0]!.key).toBe('id')
    expect(grid.columns[1]!.key).toBe('name')
    expect(grid.columns[2]!.key).toBe('qty')
    expect(grid.columns[3]!.key).toBe('active')

    grid.dispose()
  })

  it('keeps scrollable columns out of the fixed region when moved backwards', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)

    expect(grid.moveColumn(2, 0)).toBe(false)

    expect(grid.columns[0]!.key).toBe('id')
    expect(grid.columns[1]!.key).toBe('name')
    expect(grid.columns[2]!.key).toBe('qty')
    expect(grid.columns[3]!.key).toBe('active')

    grid.dispose()
  })

  it('moves columns within the scrollable region', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)

    expect(grid.moveColumn(3, 2)).toBe(true)

    expect(grid.columns[0]!.key).toBe('id')
    expect(grid.columns[1]!.key).toBe('name')
    expect(grid.columns[2]!.key).toBe('active')
    expect(grid.columns[3]!.key).toBe('qty')

    grid.dispose()
  })

  it('does not move columns within the fixed region', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)

    expect(grid.moveColumn(1, 0)).toBe(false)

    expect(grid.columns[0]!.key).toBe('id')
    expect(grid.columns[1]!.key).toBe('name')
    expect(grid.columns[2]!.key).toBe('qty')
    expect(grid.columns[3]!.key).toBe('active')

    grid.dispose()
  })

  it('does nothing when from and to are the same', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)

    expect(grid.moveColumn(1, 1)).toBe(false)

    expect(grid.columns[0]!.key).toBe('id')
    expect(grid.columns[1]!.key).toBe('name')

    expect(grid.moveColumn(-1, 1)).toBe(false)

    grid.dispose()
  })
})

describe('DropdownGridPopup lifecycle', () => {
  it('keeps the hovered row through popup repaint without changing the selected row', () => {
    setPopupTestContext(ImGuiLightTheme, { width: 800, height: 520, dpr: 1 })
    const popup = new DropdownGridPopup()
    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 160 }],
      rows: [
        { id: 'a', name: 'Alpha' },
        { id: 'b', name: 'Beta' },
        { id: 'c', name: 'Gamma' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'b',
      anchor: staticAnchor(30, 30, 180, 28),
      searchable: true,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })
    const layout = (popup as any)._layout(PopupManager.instance.context)
    const grid = (popup as any)._grid as RenderDataGrid<Record<string, any>>
    const x = layout.panelX + layout.popupStyle.padding + 20
    const rowY = layout.panelY + layout.popupStyle.padding + layout.searchH + layout.headerH + layout.itemH / 2
    const popupPaint = vi.spyOn(PopupManager.instance, 'requestPaint')

    popup.onPointerMove({ pointerId: 0, position: { x, y: rowY }, type: 'move' })
    expect(grid.debugState().hoveredRow).toBe(0)
    expect(popupPaint).toHaveBeenCalled()
    paintDropdownGridPopup(popup, ImGuiLightTheme)
    expect(grid.debugState().hoveredRow).toBe(0)

    const requestsBeforeMove = popupPaint.mock.calls.length
    popup.onPointerMove({ pointerId: 0, position: { x, y: rowY + layout.itemH * 2 }, type: 'move' })
    expect(popupPaint.mock.calls.length).toBeGreaterThan(requestsBeforeMove)
    paintDropdownGridPopup(popup, ImGuiLightTheme)
    expect(grid.debugState().hoveredRow).toBe(2)
    expect(popup.selectedValue).toBe('b')

    popup.searchText = 'Al'
    paintDropdownGridPopup(popup, ImGuiLightTheme)
    expect(grid.getVisibleRows()).toHaveLength(1)
    expect(grid.debugState().hoveredRow).toBe(-1)
    popup.dispose()
  })

  it('keeps lookup results above the field when a shorter result would also fit below', () => {
    setPopupTestContext(ImGuiDarkTheme, { width: 600, height: 500, dpr: 1.5 })
    const popup = new DropdownGridPopup()
    const rows = Array.from({ length: 6 }, (_, id) => ({ id, name: 'Item ' + id }))
    popup.open({
      columns: [{ key: 'name', title: 'Name' }], rows, valueKey: 'id', labelKey: 'name',
      selectedValue: '', anchor: staticAnchor(40, 350, 180, 24), searchBehavior: 'external',
      onSelect: vi.fn(), onClose: vi.fn(),
    })
    const before = popup.debugState()
    expect(before.panelY + before.panelH).toBe(346)
    popup.setRows(rows.slice(0, 1))
    const after = popup.debugState()
    expect(after.panelH).toBeLessThan(before.panelH)
    expect(after.panelY + after.panelH).toBe(346)
    expect(popup.debugState({ theme: ImGuiDarkTheme, viewport: { y: 330, width: 600, height: 400, dpr: 1.5 } }).panelY).toBe(378)
    popup.dispose()
  })

  it('sizes the default popup wide enough to show all configured columns without manual resize', () => {
    const popup = new DropdownGridPopup()
    const popupColumns = [
      { key: 'name', title: 'Name', width: 180 },
      { key: 'code', title: 'Code', width: 100 },
      { key: 'category', title: 'Category', width: 100 },
    ]

    setPopupTestContext(ImGuiDarkTheme, { width: 800, height: 520, dpr: 1 })
    popup.open({
      columns: popupColumns,
      rows: [
        { id: 'a', name: 'Alpha', code: 'A001', category: 'Type A' },
        { id: 'b', name: 'Beta', code: 'B001', category: 'Type B' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'a',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: true,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    const state = popup.debugState()
    const popupStyle = derivePopupStyle(ImGuiDarkTheme)
    const totalColumnWidth = popupColumns.reduce((sum, column) => sum + (column.width ?? 0), 0)
    const gridViewWidth = state.panelW - popupStyle.padding * 2

    expect(gridViewWidth).toBeGreaterThanOrEqual(totalColumnWidth)

    popup.dispose()
  })

  it('does not reserve scrollbar gutters when every popup row is visible', () => {
    const popup = new DropdownGridPopup()
    const rows = [
      { id: 'zh', name: 'Chinese' },
      { id: 'en', name: 'English' },
      { id: 'ja', name: 'Japanese' },
      { id: 'ko', name: 'Korean' },
      { id: 'fr', name: 'French' },
    ]

    setPopupTestContext(ImGuiDarkTheme, { width: 800, height: 520, dpr: 1 })
    popup.open({
      columns: [{ key: 'name', title: 'Language', width: 180 }],
      rows,
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'zh',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: false,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    popup.debugState()
    const grid = (popup as any)._grid as RenderDataGrid<Record<string, any>>

    expect(grid.viewport.viewWidth).toBe(grid.viewport.size.width)
    expect(grid.viewport.viewHeight).toBe(grid.viewport.size.height - grid.viewport.headerHeight)
    expect(grid.viewport.totalContentHeight(rows.length)).toBe(grid.viewport.viewHeight)

    popup.dispose()
  })

  it('keeps the full option set visible when reopened with a selected value in range', () => {
    vi.useFakeTimers()
    const popup = new DropdownGridPopup()
    const opts = {
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [
        { id: 'ts', name: 'TypeScript' },
        { id: 'js', name: 'JavaScript' },
        { id: 'rs', name: 'Rust' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'rs',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: false,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    }

    popup.open(opts)

    expect(popup.debugState()).toMatchObject({
      keyboardIndex: 2,
      scrollOffset: 0,
    })
    expect(popup.debugState().filteredRows.map(r => r.id)).toEqual(['ts', 'js', 'rs'])

    popup.dispose()
  })

  it('clears old cursor timers when reopened', () => {
    vi.useFakeTimers()
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval')
    const clearIntervalSpy = vi.spyOn(globalThis, 'clearInterval')
    const popup = new DropdownGridPopup()
    const opts = {
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [{ id: 'ts', name: 'TypeScript' }],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'ts',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: true,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    }

    popup.open(opts)
    popup.open(opts)

    expect(setIntervalSpy).toHaveBeenCalledTimes(2)
    expect(clearIntervalSpy).toHaveBeenCalledTimes(1)

    popup.dispose()

    expect(clearIntervalSpy).toHaveBeenCalledTimes(2)
  })

  it('scrolls the embedded grid when keyboard navigation moves beyond the viewport', () => {
    vi.useFakeTimers()
    const popup = new DropdownGridPopup()
    const opts = {
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: Array.from({ length: 12 }, (_, i) => ({ id: String(i), name: `Option ${i}` })),
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: '0',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: true,
      maxVisibleItems: 3,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    }

    popup.open(opts)
    const input = inputElement()
    for (let i = 0; i < 5; i++) {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
    }

    const state = popup.debugState()
    expect(state.keyboardIndex).toBe(5)
    expect(state.scrollOffset).toBe(3)
    expect(state.gridFocusedRow).toBe(5)

    popup.dispose()
  })

  it('updates selectedValue programmatically and keeps keyboard focus in sync', () => {
    vi.useFakeTimers()
    const popup = new DropdownGridPopup()
    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [
        { id: 'ts', name: 'TypeScript' },
        { id: 'rs', name: 'Rust' },
        { id: 'go', name: 'Go' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'ts',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: true,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    popup.selectedValue = 'go'

    expect(popup.debugState()).toMatchObject({
      selectedValue: 'go',
      keyboardIndex: 2,
      gridFocusedRow: 2,
    })

    popup.dispose()
  })

  it('filters rows when searchText changes programmatically', () => {
    vi.useFakeTimers()
    const popup = new DropdownGridPopup()
    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [
        { id: 'ts', name: 'TypeScript' },
        { id: 'rs', name: 'Rust' },
        { id: 'go', name: 'Go' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'rs',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: true,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    popup.searchText = 'go'

    expect(popup.debugState().filteredRows.map(r => r.id)).toEqual(['go'])
    expect(popup.debugState()).toMatchObject({
      selectedValue: 'rs',
      keyboardIndex: -1,
      gridFocusedRow: -1,
    })

    popup.dispose()
  })

  it('keeps the search caret at the end after typing in the searchable popup', () => {
    vi.useFakeTimers()
    const popup = new DropdownGridPopup()
    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [
        { id: 'ts', name: 'TypeScript' },
        { id: 'rs', name: 'Rust' },
        { id: 'go', name: 'Go' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: '',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: true,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    const ta = inputElement()
    ta.value = 'go'
    ta.selectionStart = 2
    ta.selectionEnd = 2
    ta.dispatchEvent(new Event('input'))

    expect((popup as any)._searchInput.cursorPos).toBe(2)
    expect((popup as any)._searchInput.selStart).toBe(2)
    expect((popup as any)._searchInput.selEnd).toBe(2)
    expect(popup.searchText).toBe('go')

    popup.dispose()
  })

  it('supports caret placement and drag selection in the searchable popup input', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const popup = new DropdownGridPopup()
    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [
        { id: 'ts', name: 'TypeScript' },
        { id: 'rs', name: 'Rust' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: '',
      anchor: staticAnchor(0, 0, 160, 24),
      searchable: true,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    popup.searchText = 'abcdef'
    ;(popup as any)._searchInput.setValue('abcdef')
    const state = popup.debugState()
    const popupStyle = derivePopupStyle(ImGuiDarkTheme)
    const inputStyle = deriveTextInputStyle(ImGuiDarkTheme)
    const searchX = state.panelX + popupStyle.padding
    const searchY = state.panelY + derivePopupStyle(ImGuiDarkTheme).padding

    popup.onPointerDown({
      pointerId: 0,
      position: { x: searchX + inputStyle.padding + 8 * 2, y: searchY + 10 },
      type: 'down',
    }, PopupManager.instance.context)
    expect((popup as any)._searchInput.cursorPos).toBe(2)

    popup.onPointerMove({
      pointerId: 0,
      position: { x: searchX + inputStyle.padding + 8 * 5, y: searchY + 10 },
      type: 'move',
    }, PopupManager.instance.context)
    popup.onPointerUp({
      pointerId: 0,
      position: { x: searchX + inputStyle.padding + 8 * 5, y: searchY + 10 },
      type: 'up',
    }, PopupManager.instance.context)

    expect((popup as any)._searchInput.selStart).toBe(2)
    expect((popup as any)._searchInput.selEnd).toBe(5)

    popup.dispose()
  })

  it('reapplies filtering when rows change programmatically', () => {
    vi.useFakeTimers()
    const popup = new DropdownGridPopup()
    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [
        { id: 'ts', name: 'TypeScript' },
        { id: 'rs', name: 'Rust' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'rs',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: true,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })
    popup.searchText = 'go'

    popup.setRows([
      { id: 'ts', name: 'TypeScript' },
      { id: 'go', name: 'Go' },
    ])

    expect(popup.debugState().filteredRows.map(r => r.id)).toEqual(['go'])
    expect(popup.debugState()).toMatchObject({
      selectedValue: 'rs',
      keyboardIndex: -1,
      gridFocusedRow: -1,
    })

    popup.dispose()
  })

  it('keeps embedded grid sorting disabled so popup row order stays authoritative', () => {
    vi.useFakeTimers()
    const popup = new DropdownGridPopup()
    const opts = {
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [
        { id: 'b', name: 'Beta' },
        { id: 'a', name: 'Alpha' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'b',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: false,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    }

    popup.open(opts)
    popup.onPointerDown({ pointerId: 0, position: { x: 16, y: 34 }, type: 'down' })

    expect(popup.visible).toBe(true)
    expect(popup.debugState().gridSortState).toEqual({ key: '', order: null })
    expect(popup.debugState().filteredRows.map(r => r.id)).toEqual(['b', 'a'])

    popup.dispose()
  })

  it('cancels embedded grid hover when the pointer leaves the popup horizontally', () => {
    const popup = new DropdownGridPopup()
    const popupStyle = derivePopupStyle(ImGuiDarkTheme)
    const inputStyle = deriveTextInputStyle(ImGuiDarkTheme)

    setPopupTestContext(ImGuiDarkTheme)
    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [
        { id: 'ts', name: 'TypeScript' },
        { id: 'js', name: 'JavaScript' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'ts',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: false,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    const state = popup.debugState()
    const rowY = state.panelY + popupStyle.padding + inputStyle.height + inputStyle.height / 2
    const rowX = state.panelX + popupStyle.padding + 10
    popup.onPointerMove({ pointerId: 0, position: { x: rowX, y: rowY }, type: 'move' }, PopupManager.instance.context)

    expect(((popup as any)._grid as RenderDataGrid<Record<string, any>>).debugState().hoveredRow).toBe(0)

    popup.onPointerMove({ pointerId: 0, position: { x: 220, y: rowY }, type: 'move' }, PopupManager.instance.context)

    expect(((popup as any)._grid as RenderDataGrid<Record<string, any>>).debugState().hoveredRow).toBe(-1)

    popup.dispose()
  })

  it('resizes from the bottom-right grip', () => {
    const popup = new DropdownGridPopup()

    setPopupTestContext(ImGuiDarkTheme, { width: 640, height: 480, dpr: 1 })
    popup.open({
      columns: [
        { key: 'name', title: 'Name', width: 120 },
        { key: 'type', title: 'Type' },
      ],
      rows: [
        { id: 'ts', name: 'TypeScript', type: 'Lang' },
        { id: 'js', name: 'JavaScript', type: 'Lang' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'ts',
      anchor: staticAnchor(20, 20, 120, 24),
      searchable: true,
      maxVisibleItems: 4,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    const before = popup.debugState()
    const grip = before.resizeGripRect
    const start = {
      x: grip.x + grip.w / 2,
      y: grip.y + grip.h / 2,
    }
    const end = {
      x: start.x + 80,
      y: start.y + 60,
    }

    popup.onPointerDown({ pointerId: 0, position: start, type: 'down' }, PopupManager.instance.context)
    popup.onPointerMove({ pointerId: 0, position: end, type: 'move' }, PopupManager.instance.context)
    popup.onPointerUp({ pointerId: 0, position: end, type: 'up' }, PopupManager.instance.context)

    const after = popup.debugState()

    expect(after.panelW).toBe(before.panelW + 80)
    expect(after.panelH).toBe(before.panelH + 60)
    expect(after.resizeGripRect.x).toBeGreaterThan(before.resizeGripRect.x)
    expect(after.resizeGripRect.y).toBeGreaterThan(before.resizeGripRect.y)

    popup.dispose()
  })

  it('keeps the resized popup size after close and reopen', () => {
    const popup = new DropdownGridPopup()

    setPopupTestContext(ImGuiDarkTheme, { width: 640, height: 480, dpr: 1 })
    const open = () => popup.open({
      columns: [
        { key: 'name', title: 'Name', width: 120 },
        { key: 'type', title: 'Type' },
      ],
      rows: [
        { id: 'ts', name: 'TypeScript', type: 'Lang' },
        { id: 'js', name: 'JavaScript', type: 'Lang' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'ts',
      anchor: staticAnchor(20, 20, 120, 24),
      searchable: true,
      maxVisibleItems: 4,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    open()
    const before = popup.debugState()
    const grip = before.resizeGripRect
    const start = { x: grip.x + grip.w / 2, y: grip.y + grip.h / 2 }
    const end = { x: start.x + 80, y: start.y + 60 }

    popup.onPointerDown({ pointerId: 0, position: start, type: 'down' }, PopupManager.instance.context)
    popup.onPointerMove({ pointerId: 0, position: end, type: 'move' }, PopupManager.instance.context)
    popup.onPointerUp({ pointerId: 0, position: end, type: 'up' }, PopupManager.instance.context)

    const resized = popup.debugState()
    popup.close()
    open()

    const reopened = popup.debugState()
    expect(reopened.panelW).toBe(resized.panelW)
    expect(reopened.panelH).toBe(resized.panelH)

    popup.dispose()
  })

  it('switches the cursor to resize while hovering the bottom-right grip', () => {
    const popup = new DropdownGridPopup()
    const setCursor = vi.fn()

    setPopupTestContext(ImGuiDarkTheme, { width: 640, height: 480, dpr: 1 }, setCursor)
    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [{ id: 'ts', name: 'TypeScript' }],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'ts',
      anchor: staticAnchor(20, 20, 120, 24),
      searchable: true,
      maxVisibleItems: 4,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    const state = popup.debugState()
    const grip = state.resizeGripRect

    PopupManager.instance.handlePointerMove({
      pointerId: 0,
      position: { x: grip.x + grip.w / 2, y: grip.y + grip.h / 2 },
      type: 'move',
    })

    PopupManager.instance.handlePointerMove({
      pointerId: 0,
      position: { x: state.panelX + 10, y: state.panelY + 10 },
      type: 'move',
    })

    expect(setCursor).toHaveBeenNthCalledWith(1, 'se-resize')
    expect(setCursor).toHaveBeenLastCalledWith('default')

    popup.dispose()
  })

  it('does not flash back to default while continuing to hover the resize grip', () => {
    const popup = new DropdownGridPopup()
    const setCursor = vi.fn()

    setPopupTestContext(ImGuiDarkTheme, { width: 640, height: 480, dpr: 1 }, setCursor)
    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [{ id: 'ts', name: 'TypeScript' }],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'ts',
      anchor: staticAnchor(20, 20, 120, 24),
      searchable: true,
      maxVisibleItems: 4,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    const state = popup.debugState()
    const gripPoint = { x: state.resizeGripRect.x + state.resizeGripRect.w / 2, y: state.resizeGripRect.y + state.resizeGripRect.h / 2 }

    PopupManager.instance.handlePointerMove({
      pointerId: 0,
      position: gripPoint,
      type: 'move',
    })
    PopupManager.instance.handlePointerMove({
      pointerId: 0,
      position: { x: gripPoint.x - 1, y: gripPoint.y - 1 },
      type: 'move',
    })

    expect(setCursor.mock.calls.map(call => call[0])).toEqual(['se-resize'])

    popup.dispose()
  })

  it('resets the resize cursor when the popup closes from the grip state', () => {
    const popup = new DropdownGridPopup()
    const setCursor = vi.fn()

    setPopupTestContext(ImGuiDarkTheme, { width: 640, height: 480, dpr: 1 }, setCursor)
    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [{ id: 'ts', name: 'TypeScript' }],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'ts',
      anchor: staticAnchor(20, 20, 120, 24),
      searchable: true,
      maxVisibleItems: 4,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    const state = popup.debugState()
    const grip = state.resizeGripRect

    popup.onPointerMove({
      pointerId: 0,
      position: { x: grip.x + grip.w / 2, y: grip.y + grip.h / 2 },
      type: 'move',
    }, PopupManager.instance.context)
    popup.close()

    expect(setCursor).toHaveBeenNthCalledWith(1, 'se-resize')
    expect(setCursor).toHaveBeenLastCalledWith('default')

    popup.dispose()
  })

  it('keeps the selected row focused when filtering still includes it', () => {
    vi.useFakeTimers()
    const popup = new DropdownGridPopup()
    const opts = {
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [
        { id: 'ts', name: 'TypeScript' },
        { id: 'js', name: 'JavaScript' },
        { id: 'rs', name: 'Rust' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'rs',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: true,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    }

    popup.open(opts)
    const input = inputElement()
    input.value = 'rust'
    input.dispatchEvent(new Event('input'))

    expect(popup.debugState().filteredRows.map(r => r.id)).toEqual(['rs'])
    expect(popup.debugState()).toMatchObject({
      keyboardIndex: 0,
      gridFocusedRow: 0,
      selectedValue: 'rs',
    })

    popup.dispose()
  })

  it('matches selected values through the popup value boundary', () => {
    vi.useFakeTimers()
    const popup = new DropdownGridPopup()

    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [
        { id: 1, name: 'One' },
        { id: 2, name: 'Two' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: '2',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: false,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })

    expect(popup.debugState()).toMatchObject({
      keyboardIndex: 1,
      gridFocusedRow: 1,
      selectedValue: '2',
    })

    popup.dispose()
  })

  it('keeps no keyboard focus after filtering out the selected value', () => {
    vi.useFakeTimers()
    const popup = new DropdownGridPopup()

    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [
        { id: 'ts', name: 'TypeScript' },
        { id: 'rs', name: 'Rust' },
      ],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'rs',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: true,
      maxVisibleItems: 8,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })
    const input = inputElement()
    input.value = 'type'
    input.dispatchEvent(new Event('input'))

    expect(popup.debugState().filteredRows.map(r => r.id)).toEqual(['ts'])
    expect(popup.debugState()).toMatchObject({
      keyboardIndex: -1,
      gridFocusedRow: -1,
      selectedValue: 'rs',
    })

    popup.dispose()
  })

  it('keeps popup scroll state in sync when the embedded grid handles wheel scrolling', () => {
    vi.useFakeTimers()
    const popup = new DropdownGridPopup()
    const opts = {
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: Array.from({ length: 12 }, (_, i) => ({ id: String(i), name: `Option ${i}` })),
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: '0',
      anchor: staticAnchor(0, 0, 120, 24),
      searchable: true,
      maxVisibleItems: 3,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    }

    popup.open(opts)
    popup.onWheel({ pointerId: 0, position: { x: 16, y: 80 }, type: 'wheel', deltaX: 0, deltaY: 1 })

    const state = popup.debugState()
    expect(state.gridScrollY).toBeGreaterThan(0)
    const _scrollStyle = deriveGridCellStyle(ImGuiDarkTheme)
    expect(state.scrollOffset).toBe(Math.floor(state.gridScrollY / (_scrollStyle.fontSize + _scrollStyle.paddingH * 2)))

    popup.dispose()
  })
})

describe('RenderDataGrid theme contexts', () => {
  it('re-derives layout metrics from the pipeline theme context', () => {
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
    })

    grid.attach(owner)
    grid.layout(constraints)

    const nextTheme = {
      ...ImGuiLightTheme,
      fontSize: ImGuiLightTheme.fontSize + 2,
      framePadding: ImGuiLightTheme.framePadding + 1,
      dataRowHeight: ImGuiLightTheme.dataRowHeight + 4,
      dataHeaderHeight: ImGuiLightTheme.dataHeaderHeight + 4,
    }
    owner.setTheme(nextTheme)
    grid.markNeedsLayout()
    owner.flushLayout()

    const nextStyle = deriveGridCellStyle(nextTheme)
    expect(grid.debugState().rowHeight).toBe(nextStyle.rowHeight)
    expect(grid.debugState().headerHeight).toBe(nextStyle.headerHeight)

    grid.dispose()
  })

  it('recomputes theme-derived row and header heights when relaid out with a new theme context', () => {
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
    })

    layout(grid, 320, 120, ImGuiDarkTheme)
    const before = grid.debugState()

    layout(grid, 320, 120, {
      ...ImGuiLightTheme,
      fontSize: ImGuiLightTheme.fontSize + 2,
      framePadding: ImGuiLightTheme.framePadding + 1,
      dataRowHeight: ImGuiLightTheme.dataRowHeight + 4,
      dataHeaderHeight: ImGuiLightTheme.dataHeaderHeight + 4,
    })
    const after = grid.debugState()

    expect(after.rowHeight).toBeGreaterThan(before.rowHeight)
    expect(after.headerHeight).toBeGreaterThan(before.headerHeight)
    grid.dispose()
  })

  it('preserves explicit row and header heights across relayout with a new theme context', () => {
    const grid = createGrid([{ id: 1, name: 'Alpha', qty: 2, active: true }])
    layout(grid)

    layout(grid, 320, 120, { ...ImGuiLightTheme, fontSize: ImGuiLightTheme.fontSize + 3 })

    expect(grid.rowHeight).toBe(20)
    expect(grid.headerHeight).toBe(20)
    grid.dispose()
  })

  it('uses token-derived header, row, and edit colors while painting', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c, sortable: c.key === 'id' })),
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
        { id: 2, name: 'Beta', qty: 4, active: false },
      ],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      editable: true,
    })
    const style = deriveGridCellStyle(ImGuiLightTheme)
    layout(grid, 320, 120, ImGuiLightTheme)
    grid.sortState = { key: 'id', order: 'asc' }
    grid.selectedRows.add(1)
    grid.interaction.hoveredItemIndex = grid.dataModel.visibleItemIndexForVisibleRow(0)
    grid.interaction.focusedItemIndex = grid.dataModel.visibleItemIndexForVisibleRow(0)
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    const painted = paintGrid(grid, ImGuiLightTheme)

    expect(painted.fillStyles).toContain(colorToCSS(resolveBgColor(style.headerBgState, 'selected')))
    expect(painted.strokeStyles).toContain(colorToCSS(resolveTextColor(style.headerArrowText, 'selected')))
    expect(painted.fillStyles).toContain(colorToCSS(resolveBgColor(style.rowBgState, 'hovered')))
    expect(painted.fillStyles).toContain(colorToCSS(resolveBgColor(style.rowBgState, 'selected')))
    expect(painted.fillStyles).toContain(colorToCSS(resolveBgColor(style.editBgState, 'focused')))
    expect(painted.strokeStyles).toContain(colorToCSS(style.separator))
    expect(painted.strokeStyles).toContain(colorToCSS(style.rowSeparator))
    expect(painted.strokeStyles).toContain(colorToCSS(resolveBgColor(style.editBorderState, 'focused')))

    grid.dispose()
  })

  it('uses token-derived search shell colors and resize-grip colors in the dropdown-grid popup', () => {
    const popup = new DropdownGridPopup()
    const inputStyle = deriveTextInputStyle(ImGuiLightTheme)
    const windowStyle = deriveWindowChromeStyle(ImGuiLightTheme)
    setPopupTestContext(ImGuiLightTheme)
    popup.open({
      columns: [{ key: 'name', title: 'Name', width: 120 }],
      rows: [{ id: 'ts', name: 'TypeScript' }],
      valueKey: 'id',
      labelKey: 'name',
      selectedValue: 'ts',
      anchor: staticAnchor(10, 10, 120, 24),
      searchable: true,
      onSelect: vi.fn(),
      onClose: vi.fn(),
    })
    ;(popup as any)._resizing = true

    const painted = paintDropdownGridPopup(popup, ImGuiLightTheme)

    expect(painted.fillStyles).toContain(colorToCSS(resolveBgColor(inputStyle.inputBg, 'focused')))
    expect(painted.strokeStyles).toContain(colorToCSS(resolveTextColor(windowStyle.gripText, 'pressed')))
    expect(painted.strokeStyles).toContain(colorToCSS(resolveBgColor(inputStyle.inputBorder, 'focused')))

    popup.dispose()
  })

  it('uses cell-border styling for group rows while painting', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns,
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
        { id: 2, name: 'Beta', qty: 4, active: false },
      ],
      groupBy: [{ key: 'active', order: 'asc' }],
      rowHeight: 20,
      headerHeight: 20,
    })
    const style = deriveGridCellStyle(ImGuiLightTheme)
    layout(grid, 320, 120, ImGuiLightTheme)

    const painted = paintGrid(grid, ImGuiLightTheme)

    expect(painted.strokeStyles).toContain(colorToCSS(style.separator))
    expect(painted.strokeStyles).toContain(colorToCSS(style.rowSeparator))

    grid.dispose()
  })

  it('closes an open date popup when its editing cell scrolls out of view', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ due: '2026-04-13', label: `Row ${i}` }))
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{ key: 'due', title: 'Due', type: 'date', width: 120 }],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 120 })

    grid.onDoubleClick({ x: 20, y: 30 })

    expect(grid.debugPopupState().datePicker.visible).toBe(true)
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'due' })

    grid.onWheel({ pointerId: 0, position: { x: 20, y: 60 }, type: 'wheel', deltaX: 0, deltaY: 1 })

    expect(grid.debugPopupState().datePicker.visible).toBe(false)
    expect(grid.editingCell).toBe(null)

    grid.dispose()
  })

  it('closes an open select-grid popup when its editing cell scrolls out of view', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ vendor: 'a', label: `Row ${i}` }))
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        key: 'vendor',
        title: 'Vendor',
        type: 'select-grid',
        width: 120,
        valueKey: 'id',
        labelKey: 'name',
        columns: [{ key: 'name', title: 'Name', width: 120 }],
        rows: [{ id: 'a', name: 'Alpha' }],
      }],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 120 })

    grid.onDoubleClick({ x: 20, y: 30 })

    expect(grid.debugPopupState().dropdownGrid.visible).toBe(true)
    expect(grid.editingCell).toMatchObject({ row: rows[0], key: 'vendor' })

    grid.onWheel({ pointerId: 0, position: { x: 20, y: 60 }, type: 'wheel', deltaX: 0, deltaY: 1 })

    expect(grid.debugPopupState().dropdownGrid.visible).toBe(false)
    expect(grid.editingCell).toBe(null)

    grid.dispose()
  })
})

describe('RenderDataGrid popup ownership', () => {
  it('closes owned editor popups when detached', () => {
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        key: 'status',
        title: 'Status',
        type: 'select',
        options: [{ value: 'open', label: 'Open' }],
      }],
      rows: [{ status: 'open' }],
      editable: true,
    })
    grid.layout({ minWidth: 0, maxWidth: 180, minHeight: 0, maxHeight: 80 }, false, { theme: ImGuiDarkTheme })

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 0))).toBe(true)

    expect(grid.debugPopupState().dropdown.visible).toBe(true)
    expect(grid.debugPopupState().activePopup).toBe('dropdown')

    grid.detach()

    expect(grid.debugPopupState().dropdown.visible).toBe(false)
    expect(grid.debugPopupState().activePopup).toBe('none')
    grid.dispose()
  })

  it('anchors a drop-tree editor popup to the edited cell', () => {
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        key: 'department',
        title: 'Department',
        type: 'text',
        width: 140,
        editor: {
          kind: 'drop-tree',
          roots: [
            {
              key: 'dept-root',
              label: '运营部门',
              selectable: false,
              children: [
                { key: 'marketing', label: '市场组' },
                { key: 'sales', label: '销售组' },
              ],
            },
          ],
        },
      }],
      rows: [{ department: 'marketing' }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 260 }, false, { theme: ImGuiDarkTheme })

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 0))).toBe(true)

    expect(grid.debugPopupState()).toMatchObject({
      activePopup: 'drop-tree',
      dropTree: {
        visible: true,
        state: {
          selectedValue: 'marketing',
          filteredCount: 3,
        },
      },
    })
    const popup = (grid as any)._cellPopupEditors.dropTreePopup as any
    const anchorRect = (grid as any)[GET_POPUP_ANCHOR_RECT]({ row: 0, col: 0 })
    const layoutState = popup._layout(PopupManager.instance.context)

    expect(popup.visible).toBe(true)
    expect(layoutState.panelX).toBeGreaterThanOrEqual(8)
    expect(layoutState.panelX).toBeLessThanOrEqual(anchorRect.x + 8)
    expect(layoutState.panelY).toBeGreaterThan(anchorRect.y)

    grid.dispose()
  })

  it('anchors a drop-tree-grid editor popup to the edited cell', () => {
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{
        key: 'accessory',
        title: 'Accessory',
        type: 'text',
        width: 180,
        editor: {
          kind: 'drop-tree-grid',
          columns: [
            { key: 'name', title: '名称', width: 160 },
            { key: 'code', title: '编码', width: 100 },
          ],
          treeColumnKey: 'name',
          labelKey: 'name',
          roots: [
            {
              key: 'accessories',
              row: { name: '配件', code: 'SKU' },
              selectable: false,
              children: [
                { key: 'usb-c', row: { name: 'USB-C', code: 'SKU001' } },
                { key: 'hdmi', row: { name: 'HDMI', code: 'SKU002' } },
              ],
            },
          ],
        },
      }],
      rows: [{ accessory: 'usb-c' }],
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    grid.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 300 }, false, { theme: ImGuiDarkTheme })

    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 0))).toBe(true)

    expect(grid.debugPopupState()).toMatchObject({
      activePopup: 'drop-tree-grid',
      dropTreeGrid: {
        visible: true,
        state: {
          selectedValue: 'usb-c',
          filteredCount: 3,
        },
      },
    })
    const popup = (grid as any)._cellPopupEditors.dropTreeGridPopup as any
    const anchorRect = (grid as any)[GET_POPUP_ANCHOR_RECT]({ row: 0, col: 0 })
    const layoutState = popup._layout(PopupManager.instance.context)

    expect(popup.visible).toBe(true)
    expect(layoutState.panelX).toBeGreaterThanOrEqual(4)
    expect(layoutState.panelX).toBeLessThanOrEqual(anchorRect.x + 8)
    expect(layoutState.panelY).toBeGreaterThan(anchorRect.y)

    grid.dispose()
  })
})

describe('RenderDataGrid copy/paste/delete', () => {
  let clipboardText = ''

  beforeEach(() => {
    clipboardText = ''
    const mockClipboard = {
      writeText: vi.fn((text: string) => { clipboardText = text; return Promise.resolve() }),
      readText: vi.fn(() => Promise.resolve(clipboardText)),
    }
    Object.defineProperty(navigator, 'clipboard', { value: mockClipboard, writable: true, configurable: true })
  })

  it('copies selected rows as tab-separated text with headers', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.setSelectedRows([0, 1])
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }))

    expect(clipboardText).toContain('ID')
    expect(clipboardText).toContain('Name')
    expect(clipboardText).toContain('Alpha')
    expect(clipboardText).toContain('Beta')

    grid.dispose()
  })

  it.each(['reselect', 'detach', 'dispose'] as const)('handles a pending CRLF paste after %s', async action => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = createGrid(rows)
    layout(grid)
    let finish!: (text: string) => void
    vi.mocked(navigator.clipboard.readText).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    grid.setSelectedRows([0])
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
    if (action === 'reselect') grid.setSelectedRows([1])
    else grid[action]()
    finish('Name\tQty\r\nChanged\t7')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(rows.map(row => [row.name, row.qty])).toEqual([
      action === 'reselect' ? ['Changed', 7] : ['Alpha', 2], ['Beta', 4],
    ])
    if (action !== 'dispose') grid.dispose()
  })

  it.each([true, false])('resolves a pending paste by row key after object reuse (original key retained: %s)', async retained => {
    const recycled = { id: 1, name: 'First' }
    const replacement = { ...recycled }
    const grid = new RenderDataGrid({
      rows: [recycled], rowKey: 'id', editable: true,
      columns: [{ key: 'name', title: 'Name', type: 'text' }],
    })
    try {
      layout(grid)
      grid.setSelectedRows([0])
      clipboardText = 'Name\nChanged'
      grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
      Object.assign(recycled, { id: 3, name: 'Third' })
      grid.rows = retained ? [recycled, replacement] : [recycled]
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(recycled.name).toBe('Third')
      expect(replacement.name).toBe(retained ? 'Changed' : 'First')
    } finally { grid.dispose() }
  })

  it('continues a multi-column paste when the paste itself renames the row', async () => {
    const row = { id: 'old', name: 'First' }
    const grid = new RenderDataGrid({
      rows: [row], rowKey: r => r.id, editable: true,
      columns: [{ key: 'id', title: 'ID', type: 'text' }, { key: 'name', title: 'Name', type: 'text' }],
    })
    try {
      layout(grid)
      grid.setSelectedRows([0])
      clipboardText = 'ID\tName\nnew\tChanged'
      grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(row).toEqual({ id: 'new', name: 'Changed' })
    } finally { grid.dispose() }
  })

  it('skips ambiguous unkeyed references and preserves the other paste offsets', async () => {
    const shared = { name: 'Shared' }, unique = { name: 'Unique' }
    const grid = new RenderDataGrid({
      rows: [shared, shared, unique], editable: true, columns: [{ key: 'name', title: 'Name', type: 'text' }],
    })
    try {
      layout(grid)
      grid.setSelectedRows([0, 2])
      clipboardText = 'Name\nSkipped\nChanged'
      grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
      await new Promise(resolve => setTimeout(resolve, 0))
      expect([shared.name, unique.name]).toEqual(['Shared', 'Changed'])
    } finally { grid.dispose() }
  })

  it.each(['duplicate', 'append-duplicate', 'move', 'remove'] as const)(
    'rechecks an unkeyed paste target after %s', async action => {
      const a = { name: 'A' }, b = { name: 'B' }
      const grid = new RenderDataGrid({
        rows: [a, b], editable: true, columns: [{ key: 'name', title: 'Name', type: 'text' }],
      })
      try {
        layout(grid)
        grid.setSelectedRows([0, 1])
        clipboardText = 'Name\nChanged A\nChanged B'
        grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
        if (action === 'duplicate') grid.rows = [a, b, a]
        if (action === 'append-duplicate') grid.addRows([a])
        if (action === 'move') grid.rows = [b, a]
        if (action === 'remove') grid.rows = [b]
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(a.name).toBe(action === 'move' ? 'Changed A' : 'A')
        expect(b.name).toBe('Changed B')
      } finally { grid.dispose() }
    },
  )

  it('stops a multi-column paste if the first cell write makes its row ambiguous', async () => {
    const row = { first: 'A', second: 'B' }
    const grid = new RenderDataGrid({
      rows: [row], editable: true,
      columns: [{ key: 'first', title: 'First', type: 'text' }, { key: 'second', title: 'Second', type: 'text' }],
      onCellChange: (_row, key) => { if (key === 'first') grid.addRows([row]) },
    })
    try {
      layout(grid)
      grid.setSelectedRows([0])
      clipboardText = 'First\tSecond\nChanged\tSkipped'
      grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(grid.rows).toHaveLength(2)
      expect(row).toEqual({ first: 'Changed', second: 'B' })
    } finally { grid.dispose() }
  })

  it('adds rows at the end by default', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)

    grid.addRows([
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ])

    expect(grid.rows.length).toBe(3)
    expect(grid.rows[1]!.name).toBe('Beta')
    expect(grid.rows[2]!.name).toBe('Gamma')

    grid.dispose()
  })

  it('adds rows at a specific source index', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.addRows([{ id: 2, name: 'Beta', qty: 4, active: false }], 1)

    expect(grid.rows.length).toBe(3)
    expect(grid.rows[1]!.name).toBe('Beta')

    grid.dispose()
  })

  it('adds rows through the explicit source index API', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = createGrid(rows)
    layout(grid)

    expect(grid.addRowsAtSourceIndex([{ id: 2, name: 'Beta', qty: 4, active: false }], 1)).toBe(true)

    expect(grid.rows.map(row => row.name)).toEqual(['Alpha', 'Beta', 'Gamma'])

    grid.dispose()
  })

  it('removes selected rows and clears selection', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.setSelectedRows([1])
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Delete' }))

    expect(grid.rows.length).toBe(2)
    expect(grid.rows[0]!.name).toBe('Alpha')
    expect(grid.rows[1]!.name).toBe('Gamma')
    expect(grid.selectedRows.size).toBe(0)

    grid.dispose()
  })

  it('removes multiple rows by index', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
      { id: 4, name: 'Delta', qty: 8, active: false },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.removeRows([1, 3])

    expect(grid.rows.length).toBe(2)
    expect(grid.rows[0]!.name).toBe('Alpha')
    expect(grid.rows[1]!.name).toBe('Gamma')

    grid.dispose()
  })

  it('deletes the selected visible row after sorting', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c, sortable: c.key === 'name' })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      editable: true,
    })
    layout(grid)
    grid.sortState = { key: 'name', order: 'desc' }

    grid.setSelectedRows([0])
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Delete' }))

    expect(grid.rows.map(row => row.name)).toEqual(['Alpha', 'Beta'])

    grid.dispose()
  })

  it('recomputes sorted visible rows after paste changes a sorted cell', async () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c, sortable: c.key === 'name' })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      editable: true,
    })
    layout(grid)
    grid.sortState = { key: 'name', order: 'asc' }
    clipboardText = 'Name\nZulu'

    grid.setSelectedRows([0])
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(visibleNames(grid)).toEqual(['Beta', 'Zulu'])

    grid.dispose()
  })

  it('records validation errors when paste rejects a cell', async () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
      validateCell: ({ key, value }) => key === 'name' && value === 'Bad' ? 'Rejected paste' : true,
    })
    layout(grid)
    clipboardText = 'Name\nBad'

    grid.setSelectedRows([0])
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(rows[0]!.name).toBe('Alpha')
    expect(grid.getCellErrors()).toMatchObject([{ row: rows[0], key: 'name', message: 'Rejected paste', visible: true }])

    grid.dispose()
  })

  it('keeps paste and delete scoped to row selection mode', async () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
      selectionMode: 'range',
    })
    layout(grid)
    clipboardText = 'Name\nZulu'

    grid.selectRange({ startRow: 0, startCol: 0, endRow: 1, endCol: 1 }, { scroll: false })
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Delete' }))
    await Promise.resolve()

    expect((navigator.clipboard.readText as any)).not.toHaveBeenCalled()
    expect(grid.rows.map(row => row.name)).toEqual(['Alpha', 'Beta'])

    grid.selectCell(0, 1, { scroll: false })
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
    await Promise.resolve()

    expect((navigator.clipboard.readText as any)).not.toHaveBeenCalled()
    expect(grid.rows.map(row => row.name)).toEqual(['Alpha', 'Beta'])

    grid.dispose()
  })
})

describe('RenderDataGrid filtering', () => {
  it('filters rows by column value', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.setFilterValue('name', 'a')

    expect(grid.rows.length).toBe(3)
    const debugState = grid.debugState()
    expect(debugState.scrollY).toBe(0)

    grid.dispose()
  })

  it('clears all filters', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.setFilterValue('name', 'Alpha')
    grid.clearAllFilters()

    expect(grid.getFilterValue('name')).toBe('')

    grid.dispose()
  })

  it('combines multiple column filters with AND logic', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Alpha', qty: 6, active: false },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.setFilterValue('name', 'Alpha')
    grid.setFilterValue('active', 'true')

    expect(grid.rows.length).toBe(3)

    grid.dispose()
  })

  it('recomputes filtered visible rows after adding rows', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = createGrid(rows)
    layout(grid)
    grid.setFilterValue('name', 'Alpha')

    grid.addRows([{ id: 3, name: 'Alpha Two', qty: 6, active: true }])

    expect(visibleNames(grid)).toEqual(['Alpha', 'Alpha Two'])

    grid.dispose()
  })

  it('recomputes sorted visible rows after editing a sorted cell', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(c => ({ ...c, sortable: c.key === 'name' })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
    })
    layout(grid)
    grid.sortState = { key: 'name', order: 'asc' }

    grid.setCellValue(rowAt(grid, 0), 'name', 'Zulu')

    expect(visibleNames(grid)).toEqual(['Beta', 'Zulu'])

    grid.dispose()
  })
})

describe('RenderDataGrid client-grade data projection', () => {
  it('combines structured filters with quick filter', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = createGrid(rows)
    layout(grid)

    grid.setFilters([{ key: 'qty', operator: 'gte', value: 4 }])
    grid.setQuickFilter('a')

    expect(visibleNames(grid)).toEqual(['Beta', 'Gamma'])
    expect(grid.debugState()).toMatchObject({
      filters: [{ key: 'qty', operator: 'gte', value: 4 }],
      quickFilter: 'a',
    })

    grid.dispose()
  })

  it('uses displayed cell text for quick filter and refreshes when the resolver changes', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      getCellDisplayText: ({ column, row, defaultDisplayText }) =>
        column.key === 'active'
          ? (row.active ? 'Enabled' : 'Disabled')
          : defaultDisplayText,
    })
    layout(grid)

    grid.setQuickFilter('Disabled')
    expect(visibleNames(grid)).toEqual(['Beta'])

    grid.getCellDisplayText = ({ column, row, defaultDisplayText }) =>
      column.key === 'active'
        ? (row.active ? 'Disabled' : 'Enabled')
        : defaultDisplayText

    expect(visibleNames(grid)).toEqual(['Alpha'])

    grid.dispose()
  })

  it('sorts by multiple descriptors stably', () => {
    const rows = [
      { id: 1, name: 'Zulu', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Alpha', qty: 4, active: true },
    ]
    const sortableColumns = columns.map(column => ({ ...column, sortable: true }))
    const grid = new RenderDataGrid<RowData>({
      columns: sortableColumns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      sort: [
        { key: 'qty', order: 'desc' },
        { key: 'name', order: 'asc' },
      ],
    })
    layout(grid)

    expect(visibleNames(grid)).toEqual(['Alpha', 'Beta', 'Zulu'])
    expect(grid.debugState().sort).toEqual([
      { key: 'qty', order: 'desc' },
      { key: 'name', order: 'asc' },
    ])

    grid.dispose()
  })

  it('preserves hidden columns when applying partial column state', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => column.key === 'name'
        ? { ...column, hidden: true }
        : { ...column }
      ),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid)

    grid.setColumnState([{ key: 'name', width: 140 }])

    expect(grid.getColumnState().find(column => column.key === 'name')).toMatchObject({
      key: 'name',
      hidden: true,
      width: 140,
    })
    expect(grid.visibleColumns.map(column => column.key)).not.toContain('name')

    grid.dispose()
  })

  it('rejects partially numeric clipboard values without truncating them', async () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = createGrid(rows)
    layout(grid)
    Object.defineProperty(navigator, 'clipboard', {
      value: { readText: vi.fn(() => Promise.resolve('Qty\n12abc')) },
      writable: true,
      configurable: true,
    })

    grid.setSelectedRows([0])
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(rows[0]!.qty).toBe(2)
    expect(grid.getCellErrors()).toMatchObject([
      { row: rows[0], key: 'qty', message: '请输入有效数字', value: '12abc', visible: true },
    ])
    grid.dispose()
  })

  it('skips readonly and disabled cells during row paste', async () => {
    const rows = [
      { id: 1, name: 'Locked', qty: 2, active: true },
      { id: 2, name: 'Open', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
      resolveCellEditPolicy: ({ row, column }) => row.id === 1 && column.key === 'name'
        ? { state: 'readonly' }
        : row.id === 2 && column.key === 'qty'
          ? { state: 'disabled' }
          : { state: 'inherit' },
    })
    layout(grid)
    const pasteText = 'Name\tQty\nChanged locked\t7\nChanged open\t8'
    Object.defineProperty(navigator, 'clipboard', {
      value: { readText: vi.fn(() => Promise.resolve(pasteText)) },
      writable: true,
      configurable: true,
    })

    grid.setSelectedRows([0, 1])
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
    await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(rows).toEqual([
      { id: 1, name: 'Locked', qty: 7, active: true },
      { id: 2, name: 'Changed open', qty: 4, active: false },
    ])
    grid.dispose()
  })

  it('uses replacement columns as the reset baseline', () => {
    const rows = [{ old: 'legacy', name: 'Alpha', qty: 2 }]
    const grid = new RenderDataGrid<Record<string, any>>({
      columns: [{ key: 'old', title: 'Old', type: 'text', width: 40 }],
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid)

    grid.columns = [
      { key: 'name', title: 'Name', type: 'text', width: 120 },
      { key: 'qty', title: 'Qty', type: 'number', width: 80, hidden: true },
    ]
    layout(grid)

    grid.setColumnState([
      { key: 'name', width: 200, hidden: true },
      { key: 'qty', width: 90, hidden: false, pinned: 'right' },
    ])
    layout(grid)
    expect(grid.getColumnState()).toMatchObject([
      { key: 'name', width: 200, hidden: true },
      { key: 'qty', width: 90, hidden: false, pinned: 'right' },
    ])

    grid.resetColumnState()
    layout(grid)

    expect(grid.getColumnState()).toMatchObject([
      { key: 'name', width: 120, hidden: false, pinned: false },
      { key: 'qty', width: 80, hidden: true, pinned: false },
    ])

    grid.setColumnState([{ key: 'name', width: 210 }])
    layout(grid)
    grid.resetColumnWidths()
    layout(grid)

    expect(grid.getColumnState().find(column => column.key === 'name')).toMatchObject({
      key: 'name',
      width: 120,
    })

    grid.dispose()
  })

  it('exposes stable selection state and programmatic cell/range APIs', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid)

    grid.selectCell(1, 2, { scroll: false })
    expect(grid.getSelectionState()).toMatchObject({
      mode: 'cell',
      selectedRows: [],
      currentCell: { row: rows[1], key: 'qty' },
      selectedRanges: [{ startRow: rows[1], startKey: 'qty', endRow: rows[1], endKey: 'qty' }],
      focusedRow: rows[1],
      focusedKey: 'qty',
    })
    expect(grid.getSelectedRow()).toBeNull()
    expect(grid.getCurrentCell()).toMatchObject({ row: rows[1], key: 'qty' })
    expect(grid.getCurrentRow()).toBe(rows[1])
    expect(grid.getCurrentColumn()?.key).toBe('qty')
    expect(grid.getCurrentKey()).toBe('qty')
    expect(grid.getFocusedCell()).toMatchObject({ row: rows[1], key: 'qty' })
    expect(grid.getFocusedRow()).toBe(rows[1])
    expect(grid.getFocusedColumn()?.key).toBe('qty')
    expect(grid.getFocusedKey()).toBe('qty')

    grid.selectRange({ startRow: 2, startCol: 3, endRow: 0, endCol: 1 }, { scroll: false })
    expect(grid.getSelectionState()).toMatchObject({
      mode: 'range',
      currentCell: { row: rows[0], key: 'name' },
      selectedRanges: [{ startRow: rows[0], startKey: 'name', endRow: rows[2], endKey: 'active' }],
      focusedRow: rows[0],
      focusedKey: 'name',
    })

    grid.selectRange({
      startRow: Number.NaN,
      startCol: Number.POSITIVE_INFINITY,
      endRow: -1,
      endCol: 999,
    }, { scroll: false })
    expect(grid.getSelectionState().selectedRanges).toEqual([
      {
        startRow: rows[0],
        startKey: 'id',
        startColumn: columns[0],
        endRow: rows[0],
        endKey: 'active',
        endColumn: columns[3],
      },
    ])
    const stateBeforeInvalidCell = grid.getSelectionState()

    grid.selectCell(Number.NaN, 1, { scroll: false })
    expect(grid.getSelectionState()).toEqual(stateBeforeInvalidCell)

    grid.clearSelection()
    expect(grid.getSelectionState()).toMatchObject({
      selectedRows: [],
      currentCell: null,
      selectedRanges: [],
    })

    grid.setSelectedRows([1])
    expect(grid.getSelectionState()).toMatchObject({
      mode: 'row',
      selectedRows: [rows[1]],
      currentCell: null,
      selectedRanges: [],
    })
    expect(grid.getSelectedRows()).toEqual([rows[1]])
    expect(grid.getSelectedRow()).toBe(rows[1])

    grid.dispose()
  })

  it('focusRow selects the row and scrolls it into view by default', () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({
      id: index + 1,
      name: `Row ${index + 1}`,
      qty: index,
      active: index % 2 === 0,
    }))
    const grid = createGrid(rows)
    grid.selectionMode = 'range'
    layout(grid, 320, 100)

    expect(grid.focusRow(rows[20]!, { scroll: true })).toBe(true)
    expect(grid.getSelectionState()).toMatchObject({
      mode: 'row',
      selectedRows: [rows[20]],
      focusedRow: rows[20],
    })
    expect(grid.debugState().scrollY).toBeGreaterThan(0)

    const previousScrollY = grid.debugState().scrollY
    expect(grid.focusRow(rows[10]!, { select: false, scroll: false })).toBe(true)
    expect(grid.getSelectionState()).toMatchObject({
      mode: 'row',
      selectedRows: [rows[20]],
      focusedRow: rows[10],
    })
    expect(grid.debugState().scrollY).toBe(previousScrollY)

    grid.dispose()
  })

  it('emits object-first selection, current cell, and focused cell changes', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const onSelectionChange = vi.fn()
    const onCurrentCellChange = vi.fn()
    const onFocusedCellChange = vi.fn()
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      onSelectionChange,
      onCurrentCellChange,
      onFocusedCellChange,
    })
    layout(grid)

    grid.selectCell(rows[1]!, 'qty', { scroll: false })

    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({
      selectedRow: null,
      currentCell: expect.objectContaining({ row: rows[1], key: 'qty' }),
      focusedCell: expect.objectContaining({ row: rows[1], key: 'qty' }),
      state: expect.objectContaining({
        currentCell: expect.objectContaining({ row: rows[1], key: 'qty' }),
        focusedRow: rows[1],
        focusedKey: 'qty',
      }),
    }))
    expect(onCurrentCellChange).toHaveBeenLastCalledWith(expect.objectContaining({
      row: rows[1],
      key: 'qty',
    }))
    expect(onFocusedCellChange).toHaveBeenLastCalledWith(expect.objectContaining({
      row: rows[1],
      key: 'qty',
    }))

    grid.setSelectedRows([rows[2]!])

    expect(onSelectionChange).toHaveBeenLastCalledWith(expect.objectContaining({
      selectedRow: rows[2],
      currentCell: null,
      focusedCell: expect.objectContaining({ row: rows[2] }),
      state: expect.objectContaining({
        selectedRows: [rows[2]],
        currentCell: null,
        focusedRow: rows[2],
      }),
    }))
    expect(onCurrentCellChange).toHaveBeenLastCalledWith(null)
    const callCount = onSelectionChange.mock.calls.length

    grid.setSelectedRows([rows[2]!])

    expect(onSelectionChange).toHaveBeenCalledTimes(callCount)

    grid.dispose()
  })

  it('clears coordinate selection on projection changes and keeps row selection source-stable through filters', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column, sortable: true, filterable: true })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      selectionMode: 'range',
    })
    layout(grid)

    grid.selectRange({ startRow: 0, startCol: 0, endRow: 1, endCol: 2 }, { scroll: false })
    grid.setQuickFilter('Beta')

    expect(grid.interaction.getSelectionState()).toMatchObject({
      mode: 'range',
      selectedRows: [],
      selectedSourceRows: [],
      currentCell: null,
      selectedRanges: [],
    })

    grid.clearAllFilters()
    grid.selectRange({ startRow: 0, startCol: 0, endRow: 1, endCol: 2 }, { scroll: false })
    grid.setColumnState(grid.getColumnState().map(column =>
      column.key === 'active' ? { ...column, hidden: true } : column
    ))

    expect(grid.interaction.getSelectionState()).toMatchObject({
      currentCell: null,
      selectedRanges: [],
    })

    grid.setSelectedRows([1])
    grid.setQuickFilter('Beta')

    expect(grid.interaction.getSelectionState()).toMatchObject({
      mode: 'row',
      selectedRows: [0],
      selectedSourceRows: [1],
    })

    grid.sortState = { key: 'name', order: 'asc' }

    expect(grid.interaction.getSelectionState()).toMatchObject({
      selectedRows: [0],
      selectedSourceRows: [1],
      currentCell: null,
      selectedRanges: [],
      focusedRow: 0,
    })

    grid.dispose()
  })

  it('captures and restores view presets including column filters', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column, sortable: true, filterable: true })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
    })
    layout(grid)

    grid.setColumnState(grid.getColumnState().map(column => {
      if (column.key === 'active') return { ...column, hidden: true }
      if (column.key === 'qty') return { ...column, pinned: 'right' }
      return column
    }))
    grid.sort = [{ key: 'qty', order: 'desc' }]
    grid.setFilters([{ key: 'qty', operator: 'gte', value: 4 }])
    grid.setColumnFilters([{ key: 'name', value: 'Al' }])
    grid.setQuickFilter('enabled')
    const preset = grid.getViewPreset()

    grid.resetColumnState()
    grid.sort = []
    grid.clearAllFilters()

    grid.applyViewPreset(preset)

    expect(grid.getColumnState().find(column => column.key === 'active')?.hidden).toBe(true)
    expect(grid.getColumnState().find(column => column.key === 'qty')?.pinned).toBe('right')
    expect(grid.sort).toEqual([{ key: 'qty', order: 'desc' }])
    expect(grid.getFilters()).toEqual([{ key: 'qty', operator: 'gte', value: 4 }])
    expect(grid.getColumnFilters()).toEqual([{ key: 'name', value: 'Al' }])
    expect(grid.quickFilter).toBe('enabled')

    grid.dispose()
  })

  it('names blank column chooser entries without changing the headers', () => {
    setPopupTestContext(ImGuiDarkTheme, { width: 850, height: 750, dpr: 1 })
    const grid = new RenderDataGrid({
      rows: [{ id: 1 }], columns: [
        { type: 'text', key: 'edit', title: ' ', action: { label: 'Edit', invoke: vi.fn() } },
        { type: 'custom', key: 'remove', title: '', render: () => 'Remove' },
      ],
    })
    layout(grid)
    grid.openColumnMenu('edit')
    const popup = PopupManager.instance.current as any
    const chooser = popup.itemRect('column-chooser')
    popup.onPointerDown({ pointerId: 1, type: 'down',
      position: { x: chooser.x + 10, y: chooser.y + 8 } }, PopupManager.instance.context)
    const painted = createRecordingContext()
    const child = PopupManager.instance.current as any
    child.paint(painted.context)
    expect(painted.textCalls.map(call => call.text)).toEqual(expect.arrayContaining(['Edit', 'remove']))
    expect(grid.columns.map(column => column.title)).toEqual([' ', ''])
    grid.dispose()
  })

  it('opens a header column menu and applies menu actions', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column, sortable: true, filterable: column.key === 'name' })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
    })
    layout(grid)
    setPopupTestContext()

    expect(grid.onContextMenu({ x: 60, y: 10 })).toBe(true)
    expect(grid.debugPopupState()).toMatchObject({
      activePopup: 'column-menu',
      columnMenu: { visible: true, columnKey: 'name' },
    })

    let popup = PopupManager.instance.current as any
    let rect = popup.itemRect('sort-desc')
    popup.onPointerDown({
      pointerId: 0,
      position: { x: rect.x + 8, y: rect.y + rect.height / 2 },
      type: 'down',
    }, PopupManager.instance.context)

    expect(grid.sort).toEqual([{ key: 'name', order: 'desc' }])
    expect(PopupManager.instance.current).toBe(null)

    expect(grid.openColumnMenu('name')).toBe(true)
    popup = PopupManager.instance.current as any
    // The menu is taller than the viewport; keyboard navigation reveals the row.
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'End' }), PopupManager.instance.context)
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowUp' }), PopupManager.instance.context)
    rect = popup.itemRect('hide-column')
    expect(rect).toBeTruthy()
    popup.onPointerDown({
      pointerId: 0,
      position: { x: rect.x + 8, y: rect.y + rect.height / 2 },
      type: 'down',
    }, PopupManager.instance.context)

    expect(grid.getColumnState().find(column => column.key === 'name')?.hidden).toBe(true)
    expect(grid.debugPopupState().activePopup).toBe('none')

    grid.dispose()
  })

  it('auto-fits column widths from content and resets them to defaults', () => {
    const rows = [
      { id: 1, name: 'Short', qty: 2, active: true },
      { id: 2, name: 'Very long repository display name', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40 },
        { key: 'name', title: 'Name', type: 'text', width: 60, minWidth: 50 },
        { key: 'qty', title: 'Qty', type: 'number', width: 60 },
      ],
      rows,
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 260, 120)

    expect(grid.viewport.colWidths[1]).toBe(60)
    expect(grid.autoFitColumn('name')).toBe(true)
    layout(grid, 260, 120)

    expect(grid.viewport.colWidths[1]).toBeGreaterThan(160)
    expect(grid.getColumnState().find(column => column.key === 'name')).toMatchObject({
      widthMode: 'interactive',
    })

    grid.resetColumnWidths()
    layout(grid, 260, 120)

    expect(grid.viewport.colWidths[1]).toBe(60)

    grid.dispose()
  })

  it('uses autoContent and stretch width modes during DataGrid layout', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40, widthMode: 'fixed' },
        { key: 'name', title: 'Name', type: 'text', widthMode: 'autoContent' },
        { key: 'qty', title: 'Qty', type: 'number', minWidth: 70, widthMode: 'stretch' },
      ],
      rows: [
        { id: 1, name: 'Long content value', qty: 2, active: true },
      ],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 320, 120)

    expect(grid.viewport.colWidths[0]).toBe(40)
    expect(grid.viewport.colWidths[1]).toBeGreaterThan(110)
    expect(grid.viewport.colWidths[2]).toBeGreaterThan(70)
    expect(grid.viewport.totalContentWidth()).toBeGreaterThan(250)

    grid.dispose()
  })

  it('auto-fits a column by double-clicking its header separator', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40 },
        { key: 'name', title: 'Name', type: 'text', width: 60, minWidth: 50 },
        { key: 'qty', title: 'Qty', type: 'number', width: 60 },
      ],
      rows: [
        { id: 1, name: 'Very long repository display name', qty: 2, active: true },
      ],
      autoFitColumns: true,
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 260, 120)

    grid.onDoubleClick({ x: 100, y: 10 })
    layout(grid, 260, 120)

    expect(grid.viewport.colWidths[1]).toBeGreaterThan(160)

    grid.dispose()
  })

  it('does not auto-fit a column by double-clicking a header separator unless enabled', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40 },
        { key: 'name', title: 'Name', type: 'text', width: 60, minWidth: 50 },
        { key: 'qty', title: 'Qty', type: 'number', width: 60 },
      ],
      rows: [
        { id: 1, name: 'Very long repository display name', qty: 2, active: true },
      ],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 260, 120)

    grid.onDoubleClick({ x: 100, y: 10 })
    layout(grid, 260, 120)

    expect(grid.viewport.colWidths[1]).toBe(60)

    grid.dispose()
  })

  it('shows a full-height themed resize affordance and cursor before and during drag', () => {
    const setCursor = vi.fn()
    const owner = new PipelineOwner({ setCursor }, ImGuiDarkTheme)
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40 },
        { key: 'name', title: 'Name', type: 'text', width: 80 },
        { key: 'qty', title: 'Qty', type: 'number', width: 60 },
      ],
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      summary: [{ key: 'qty', aggregate: 'sum', label: 'Total' }],
    })
    grid.attach(owner)
    layout(grid, 260, 140)
    const separatorX = grid.viewport.cellX(grid.visibleColumns, grid.globalOffset.x, 1) + grid.viewport.colWidths[1]!
    const guideBottom = grid.viewport.headerSectionHeight + grid.viewport.viewHeight + grid.footerHeight
    const tokens = deriveGridCellStyle(ImGuiDarkTheme)

    grid.onPointerMove({ pointerId: 0, position: { x: separatorX, y: 10 }, type: 'move' })

    expect(grid.viewport.hoveredResizeCol).toBe(1)
    expect(setCursor).toHaveBeenLastCalledWith('col-resize')
    const hoveredPaint = paintGrid(grid)
    expect(hoveredPaint.fillStyles).toContain(colorToCSS({ ...tokens.resizeGlow, a: Math.min(tokens.resizeGlow.a, 0.08) }))
    expect(hoveredPaint.strokeStyles).toContain(colorToCSS({ ...tokens.resizeActiveColor, a: Math.min(tokens.resizeActiveColor.a, 0.78) }))
    expect(vi.mocked(hoveredPaint.ctx.lineTo).mock.calls.some(call =>
      Math.abs(Number(call[0]) - separatorX) <= 1 && Math.abs(Number(call[1]) - guideBottom) <= 1)).toBe(true)

    grid.onPointerDown({ pointerId: 0, position: { x: separatorX, y: 10 }, type: 'down' })
    grid.onPointerMove({ pointerId: 0, position: { x: separatorX + 20, y: 10 }, type: 'move' })

    const activePaint = paintGrid(grid)
    expect(activePaint.fillStyles).toContain(colorToCSS(tokens.resizeGlow))
    expect(activePaint.strokeStyles).toContain(colorToCSS(tokens.resizeActiveColor))
    expect(vi.mocked(activePaint.ctx.lineTo).mock.calls.some(call =>
      Math.abs(Number(call[0]) - separatorX - 20) <= 1 && Math.abs(Number(call[1]) - guideBottom) <= 1)).toBe(true)

    grid.onPointerUp({ pointerId: 0, position: { x: separatorX + 20, y: 10 }, type: 'up' })
    layout(grid, 260, 140)
    expect(grid.viewport.hoveredResizeCol).toBe(1)
    expect(setCursor).toHaveBeenLastCalledWith('col-resize')

    grid.onPointerLeave({ pointerId: 0, position: { x: separatorX + 20, y: 10 }, type: 'move' })
    expect(grid.viewport.hoveredResizeCol).toBe(-1)
    expect(setCursor).toHaveBeenLastCalledWith('default')

    grid.detach()
    grid.dispose()
  })

  it('persists drag-resized width without mutating the source column definitions', () => {
    const sourceColumns: GridColumnDef<RowData>[] = [
      { key: 'id', title: 'ID', type: 'number', width: 40 },
      { key: 'name', title: 'Name', type: 'text', width: 80, minWidth: 50 },
      { key: 'qty', title: 'Qty', type: 'number', width: 60 },
    ]
    const originalNameColumn = { ...sourceColumns[1]! }
    const grid = new RenderDataGrid<RowData>({
      columns: sourceColumns,
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
      ],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 260, 120)

    grid.onPointerDown({ pointerId: 0, position: { x: 120, y: 10 }, type: 'down' })
    grid.onPointerMove({ pointerId: 0, position: { x: 150, y: 10 }, type: 'move' })

    expect(grid.viewport.colWidths[1]).toBe(80)
    expect(sourceColumns[1]).toEqual(originalNameColumn)

    grid.onPointerUp({ pointerId: 0, position: { x: 150, y: 10 }, type: 'up' })
    layout(grid, 260, 120)

    expect(sourceColumns[1]).toEqual(originalNameColumn)
    expect(grid.viewport.colWidths[1]).toBe(110)
    expect(grid.columns.find(column => column.key === 'name')).toMatchObject({
      width: 110,
      widthMode: 'interactive',
    })

    grid.dispose()
  })

  it('resizes the last visible column from its right header edge', () => {
    const sourceColumns: GridColumnDef<RowData>[] = [
      { key: 'id', title: 'ID', type: 'number', width: 40 },
      { key: 'name', title: 'Name', type: 'text', width: 80 },
      { key: 'qty', title: 'Qty', type: 'number', width: 60, minWidth: 40 },
    ]
    const originalQtyColumn = { ...sourceColumns[2]! }
    const grid = new RenderDataGrid<RowData>({
      columns: sourceColumns,
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
      ],
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 260, 120)

    grid.onPointerDown({ pointerId: 0, position: { x: 180, y: 10 }, type: 'down' })
    grid.onPointerMove({ pointerId: 0, position: { x: 205, y: 10 }, type: 'move' })
    grid.onPointerUp({ pointerId: 0, position: { x: 205, y: 10 }, type: 'up' })
    layout(grid, 260, 120)

    expect(sourceColumns[2]).toEqual(originalQtyColumn)
    expect(grid.viewport.colWidths[2]).toBe(85)
    expect(grid.columns.find(column => column.key === 'qty')).toMatchObject({
      width: 85,
      widthMode: 'interactive',
    })

    grid.dispose()
  })

  it('runs column menu best-fit width actions', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40, sortable: true },
        { key: 'name', title: 'Name', type: 'text', width: 60, minWidth: 50, sortable: true },
        { key: 'qty', title: 'Qty', type: 'number', width: 60 },
      ],
      rows: [
        { id: 1, name: 'Very long repository display name', qty: 2, active: true },
      ],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      autoFitColumns: true,
    })
    layout(grid, 260, 120)
    setPopupTestContext()

    expect(grid.openColumnMenu('name')).toBe(true)
    let popup = PopupManager.instance.current as any
    let rect = popup.itemRect('best-fit-column')
    popup.onPointerDown({
      pointerId: 0,
      position: { x: rect.x + 8, y: rect.y + rect.height / 2 },
      type: 'down',
    }, PopupManager.instance.context)
    layout(grid, 260, 120)

    expect(grid.viewport.colWidths[1]).toBeGreaterThan(160)

    expect(grid.openColumnMenu('name')).toBe(true)
    popup = PopupManager.instance.current as any
    // A compact viewport clips the lower actions. Scroll the menu before targeting Reset.
    expect(popup.itemRect('reset-column-widths')).toBeNull()
    expect(popup.onWheel({ deltaY: 90 }, PopupManager.instance.context)).toBe(true)
    rect = popup.itemRect('reset-column-widths')
    expect(rect).not.toBeNull()
    popup.onPointerDown({
      pointerId: 0,
      position: { x: rect.x + 8, y: rect.y + rect.height / 2 },
      type: 'down',
    }, PopupManager.instance.context)
    layout(grid, 260, 120)

    expect(grid.viewport.colWidths[1]).toBe(60)

    grid.dispose()
  })

  it('hides column menu best-fit width actions unless auto-fit columns is enabled', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40, sortable: true },
        { key: 'name', title: 'Name', type: 'text', width: 60, minWidth: 50, sortable: true },
        { key: 'qty', title: 'Qty', type: 'number', width: 60 },
      ],
      rows: [
        { id: 1, name: 'Very long repository display name', qty: 2, active: true },
      ],
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
    })
    layout(grid, 260, 120)
    setPopupTestContext()

    expect(grid.openColumnMenu('name')).toBe(true)
    const popup = PopupManager.instance.current as any

    expect(popup.itemRect('best-fit-column')).toBe(null)
    expect(popup.itemRect('best-fit-all-columns')).toBe(null)
    expect(popup.itemRect('reset-column-widths')).toBe(null)

    grid.dispose()
  })

  it('places the default column menu below the filter row', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column, sortable: true, filterable: column.key === 'name' })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      filterRowVisible: true,
      filterRowHeight: 24,
      sortable: true,
    })
    layout(grid)
    setPopupTestContext(ImGuiDarkTheme, { width: 500, height: 600, dpr: 1 })

    expect(grid.openColumnMenu('name')).toBe(true)
    const popup = PopupManager.instance.current as any
    const rect = popup.itemRect('sort-asc')

    expect(rect?.y).toBeGreaterThan(grid.viewport.headerSectionHeight)

    grid.dispose()
  })

  it('keeps summary footer values in sync with filters and edits', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      summary: [
        { key: 'qty', aggregate: 'sum', label: 'Total' },
        { key: 'id', aggregate: 'count', label: 'Count' },
      ],
    })
    layout(grid)

    expect(grid.debugState().footerHeight).toBe(28)
    expect(grid.debugState().summary).toMatchObject([
      { key: 'qty', aggregate: 'sum', value: 12, text: 'Total: 12' },
      { key: 'id', aggregate: 'count', value: 3, text: 'Count: 3' },
    ])

    grid.setFilters([{ key: 'active', operator: 'equals', value: true }])
    expect(grid.debugState().summary[0]).toMatchObject({ key: 'qty', value: 8 })

    grid.setCellValue(rowAt(grid, 0), 'qty', 10)
    expect(grid.debugState().summary[0]).toMatchObject({ key: 'qty', value: 16 })

    grid.dispose()
  })

  it('paints a complete summary footer row across columns without aggregate values', () => {
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      summary: [{ key: 'qty', aggregate: 'sum', label: 'Total' }],
    })
    layout(grid, 320, 120)

    const segments = vi.spyOn(DrawList.prototype, 'strokeSegments')
    const painted = paintGrid(grid)
    const footerY = grid.viewport.headerSectionHeight + grid.viewport.viewHeight
    const footerEdges = segments.mock.calls.flatMap(([edges]) => edges)
      .filter(edge => edge.y1 === footerY && edge.y2 === footerY + grid.footerHeight)

    // Blank cells still have separators. The fixed-region edge at 140 is owned
    // by the frozen boundary painter, not repeated as a cell rectangle.
    expect(footerEdges.map(edge => edge.x1)).toEqual([40, 220, 280])
    expect(footerEdges.every(edge => edge.x1 === edge.x2)).toBe(true)
    expect(painted.textCalls.some(call => call.text === 'Total: 2')).toBe(true)

    grid.dispose()
  })

  it('auto-collapses summary footer when summary definitions are cleared', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      summary: [{ key: 'qty', aggregate: 'sum', label: 'Total' }],
    })
    layout(grid)

    expect(grid.debugState().footerHeight).toBe(28)

    grid.summary = []
    expect(grid.debugState().footerHeight).toBe(0)

    grid.summary = [{ key: 'qty', aggregate: 'sum', label: 'Total' }]
    expect(grid.debugState().footerHeight).toBe(28)

    grid.dispose()
  })

  it('does not paint a summary label when an explicit empty footer is configured', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      footerHeight: 28,
    })
    layout(grid)

    const painted = paintGrid(grid)

    expect(painted.textCalls.some(call => call.text === 'Summary')).toBe(false)

    grid.dispose()
  })

  it('tracks cell ranges and copies selected range text without hidden columns', () => {
    let clipboardText = ''
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: vi.fn((text: string) => { clipboardText = text; return Promise.resolve() }),
        readText: vi.fn(() => Promise.resolve(clipboardText)),
      },
      writable: true,
      configurable: true,
    })
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => column.key === 'name' ? { ...column, hidden: true } : column),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      selectionMode: 'range',
    })
    layout(grid, 260, 100)

    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 25 }, type: 'down' })
    grid.onPointerDown({ pointerId: 0, position: { x: 100, y: 45 }, type: 'down', shiftKey: true })
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }))

    expect(grid.debugState().selectionMode).toBe('range')
    expect(grid.debugState().selectedRanges[0]).toEqual({ startRow: 0, startCol: 0, endRow: 1, endCol: 1 })
    expect(clipboardText).toBe('1\t2\n2\t4')

    grid.dispose()
  })

  it('extends cell ranges by dragging across rows', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => column.key === 'name' ? { ...column, hidden: true } : column),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      selectionMode: 'range',
    })
    layout(grid, 260, 120)

    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 25 }, type: 'down' })
    grid.onPointerMove({ pointerId: 0, position: { x: 100, y: 65 }, type: 'move' })
    grid.onPointerUp({ pointerId: 0, position: { x: 100, y: 65 }, type: 'up' })

    expect(grid.debugState().selectedRanges[0]).toEqual({ startRow: 0, startCol: 0, endRow: 2, endCol: 1 })

    grid.dispose()
  })

  it('auto-scrolls vertically while dragging a range selection past the body edge', () => {
    vi.useFakeTimers()
    const rows = Array.from({ length: 40 }, (_, index) => ({
      id: index + 1,
      name: `Row ${index + 1}`,
      qty: index,
      active: index % 2 === 0,
    }))
    const onSelectionChange = vi.fn()
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => column.key === 'name' ? { ...column, hidden: true } : column),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      selectionMode: 'range',
      onSelectionChange,
    })
    layout(grid, 260, 100)
    const setPointerCapture = vi.fn()

    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 25 }, type: 'down', setPointerCapture })
    grid.onPointerMove({ pointerId: 0, position: { x: 100, y: 110 }, type: 'move' })

    const firstState = grid.debugState()
    const firstSelectionChangeCount = onSelectionChange.mock.calls.length
    expect(setPointerCapture).toHaveBeenCalledTimes(1)
    expect(firstState.scrollY).toBeGreaterThan(0)
    expect(firstState.selectedRanges[0]?.endRow).toBeGreaterThan(2)

    vi.advanceTimersByTime(96)
    const scrolledState = grid.debugState()
    expect(scrolledState.scrollY).toBeGreaterThan(firstState.scrollY)
    expect(scrolledState.selectedRanges[0]?.endRow).toBeGreaterThan(firstState.selectedRanges[0]!.endRow)
    expect(onSelectionChange.mock.calls.length).toBeGreaterThan(firstSelectionChangeCount)

    grid.onPointerUp({ pointerId: 0, position: { x: 100, y: 110 }, type: 'up' })
    const stoppedScrollY = grid.debugState().scrollY
    vi.advanceTimersByTime(96)
    expect(grid.debugState().scrollY).toBe(stoppedScrollY)

    grid.dispose()
  })

  it('captures scrollbar drags and stops parent scroll gestures', () => {
    const rows = Array.from({ length: 80 }, (_, index) => ({
      id: index + 1,
      name: `Row ${index + 1}`,
      qty: index,
      active: index % 2 === 0,
    }))
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 260, 100)
    const scrollbarX = grid.size.width - grid.viewport.scrollbarWidth() / 2
    const scrollbarY = grid.viewport.headerSectionHeight + 12
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()
    const stopPropagation = vi.fn()

    grid.onPointerDown({
      pointerId: 0,
      position: { x: scrollbarX, y: scrollbarY },
      type: 'down',
      setPointerCapture,
      releasePointerCapture,
      stopPropagation,
    })
    grid.onPointerMove({
      pointerId: 0,
      position: { x: scrollbarX, y: scrollbarY + 30 },
      type: 'move',
      stopPropagation,
    })
    grid.onPointerUp({
      pointerId: 0,
      position: { x: scrollbarX, y: scrollbarY + 30 },
      type: 'up',
      releasePointerCapture,
      stopPropagation,
    })

    expect(setPointerCapture).toHaveBeenCalledTimes(1)
    expect(releasePointerCapture).toHaveBeenCalledTimes(1)
    expect(stopPropagation).toHaveBeenCalled()
    expect(grid.debugState().scrollY).toBeGreaterThan(0)

    grid.dispose()
  })

  it('auto-scrolls horizontally while dragging a range selection past the side edge', () => {
    vi.useFakeTimers()
    const wideColumns: GridColumnDef<RowData>[] = [
      { key: 'id', title: 'ID', type: 'number', width: 80 },
      { key: 'name', title: 'Name', type: 'text', width: 80 },
      { key: 'qty', title: 'Qty', type: 'number', width: 80 },
      { key: 'active', title: 'Active', type: 'checkbox', width: 80 },
    ]
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: wideColumns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      selectionMode: 'range',
    })
    layout(grid, 180, 100)

    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 25 }, type: 'down' })
    grid.onPointerMove({ pointerId: 0, position: { x: 178, y: 25 }, type: 'move' })

    const state = grid.debugState()
    expect(state.scrollX).toBeGreaterThan(0)
    expect(state.selectedRanges[0]?.endCol).toBeGreaterThan(0)

    grid.onPointerCancel({ pointerId: 0, position: { x: 178, y: 25 }, type: 'cancel' })
    const stoppedScrollX = grid.debugState().scrollX
    vi.advanceTimersByTime(96)
    expect(grid.debugState().scrollX).toBe(stoppedScrollX)

    grid.dispose()
  })

  it('keeps range drag selection bounded to the viewport when auto-scroll is disabled', () => {
    vi.useFakeTimers()
    const rows = Array.from({ length: 40 }, (_, index) => ({
      id: index + 1,
      name: `Row ${index + 1}`,
      qty: index,
      active: index % 2 === 0,
    }))
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => column.key === 'name' ? { ...column, hidden: true } : column),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      selectionMode: 'range',
      rangeSelectionAutoScroll: false,
    })
    layout(grid, 260, 100)

    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 25 }, type: 'down' })
    grid.onPointerMove({ pointerId: 0, position: { x: 100, y: 110 }, type: 'move' })
    vi.advanceTimersByTime(96)

    const state = grid.debugState()
    expect(state.rangeSelectionAutoScroll).toBe(false)
    expect(state.scrollY).toBe(0)
    expect(state.selectedRanges[0]).toEqual({ startRow: 0, startCol: 0, endRow: 3, endCol: 1 })

    grid.dispose()
  })

  it('keeps right pinned columns stable during horizontal scroll and excludes hidden columns', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: [
        { ...columns[0]!, fixed: true },
        { ...columns[1]!, hidden: true },
        columns[2]!,
        { ...columns[3]!, pinned: 'right' },
      ],
      rows,
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid, 150, 80)
    const visible = grid.visibleColumns
    const rightIndex = visible.findIndex(column => column.key === 'active')
    const beforeX = grid.viewport.cellX(visible, grid.globalOffset.x, rightIndex)

    grid.onWheel({ pointerId: 0, position: { x: 20, y: 40 }, type: 'wheel', deltaX: 1, deltaY: 0 })

    const afterX = grid.viewport.cellX(grid.visibleColumns, grid.globalOffset.x, rightIndex)
    expect(grid.visibleColumns.map(column => column.key)).toEqual(['id', 'qty', 'active'])
    expect(afterX).toBe(beforeX)
    expect(grid.debugState().columns.find(column => column.key === 'name')?.hidden).toBe(true)

    grid.dispose()
  })

  it('blocks body interaction in non-ready states while preserving header sorting', () => {
    const onRowClick = vi.fn()
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column, sortable: true })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      sortable: true,
      dataState: 'loading',
      onRowClick,
    })
    layout(grid)

    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 45 }, type: 'down' })
    grid.onPointerDown({ pointerId: 0, position: { x: 10, y: 10 }, type: 'down' })

    expect(onRowClick).not.toHaveBeenCalled()
    expect(grid.sortState).toEqual({ key: 'id', order: 'asc' })
    expect(grid.debugState()).toMatchObject({ dataState: 'loading' })

    grid.dispose()
  })
})

describe('RenderDataGrid filter popup', () => {
  it('opens the first filter click without revealing the entire grid inside a scroller', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column, filterable: column.key === 'name' })),
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
    })
    const outer = new RenderScrollViewer({ child: grid })
    const reveal = vi.spyOn(outer, 'revealDescendant')
    layout(grid)
    setPopupTestContext()
    FocusManager.instance.notifyPointerInput()
    grid.onPointerDown({ type: 'down', pointerId: 0, position: filterIconCenter(grid, 1) })
    expect(reveal).not.toHaveBeenCalled()
    expect(grid.debugPopupState().activePopup).toBe('filter')
    outer.dispose()
  })

  it('opens the focused column filter with Alt+ArrowDown', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column, filterable: column.key === 'name' })),
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid)
    setPopupTestContext()
    FocusManager.instance.setFocus(grid)
    grid.interaction.focusCell(0, 1, { select: true, scroll: false })
    expect(grid.beginEdit(rows[0]!, 'name')).toBe(true)
    grid.editing.state!.text = 'Edited'

    const event = new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, cancelable: true })
    expect(grid.onKeyDown(event)).toBe(true)
    expect(event.defaultPrevented).toBe(true)
    expect(grid.editingCell).toBe(null)
    expect(rows[0]!.name).toBe('Edited')
    expect(grid.debugPopupState()).toMatchObject({
      activePopup: 'filter',
      filter: { visible: true, columnKey: 'name', mode: 'values' },
    })

    grid.dispose()
  })

  it('opens structured filtering from the filter row', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Alphabet', qty: 6, active: true },
    ]
    const filterableColumns: GridColumnDef<RowData>[] = columns.map(col => ({
      ...col,
      filterable: col.key === 'name',
    }))
    const grid = new RenderDataGrid<RowData>({
      columns: filterableColumns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      filterRowVisible: true,
      filterRowHeight: 24,
    })
    layout(grid)
    setPopupTestContext()

    grid.onPointerDown({ pointerId: 0, position: { x: 60, y: 30 }, type: 'down' })

    expect(grid.debugPopupState()).toMatchObject({
      activePopup: 'filter',
      filter: { visible: true, columnKey: 'name', operator: 'contains' },
    })
    expect(InputComposer.instance.hasSession).toBe(true)

    const ta = inputElement()
    ta.value = 'Alpha'
    ta.dispatchEvent(new Event('input'))

    expect(grid.getFilters()).toEqual([])
    inputElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(grid.getFilters()).toEqual([{ key: 'name', operator: 'contains', value: 'Alpha', valueTo: undefined }])
    expect(visibleNames(grid)).toEqual(['Alpha', 'Alphabet'])

    grid.dispose()
  })

  it('commits the active edit before opening the filter popup', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const filterableColumns: GridColumnDef<RowData>[] = columns.map(col => ({
      ...col,
      filterable: col.key === 'name',
    }))
    const grid = new RenderDataGrid<RowData>({
      columns: filterableColumns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
      editable: true,
    })
    layout(grid)
    setPopupTestContext()
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)
    grid.editing.state!.text = 'Edited'

    const filterPosition = filterIconCenter(grid, 1)
    grid.onPointerDown({ pointerId: 0, position: filterPosition, type: 'down' })

    expect(grid.editingCell).toBeNull()
    expect(rows[0]!.name).toBe('Edited')
    expect(InputComposer.instance.hasSession).toBe(true)
    expect(PopupManager.instance.current).not.toBe(null)

    grid.dispose()
  })

  it('treats pointer hits inside the filter popup as popup interaction', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const filterableColumns: GridColumnDef<RowData>[] = columns.map(col => ({
      ...col,
      filterable: col.key === 'name',
    }))
    const grid = new RenderDataGrid<RowData>({
      columns: filterableColumns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid)
    setPopupTestContext()

    const filterPosition = filterIconCenter(grid, 1)
    grid.onPointerDown({ pointerId: 0, position: filterPosition, type: 'down' })

    const consumed = PopupManager.instance.handlePointerDown({
      pointerId: 0,
      position: { x: 60, y: 30 },
      type: 'down',
    })

    expect(consumed).toBe(true)
    expect(PopupManager.instance.current).not.toBe(null)

    grid.dispose()
  })

  it('closes the filter popup input session on Enter', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const filterableColumns: GridColumnDef<RowData>[] = columns.map(col => ({
      ...col,
      filterable: col.key === 'name',
    }))
    const grid = new RenderDataGrid<RowData>({
      columns: filterableColumns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid)
    setPopupTestContext()

    const filterPosition = filterIconCenter(grid, 1)
    grid.onPointerDown({ pointerId: 0, position: filterPosition, type: 'down' })

    expect(InputComposer.instance.hasSession).toBe(true)

    inputElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))

    expect(InputComposer.instance.hasSession).toBe(false)
    expect(PopupManager.instance.current).toBe(null)

    grid.dispose()
  })

  it('writes structured numeric filter rules from the filter popup', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
      { id: 3, name: 'Gamma', qty: 6, active: true },
    ]
    const filterableColumns: GridColumnDef<RowData>[] = columns.map(col => ({
      ...col,
      filterable: col.key === 'qty',
    }))
    const grid = new RenderDataGrid<RowData>({
      columns: filterableColumns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid)
    setPopupTestContext()

    const filterPosition = filterIconCenter(grid, 2)
    grid.onPointerDown({ pointerId: 0, position: filterPosition, type: 'down' })

    const popup = PopupManager.instance.current as any
    const filterPopupStyle = deriveGridFilterPopupStyle(PopupManager.instance.context.theme)
    const popupLayout = grid.viewport.filterPopupLayout(
      grid.visibleColumns,
      grid.globalOffset,
      2,
      PopupManager.instance.context.viewport,
      filterPopupStyle,
      resolveGridFilterPopupPreferredHeight(filterPopupStyle, 'values', 3),
      resolveGridFilterPopupMinimumHeight(filterPopupStyle, 'values'),
    )
    const resolvedPopupLayout = resolveGridFilterPopupLayout(
      popupLayout,
      filterPopupStyle,
      deriveScrollbarStyle(PopupManager.instance.context.theme).gutterSize,
    )
    popup.onPointerDown({
      pointerId: 0,
      position: {
        x: resolvedPopupLayout.conditionTab.x + resolvedPopupLayout.conditionTab.w / 2,
        y: resolvedPopupLayout.conditionTab.y + resolvedPopupLayout.conditionTab.h / 2,
      },
      type: 'down',
    }, PopupManager.instance.context)
    popup.onPointerUp({
      pointerId: 0,
      position: {
        x: resolvedPopupLayout.conditionTab.x + resolvedPopupLayout.conditionTab.w / 2,
        y: resolvedPopupLayout.conditionTab.y + resolvedPopupLayout.conditionTab.h / 2,
      },
      type: 'up',
    }, PopupManager.instance.context)
    const conditionPopupLayout = grid.viewport.filterPopupLayout(
      grid.visibleColumns,
      grid.globalOffset,
      2,
      PopupManager.instance.context.viewport,
      filterPopupStyle,
      resolveGridFilterPopupPreferredHeight(filterPopupStyle, 'condition', 3),
      resolveGridFilterPopupMinimumHeight(filterPopupStyle, 'condition'),
    )
    const resolvedConditionLayout = resolveGridFilterPopupLayout(
      conditionPopupLayout,
      filterPopupStyle,
      deriveScrollbarStyle(PopupManager.instance.context.theme).gutterSize,
    )
    const operatorPosition = {
      x: resolvedConditionLayout.conditionOperator.x + filterPopupStyle.padding,
      y: resolvedConditionLayout.conditionOperator.y + resolvedConditionLayout.conditionOperator.h / 2,
    }
    popup.onPointerDown({
      pointerId: 0,
      position: operatorPosition,
      type: 'down',
    }, PopupManager.instance.context)
    popup.onPointerUp({
      pointerId: 0,
      position: operatorPosition,
      type: 'up',
    }, PopupManager.instance.context)
    expect(PopupManager.instance.stack).toHaveLength(2)

    PopupManager.instance.handlePointerDown({
      pointerId: 1,
      position: operatorPosition,
      type: 'down',
    })
    PopupManager.instance.handlePointerUp({
      pointerId: 1,
      position: operatorPosition,
      type: 'up',
    })
    expect(PopupManager.instance.stack).toHaveLength(1)

    PopupManager.instance.handlePointerDown({
      pointerId: 2,
      position: operatorPosition,
      type: 'down',
    })
    PopupManager.instance.handlePointerUp({
      pointerId: 2,
      position: operatorPosition,
      type: 'up',
    })
    expect(PopupManager.instance.stack).toHaveLength(2)

    PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
    PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
    PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))

    const ta = inputElement()
    ta.value = '4'
    ta.dispatchEvent(new Event('input'))

    expect(grid.getFilters()).toEqual([])
    inputElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    expect(grid.getFilters()).toEqual([{ key: 'qty', operator: 'gte', value: 4, valueTo: undefined }])
    expect(visibleNames(grid)).toEqual(['Beta', 'Gamma'])
    expect(grid.debugPopupState().filter).toMatchObject({ visible: false })

    grid.dispose()
  })

  it('supports enum-like checkbox values in the filter popup', () => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const filterableColumns: GridColumnDef<RowData>[] = columns.map(col => ({
      ...col,
      filterable: col.key === 'active',
    }))
    const grid = new RenderDataGrid<RowData>({
      columns: filterableColumns,
      rows,
      rowHeight: 20,
      headerHeight: 20,
    })
    layout(grid)
    setPopupTestContext(ImGuiDarkTheme, { width: 320, height: 420, dpr: 1 })

    const filterPosition = filterIconCenter(grid, 3)
    grid.onPointerDown({ pointerId: 0, position: filterPosition, type: 'down' })

    const popup = PopupManager.instance.current as any
    const filterPopupStyle = deriveGridFilterPopupStyle(PopupManager.instance.context.theme)
    const popupLayout = grid.viewport.filterPopupLayout(
      grid.visibleColumns,
      grid.globalOffset,
      3,
      PopupManager.instance.context.viewport,
      filterPopupStyle,
      resolveGridFilterPopupPreferredHeight(filterPopupStyle, 'values', 2),
      resolveGridFilterPopupMinimumHeight(filterPopupStyle, 'values'),
    )
    const resolvedPopupLayout = resolveGridFilterPopupLayout(
      popupLayout,
      filterPopupStyle,
      deriveScrollbarStyle(PopupManager.instance.context.theme).gutterSize,
    )
    popup.onPointerDown({
      pointerId: 0,
      position: {
        x: resolvedPopupLayout.valuesList.x + filterPopupStyle.padding,
        y: resolvedPopupLayout.valuesList.y + filterPopupStyle.rowHeight * 1.5,
      },
      type: 'down',
    }, PopupManager.instance.context)
    popup.onPointerUp({
      pointerId: 0,
      position: {
        x: resolvedPopupLayout.valuesList.x + filterPopupStyle.padding,
        y: resolvedPopupLayout.valuesList.y + filterPopupStyle.rowHeight * 1.5,
      },
      type: 'up',
    }, PopupManager.instance.context)

    expect(grid.getFilters()).toEqual([])
    const applyPosition = {
      x: resolvedPopupLayout.applyButton.x + resolvedPopupLayout.applyButton.w / 2,
      y: resolvedPopupLayout.applyButton.y + resolvedPopupLayout.applyButton.h / 2,
    }
    popup.onPointerDown({
      pointerId: 0,
      position: applyPosition,
      type: 'down',
    }, PopupManager.instance.context)
    popup.onPointerUp({
      pointerId: 0,
      position: applyPosition,
      type: 'up',
    }, PopupManager.instance.context)
    expect(grid.getFilters()).toEqual([{ key: 'active', operator: 'in', values: [true] }])
    expect(visibleNames(grid)).toEqual(['Alpha'])

    grid.dispose()
  })

  it('routes raw equality rules through value selection instead of condition text', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 20,
      w: style.preferredWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'values', 2),
    }
    const onApply = vi.fn()
    setPopupTestContext(ImGuiLightTheme, { width: 600, height: 500, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'active', title: 'Active', type: 'checkbox', filterable: true },
      getLayout: () => bounds,
      initialRule: { key: 'active', operator: 'equals', value: true },
      initialValue: '',
      initialMode: 'condition',
      values: [
        { key: 'true', value: true, text: '是', blank: false, count: 1 },
        { key: 'false', value: false, text: '否', blank: false, count: 1 },
      ],
      valuesTruncated: false,
      onApply,
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()

    expect(popup.debugState()).toMatchObject({
      mode: 'values',
      selectedCount: 1,
    })
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    expect(onApply).toHaveBeenCalledWith({
      key: 'active',
      operator: 'equals',
      value: true,
    })
    popup.dispose()
  })

  it('keeps pointer actions pending until pointer up on the same target', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 20,
      w: style.preferredWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'condition', 0),
    }
    const onApply = vi.fn()
    setPopupTestContext(ImGuiLightTheme, { width: 600, height: 500, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'name', title: 'Name', type: 'text', filterable: true },
      getLayout: () => bounds,
      initialRule: { key: 'name', operator: 'contains', value: 'Alpha' },
      initialValue: '',
      initialMode: 'condition',
      values: [],
      valuesTruncated: false,
      onApply,
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()
    const resolved = resolveGridFilterPopupLayout(
      bounds,
      style,
      deriveScrollbarStyle(ImGuiLightTheme).gutterSize,
    )
    const clearPosition = {
      x: resolved.clearAction.x + resolved.clearAction.w / 2,
      y: resolved.clearAction.y + resolved.clearAction.h / 2,
    }

    popup.onPointerDown({ pointerId: 0, position: clearPosition, type: 'down' }, PopupManager.instance.context)
    expect(onApply).not.toHaveBeenCalled()
    popup.onPointerMove({
      pointerId: 0,
      position: { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 },
      type: 'move',
    }, PopupManager.instance.context)
    popup.onPointerUp({
      pointerId: 0,
      position: { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 },
      type: 'up',
    }, PopupManager.instance.context)
    expect(onApply).not.toHaveBeenCalled()
    expect(popup.visible).toBe(true)

    popup.onPointerDown({ pointerId: 1, position: clearPosition, type: 'down' }, PopupManager.instance.context)
    popup.onPointerCancel({ pointerId: 1, position: clearPosition, type: 'cancel' }, PopupManager.instance.context)
    popup.onPointerUp({ pointerId: 1, position: clearPosition, type: 'up' }, PopupManager.instance.context)
    expect(onApply).not.toHaveBeenCalled()
    expect(popup.visible).toBe(true)

    popup.onPointerDown({ pointerId: 0, position: clearPosition, type: 'down' }, PopupManager.instance.context)
    popup.onPointerUp({ pointerId: 0, position: clearPosition, type: 'up' }, PopupManager.instance.context)
    expect(onApply).toHaveBeenCalledWith(null)
    expect(popup.visible).toBe(false)
    popup.dispose()
  })

  it.each(['values', 'condition'] as const)('resolves filter geometry once per paint and pointer event in %s mode', mode => {
    const theme = GraphiteDarkTheme
    setPopupTestContext(theme, { width: 680, height: 342, dpr: 1.5 })
    const bounds = { x: 10, y: 7, w: 300, h: 328 }
    const getLayout = vi.fn(() => bounds)
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'name', title: 'Name', type: 'text', filterable: true },
      getLayout,
      initialRule: null,
      initialValue: 'abc',
      initialMode: mode,
      values: Array.from({ length: 18 }, (_, i) => ({
        key: String(i), value: String(i), text: String(i), blank: false, count: 1,
      })),
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()
    const context = PopupManager.instance.context
    const resolve = vi.spyOn(popup as any, 'resolveLayout')
    const once = (action: () => void) => {
      getLayout.mockClear()
      resolve.mockClear()
      action()
      expect(getLayout).toHaveBeenCalledTimes(1)
      expect(resolve).toHaveBeenCalledTimes(1)
    }
    once(() => paintGridFilterPopup(popup, theme))
    const style = deriveGridFilterPopupStyle(theme)
    const { valuesList } = resolveGridFilterPopupLayout(bounds, style, deriveScrollbarStyle(theme).gutterSize)
    const position = { x: valuesList.x + 10, y: valuesList.y + style.rowHeight * 1.5 }
    once(() => popup.onPointerMove({ pointerId: 1, position, type: 'move' }, context))
    if (mode === 'values') {
      once(() => popup.onPointerDown({ pointerId: 1, position, type: 'down' }, context))
      once(() => popup.onPointerUp({ pointerId: 1, position, type: 'up' }, context))
      expect(popup.debugState().selectedCount).toBe(17)
      const wheel = () => popup.onWheel({
        pointerId: 1, position, type: 'wheel', deltaX: 0, deltaY: 20, scrollInput: 'resolved',
      }, context)
      once(() => expect(wheel()).toBe(true))
      expect(popup.debugState().scrollY).toBe(20)
      bounds.x += 320
      once(() => expect(wheel()).toBe(false))
      expect(popup.debugState().scrollY).toBe(20)
    }
    popup.dispose()
  })

  it('keeps popup press state owned by the pointer that started it', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 20,
      w: style.preferredWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'values', 2),
    }
    setPopupTestContext(ImGuiLightTheme, { width: 600, height: 500, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'active', title: 'Active', type: 'checkbox', filterable: true },
      getLayout: () => bounds,
      initialRule: null,
      initialValue: '',
      initialMode: 'values',
      values: [
        { key: 'true', value: true, text: '是', blank: false, count: 1 },
        { key: 'false', value: false, text: '否', blank: false, count: 1 },
      ],
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()
    const resolved = resolveGridFilterPopupLayout(
      bounds,
      style,
      deriveScrollbarStyle(ImGuiLightTheme).gutterSize,
    )
    const firstValue = {
      x: resolved.valuesList.x + style.padding,
      y: resolved.valuesList.y + style.rowHeight * 1.5,
    }
    const secondValue = {
      x: firstValue.x,
      y: resolved.valuesList.y + style.rowHeight * 2.5,
    }

    popup.onPointerDown({ pointerId: 1, position: firstValue, type: 'down' }, PopupManager.instance.context)
    popup.onPointerDown({ pointerId: 2, position: secondValue, type: 'down' }, PopupManager.instance.context)
    popup.onPointerUp({ pointerId: 2, position: secondValue, type: 'up' }, PopupManager.instance.context)
    expect(popup.debugState().selectedCount).toBe(2)

    popup.onPointerUp({ pointerId: 1, position: firstValue, type: 'up' }, PopupManager.instance.context)
    expect(popup.debugState().selectedCount).toBe(1)
    popup.dispose()
  })

  it('keeps search and condition input drags owned by their starting pointer', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const scrollbarWidth = deriveScrollbarStyle(ImGuiLightTheme).gutterSize
    setPopupTestContext(ImGuiLightTheme, { width: 600, height: 500, dpr: 1 })

    const valuesBounds = {
      x: 10,
      y: 20,
      w: style.preferredWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'values', 2),
    }
    const valuesPopup = new GridFilterPopup({
      owner: {},
      column: { key: 'name', title: 'Name', type: 'text', filterable: true },
      getLayout: () => valuesBounds,
      initialRule: null,
      initialValue: '',
      initialMode: 'values',
      values: ['Alpha', 'Beta'].map(text => ({
        key: text,
        value: text,
        text,
        blank: false,
        count: 1,
      })),
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    valuesPopup.open()
    const valuesLayout = resolveGridFilterPopupLayout(valuesBounds, style, scrollbarWidth)
    const searchPosition = {
      x: valuesLayout.valuesInput.x + style.controlTextPadding,
      y: valuesLayout.valuesInput.y + valuesLayout.valuesInput.h / 2,
    }
    const firstValuePosition = {
      x: valuesLayout.valuesList.x + style.padding,
      y: valuesLayout.valuesList.y + style.rowHeight * 1.5,
    }
    const setSearchCapture = vi.fn()
    const releaseSearchCapture = vi.fn()
    const secondPointerCapture = vi.fn()

    valuesPopup.onPointerDown({
      pointerId: 1,
      position: searchPosition,
      type: 'down',
      setPointerCapture: setSearchCapture,
    }, PopupManager.instance.context)
    valuesPopup.onPointerDown({
      pointerId: 2,
      position: firstValuePosition,
      type: 'down',
      setPointerCapture: secondPointerCapture,
    }, PopupManager.instance.context)
    valuesPopup.onPointerUp({
      pointerId: 2,
      position: firstValuePosition,
      type: 'up',
    }, PopupManager.instance.context)

    expect(valuesPopup.debugState().selectedCount).toBe(2)
    expect(setSearchCapture).toHaveBeenCalledTimes(1)
    expect(secondPointerCapture).not.toHaveBeenCalled()

    valuesPopup.onPointerCancel({
      pointerId: 1,
      position: searchPosition,
      type: 'cancel',
      releasePointerCapture: releaseSearchCapture,
    }, PopupManager.instance.context)
    expect(releaseSearchCapture).toHaveBeenCalledTimes(1)
    valuesPopup.dispose()

    const conditionBounds = {
      x: 10,
      y: 20,
      w: style.preferredWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'condition', 0),
    }
    const conditionPopup = new GridFilterPopup({
      owner: {},
      column: { key: 'name', title: 'Name', type: 'text', filterable: true },
      getLayout: () => conditionBounds,
      initialRule: { key: 'name', operator: 'contains', value: 'Alpha' },
      initialValue: '',
      initialMode: 'condition',
      values: [],
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    conditionPopup.open()
    const conditionLayout = resolveGridFilterPopupLayout(conditionBounds, style, scrollbarWidth)
    const inputStyle = deriveTextInputStyle(ImGuiLightTheme)
    const conditionInputStart = {
      x: conditionLayout.conditionInput.x + inputStyle.padding,
      y: conditionLayout.conditionInput.y + conditionLayout.conditionInput.h / 2,
    }
    const conditionInputEnd = {
      x: conditionLayout.conditionInput.x + conditionLayout.conditionInput.w - inputStyle.padding,
      y: conditionInputStart.y,
    }
    const cancelPosition = {
      x: conditionLayout.cancelButton.x + conditionLayout.cancelButton.w / 2,
      y: conditionLayout.cancelButton.y + conditionLayout.cancelButton.h / 2,
    }
    const releaseConditionCapture = vi.fn()

    conditionPopup.onPointerDown({
      pointerId: 3,
      position: conditionInputStart,
      type: 'down',
      setPointerCapture: vi.fn(),
    }, PopupManager.instance.context)
    const cursorBeforeForeignMove = conditionPopup.input.cursorPos
    conditionPopup.onPointerMove({
      pointerId: 4,
      position: conditionInputEnd,
      type: 'move',
    }, PopupManager.instance.context)
    conditionPopup.onPointerDown({
      pointerId: 4,
      position: cancelPosition,
      type: 'down',
    }, PopupManager.instance.context)
    conditionPopup.onPointerUp({
      pointerId: 4,
      position: cancelPosition,
      type: 'up',
    }, PopupManager.instance.context)

    expect(conditionPopup.visible).toBe(true)
    expect(conditionPopup.input.cursorPos).toBe(cursorBeforeForeignMove)

    conditionPopup.onPointerMove({
      pointerId: 3,
      position: conditionInputEnd,
      type: 'move',
    }, PopupManager.instance.context)
    expect(conditionPopup.input.selEnd).toBeGreaterThan(conditionPopup.input.selStart)
    conditionPopup.onPointerUp({
      pointerId: 3,
      position: conditionInputEnd,
      type: 'up',
      releasePointerCapture: releaseConditionCapture,
    }, PopupManager.instance.context)
    expect(releaseConditionCapture).toHaveBeenCalledTimes(1)
    conditionPopup.dispose()
  })

  it('keeps select-all keyboard reachable and does not submit from the values list', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 20,
      w: style.preferredWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'values', 2),
    }
    const onApply = vi.fn()
    setPopupTestContext(ImGuiLightTheme, { width: 600, height: 500, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'name', title: 'Name', type: 'text', filterable: true },
      getLayout: () => bounds,
      initialRule: null,
      initialValue: '',
      initialMode: 'values',
      values: ['Alpha', 'Beta'].map(text => ({
        key: text,
        value: text,
        text,
        blank: false,
        count: 1,
      })),
      valuesTruncated: false,
      onApply,
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()

    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }))
    expect(popup.debugState().keyboardTarget).toBe('condition-tab')
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    expect(popup.debugState().keyboardTarget).toBe('input')
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    expect(popup.debugState().keyboardTarget).toBe('list')
    popup.onKeyDown(new KeyboardEvent('keydown', { key: ' ', cancelable: true }))
    expect(popup.debugState().selectedCount).toBe(0)
    expect(popup.visible).toBe(true)
    expect(onApply).not.toHaveBeenCalled()
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    expect(popup.debugState().selectedCount).toBe(2)
    expect(popup.visible).toBe(true)
    expect(onApply).not.toHaveBeenCalled()

    popup.dispose()
  })

  it('resets value-list filtering, scroll, and keyboard focus when IME composition commits', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 20,
      w: style.preferredWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'values', 5),
    }
    const values = Array.from({ length: 20 }, (_, index) => {
      const text = index === 7 ? '目标项目' : `项目 ${index}`
      return { key: text, value: text, text, blank: false, count: 1 }
    })
    setPopupTestContext(ImGuiLightTheme, { width: 600, height: 500, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'name', title: 'Name', type: 'text', filterable: true },
      getLayout: () => bounds,
      initialRule: null,
      initialValue: '',
      initialMode: 'values',
      values,
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()

    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'End', cancelable: true }))
    expect(popup.debugState().scrollY).toBeGreaterThan(0)
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }))

    const ta = inputElement()
    ta.dispatchEvent(new CompositionEvent('compositionstart', { data: 'mubiao' }))
    ta.value = '目标'
    ta.dispatchEvent(new CompositionEvent('compositionend', { data: '目标' }))

    expect(popup.debugState()).toMatchObject({
      searchText: '目标',
      filteredCount: 1,
      scrollY: 0,
      keyboardTarget: 'input',
    })

    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    expect(popup.debugState().selectedCount).toBe(values.length - 1)
    popup.dispose()
  })

  it('does not submit or close while the popup input is composing text', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 20,
      w: style.preferredWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'condition', 0),
    }
    const onApply = vi.fn()
    setPopupTestContext(ImGuiLightTheme, { width: 600, height: 500, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'name', title: 'Name', type: 'text', filterable: true },
      getLayout: () => bounds,
      initialRule: null,
      initialValue: '',
      initialMode: 'condition',
      values: [],
      valuesTruncated: false,
      onApply,
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()
    const ta = inputElement()
    ta.dispatchEvent(new CompositionEvent('compositionstart', { data: 'zhong' }))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(onApply).not.toHaveBeenCalled()
    expect(popup.visible).toBe(true)

    PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))
    expect(popup.visible).toBe(true)

    ta.value = '中'
    ta.dispatchEvent(new CompositionEvent('compositionend', { data: '中' }))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(onApply).toHaveBeenCalledWith({
      key: 'name',
      operator: 'contains',
      value: '中',
      valueTo: undefined,
    })
    expect(popup.visible).toBe(false)
    popup.dispose()
  })

  it('clips condition operator labels away from arrows, checkmarks, and nested scrollbars', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const dropdown = deriveDropdownStyle(ImGuiLightTheme)
    const scrollbar = deriveScrollbarStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 12,
      w: 112,
      h: resolveGridFilterPopupPreferredHeight(style, 'condition', 0),
    }
    setPopupTestContext(ImGuiLightTheme, { width: 180, height: 170, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'qty', title: 'Quantity', type: 'number', filterable: true },
      getLayout: () => bounds,
      initialRule: { key: 'qty', operator: 'gte', value: 10 },
      initialValue: '',
      initialMode: 'condition',
      values: [],
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()
    const resolved = resolveGridFilterPopupLayout(bounds, style, scrollbar.gutterSize)
    const painted = paintGridFilterPopup(popup, ImGuiLightTheme)
    const arrowRadius = Math.max(2, dropdown.fontSize * 0.24)
    const arrowX = resolved.conditionOperator.x + resolved.conditionOperator.w - style.controlTextPadding
    const textX = resolved.conditionOperator.x + style.controlTextPadding
    const textRight = arrowX - arrowRadius - style.controlTextPadding
    const expectedConditionClip = [
      Math.round(textX),
      Math.round(resolved.conditionOperator.y),
      Math.max(0, Math.round(textRight) - Math.round(textX)),
      Math.max(
        0,
        Math.round(resolved.conditionOperator.y + resolved.conditionOperator.h) -
          Math.round(resolved.conditionOperator.y),
      ),
    ]
    expect(vi.mocked(painted.ctx.rect).mock.calls).toContainEqual(expectedConditionClip)

    const operatorPosition = {
      x: resolved.conditionOperator.x + resolved.conditionOperator.w / 2,
      y: resolved.conditionOperator.y + resolved.conditionOperator.h / 2,
    }
    popup.onPointerDown({
      pointerId: 1,
      position: operatorPosition,
      type: 'down',
    }, PopupManager.instance.context)
    popup.onPointerUp({
      pointerId: 1,
      position: operatorPosition,
      type: 'up',
    }, PopupManager.instance.context)

    const operatorPopup = PopupManager.instance.current as any
    const operatorLayout = operatorPopup.resolveLayout(PopupManager.instance.context)
    const list = operatorPopup.listRect(PopupManager.instance.context)
    expect(operatorLayout.visibleRows).toBeLessThan(8)
    const rowWidth = list.w - scrollbar.gutterSize - dropdown.padding
    const checkmarkX = list.x + rowWidth - dropdown.itemHeight * 0.65
    const nestedTextX = list.x + dropdown.padding
    const nestedTextRight = checkmarkX - dropdown.padding
    const expectedNestedClip = [
      Math.round(nestedTextX),
      Math.round(list.y),
      Math.max(0, Math.round(nestedTextRight) - Math.round(nestedTextX)),
      Math.max(0, Math.round(list.y + dropdown.itemHeight) - Math.round(list.y)),
    ]
    const nestedPaint = createRecordingContext(ImGuiLightTheme)
    const resolveAnchor = vi.spyOn(popup as any, 'resolveLayout')
    operatorPopup.paint(nestedPaint.context)
    expect(resolveAnchor).toHaveBeenCalledTimes(1)
    resolveAnchor.mockClear()
    operatorPopup.onPointerMove({
      pointerId: 1, type: 'move', position: { x: list.x + 1, y: list.y + 1 },
    }, PopupManager.instance.context)
    expect(resolveAnchor).toHaveBeenCalledTimes(1)
    expect(vi.mocked(nestedPaint.ctx.rect).mock.calls).toContainEqual(expectedNestedClip)

    popup.dispose()
  })

  it('keeps invalid typed conditions open and commits valid typed values', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 20,
      w: style.preferredWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'condition', 0),
    }
    const onApply = vi.fn()
    setPopupTestContext(ImGuiLightTheme, { width: 600, height: 500, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'qty', title: 'Qty', type: 'number', filterable: true },
      getLayout: () => bounds,
      initialRule: null,
      initialValue: '',
      initialMode: 'condition',
      values: [],
      valuesTruncated: false,
      onApply,
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()
    const ta = inputElement()
    ta.value = 'abc'
    ta.dispatchEvent(new Event('input'))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(popup.debugState()).toMatchObject({
      conditionValid: false,
      conditionError: 'invalid-number',
    })
    expect(onApply).not.toHaveBeenCalled()
    expect(popup.visible).toBe(true)
    const strokes = paintGridFilterPopup(popup, ImGuiLightTheme).strokeStyles
    expect(strokes).toContain(colorToCSS(ImGuiLightTheme.accentDanger))
    expect(strokes.filter(color => color === colorToCSS(ImGuiLightTheme.accentDanger))).toHaveLength(1)

    ta.value = '4.5'
    ta.dispatchEvent(new Event('input'))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    expect(onApply).toHaveBeenCalledWith({
      key: 'qty',
      operator: 'equals',
      value: 4.5,
      valueTo: undefined,
    })
    expect(popup.visible).toBe(false)
    popup.dispose()
  })
})

describe('RenderDataGrid audited contracts', () => {
  it('separates row click from pointer activation and activates on double click', () => {
    const onRowClick = vi.fn()
    const onRowActivate = vi.fn()
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      onRowClick,
      onRowActivate,
    })
    layout(grid)

    grid.onPointerDown({ pointerId: 0, position: { x: 60, y: 30 }, type: 'down' })
    expect(onRowClick).toHaveBeenCalledTimes(1)
    expect(onRowActivate).not.toHaveBeenCalled()

    grid.onDoubleClick({ x: 60, y: 30 })
    expect(onRowActivate).toHaveBeenCalledTimes(1)
    expect(onRowActivate).toHaveBeenCalledWith(rowAt(grid, 0), expect.objectContaining({ input: 'pointer' }))

    grid.dispose()
  })

  it('keeps runtime row and header height overrides across theme relayouts', () => {
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
    })
    layout(grid)

    grid.rowHeight = 37
    grid.headerHeight = 31
    layout(grid, 320, 160, ModernCompactLightTheme)

    expect(grid.rowHeight).toBe(37)
    expect(grid.headerHeight).toBe(31)
    expect(grid.viewport.scrollbarWidth()).toBe(ModernCompactLightTheme.scrollbarSize)
    expect(grid.viewport.viewWidth).toBe(grid.size.width - ModernCompactLightTheme.scrollbarSize)

    grid.dispose()
  })

  it('closes transient state when runtime capabilities are disabled', () => {
    const grid = createGrid([{ id: 1, name: 'Alpha', qty: 2, active: true }])
    layout(grid)
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    grid.editable = false
    expect(grid.editingCell).toBeNull()
    expect(InputComposer.instance.hasSession).toBe(false)

    grid.viewport.resizingCol = 1
    grid.viewport.hoveredResizeCol = 1
    grid.resizableColumns = false
    expect(grid.viewport.resizingCol).toBe(-1)
    expect(grid.viewport.hoveredResizeCol).toBe(-1)

    grid.sortable = true
    grid.columns = grid.columns.map(column => ({ ...column, sortable: column.key === 'name' }))
    grid.sortState = { key: 'name', order: 'asc' }
    grid.sortable = false
    expect(grid.sort).toEqual([])
    expect(grid.sortState).toEqual({ key: '', order: null })

    grid.dispose()
  })

  it('distinguishes readonly selection from disabled interaction', () => {
    const rows = [{ id: 1, name: 'Alpha', qty: 2, active: true }]
    const onRowClick = vi.fn()
    const grid = createGrid(rows, vi.fn(), onRowClick)
    layout(grid)
    grid.selectCell(rowAt(grid, 0), keyAt(grid, 1))
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(true)

    grid.readonly = true
    expect(grid.editingCell).toBeNull()
    expect(grid.beginEdit(rowAt(grid, 0), keyAt(grid, 1))).toBe(false)
    expect(grid.getCopyText()).toContain('Alpha')
    expect(grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Delete' }))).toBe(false)
    expect(rows).toHaveLength(1)

    grid.disabled = true
    onRowClick.mockClear()
    grid.onPointerDown({ pointerId: 0, position: { x: 60, y: 30 }, type: 'down' })
    expect(onRowClick).not.toHaveBeenCalled()
    expect(grid.getCopyText()).toBeNull()
    expect(grid.debugState()).toMatchObject({ disabled: true, readonly: true })
    const painted = paintGrid(grid)
    expect(painted.fillStyles).toContain(colorToCSS(deriveGridCellStyle(ImGuiDarkTheme).disabledOverlay))

    grid.dispose()
  })

  it('reformats cached footer aggregates without exposing stale formatter output', () => {
    const formatter = vi.fn((value: number) => `Total: ${value}`)
    const grid = new RenderDataGrid<RowData>({
      columns,
      rows: [
        { id: 1, name: 'Alpha', qty: 2, active: true },
        { id: 2, name: 'Beta', qty: 4, active: false },
      ],
      rowHeight: 20,
      headerHeight: 20,
      summary: [{ key: 'qty', aggregate: 'sum', formatter }],
    })
    layout(grid)
    formatter.mockClear()

    paintGrid(grid)
    grid.interaction.hoveredItemIndex = 0
    paintGrid(grid)
    paintGrid(grid)
    expect(formatter).toHaveBeenCalledTimes(3)

    grid.setCellValue(rowAt(grid, 0), 'qty', 3)
    paintGrid(grid)
    expect(formatter).toHaveBeenCalledTimes(4)

    grid.dispose()
  })

  it('keeps paint read-only with respect to selection clamping', () => {
    const grid = createGrid([{ id: 1, name: 'Alpha', qty: 2, active: true }])
    layout(grid)
    const clamp = vi.spyOn(grid.interaction, 'clampSelectionToVisibleRows')

    paintGrid(grid)
    paintGrid(grid)

    expect(clamp).not.toHaveBeenCalled()
    grid.dispose()
  })

  it('uses stable hover feedback for header and filter actions', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({
        ...column,
        sortable: column.key === 'name',
        filterable: column.key === 'name',
      })),
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 24,
      headerHeight: 28,
      sortable: true,
    })
    layout(grid, 320, 140)
    const filterPosition = filterIconCenter(grid, 1)

    grid.onPointerMove({ pointerId: 0, position: filterPosition, type: 'move' })
    expect(grid.viewport.hoveredHeaderCol).toBe(1)
    expect(grid.viewport.hoveredFilterCol).toBe(1)
    const painted = paintGrid(grid)
    expect(painted.fillStyles).toContain(colorToCSS(resolveBgColor(
      deriveGridCellStyle(ImGuiDarkTheme).headerBgState,
      'hovered',
    )))

    grid.onPointerLeave({ pointerId: 0, position: { x: 400, y: 10 }, type: 'move' })
    expect(grid.viewport.hoveredHeaderCol).toBe(-1)
    expect(grid.viewport.hoveredFilterCol).toBe(-1)
    grid.dispose()
  })

  it('derives non-overlapping popup geometry from theme tokens', () => {
    for (const theme of [ImGuiDarkTheme, ImGuiLightTheme, ModernCompactLightTheme]) {
      const style = deriveGridFilterPopupStyle(theme)
      const bounds = { x: 10, y: 20, w: style.minWidth, h: style.maxHeight }
      const resolved = resolveGridFilterPopupLayout(
        bounds,
        style,
        deriveScrollbarStyle(theme).gutterSize,
      )

      expect(resolved.valuesTab.y).toBe(resolved.title.y + resolved.title.h + style.sectionGap)
      expect(resolved.conditionTab.x).toBe(resolved.valuesTab.x + resolved.valuesTab.w + style.tabGap)
      expect(resolved.valuesInput.y).toBe(resolved.valuesTab.y + resolved.valuesTab.h + style.sectionGap)
      expect(resolved.valuesList.y).toBe(resolved.summary.y + resolved.summary.h + style.sectionGap)
      expect(resolved.valuesList.y + resolved.valuesList.h + style.sectionGap).toBe(resolved.footer.y)
      expect(resolved.valuesList.x + resolved.valuesList.w + style.scrollbarGap).toBe(resolved.scrollbar.x)
      expect(resolved.cancelButton.x + resolved.cancelButton.w + style.sectionGap).toBe(resolved.applyButton.x)
      expect(resolved.applyButton.x + resolved.applyButton.w).toBe(bounds.x + bounds.w - style.padding)
    }
  })

  it('keeps popup body and footer controls inside undersized bounds', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 20,
      w: 1,
      h: Math.max(1, style.footerHeight + style.inputHeight),
    }
    const resolved = resolveGridFilterPopupLayout(
      bounds,
      style,
      deriveScrollbarStyle(ImGuiLightTheme).gutterSize,
    )
    const bodyRects = [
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
    ]

    expect(bodyRects.every(rect => rect.y >= bounds.y && rect.y + rect.h <= resolved.footer.y)).toBe(true)
    expect(resolved.cancelButton.x).toBeGreaterThanOrEqual(bounds.x)
    expect(resolved.applyButton.x + resolved.applyButton.w).toBeLessThanOrEqual(bounds.x + bounds.w)
    expect(resolved.cancelButton.y).toBeGreaterThanOrEqual(resolved.footer.y)
    expect(resolved.applyButton.y + resolved.applyButton.h).toBeLessThanOrEqual(bounds.y + bounds.h)
  })

  it('fits popup height to value rows and keeps condition mode compact', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const emptyValuesHeight = resolveGridFilterPopupPreferredHeight(style, 'values', 0)
    const fiveValuesHeight = resolveGridFilterPopupPreferredHeight(style, 'values', 5)
    const manyValuesHeight = resolveGridFilterPopupPreferredHeight(style, 'values', 10_000)
    const conditionHeight = resolveGridFilterPopupPreferredHeight(style, 'condition', 10_000)

    expect(emptyValuesHeight).toBeGreaterThan(conditionHeight)
    expect(fiveValuesHeight).toBeGreaterThan(emptyValuesHeight)
    expect(manyValuesHeight).toBe(style.maxHeight)
    expect(conditionHeight).toBe(style.conditionHeight)

    const valuesLayout = resolveGridFilterPopupLayout(
      { x: 10, y: 20, w: style.minWidth, h: fiveValuesHeight },
      style,
      deriveScrollbarStyle(ImGuiLightTheme).gutterSize,
    )
    expect(valuesLayout.valuesList.h).toBe(style.rowHeight * 6)
    expect(valuesLayout.valuesList.y + valuesLayout.valuesList.h + style.sectionGap).toBe(valuesLayout.footer.y)

    const conditionLayout = resolveGridFilterPopupLayout(
      { x: 10, y: 20, w: style.minWidth, h: conditionHeight },
      style,
      deriveScrollbarStyle(ImGuiLightTheme).gutterSize,
    )
    expect(conditionLayout.conditionInput.y + conditionLayout.conditionInput.h + style.sectionGap).toBe(
      conditionLayout.footer.y,
    )
  })

  it('keeps popup width independent from wide columns and aligns it to the filter edge', () => {
    const popupColumns: GridColumnDef<RowData>[] = [
      { key: 'id', title: 'ID', type: 'number', width: 80, widthMode: 'fixed' },
      { key: 'name', title: 'Name', type: 'text', width: 600, widthMode: 'fixed', filterable: true },
    ]
    const grid = new RenderDataGrid<RowData>({
      columns: popupColumns,
      rows: [{ id: 1, name: 'Alpha', qty: 1, active: true }],
      headerHeight: 28,
    })
    layout(grid, 900, 400)
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const globalOffset = { x: 40, y: 80 }
    const popup = grid.viewport.filterPopupLayout(
      grid.visibleColumns,
      globalOffset,
      1,
      { x: 0, y: 0, width: 1000, height: 700, dpr: 1 },
      style,
      style.maxHeight,
      resolveGridFilterPopupMinimumHeight(style, 'values'),
    )
    const columnRight = grid.viewport.cellX(grid.visibleColumns, globalOffset.x, 1) +
      (grid.viewport.colWidths[1] ?? 0)

    expect(popup.w).toBe(style.preferredWidth)
    expect(popup.w).toBeLessThan(grid.viewport.colWidths[1] ?? 0)
    expect(popup.x + popup.w).toBe(columnRight)
    grid.dispose()
  })

  it('prefers a usable below-anchor popup and caps its height to the chosen side', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 400, filterable: true }],
      rows: [{ id: 1, name: 'Alpha', qty: 1, active: true }],
      headerHeight: 28,
    })
    layout(grid, 500, 400)
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const viewport = { x: 0, y: 0, width: 700, height: 700, dpr: 1 }
    const globalOffset = { x: 20, y: 350 }
    const popup = grid.viewport.filterPopupLayout(
      grid.visibleColumns,
      globalOffset,
      0,
      viewport,
      style,
      style.maxHeight,
      resolveGridFilterPopupMinimumHeight(style, 'values'),
    )
    const expectedY = globalOffset.y + grid.viewport.headerSectionHeight + style.anchorGap
    const availableBelow = viewport.height - style.viewportMargin - expectedY

    expect(availableBelow).toBeGreaterThanOrEqual(style.minHeight)
    expect(availableBelow).toBeLessThan(style.maxHeight)
    expect(popup.y).toBe(expectedY)
    expect(popup.h).toBe(availableBelow)
    grid.dispose()
  })

  it.each([GraphiteDarkTheme, ImGuiLightTheme, ModernCompactLightTheme])('overlaps the header only when neither side can display filter candidates', theme => {
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 400, filterable: true }],
      rows: [{ id: 1, name: 'Alpha', qty: 1, active: true }],
    })
    layout(grid, 500, 400)
    const style = deriveGridFilterPopupStyle(theme)
    const viewport = { x: 12, y: 18, width: 680, height: 342, dpr: 1.5 }
    const popup = grid.viewport.filterPopupLayout(grid.visibleColumns, { x: 42, y: 146 }, 0,
      viewport, style, style.maxHeight, resolveGridFilterPopupMinimumHeight(style, 'values'))
    const { valuesList, footer, scrollbar } = resolveGridFilterPopupLayout(popup, style, deriveScrollbarStyle(theme).gutterSize)
    expect(popup.y).toBeGreaterThanOrEqual(viewport.y + style.viewportMargin)
    expect(popup.y).toBeLessThan(146)
    expect(valuesList.h).toBeGreaterThanOrEqual(style.rowHeight * 2)
    expect(scrollbar.h).toBe(valuesList.h)
    expect(valuesList.y + valuesList.h).toBeLessThanOrEqual(footer.y)
    expect(footer.y + footer.h).toBeLessThanOrEqual(viewport.y + viewport.height - style.viewportMargin)
    grid.dispose()
  })

  it('places the popup immediately above the header when below space is unusable', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 400, filterable: true }],
      rows: [{ id: 1, name: 'Alpha', qty: 1, active: true }],
      headerHeight: 28,
    })
    layout(grid, 500, 400)
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const globalOffset = { x: 20, y: 620 }
    const popup = grid.viewport.filterPopupLayout(
      grid.visibleColumns,
      globalOffset,
      0,
      { x: 0, y: 0, width: 700, height: 700, dpr: 1 },
      style,
      style.maxHeight,
      resolveGridFilterPopupMinimumHeight(style, 'values'),
    )

    expect(popup.y + popup.h).toBe(globalOffset.y - style.anchorGap)
    expect(popup.h).toBe(style.maxHeight)
    grid.dispose()
  })

  it('does not place values mode below when only the condition-mode minimum fits', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 400, filterable: true }],
      rows: [{ id: 1, name: 'Alpha', qty: 1, active: true }],
      headerHeight: 28,
    })
    layout(grid, 500, 400)
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const viewport = { x: 0, y: 0, width: 700, height: 700, dpr: 1 }
    const minimumValuesHeight = resolveGridFilterPopupMinimumHeight(style, 'values')
    const availableBelow = minimumValuesHeight - 1
    const globalOffset = {
      x: 20,
      y: viewport.height - style.viewportMargin - availableBelow -
        grid.viewport.headerSectionHeight - style.anchorGap,
    }
    const popup = grid.viewport.filterPopupLayout(
      grid.visibleColumns,
      globalOffset,
      0,
      viewport,
      style,
      style.maxHeight,
      minimumValuesHeight,
    )
    const resolved = resolveGridFilterPopupLayout(
      popup,
      style,
      deriveScrollbarStyle(ImGuiLightTheme).gutterSize,
    )

    expect(availableBelow).toBeGreaterThan(style.conditionHeight)
    expect(popup.y + popup.h).toBe(globalOffset.y - style.anchorGap)
    expect(resolved.valuesList.h).toBeGreaterThanOrEqual(style.rowHeight)
    grid.dispose()
  })

  it('renders an explicit empty value state without a selectable all row', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 20,
      w: style.minWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'values', 0),
    }
    setPopupTestContext(ImGuiLightTheme, { width: 420, height: 320, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'language', title: 'Language', type: 'text', filterable: true },
      getLayout: () => bounds,
      initialRule: null,
      initialValue: '',
      values: [],
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()

    const painted = paintGridFilterPopup(popup, ImGuiLightTheme)
    expect(painted.textCalls.some(call => call.text === '没有匹配值')).toBe(true)
    const dark = paintGridFilterPopup(popup, GraphiteDarkTheme)
    for (const label of ['没有匹配值', '0 个值']) {
      expect(dark.textCalls.find(call => call.text === label)?.color).toBe(colorToCSS(GraphiteDarkTheme.textSecondary))
    }
    expect(painted.textCalls.some(call => call.text === '全选')).toBe(false)

    popup.dispose()
  })

  it('hides value counts when every visible candidate has the same count', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 20,
      w: style.preferredWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'values', 3),
    }
    setPopupTestContext(ImGuiLightTheme, { width: 500, height: 500, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'name', title: 'Name', type: 'text', filterable: true },
      getLayout: () => bounds,
      initialRule: null,
      initialValue: '',
      values: ['Alpha', 'Beta', 'Gamma'].map(text => ({
        key: text,
        value: text,
        text,
        blank: false,
        count: 1,
      })),
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()

    const painted = paintGridFilterPopup(popup, ImGuiLightTheme)
    expect(painted.textCalls.some(call => call.text === '1')).toBe(false)
    popup.dispose()
  })

  it('reuses filtered value results across paint, hover, and debug reads', () => {
    const style = deriveGridFilterPopupStyle(ImGuiLightTheme)
    const bounds = {
      x: 10,
      y: 20,
      w: style.preferredWidth,
      h: resolveGridFilterPopupPreferredHeight(style, 'values', 10_000),
    }
    setPopupTestContext(ImGuiLightTheme, { width: 600, height: 500, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'name', title: 'Name', type: 'text', filterable: true },
      getLayout: () => bounds,
      initialRule: null,
      initialValue: '',
      values: Array.from({ length: 10_000 }, (_, index) => ({
        key: `value:${index}`,
        value: index,
        text: `Value ${index}`,
        blank: false,
        count: index + 1,
      })),
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()
    paintGridFilterPopup(popup, ImGuiLightTheme)
    const lowerCase = vi.spyOn(String.prototype, 'toLocaleLowerCase')
    const resolved = resolveGridFilterPopupLayout(
      bounds,
      style,
      deriveScrollbarStyle(ImGuiLightTheme).gutterSize,
    )

    paintGridFilterPopup(popup, ImGuiLightTheme)
    paintGridFilterPopup(popup, ImGuiLightTheme)
    popup.debugState()
    popup.onPointerMove({
      pointerId: 0,
      type: 'move',
      position: {
        x: resolved.valuesList.x + style.padding,
        y: resolved.valuesList.y + style.rowHeight * 1.5,
      },
    }, PopupManager.instance.context)

    expect(lowerCase.mock.calls.length).toBeLessThan(20)
    popup.dispose()
  })

  it('keeps popup paint read-only and resolves light, dark, hover, focus, and selected states from themes', () => {
    const bounds = { x: 10, y: 20, w: 320, h: 280 }
    setPopupTestContext(ImGuiDarkTheme, { width: 420, height: 320, dpr: 1 })
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'active', title: 'Active', type: 'checkbox', filterable: true },
      getLayout: () => bounds,
      initialRule: { key: 'active', operator: 'in', values: [0] },
      initialValue: '',
      values: Array.from({ length: 30 }, (_, index) => ({
        key: `value:${index}`,
        value: index,
        text: `Value ${index}`,
        blank: false,
        count: index + 1,
      })),
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()

    const darkStyle = deriveGridFilterPopupStyle(ImGuiDarkTheme)
    const resolved = resolveGridFilterPopupLayout(
      bounds,
      darkStyle,
      deriveScrollbarStyle(ImGuiDarkTheme).gutterSize,
    )
    popup.onPointerMove({
      pointerId: 0,
      type: 'move',
      position: {
        x: resolved.clearAction.x + resolved.clearAction.w / 2,
        y: resolved.clearAction.y + resolved.clearAction.h / 2,
      },
    }, PopupManager.instance.context)
    ;(popup as unknown as { _scrollY: number })._scrollY = Number.MAX_SAFE_INTEGER
    const beforePaint = popup.debugState()

    const darkPaint = paintGridFilterPopup(popup, ImGuiDarkTheme)
    expect(popup.debugState()).toEqual(beforePaint)
    expect(darkPaint.fillStyles).toContain(colorToCSS(derivePopupStyle(ImGuiDarkTheme).bgColor))
    expect(darkPaint.fillStyles).toContain(colorToCSS(darkStyle.tabBg.selectedBg!))
    expect(darkPaint.fillStyles).toContain(colorToCSS(darkStyle.tabIndicator))
    expect(darkPaint.fillStyles).toContain(colorToCSS(resolveBgColor(
      deriveTextInputStyle(ImGuiDarkTheme).inputBg,
      'hovered',
    )))
    const focusedBorder = colorToCSS(resolveBgColor(deriveTextInputStyle(ImGuiDarkTheme).inputBorder, 'focused'))
    expect(darkPaint.strokeStyles.filter(color => color === focusedBorder)).toHaveLength(1)

    setPopupTestContext(ImGuiLightTheme, { width: 420, height: 320, dpr: 1 })
    const lightPaint = paintGridFilterPopup(popup, ImGuiLightTheme)
    expect(lightPaint.fillStyles).toContain(colorToCSS(derivePopupStyle(ImGuiLightTheme).bgColor))
    expect(colorToCSS(derivePopupStyle(ImGuiLightTheme).bgColor)).not.toBe(
      colorToCSS(derivePopupStyle(ImGuiDarkTheme).bgColor),
    )
    expect(popup.debugState()).toEqual(beforePaint)

    popup.dispose()
  })

  it('allows readonly filtering but blocks filter interaction while disabled', () => {
    const grid = new RenderDataGrid<RowData>({
      columns: columns.map(column => ({ ...column, filterable: column.key === 'name' })),
      rows: [{ id: 1, name: 'Alpha', qty: 2, active: true }],
      rowHeight: 20,
      headerHeight: 20,
      readonly: true,
    })
    layout(grid)
    setPopupTestContext()
    const filterPosition = filterIconCenter(grid, 1)

    grid.onPointerDown({ pointerId: 0, position: filterPosition, type: 'down' })
    expect(grid.debugPopupState().filter.visible).toBe(true)
    PopupManager.instance.current?.close()

    grid.disabled = true
    grid.onPointerDown({ pointerId: 0, position: filterPosition, type: 'down' })
    expect(grid.debugPopupState().filter.visible).toBe(false)

    grid.dispose()
  })
})
