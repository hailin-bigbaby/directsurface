import { describe, expect, it, vi } from 'vitest'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { RenderDivider } from './divider'

function createPaintContext(): { context: PaintContext; ctx: CanvasRenderingContext2D } {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D
  return { context: new PaintContext(ctx, ImGuiDarkTheme), ctx }
}

describe('RenderDivider', () => {
  it('lays out a horizontal divider using the available width', () => {
    const divider = new RenderDivider()
    divider.layout({ minWidth: 0, maxWidth: 120, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })

    expect(divider.size.width).toBe(120)
    expect(divider.size.height).toBeGreaterThan(0)
  })

  it('lays out a vertical divider using the available height', () => {
    const divider = new RenderDivider({ axis: 'vertical' })
    divider.layout({ minWidth: 0, maxWidth: 40, minHeight: 0, maxHeight: 80 }, false, { theme: ImGuiDarkTheme })

    expect(divider.size.height).toBe(80)
    expect(divider.size.width).toBeGreaterThan(0)
  })

  it('paints a single line in the configured axis', () => {
    const divider = new RenderDivider({ axis: 'vertical', inset: 4 })
    divider.size = { width: 12, height: 40 }
    const { context, ctx } = createPaintContext()

    divider.paint(context, { x: 0, y: 0 })

    expect(ctx.fillRect).toHaveBeenCalledOnce()
    expect(ctx.fillRect).toHaveBeenCalledWith(6, 4, 1, 32)
  })

  it.each(['horizontal', 'vertical'] as const)('never reverses a short %s divider', axis => {
    const divider = new RenderDivider({ axis, extent: 3, inset: 20 })
    const { context, ctx } = createPaintContext()
    divider.layout({ minWidth: 0, maxWidth: 20, minHeight: 0, maxHeight: 20 })
    divider.paint(context, { x: 30, y: 30 })
    expect(ctx.fillRect).not.toHaveBeenCalled()
    divider.inset = -1
    divider.thickness = 40
    divider.paint(context, { x: 30, y: 30 })
    expect(ctx.fillRect).toHaveBeenCalledWith(30, 30, divider.size.width, divider.size.height)
  })

  it('does not propagate invalid dimensions or unbounded constraints to the canvas', () => {
    const divider = new RenderDivider({ thickness: NaN })
    divider.layout({ minWidth: 0, maxWidth: Infinity, minHeight: 0, maxHeight: 50 })
    expect(divider.size.width).toBe(0)
    expect(Number.isFinite(divider.size.height)).toBe(true)
    const { context, ctx } = createPaintContext()
    divider.paint(context, { x: 0, y: 0 })
    expect(ctx.fillRect).not.toHaveBeenCalled()
  })
})
