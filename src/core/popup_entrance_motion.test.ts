// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnimationClock } from '../animation/animation_clock'
import type { PointerEvent } from '../gestures/hit_test'
import { PaintContext } from '../rendering/paint_context'
import { createTheme } from '../theme/theme'
import { SlateLightTheme } from '../theme/default_theme'
import { FocusManager } from './focus_manager'
import { OverlayInvalidator } from './overlay_invalidator'
import {
  PopupManager,
  resolvePopupEntranceDuration,
  type PopupContext,
  type PopupOpenOptions,
} from './popup_manager'
import { PopupPanelShell, type PopupPanelLayout } from './popup_shell'

class TestPanelPopup extends PopupPanelShell {
  paintCalls = 0
  observedAlphas: number[] = []
  onPointerDown?: (event: PointerEvent, context: PopupContext) => void

  constructor(private readonly layoutRect: PopupPanelLayout = { panelX: 20, panelY: 40, panelW: 120, panelH: 80 }) {
    super()
  }

  open(options: PopupOpenOptions = {}): void {
    this.openPopup(options)
  }

  protected override getPanelLayout(_popupContext: PopupContext): PopupPanelLayout {
    return this.layoutRect
  }

  paint(context: PaintContext): void {
    this.paintCalls++
    this.observedAlphas.push(context.ctx.globalAlpha)
    context.ctx.fillStyle = 'rgba(255,255,255,1)'
    context.ctx.fillRect(this.layoutRect.panelX, this.layoutRect.panelY, this.layoutRect.panelW, this.layoutRect.panelH)
  }
}

function createMockCanvas() {
  const translates: Array<[number, number]> = []
  let alpha = 1
  const alphaStack: number[] = []
  const ctx = {
    get globalAlpha() {
      return alpha
    },
    set globalAlpha(v: number) {
      alpha = v
    },
    fillStyle: '#000000',
    save: vi.fn(() => {
      alphaStack.push(alpha)
    }),
    restore: vi.fn(() => {
      alpha = alphaStack.pop() ?? 1
    }),
    translate: vi.fn((dx: number, dy: number) => {
      translates.push([dx, dy])
    }),
    fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D
  return { ctx, translates, getAlpha: () => alpha }
}

afterEach(() => {
  PopupManager.disposeInstance()
  FocusManager.disposeInstance()
  OverlayInvalidator.disposeInstance()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Popup micro-entrance motion', () => {
  it('uses the host clock without a parallel rAF and releases it on completion and dismissal', () => {
    const clock = new AnimationClock()
    const raf = vi.fn()
    vi.stubGlobal('requestAnimationFrame', raf)
    const manager = PopupManager.instance
    const invalidate = vi.fn()
    manager.setPaintInvalidator(invalidate)
    manager.setContextProvider(() => ({
      animationClock: clock, theme: SlateLightTheme, viewport: { width: 800, height: 600, dpr: 2 },
    }))
    const popup = Object.assign(new TestPanelPopup(), {
      entrancePaintBounds: () => ({ x: 20, y: 40, width: 120, height: 80 }),
    })
    popup.open()
    expect(clock.subscriberCount).toBe(1)
    clock.tick(0)
    clock.tick(100)
    expect(invalidate).toHaveBeenLastCalledWith({ x: 16, y: 36, width: 128, height: 88, motionOnly: true })
    expect(clock.subscriberCount).toBe(0)
    popup.close()
    popup.open()
    expect(clock.subscriberCount).toBe(1)
    popup.close()
    expect(clock.subscriberCount).toBe(0)
    expect(raf).not.toHaveBeenCalled()
    clock.dispose()
  })

  it('animates top-level popups vertically (~95ms), keeps hit-testing at final target from t=0, and cleans up rAF on close', () => {
    const callbacks = new Map<number, FrameRequestCallback>()
    let nextId = 1
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextId++
      callbacks.set(id, cb)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      callbacks.delete(id)
    })

    const invalidations = vi.fn()
    PopupManager.instance.setPaintInvalidator(invalidations)
    PopupManager.instance.setContextProvider(() => ({
      theme: SlateLightTheme,
      viewport: { width: 800, height: 600, dpr: 1.25 },
    }))

    expect(resolvePopupEntranceDuration(SlateLightTheme)).toBe(95)

    const popup = new TestPanelPopup({ panelX: 20, panelY: 40, panelW: 120, panelH: 80 })
    const onDown = vi.fn()
    popup.onPointerDown = onDown
    popup.open()

    expect(callbacks.size).toBe(1)

    // Hit-test at top edge (y = 40) succeeds immediately at t = 0 despite -3.5px visual offset
    const consumed = PopupManager.instance.handlePointerDown({
      pointerId: 1,
      pointerType: 'mouse',
      type: 'down',
      button: 0,
      buttons: 1,
      position: { x: 30, y: 40 },
    })
    expect(consumed).toBe(true)
    expect(onDown).toHaveBeenCalledOnce()

    // Frame 0 (t = 0): alpha = 0.86, vertical snapped slide at 1.25x DPR = round(-3.5 * 1.25) / 1.25 = -3.2px
    const mock0 = createMockCanvas()
    PopupManager.instance.paintLayer(new PaintContext(mock0.ctx, SlateLightTheme), 'overlay')
    expect(popup.observedAlphas[0]).toBeCloseTo(0.86, 2)
    expect(mock0.translates).toEqual([[0, -3.2]])
    expect(mock0.getAlpha()).toBe(1)

    // Advance rAF to mid-flight (t = 40ms of 95ms)
    const [id1, cb1] = callbacks.entries().next().value!
    callbacks.delete(id1)
    cb1(1000)
    const [id2, cb2] = callbacks.entries().next().value!
    callbacks.delete(id2)
    cb2(1040)

    const mockMid = createMockCanvas()
    PopupManager.instance.paintLayer(new PaintContext(mockMid.ctx, SlateLightTheme), 'overlay')
    expect(popup.observedAlphas[1]!).toBeGreaterThan(0.92)
    expect(popup.observedAlphas[1]!).toBeLessThan(1)
    expect(mockMid.translates[0]![0]).toBe(0)
    expect(mockMid.translates[0]![1]).toBeLessThan(0)
    expect(mockMid.translates[0]![1]).toBeGreaterThan(-3.2)

    // Advance past 95ms -> completes cleanly with zero transform and zero active rAF
    const [id3, cb3] = callbacks.entries().next().value!
    callbacks.delete(id3)
    cb3(1110)
    expect(callbacks.size).toBe(0)

    const mockDone = createMockCanvas()
    PopupManager.instance.paintLayer(new PaintContext(mockDone.ctx, SlateLightTheme), 'overlay')
    expect(popup.observedAlphas[2]).toBe(1)
    expect(mockDone.translates).toEqual([])
  })

  it('glides cascading child submenus horizontally and cancels pending rAF immediately on close', () => {
    const callbacks = new Map<number, FrameRequestCallback>()
    let nextId = 1
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextId++
      callbacks.set(id, cb)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      callbacks.delete(id)
    })

    PopupManager.instance.setPaintInvalidator(() => {})
    PopupManager.instance.setContextProvider(() => ({
      theme: SlateLightTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))

    const rootMenu = new TestPanelPopup()
    const subMenu = new TestPanelPopup({ panelX: 140, panelY: 40, panelW: 120, panelH: 80 })
    rootMenu.open()
    subMenu.open({ parent: rootMenu })

    const mock = createMockCanvas()
    PopupManager.instance.paintLayer(new PaintContext(mock.ctx, SlateLightTheme), 'overlay')
    expect(mock.translates).toEqual([
      [0, -3],
      [-3, 0],
    ])

    // Closing rootMenu dismisses the entire subtree and cancels both rAFs immediately
    rootMenu.close()
    expect(callbacks.size).toBe(0)
  })

  it('skips or aborts motion immediately in high-contrast, fastDuration=0, reduced-motion, and live reopen', () => {
    const callbacks = new Map<number, FrameRequestCallback>()
    let nextId = 1
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      const id = nextId++
      callbacks.set(id, cb)
      return id
    })
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      callbacks.delete(id)
    })

    let activeTheme = SlateLightTheme
    PopupManager.instance.setPaintInvalidator(() => {})
    PopupManager.instance.setContextProvider(() => ({
      theme: activeTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))

    // 1. Mid-flight switch to high-contrast aborts translucent alpha immediately
    const popup = new TestPanelPopup()
    popup.open()
    expect(callbacks.size).toBe(1)

    activeTheme = createTheme(SlateLightTheme, { contrastMode: 'high' })
    const hcMock = createMockCanvas()
    PopupManager.instance.paintLayer(new PaintContext(hcMock.ctx, activeTheme), 'overlay')
    expect(popup.observedAlphas[0]).toBe(1)
    expect(hcMock.translates).toEqual([])
    expect(callbacks.size).toBe(0)
    popup.close()

    // 2. Zero fastDuration schedules no rAF
    activeTheme = createTheme(SlateLightTheme, { motion: { fastDuration: 0 } })
    const zeroMotionPopup = new TestPanelPopup()
    zeroMotionPopup.open()
    expect(callbacks.size).toBe(0)
    zeroMotionPopup.close()

    // 3. Re-opening an already-visible popup does not bounce
    activeTheme = SlateLightTheme
    const livePopup = new TestPanelPopup()
    livePopup.open()
    // Complete initial entrance
    for (const ts of [0, 120]) {
      const entry = callbacks.entries().next().value
      if (!entry) break
      callbacks.delete(entry[0])
      entry[1](ts)
    }
    expect(callbacks.size).toBe(0)
    livePopup.open()
    expect(callbacks.size).toBe(0)
    livePopup.close()

    // 4. prefers-reduced-motion: reduce schedules no rAF
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
    const reducedPopup = new TestPanelPopup()
    reducedPopup.open()
    expect(callbacks.size).toBe(0)
    reducedPopup.close()
  })

  it('emits balanced save/translate/alpha/restore ops on a canvas without shadow support', () => {
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})

    PopupManager.instance.setPaintInvalidator(() => {})
    PopupManager.instance.setContextProvider(() => ({
      theme: SlateLightTheme,
      viewport: { width: 800, height: 600, dpr: 1.5 },
    }))

    const ops: Array<[string, ...Array<number | string>]> = []
    class MinimalCanvasStub {
      fillStyle = '#000000'
      private alpha = 1
      private readonly stack: number[] = []
      get globalAlpha() { return this.alpha }
      set globalAlpha(v: number) { if (v >= 0 && v <= 1) this.alpha = v }
      save() { this.stack.push(this.alpha); ops.push(['save']) }
      restore() { this.alpha = this.stack.pop() ?? 1; ops.push(['restore']) }
      translate(dx: number, dy: number) { ops.push(['translate', dx, dy]) }
      fillRect(x: number, y: number, w: number, h: number) {
        ops.push(['brush', this.fillStyle, 0, this.alpha])
        ops.push(['box', x, y, w, h])
      }
    }
    const minimalCanvas = new MinimalCanvasStub()

    const popup = new TestPanelPopup()
    popup.open()
    PopupManager.instance.paintLayer(
      new PaintContext(minimalCanvas as unknown as CanvasRenderingContext2D, SlateLightTheme),
      'overlay',
    )

    expect(ops[0]).toEqual(['save'])
    expect(ops[1]?.[0]).toBe('translate')
    expect(ops[1]?.[1]).toBe(0)
    expect(Number(ops[1]?.[2])).toBeCloseTo(-5 / 1.5, 4)
    const brushOp = ops.find(entry => entry[0] === 'brush')
    expect(Number(brushOp?.[3])).toBeCloseTo(0.86, 2)
    expect(ops[ops.length - 1]).toEqual(['restore'])
    expect(minimalCanvas.globalAlpha).toBe(1)
    expect('shadowBlur' in minimalCanvas).toBe(false)
    popup.close()
  })
})
