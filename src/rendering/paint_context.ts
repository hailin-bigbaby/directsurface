// PaintContext: 封装 Canvas 2D 绘制上下文，供 RenderObject 使用

import type { Offset, Rect } from '../core/render_object'
import { intersectRects } from '../core/geometry'
import { ImGuiDarkTheme } from '../theme/default_theme'
import type { ResolvedTheme } from '../theme/theme'

// Intersect only actual canvas clips expressed in the same coordinate space.
const viewports = new WeakMap<PaintContext, { transform: DOMMatrix, rect: Rect }>()

function sameTransform(a: DOMMatrix, b: DOMMatrix): boolean {
  return a.a === b.a && a.b === b.b && a.c === b.c && a.d === b.d && a.e === b.e && a.f === b.f
}

export function withPaintClip(context: PaintContext, rect: Rect, paint: () => void): void {
  const previous = viewports.get(context)
  const transform = context.ctx.getTransform?.()
  if (!transform) return paint()
  if (previous && sameTransform(previous.transform, transform)) rect = intersectRects(previous.rect, rect)
  viewports.set(context, { transform, rect })
  try {
    paint()
  } finally {
    if (previous) viewports.set(context, previous)
    else viewports.delete(context)
  }
}

export function paintViewport(context: PaintContext, overscan: number): Rect | undefined {
  const scope = viewports.get(context)
  if (!scope) return
  const { transform: t, rect } = scope
  const c = context.ctx
  const m = c.getTransform?.()
  if (!m || t.b !== 0 || t.c !== 0 || !(t.a > 0 && t.d > 0) ||
      !Number.isFinite(t.a + t.d + t.e + t.f + rect.x + rect.y + rect.width + rect.height) ||
      !sameTransform(m, t) ||
      (c.filter && c.filter !== 'none') || c.shadowBlur || c.shadowOffsetX || c.shadowOffsetY ||
      (c.globalCompositeOperation && c.globalCompositeOperation !== 'source-over')) return
  // Cover pixel snapping at either edge of the clip.
  const dx = overscan + 1 / t.a
  const dy = overscan + 1 / t.d
  return { x: rect.x - dx, y: rect.y - dy, width: rect.width + 2 * dx, height: rect.height + 2 * dy }
}

export class PaintContext {
  readonly ctx: CanvasRenderingContext2D
  /** Browser font getters serialize CSS. Detect this once per paint context. */
  readonly browserFontSetter: boolean
  private _theme: ResolvedTheme

  constructor(ctx: CanvasRenderingContext2D, theme: ResolvedTheme = ImGuiDarkTheme) {
    this.ctx = ctx
    this.browserFontSetter =
      (typeof CanvasRenderingContext2D !== 'undefined' && ctx instanceof CanvasRenderingContext2D) ||
      (typeof OffscreenCanvasRenderingContext2D !== 'undefined' && ctx instanceof OffscreenCanvasRenderingContext2D)
    this._theme = theme
  }

  get theme(): ResolvedTheme {
    return this._theme
  }

  setTheme(theme: ResolvedTheme): this {
    this._theme = theme
    return this
  }

  save(): void { this.ctx.save() }
  restore(): void { this.ctx.restore() }

  translate(offset: Offset): void {
    this.ctx.translate(offset.x, offset.y)
  }

  clipRect(x: number, y: number, w: number, h: number): void {
    this.ctx.beginPath()
    this.ctx.rect(x, y, w, h)
    this.ctx.clip()
  }
}
