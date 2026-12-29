// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { InputComposer } from '../../core/input_composer'
import { PopupManager } from '../../core/popup_manager'
import { DrawList } from '../../rendering/draw_list'
import { resolveHairlineWidth } from '../../rendering/pixel_geometry'
import { PaintContext } from '../../rendering/paint_context'
import { ImGuiDarkTheme } from '../../theme/default_theme'
import { deriveGridFilterPopupStyle, deriveScrollbarStyle } from '../../theme/component_styles'
import { GridFilterPopupController } from './grid_filter_popup_controller'
import { GridFilterPopup, resolveGridFilterPopupLayout } from './popup/grid_filter_popup'

function inputElement(): HTMLTextAreaElement {
  const ta = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement | null
  if (!ta) throw new Error('InputComposer textarea was not created')
  return ta
}

function popupContext() {
  return {
    theme: ImGuiDarkTheme,
    viewport: { width: 420, height: 320, dpr: 1 },
    setCursor: () => {},
  }
}

afterEach(() => {
  PopupManager.disposeInstance()
  InputComposer.instance.dispose()
  vi.restoreAllMocks()
})

describe('GridFilterPopupController', () => {
  it('clips the footer inside the rounded panel border without drawing a second outline', () => {
    PopupManager.instance.setContextProvider(popupContext)
    const bounds = { x: 10, y: 20, w: 300, h: 280 }
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'name', title: '名称', type: 'text', filterable: true },
      getLayout: () => bounds,
      initialRule: null,
      initialValue: '',
      values: [{ key: 'a', value: 'a', text: 'Alpha', blank: false, count: 1 }],
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()
    const ctx = {
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(), rect: vi.fn(), clip: vi.fn(),
      fill: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(), strokeRect: vi.fn(), fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 10 })), moveTo: vi.fn(), lineTo: vi.fn(), arc: vi.fn(),
    } as unknown as CanvasRenderingContext2D
    const panelPaint = vi.spyOn(DrawList.prototype, 'fillAndStrokeRect')
    const roundedClip = vi.spyOn(DrawList.prototype, 'pushRoundedClip')
    const fillRect = vi.spyOn(DrawList.prototype, 'fillRect')
    const strokeRect = vi.spyOn(DrawList.prototype, 'strokeRect')

    popup.paint(new PaintContext(ctx, ImGuiDarkTheme))

    const footer = resolveGridFilterPopupLayout(
      bounds,
      deriveGridFilterPopupStyle(ImGuiDarkTheme),
      deriveScrollbarStyle(ImGuiDarkTheme).gutterSize,
    ).footer
    const footerPaint = fillRect.mock.calls.findIndex(call =>
      call[0] === footer.x && call[1] === footer.y && call[2] === footer.w && call[3] === footer.h
    )
    const inset = resolveHairlineWidth(ctx, 1)
    const panelClip = roundedClip.mock.calls.findIndex(call =>
      call[0] === bounds.x + inset && call[1] === bounds.y + inset &&
      call[2] === bounds.w - 2 * inset && call[3] === bounds.h - 2 * inset && (call[4] ?? 0) > 0
    )
    const panelOutlines = strokeRect.mock.calls.map((call, index) => ({ call, index })).filter(({ call }) =>
      call[0] === bounds.x && call[1] === bounds.y && call[2] === bounds.w && call[3] === bounds.h && (call[6] ?? 0) > 0
    )
    expect(footerPaint).toBeGreaterThanOrEqual(0)
    expect(panelClip).toBeGreaterThanOrEqual(0)
    expect(roundedClip.mock.invocationCallOrder[panelClip]!).toBeLessThan(fillRect.mock.invocationCallOrder[footerPaint]!)
    const initial = panelPaint.mock.calls.findIndex(call =>
      call[0] === bounds.x && call[1] === bounds.y && call[2] === bounds.w && call[3] === bounds.h &&
      call[5] !== undefined && (call[6] ?? 0) > 0 && (call[7] ?? 0) > 0
    )
    expect(initial).toBeGreaterThanOrEqual(0)
    expect(panelPaint.mock.invocationCallOrder[initial]!).toBeLessThan(roundedClip.mock.invocationCallOrder[panelClip]!)
    expect(panelOutlines).toHaveLength(0)
    popup.dispose()
  })

  it('keeps condition edits as a draft until Enter applies them', () => {
    PopupManager.instance.setContextProvider(popupContext)
    const setFilterValue = vi.fn()
    let filters: any[] = []
    const onMarkNeedsPaint = vi.fn()
    const controller = new GridFilterPopupController({
      owner: {},
      dataModel: {
        getFilterValue: vi.fn(() => 'ready'),
        setFilterValue,
        distinctFilterValues: vi.fn(() => ({ values: [], truncated: false })),
        get filters() { return filters },
        set filters(value: any[]) { filters = value },
      } as any,
      viewport: {
        filterPopupLayout: vi.fn(() => ({ x: 10, y: 20, w: 300, h: 280 })),
      } as any,
      getGlobalOffset: () => ({ x: 0, y: 0 }),
      getColumns: () => [{ key: 'status', title: 'Status', type: 'text', filterable: true }],
      onMarkNeedsPaint,
    })

    controller.openFilterPopup(0)
    const popup = PopupManager.instance.current as GridFilterPopup
    expect(popup).toBeInstanceOf(GridFilterPopup)
    expect(popup.debugState()).toMatchObject({ mode: 'condition', valueText: 'ready' })
    expect(filters).toEqual([])

    const ta = inputElement()
    ta.value = 'done'
    ta.dispatchEvent(new Event('input'))
    expect(filters).toEqual([])

    expect(popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))).toBe(true)
    expect(setFilterValue).toHaveBeenCalledWith('status', '')
    expect(filters).toEqual([{ key: 'status', operator: 'contains', value: 'done', valueTo: undefined }])
    expect(controller.filterPopupColumn).toBe(-1)
    expect(onMarkNeedsPaint).toHaveBeenCalled()
  })

  it('applies checked value choices as an in filter', () => {
    PopupManager.instance.setContextProvider(popupContext)
    let filters: any[] = []
    const controller = new GridFilterPopupController({
      owner: {},
      dataModel: {
        getFilterValue: vi.fn(() => ''),
        setFilterValue: vi.fn(),
        distinctFilterValues: vi.fn(() => ({
          truncated: false,
          values: [
            { key: 'boolean:true', value: true, text: 'True', blank: false, count: 2 },
            { key: 'boolean:false', value: false, text: 'False', blank: false, count: 1 },
          ],
        })),
        get filters() { return filters },
        set filters(value: any[]) { filters = value },
      } as any,
      viewport: {
        filterPopupLayout: vi.fn(() => ({ x: 10, y: 20, w: 300, h: 280 })),
      } as any,
      getGlobalOffset: () => ({ x: 0, y: 0 }),
      getColumns: () => [{ key: 'active', title: 'Active', type: 'checkbox', filterable: true }],
      onMarkNeedsPaint: vi.fn(),
    })

    controller.openFilterPopup(0)
    const popup = PopupManager.instance.current as GridFilterPopup
    expect(popup.debugState()).toMatchObject({
      mode: 'values',
      selectedCount: 2,
      candidateCount: 2,
      inputSessionActive: true,
    })

    const valuePointer = { button: 0, position: { x: 40, y: 180 } } as any
    popup.onPointerDown(valuePointer, popupContext())
    popup.onPointerUp(valuePointer, popupContext())
    expect(popup.debugState().selectedCount).toBe(1)
    expect(filters).toEqual([])

    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    expect(filters).toEqual([{
      key: 'active',
      operator: 'in',
      values: [false],
    }])
  })

  it('only consumes vertical wheel input when the values list overflows', () => {
    PopupManager.instance.setContextProvider(popupContext)
    const createPopup = (valueCount: number) => new GridFilterPopup({
      owner: {},
      column: { key: 'active', title: 'Active', type: 'checkbox', filterable: true },
      getLayout: () => ({ x: 10, y: 20, w: 300, h: 280 }),
      initialRule: null,
      initialValue: '',
      values: Array.from({ length: valueCount }, (_, index) => ({
        key: `value:${index}`,
        value: index,
        text: `Value ${index}`,
        blank: false,
        count: 1,
      })),
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    const point = { x: 40, y: 180 }
    const shortPopup = createPopup(1)
    shortPopup.open()

    expect(shortPopup.onWheel({
      pointerId: 0,
      position: point,
      type: 'wheel',
      deltaX: 0,
      deltaY: 1,
    }, popupContext())).toBe(false)
    shortPopup.close()

    const longPopup = createPopup(40)
    longPopup.open()
    expect(longPopup.onWheel({
      pointerId: 0,
      position: point,
      type: 'wheel',
      deltaX: 1,
      deltaY: 0,
    }, popupContext())).toBe(false)
    expect(longPopup.onWheel({
      pointerId: 0,
      position: point,
      type: 'wheel',
      deltaX: 0,
      deltaY: 1,
    }, popupContext())).toBe(true)
  })

  it('uses the shared scrollbar gutter for hover and track navigation', () => {
    PopupManager.instance.setContextProvider(popupContext)
    const bounds = { x: 10, y: 20, w: 300, h: 280 }
    const onRequestPaint = vi.fn()
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'status', title: 'Status', type: 'text', filterable: true },
      getLayout: () => bounds,
      initialRule: null,
      initialValue: '',
      values: Array.from({ length: 40 }, (_, index) => ({
        key: `value:${index}`,
        value: index,
        text: `Value ${index}`,
        blank: false,
        count: 1,
      })),
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint,
    })
    popup.open()
    const scrollbarStyle = deriveScrollbarStyle(ImGuiDarkTheme)
    const layout = resolveGridFilterPopupLayout(
      bounds,
      deriveGridFilterPopupStyle(ImGuiDarkTheme),
      scrollbarStyle.gutterSize,
    )
    const position = {
      x: layout.scrollbar.x + layout.scrollbar.w / 2,
      y: layout.scrollbar.y + layout.scrollbar.h - 4,
    }

    popup.onPointerMove({ pointerId: 1, type: 'move', position } as any, popupContext())
    popup.onPointerDown({ pointerId: 1, type: 'down', button: 0, position } as any, popupContext())

    expect(popup.debugState().scrollY).toBeGreaterThan(0)
    expect(onRequestPaint).toHaveBeenCalled()
  })

  it('keeps draft changes inside the popup while Tab advances internal focus', () => {
    PopupManager.instance.setContextProvider(popupContext)
    let filters: any[] = [{ key: 'status', operator: 'contains', value: 'ready' }]
    const controller = new GridFilterPopupController({
      owner: {},
      dataModel: {
        getFilterValue: vi.fn(() => ''),
        setFilterValue: vi.fn(),
        distinctFilterValues: vi.fn(() => ({ values: [], truncated: false })),
        get filters() { return filters },
        set filters(value: any[]) { filters = value },
      } as any,
      viewport: {
        filterPopupLayout: vi.fn(() => ({ x: 10, y: 20, w: 300, h: 280 })),
      } as any,
      getGlobalOffset: () => ({ x: 0, y: 0 }),
      getColumns: () => [{ key: 'status', title: 'Status', type: 'text', filterable: true }],
      onMarkNeedsPaint: vi.fn(),
    })

    controller.openFilterPopup(0)
    const popup = PopupManager.instance.current as GridFilterPopup
    const ta = inputElement()
    ta.value = 'changed'
    ta.dispatchEvent(new Event('input'))

    expect(popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))).toBe(true)
    expect(filters).toEqual([{ key: 'status', operator: 'contains', value: 'ready' }])
    expect(PopupManager.instance.current).toBe(popup)
    expect(popup.debugState()).toMatchObject({ keyboardTarget: 'cancel', inputSessionActive: false })

    expect(popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }))).toBe(true)
    expect(filters).toEqual([{ key: 'status', operator: 'contains', value: 'ready' }])
    expect(PopupManager.instance.current).toBe(null)
    expect(controller.filterPopupColumn).toBe(-1)
  })

  it('keeps unlisted values included when editing a truncated value list', () => {
    PopupManager.instance.setContextProvider(popupContext)
    const onApply = vi.fn()
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'active', title: 'Active', type: 'checkbox', filterable: true },
      getLayout: () => ({ x: 10, y: 20, w: 300, h: 280 }),
      initialRule: null,
      initialValue: '',
      values: [
        { key: 'boolean:true', value: true, text: 'True', blank: false, count: 2 },
        { key: 'boolean:false', value: false, text: 'False', blank: false, count: 1 },
      ],
      valuesTruncated: true,
      onApply,
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()

    const valuePointer = {
      pointerId: 0,
      type: 'down',
      button: 0,
      position: { x: 40, y: 180 },
    } as any
    popup.onPointerDown(valuePointer, popupContext())
    popup.onPointerUp(valuePointer, popupContext())
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))

    expect(onApply).toHaveBeenCalledWith({ key: 'active', operator: 'notIn', values: [true] })
  })

  it('supports keyboard navigation across filter tabs and the condition operator', () => {
    PopupManager.instance.setContextProvider(popupContext)
    const popup = new GridFilterPopup({
      owner: {},
      column: { key: 'active', title: 'Active', type: 'checkbox', filterable: true },
      getLayout: () => ({ x: 10, y: 20, w: 300, h: 280 }),
      initialRule: null,
      initialValue: '',
      values: [{ key: 'boolean:true', value: true, text: 'True', blank: false, count: 1 }],
      valuesTruncated: false,
      onApply: vi.fn(),
      onClose: vi.fn(),
      onInvalidate: vi.fn(),
      onRequestPaint: vi.fn(),
    })
    popup.open()

    expect(popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }))).toBe(true)
    expect(popup.debugState()).toMatchObject({ mode: 'values', keyboardTarget: 'condition-tab' })

    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    expect(popup.debugState()).toMatchObject({ mode: 'condition', keyboardTarget: 'condition-tab', operator: 'empty' })

    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    expect(popup.debugState().keyboardTarget).toBe('operator')
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    expect(popup.debugState()).toMatchObject({ operator: 'empty', keyboardTarget: 'operator', inputSessionActive: false })
  })

  it('preserves applied values that are absent from the current faceted candidates', () => {
    PopupManager.instance.setContextProvider(popupContext)
    let filters: any[] = [{ key: 'status', operator: 'in', values: ['open', 'archived'] }]
    const controller = new GridFilterPopupController({
      owner: {},
      dataModel: {
        getFilterValue: vi.fn(() => ''),
        setFilterValue: vi.fn(),
        distinctFilterValues: vi.fn(() => ({
          truncated: false,
          values: [{ key: 'string:open', value: 'open', text: 'Open', blank: false, count: 2 }],
        })),
        get filters() { return filters },
        set filters(value: any[]) { filters = value },
      } as any,
      viewport: {
        filterPopupLayout: vi.fn(() => ({ x: 10, y: 20, w: 300, h: 280 })),
      } as any,
      getGlobalOffset: () => ({ x: 0, y: 0 }),
      getColumns: () => [{ key: 'status', title: 'Status', type: 'text', filterable: true }],
      onMarkNeedsPaint: vi.fn(),
    })

    controller.openFilterPopup(0, 'condition')
    const popup = PopupManager.instance.current as GridFilterPopup
    expect(popup.debugState().mode).toBe('values')
    popup.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))

    expect(filters).toEqual([{ key: 'status', operator: 'in', values: ['open', 'archived'] }])
  })
})
