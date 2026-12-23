import { describe, expect, it, vi } from 'vitest'
import { PipelineOwner, type BoxConstraints, type LayoutContext, type RenderObject } from '../core/render_object'
import { HitTestResult } from '../gestures/hit_test'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiLightTheme } from '../theme/default_theme'
import { RenderBox, RenderClip, RenderVisibility } from './render_box'

class FixedBox extends RenderBox {
  constructor(
    private readonly desiredWidth: number,
    private readonly desiredHeight: number,
  ) {
    super()
  }

  performLayout(_constraints: BoxConstraints, _context: LayoutContext): void {
    this.size = { width: this.desiredWidth, height: this.desiredHeight }
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}
}

class PaintCountingBox extends FixedBox {
  paintCount = 0

  performPaint(): void {
    this.paintCount += 1
  }
}

function createPaintContext(): PaintContext {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
  } as unknown as CanvasRenderingContext2D
  return new PaintContext(ctx, ImGuiLightTheme)
}

describe('RenderBox layout properties', () => {
  it('reapplies size overrides and margins to the original parent constraints on flush', () => {
    const box = new FixedBox(80, 28)
    const owner = new PipelineOwner({}, ImGuiLightTheme)
    box.attach(owner)
    box.margin = { vertical: 2 }
    box.height = 18
    box.layout({ minWidth: 0, maxWidth: 120, minHeight: 0, maxHeight: 44 })
    expect(box.size.height).toBe(18)
    box.height = 40
    owner.flushLayout()
    expect(box.size.height).toBe(40)
    box.maxHeight = 24
    owner.flushLayout()
    expect(box.size.height).toBe(24)
    box.maxHeight = undefined
    box.height = undefined
    owner.flushLayout()
    expect(box.size.height).toBe(28)
    box.layout({ minWidth: 0, maxWidth: 120, minHeight: 30, maxHeight: 30 })
    box.height = 32
    owner.flushLayout()
    expect(box.size.height).toBe(26)
    expect(box.outerSize.height).toBe(30)
    box.dispose()
  })

  it('includes standard stroke overflow in paint bounds without changing layout or hit size', () => {
    const box = new FixedBox(40, 20)
    box.layout({ minWidth: 0, maxWidth: 100, minHeight: 0, maxHeight: 60 })
    box.offset = { x: 10, y: 20 }
    expect(box.paintBounds).toEqual({ x: 8, y: 18, width: 44, height: 24 })
    expect(box.size).toEqual({ width: 40, height: 20 })
    expect(box.outerSize).toEqual({ width: 40, height: 20 })
    box.layout({ minWidth: 0, maxWidth: 100, minHeight: 0, maxHeight: 60 }, false,
      { theme: { ...ImGuiLightTheme, frameBorderSize: 8 } })
    expect(box.paintBounds).toEqual({ x: 2, y: 12, width: 56, height: 36 })
    box.visible = false
    expect(box.paintBounds).toEqual({ x: 10, y: 20, width: 0, height: 0 })
  })

  it('enforces tight parent constraints for naturally sized boxes', () => {
    const box = new FixedBox(40, 20)

    box.layout({ minWidth: 120, maxWidth: 120, minHeight: 60, maxHeight: 60 })

    expect(box.size).toEqual({ width: 120, height: 60 })
  })

  it('only tightens axes that are explicitly specified', () => {
    const box = new FixedBox(120, 36)
    box.width = 280

    box.layout(
      { minWidth: 0, maxWidth: 400, minHeight: 0, maxHeight: Infinity },
      false,
    )

    expect(box.size).toEqual({ width: 280, height: 36 })
  })

  it('keeps margin outside the paint size and positions inside an alignment slot', () => {
    const box = new FixedBox(40, 20)
    box.margin = { horizontal: 10, vertical: 4 }
    box.layout({ minWidth: 0, maxWidth: 100, minHeight: 0, maxHeight: 60 })
    box.positionInSlot({ x: 0, y: 0, width: 100, height: 60 }, 'center', 'end')

    expect(box.size).toEqual({ width: 40, height: 20 })
    expect(box.outerSize).toEqual({ width: 60, height: 28 })
    expect(box.offset).toEqual({ x: 30, y: 36 })
  })
})

describe('RenderVisibility', () => {
  it('preserves child margin as layout space', () => {
    const child = new FixedBox(40, 20)
    child.margin = { horizontal: 6, vertical: 4 }
    const visibility = new RenderVisibility({ child })

    visibility.layout({ minWidth: 0, maxWidth: 100, minHeight: 0, maxHeight: 60 })

    expect(visibility.size).toEqual({ width: 52, height: 28 })
    expect(child.offset).toEqual({ x: 6, y: 4 })
  })

  it('keeps hidden children in layout but skips painting them', () => {
    const child = new PaintCountingBox(40, 20)
    const visibility = new RenderVisibility({ mode: 'hidden', child })

    visibility.layout({ minWidth: 0, maxWidth: 100, minHeight: 0, maxHeight: 60 })
    visibility.paint(createPaintContext(), { x: 0, y: 0 })

    expect(visibility.size).toEqual({ width: 40, height: 20 })
    expect(child.paintCount).toBe(0)
  })

  it('collapses children out of layout', () => {
    const child = new FixedBox(40, 20)
    const visibility = new RenderVisibility({ mode: 'collapsed', child })

    visibility.layout({ minWidth: 0, maxWidth: 100, minHeight: 0, maxHeight: 60 })

    expect(visibility.size).toEqual({ width: 0, height: 0 })
  })

  it('does not retain wrapper margin when collapsed', () => {
    const visibility = new RenderVisibility({
      mode: 'collapsed',
      child: new FixedBox(40, 20),
    })
    visibility.margin = 12

    visibility.layout({ minWidth: 0, maxWidth: 100, minHeight: 0, maxHeight: 60 })

    expect(visibility.outerSize).toEqual({ width: 0, height: 0 })
    expect(visibility.measureOuter({ minWidth: 0, maxWidth: 100, minHeight: 0, maxHeight: 60 })).toEqual({
      width: 0,
      height: 0,
    })
  })

  it('excludes hidden and collapsed children from hit testing', () => {
    const hiddenChild = new FixedBox(40, 20)
    const hidden = new RenderVisibility({ mode: 'hidden', child: hiddenChild })
    hidden.layout({ minWidth: 0, maxWidth: 100, minHeight: 0, maxHeight: 60 })

    const hiddenResult = new HitTestResult()
    expect(hidden.hitTestPath({ x: 10, y: 10 }, hiddenResult)).toBe(false)
    expect(hiddenResult.isEmpty).toBe(true)

    const collapsedChild = new FixedBox(40, 20)
    const collapsed = new RenderVisibility({ mode: 'collapsed', child: collapsedChild })
    collapsed.layout({ minWidth: 0, maxWidth: 100, minHeight: 0, maxHeight: 60 })

    const collapsedResult = new HitTestResult()
    expect(collapsed.hitTestPath({ x: 10, y: 10 }, collapsedResult)).toBe(false)
    expect(collapsedResult.isEmpty).toBe(true)
  })

  it('marks layout and paint dirty when mode changes', () => {
    const child = new PaintCountingBox(40, 20)
    const visibility = new RenderVisibility({ mode: 'visible', child })
    const context = createPaintContext()

    visibility.layout({ minWidth: 0, maxWidth: 100, minHeight: 0, maxHeight: 60 })
    visibility.paint(context, { x: 0, y: 0 })

    expect(visibility.needsLayout).toBe(false)
    expect(visibility.needsPaint).toBe(false)

    visibility.mode = 'hidden'

    expect(visibility.needsLayout).toBe(true)
    expect(visibility.needsPaint).toBe(true)
  })
})

describe('RenderClip', () => {
  it('loosens tight slots for explicitly sized aligned children', () => {
    const child = new FixedBox(40, 20)
    child.width = 40
    child.height = 20
    child.horizontalAlignment = 'center'
    child.verticalAlignment = 'end'
    const clip = new RenderClip(child)

    clip.layout({ minWidth: 100, maxWidth: 100, minHeight: 60, maxHeight: 60 })

    expect(child.size).toEqual({ width: 40, height: 20 })
    expect(child.offset).toEqual({ x: 30, y: 40 })
  })

  it('clips child painting to its own bounds', () => {
    const child = new PaintCountingBox(160, 40)
    const clip = new RenderClip(child)
    const context = createPaintContext()

    clip.layout({ minWidth: 0, maxWidth: 80, minHeight: 0, maxHeight: 30 })
    clip.paint(context, { x: 4, y: 6 })

    expect(child.paintCount).toBe(1)
    expect(context.ctx.rect).toHaveBeenCalledWith(4, 6, 80, 30)
    expect(context.ctx.clip).toHaveBeenCalled()
  })

  it('supports rounded clipping for border content', () => {
    const child = new PaintCountingBox(160, 40)
    const clip = new RenderClip({ child, cornerRadius: 6 })
    const context = createPaintContext()

    clip.layout({ minWidth: 0, maxWidth: 80, minHeight: 0, maxHeight: 30 })
    clip.paint(context, { x: 4, y: 6 })

    expect(child.paintCount).toBe(1)
    expect(context.ctx.roundRect).toHaveBeenCalledWith(4, 6, 80, 30, 6)
    expect(context.ctx.clip).toHaveBeenCalled()
  })

  it('keeps oversized children from hit testing outside the clip bounds', () => {
    const child = new FixedBox(160, 40)
    const clip = new RenderClip(child)
    clip.layout({ minWidth: 0, maxWidth: 80, minHeight: 0, maxHeight: 30 })

    const outsideResult = new HitTestResult()
    expect(clip.hitTestPath({ x: 90, y: 10 }, outsideResult)).toBe(false)
    expect(outsideResult.isEmpty).toBe(true)

    const insideResult = new HitTestResult()
    expect(clip.hitTestPath({ x: 20, y: 10 }, insideResult)).toBe(true)
    expect(insideResult.deepest?.target).toBe(child as any)
  })
})
