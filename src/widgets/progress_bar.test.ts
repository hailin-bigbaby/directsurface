import { paintBadgeContent } from './badge'
import { paintChipContent } from './chip'
import { paintCheckboxBox } from './surface_appearance'
import { deriveComponentPolicy } from '../theme/component_policy'
import { AnimationClock } from '../animation/animation_clock'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { PipelineOwner, type BoxConstraints } from '../core/render_object'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { RenderProgressBar } from './progress_bar'
import { paintProgress } from './progress_painter'
import { DrawList } from '../rendering/draw_list'
import { createTheme } from '../theme/theme'
import { GraphiteDarkTheme, SilverLightTheme } from '../theme/modern_theme'
import { RenderScrollViewer } from './scroll_view'
import { RenderStackPanel } from '../layout/render_flex'
import { RenderText } from './basic'
import { RenderTabControl, RenderTabItem } from './tab_view'

const constraints: BoxConstraints = {
  minWidth: 0,
  maxWidth: 200,
  minHeight: 0,
  maxHeight: 40,
}

function createPaintContext(): PaintContext {
  const gradient = { addColorStop: vi.fn() }
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    arc: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 10 })),
    createLinearGradient: vi.fn(() => gradient),
    rect: vi.fn(),
    clip: vi.fn(),
  } as unknown as CanvasRenderingContext2D
  return new PaintContext(ctx)
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('RenderProgressBar lifecycle', () => {
  it('uses the explicit label policy in cells and loading dialogs even without an inset track', () => {
    const theme = createTheme(ImGuiLightTheme, { components: { progressLabel: 'trailing', track: 'flat' } })
    for (const options of [{ loading: true }, { label: '50%', cell: { text: theme.textPrimary, disabled: false } }]) {
      const ctx = createPaintContext().ctx
      const context = new PaintContext(ctx, theme)
      paintProgress(context, new DrawList(context), { x: 20, y: 10, width: 200, height: 18 }, 0.5, options)
      expect(ctx.fillText).toHaveBeenCalledOnce()
      expect(vi.mocked(ctx.fillText).mock.calls[0]!.slice(0, 2)).toEqual(['50%', 220])
    }
  })

  it.each([ImGuiLightTheme, ImGuiDarkTheme, SilverLightTheme, GraphiteDarkTheme])('shares a draw list without gradients inside dense grid cells', theme => {
    const ctx = createPaintContext().ctx
    const context = new PaintContext(ctx, theme)
    const dl = new DrawList(context)
    const rect = { x: 1, y: 1, width: 110, height: 20 }
    paintProgress(context, dl, rect, .65, { cell: { text: theme.textPrimary, disabled: false } })
    paintBadgeContent(context, { rect, leadingDot: true, value: 'Active' }, dl)
    paintChipContent(context, { rect, label: 'Active' }, dl)
    const policy = deriveComponentPolicy(theme)
    // Explicit satin boxes keep their existing highlight even in a grid.
    if (policy.control === 'standard') {
      paintCheckboxBox(dl, rect, { background: theme.accentPrimary, borderRadius: 3 }, {
        ...policy.controlSurface, inCell: true, checkedProgress: 1,
      })
    }
    expect(ctx.createLinearGradient).not.toHaveBeenCalled()
  })

  it('drops the track before clipping a percentage in a narrow cell', () => {
    const ctx = createPaintContext().ctx
    const context = new PaintContext(ctx, SilverLightTheme)
    paintProgress(context, new DrawList(context), { x: 0, y: 0, width: 50, height: 18 }, 0.5)
    expect(ctx.fillText).toHaveBeenCalledOnce()
    expect(ctx.roundRect).not.toHaveBeenCalled()
  })
  it.each([SilverLightTheme, GraphiteDarkTheme])('paints a single trailing label outside a stable track', theme => {
    let track: number | undefined
    for (const value of [0, 0.5, 1, -1]) {
      const progress = new RenderProgressBar({ value, label: value < 0 ? '加载中...' : '' })
      const ctx = createPaintContext().ctx
      progress.layout(constraints, false, { theme })
      progress.performPaint(new PaintContext(ctx, theme), { x: 0, y: 0 })
      const label = vi.mocked(ctx.fillText).mock.calls
      expect(label).toHaveLength(1)
      expect(label[0]![0]).toBe(value < 0 ? '加载中...' : `${value * 100}%`)
      const width = vi.mocked(ctx.roundRect).mock.calls[0]![2]
      expect(width).toBeLessThan(label[0]![1])
      track ??= width
      expect(width).toBe(track)
      progress.dispose()
    }
  })

  it.each([
    [2, 1], [1.01, 1], [1, 1], [0.25, 0.25], [0, 0], [-1, -1], [-2, -1],
  ] as const)('normalizes constructor and assigned progress %s consistently', (provided, expected) => {
    const initial = new RenderProgressBar({ value: provided })
    const assigned = new RenderProgressBar({ value: 0 })
    assigned.value = provided
    expect(initial.value).toBe(expected)
    expect(assigned.value).toBe(expected)
    if (expected >= 0) {
      initial.layout(constraints)
      const context = createPaintContext()
      initial.performPaint(context, { x: 0, y: 0 })
      expect(vi.mocked(context.ctx.fillText).mock.calls.map(call => call[0])).toContain(`${Math.round(expected * 100)}%`)
    }
    initial.dispose()
    assigned.dispose()
  })
  it('stops ticking outside a scroll viewport and resumes when scrolled back', () => {
    const clock = new AnimationClock()
    const progress = new RenderProgressBar({ value: -1 })
    const content = new RenderStackPanel({ orientation: 'vertical' })
    content.addChild(progress)
    const filler = new RenderText('content')
    filler.height = 400
    content.addChild(filler)
    const viewer = new RenderScrollViewer({ child: content })
    viewer.attach(new PipelineOwner({ animationClock: clock }))
    viewer.layout({ minWidth: 200, maxWidth: 200, minHeight: 80, maxHeight: 80 })
    expect(clock.hasActiveAnimations).toBe(true)
    const repaint = vi.spyOn(progress, 'markNeedsPaint')
    viewer.scrollY = 100
    repaint.mockClear()
    clock.tick(100)
    expect(clock.hasActiveAnimations).toBe(false)
    expect(repaint).not.toHaveBeenCalled()
    viewer.scrollY = 0
    clock.tick(200)
    expect(clock.hasActiveAnimations).toBe(true)
    expect(repaint).toHaveBeenCalled()
    viewer.dispose()
    expect(clock.subscriberCount).toBe(0)
  })

  it('pauses the animation in an inactive tab without depending on focusability', () => {
    const clock = new AnimationClock()
    const progress = new RenderProgressBar({ value: -1 })
    const tabs = new RenderTabControl({ activeKey: 'loading' })
    tabs.addChild(new RenderTabItem({ key: 'loading', title: 'Loading', content: progress }))
    tabs.addChild(new RenderTabItem({ key: 'other', title: 'Other', content: new RenderText('Other') }))
    tabs.attach(new PipelineOwner({ animationClock: clock }))
    tabs.layout({ minWidth: 200, maxWidth: 200, minHeight: 80, maxHeight: 80 })
    expect(clock.hasActiveAnimations).toBe(true)
    tabs.activeKey = 'other'
    tabs.layout({ minWidth: 200, maxWidth: 200, minHeight: 80, maxHeight: 80 })
    // Let the tab's own underline transition finish before checking the shared clock.
    const repaint = vi.spyOn(progress, 'markNeedsPaint')
    clock.tick(0)
    clock.tick(500)
    expect(repaint).not.toHaveBeenCalled()
    expect(clock.hasActiveAnimations).toBe(false)
    tabs.activeKey = 'loading'
    tabs.layout({ minWidth: 200, maxWidth: 200, minHeight: 80, maxHeight: 80 })
    clock.tick(501)
    clock.tick(1001)
    expect(clock.hasActiveAnimations).toBe(true)
    expect(repaint).toHaveBeenCalled()
    tabs.dispose()
    expect(clock.subscriberCount).toBe(0)
  })
  it('starts constructor-requested animation on attach and preserves subpixel movement', () => {
    const clock = new AnimationClock()
    const progress = new RenderProgressBar({ value: -1 })
    expect(clock.subscriberCount).toBe(0)
    progress.attach(new PipelineOwner({ animationClock: clock }))
    progress.layout(constraints)
    expect(clock.subscriberCount).toBe(1)
    clock.tick(0)
    clock.tick(1000 / 120)
    const context = createPaintContext()
    progress.paint(context, { x: 0, y: 0 })
    const moving = vi.mocked(context.ctx.roundRect).mock.calls.find(call => call[2] === 70)!
    expect(moving[0]).toBeCloseTo(-70 + 270 / 96)
    expect(moving[0]).not.toBe(Math.round(Number(moving[0])))
    progress.dispose()
    expect(clock.subscriberCount).toBe(0)
  })

  it('pauses hidden content, rebinds on reattachment, and releases both owners', () => {
    const first = new AnimationClock()
    const second = new AnimationClock()
    const progress = new RenderProgressBar({ value: -1 })
    const owner = new PipelineOwner({ animationClock: first })
    progress.attach(owner)
    progress.layout(constraints)
    first.tick(0)
    first.tick(100)
    progress.visible = false
    expect(first.hasActiveAnimations).toBe(false)
    progress.visible = true
    progress.layout(constraints)
    expect(first.hasActiveAnimations).toBe(true)
    progress.attach(new PipelineOwner({ animationClock: second }))
    expect(first.subscriberCount).toBe(0)
    expect(second.subscriberCount).toBe(1)
    progress.detach()
    expect(second.subscriberCount).toBe(0)
    progress.attach(owner)
    expect(first.subscriberCount).toBe(1)
    progress.dispose()
    expect(first.subscriberCount).toBe(0)
  })
  it('registers indeterminate animation only once when attached', () => {
    vi.useFakeTimers()
    const clock = new AnimationClock()
    const progress = new RenderProgressBar({})
    progress.attach(new PipelineOwner({ animationClock: clock }))
    progress.layout(constraints)

    progress.startIndeterminate()
    progress.startIndeterminate()

    expect(progress.value).toBe(-1)
    expect(clock.subscriberCount).toBe(1)
    expect(vi.getTimerCount()).toBe(0)

    clock.tick(0)
    clock.tick(16)
    expect(progress.needsPaint).toBe(true)
  })

  it('stops indeterminate mode and clamps final values', () => {
    vi.useFakeTimers()
    const clock = new AnimationClock()
    const progress = new RenderProgressBar({})
    progress.attach(new PipelineOwner({ animationClock: clock }))
    progress.layout(constraints)

    progress.startIndeterminate()
    progress.setValue(2)

    expect(progress.value).toBe(1)
    expect(vi.getTimerCount()).toBe(0)

    progress.setValue(-1)
    expect(progress.value).toBe(-1)
    expect(clock.subscriberCount).toBe(1)
    expect(vi.getTimerCount()).toBe(0)

    progress.setValue(-0.1)
    expect(progress.value).toBe(-1)
    expect(clock.subscriberCount).toBe(1)
    expect(vi.getTimerCount()).toBe(0)

    progress.setValue(0.25)
    expect(progress.value).toBe(0.25)
    expect(clock.subscriberCount).toBe(0)
  })

  it('unregisters the indeterminate animation on dispose', () => {
    vi.useFakeTimers()
    const clock = new AnimationClock()
    const progress = new RenderProgressBar({})
    progress.attach(new PipelineOwner({ animationClock: clock }))
    progress.layout(constraints)

    progress.startIndeterminate()
    progress.dispose()

    expect(clock.subscriberCount).toBe(0)
  })

  it('refreshes theme-derived height from the owner theme during relayout', () => {
    const onNeedLayout = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout }, ImGuiDarkTheme)
    const progress = new RenderProgressBar({
      label: 'Loading',
    })

    progress.attach(owner)
    progress.layout(constraints)
    const beforeHeight = progress.height
    onNeedLayout.mockClear()

    owner.setTheme({ ...ImGuiLightTheme, fontSize: ImGuiLightTheme.fontSize + 2 })
    progress.markNeedsLayout()

    expect(onNeedLayout).toHaveBeenCalledTimes(1)
    expect(progress.needsLayout).toBe(true)
    owner.flushLayout()
    expect(progress.height).toBeGreaterThan(beforeHeight)
    expect(progress.needsLayout).toBe(false)
    expect(onNeedLayout).toHaveBeenCalledTimes(1)
  })

  it('preserves explicit height when the owner theme changes', () => {
    const onNeedLayout = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout }, ImGuiDarkTheme)
    const progress = new RenderProgressBar({
      label: 'Loading',
      height: 18,
    })

    progress.attach(owner)
    progress.layout(constraints)
    onNeedLayout.mockClear()

    owner.setTheme({ ...ImGuiLightTheme, fontSize: ImGuiLightTheme.fontSize + 2 })
    progress.markNeedsLayout()

    expect(progress.height).toBe(18)
    expect(onNeedLayout).toHaveBeenCalledTimes(1)
    owner.flushLayout()
    expect(progress.height).toBe(18)
  })

  it('uses nonzero opposite-winding cutout (without evenodd) for translucent fills to avoid painting labels twice', () => {
    const progress = new RenderProgressBar({
      value: 0.5,
      color: { r: 255, g: 255, b: 255, a: 0.4 },
    })
    progress.layout({ minWidth: 200, maxWidth: 200, minHeight: 16, maxHeight: 16 }, false, { theme: ImGuiDarkTheme })

    const clipCalls: unknown[][] = []
    const moveTo = vi.fn()
    const lineTo = vi.fn()
    const closePath = vi.fn()
    const fillText = vi.fn()
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      moveTo,
      lineTo,
      closePath,
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText,
      measureText: vi.fn(() => ({ width: 20 })),
      rect: vi.fn(),
      clip: vi.fn((...args: unknown[]) => clipCalls.push(args)),
    } as unknown as CanvasRenderingContext2D

    progress.paint(new PaintContext(ctx, ImGuiDarkTheme), { x: 0, y: 0 })

    // Must not depend on 'evenodd' (unsupported by some Canvas implementations);
    // applies independent safe-margin clip rect(2,0,196,16) and enclosing CCW outer rect + CW roundRect cutout.
    expect(clipCalls.every(args => args.length === 0)).toBe(true)
    expect(ctx.rect).toHaveBeenCalledWith(2, 0, 196, 16)
    expect(moveTo).toHaveBeenCalledWith(-1, -1)
    expect(lineTo).toHaveBeenCalledWith(-1, 17)
    expect(lineTo).toHaveBeenCalledWith(201, 17)
    expect(lineTo).toHaveBeenCalledWith(201, -1)
    expect(closePath).toHaveBeenCalled()
    expect(fillText.mock.calls.filter(call => call[0] === '50%')).toHaveLength(2)
    progress.dispose()
  })
})
