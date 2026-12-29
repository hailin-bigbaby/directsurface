// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PopupManager,
  type PopupContext,
  type PopupOpenOptions,
} from './popup_manager'
import { PopupRenderNode } from './popup_render_surface'
import {
  PopupSurfaceShell,
  ResizablePopupPanelShell,
  type PopupResizablePanelLayout,
} from './popup_shell'
import type { PointerEvent } from '../gestures/hit_test'
import { ImGuiDarkTheme } from '../theme/default_theme'

class TestResizablePopup extends ResizablePopupPanelShell {
  readonly layout: PopupResizablePanelLayout = {
    panelX: 20,
    panelY: 20,
    panelW: 160,
    panelH: 120,
    resizeGripRect: { x: 160, y: 120, w: 16, h: 16 },
  }

  open(): void {
    this.openPopup()
  }

  protected override getResizablePanelLayout(_popupContext: PopupContext): PopupResizablePanelLayout {
    return this.layout
  }

  protected override getMinPanelWidth(_layout: PopupResizablePanelLayout): number {
    return 80
  }

  protected override getMinPanelHeight(_layout: PopupResizablePanelLayout): number {
    return 60
  }
}

class TestCursorPopup extends PopupSurfaceShell {
  constructor(cursor: string) {
    const root = new PopupRenderNode({
      paint: () => {},
      onPointerMove: node => node.owner?.setCursor(cursor),
      onPointerLeave: node => node.owner?.setCursor('default'),
    })
    super(root, (node, popupContext) => {
      node.offset = { x: 20, y: 20 }
      node.layout({
        minWidth: 160,
        maxWidth: 160,
        minHeight: 120,
        maxHeight: 120,
      }, false, { theme: popupContext.theme })
    })
  }

  open(options: PopupOpenOptions = {}): void {
    this.openPopup(options)
  }
}

function pointerEvent(
  type: PointerEvent['type'],
  x: number,
  y: number,
): PointerEvent {
  return {
    pointerId: 0,
    position: { x, y },
    type,
  }
}

afterEach(() => {
  PopupManager.instance.dispose()
  vi.restoreAllMocks()
})

describe('PopupShell cursor ownership', () => {
  it.each(['pointer', 'text'])(
    'restores a parent %s cursor after its child closes over the same target',
    parentCursor => {
      const cursors: string[] = []
      const parent = new TestCursorPopup(parentCursor)
      const child = new TestCursorPopup('wait')
      const manager = PopupManager.instance

      manager.setContextProvider(() => ({
        theme: ImGuiDarkTheme,
        viewport: { width: 640, height: 480, dpr: 1 },
        setCursor: cursor => cursors.push(cursor),
      }))

      parent.open()
      manager.handlePointerMove(pointerEvent('move', 40, 40))
      child.open({ parent })
      manager.handlePointerMove(pointerEvent('move', 40, 40))

      child.close()

      expect(cursors).toEqual([
        parentCursor,
        'wait',
        'default',
        parentCursor,
      ])

      manager.handlePointerMove(pointerEvent('move', 40, 40))

      expect(cursors).toEqual([
        parentCursor,
        'wait',
        'default',
        parentCursor,
      ])
    },
  )

  it('resets the cursor when a hovered resizable popup closes', () => {
    const setCursor = vi.fn()
    const popup = new TestResizablePopup()

    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 640, height: 480, dpr: 1 },
      setCursor,
    }))

    popup.open()

    const grip = popup.layout.resizeGripRect
    popup.onPointerMove(
      pointerEvent('move', grip.x + grip.w / 2, grip.y + grip.h / 2),
      PopupManager.instance.context,
    )
    popup.close()

    expect(setCursor).toHaveBeenCalledTimes(2)
    expect(setCursor).toHaveBeenNthCalledWith(1, 'se-resize')
    expect(setCursor).toHaveBeenLastCalledWith('default')
  })

  it('resets the cursor when an active resize session closes', () => {
    const setCursor = vi.fn()
    const popup = new TestResizablePopup()

    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 640, height: 480, dpr: 1 },
      setCursor,
    }))

    popup.open()

    const grip = popup.layout.resizeGripRect
    popup.onPointerDown(
      pointerEvent('down', grip.x + grip.w / 2, grip.y + grip.h / 2),
      PopupManager.instance.context,
    )
    popup.close()

    expect(setCursor).toHaveBeenCalledTimes(2)
    expect(setCursor).toHaveBeenNthCalledWith(1, 'se-resize')
    expect(setCursor).toHaveBeenLastCalledWith('default')
  })
})
