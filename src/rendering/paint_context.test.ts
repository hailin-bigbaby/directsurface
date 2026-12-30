import { describe, expect, it, vi } from 'vitest'
import { RenderStackPanel } from '../layout/render_flex'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { rgba } from '../theme/theme'
import { formFieldPaintContext } from '../widgets/form_field_shell'
import { PaintContext, paintViewport, withPaintClip, type PaintSurface } from './paint_context'

function makeContext() {
  const canvas = {
    save: vi.fn(), restore: vi.fn(),
    getTransform: () => ({ a: 1.5, b: 0, c: 0, d: 1.5, e: 0, f: 0 }),
  } as unknown as CanvasRenderingContext2D
  return new PaintContext(canvas, ImGuiLightTheme)
}

describe('paint surfaces', () => {
  const paper: PaintSurface = { kind: 'composed', background: rgba(20, 40, 60) }
  const tint: PaintSurface = { kind: 'solid', background: rgba(100, 140, 180, .5) }
  const blended = { kind: 'composed', background: rgba(60, 90, 120) }

  it('composes reference colors and unwinds exceptions without canvas operations', () => {
    const context = makeContext()
    const root = context.surface
    expect(() => context.withSurface(paper, () => {
      expect(context.surface).toBe(paper)
      context.withSurface(tint, () => {
        expect(context.surface).toEqual(blended)
        const solid: PaintSurface = { kind: 'solid', background: rgba(0, 0, 0) }
        expect(context.withSurface(solid, () => context.surface)).toBe(solid)
        expect(context.surface).toEqual(blended)
        throw Error('abort')
      })
    })).toThrow('abort')
    expect(context.surface).toBe(root)
    expect(context.ctx.save).not.toHaveBeenCalled()
    expect(context.ctx.restore).not.toHaveBeenCalled()
    context.setTheme(ImGuiDarkTheme)
    expect(context.surface.background).toBe(ImGuiDarkTheme.surfaceContent)
  })

  it('preserves the reference and culling scope only for same-pass metric overrides', () => {
    const context = makeContext()
    context.withSurface(paper, () => withPaintClip(context, { x: 1, y: 2, width: 20, height: 40 }, () => {
      const derived = formFieldPaintContext(context, { ...context.theme, fontSize: 22 })
      expect(derived.theme.fontSize).toBe(22)
      expect(derived.surface).toBe(paper)
      expect(paintViewport(derived, 0)).toEqual(paintViewport(context, 0))
      expect(paintViewport(derived, 0)).toBeDefined()
      expect(new PaintContext(context.ctx).surface).not.toBe(paper)
    }))
    expect(paintViewport(context, 0)).toBeUndefined()
  })

  it('resolves nested references for independent replay, even before paint and after reparenting', () => {
    class SurfacePanel extends RenderStackPanel {
      constructor(readonly reference: PaintSurface) { super() }
      protected override resolvePaintSurface() { return this.reference }
    }
    const outer = new SurfacePanel(paper)
    const inner = new SurfacePanel(tint)
    const leaf = new RenderStackPanel()
    outer.addChild(inner)
    inner.addChild(leaf)
    const context = makeContext()
    const origin = { x: 0, y: 0 }
    const observed: PaintSurface[] = []
    vi.spyOn(leaf, 'performTransientPaint').mockImplementation(c => { observed.push(c.surface) })
    vi.spyOn(leaf, 'performPaint').mockImplementation(c => { observed.push(c.surface) })
    leaf.paintTransient(context, origin)
    outer.paint(context, origin)
    expect(observed).toEqual([blended, blended])
    inner.clearChildren()
    outer.addChild(leaf)
    leaf.paintTransient(context, origin)
    expect(observed[2]).toBe(paper)
    expect(context.surface.background).toBe(ImGuiLightTheme.surfaceContent)
    outer.dispose()
  })
})
