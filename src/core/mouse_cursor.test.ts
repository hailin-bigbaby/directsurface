import { RenderSplitter } from '../widgets/splitter'
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { EventDispatcher } from '../gestures/recognizers'
import { HitTestResult, type PointerEvent } from '../gestures/hit_test'
import { RenderButton } from '../widgets/button'
import { RenderIconButton } from '../widgets/icon_button'
import { RenderStackPanel } from '../layout/render_flex'
import { CursorController } from './mouse_cursor'
import { PipelineOwner } from './render_object'
import { PopupRenderHost } from './popup_render_host'
import { PopupManager } from './popup_manager'
import { PopupSurfaceShell } from './popup_shell'
import { RenderItemsControl } from '../widgets/items_control'
import { RenderTreeView } from '../widgets/tree'
import { RenderTextBox } from '../widgets/text_field'
import { RenderTextArea } from '../widgets/text_area'
import { RenderNumberInput } from '../widgets/number_input'
import { RenderPlainTextEditor } from '../widgets/plain_text_editor'

const move: PointerEvent = { type: 'move', position: { x: 10, y: 10 }, pointerType: 'mouse', pointerId: 0, buttons: 0 }
const constraints = { minWidth: 100, maxWidth: 100, minHeight: 32, maxHeight: 32 }
const cleanup: (() => void)[] = []
afterEach(() => { while (cleanup.length) cleanup.pop()!() })

function mount() {
  const canvas = document.createElement('canvas')
  canvas.width = 100
  canvas.height = 32
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 32))
  const dispatcher = new EventDispatcher(canvas)
  const owner = new PipelineOwner({ cursorController: dispatcher.cursors })
  const button = new RenderButton({ label: 'Save', cursor: 'pointer' })
  button.attach(owner)
  button.layout(constraints)
  dispatcher.addRoot(button)
  cleanup.push(() => { dispatcher.dispose(); button.dispose() })
  const send = (type = 'mousemove') => canvas.dispatchEvent(new MouseEvent(type, { clientX: 10, clientY: 10 }))
  return { button, canvas, dispatcher, owner, send }
}

describe('component cursor', () => {
  it('changes a stationary pointer without repaint, relayout or a second hit test', () => {
    const { button, canvas, send } = mount()
    const hit = vi.spyOn(button, 'hitTestPath')
    send()
    expect(canvas.style.cursor).toBe('pointer')
    const paint = vi.spyOn(button, 'markNeedsPaint')
    const layout = vi.spyOn(button, 'markNeedsLayout')
    button.cursor = 'wait'
    expect(canvas.style.cursor).toBe('wait')
    button.cursor = 'default'
    expect(canvas.style.cursor).toBe('default')
    button.cursor = undefined
    expect(button.cursor).toBeUndefined()
    expect(paint).not.toHaveBeenCalled()
    expect(layout).not.toHaveBeenCalled()
    expect(hit).toHaveBeenCalledTimes(1)
  })

  it('respects disabled/loading and clears on exit without changing activation', () => {
    const { button, canvas, send } = mount()
    send()
    button.disabled = true
    expect(canvas.style.cursor).toBe('default')
    button.cursor = 'not-allowed'
    expect(canvas.style.cursor).toBe('not-allowed')
    button.disabled = false
    button.cursor = 'pointer'
    button.loading = true
    expect(canvas.style.cursor).toBe('default')
    button.loading = false
    expect(canvas.style.cursor).toBe('pointer')
    send('mouseleave')
    button.cursor = 'wait'
    expect(canvas.style.cursor).toBe('default')
  })

  it('uses a delegated owner for synthetic hits and does not inherit across controls', () => {
    const owner = new RenderButton({ label: 'Owner', cursor: 'crosshair' })
    const path = new HitTestResult()
    path.add({ target: {}, cursorOwner: owner, localPosition: move.position })
    const write = vi.fn()
    const controller = new CursorController(write, () => path)
    controller.dispatch(move, () => controller.hit(path))
    expect(write).toHaveBeenLastCalledWith('crosshair')
    owner.dispose()
  })

  it('rejects unsupported JS values and clears a hidden target after layout', () => {
    const { button, canvas, dispatcher, send } = mount()
    send()
    Reflect.set(button, 'cursor', 'url(untrusted.png)')
    expect(canvas.style.cursor).toBe('default')
    button.cursor = 'crosshair'
    button.visible = false
    dispatcher.cursors.afterLayout()
    expect(canvas.style.cursor).toBe('default')
  })

  it('keeps the divider cursor during a drag and re-hits the release position', () => {
    const { canvas, dispatcher, button, owner } = mount()
    dispatcher.removeRoot(button)
    button.detach()
    const split = new RenderSplitter({
      first: new RenderButton({ label: 'Left', cursor: 'pointer' }),
      second: new RenderButton({ label: 'Right', cursor: 'wait' }),
      ratio: 0.5, maxRatio: 0.6,
    })
    split.attach(owner)
    split.layout(constraints)
    dispatcher.addRoot(split)
    cleanup.push(() => { dispatcher.removeRoot(split); split.dispose() })
    const at = (type: string, x: number, buttons: number) =>
      canvas.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: 10, buttons }))
    at('mousemove', 50, 0)
    expect(canvas.style.cursor).toBe('col-resize')
    at('mousedown', 50, 1)
    at('mousemove', 92, 1)
    expect(canvas.style.cursor).toBe('col-resize')
    at('mouseup', 92, 0)
    expect(canvas.style.cursor).toBe('wait')
  })

  it('keeps parent hints out of independent controls and supports popup content', () => {
    const stack = new RenderStackPanel()
    stack.cursor = 'move'
    const button = new RenderIconButton({ icon: 'plus', cursor: 'pointer' })
    stack.addChild(button)
    const write = vi.fn()
    const popup = new PopupRenderHost(stack, write)
    cleanup.push(() => popup.dispose())
    stack.layout(constraints)
    popup.handlePointerMove(move)
    expect(write).toHaveBeenLastCalledWith('pointer')
    button.cursor = undefined
    expect(write).toHaveBeenLastCalledWith('default')
    button.disabled = true
    popup.handlePointerMove(move)
    expect(write).toHaveBeenLastCalledWith('default')
  })

  it('restores the underlying hint after popup removal without simulating a move', async () => {
    const { canvas, button, send } = mount()
    const listener = vi.fn()
    button.addPointerEventListener('pointermove', listener)
    send()
    const popup = { hitTest: () => true, close: vi.fn() }
    PopupManager.instance.open(popup)
    cleanup.push(() => PopupManager.instance.closeAll())
    await Promise.resolve()
    expect(canvas.style.cursor).toBe('default')
    PopupManager.instance.closeAll()
    await Promise.resolve()
    expect(canvas.style.cursor).toBe('pointer')
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('does not let stale releases, touch or nested dispatch replace a newer request', () => {
    const write = vi.fn()
    const ctrl = new CursorController(write, () => undefined)
    const button = new RenderButton({ label: 'Drag' })
    let release!: () => void
    ctrl.dispatch(move, () => {
      const old = ctrl.hold(button, 'move')
      release = ctrl.hold(button, 'col-resize')
      old()
    })
    ctrl.dispatch({ ...move, pointerType: 'touch', pointerId: 2 }, () => ctrl.request('default'))
    expect(write.mock.calls).toEqual([['col-resize']])
    release()
    expect(write).toHaveBeenLastCalledWith('default')
    ctrl.dispatch(move, () => {
      ctrl.dispatch(move, () => ctrl.request('text'))
      ctrl.request('move')
    })
    expect(write).toHaveBeenLastCalledWith('text')
    button.dispose()
  })

  it('deduplicates writes and restores after cancellation or an exception', () => {
    const write = vi.fn()
    const path = new HitTestResult()
    const button = new RenderButton({ label: 'Drag', cursor: 'pointer' })
    path.add({ target: button, localPosition: move.position })
    const ctrl = new CursorController(write, () => path)
    for (let i = 0; i < 10; i++) ctrl.dispatch(move, () => ctrl.hit(path))
    expect(write.mock.calls).toEqual([['pointer']])
    ctrl.dispatch({ ...move, type: 'down' }, () => ctrl.hold(button, 'move'))
    ctrl.dispatch({ ...move, type: 'cancel' }, () => {})
    expect(write).toHaveBeenLastCalledWith('pointer')
    expect(() => ctrl.dispatch(move, () => { throw new Error('stop') })).toThrow('stop')
    expect(write).toHaveBeenLastCalledWith('default')
    button.dispose()
  })

  it('isolates cursor failures without concealing errors from the actual route', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    cleanup.push(() => { log.mockRestore() })
    let failure = true
    const write = vi.fn((cursor: string) => {
      if (cursor === 'wait') throw new Error('host failed')
    })
    const ctrl = new CursorController(write, () => undefined, () => {
      if (failure) throw new Error('overlay failed')
      return 'pointer'
    })
    ctrl.dispatch(move, () => ctrl.request('wait'))
    expect(write).toHaveBeenLastCalledWith('default')
    ctrl.refresh()
    failure = false
    ctrl.refresh()
    expect(write).toHaveBeenLastCalledWith('pointer')
    const path = new HitTestResult()
    path.add({ target: { cursorAt: () => { throw new Error('invalid region') } }, localPosition: move.position })
    ctrl.dispatch(move, () => ctrl.hit(path))
    expect(write).toHaveBeenLastCalledWith('default')
    expect(log).toHaveBeenCalledTimes(3)
    expect(() => ctrl.dispatch(move, () => { throw new Error('business') })).toThrow('business')
  })

  it('restores the cursor on a popup under a stationary pointer, including on reopen', async () => {
    const { send, canvas, dispatcher } = mount()
    const child = new RenderButton({ label: 'Popup', cursor: 'crosshair' })
    class Surface extends PopupSurfaceShell {
      constructor() { super(child, node => node.layout(constraints)) }
      show() { this.openPopup({ animateEntrance: false }) }
      dispose() { this.close(); this.disposePopupSurface() }
    }
    PopupManager.instance.setContextProvider(() => ({
      theme: child.owner!.theme, viewport: { width: 100, height: 32, dpr: 1 },
      setCursor: value => dispatcher.cursors.request(value),
    }))
    cleanup.push(() => PopupManager.instance.setContextProvider(undefined))
    const popup = new Surface()
    cleanup.push(() => { popup.dispose(); child.dispose() })
    send()
    for (const cursor of ['crosshair', 'wait'] as const) {
      child.cursor = cursor
      popup.show()
      await Promise.resolve()
      expect(canvas.style.cursor).toBe(cursor)
      child.cursor = undefined
      expect(canvas.style.cursor).toBe('default')
      child.cursor = cursor
      expect(canvas.style.cursor).toBe(cursor)
      popup.close()
      await Promise.resolve()
      expect(canvas.style.cursor).toBe('pointer')
    }
  })

  it('retains a legacy syncCursor declaration without a second write to the host', async () => {
    const { canvas, send, dispatcher } = mount()
    const manager = PopupManager.instance
    let owned = false
    send()
    manager.open({
      hitTest: () => true, close() {}, ownsCursor: () => owned,
      onPointerMove: () => { owned = true },
      syncCursor(context) { context.setCursor?.('wait'); return true },
    })
    cleanup.push(() => manager.closeAll())
    await Promise.resolve()
    send()
    send()
    dispatcher.cursors.refresh()
    expect(canvas.style.cursor).toBe('wait')
  })

  it('updates a stationary tree when disabled and re-enabled', () => {
    const { dispatcher, owner, canvas, send } = mount()
    const tree = new RenderTreeView({ roots: [{ key: 'a', label: 'A' }] })
    tree.cursor = 'pointer'
    tree.attach(owner)
    tree.layout(constraints)
    dispatcher.addRoot(tree)
    cleanup.push(() => { dispatcher.removeRoot(tree); tree.dispose() })
    send()
    expect(canvas.style.cursor).toBe('pointer')
    tree.disabled = true
    expect(canvas.style.cursor).toBe('default')
    tree.disabled = false
    expect(canvas.style.cursor).toBe('pointer')
  })

  it('rechecks a repaint-only disabled change without traversing the tree again', () => {
    const { dispatcher, owner, canvas, send } = mount()
    const list = new RenderItemsControl<string>({
      items: [], getKey: item => item, itemTemplate: () => new RenderButton({ label: 'Item' }),
    })
    list.cursor = 'pointer'
    list.attach(owner)
    list.layout(constraints)
    dispatcher.addRoot(list)
    cleanup.push(() => { dispatcher.removeRoot(list); list.dispose() })
    const hit = vi.spyOn(list, 'hitTestPath')
    send()
    expect(canvas.style.cursor).toBe('pointer')
    list.disabled = true
    dispatcher.cursors.afterLayout()
    expect(canvas.style.cursor).toBe('default')
    list.disabled = false
    dispatcher.cursors.afterLayout()
    expect(canvas.style.cursor).toBe('pointer')
    expect(hit).toHaveBeenCalledTimes(1)
  })

  it('keeps text selection and trailing actions distinct from ordinary hints', () => {
    const field = new RenderTextBox({ value: 'abc', actions: [{ label: 'Go', width: 26 }] })
    const area = new RenderTextArea({ value: 'abc' })
    const plain = new RenderPlainTextEditor({ value: 'abc' })
    const number = new RenderNumberInput({ value: 1 })
    for (const control of [field, area, plain, number]) {
      cleanup.push(() => control.dispose())
      control.layout({ ...constraints, minWidth: 240, maxWidth: 240 })
      control.cursor = 'move'
      expect(control.cursorAt({ x: 100, y: 15 })).toBe('text')
    }
    expect(field.cursorAt({ x: 220, y: 15 })).toBe('pointer')
    field.readonly = true
    expect(field.cursorAt({ x: 100, y: 15 })).toBe('text')
    field.disabled = true
    expect(field.cursorAt({ x: 100, y: 15 })).toBe('default')
  })

  it('reuses a clean release path but re-hits after activation changes the tree', () => {
    const { button, canvas, send } = mount()
    const hit = vi.spyOn(button, 'hitTestPath')
    send()
    send('mousedown')
    hit.mockClear()
    send('mouseup')
    expect(hit).toHaveBeenCalledTimes(1)
    button.onClick = () => { button.visible = false }
    send('mousedown')
    hit.mockClear()
    send('mouseup')
    expect(hit).toHaveBeenCalledTimes(2)
    expect(canvas.style.cursor).toBe('default')
  })
})
