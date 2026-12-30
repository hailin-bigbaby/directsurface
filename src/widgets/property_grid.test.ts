// @vitest-environment jsdom
import { PipelineOwner } from '../core/render_object'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { InputComposer } from '../core/input_composer'
import { PopupManager } from '../core/popup_manager'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { ColorPickerPopup } from './color_picker'
import { DatePickerPopup } from './date_picker'
import { DropdownPopup } from './dropdown'
import { RenderPropertyInspector } from './property_inspector'
import { RenderPropertyGrid } from './property_grid'

function layout(grid: RenderPropertyGrid, maxWidth = 300, maxHeight = 200): void {
  grid.layout({ minWidth: 0, maxWidth, minHeight: 0, maxHeight }, true, {
    theme: ImGuiDarkTheme,
    pass: 'layout',
  })
}

describe('RenderPropertyGrid', () => {
  it('keeps deep row bounds and pointer hits aligned across group boundaries and filtering', () => {
    const rows = Array.from({ length: 10000 }, (_, i) => ({
      name: 'row-' + i, id: String(i), group: String(Math.floor(i / 10)), value: String(i),
    }))
    const grid = new RenderPropertyGrid({ rows, groupHeight: 29, rowHeight: 23 })
    try {
      layout(grid)
      expect(grid.contentHeight).toBe(1000 * 29 + 10000 * 23)
      grid.scrollY = grid.maxScrollY
      const last = grid.rowRectById('9999')!
      expect(last.y + last.height).toBe(grid.size.height)
      expect(grid['_paintRowIndexAt'](last.y)).toBe(10999)
      expect(grid['_paintRowIndexAt'](last.y - .1)).toBe(10998)
      grid.setView('row-9999', false)
      layout(grid)
      expect(grid.rowRectById('9999')?.y).toBe(29)
      expect(grid.rowRectById('9998')).toBeUndefined()
      expect(grid['_paintRowIndexAt'](28.9)).toBe(0)
      expect(grid['_paintRowIndexAt'](29)).toBe(1)
    } finally { grid.dispose() }
  })

  it('keeps the first disposal error and releases input, sibling popups, focus and owner', () => {
    const grid = new RenderPropertyGrid({ rows: [] })
    grid.attach(new PipelineOwner({}, ImGuiDarkTheme))
    FocusManager.instance.setFocus(grid)
    expect(grid.isFocused).toBe(true)
    const editor = grid['_inlineEditing']
    const popups = grid['_popupEditors']
    const first = new Error('end edit failed')
    vi.spyOn(editor, 'endEdit').mockImplementationOnce(() => { throw first })
    const input = vi.spyOn(editor.input, 'dispose')
    vi.spyOn(popups['_enumPopup'], 'dispose').mockImplementationOnce(() => { throw new Error('popup failed') })
    const color = vi.spyOn(popups['_colorPopup'], 'dispose')
    const date = vi.spyOn(popups['_datePopup'], 'dispose')
    expect(() => grid.dispose()).toThrow(first)
    expect(input).toHaveBeenCalledOnce()
    expect(color).toHaveBeenCalledOnce()
    expect(date).toHaveBeenCalledOnce()
    expect(grid.owner).toBeUndefined()
    expect(grid.isFocused).toBe(false)
    expect(FocusManager.instance.current).not.toBe(grid)
  })

  it('preserves collapsed groups through search and uses theme metrics for inspector hit regions', () => {
    const grid = new RenderPropertyGrid({ inspector: true, collapsedGroups: ['Layout'], rows: [
      { group: 'Layout', id: 'width', name: 'Width', value: '240', editor: 'number', editable: true, defaultValue: 180 },
      { group: 'Basic', id: 'name', name: 'Name', value: 'A' },
    ] })
    layout(grid)
    expect(grid.rowRectById('width')).toBeUndefined()
    grid.setView('wid', false)
    layout(grid)
    expect(grid.rowRectById('width')).toMatchObject({ y: ImGuiDarkTheme.dataHeaderHeight, height: ImGuiDarkTheme.dataRowHeight })
    expect(grid.rowRectById('name')).toBeUndefined()
    grid.setView('', true)
    layout(grid)
    expect(grid.rowRectById('name')?.y).toBe(0)
    grid.setView('', false)
    layout(grid)
    expect(grid.rowRectById('width')).toBeUndefined()
    grid.onPointerDown({ pointerId: 1, position: { x: 20, y: 10 }, type: 'down', button: 0, buttons: 1 })
    layout(grid)
    const rect = grid.rowRectById('width', 'value')!
    expect(rect.x).toBe(Math.round(300 * 0.38))
    grid.onPointerDown({ pointerId: 1, position: { x: rect.x - 17, y: rect.y + rect.height / 2 },
      type: 'down', button: 0, buttons: 1 })
    grid.onPointerUp({ pointerId: 1, position: { x: rect.x - 17, y: rect.y + rect.height / 2 },
      type: 'up', button: 0, buttons: 0 })
    expect(grid.rows[0]!.value).toBe('180')
    grid.dispose()
  })

  it('resets an edited inspector value without sending the intermediate draft to the owner', () => {
    const onValueCommit = vi.fn()
    const grid = new RenderPropertyGrid({ inspector: true, onValueCommit, rows: [
      { group: 'Layout', id: 'width', name: 'Width', value: '240', editor: 'number', editable: true, defaultValue: 180 },
    ] })
    layout(grid)
    expect(grid.requestEdit('Layout', 'Width')).toBe(true)
    const rect = grid.rowRectById('width', 'value')!
    grid.onPointerDown({ pointerId: 1, position: { x: rect.x - 17, y: rect.y + rect.height / 2 },
      type: 'down', button: 0, buttons: 1 })
    grid.onPointerUp({ pointerId: 1, position: { x: rect.x - 17, y: rect.y + rect.height / 2 },
      type: 'up', button: 0, buttons: 0 })
    expect(onValueCommit).toHaveBeenCalledTimes(1)
    expect(onValueCommit.mock.calls[0]![1]).toBe(180)
    expect(grid.isEditing).toBe(false)
    grid.dispose()
  })

  it('normalizes defaults, cancels a drag outside and clears hidden selection', () => {
    const onValueCommit = vi.fn()
    const onSelectedRowChange = vi.fn()
    const grid = new RenderPropertyGrid({ inspector: true, onValueCommit, onSelectedRowChange,
      selectedRowId: 'width', rows: [
        { group: 'Layout', id: 'width', name: 'Width', value: '80', editor: 'number', unit: 'px',
          max: 100, decimals: 1, editable: true, defaultValue: '150.25 px' },
      ] })
    layout(grid)
    const rect = grid.rowRectById('width', 'value')!
    const position = { x: rect.x - 17, y: rect.y + rect.height / 2 }
    const down = () => grid.onPointerDown({ pointerId: 1, position, type: 'down', button: 0, buttons: 1 })
    down()
    grid.onPointerUp({ pointerId: 1, position: { x: 1, y: 1 }, type: 'up', button: 0, buttons: 0 })
    expect(onValueCommit).not.toHaveBeenCalled()
    down()
    grid.onPointerUp({ pointerId: 1, position, type: 'up', button: 0, buttons: 0 })
    expect(onValueCommit).toHaveBeenCalledWith(expect.anything(), 100)
    expect(grid.rows[0]!.value).toBe('100')
    grid.setView('unmatched', false)
    expect(grid.selectedRowId).toBeUndefined()
    expect(grid.selectedRow).toBeUndefined()
    expect(onSelectedRowChange).toHaveBeenCalledTimes(1)
    expect(onSelectedRowChange).toHaveBeenCalledWith(undefined)
    grid.dispose()
  })

  it('checks the final stepper direction even without an intervening move', () => {
    const grid = new RenderPropertyGrid({ inspector: true, rows: [
      { group: 'Layout', id: 'w', name: 'Width', value: '24', editor: 'number', editable: true },
    ] })
    layout(grid)
    const rect = grid.rowRectById('w', 'value')!
    const up = { x: rect.x + rect.width - 8, y: rect.y + 7 }
    const down = { ...up, y: rect.y + rect.height - 7 }
    grid.onPointerDown({ pointerId: 1, position: up, type: 'down', button: 0, buttons: 1 })
    grid.onPointerUp({ pointerId: 1, position: down, type: 'up', button: 0, buttons: 0 })
    expect(grid.editingState?.draftValue).toBe('24')
    grid.onPointerMove({ pointerId: 1, position: up, type: 'move', buttons: 0 })
    expect((grid as any)._inlineEditing.state.numberStepperHovered).toBe('up')
    grid.onPointerLeave({ pointerId: 1, position: up, type: 'move', buttons: 0 })
    expect((grid as any)._inlineEditing.state.numberStepperHovered).toBeNull()
    grid.dispose()
  })

  it('keeps a rejected draft when changing the inspector view', () => {
    const grid = new RenderPropertyGrid({ inspector: true, onValueCommit: () => false,
      rows: [{ group: 'A', id: 'x', name: 'Text', value: 'Before', editable: true, editor: 'text' }] })
    layout(grid)
    expect(grid.requestEdit('A', 'Text')).toBe(true)
    const input = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement
    input.value = 'After'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    expect(grid.setView('hidden', true)).toBe(false)
    expect(grid.editingState?.draftValue).toBe('After')
    grid.dispose()
  })

  afterEach(() => {
    FocusManager.disposeInstance()
    InputComposer.disposeInstance()
    PopupManager.disposeInstance()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('stores grouped rows and computes a stable readonly layout', () => {
    const grid = new RenderPropertyGrid({
      rows: [
        { group: '节点', name: 'type', value: 'data-ele-text' },
        { group: '标识', name: 'id', value: 'projectSummary' },
        { group: '标识', name: 'caption', value: '摘要' },
      ],
    })

    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 400 }, true, {
      theme: ImGuiDarkTheme,
      pass: 'layout',
    })

    expect(grid.rows).toHaveLength(3)
    expect(grid.size.width).toBe(320)
    expect(grid.size.height).toBeGreaterThan(0)
  })

  it('can group by display labels while committing with stable property keys', () => {
    const grid = new RenderPropertyGrid({ groupByLabel: true, rows: [
      { group: 'Text', groupLabel: '常用', name: 'Text', value: 'A' },
      { group: 'Object', groupLabel: '常用', name: 'X', value: '0', editable: true },
      { group: 'Object', groupLabel: '事件', name: 'Name', value: 'shape' },
    ] })
    grid.layout({ minWidth: 300, maxWidth: 300, minHeight: 200, maxHeight: 200 })
    expect(grid.rowRect('Object', 'X')!.y - grid.rowRect('Text', 'Text')!.y).toBe(26)
    expect(grid.rowRect('Object', 'Name')!.y - grid.rowRect('Object', 'X')!.y).toBe(50)
    expect(grid.commitValue('Object', 'X', '5')).toBe(true)
    expect(grid.rows[1]!.value).toBe('5')
    grid.dispose()
  })

  it('updates layout when rows are replaced', () => {
    const grid = new RenderPropertyGrid()
    grid.rows = [
      { group: '节点', name: 'type', value: 'doc' },
    ]

    grid.layout({ minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 200 }, true, {
      theme: ImGuiDarkTheme,
      pass: 'layout',
    })

    expect(grid.rows).toEqual([
      { group: '节点', name: 'type', value: 'doc' },
    ])
    expect(grid.size.height).toBeGreaterThan(26)
  })

  it('resolves row and value-cell rectangles for popup anchors', () => {
    const grid = new RenderPropertyGrid({
      rows: [
        { group: 'Text', name: 'Color', value: '#111827', editor: 'color', editable: true },
        { group: 'Text', name: 'Wrap', value: 'true', editor: 'boolean', editable: true },
      ],
      nameColumnWidth: 100,
    })
    grid.layout({ minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 200 }, true, {
      theme: ImGuiDarkTheme,
      pass: 'layout',
    })
    grid.offset = { x: 10, y: 20 }

    const rowRect = grid.rowRect('Text', 'Color')
    const valueRect = grid.rowRect('Text', 'Color', 'value')

    expect(rowRect).toEqual({ x: 10, y: 44, width: 300, height: 26 })
    expect(valueRect).toEqual({ x: 110, y: 44, width: 200, height: 26 })
  })

  it('resizes the name and value columns from their shared divider', () => {
    const grid = new RenderPropertyGrid({
      rows: [
        { id: 'field', group: 'Semantics', name: 'Field', value: 'quantity' },
      ],
      nameColumnWidth: 100,
    })
    layout(grid, 300, 200)
    grid.offset = { x: 10, y: 20 }
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()

    grid.onPointerDown({
      pointerId: 1,
      position: { x: 110, y: 57 },
      type: 'down',
      button: 0,
      buttons: 1,
      setPointerCapture,
    })
    grid.onPointerMove({ pointerId: 1, position: { x: 180, y: 57 }, type: 'move', buttons: 1 })
    grid.onPointerUp({
      pointerId: 1,
      position: { x: 180, y: 57 },
      type: 'up',
      button: 0,
      buttons: 0,
      releasePointerCapture,
    })

    expect(setPointerCapture).toHaveBeenCalled()
    expect(releasePointerCapture).toHaveBeenCalled()
    expect(grid.nameColumnWidth).toBe(170)
    expect(grid.rowRectById('field', 'value')).toEqual({ x: 180, y: 44, width: 130, height: 26 })
    expect(grid.selectedRowId).toBeUndefined()
  })

  it('clamps resized columns so both sides remain usable', () => {
    const grid = new RenderPropertyGrid({
      rows: [{ id: 'field', group: 'Semantics', name: 'Field', value: 'quantity' }],
      nameColumnWidth: 100,
    })
    layout(grid, 300, 200)

    grid.onPointerDown({
      pointerId: 1,
      position: { x: 100, y: 37 },
      type: 'down',
      button: 0,
      buttons: 1,
    })
    grid.onPointerMove({ pointerId: 1, position: { x: 500, y: 37 }, type: 'move', buttons: 1 })
    grid.onPointerUp({ pointerId: 1, position: { x: 500, y: 37 }, type: 'up', button: 0, buttons: 0 })

    expect(grid.rowRectById('field', 'value')).toEqual({ x: 228, y: 24, width: 72, height: 26 })
  })

  it('exposes full name and value text as tooltips only when that cell is truncated', () => {
    const longLabel = 'Column Context Parent Cell Alignment'
    const longValue = 'Inherited dataset value that is much wider than the value column'
    const grid = new RenderPropertyGrid({
      rows: [{ id: 'context', group: 'Semantics', name: 'context', label: longLabel, value: longValue }],
      nameColumnWidth: 100,
    })
    layout(grid, 260, 200)
    grid.offset = { x: 10, y: 20 }

    grid.onPointerMove({ pointerId: 1, position: { x: 40, y: 57 }, type: 'move', buttons: 0 })
    expect(grid.tooltip).toBe(longLabel)
    expect(grid.tooltipDelay).toBe(350)

    grid.onPointerMove({ pointerId: 1, position: { x: 160, y: 57 }, type: 'move', buttons: 0 })
    expect(grid.tooltip).toBe(longValue)

    grid.onPointerMove({ pointerId: 1, position: { x: 40, y: 30 }, type: 'move', buttons: 0 })
    expect(grid.tooltip).toBe('')
  })

  it('repaints when pointer cancellation clears a hovered property row', () => {
    const grid = new RenderPropertyGrid({
      rows: [{ id: 'field', group: 'Semantics', name: 'Field', value: 'quantity' }],
    })
    layout(grid, 260, 200)
    const markNeedsPaint = vi.spyOn(grid, 'markNeedsPaint')

    grid.onPointerMove({ pointerId: 1, position: { x: 30, y: 37 }, type: 'move', buttons: 0 })
    markNeedsPaint.mockClear()
    grid.onPointerCancel({ pointerId: 1, position: { x: 30, y: 37 }, type: 'cancel', buttons: 0 })

    expect(markNeedsPaint).toHaveBeenCalled()
  })

  it('resolves rows from global pointer positions', () => {
    const grid = new RenderPropertyGrid({
      rows: [
        { group: 'Text', name: 'Color', value: '#111827', editor: 'color', editable: true },
        { group: 'Text', name: 'Wrap', value: 'true', editor: 'boolean', editable: true },
      ],
      nameColumnWidth: 100,
    })
    grid.layout({ minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 200 }, true, {
      theme: ImGuiDarkTheme,
      pass: 'layout',
    })
    grid.offset = { x: 10, y: 20 }

    const hit = grid.rowAtPosition({ x: 260, y: 57 })

    expect(hit?.row).toEqual(expect.objectContaining({ group: 'Text', name: 'Color' }))
    expect(hit?.rect).toEqual({ x: 10, y: 44, width: 300, height: 26 })
    expect(grid.rowAtPosition({ x: 5, y: 57 })).toBeUndefined()
    expect(grid.rowAtPosition({ x: 260, y: 15 })).toBeUndefined()
  })

  it('uses row ids to resolve duplicate property names', () => {
    const grid = new RenderPropertyGrid({
      rows: [
        { id: 'first-warning', group: 'Warnings', name: 'Warning', value: 'first' },
        { id: 'second-warning', group: 'Warnings', name: 'Warning', value: 'second' },
      ],
      nameColumnWidth: 100,
    })
    grid.layout({ minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 200 }, true, {
      theme: ImGuiDarkTheme,
      pass: 'layout',
    })
    grid.offset = { x: 10, y: 20 }

    const hit = grid.rowAtPosition({ x: 160, y: 75 })

    expect(hit?.row).toEqual(expect.objectContaining({ id: 'second-warning', value: 'second' }))
    expect(hit?.rect).toEqual({ x: 10, y: 70, width: 300, height: 26 })
    expect(grid.rowRectById('second-warning')).toEqual({ x: 10, y: 70, width: 300, height: 26 })
  })

  it('owns vertical scrolling when rows exceed the viewport', () => {
    const grid = new RenderPropertyGrid({
      rows: Array.from({ length: 10 }, (_, index) => ({
        group: 'Many',
        name: `prop${index}`,
        value: String(index),
      })),
      nameColumnWidth: 100,
    })
    layout(grid, 300, 80)
    grid.offset = { x: 10, y: 20 }

    expect(grid.size.height).toBe(80)
    expect(grid.contentHeight).toBeGreaterThan(grid.size.height)
    expect(grid.maxScrollY).toBeGreaterThan(0)

    grid.scrollY = 52
    const hit = grid.rowAtPosition({ x: 40, y: 45 })

    expect(hit?.row).toEqual(expect.objectContaining({ group: 'Many', name: 'prop2' }))
    expect(hit?.rect).toEqual({ x: 10, y: 44, width: expect.any(Number), height: 26 })
    expect(grid.rowAtPosition({ x: 309, y: 45 })).toBeUndefined()
  })

  it('scrolls its own content from the mouse wheel', () => {
    const grid = new RenderPropertyGrid({
      rows: Array.from({ length: 10 }, (_, index) => ({
        group: 'Many',
        name: `prop${index}`,
        value: String(index),
      })),
    })
    layout(grid, 300, 80)

    const consumed = grid.onWheel({ pointerId: 1, position: { x: 20, y: 20 }, type: 'wheel', deltaX: 0, deltaY: 1 })

    expect(consumed).toBe(true)
    expect(grid.scrollY).toBeGreaterThan(0)
  })

  it('keeps a user scroll across layout after selecting an enum property', () => {
    const grid = new RenderPropertyGrid({
      rows: Array.from({ length: 20 }, (_, index) => ({
        id: `row-${index}`, group: 'Many', name: `prop${index}`, value: 'A', editable: true,
        editor: 'enum', enumItems: [{ label: 'A', value: 'A' }, { label: 'B', value: 'B' }],
      })),
    })
    layout(grid, 300, 120)
    grid.selectedRowId = 'row-0'
    layout(grid, 300, 120)
    expect(grid.scrollY).toBe(0)

    expect(grid.onWheel({ pointerId: 1, position: { x: 24, y: 60 }, type: 'wheel', deltaX: 0, deltaY: 1 })).toBe(true)
    const scrolled = grid.scrollY
    layout(grid, 300, 121)
    expect(grid.scrollY).toBe(scrolled)
    expect(grid.selectedRow?.id).toBe('row-0')

    grid.selectedRowId = 'row-19'
    layout(grid, 300, 121)
    expect(grid.scrollY).toBe(grid.maxScrollY)
  })

  it('requests edits only for editable rows', () => {
    const onEditRequested = vi.fn()
    const grid = new RenderPropertyGrid({
      rows: [
        { group: '标识', name: 'caption', label: '标题', value: 'Chief Complaint', editor: 'text', editable: true },
        { group: '节点', name: 'type', value: 'data-ele-text' },
      ],
      onEditRequested,
    })

    expect(grid.requestEdit('标识', 'caption')).toBe(true)
    expect(grid.requestEdit('节点', 'type')).toBe(false)
    expect(onEditRequested).toHaveBeenCalledTimes(1)
    expect(onEditRequested).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'caption',
        label: '标题',
        editor: 'text',
      }),
      expect.objectContaining({
        editor: 'text',
        commit: expect.any(Function),
        updateDisplayValue: expect.any(Function),
        setError: expect.any(Function),
      }),
    )
  })

  it('selects rows and opens editable value cells on single click', () => {
    const onEditRequested = vi.fn()
    const onSelectedRowChange = vi.fn()
    const grid = new RenderPropertyGrid({
      rows: [
        { id: 'caption', group: '标识', name: 'caption', label: '标题', value: 'Chief Complaint', editor: 'text', editable: true },
      ],
      nameColumnWidth: 100,
      onEditRequested,
      onSelectedRowChange,
    })
    layout(grid, 300, 200)
    grid.offset = { x: 10, y: 20 }
    const stopPropagation = vi.fn()

    grid.onPointerDown({ pointerId: 1, position: { x: 160, y: 57 }, type: 'down', button: 0, buttons: 1, stopPropagation })

    expect(grid.selectedRowId).toBe('caption')
    expect(onSelectedRowChange).toHaveBeenCalledWith(expect.objectContaining({ id: 'caption' }))
    expect(onEditRequested).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'caption' }),
      expect.objectContaining({ editor: 'text' }),
    )
    expect(stopPropagation).toHaveBeenCalled()
  })

  it('selects editable labels without changing enum or boolean values', () => {
    const onEditRequested = vi.fn()
    const onValueCommit = vi.fn(() => true)
    const onSelectedRowChange = vi.fn()
    const grid = new RenderPropertyGrid({
      rows: [
        {
          id: 'parent',
          group: 'Semantics',
          name: 'Parent Cell',
          value: '',
          editor: 'enum',
          editable: true,
          enumItems: [{ label: 'None', value: '' }, { label: 'A1', value: 'a1' }],
        },
        { id: 'bold', group: 'Style', name: 'Bold', value: 'false', editor: 'boolean', editable: true },
      ],
      nameColumnWidth: 100,
      onEditRequested,
      onValueCommit,
      onSelectedRowChange,
    })
    layout(grid, 300, 200)
    grid.offset = { x: 10, y: 20 }

    grid.onPointerDown({ pointerId: 1, position: { x: 50, y: 57 }, type: 'down', button: 0, buttons: 1 })
    grid.onPointerDown({ pointerId: 1, position: { x: 50, y: 109 }, type: 'down', button: 0, buttons: 1 })

    expect(grid.selectedRowId).toBe('bold')
    expect(onSelectedRowChange).toHaveBeenCalledTimes(2)
    expect(onEditRequested).not.toHaveBeenCalled()
    expect(onValueCommit).not.toHaveBeenCalled()
    expect(grid.rows.map(row => row.value)).toEqual(['', 'false'])
  })

  it('commits edited values through the target callback and updates display rows', () => {
    const onValueCommit = vi.fn(() => true)
    const grid = new RenderPropertyGrid({
      rows: [
        { group: '列表', name: 'options', value: '[]', editor: 'options', editable: true },
      ],
      onValueCommit,
    })

    const nextValue = [{ code: 'A', value: 'Alpha' }]
    expect(grid.commitValue('列表', 'options', nextValue)).toBe(true)

    expect(onValueCommit).toHaveBeenCalledWith(expect.objectContaining({ name: 'options' }), nextValue)
    expect(grid.rows[0]?.value).toBe('[{"code":"A","value":"Alpha"}]')
  })

  it('keeps the current value when the target callback rejects a commit', () => {
    const grid = new RenderPropertyGrid({
      rows: [
        { group: '标识', name: 'caption', value: 'Before', editor: 'text', editable: true },
      ],
      onValueCommit: () => false,
    })

    expect(grid.commitValue('标识', 'caption', 'After')).toBe(false)
    expect(grid.rows[0]?.value).toBe('Before')
  })

  it('activates boolean rows by toggling their committed value', () => {
    const onValueCommit = vi.fn(() => true)
    const grid = new RenderPropertyGrid({
      rows: [
        { group: 'Text', name: 'Wrap', value: 'true', editor: 'boolean', editable: true },
      ],
      onValueCommit,
    })

    expect(grid.activateValue('Text', 'Wrap')).toBe(true)

    expect(onValueCommit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Wrap' }), false)
    expect(grid.rows[0]?.value).toBe('false')
  })

  it('activates a mixed boolean row by applying true to the selection', () => {
    const onValueCommit = vi.fn(() => true)
    const grid = new RenderPropertyGrid({
      rows: [
        { group: 'Style', name: 'Bold', value: 'mixed', editor: 'boolean', editable: true },
      ],
      onValueCommit,
    })

    expect(grid.activateValue('Style', 'Bold')).toBe(true)
    expect(onValueCommit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Bold' }), true)
    expect(grid.rows[0]?.value).toBe('true')
  })

  it('moves selection with arrow keys and edits the selected row from keyboard', () => {
    const onEditRequested = vi.fn()
    const grid = new RenderPropertyGrid({
      rows: [
        { id: 'name', group: 'Text', name: 'Name', value: 'Label', editor: 'text', editable: true },
        { id: 'color', group: 'Text', name: 'Color', value: '#111827', editor: 'color', editable: true },
      ],
      selectedRowId: 'name',
      onEditRequested,
    })
    layout(grid, 300, 200)
    const preventDefault = vi.fn()

    expect(grid.onKeyDown({ key: 'ArrowDown', preventDefault } as unknown as KeyboardEvent)).toBe(true)
    expect(grid.selectedRowId).toBe('color')
    expect(grid.onKeyDown({ key: 'Enter', preventDefault } as unknown as KeyboardEvent)).toBe(true)

    expect(onEditRequested).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'color' }),
      expect.objectContaining({ editor: 'color' }),
    )
    expect(preventDefault).toHaveBeenCalledTimes(2)
  })

  it('automatically grows the description panel for fully wrapped text', () => {
    const grid = new RenderPropertyGrid({
      rows: [{
        id: 'maximum-decimals',
        group: 'Format',
        name: 'Maximum Decimals',
        value: '2',
        description: '格式化结果最多保留的小数位数。超过的部分会按照当前数值格式执行四舍五入，并且完整说明不应被省略。',
      }],
      selectedRowId: 'maximum-decimals',
      showDescriptionPanel: true,
    })

    layout(grid, 320, 500)
    const wideHeight = grid.descriptionPanelHeight
    expect(grid.descriptionPanelHeight).toBe(grid.descriptionContentHeight)

    layout(grid, 180, 500)
    expect(grid.descriptionPanelHeight).toBeGreaterThan(wideHeight)
    expect(grid.descriptionPanelHeight).toBe(grid.descriptionContentHeight)
  })

  it('keeps a usable property viewport and scrolls exceptionally long descriptions', () => {
    const grid = new RenderPropertyGrid({
      rows: Array.from({ length: 8 }, (_, index) => ({
        id: `property-${index}`,
        group: 'Format',
        name: `Property ${index}`,
        value: String(index),
        description: index === 0 ? '很长的属性说明。'.repeat(80) : '普通属性说明。',
      })),
      selectedRowId: 'property-0',
      showDescriptionPanel: true,
    })
    layout(grid, 220, 180)

    expect(grid.descriptionContentHeight).toBeGreaterThan(grid.descriptionPanelHeight)
    expect(grid.descriptionPanelHeight).toBeLessThanOrEqual(102)
    expect(grid.maxDescriptionScrollY).toBeGreaterThan(0)

    const panelY = grid.size.height - grid.descriptionPanelHeight + 4
    expect(grid.onWheel({ pointerId: 1, position: { x: 40, y: panelY }, type: 'wheel', deltaX: 0, deltaY: 1 })).toBe(true)
    expect(grid.descriptionScrollY).toBeGreaterThan(0)
  })

  it('supports manual description height and restores automatic sizing on divider double click', () => {
    const grid = new RenderPropertyGrid({
      rows: Array.from({ length: 8 }, (_, index) => ({
        id: index === 0 ? 'field' : `field-${index}`,
        group: 'Semantics',
        name: index === 0 ? 'Field' : `Field ${index}`,
        value: 'quantity',
        description: '选择当前数据上下文中的字段。',
      })),
      selectedRowId: 'field',
      showDescriptionPanel: true,
    })
    layout(grid, 300, 240)
    const automaticHeight = grid.descriptionPanelHeight
    const dividerY = grid.size.height - automaticHeight - 3

    grid.onPointerDown({ pointerId: 1, position: { x: 150, y: dividerY }, type: 'down', button: 0, buttons: 1 })
    grid.onPointerMove({ pointerId: 1, position: { x: 150, y: dividerY - 20 }, type: 'move', buttons: 1 })
    grid.onPointerUp({ pointerId: 1, position: { x: 150, y: dividerY - 20 }, type: 'up', button: 0, buttons: 0 })

    expect(grid.descriptionPanelHeight).toBeGreaterThan(automaticHeight)
    const resizedDividerY = grid.size.height - grid.descriptionPanelHeight - 3
    grid.onPointerDown({
      pointerId: 1,
      position: { x: 150, y: resizedDividerY },
      type: 'down',
      button: 0,
      buttons: 1,
      clickCount: 2,
    })
    layout(grid, 300, 240)

    expect(grid.descriptionPanelHeight).toBe(automaticHeight)
  })

  it('toggles the selected boolean row from keyboard', () => {
    const onValueCommit = vi.fn(() => true)
    const grid = new RenderPropertyGrid({
      rows: [
        { id: 'wrap', group: 'Text', name: 'Wrap', value: 'true', editor: 'boolean', editable: true },
      ],
      selectedRowId: 'wrap',
      onValueCommit,
    })
    layout(grid, 300, 200)
    const preventDefault = vi.fn()

    expect(grid.onKeyDown({ key: ' ', preventDefault } as unknown as KeyboardEvent)).toBe(true)

    expect(onValueCommit).toHaveBeenCalledWith(expect.objectContaining({ id: 'wrap' }), false)
    expect(grid.rows[0]?.value).toBe('false')
    expect(preventDefault).toHaveBeenCalled()
  })

  it('activates enum rows by cycling through enum items', () => {
    const onValueCommit = vi.fn(() => true)
    const grid = new RenderPropertyGrid({
      rows: [
        {
          group: 'Text',
          name: 'HorizontalAlign',
          value: 'left',
          editor: 'enum',
          editable: true,
          enumItems: [
            { label: 'Left', value: 'left' },
            { label: 'Center', value: 'center' },
            { label: 'Right', value: 'right' },
          ],
        },
      ],
      onValueCommit,
    })

    expect(grid.activateValue('Text', 'HorizontalAlign')).toBe(true)
    expect(grid.activateValue('Text', 'HorizontalAlign')).toBe(true)

    expect(onValueCommit).toHaveBeenNthCalledWith(1, expect.objectContaining({ name: 'HorizontalAlign' }), 'center')
    expect(onValueCommit).toHaveBeenNthCalledWith(2, expect.objectContaining({ name: 'HorizontalAlign' }), 'right')
    expect(grid.rows[0]?.value).toBe('right')
  })

  it('does not activate non-interactive editable rows', () => {
    const onValueCommit = vi.fn(() => true)
    const grid = new RenderPropertyGrid({
      rows: [
        { group: 'Text', name: 'Text', value: 'Label', editor: 'text', editable: true },
      ],
      onValueCommit,
    })

    expect(grid.activateValue('Text', 'Text')).toBe(false)
    expect(onValueCommit).not.toHaveBeenCalled()
  })

  it('uses the default image-source editor to read a local image file as a base64 data URI', async () => {
    const file = Object.assign(new File(['local image'], 'local.png', { type: 'image/png' }), { close: vi.fn() })
    const dataUri = 'data:image/png;base64,bG9jYWw='
    const onValueCommit = vi.fn(() => true)
    class StubFileReader {
      result: string | ArrayBuffer | null = null
      onload: ((event: ProgressEvent<FileReader>) => void) | null = null
      onerror: ((event: ProgressEvent<FileReader>) => void) | null = null
      readAsDataURL(_file: File): void {
        this.result = dataUri
        queueMicrotask(() => this.onload?.({} as ProgressEvent<FileReader>))
      }
    }
    vi.stubGlobal('FileReader', StubFileReader)
    const createElement = document.createElement.bind(document)
    const inputs: HTMLInputElement[] = []
    vi.spyOn(document, 'createElement').mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
      const element = createElement(tagName, options)
      if (tagName.toLowerCase() === 'input') {
        const input = element as HTMLInputElement
        Object.defineProperty(input, 'files', { configurable: true, value: [file] })
        input.click = vi.fn(() => {
          input.dispatchEvent(new Event('change'))
        })
        inputs.push(input)
      }
      return element
    }) as typeof document.createElement)
    const grid = new RenderPropertyGrid({
      rows: [
        { group: 'Image', name: 'Source', value: '', editor: 'image-source', editable: true },
      ],
      onValueCommit,
    })

    expect(grid.requestEdit('Image', 'Source')).toBe(true)
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(inputs).toHaveLength(1)
    expect(inputs[0]!.type).toBe('file')
    expect(inputs[0]!.accept).toBe('image/*')
    expect(inputs[0]!.isConnected).toBe(false)
    expect(onValueCommit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Source' }), dataUri)
    expect(grid.rows[0]?.value).toBe(dataUri)
    expect(file.close).toHaveBeenCalledOnce()
  })

  it('lets editorHandlers override the default editor behavior', () => {
    const onValueCommit = vi.fn(() => true)
    const imageSourceHandler = vi.fn(context => {
      context.commit('data:image/png;base64,Y3VzdG9t')
    })
    const grid = new RenderPropertyGrid({
      rows: [
        { group: 'Image', name: 'Source', value: '', editor: 'image-source', editable: true },
      ],
      editorHandlers: {
        'image-source': imageSourceHandler,
      },
      onValueCommit,
    })

    expect(grid.requestEdit('Image', 'Source')).toBe(true)

    expect(imageSourceHandler).toHaveBeenCalledWith(expect.objectContaining({
      editor: 'image-source',
      commit: expect.any(Function),
    }))
    expect(onValueCommit).toHaveBeenCalledWith(expect.objectContaining({ name: 'Source' }), 'data:image/png;base64,Y3VzdG9t')
    expect(grid.rows[0]?.value).toBe('data:image/png;base64,Y3VzdG9t')
  })

  it('falls back to onEditRequested when an editor handler declines synchronously', () => {
    const customHandler = vi.fn(() => false)
    const onEditRequested = vi.fn()
    const grid = new RenderPropertyGrid({
      rows: [
        { group: 'Custom', name: 'Value', value: 'Before', editor: 'custom-editor', editable: true },
      ],
      editorHandlers: {
        'custom-editor': customHandler,
      },
      onEditRequested,
    })

    expect(grid.requestEdit('Custom', 'Value')).toBe(true)

    expect(customHandler).toHaveBeenCalledWith(expect.objectContaining({ editor: 'custom-editor' }))
    expect(onEditRequested).toHaveBeenCalledWith(
      expect.objectContaining({ group: 'Custom', name: 'Value' }),
      expect.objectContaining({ editor: 'custom-editor' }),
    )
  })

  it('falls through a declining legacy edit request into the built-in text editor', () => {
    const onEditRequested = vi.fn(() => false)
    const grid = new RenderPropertyGrid({
      rows: [{ id: 'name', group: 'Basic', name: 'Name', value: 'Alpha', editor: 'text', editable: true }],
      onEditRequested,
    })
    layout(grid)

    expect(grid.requestEdit('Basic', 'Name')).toBe(true)
    expect(onEditRequested).toHaveBeenCalledOnce()
    expect(grid.editingState).toMatchObject({
      rowId: 'name',
      editor: 'text',
      draftValue: 'Alpha',
      mode: 'inline',
    })
    expect(InputComposer.instance.value).toBe('Alpha')
    expect(InputComposer.instance.selectionStart).toBe(0)
    expect(InputComposer.instance.selectionEnd).toBe(5)

    grid.dispose()
  })

  it('keeps editorHandlers and a handled onEditRequested ahead of common built-ins', () => {
    const textHandler = vi.fn(() => true)
    const onEditRequested = vi.fn(() => true)
    const handlerGrid = new RenderPropertyGrid({
      rows: [{ id: 'name', group: 'Basic', name: 'Name', value: 'Alpha', editor: 'text', editable: true }],
      editorHandlers: { text: textHandler },
      onEditRequested,
    })

    expect(handlerGrid.requestEdit('Basic', 'Name')).toBe(true)
    expect(textHandler).toHaveBeenCalledOnce()
    expect(onEditRequested).not.toHaveBeenCalled()
    expect(handlerGrid.isEditing).toBe(false)
    expect(InputComposer.instance.hasSession).toBe(false)
    handlerGrid.dispose()

    const requestGrid = new RenderPropertyGrid({
      rows: [{ id: 'name', group: 'Basic', name: 'Name', value: 'Alpha', editor: 'text', editable: true }],
      onEditRequested,
    })
    expect(requestGrid.requestEdit('Basic', 'Name')).toBe(true)
    expect(onEditRequested).toHaveBeenCalledOnce()
    expect(requestGrid.isEditing).toBe(false)
    expect(InputComposer.instance.hasSession).toBe(false)
    requestGrid.dispose()
  })

  it('commits a built-in text draft from the real InputComposer session', () => {
    const onValueCommit = vi.fn(() => true)
    const grid = new RenderPropertyGrid({
      rows: [{ id: 'name', group: 'Basic', name: 'Name', value: 'Alpha', editor: 'text', editable: true }],
      onValueCommit,
    })
    layout(grid)
    expect(grid.requestEdit('Basic', 'Name')).toBe(true)

    const textarea = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement
    textarea.value = 'Gamma'
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

    expect(onValueCommit).toHaveBeenCalledWith(expect.objectContaining({ id: 'name' }), 'Gamma')
    expect(grid.rows[0]?.value).toBe('Gamma')
    expect(grid.isEditing).toBe(false)
    expect(InputComposer.instance.hasSession).toBe(false)

    grid.dispose()
  })

  it('keeps the inline draft and composer active when a commit is rejected', () => {
    const onValueCommit = vi.fn(() => false)
    const grid = new RenderPropertyGrid({
      rows: [{ id: 'name', group: 'Basic', name: 'Name', value: 'Alpha', editor: 'text', editable: true }],
      onValueCommit,
    })
    layout(grid)
    expect(grid.requestEdit('Basic', 'Name')).toBe(true)

    const textarea = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement
    textarea.value = 'Rejected'
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

    expect(grid.rows[0]?.value).toBe('Alpha')
    expect(grid.editingState).toMatchObject({
      draftValue: 'Rejected',
      errorText: '值未通过校验',
    })
    expect(InputComposer.instance.hasSession).toBe(true)

    grid.dispose()
  })

  it('suspends a rejected draft on external focus and restores it when focus returns', () => {
    const grid = new RenderPropertyGrid({
      rows: [{ id: 'name', group: 'Basic', name: 'Name', value: 'Alpha', editor: 'text', editable: true }],
      onValueCommit: () => false,
    })
    const other = {
      focused: false,
      focusIn() { this.focused = true },
      focusOut() { this.focused = false },
      get isFocused() { return this.focused },
    }
    layout(grid)
    FocusManager.instance.register(grid)
    FocusManager.instance.register(other)
    FocusManager.instance.setFocus(grid)
    expect(grid.requestEdit('Basic', 'Name')).toBe(true)
    const textarea = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement
    textarea.value = 'Rejected'
    textarea.dispatchEvent(new Event('input', { bubbles: true }))

    FocusManager.instance.setFocus(other)

    expect(grid.editingState).toMatchObject({ draftValue: 'Rejected', suspended: true })
    expect(InputComposer.instance.hasSession).toBe(false)
    FocusManager.instance.setFocus(grid)
    expect(grid.editingState).toMatchObject({ draftValue: 'Rejected', suspended: false })
    expect(InputComposer.instance.hasSession).toBe(true)
    expect(InputComposer.instance.value).toBe('Rejected')

    FocusManager.instance.unregister(other)
    FocusManager.instance.unregister(grid)
    grid.dispose()
  })

  it('cancels an inline draft with Escape without invoking onValueCommit', () => {
    const onValueCommit = vi.fn()
    const grid = new RenderPropertyGrid({
      rows: [{ id: 'name', group: 'Basic', name: 'Name', value: 'Alpha', editor: 'text', editable: true }],
      onValueCommit,
    })
    layout(grid)
    expect(grid.requestEdit('Basic', 'Name')).toBe(true)

    const textarea = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement
    textarea.value = 'Draft'
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))

    expect(onValueCommit).not.toHaveBeenCalled()
    expect(grid.rows[0]?.value).toBe('Alpha')
    expect(grid.isEditing).toBe(false)

    grid.dispose()
  })

  it('commits and advances to the next editable row with Tab', () => {
    const onValueCommit = vi.fn(() => true)
    const grid = new RenderPropertyGrid({
      rows: [
        { id: 'first', group: 'Basic', name: 'First', value: 'Alpha', editor: 'text', editable: true },
        { id: 'readonly', group: 'Basic', name: 'Readonly', value: 'Skip' },
        { id: 'second', group: 'Basic', name: 'Second', value: 'Beta', editor: 'text', editable: true },
      ],
      selectedRowId: 'first',
      onValueCommit,
    })
    layout(grid)
    expect(grid.requestEdit('Basic', 'First')).toBe(true)

    const textarea = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement
    textarea.value = 'Committed'
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }))

    expect(grid.rows[0]?.value).toBe('Committed')
    expect(grid.selectedRowId).toBe('second')
    expect(grid.editingState).toMatchObject({ rowId: 'second', draftValue: 'Beta' })
    expect(InputComposer.instance.value).toBe('Beta')

    grid.dispose()
  })

  it('normalizes number drafts with unit, step precision, and bounds before commit', () => {
    const onValueCommit = vi.fn(() => true)
    const grid = new RenderPropertyGrid({
      rows: [{
        id: 'width',
        group: 'Layout',
        name: 'Width',
        value: '12.34 mm',
        editor: 'number',
        editable: true,
        unit: 'mm',
        step: 0.05,
        min: 0,
        max: 20,
      }],
      onValueCommit,
    })
    layout(grid)
    expect(grid.requestEdit('Layout', 'Width')).toBe(true)
    expect(InputComposer.instance.value).toBe('12.34')

    const textarea = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement
    textarea.value = '25.678'
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

    expect(onValueCommit).toHaveBeenCalledWith(expect.objectContaining({ id: 'width' }), 20)
    expect(grid.rows[0]?.value).toBe('20')

    grid.dispose()
  })

  it('steps from the configured base and accepts clearing an optional number', () => {
    const grid = new RenderPropertyGrid({
      rows: [{ id: 'qty', group: 'Basic', name: 'Qty', value: '', editable: true,
        editor: 'number', numberStepBase: 10, step: 2, clearable: true }],
    })
    try {
      layout(grid)
      expect(grid.requestEdit('Basic', 'Qty')).toBe(true)
      const input = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
      expect(grid.commitEdit()).toBe(true)
      expect(grid.rows[0]?.value).toBe('12')
      expect(grid.requestEdit('Basic', 'Qty')).toBe(true)
      const next = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement
      next.value = ''
      next.dispatchEvent(new Event('input', { bubbles: true }))
      expect(grid.commitEdit()).toBe(true)
      expect(grid.rows[0]?.value).toBe('')
    } finally {
      grid.dispose()
    }
  })

  it('rejects number prefixes instead of accepting parseFloat-style trailing text', () => {
    const onEditError = vi.fn()
    const onValueCommit = vi.fn()
    const grid = new RenderPropertyGrid({
      rows: [{ id: 'count', group: 'Basic', name: 'Count', value: '2', editor: 'number', editable: true }],
      onEditError,
      onValueCommit,
    })
    layout(grid)
    expect(grid.requestEdit('Basic', 'Count')).toBe(true)

    const textarea = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement
    textarea.value = '12abc'
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
    textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

    expect(onValueCommit).not.toHaveBeenCalled()
    expect(onEditError).toHaveBeenCalledWith(expect.objectContaining({ id: 'count' }), '请输入有效数字')
    expect(grid.editingState).toMatchObject({ draftValue: '12abc', errorText: '请输入有效数字' })

    grid.dispose()
  })

  it('opens the built-in enum popup and commits the original typed option value', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 600, height: 400, dpr: 1 },
    }))
    const onValueCommit = vi.fn(() => true)
    const grid = new RenderPropertyGrid({
      rows: [{
        id: 'level',
        group: 'Basic',
        name: 'Level',
        value: '1',
        editor: 'enum',
        editable: true,
        enumItems: [{ label: 'One', value: 1 }, { label: 'Two', value: 2 }],
      }],
      onValueCommit,
    })
    layout(grid)

    expect(grid.requestEdit('Basic', 'Level')).toBe(true)
    expect(PopupManager.instance.current).toBeInstanceOf(DropdownPopup)
    expect(grid.editingState).toMatchObject({ rowId: 'level', editor: 'enum', mode: 'popup' })
    PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
    PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))

    expect(onValueCommit).toHaveBeenCalledWith(expect.objectContaining({ id: 'level' }), 2)
    expect(grid.rows[0]?.value).toBe('2')
    expect(PopupManager.instance.current).toBeNull()

    grid.dispose()
  })

  it('keeps the built-in enum popup open when the host rejects selection', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 600, height: 400, dpr: 1 },
    }))
    const grid = new RenderPropertyGrid({
      rows: [{
        id: 'mode',
        group: 'Basic',
        name: 'Mode',
        value: 'a',
        editor: 'enum',
        editable: true,
        enumItems: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }],
      }],
      onValueCommit: () => false,
    })
    layout(grid)
    expect(grid.requestEdit('Basic', 'Mode')).toBe(true)

    PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
    PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))

    expect(PopupManager.instance.current).toBeInstanceOf(DropdownPopup)
    expect(grid.rows[0]?.value).toBe('a')
    expect(grid.editingState).toMatchObject({ errorText: '值未通过校验' })

    grid.dispose()
  })

  it('uses built-in color and date popups with the shared commit gate', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const onValueCommit = vi.fn(() => true)
    const grid = new RenderPropertyGrid({
      rows: [
        { id: 'color', group: 'Style', name: 'Color', value: '#112233', editor: 'color', editable: true },
        { id: 'date', group: 'Style', name: 'Date', value: '2026-09-01', editor: 'date', editable: true },
      ],
      onValueCommit,
    })
    layout(grid, 320, 240)

    expect(grid.requestEdit('Style', 'Color')).toBe(true)
    expect(PopupManager.instance.current).toBeInstanceOf(ColorPickerPopup)
    expect((PopupManager.instance.current as ColorPickerPopup).debugState().color).toEqual({ r: 17, g: 34, b: 51, a: 1 })
    ;(PopupManager.instance.current as any)._onConfirm({ r: 255, g: 0, b: 128, a: 1 })
    expect(onValueCommit).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'color' }), '#ff0080')
    PopupManager.instance.current?.close()

    expect(grid.requestEdit('Style', 'Date')).toBe(true)
    expect(PopupManager.instance.current).toBeInstanceOf(DatePickerPopup)
    ;(PopupManager.instance.current as any)._calendar.selected = { year: 2026, month: 10, day: 2 }
    ;(PopupManager.instance.current as any)._confirmAndClose()
    expect(onValueCommit).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'date' }), '2026-10-02')

    grid.dispose()
  })

  it('closes an enum popup on Tab and starts the next built-in editor', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 600, height: 400, dpr: 1 },
    }))
    const grid = new RenderPropertyGrid({
      rows: [
        {
          id: 'mode',
          group: 'Basic',
          name: 'Mode',
          value: 'a',
          editor: 'enum',
          editable: true,
          enumItems: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b' }],
        },
        { id: 'name', group: 'Basic', name: 'Name', value: 'Alpha', editor: 'text', editable: true },
      ],
      selectedRowId: 'mode',
    })
    layout(grid)
    expect(grid.requestEdit('Basic', 'Mode')).toBe(true)

    const event = new KeyboardEvent('keydown', { key: 'Tab', cancelable: true })
    expect(PopupManager.instance.handleKeyDown(event)).toBe(true)

    expect(event.defaultPrevented).toBe(true)
    expect(PopupManager.instance.current).toBeNull()
    expect(grid.selectedRowId).toBe('name')
    expect(grid.editingState).toMatchObject({ rowId: 'name', editor: 'text' })
    expect(InputComposer.instance.value).toBe('Alpha')

    grid.dispose()
  })
})

it('preserves collapsed groups through search and uses theme metrics for inspector hit regions', () => {
  const inspector = new RenderPropertyInspector({ collapsedGroups: ['Layout'], rows: [
    { group: 'Layout', id: 'width', name: 'Width', value: '240', editor: 'number', editable: true, defaultValue: 180 },
    { group: 'Basic', id: 'name', name: 'Name', value: 'A' },
  ] })
  const { grid } = inspector
  layout(grid)
  expect(grid.rowRectById('width')).toBeUndefined()
  grid.setView('wid', false)
  layout(grid)
  expect(grid.rowRectById('width')).toMatchObject({ y: ImGuiDarkTheme.dataHeaderHeight, height: ImGuiDarkTheme.dataRowHeight })
  expect(grid.rowRectById('name')).toBeUndefined()
  grid.setView('', true)
  layout(grid)
  expect(grid.rowRectById('name')?.y).toBe(0)
  grid.setView('', false)
  layout(grid)
  expect(grid.rowRectById('width')).toBeUndefined()
  grid.onPointerDown({ pointerId: 1, position: { x: 20, y: 10 }, type: 'down', button: 0, buttons: 1 })
  layout(grid)
  const rect = grid.rowRectById('width', 'value')!
  expect(rect.x).toBe(Math.round(300 * 0.38))
  grid.onPointerDown({ pointerId: 1, position: { x: rect.x - 17, y: rect.y + rect.height / 2 },
    type: 'down', button: 0, buttons: 1 })
  grid.onPointerUp({ pointerId: 1, position: { x: rect.x - 17, y: rect.y + rect.height / 2 },
    type: 'up', button: 0, buttons: 0 })
  expect(grid.rows[0]!.value).toBe('180')
  inspector.dispose()
})
