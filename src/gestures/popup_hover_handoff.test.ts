import { afterEach, expect, it, vi } from 'vitest'
import { PopupManager } from '../core/popup_manager'
import { FocusManager } from '../core/focus_manager'
import { RenderObject, type BoxConstraints, type Offset } from '../core/render_object'
import type { PaintContext } from '../rendering/paint_context'
import { TooltipService } from '../widgets/tooltip'
import type { HitTestTarget } from './hit_test'
import { EventDispatcher } from './recognizers'

afterEach(() => {
  PopupManager.instance.dispose()
  TooltipService.clearCurrent()
  FocusManager.disposeInstance()
  vi.restoreAllMocks()
})

class TestRenderObject extends RenderObject implements HitTestTarget {
  children: TestRenderObject[] = []
  onPointerEnter?: HitTestTarget['onPointerEnter']
  onPointerLeave?: HitTestTarget['onPointerLeave']
  onPointerDownCapture?: HitTestTarget['onPointerDownCapture']
  onPointerMoveCapture?: HitTestTarget['onPointerMoveCapture']
  onPointerUpCapture?: HitTestTarget['onPointerUpCapture']
  onPointerCancelCapture?: HitTestTarget['onPointerCancelCapture']
  onPointerDown?: HitTestTarget['onPointerDown']
  onPointerMove?: HitTestTarget['onPointerMove']
  onPointerUp?: HitTestTarget['onPointerUp']
  onPointerCancel?: HitTestTarget['onPointerCancel']
  onPointerActivate?: HitTestTarget['onPointerActivate']
  onWheel?: HitTestTarget['onWheel']
  onContextMenu?: HitTestTarget['onContextMenu']
  onDoubleClick?: HitTestTarget['onDoubleClick']

  constructor(width: number, height: number) {
    super()
    this.size = { width, height }
  }

  addChild(child: TestRenderObject): void {
    child.parent = this
    this.children.push(child)
  }

  visitChildren(visitor: (child: RenderObject) => void): void {
    for (const child of this.children) visitor(child)
  }

  performLayout(_constraints: BoxConstraints): void {}
  performPaint(_context: PaintContext, _offset: Offset): void {}
}

  it('clears main hover before popup hover and keeps the popup tooltip on subsequent moves', () => {
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 200, width: 200, height: 200, toJSON: () => ({}),
    })
    const dispatcher = new EventDispatcher(canvas)
    const root = new TestRenderObject(200, 200)
    const events: string[] = []
    root.onPointerLeave = () => { events.push('main leave') }
    const service = TooltipService.installCurrent({
      show: () => { events.push('popup tooltip') },
      hide: () => { events.push('hide tooltip') },
      updatePos: vi.fn(),
    })
    dispatcher.addRoot(root)
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 20 }))
    events.length = 0
    PopupManager.instance.open({
      hitTest: () => true,
      close: vi.fn(),
      onPointerMove: event => service.show('Popup', event.position),
    })
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 30 }))
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 31, clientY: 30 }))

    expect(events).toEqual(['main leave', 'hide tooltip', 'popup tooltip', 'popup tooltip'])
    dispatcher.dispose()
  })

  it('routes popup hover to the popup opened by the main pointerleave handler', () => {
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 200, bottom: 200, width: 200, height: 200, toJSON: () => ({}),
    })
    const dispatcher = new EventDispatcher(canvas)
    const root = new TestRenderObject(200, 200)
    const popups = PopupManager.instance
    const first = { hitTest: () => true, close: vi.fn(), onPointerMove: vi.fn() }
    const second = { hitTest: () => true, close: vi.fn(), onPointerMove: vi.fn() }
    root.onPointerLeave = () => { popups.open(second) }
    dispatcher.addRoot(root)
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 20 }))
    popups.open(first)
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 30 }))

    expect(popups.stack).toEqual([first, second])
    expect(first.onPointerMove).not.toHaveBeenCalled()
    expect(second.onPointerMove).toHaveBeenCalledTimes(1)
    dispatcher.dispose()
  })


it('does not dispatch move to a popup closed by main pointerleave', () => {
  const canvas = document.createElement('canvas'), dispatcher = new EventDispatcher(canvas)
  const root = new TestRenderObject(200, 200), manager = PopupManager.instance
  const popup = { hitTest: () => true, close: vi.fn(), onPointerMove: vi.fn() }
  root.onPointerLeave = () => { manager.dismiss(popup) }
  try {
    dispatcher.addRoot(root)
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 20 }))
    manager.open(popup)
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 30 }))
    expect(manager.stack).toEqual([])
    expect(popup.onPointerMove).not.toHaveBeenCalled()
  } finally { dispatcher.dispose() }
})

it('cleans old hover when pointerleave throws and lets the next popup move recover', () => {
  const canvas = document.createElement('canvas'), dispatcher = new EventDispatcher(canvas)
  const root = new TestRenderObject(200, 200), manager = PopupManager.instance
  const hide = vi.fn(), popup = { hitTest: () => true, close: vi.fn(), onPointerMove: vi.fn() }
  TooltipService.installCurrent({ show: vi.fn(), hide, updatePos: vi.fn() })
  root.onPointerLeave = () => { throw Error('old hover failed') }
  try {
    dispatcher.addRoot(root)
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 20 }))
    manager.open(popup)
    expect(() => (dispatcher as any)._handlePointerMove({ type: 'move', pointerId: 0, pointerType: 'mouse', position: { x: 30, y: 30 } })).toThrow('old hover failed')
    expect(hide).toHaveBeenCalled()
    expect(popup.onPointerMove).not.toHaveBeenCalled()
    expect(dispatcher.getDebugSnapshot(0).hoverEntries).toEqual([])
    canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 31, clientY: 30 }))
    expect(popup.onPointerMove).toHaveBeenCalledOnce()
  } finally { root.onPointerLeave = undefined; dispatcher.dispose() }
})

it('stops an old move if pointerleave destroys the dispatcher', () => {
  const canvas = document.createElement('canvas'), dispatcher = new EventDispatcher(canvas)
  const root = new TestRenderObject(200, 200), popup = { hitTest: () => true, close: vi.fn(), onPointerMove: vi.fn() }
  root.onPointerLeave = () => dispatcher.dispose()
  dispatcher.addRoot(root)
  canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 20, clientY: 20 }))
  PopupManager.instance.open(popup)
  canvas.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 30 }))
  expect(popup.onPointerMove).not.toHaveBeenCalled()
  expect(dispatcher.getRoots()).toEqual([])
})
