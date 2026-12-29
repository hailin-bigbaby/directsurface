import { afterEach, describe, expect, it, vi } from 'vitest'
import { OverlayInvalidator } from '../core/overlay_invalidator'
import { PopupManager } from '../core/popup_manager'
import { RenderBox } from '../layout/render_box'
import type { BoxConstraints, LayoutContext, Offset, Rect, RenderObject } from '../core/render_object'
import type { PaintContext } from '../rendering/paint_context'
import { ImGuiLightTheme } from '../theme/default_theme'
import { TooltipManager, TooltipService, TooltipTarget } from './tooltip'
import { GET_POPUP_ANCHOR_RECT, type PopupAnchorTarget } from '../core/popup_anchor'

class TooltipContentBox extends RenderBox {
  paintCount = 0
  disposed = false

  performLayout(constraints: BoxConstraints, _context: LayoutContext): void {
    this.size = {
      width: Math.min(constraints.maxWidth, 80),
      height: Math.min(constraints.maxHeight, 36),
    }
  }

  performPaint(_context: PaintContext, _offset: Offset): void {
    this.paintCount += 1
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  override dispose(): void {
    this.disposed = true
    super.dispose()
  }
}

function setPopupTestContext(theme = ImGuiLightTheme, viewport = { width: 320, height: 240, dpr: 1 }): void {
  PopupManager.instance.setContextProvider(() => ({ theme, viewport }))
}

function createPaintContext(): PaintContext {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 40 })),
    lineTo: vi.fn(),
    moveTo: vi.fn(),
    roundRect: vi.fn(),
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D
  return { ctx, theme: ImGuiLightTheme } as PaintContext
}

class MutableAnchor implements PopupAnchorTarget<unknown> {
  constructor(public rect: Rect) {}

  [GET_POPUP_ANCHOR_RECT](): Rect {
    return { ...this.rect }
  }
}

afterEach(() => {
  const currentService = TooltipService.currentOrNull
  if (currentService instanceof TooltipManager) currentService.dispose()
  TooltipService.clearCurrent(currentService ?? undefined)
  PopupManager.disposeInstance()
  OverlayInvalidator.disposeInstance()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('TooltipManager lifecycle', () => {
  it('clears the hovered control when flipping above it near the bottom', () => {
    vi.useFakeTimers()
    const manager = new TooltipManager()
    setPopupTestContext()
    const target = { globalOffset: { x: 70, y: 196 }, size: { width: 80, height: 40 } }
    manager.showForTarget(target, 'Hint', { x: 95, y: 232 }, 0)
    vi.advanceTimersByTime(200)
    const context = createPaintContext()
    manager.paint(context, { x: 0, y: 0 })
    const box = vi.mocked(context.ctx.roundRect).mock.calls[0]!
    expect(box[1] + box[3]).toBeLessThan(target.globalOffset.y)
    manager.dispose()
  })

  it('does not retire a newer target displaying the same text', () => {
    vi.useFakeTimers()
    const presenter = new TooltipManager()
    TooltipService.installCurrent(presenter)
    const first = {}, next = {}
    presenter.showForTarget(first, 'shared', { x: 10, y: 10 }, 0)
    vi.advanceTimersByTime(1)
    presenter.showForTarget(next, 'shared', { x: 20, y: 10 })
    presenter.hideForTarget(first)
    expect(presenter.visible).toBe(true)
    presenter.hideForTarget(next)
    expect(presenter.visible).toBe(false)
  })

  it('registers tooltip overlays with dynamic root anchoring', () => {
    const root = new TooltipContentBox()
    let providedAnchor: RenderObject | undefined
    let providedMode: string | undefined
    PopupManager.instance.setAnchorRootProvider(() => root)
    PopupManager.instance.setContextProvider((anchorRoot, anchorMode) => {
      providedAnchor = anchorRoot
      providedMode = anchorMode
      return {
        theme: ImGuiLightTheme,
        viewport: { width: 320, height: 240, dpr: 1 },
      }
    })
    const tooltip = new TooltipManager()

    tooltip.show('Hello', { x: 10, y: 10 }, 0)
    PopupManager.instance.contextFor(tooltip)

    expect(providedAnchor).toBeUndefined()
    expect(providedMode).toBe('dynamic')
    tooltip.dispose()
  })

  it('stays hidden while a delayed tooltip is still pending', () => {
    vi.useFakeTimers()
    const tooltip = new TooltipManager()

    tooltip.show('Hello', { x: 10, y: 10 }, 600)

    expect(tooltip.visible).toBe(false)
    expect(PopupManager.instance.stack).toContain(tooltip)
  })

  it('cancels delayed show timers when hidden', () => {
    vi.useFakeTimers()
    const tooltip = new TooltipManager()

    tooltip.show('Hello', { x: 10, y: 10 }, 600)
    expect(vi.getTimerCount()).toBe(1)

    tooltip.hide()

    expect(tooltip.visible).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('resets the pending delay while hovering the same tooltip target', () => {
    vi.useFakeTimers()
    const tooltip = new TooltipManager()

    tooltip.show('Hello', { x: 10, y: 10 }, 600)
    vi.advanceTimersByTime(400)

    tooltip.show('Hello', { x: 18, y: 18 }, 600)
    expect(tooltip.visible).toBe(false)

    vi.advanceTimersByTime(300)
    expect(tooltip.visible).toBe(false)

    vi.advanceTimersByTime(300)
    expect(tooltip.visible).toBe(true)
  })

  it('clears pending timers on dispose', () => {
    vi.useFakeTimers()
    const tooltip = new TooltipManager()

    tooltip.show('Hello', { x: 10, y: 10 }, 600)
    tooltip.dispose()

    expect(tooltip.visible).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('uses the shared overlay invalidator before the legacy repaint callback', () => {
    const invalidator = vi.fn()
    OverlayInvalidator.instance.setPaintInvalidator(invalidator)
    const tooltip = new TooltipManager()

    tooltip.show('Hello', { x: 10, y: 10 })

    expect(invalidator).toHaveBeenCalledTimes(1)
  })

  it('registers as a passive overlay while pending or visible', () => {
    vi.useFakeTimers()
    const tooltip = new TooltipManager()

    tooltip.show('Hello', { x: 10, y: 10 }, 600)

    expect(PopupManager.instance.stack).toContain(tooltip)
    expect(PopupManager.instance.current).toBe(null)
    expect(PopupManager.instance.hasOpen).toBe(false)
    expect(PopupManager.instance.hasOverlays).toBe(true)

    tooltip.hide()

    expect(PopupManager.instance.stack).not.toContain(tooltip)
  })

  it('uses popup context viewport on the next paint', () => {
    vi.useFakeTimers()
    const tooltip = new TooltipManager()
    const roundRects: Array<{ x: number; y: number; w: number; h: number }> = []
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 40 })),
      lineTo: vi.fn(),
      moveTo: vi.fn(),
      roundRect: vi.fn((x: number, y: number, w: number, h: number) => { roundRects.push({ x, y, w, h }) }),
    } as unknown as CanvasRenderingContext2D

    tooltip.show('Hello', { x: 110, y: 70 }, 0)
    vi.advanceTimersByTime(200)

    setPopupTestContext(ImGuiLightTheme, { width: 120, height: 80, dpr: 1 })
    tooltip.paint({ ctx, theme: ImGuiLightTheme } as any, { x: 0, y: 0 })

    expect(roundRects[0]?.x).toBeLessThan(110)
    expect(roundRects[0]?.y).toBeLessThan(70)
  })

  it('paints text tooltip as an outside-only shadow during fade-in', () => {
    vi.useFakeTimers()
    const tooltip = new TooltipManager()
    const shadowBlurs: number[] = []
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 40 })),
      lineTo: vi.fn(),
      moveTo: vi.fn(),
      roundRect: vi.fn(),
      set shadowBlur(value: number) { shadowBlurs.push(value) },
      get shadowBlur() { return shadowBlurs.at(-1) ?? 0 },
    } as unknown as CanvasRenderingContext2D

    setPopupTestContext()
    tooltip.show('Hello', { x: 20, y: 20 }, 0)
    vi.advanceTimersByTime(200)
    tooltip.paint({ ctx, theme: ImGuiLightTheme } as any, { x: 0, y: 0 })

    expect(ctx.clip).toHaveBeenCalledWith('evenodd')
    expect(shadowBlurs).toContain(ImGuiLightTheme.elevation.popupShadowBlur)
  })

  it('paints newline separated text tooltip as multiple lines', () => {
    vi.useFakeTimers()
    const tooltip = new TooltipManager()
    const fillTextCalls: Array<{ text: string; y: number }> = []
    const roundRects: Array<{ w: number; h: number }> = []
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn((text: string, _x: number, y: number) => { fillTextCalls.push({ text, y }) }),
      measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
      lineTo: vi.fn(),
      moveTo: vi.fn(),
      roundRect: vi.fn((_x: number, _y: number, w: number, h: number) => { roundRects.push({ w, h }) }),
    } as unknown as CanvasRenderingContext2D

    setPopupTestContext()
    tooltip.show('菜单路径：系统设置 / 平台管理\n页面路径：/platform/roles', { x: 20, y: 20 }, 0)
    vi.advanceTimersByTime(200)
    tooltip.paint({ ctx, theme: ImGuiLightTheme } as any, { x: 0, y: 0 })

    expect(fillTextCalls.map(call => call.text)).toEqual([
      '菜单路径：系统设置 / 平台管理',
      '页面路径：/platform/roles',
    ])
    expect(fillTextCalls[1]!.y).toBeGreaterThan(fillTextCalls[0]!.y)
    expect(ctx.measureText).toHaveBeenCalledWith('菜单路径：系统设置 / 平台管理')
    expect(ctx.measureText).toHaveBeenCalledWith('页面路径：/platform/roles')
    expect(roundRects[0]!.h).toBeGreaterThan(ImGuiLightTheme.fontSize + ImGuiLightTheme.framePadding * 2)
  })

  it('creates, paints and disposes rich tooltip content', () => {
    vi.useFakeTimers()
    const tooltip = new TooltipManager()
    const content = new TooltipContentBox()
    const factory = vi.fn(() => content)
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 40 })),
      lineTo: vi.fn(),
      moveTo: vi.fn(),
      roundRect: vi.fn(),
    } as unknown as CanvasRenderingContext2D

    setPopupTestContext()
    tooltip.show(factory, { x: 20, y: 20 }, 0)
    expect(factory).not.toHaveBeenCalled()

    vi.advanceTimersByTime(200)
    tooltip.paint({ ctx, theme: ImGuiLightTheme } as any, { x: 0, y: 0 })

    expect(factory).toHaveBeenCalledTimes(1)
    expect(content.paintCount).toBe(1)

    tooltip.hide()

    expect(content.disposed).toBe(true)
  })

  it('lets TooltipTarget use the installed tooltip service without constructor injection', () => {
    const target = new TooltipTarget('Hello')
    const tooltip = new TooltipManager()
    TooltipService.installCurrent(tooltip)

    target.handleMove({ x: 10, y: 10 })

    expect(PopupManager.instance.stack).toContain(tooltip)

    target.handleLeave()

    expect(PopupManager.instance.stack).not.toContain(tooltip)
  })

  it('keeps TooltipTarget inert when no tooltip service is installed', () => {
    const target = new TooltipTarget('Hello')

    target.handleMove({ x: 10, y: 10 })
    target.handleLeave()

    expect(PopupManager.instance.stack).toHaveLength(0)
  })
})

describe('TooltipManager anchored presentation', () => {
  it.each([undefined, -10, Number.NaN, Number.POSITIVE_INFINITY])(
    'normalizes anchored delay %s to immediate scheduling',
    delay => {
      vi.useFakeTimers()
      setPopupTestContext()
      const tooltip = new TooltipManager()
      const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
      tooltip.showAnchored(() => new TooltipContentBox(), { anchor, delay })

      vi.advanceTimersByTime(0)

      expect(tooltip.debugState()).toMatchObject({ pending: false, visible: true })
      tooltip.dispose()
    },
  )

  it('floors a finite anchored delay before scheduling', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    tooltip.showAnchored(() => new TooltipContentBox(), { anchor, delay: 10.9 })

    vi.advanceTimersByTime(9)
    expect(tooltip.visible).toBe(false)
    vi.advanceTimersByTime(1)
    expect(tooltip.visible).toBe(true)
    tooltip.dispose()
  })

  it('opens as a passive stable popup with explicit owner and anchor root', () => {
    vi.useFakeTimers()
    const tooltip = new TooltipManager()
    const root = new TooltipContentBox()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    let resolvedRoot: RenderObject | undefined
    let resolvedMode: string | undefined
    PopupManager.instance.setContextProvider((anchorRoot, anchorMode) => {
      resolvedRoot = anchorRoot
      resolvedMode = anchorMode
      return { theme: ImGuiLightTheme, viewport: { width: 320, height: 240, dpr: 1 } }
    })

    tooltip.showAnchored(() => new TooltipContentBox(), {
      anchor,
      anchorRoot: root,
      owner: anchor,
      delay: 0,
    })
    PopupManager.instance.contextFor(tooltip)

    expect(resolvedRoot).toBe(root)
    expect(resolvedMode).toBe('stable')
    expect(PopupManager.instance.current).toBe(null)
    expect(tooltip.debugState()).toMatchObject({
      mode: 'anchored',
      popupOpen: true,
      pending: true,
      visible: false,
      contentKind: 'rich',
    })
    tooltip.dispose()
  })

  it('creates anchored content lazily and records geometry only after paint', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const content = new TooltipContentBox()
    const factory = vi.fn(() => content)
    const anchor = new MutableAnchor({ x: 120, y: 100, width: 1, height: 20 })
    const boundary = new MutableAnchor({ x: 0, y: 0, width: 320, height: 240 })
    tooltip.showAnchored(factory, { anchor, boundary, delay: 0, maxWidth: 200 })

    expect(factory).not.toHaveBeenCalled()
    vi.advanceTimersByTime(200)
    expect(tooltip.debugState()).toMatchObject({ visible: true, rect: null })

    tooltip.paint(createPaintContext(), { x: 0, y: 0 })
    const state = tooltip.debugState()
    expect(factory).toHaveBeenCalledTimes(1)
    expect(content.paintCount).toBe(1)
    expect(state.rect).not.toBeNull()
    expect(state.placement).toBe('bottom-start')
    expect(state.rect!.width).toBeLessThanOrEqual(200)
    expect(state.rect!.x).toBeGreaterThanOrEqual(0)
    expect(state.rect!.y).toBeGreaterThanOrEqual(0)

    tooltip.hide()
    expect(content.disposed).toBe(true)
  })

  it('supports explicit right-to-left anchored fallback order', () => {
    vi.useFakeTimers()
    setPopupTestContext(ImGuiLightTheme, { width: 320, height: 240, dpr: 1 })
    const tooltip = new TooltipManager()
    const anchor = new MutableAnchor({ x: 286, y: 80, width: 12, height: 20 })
    tooltip.showAnchored(() => new TooltipContentBox(), {
      anchor,
      placement: 'right-start',
      fallbackPlacements: ['left-start', 'bottom-start'],
      delay: 0,
    })
    vi.advanceTimersByTime(200)

    tooltip.paint(createPaintContext(), { x: 0, y: 0 })

    expect(tooltip.debugState().placement).toBe('left-start')
    expect(tooltip.debugState().rect!.x + tooltip.debugState().rect!.width).toBeLessThan(anchor.rect.x)
    tooltip.dispose()
  })

  it('invalidates stale debug geometry without creating or measuring content', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const content = new TooltipContentBox()
    const factory = vi.fn(() => content)
    const anchor = new MutableAnchor({ x: 100, y: 90, width: 1, height: 20 })
    tooltip.showAnchored(factory, { anchor, delay: 0 })
    vi.advanceTimersByTime(200)
    tooltip.paint(createPaintContext(), { x: 0, y: 0 })
    expect(tooltip.debugState().rect).not.toBeNull()
    expect(factory).toHaveBeenCalledTimes(1)

    anchor.rect.x += 20

    expect(tooltip.debugState().rect).toBeNull()
    expect(factory).toHaveBeenCalledTimes(1)
    expect(content.paintCount).toBe(1)

    tooltip.paint(createPaintContext(), { x: 0, y: 0 })
    expect(tooltip.debugState().rect).not.toBeNull()
    expect(content.paintCount).toBe(2)
    tooltip.dispose()
  })

  it.each([
    { x: 20, y: 20, width: 0, height: 20 },
    { x: 500, y: 500, width: 1, height: 20 },
  ])('keeps the session visible without painting invalid anchor $x,$y', rect => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const factory = vi.fn(() => new TooltipContentBox())
    tooltip.showAnchored(factory, { anchor: new MutableAnchor(rect), delay: 0 })
    vi.advanceTimersByTime(200)
    tooltip.paint(createPaintContext(), { x: 0, y: 0 })

    expect(tooltip.debugState()).toMatchObject({
      mode: 'anchored',
      popupOpen: true,
      visible: true,
      rect: null,
    })
    expect(factory).not.toHaveBeenCalled()
    tooltip.dispose()
  })

  it('does not create content when boundary or explicit panel limits leave no drawable space', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const anchor = new MutableAnchor({ x: 20, y: 20, width: 1, height: 20 })
    const cases = [
      { boundary: new MutableAnchor({ x: 0, y: 0, width: 40, height: 40 }) },
      { maxWidth: 0 },
      { maxHeight: -1 },
    ]
    for (const options of cases) {
      const tooltip = new TooltipManager()
      const factory = vi.fn(() => new TooltipContentBox())
      tooltip.showAnchored(factory, { anchor, delay: 0, ...options })
      vi.advanceTimersByTime(200)
      tooltip.paint(createPaintContext(), { x: 0, y: 0 })
      expect(factory).not.toHaveBeenCalled()
      expect(tooltip.debugState().rect).toBeNull()
      tooltip.dispose()
    }
  })

  it('treats non-finite panel limits as boundary-only limits', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const content = new TooltipContentBox()
    const anchor = new MutableAnchor({ x: 120, y: 90, width: 1, height: 20 })
    tooltip.showAnchored(() => content, {
      anchor,
      delay: 0,
      maxWidth: Number.POSITIVE_INFINITY,
      maxHeight: Number.NaN,
    })
    vi.advanceTimersByTime(200)
    tooltip.paint(createPaintContext(), { x: 0, y: 0 })

    expect(content.paintCount).toBe(1)
    expect(tooltip.debugState().rect).not.toBeNull()
    tooltip.dispose()
  })

  it('restarts a pending anchored delay with the latest content and options', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    const first = new TooltipContentBox()
    const second = new TooltipContentBox()
    const firstFactory = vi.fn(() => first)
    const secondFactory = vi.fn(() => second)
    tooltip.showAnchored(firstFactory, { anchor, delay: 100 })
    vi.advanceTimersByTime(50)
    tooltip.showAnchored(secondFactory, { anchor, delay: 200 })

    vi.advanceTimersByTime(150)
    expect(tooltip.visible).toBe(false)
    vi.advanceTimersByTime(50)
    expect(tooltip.visible).toBe(true)
    vi.advanceTimersByTime(200)
    tooltip.paint(createPaintContext(), { x: 0, y: 0 })
    expect(firstFactory).not.toHaveBeenCalled()
    expect(secondFactory).toHaveBeenCalledTimes(1)
    tooltip.dispose()
  })

  it('refreshes visible anchored content without closing or restarting fade', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    const first = new TooltipContentBox()
    const second = new TooltipContentBox()
    tooltip.showAnchored(() => first, { anchor, delay: 0 })
    vi.advanceTimersByTime(200)
    tooltip.paint(createPaintContext(), { x: 0, y: 0 })

    tooltip.showAnchored(() => second, { anchor, delay: 500 })

    expect(tooltip.debugState()).toMatchObject({ visible: true, pending: false })
    expect(first.disposed).toBe(true)
    tooltip.paint(createPaintContext(), { x: 0, y: 0 })
    expect(second.paintCount).toBe(1)
    tooltip.dispose()
  })

  it('snapshots placement containers and primitive options while target data remains dynamic', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const firstAnchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    const secondAnchor = new MutableAnchor({ x: 200, y: 80, width: 1, height: 20 })
    const placement = { target: firstAnchor }
    const options = {
      anchor: placement,
      placement: 'bottom-start' as const,
      gap: 6,
      delay: 0,
    }
    tooltip.showAnchored(() => new TooltipContentBox(), options)
    placement.target = secondAnchor
    options.gap = 40
    firstAnchor.rect.x = 110
    vi.advanceTimersByTime(200)
    tooltip.paint(createPaintContext(), { x: 0, y: 0 })

    expect(tooltip.debugState().rect?.x).toBe(110)
    tooltip.dispose()
  })

  it('reopens when anchor root changes and preserves the explicit root context', () => {
    vi.useFakeTimers()
    const tooltip = new TooltipManager()
    const firstRoot = new TooltipContentBox()
    const secondRoot = new TooltipContentBox()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    const onDismiss = vi.fn()
    let resolvedRoot: RenderObject | undefined
    PopupManager.instance.setContextProvider(anchorRoot => {
      resolvedRoot = anchorRoot
      return { theme: ImGuiLightTheme, viewport: { width: 320, height: 240, dpr: 1 } }
    })
    tooltip.showAnchored(() => new TooltipContentBox(), {
      anchor,
      anchorRoot: firstRoot,
      onDismiss,
    })
    tooltip.showAnchored(() => new TooltipContentBox(), {
      anchor,
      anchorRoot: secondRoot,
    })
    PopupManager.instance.contextFor(tooltip)

    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(resolvedRoot).toBe(secondRoot)
    expect(PopupManager.instance.stack.filter(candidate => candidate === tooltip)).toHaveLength(1)
    tooltip.dispose()
  })

  it('synchronizes external owner and root dismissal exactly once', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const owner = {}
    const root = new TooltipContentBox()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    const ownerDismiss = vi.fn()
    const rootDismiss = vi.fn()
    const ownerTooltip = new TooltipManager()
    ownerTooltip.showAnchored(() => new TooltipContentBox(), { anchor, owner, onDismiss: ownerDismiss })
    expect(PopupManager.instance.closeOwnedBy(owner)).toBe(true)
    expect(ownerDismiss).toHaveBeenCalledTimes(1)

    const rootTooltip = new TooltipManager()
    rootTooltip.showAnchored(() => new TooltipContentBox(), { anchor, anchorRoot: root, onDismiss: rootDismiss })
    expect(PopupManager.instance.closeAnchoredTo(root)).toBe(true)
    expect(rootDismiss).toHaveBeenCalledTimes(1)
    ownerTooltip.dispose()
    rootTooltip.dispose()
  })

  it('closes anchored state before a closeExisting popup opens', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    const onDismiss = vi.fn()
    tooltip.showAnchored(() => new TooltipContentBox(), { anchor, onDismiss })
    const modalLikePopup = {
      hitTest: () => false,
      close: vi.fn(),
    }

    PopupManager.instance.open(modalLikePopup, {
      closeExisting: true,
      interactionMode: 'popup',
    })

    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(tooltip.debugState()).toMatchObject({ mode: 'none', popupOpen: false })
    expect(PopupManager.instance.current).toBe(modalLikePopup)
    PopupManager.instance.dismiss(modalLikePopup)
    tooltip.dispose()
  })

  it('does not let the global pointer tooltip service hide an independent anchored manager', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const anchored = new TooltipManager()
    const pointer = new TooltipManager()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    anchored.showAnchored(() => new TooltipContentBox(), { anchor, delay: 0 })
    TooltipService.installCurrent(pointer)
    pointer.show('Pointer', { x: 10, y: 10 }, 0)

    TooltipService.currentOrNull?.hide()

    expect(anchored.debugState().popupOpen).toBe(true)
    expect(pointer.debugState().popupOpen).toBe(false)
    pointer.dispose()
    anchored.dispose()
  })

  it('protects mode transitions from reentrant onDismiss presentations', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    const replacement = new TooltipContentBox()
    tooltip.showAnchored(() => new TooltipContentBox(), {
      anchor,
      onDismiss: () => tooltip.showAnchored(() => replacement, { anchor, delay: 0 }),
    })

    tooltip.show('Pointer', { x: 10, y: 10 }, 0)
    vi.advanceTimersByTime(200)

    expect(tooltip.debugState()).toMatchObject({ mode: 'anchored', visible: true })
    tooltip.paint(createPaintContext(), { x: 0, y: 0 })
    expect(replacement.paintCount).toBe(1)
    tooltip.dispose()
  })

  it('finishes cleanup before propagating an onDismiss error', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const content = new TooltipContentBox()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    tooltip.showAnchored(() => content, {
      anchor,
      delay: 0,
      onDismiss: () => { throw new Error('dismiss failed') },
    })
    vi.advanceTimersByTime(200)
    tooltip.paint(createPaintContext(), { x: 0, y: 0 })

    expect(() => tooltip.hide()).toThrow('dismiss failed')
    expect(content.disposed).toBe(true)
    expect(tooltip.debugState()).toMatchObject({ mode: 'none', popupOpen: false, visible: false })
    tooltip.dispose()
  })

  it('releases resources before propagating a dispose callback error', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const content = new TooltipContentBox()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    tooltip.showAnchored(() => content, {
      anchor,
      delay: 0,
      onDismiss: () => { throw new Error('dispose failed') },
    })
    vi.advanceTimersByTime(200)
    tooltip.paint(createPaintContext(), { x: 0, y: 0 })

    expect(() => tooltip.dispose()).toThrow('dispose failed')
    expect(content.disposed).toBe(true)
    expect(tooltip.debugState()).toMatchObject({ disposed: true, popupOpen: false })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cannot be revived from dispose callbacks and ignores later public mutations', () => {
    vi.useFakeTimers()
    setPopupTestContext()
    const tooltip = new TooltipManager()
    const anchor = new MutableAnchor({ x: 100, y: 80, width: 1, height: 20 })
    const onDismiss = vi.fn(() => {
      tooltip.show('stale', { x: 1, y: 1 }, 0)
      tooltip.showAnchored(() => new TooltipContentBox(), { anchor })
    })
    tooltip.showAnchored(() => new TooltipContentBox(), { anchor, onDismiss })

    tooltip.dispose()
    tooltip.hide()
    tooltip.updatePos({ x: 20, y: 20 })
    tooltip.invalidateAnchoredLayout()

    expect(onDismiss).toHaveBeenCalledTimes(1)
    expect(tooltip.debugState()).toEqual({
      disposed: true,
      mode: 'none',
      popupOpen: false,
      pending: false,
      visible: false,
      rect: null,
      placement: null,
      contentKind: null,
    })
    expect(PopupManager.instance.stack).not.toContain(tooltip)
  })
})
