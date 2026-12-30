// PaintContext: 封装 Canvas 2D 绘制上下文，供 RenderObject 使用

import type { ContentClip, Offset, Rect } from '../core/render_object'
import { snapRectToPixels } from './pixel_geometry'
import { intersectRects } from '../core/geometry'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { compositeColor } from '../theme/color_contrast'
import type { Color, ResolvedTheme } from '../theme/theme'

/** A reference for color decisions, never a replacement for the pixels behind a node. */
export interface PaintSurface {
  readonly kind: 'solid' | 'composed'
  readonly background: Color
}

/** @internal Combine reference colors, preserving non-uniform backing through translucent fills. */
export function surfaceOver(front: PaintSurface, back: PaintSurface): PaintSurface {
  if (front.background.a >= 1) return front
  if (front.background.a <= 0 && front.kind === 'solid') return back
  return {
    kind: front.kind === 'composed' || back.kind === 'composed' ? 'composed' : 'solid',
    background: compositeColor(front.background, back.background),
  }
}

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
  private _surface?: PaintSurface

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
    if (theme !== this._theme) this._surface = undefined
    this._theme = theme
    return this
  }

  get surface(): PaintSurface {
    return this._surface ??= { kind: 'solid', background: this._theme.surfaceContent }
  }

  /** Synchronous scope. Only a surface owner changes the reference, not the canvas state. */
  withSurface<T>(surface: PaintSurface, paint: () => T): T {
    const previous = this._surface
    this._surface = surface.background.a >= 1 ? surface : surfaceOver(surface, this.surface)
    try {
      return paint()
    } finally {
      this._surface = previous
    }
  }

  /** A temporary metric override for the same paint pass and target. */
  withLayoutTheme(theme: ResolvedTheme): PaintContext {
    if (theme === this.theme) return this
    const derived = new PaintContext(this.ctx, theme)
    derived._surface = this.surface
    const viewport = viewports.get(this)
    if (viewport) viewports.set(derived, viewport)
    return derived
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

  /** Same device-space alignment as DrawList clips, including on transient layers. */
  clipContent(clip: ContentClip): void {
    const { x, y, w, h } = snapRectToPixels(this.ctx, clip.x, clip.y, clip.width, clip.height)
    if (!clip.radius || clip.radius <= 0) return this.clipRect(x, y, w, h)
    this.ctx.beginPath()
    this.ctx.roundRect(x, y, w, h, clip.radius)
    this.ctx.clip()
  }
}
