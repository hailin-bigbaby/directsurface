import { describe, expect, it, vi } from 'vitest'
import type { BoxConstraints } from '../core/render_object'
import { TextMeasurer } from '../core/text_measurer'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { measureBadgeLayout, paintBadgeContent, RenderBadge } from './badge'
import { DrawList } from '../rendering/draw_list'
import { SilverLightTheme } from '../theme/modern_theme'

const constraints: BoxConstraints = {
  minWidth: 0,
  maxWidth: 240,
  minHeight: 0,
  maxHeight: 40,
}

function createPaintContext(): PaintContext {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 10 })),
    set fillStyle(_value: unknown) {},
    get fillStyle() { return '' },
    set strokeStyle(_value: unknown) {},
    get strokeStyle() { return '' },
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D
  return new PaintContext(ctx, ImGuiDarkTheme)
}

describe('RenderBadge', () => {
  it('does not leak labels outside a collapsed or short row', () => {
    const ctx = createPaintContext()
    for (const height of [0, 4]) {
      paintBadgeContent(ctx, { value: 'AM', rect: { x: 0, y: 0, width: 80, height } })
    }
    expect(ctx.ctx.fillText).not.toHaveBeenCalled()
  })

  it('uses the same paint for standalone and embedded badges, without a sheen', () => {
    const context = new PaintContext(createPaintContext().ctx, SilverLightTheme)
    const draw = vi.spyOn(DrawList.prototype, 'fillAndStrokeRect')
    try {
      const badge = new RenderBadge({ value: 'AM', appearance: 'filled', status: 'primary' })
      badge.layout(constraints, false, { theme: context.theme })
      badge.paint(context, { x: 0, y: 0 })
      paintBadgeContent(context, { value: 'AM', appearance: 'filled', status: 'primary',
        rect: { x: 0, y: 0, ...badge.size } }, new DrawList(context))
      expect(draw.mock.calls[0]).toEqual(draw.mock.calls[1])
      expect(draw.mock.calls[0]![8]?.sheen).toBeUndefined()
      const width = badge.size.width
      badge.leadingDot = true
      badge.layout(constraints, false, { theme: context.theme })
      expect(badge.size.width).toBeGreaterThan(width)
      badge.value = 'Review in progress'
      badge.layout(constraints, false, { theme: context.theme })
      expect(badge.size.width).toBeGreaterThan(measureBadgeLayout(context.theme, 'AM', { leadingDot: true }).width)
    } finally { draw.mockRestore() }
  })

  it('formats overflow counts with max cap', () => {
    const badge = new RenderBadge({ value: 128, max: 99, status: 'danger', appearance: 'filled' })
    badge.layout(constraints, false, { theme: ImGuiDarkTheme })

    expect(badge.size.width).toBeGreaterThan(18)
  })

  it('measures dot badges as compact circles', () => {
    const dot = measureBadgeLayout(ImGuiDarkTheme, undefined, { dot: true })

    expect(dot.width).toBe(dot.height)
    expect(dot.width).toBeGreaterThanOrEqual(8)
  })

  it('supports compact badge sizing for status bars', () => {
    const regular = measureBadgeLayout(ImGuiDarkTheme, '浅色主题')
    const compact = measureBadgeLayout(ImGuiDarkTheme, '浅色主题', { compact: true })
    const compactDot = measureBadgeLayout(ImGuiDarkTheme, undefined, { dot: true, compact: true })

    expect(compact.height).toBeLessThan(regular.height)
    expect(compact.width).toBeLessThan(regular.width)
    expect(compactDot.width).toBe(compactDot.height)
    expect(compactDot.height).toBeLessThan(measureBadgeLayout(ImGuiDarkTheme, undefined, { dot: true }).height)
  })

  it('uses compact padding consistently when measuring and painting text', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => String(text).length * 8)
    const fillText = vi.fn()
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText,
      measureText: vi.fn(() => ({ width: 8 })),
      set fillStyle(_value: unknown) {},
      get fillStyle() { return '' },
      set strokeStyle(_value: unknown) {},
      get strokeStyle() { return '' },
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D
    const badge = new RenderBadge({ value: '住院', status: 'primary', compact: true })
    badge.layout(constraints, false, { theme: ImGuiDarkTheme })

    badge.paint(new PaintContext(ctx, ImGuiDarkTheme), { x: 0, y: 0 })

    expect(fillText.mock.calls[0]?.[0]).toBe('住院')
  })

  it('paints text and dot variants without throwing', () => {
    const textBadge = new RenderBadge({ value: 'Beta', status: 'primary' })
    const dotBadge = new RenderBadge({ dot: true, status: 'danger', appearance: 'filled' })
    textBadge.layout(constraints, false, { theme: ImGuiDarkTheme })
    dotBadge.layout(constraints, false, { theme: ImGuiDarkTheme })

    const context = createPaintContext()
    textBadge.paint(context, { x: 0, y: 0 })
    dotBadge.paint(context, { x: 0, y: 0 })
  })

  it('ellipsizes text when painted in a narrow badge', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => String(text).length * 8)
    const fillText = vi.fn()
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText,
      measureText: vi.fn(() => ({ width: 8 })),
      set fillStyle(_value: unknown) {},
      get fillStyle() { return '' },
      set strokeStyle(_value: unknown) {},
      get strokeStyle() { return '' },
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D
    const badge = new RenderBadge({ value: '长期状态提示', status: 'primary' })
    badge.size = { width: 56, height: 20 }

    badge.paint(new PaintContext(ctx, ImGuiDarkTheme), { x: 0, y: 0 })

    expect(String(fillText.mock.calls[0]?.[0])).toContain('...')
  })
})
