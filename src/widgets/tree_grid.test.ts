// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { DrawList } from '../rendering/draw_list'
import { TextMeasurer } from '../core/text_measurer'
import { deriveGridCellStyle } from '../theme/component_styles'
import { FocusManager } from '../core/focus_manager'
import { InputComposer } from '../core/input_composer'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { PopupManager } from '../core/popup_manager'
import { RenderTreeGrid, type TreeGridNode } from './tree_grid'
import type { GridColumnDef } from './grid_view'

function inputElement(): HTMLTextAreaElement {
  const input = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement | null
  if (!input) throw new Error('Input composer not created')
  return input
}
afterEach(() => {
  PopupManager.disposeInstance()
  FocusManager.disposeInstance()
  InputComposer.disposeInstance()
  vi.restoreAllMocks()
})
interface DemoRow { name: string; code: string; category: string; count: number; active: boolean }
const columns: GridColumnDef<DemoRow>[] = [
  { type: 'text', key: 'name', title: 'Name', width: 120 },
  { type: 'text', key: 'code', title: 'Code', width: 100 },
  { type: 'text', key: 'category', title: 'Category', width: 120 },
]
function createRoots(): TreeGridNode<DemoRow>[] {
  return [{ key: 'root-a', row: { name: 'Alpha', code: 'A01', category: 'Group', count: 1, active: true } }]
}
function layout(grid: RenderTreeGrid<DemoRow>): void {
  grid.layout({ minWidth: 0, maxWidth: 480, minHeight: 0, maxHeight: 240 })
}

describe('TreeGrid column replacement', () => {
  it.each(['reorder', 'replace', 'remove'] as const)('cancels the old draft when columns %s', change => {
    const roots = createRoots()
    const before = { ...roots[0]!.row }
    const onCellChange = vi.fn()
    const grid = new RenderTreeGrid({ columns, roots, treeColumnKey: 'name', editable: true, onCellChange })
    layout(grid)
    expect(grid.beginEdit(0, 'code')).toBe(true)
    inputElement().value = 'pending-code'
    inputElement().dispatchEvent(new Event('input'))
    grid.columns = change === 'reorder'
      ? [columns[1]!, columns[0]!, ...columns.slice(2)]
      : change === 'replace'
        ? columns.map(column => ({ ...column }))
        : columns.filter(column => column.key !== 'code')
    expect(grid.editingCell).toBe(null)
    expect(InputComposer.instance.hasSession).toBe(false)
    grid.commitEdit()
    expect(roots[0]!.row).toEqual(before)
    expect(onCellChange).not.toHaveBeenCalled()
    expect(grid.beginEdit(0, 'name')).toBe(true)
    inputElement().value = 'new-name'
    inputElement().dispatchEvent(new Event('input'))
    grid.commitEdit()
    expect(roots[0]!.row.name).toBe('new-name')
    expect(roots[0]!.row.code).toBe(before.code)
    expect(onCellChange).toHaveBeenCalledOnce()
    grid.dispose()
  })

  it('closes a popup editor before replacing its columns', () => {
    const roots = createRoots()
    const popupColumns: GridColumnDef<DemoRow>[] = [columns[0]!, {
      type: 'text', key: 'category', title: 'Category', width: 120,
      editor: { kind: 'select', options: [{ value: 'Group', label: 'Group' }, { value: 'Item', label: 'Item' }] },
    }]
    const grid = new RenderTreeGrid({ columns: popupColumns, roots, treeColumnKey: 'name', editable: true })
    layout(grid)
    expect(grid.beginEdit(0, 'category')).toBe(true)
    const popup = PopupManager.instance.current!
    expect(PopupManager.instance.stack).toContain(popup)
    grid.columns = [popupColumns[1]!, popupColumns[0]!]
    expect(PopupManager.instance.stack).not.toContain(popup)
    expect(grid.editingCell).toBe(null)
    expect(roots[0]!.row.category).toBe('Group')
    grid.dispose()
  })
})

describe('TreeGrid actions and state', () => {
  function createFlatRoots(count: number): TreeGridNode<DemoRow>[] {
    return Array.from({ length: count }, (_, index) => ({
      key: `flat-${index}`,
      row: {
        name: `项目 ${index}`,
        code: `CODE-${index}`,
        category: '项目',
        count: index,
        active: true,
      },
    }))
  }

  function layout<T extends Record<string, any>>(grid: RenderTreeGrid<T>, width = 360, height = 180): void {
    grid.layout({ minWidth: 0, maxWidth: width, minHeight: 0, maxHeight: height }, false, { theme: ImGuiDarkTheme })
  }

  function paintTreeGrid<T extends Record<string, any>>(grid: RenderTreeGrid<T>, theme = ImGuiDarkTheme): string[] {
    const textCalls: string[] = []
    let fillStyle: unknown = ''
    let strokeStyle: unknown = ''
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn((value) => {
        textCalls.push(String(value))
      }),
      measureText: vi.fn(text => ({ width: Array.from(String(text)).length * 8 }) as TextMetrics),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      arc: vi.fn(),
      translate: vi.fn(),
      scale: vi.fn(),
      set fillStyle(value: unknown) { fillStyle = value },
      get fillStyle() { return fillStyle as string },
      set strokeStyle(value: unknown) { strokeStyle = value },
      get strokeStyle() { return strokeStyle as string },
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D
    grid.paint(new PaintContext(ctx, theme), { x: 0, y: 0 })
    return textCalls
  }

  function visibleNodeAt(grid: RenderTreeGrid<DemoRow>, index: number): TreeGridNode<DemoRow> {
    const node = grid.getVisibleNodes()[index]
    if (!node) throw new Error(`Missing visible tree node ${index}`)
    return node
  }

  it('keeps keyboard actions on the clicked row when another row is selected', () => {
    const roots = createFlatRoots(3)
    const invoke = vi.fn()
    const grid = new RenderTreeGrid<DemoRow>({ roots, treeColumnKey: 'name',
      columns: [columns[0]!, { type: 'text', key: 'op', title: 'Actions', pinned: 'right', width: 100,
        actions: [{ key: 'view', label: 'View', invoke }] }] })
    layout(grid)
    grid.selectedKey = roots[0]!.key
    const viewport = (grid as any)._viewport
    const position = { x: viewport.viewWidth - 50, y: viewport.headerHeight + 1.5 * viewport.rowHeight }
    grid.onPointerDown({ pointerId: 1, type: 'down', position })
    grid.onPointerUp({ pointerId: 1, type: 'up', position })
    expect(grid.selectedKey).toBe(roots[0]!.key)
    expect(grid.getFocusedNode()).toBe(roots[1])
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(invoke.mock.calls).toEqual([[roots[1]!.row], [roots[1]!.row]])
    grid.dispose()
  })

  it('rechecks pinned actions on release and never selects or edits an action cell', () => {
    const invoke = vi.fn()
    const select = vi.fn()
    const roots = createRoots()
    let disabled = false
    let visible = true
    const grid = new RenderTreeGrid<DemoRow>({ columns: [columns[0]!, {
      type: 'text', key: 'op', title: 'Actions', pinned: 'right', width: 110,
      actions: [{ key: 'inspect', label: 'Inspect', invoke, visible: () => visible, disabled: () => disabled }],
    }], roots, treeColumnKey: 'name', editable: true, onSelect: select })
    layout(grid)
    expect(paintTreeGrid(grid)).toContain('Inspect')
    const viewport = (grid as any)._viewport
    const position = { x: viewport.viewWidth - 55, y: viewport.headerHeight + viewport.rowHeight / 2 }
    const down = () => grid.onPointerDown({ type: 'down', pointerId: 1, position })
    const up = () => grid.onPointerUp({ type: 'up', pointerId: 1, position })
    expect(grid.cursorAt(position)).toBe('pointer')
    down()
    disabled = true
    up()
    expect(invoke).not.toHaveBeenCalled()
    disabled = false
    down()
    up()
    expect(invoke).toHaveBeenCalledWith(roots[0]!.row)
    expect(select).not.toHaveBeenCalled()
    expect(grid.beginEdit(roots[0]!, 1)).toBe(false)
    down()
    grid.roots = createRoots()
    up()
    expect(invoke).toHaveBeenCalledTimes(1)
    visible = false
    expect(paintTreeGrid(grid)).not.toContain('Inspect')
    grid.dispose()
  })

  it('keeps headers but shields stale rows and restores selection after loading', () => {
    const grid = new RenderTreeGrid({ columns, roots: createRoots(), treeColumnKey: 'name', editable: true })
    layout(grid)
    const first = visibleNodeAt(grid, 0)
    grid.selectedKey = first.key
    for (const state of ['loading', 'error', 'empty'] as const) {
      grid.stateMessage = 'Status'
      grid.dataState = state
      const text = paintTreeGrid(grid)
      expect(text).toContain('Name')
      expect(text).toContain('Status')
      expect(text).not.toContain(first.row.name)
      expect(grid.beginEdit(first, 'name')).toBe(false)
      expect(grid.getCopyText()).toBeNull()
    }
    grid.dataState = 'ready'
    expect(grid.selectedKey).toBe(first.key)
    expect(paintTreeGrid(grid)).toContain(first.row.name)
    grid.roots = []
    expect(grid.effectiveDataState).toBe('empty')
    grid.dispose()
  })

  it.each([true, false])('keeps the focused last visible node after widening a column only at the bottom=%s', atBottom => {
    const grid = new RenderTreeGrid({
      columns: [{ ...columns[0]!, width: 220, fixed: true }, columns[1]!], treeColumnKey: 'name', rowHeight: 30, headerHeight: 30,
      roots: [{ ...createFlatRoots(1)[0]!, key: 'parent', children: createFlatRoots(39) }],
      defaultExpandedKeys: ['parent'],
    })
    layout(grid, 350, 180)
    const viewport = grid['_viewport']
    viewport.setScrollY(40, 1050)
    grid.onPointerDown({ pointerId: 1, type: 'down', position: { x: 265, y: 170 } })
    grid.onPointerUp({ pointerId: 1, type: 'up', position: { x: 265, y: 170 } })
    if (atBottom) {
      // Complete any pending selection reveal before testing the resize itself.
      grid.markNeedsLayout()
      layout(grid, 350, 180)
    } else {
      grid.onWheel({ type: 'wheel', pointerId: 1, position: { x: 265, y: 100 }, deltaX: 0, deltaY: -1 })
    }
    expect(viewport.scrollY).toBe(atBottom ? 1050 : 990)
    grid.onPointerDown({ pointerId: 1, type: 'down', position: { x: 220, y: 10 } })
    grid.onPointerUp({ pointerId: 1, type: 'up', position: { x: 260, y: 10 } })
    layout(grid, 350, 180)
    expect(viewport.viewHeight).toBe(150 - viewport.scrollbarWidth())
    expect(grid.debugState()).toMatchObject({ selectedKey: 'flat-38', focusedItemIndex: 39,
      scrollY: atBottom ? 1050 + viewport.scrollbarWidth() : 990 })
    grid.dispose()
  })

  it.each([
    ['text', 'left', 'ABC'],
    ['text', 'center', 'ABC'],
    ['number', 'right', 123],
    ['time', 'right', '09:30:00'],
  ] as const)('aligns %s editing, hit testing and IME at %s', (type, align, value) => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderTreeGrid({
      columns: [
        { key: 'name', title: 'Name', type: 'text', width: 100, pinned: 'left' },
        { key: 'value', title: 'Value', type, width: 180, align },
      ],
      roots: [{ key: 'n', row: { name: 'Node', value } }],
      treeColumnKey: 'name', editable: true, headerHeight: 30, rowHeight: 32,
    })
    layout(grid)
    const draw = vi.spyOn(DrawList.prototype, 'fillText')
    const position = vi.spyOn(InputComposer.instance, 'updatePosition')
    expect(grid.beginEdit(0, 'value')).toBe(true)
    const text = String(value)
    const padding = deriveGridCellStyle(ImGuiDarkTheme).paddingH
    const width = text.length * 8
    const x = align === 'left' ? 100 + padding : align === 'center' ? 190 - width / 2 : 280 - padding - width
    paintTreeGrid(grid)
    expect(draw.mock.calls.find(call => call[0] === text)?.[1]).toBe(x)
    expect(position).toHaveBeenLastCalledWith(x + width, expect.any(Number))
    const point = { x: x + 8, y: 46 }
    grid.onPointerDown({ pointerId: 1, type: 'down', position: point })
    grid.onPointerUp({ pointerId: 1, type: 'up', position: point })
    expect(inputElement().selectionStart).toBe(1)
    expect(inputElement().selectionEnd).toBe(1)
    expect(position).toHaveBeenLastCalledWith(x + 8, expect.any(Number))
    grid.cancelEdit()
    expect(grid.roots[0]!.row.value).toBe(value)
    grid.dispose()
  })

  it('uses the editing cell style when centering IME composition and selecting text', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderTreeGrid({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 100 },
        { key: 'code', title: 'Code', type: 'text', width: 180, align: 'right' }],
      roots: createRoots(), treeColumnKey: 'name', editable: true, headerHeight: 30, rowHeight: 32,
      resolveCellStyle: ({ editing }) => editing ? { align: 'center' } : undefined,
    })
    layout(grid)
    expect(grid.beginEdit(0, 'code')).toBe(true)
    const position = vi.spyOn(InputComposer.instance, 'updatePosition')
    grid.onPointerDown({ pointerId: 1, type: 'down', position: { x: 186, y: 46 } })
    grid.onPointerMove({ pointerId: 1, type: 'move', position: { x: 202, y: 46 } })
    grid.onPointerUp({ pointerId: 1, type: 'up', position: { x: 202, y: 46 } })
    const ta = inputElement()
    expect([ta.selectionStart, ta.selectionEnd]).toEqual([1, 3])
    ta.dispatchEvent(new CompositionEvent('compositionstart'))
    ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: '中' }))
    expect(position).toHaveBeenLastCalledWith(198, expect.any(Number))
    grid.cancelEdit()
    grid.dispose()
  })

  it.each([65, 240])('keeps the tree editor reachable with indent, checkbox and icon at width %i', width => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const grid = new RenderTreeGrid({
      columns: [{ key: 'name', title: 'Name', type: 'text', width }],
      roots: [{ key: 'p', row: { name: 'Parent' }, children: [
        { key: 'c', icon: 'document', row: { name: 'ABC' } },
      ] }],
      treeColumnKey: 'name', selectionMode: 'check', defaultExpandAll: true, editable: true,
    })
    layout(grid)
    const draw = vi.spyOn(DrawList.prototype, 'fillText')
    paintTreeGrid(grid)
    const idleX = draw.mock.calls.find(call => call[0] === 'ABC')?.[1]
    draw.mockClear()
    expect(grid.beginEdit(1, 'name')).toBe(true)
    paintTreeGrid(grid)
    const editX = draw.mock.calls.find(call => call[0] === 'ABC')![1]
    expect(editX + 24).toBeLessThan(width)
    if (width === 240) expect(editX).toBe(idleX)
    expect(grid.editing.singleLineInput.hitCharIndexFromGlobal(editX + 16)).toBe(2)
    grid.dispose()
  })

  it('reveals a right-aligned caret inside an oversized column beside a pinned tree', () => {
    const grid = new RenderTreeGrid({
      columns: [{ key: 'name', title: 'Name', type: 'text', width: 100, pinned: 'left' },
        { key: 'code', title: 'Code', type: 'text', width: 600, align: 'right' }],
      roots: createRoots(), treeColumnKey: 'name', editable: true,
    })
    layout(grid)
    const position = vi.spyOn(InputComposer.instance, 'updatePosition')
    expect(grid.beginEdit(0, 'code')).toBe(true)
    const caret = position.mock.calls.at(-1)![0]
    expect(grid.debugState().scrollX).toBeGreaterThan(0)
    expect(caret).toBeGreaterThan(100)
    expect(caret).toBeLessThan(grid['_viewport'].viewWidth)
    grid.dispose()
  })
})
