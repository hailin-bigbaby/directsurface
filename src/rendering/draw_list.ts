// DrawList: low-level Canvas 2D drawing primitives with ImGui-style helpers.

import { focusStyle } from '../theme/focus_style'
import { colorToCSS, type Color } from '../theme/theme'
import { formatCanvasFont, textCacheKey, TextMeasurer } from '../core/text_measurer'
import type { PaintContext } from './paint_context'
import { withCanvasState } from './canvas_state'
import { BoundedCache } from '../core/bounded_cache'
import {
  createLinePixelSnapper,
  pixelAxes,
  resolveFocusWidth,
  resolveHairlineWidth,
  snapBoundaryToPixels,
  snapLineToPixels,
  snapPointToPixels,
  snapRectToPixels,
  snapStrokeRectToPixels,
} from './pixel_geometry'

export interface SurfaceSheenOptions {
  diagonal?: boolean
  edgeDepth?: number
  topColor: Color
  bottomColor: Color
}

export interface RoundedSurfaceOptions {
  bottomBorderColor?: Color
  topHighlightColor?: Color
  sheen?: SurfaceSheenOptions
  hairline?: boolean
}

export interface FocusHaloOptions {
  ringWidth?: number
  haloWidth?: number
  haloAlpha?: number
  inset?: number
}

export interface DrawLineSegment { x1: number; y1: number; x2: number; y2: number }

export interface DrawListStats {
  sheenGradients: number
  sheenFills: number
  fillRect: number
  strokeRect: number
  fillText: number
  measureText: number
  line: number
  path: number
  save: number
  restore: number
  fillStyleChanges: number
  strokeStyleChanges: number
  fontChanges: number
}

const emptyStats = (): DrawListStats => ({
  sheenGradients: 0,
  sheenFills: 0,
  fillRect: 0,
  strokeRect: 0,
  fillText: 0,
  measureText: 0,
  line: 0,
  path: 0,
  save: 0,
  restore: 0,
  fillStyleChanges: 0,
  strokeStyleChanges: 0,
  fontChanges: 0,
})

const COLOR_CACHE_CAPACITY = 2048
const FONT_CACHE_CAPACITY = 256


// Canvas shadow parameters are device pixels, unlike path geometry.
function shadowScale(ctx: CanvasRenderingContext2D, t: DOMMatrix | null | undefined = ctx.getTransform?.()) {
  return t ? { x: Math.hypot(t.a, t.b ?? 0), y: Math.hypot(t.c ?? 0, t.d) } : { x: 1, y: 1 }
}

// Call inside the existing save/restore pair so Web casts from the actual
// arc (including fractional thumb positions), without an extra opaque fill.
export function prepareCircleShadow(ctx: CanvasRenderingContext2D, x: number, y: number,
  radius: number, color: Color, blur: number, offsetY = 0): void {
  if (color.a <= 0 || radius <= 0) return
  if (!supportsCanvasShadow(ctx)) return
  const scale = shadowScale(ctx)
  ctx.shadowColor = colorToCSS(color)
  ctx.shadowBlur = blur * Math.sqrt(scale.x * scale.y)
  ctx.shadowOffsetY = offsetY * scale.y
}

export function supportsCanvasShadow(ctx: CanvasRenderingContext2D): boolean {
  const proto = Object.getPrototypeOf(ctx)
  if (proto !== null && proto !== Object.prototype) {
    return 'shadowBlur' in proto
  }
  return Object.prototype.hasOwnProperty.call(ctx, 'shadowBlur')
}

type OpticalPlacement = { baseline: 'alphabetic' | 'middle', offset: number }

export class DrawList {
  private ctx: CanvasRenderingContext2D
  // Adjacent cells in a row often share the same vertical axis. Never share across contexts.
  private _sheens?: BoundedCache<string, CanvasGradient>
  private _lastSheen?: { stop: number; x: number; width: number; y: number; height: number; top: string; bottom: string; gradient: CanvasGradient }
  private _fillStyle: string | CanvasGradient | CanvasPattern | null = null
  private _strokeStyle: string | CanvasGradient | CanvasPattern | null = null
  private _actualFillStyle: CanvasRenderingContext2D['fillStyle'] | null = null
  private _actualStrokeStyle: CanvasRenderingContext2D['strokeStyle'] | null = null
  private readonly context: PaintContext
  // Non-browser adapters can expose a cheap, normalized font property.
  private static readonly _contextFonts = new WeakMap<object, { requested: string, actual: string }>()
  private _lineWidth = NaN
  private _textAlign: CanvasTextAlign | null = null
  private _textBaseline: CanvasTextBaseline | null = null
  private static _colorCache = new BoundedCache<string, string>(COLOR_CACHE_CAPACITY)
  private static _fontCache = new BoundedCache<string, string>(FONT_CACHE_CAPACITY)
  private static _opticalMiddleCaches = new WeakMap<object, BoundedCache<string, OpticalPlacement>>()
  private static _opticalRevision = -1
  private static _profileEnabled = false
  private static _stats: DrawListStats = emptyStats()

  /** Scene painters supply zoom-compensated widths. UI outlines snap to device pixels. */
  constructor(context: PaintContext, private readonly strokeSpace: 'ui' | 'geometry' = 'ui') {
    this.ctx = context.ctx
    this.context = context
  }

  get theme() { return this.context.theme }

  static setProfiling(enabled: boolean): void {
    DrawList._profileEnabled = enabled
    if (enabled) DrawList.resetStats()
  }

  static resetStats(): void {
    DrawList._stats = emptyStats()
  }

  static clearOpticalCache(): void {
    DrawList._opticalMiddleCaches = new WeakMap()
  }

  static getStats(): DrawListStats {
    return { ...DrawList._stats }
  }

  fillRect(x: number, y: number, w: number, h: number, color: Color, rounding = 0): void {
    const c = this.ctx
    this._count('fillRect')
    this._setFillStyle(this._colorToCSS(color))
    const rect = this._snapRect(x, y, w, h)
    if (rounding > 0) {
      this._save()
      c.beginPath()
      c.roundRect(rect.x, rect.y, rect.w, rect.h, rounding)
      c.fill()
      this._restore()
      this._invalidateState()
      return
    }
    c.fillRect(rect.x, rect.y, rect.w, rect.h)
  }

  /** Center a separator within its bounds. Snap its thickness independently
   * of its location so a fractional DPR cannot alternate between pixel widths. */
  boundary(x: number, y: number, w: number, h: number, axis: 'horizontal' | 'vertical',
    color: Color, thickness = 1, position = (axis === 'horizontal' ? h : w) / 2,
    trackWidth = 0, track?: Color): void {
    const horizontal = axis === 'horizontal'
    const axes = pixelAxes(this.ctx)
    const rect = snapBoundaryToPixels(this.ctx, x, y, w, h, horizontal, thickness, position, axes)
    if (!rect) return
    // A snapped slot may be wider than its hairline. Do not paint an
    // underlay if the opaque line already covers every pixel of the slot.
    if (track && trackWidth > 0 && Number.isFinite(trackWidth)) {
      const extent = horizontal ? h : w
      const start = Math.max(0, position - trackWidth / 2)
      const length = Math.min(extent, position + trackWidth / 2) - start
      const slot = horizontal ? snapRectToPixels(this.ctx, x, y + start, w, length, axes)
        : snapRectToPixels(this.ctx, x + start, y, length, h, axes)
      if (color.a < 1 || slot.x < rect.x || slot.y < rect.y ||
          slot.x + slot.w > rect.x + rect.w || slot.y + slot.h > rect.y + rect.h) {
        this._fillBoundary(slot.x, slot.y, slot.w, slot.h, track)
      }
    }
    this._fillBoundary(rect.x, rect.y, rect.w, rect.h, color)
  }

  private _fillBoundary(x: number, y: number, w: number, h: number, color: Color): void {
    // The next draw may belong to another painter. Avoid reading the browser's
    // serialized fillStyle back just to cache this single fill.
    this._fillStyle = null
    this.ctx.fillStyle = this._colorToCSS(color)
    this._count('fillStyleChanges')
    this._count('fillRect')
    this.ctx.fillRect(x, y, w, h)
  }

  drawImage(image: CanvasImageSource, x: number, y: number, w: number, h: number, rounding = 0): void {
    const c = this.ctx
    const rect = this._snapRect(x, y, w, h)
    if (rounding > 0) {
      this._save()
      try {
        c.beginPath()
        c.roundRect(rect.x, rect.y, rect.w, rect.h, rounding)
        c.clip()
        c.drawImage(image, rect.x, rect.y, rect.w, rect.h)
      } finally {
        this._restore()
        this._invalidateState()
      }
      return
    }
    c.drawImage(image, rect.x, rect.y, rect.w, rect.h)
  }

  private _surfaceSheen(x: number, y: number, width: number, height: number, sheen?: SurfaceSheenOptions): CanvasGradient | undefined {
    const ctx = this.ctx
    if (!sheen || height <= 2 || typeof ctx.createLinearGradient !== 'function' ||
      (sheen.topColor.a <= 0 && sheen.bottomColor.a <= 0)) return
    // Vertical finishes can share a gradient across a row. Diagonal reflections are local.
    if (!sheen.diagonal) { x = 0; width = 0 }
    const top = this._colorToCSS(sheen.topColor)
    const bottom = this._colorToCSS(sheen.bottomColor)
    const stop = sheen.edgeDepth === undefined ? 0.48 : Math.max(0, Math.min(0.48, sheen.edgeDepth / height))
    const previous = this._lastSheen
    this._count('sheenFills')
    if (previous && previous.x === x && previous.width === width && previous.y === y && previous.height === height &&
      previous.stop === stop && previous.top === top && previous.bottom === bottom) return previous.gradient
    // Keep native gradient handles local to this draw list. Alternating cell states
    // on the same row can still reuse their gradient.
    // A field normally paints one surface. Promote the first entry only when
    // this draw list actually sees a second distinct gradient.
    let key: string | undefined
    if (previous) {
      if (!this._sheens) {
        this._sheens = new BoundedCache<string, CanvasGradient>(16)
        this._sheens.set([previous.x, previous.width, previous.y, previous.height,
          previous.stop, previous.top, previous.bottom].join('|'), previous.gradient)
      }
      key = [x, width, y, height, stop, top, bottom].join('|')
      const cached = this._sheens.get(key)
      if (cached) {
        this._lastSheen = { stop, x, width, y, height, top, bottom, gradient: cached }
        return cached
      }
    }
    const gradient = ctx.createLinearGradient(x, y, x + width, y + height)
    gradient.addColorStop(0, top)
    // Avoid a grey band where a white highlight fades towards transparent black.
    gradient.addColorStop(stop, this._colorToCSS({ ...sheen.topColor, a: 0 }))
    gradient.addColorStop(1 - stop, this._colorToCSS({ ...sheen.bottomColor, a: 0 }))
    gradient.addColorStop(1, bottom)
    this._count('sheenGradients')
    if (key !== undefined) this._sheens?.set(key, gradient)
    this._lastSheen = { stop, x, width, y, height, top, bottom, gradient }
    return gradient
  }

  fillAndStrokeRect(
    x: number,
    y: number,
    w: number,
    h: number,
    fillColor: Color,
    borderColor?: Color,
    lineWidth = 1,
    rounding = 0,
    options?: RoundedSurfaceOptions,
  ): void {
    const c = this.ctx
    const axes = pixelAxes(c)
    const outer = snapRectToPixels(c, x, y, w, h, axes)
    if (outer.w <= 0 || outer.h <= 0) return
    const hasBorder = !!borderColor && borderColor.a > 0 && Number.isFinite(lineWidth) && lineWidth > 0
    const rawLineWidth = hasBorder
      ? (options?.hairline === false ? this._focusWidth(lineWidth) : resolveHairlineWidth(c, lineWidth, axes))
      : 0
    const effectiveLineWidth = hasBorder ? Math.min(rawLineWidth, outer.w, outer.h) : 0
    const clampedRadius = Math.max(0, Math.min(rounding, outer.w / 2, outer.h / 2))

    if (fillColor.a > 0) {
      // Inset fill to the border centerline when stroked so rounded corners never bleed fill pixels outside the stroke.
      // When the box is narrower than the border, fall back to the outer rect so fill is never lost.
      const candidateInset = hasBorder && clampedRadius > 0 ? effectiveLineWidth * 0.5 : 0
      const fillInset = outer.w > candidateInset * 2 && outer.h > candidateInset * 2 ? candidateInset : 0
      const fx = outer.x + fillInset
      const fy = outer.y + fillInset
      const fw = Math.max(0, outer.w - fillInset * 2)
      const fh = Math.max(0, outer.h - fillInset * 2)
      const fr = Math.max(0, clampedRadius - fillInset)
      this._count('fillRect')
      const baseFill = this._colorToCSS(fillColor)
      this._setFillStyle(baseFill)
      const sheen = this._surfaceSheen(fx, fy, fw, fh, options?.sheen)
      if (fr > 0) {
        c.beginPath()
        c.roundRect(fx, fy, fw, fh, fr)
        c.fill()
      } else {
        c.fillRect(fx, fy, fw, fh)
      }
      if (sheen) {
        // The overlay only changes fillStyle. Restore it without pushing a
        // complete canvas state (including native clips and font state).
        try {
          c.fillStyle = sheen
          if (fr > 0) c.fill()
          else c.fillRect(fx, fy, fw, fh)
        } finally {
          c.fillStyle = baseFill
        }
      }
    }

    if (hasBorder && borderColor && effectiveLineWidth > 0) {
      const inset = effectiveLineWidth / 2
      const sx = outer.x + inset
      const sy = outer.y + inset
      const sw = outer.w - effectiveLineWidth
      const sh = outer.h - effectiveLineWidth
      const sr = Math.max(0, clampedRadius - inset)
      if (sw > 0 && sh > 0) {
        this._count('strokeRect')
        this._setStrokeStyle(this._colorToCSS(borderColor))
        this._setLineWidth(effectiveLineWidth)
        if (sr > 0) {
          // The rounded fill already follows this exact stroke centerline.
          if (!(fillColor.a > 0)) {
            c.beginPath()
            c.roundRect(sx, sy, sw, sh, sr)
          }
          c.stroke()
        } else {
          c.strokeRect(sx, sy, sw, sh)
        }

        if (options?.bottomBorderColor && options.bottomBorderColor.a > 0 && outer.h > effectiveLineWidth * 2 && typeof c.rect === 'function' && typeof c.clip === 'function') {
          const clipHeight = Math.min(outer.h / 2, Math.max(2, clampedRadius + effectiveLineWidth))
          this._save()
          c.beginPath()
          c.rect(outer.x, outer.y + outer.h - clipHeight, outer.w, clipHeight)
          c.clip()
          c.strokeStyle = this._colorToCSS(options.bottomBorderColor)
          c.lineWidth = effectiveLineWidth
          c.beginPath()
          if (sr > 0) c.roundRect(sx, sy, sw, sh, sr)
          else c.rect(sx, sy, sw, sh)
          c.stroke()
          this._restore()
          this._invalidateState()
        }
      }
    }

    if (options?.topHighlightColor && options.topHighlightColor.a > 0 && outer.w > 2 && outer.h > 2 && typeof c.rect === 'function' && typeof c.clip === 'function') {
      const hlWidth = resolveHairlineWidth(c, 1, axes)
      const inset = hasBorder ? effectiveLineWidth : 0
      const hx = outer.x + inset + hlWidth / 2
      const hy = outer.y + inset + hlWidth / 2
      const hw = Math.max(0, outer.w - inset * 2 - hlWidth)
      const hh = Math.max(0, outer.h - inset * 2 - hlWidth)
      const hr = Math.max(0, clampedRadius - inset - hlWidth / 2)
      if (hw > 0 && hh > 0) {
        this._save()
        c.beginPath()
        c.rect(outer.x, outer.y, outer.w, Math.min(outer.h, Math.max(2, clampedRadius + inset + hlWidth)))
        c.clip()
        c.strokeStyle = this._colorToCSS(options.topHighlightColor)
        c.lineWidth = hlWidth
        c.beginPath()
        if (hr > 0) c.roundRect(hx, hy, hw, hh, hr)
        else c.rect(hx, hy, hw, hh)
        c.stroke()
        this._restore()
        this._invalidateState()
      }
    }
  }

  focusHalo(
    x: number,
    y: number,
    w: number,
    h: number,
    color: Color,
    rounding = 0,
    options?: FocusHaloOptions,
  ): void {
    if (w <= 2 || h <= 2 || color.a <= 0) return
    const c = this.ctx
    const defaults = focusStyle(this.theme).control
    const inset = options?.inset ?? defaults.inset
    const ringWidth = options?.ringWidth === 0 ? 0 : this._focusWidth(options?.ringWidth ?? defaults.ringWidth)
    const haloWidth = defaults.haloWidth ? options?.haloWidth ?? defaults.haloWidth : 0
    const haloAlpha = options?.haloAlpha ?? defaults.haloAlpha
    if (!ringWidth && !(haloWidth > 0 && haloAlpha > 0)) return
    const outer = this._snapRect(x, y, w, h)
    const rx = outer.x + inset
    const ry = outer.y + inset
    const rw = Math.max(0, outer.w - inset * 2)
    const rh = Math.max(0, outer.h - inset * 2)
    if (rw <= 0 || rh <= 0) return
    const radius = Math.max(0, Math.min(rounding, rw / 2, rh / 2))

    this._save()
    if (haloWidth > 0 && haloAlpha > 0) {
      c.strokeStyle = this._colorToCSS({ ...color, a: haloAlpha })
      c.lineWidth = haloWidth
      c.beginPath()
      if (radius > 0) c.roundRect(rx, ry, rw, rh, radius)
      else c.rect(rx, ry, rw, rh)
      c.stroke()
    }
    if (ringWidth > 0 && outer.w > ringWidth && outer.h > ringWidth) {
      const strokeInset = ringWidth / 2
      const sx = outer.x + strokeInset
      const sy = outer.y + strokeInset
      const sw = Math.max(0, outer.w - ringWidth)
      const sh = Math.max(0, outer.h - ringWidth)
      const sr = Math.max(0, Math.min(rounding, sw / 2, sh / 2) - strokeInset * 0.5)
      c.strokeStyle = this._colorToCSS({ ...color, a: Math.min(1, Math.max(0.75, color.a)) })
      c.lineWidth = ringWidth
      c.beginPath()
      if (sr > 0) c.roundRect(sx, sy, sw, sh, sr)
      else c.rect(sx, sy, sw, sh)
      c.stroke()
    }
    this._restore()
    this._invalidateState()
  }

  private _focusWidth(width: number): number {
    return resolveFocusWidth(this.ctx, width)
  }

  private _thinStroke(width: number, color: Color, axes: ReturnType<typeof pixelAxes>): number {
    const snapped = this.strokeSpace === 'ui' && width <= 1 ? resolveHairlineWidth(this.ctx, width, axes) : width
    // Preserve coverage of fine separators when promoted to one device pixel.
    this._setStrokeStyle(this._colorToCSS(snapped > width ? { ...color, a: color.a * width / snapped } : color))
    this._setLineWidth(snapped)
    return snapped
  }

  strokeRect(x: number, y: number, w: number, h: number, color: Color, lineWidth = 1, rounding = 0): void {
    if (!Number.isFinite(lineWidth) || lineWidth <= 0) return
    const c = this.ctx
    this._count('strokeRect')
    const axes = pixelAxes(c)
    lineWidth = this._thinStroke(lineWidth, color, axes)
    const rect = snapStrokeRectToPixels(c, x, y, w, h, lineWidth, axes)
    if (rounding > 0) {
      this._save()
      c.beginPath()
      c.roundRect(rect.x, rect.y, rect.w, rect.h, Math.max(0, rounding - lineWidth / 2))
      c.stroke()
      this._restore()
      this._invalidateState()
      return
    }
    c.strokeRect(rect.x, rect.y, rect.w, rect.h)
  }

  strokeRectDashed(
    x: number,
    y: number,
    w: number,
    h: number,
    color: Color,
    lineWidth = 1,
    rounding = 0,
    dash: readonly number[] = [4, 3],
  ): void {
    if (!Number.isFinite(lineWidth) || lineWidth <= 0) return
    const c = this.ctx
    this._count('strokeRect')
    this._save()
    c.strokeStyle = this._colorToCSS(color)
    c.lineWidth = lineWidth
    if (typeof c.setLineDash === 'function') c.setLineDash([...dash])
    const rect = this._snapStrokeRect(x, y, w, h, lineWidth)
    if (rounding > 0) {
      c.beginPath()
      c.roundRect(rect.x, rect.y, rect.w, rect.h, Math.max(0, rounding - lineWidth / 2))
      c.stroke()
    } else {
      c.strokeRect(rect.x, rect.y, rect.w, rect.h)
    }
    if (typeof c.setLineDash === 'function') c.setLineDash([])
    this._restore()
    this._invalidateState()
  }

  fillRectGradient(
    x: number,
    y: number,
    w: number,
    h: number,
    colorTop: Color,
    colorBottom: Color,
    rounding = 0,
  ): void {
    const c = this.ctx
    this._count('fillRect')
    this._save()
    const rect = this._snapRect(x, y, w, h)
    const grad = c.createLinearGradient(rect.x, rect.y, rect.x, rect.y + rect.h)
    grad.addColorStop(0, this._colorToCSS(colorTop))
    grad.addColorStop(1, this._colorToCSS(colorBottom))
    c.fillStyle = grad
    if (rounding > 0) {
      c.beginPath()
      c.roundRect(rect.x, rect.y, rect.w, rect.h, rounding)
      c.fill()
    } else {
      c.fillRect(rect.x, rect.y, rect.w, rect.h)
    }
    this._restore()
    this._invalidateState()
  }

  shadow(x: number, y: number, w: number, h: number, blur: number, color: Color, rounding = 0): void {
    this.outerShadow(x, y, w, h, blur, color, rounding, 0, 2)
  }

  dropShadow(
    x: number,
    y: number,
    w: number,
    h: number,
    blur: number,
    color: Color,
    rounding = 0,
    offsetX = 0,
    offsetY = 0,
  ): void {
    const c = this.ctx
    if (color.a <= 0 || !supportsCanvasShadow(c)) return
    this._count('path')
    const rect = this._snapRect(x, y, w, h)
    this._save()
    const scale = shadowScale(c)
    c.shadowColor = this._colorToCSS(color)
    c.shadowBlur = blur * Math.sqrt(scale.x * scale.y)
    c.shadowOffsetX = offsetX * scale.x
    c.shadowOffsetY = offsetY * scale.y
    c.fillStyle = 'rgba(0,0,0,1)'
    if (rounding > 0) {
      c.beginPath()
      c.roundRect(rect.x, rect.y, rect.w, rect.h, rounding)
      c.fill()
    } else {
      c.fillRect(rect.x, rect.y, rect.w, rect.h)
    }
    this._restore()
    this._invalidateState()
  }

  fillTopRoundedRect(x: number, y: number, w: number, h: number, color: Color, rounding = 0, sheen?: SurfaceSheenOptions): void {
    const c = this.ctx
    this._count('fillRect')
    this._save()
    const rect = this._snapRect(x, y, w, h)
    c.fillStyle = this._colorToCSS(color)
    const overlay = this._surfaceSheen(rect.x, rect.y, rect.w, rect.h, sheen)
    if (rounding > 0) {
      c.beginPath()
      c.roundRect(rect.x, rect.y, rect.w, rect.h, [rounding, rounding, 0, 0])
      c.fill()
      if (overlay) {
        c.fillStyle = overlay
        c.fill()
      }
    } else {
      c.fillRect(rect.x, rect.y, rect.w, rect.h)
      if (overlay) {
        c.fillStyle = overlay
        c.fillRect(rect.x, rect.y, rect.w, rect.h)
      }
    }
    this._restore()
    this._invalidateState()
  }

  private _paintClippedDropShadow(
    x: number,
    y: number,
    w: number,
    h: number,
    blur: number,
    color: Color,
    rounding: number,
    offsetX: number,
    offsetY: number,
    behind: boolean,
  ): void {
    const c = this.ctx
    if (color.a <= 0 || !supportsCanvasShadow(c)) return
    this._count('path')
    const rect = this._snapRect(x, y, w, h)
    if (rect.w <= 0 || rect.h <= 0) return
    this._save()
    const transform = c.getTransform?.() ?? null
    const scale = shadowScale(c, transform)
    const extent = Math.max(blur * 2 + Math.abs(offsetX), blur * 2 + Math.abs(offsetY), 1)
    const hasExteriorClip = typeof c.rect === 'function' && typeof c.clip === 'function'
    if (hasExteriorClip) {
      c.beginPath()
      c.rect(rect.x - extent, rect.y - extent, rect.w + extent * 2, rect.h + extent * 2)
      if (rounding > 0 && typeof c.roundRect === 'function') {
        c.roundRect(rect.x, rect.y, rect.w, rect.h, rounding)
      } else {
        c.rect(rect.x, rect.y, rect.w, rect.h)
      }
      c.clip('evenodd')
    }
    if (behind) {
      c.globalCompositeOperation = 'destination-over'
    }
    const canShiftCaster = hasExteriorClip &&
      transform !== null &&
      Math.abs(transform.b) < 1e-6 &&
      Math.abs(transform.c) < 1e-6 &&
      transform.a > 0 &&
      transform.d > 0
    const casterShiftLogical = canShiftCaster ? Math.ceil(rect.w + extent * 2 + 64) : 0
    const casterShiftDevice = canShiftCaster ? casterShiftLogical * transform.a : 0
    const casterX = rect.x + casterShiftLogical
    c.fillStyle = 'rgba(0,0,0,1)'
    const paintShadowPass = (passBlur: number, passColor: Color, passOx: number, passOy: number): void => {
      c.shadowColor = this._colorToCSS(passColor)
      c.shadowBlur = passBlur * Math.sqrt(scale.x * scale.y)
      c.shadowOffsetX = passOx * scale.x - casterShiftDevice
      c.shadowOffsetY = passOy * scale.y
      if (rounding > 0 && typeof c.roundRect === 'function') {
        c.beginPath()
        c.roundRect(casterX, rect.y, rect.w, rect.h, rounding)
        c.fill()
      } else {
        c.fillRect(casterX, rect.y, rect.w, rect.h)
      }
    }
    this._shadowPasses(blur, color, offsetX, offsetY, paintShadowPass)
    this._restore()
    this._invalidateState()
  }

  private _shadowPasses(blur: number, color: Color, offsetX: number, offsetY: number,
    paintShadowPass: (blur: number, color: Color, dx: number, dy: number) => void): void {
    if (blur >= 8) {
      paintShadowPass(blur, { ...color, a: color.a * 0.72 }, offsetX, offsetY)
      paintShadowPass(
        Math.max(2, Math.min(5, blur * 0.2)),
        { ...color, a: Math.min(1, color.a * 0.45) },
        offsetX * 0.25,
        Math.max(1, Math.min(2, offsetY * 0.25)),
      )
    } else {
      paintShadowPass(blur, color, offsetX, offsetY)
    }
  }

  shadowBehind(
    x: number,
    y: number,
    w: number,
    h: number,
    blur: number,
    color: Color,
    rounding = 0,
    offsetX = 0,
    offsetY = 0,
  ): void {
    this._paintClippedDropShadow(x, y, w, h, blur, color, rounding, offsetX, offsetY, true)
  }

  outerShadow(
    x: number,
    y: number,
    w: number,
    h: number,
    blur: number,
    color: Color,
    rounding = 0,
    offsetX = 0,
    offsetY = 0,
  ): void {
    this._paintClippedDropShadow(x, y, w, h, blur, color, rounding, offsetX, offsetY, false)
  }

  fillText(
    text: string,
    x: number,
    y: number,
    color: Color,
    fontSize: number,
    fontFamily: string,
    align: CanvasTextAlign = 'left',
    baseline: CanvasTextBaseline = 'middle',
    fontWeight?: string | number,
    fontStyle?: 'normal' | 'italic',
  ): void {
    const c = this.ctx
    this._count('fillText')
    this._setFillStyle(this._colorToCSS(color))
    const font = this._fontString(fontSize, fontFamily, fontWeight, fontStyle)
    this._setFont(font)
    this._setTextAlign(align)
    const placement = baseline === 'middle' ? this._opticalPlacement(font, fontSize) : undefined
    this._setTextBaseline(placement?.baseline ?? baseline)
    const pos = snapPointToPixels(c, x, y + (placement?.offset ?? 0))
    c.fillText(text, pos.x, pos.y)
  }

  measureText(text: string, fontSize: number, fontFamily: string, fontWeight?: string | number, fontStyle?: 'normal' | 'italic'): TextMetrics {
    this._count('measureText')
    this._setFont(this._fontString(fontSize, fontFamily, fontWeight, fontStyle))
    return this.ctx.measureText(text)
  }

  /** Sort indicators use the defaults. Expanders and steppers supply their own proportions. */
  chevron(x: number, y: number, direction: 'up' | 'down' | 'right', color: Color,
    half = 3, tip = 1.6, back = 1.4, lineWidth = 1.35): void {
    const ctx = this.ctx
    withCanvasState(ctx, () => {
      ctx.beginPath()
      if (direction === 'right') {
        ctx.moveTo(x - back, y - half)
        ctx.lineTo(x + tip, y)
        ctx.lineTo(x - back, y + half)
      } else {
        const sign = direction === 'up' ? -1 : 1
        ctx.moveTo(x - half, y - sign * back)
        ctx.lineTo(x, y + sign * tip)
        ctx.lineTo(x + half, y - sign * back)
      }
      if (typeof ctx.stroke === 'function') {
        ctx.strokeStyle = this._colorToCSS(color)
        ctx.lineWidth = lineWidth
        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'
        ctx.stroke()
      } else {
        ctx.fillStyle = this._colorToCSS(color)
        ctx.closePath()
        ctx.fill()
      }
    })
  }

  line(x1: number, y1: number, x2: number, y2: number, color: Color, lineWidth = 1): void {
    if (!Number.isFinite(lineWidth) || lineWidth <= 0) return
    const c = this.ctx
    this._count('line')
    const axes = x1 === x2 || y1 === y2 ? pixelAxes(c) : null
    if (axes) lineWidth = this._thinStroke(lineWidth, color, axes)
    else {
      this._setStrokeStyle(this._colorToCSS(color))
      this._setLineWidth(lineWidth)
    }
    const line = createLinePixelSnapper(c, lineWidth, axes)(x1, y1, x2, y2)
    c.beginPath()
    c.moveTo(line.x1, line.y1)
    c.lineTo(line.x2, line.y2)
    c.stroke()
  }

  /** Stroke independent subpaths once. Overlapping coverage is composited as a union. */
  strokeSegments(segments: readonly DrawLineSegment[], color: Color, lineWidth = 1): void {
    if (!segments.length || !Number.isFinite(lineWidth) || lineWidth <= 0) return
    const c = this.ctx
    const axes = pixelAxes(c)
    lineWidth = this._thinStroke(lineWidth, color, axes)
    const snap = createLinePixelSnapper(c, lineWidth, axes)
    c.beginPath()
    let hasSegments = false
    for (const segment of segments) {
      // An ignored moveTo(NaN, ...) would otherwise continue the previous subpath.
      if (!Number.isFinite(segment.x1) || !Number.isFinite(segment.y1)
        || !Number.isFinite(segment.x2) || !Number.isFinite(segment.y2)) continue
      const line = snap(segment.x1, segment.y1, segment.x2, segment.y2)
      hasSegments = true
      this._count('line')
      c.moveTo(line.x1, line.y1)
      c.lineTo(line.x2, line.y2)
    }
    if (hasSegments) c.stroke()
  }

  lineDashed(x1: number, y1: number, x2: number, y2: number, color: Color, lineWidth = 1, dash: readonly number[] = [4, 3]): void {
    if (!Number.isFinite(lineWidth) || lineWidth <= 0) return
    const c = this.ctx
    this._count('line')
    this._save()
    c.strokeStyle = this._colorToCSS(color)
    c.lineWidth = lineWidth
    if (typeof c.setLineDash === 'function') c.setLineDash([...dash])
    const line = this._snapLine(x1, y1, x2, y2, lineWidth)
    c.beginPath()
    c.moveTo(line.x1, line.y1)
    c.lineTo(line.x2, line.y2)
    c.stroke()
    if (typeof c.setLineDash === 'function') c.setLineDash([])
    this._restore()
    this._invalidateState()
  }

  fillPolygon(points: ReadonlyArray<{ x: number; y: number }>, color: Color): void {
    if (points.length < 3) return
    const c = this.ctx
    this._count('path')
    this._setFillStyle(this._colorToCSS(color))
    c.beginPath()
    c.moveTo(points[0]!.x, points[0]!.y)
    for (let i = 1; i < points.length; i++) {
      c.lineTo(points[i]!.x, points[i]!.y)
    }
    c.closePath()
    c.fill()
  }

  strokePolygon(points: ReadonlyArray<{ x: number; y: number }>, color: Color, lineWidth = 1): void {
    if (!Number.isFinite(lineWidth) || lineWidth <= 0) return
    if (points.length < 2) return
    const c = this.ctx
    this._count('path')
    this._setStrokeStyle(this._colorToCSS(color))
    this._setLineWidth(lineWidth)
    c.beginPath()
    c.moveTo(points[0]!.x, points[0]!.y)
    for (let i = 1; i < points.length; i++) {
      c.lineTo(points[i]!.x, points[i]!.y)
    }
    c.closePath()
    c.stroke()
  }

  fillCircle(cx: number, cy: number, r: number, color: Color): void {
    const c = this.ctx
    this._count('path')
    this._setFillStyle(this._colorToCSS(color))
    c.beginPath()
    const center = snapPointToPixels(c, cx, cy)
    c.arc(center.x, center.y, r, 0, Math.PI * 2)
    c.fill()
  }

  strokeCircle(cx: number, cy: number, r: number, color: Color, lineWidth = 1): void {
    if (!Number.isFinite(lineWidth) || lineWidth <= 0) return
    const c = this.ctx
    this._count('path')
    const axes = pixelAxes(c)
    lineWidth = this._thinStroke(lineWidth, color, axes)
    c.beginPath()
    const center = snapPointToPixels(c, cx, cy, axes)
    c.arc(center.x, center.y, r, 0, Math.PI * 2)
    c.stroke()
  }

  drawCheckmark(x: number, y: number, size: number, color: Color, lineWidth = 2): void {
    if (!Number.isFinite(lineWidth) || lineWidth <= 0) return
    const c = this.ctx
    this._count('path')
    this._save()
    c.strokeStyle = this._colorToCSS(color)
    c.lineWidth = lineWidth
    c.lineCap = 'round'
    c.lineJoin = 'round'
    c.beginPath()
    c.moveTo(x + size * 0.15, y + size * 0.5)
    c.lineTo(x + size * 0.4, y + size * 0.75)
    c.lineTo(x + size * 0.85, y + size * 0.25)
    c.stroke()
    this._restore()
    this._invalidateState()
  }

  pushClip(x: number, y: number, w: number, h: number): void {
    const rect = this._snapRect(x, y, w, h)
    this._save()
    this.ctx.beginPath()
    this.ctx.rect(rect.x, rect.y, rect.w, rect.h)
    this.ctx.clip()
  }

  pushRoundedClip(x: number, y: number, w: number, h: number, rounding = 0): void {
    const rect = this._snapRect(x, y, w, h)
    this._save()
    this.ctx.beginPath()
    if (rounding > 0) {
      this.ctx.roundRect(rect.x, rect.y, rect.w, rect.h, rounding)
    } else {
      this.ctx.rect(rect.x, rect.y, rect.w, rect.h)
    }
    this.ctx.clip()
  }

  popClip(): void {
    this._restore()
    this._invalidateState()
  }

  // Canvas is also used by other DrawLists and raw painters. Check the actual
  // value, retaining its browser-normalized form after assignment.
  private _setFillStyle(style: string | CanvasGradient | CanvasPattern): void {
    if (this._fillStyle === style && this.ctx.fillStyle === this._actualFillStyle) return
    this.ctx.fillStyle = style
    this._fillStyle = style
    this._actualFillStyle = this.ctx.fillStyle
    this._count('fillStyleChanges')
  }

  private _setStrokeStyle(style: string | CanvasGradient | CanvasPattern): void {
    if (this._strokeStyle === style && this.ctx.strokeStyle === this._actualStrokeStyle) return
    this.ctx.strokeStyle = style
    this._strokeStyle = style
    this._actualStrokeStyle = this.ctx.strokeStyle
    this._count('strokeStyleChanges')
  }

  private _setFont(font: string): void {
    // Set the cached shorthand directly. This also works after external writes,
    // restore(), reset() or bitmap resize, without intercepting canvas methods.
    if (this.context.browserFontSetter) {
      this.ctx.font = font
      this._count('fontChanges')
      return
    }
    const current = this.ctx.font
    if (current === font) return
    const state = DrawList._contextFonts.get(this.ctx)
    if (state?.requested === font && current === state.actual) return
    this.ctx.font = font
    const actual = this.ctx.font
    if (actual !== font) {
      if (state) {
        state.requested = font
        state.actual = actual
      } else DrawList._contextFonts.set(this.ctx, { requested: font, actual })
    }
    this._count('fontChanges')
  }

  private _setLineWidth(lineWidth: number): void {
    if (this._lineWidth === lineWidth && this.ctx.lineWidth === lineWidth) return
    this.ctx.lineWidth = lineWidth
    this._lineWidth = lineWidth
  }

  private _setTextAlign(align: CanvasTextAlign): void {
    if (this._textAlign === align && this.ctx.textAlign === align) return
    this.ctx.textAlign = align
    this._textAlign = align
  }

  private _setTextBaseline(baseline: CanvasTextBaseline): void {
    if (this._textBaseline === baseline && this.ctx.textBaseline === baseline) return
    this.ctx.textBaseline = baseline
    this._textBaseline = baseline
  }

  private _saveDepth = 0

  /** Unwind only this painter's outstanding saves when a callback aborts the pass. */
  restorePendingSaves(): void {
    while (this._saveDepth > 0) this._restore()
    this._invalidateState()
  }

  private _save(): void {
    this.ctx.save()
    this._saveDepth++
    this._count('save')
  }

  private _restore(): void {
    this.ctx.restore()
    this._saveDepth--
    this._count('restore')
  }

  private _invalidateState(): void {
    this._fillStyle = null
    this._strokeStyle = null
    this._lineWidth = NaN
    this._textAlign = null
    this._textBaseline = null
  }

  private _colorToCSS(color: Color): string {
    const key = `${color.r},${color.g},${color.b},${color.a}`
    let css = DrawList._colorCache.get(key)
    if (!css) {
      css = colorToCSS(color)
      DrawList._colorCache.set(key, css)
    }
    return css
  }

  private _fontString(fontSize: number, fontFamily: string, fontWeight?: string | number, fontStyle?: 'normal' | 'italic'): string {
    const key = textCacheKey(fontSize, fontFamily, fontWeight, fontStyle)
    let font = DrawList._fontCache.get(key)
    if (!font) {
      font = formatCanvasFont(fontSize, fontFamily, fontWeight, fontStyle)
      DrawList._fontCache.set(key, font)
    }
    return font
  }

  private _opticalPlacement(font: string, fontSize: number): OpticalPlacement {
    if (DrawList._opticalRevision !== TextMeasurer.revision) {
      DrawList.clearOpticalCache()
      DrawList._opticalRevision = TextMeasurer.revision
    }
    let cache = DrawList._opticalMiddleCaches.get(this.ctx)
    if (!cache) {
      cache = new BoundedCache<string, OpticalPlacement>(FONT_CACHE_CAPACITY)
      DrawList._opticalMiddleCaches.set(this.ctx, cache)
    }
    const cached = cache.get(font)
    if (cached !== undefined) return cached
    const placement = this._measurePlacement(fontSize)
    cache.set(font, placement)
    return placement
  }

  private _measurePlacement(size: number): OpticalPlacement {
    const middle: OpticalPlacement = { baseline: 'middle', offset: 0 }
    if (!Number.isFinite(size) || size <= 0 || typeof this.ctx.measureText !== 'function') return middle
    this._setTextBaseline('middle')
    const m = this.ctx.measureText('Ag中')
    const a = m?.actualBoundingBoxAscent, d = m?.actualBoundingBoxDescent
    if (!Number.isFinite(a) || !Number.isFinite(d) || !(a > 0 || d > 0)) return middle
    this._setTextBaseline('alphabetic')
    const alpha = this.ctx.measureText('Ag中')
    const top = alpha.actualBoundingBoxAscent, bottom = alpha.actualBoundingBoxDescent
    const distinct = top !== a || bottom !== d
    if (distinct && Number.isFinite(top) && Number.isFinite(bottom) && top > 0 && bottom >= 0 &&
        Number.isFinite(alpha.fontBoundingBoxAscent) && alpha.fontBoundingBoxAscent > 0)
      return { baseline: 'alphabetic', offset: (top - bottom) / 2 }

    // Some adapters only return alphabetic metrics. Subtract their baseline
    // shift when available, otherwise retain the bounded legacy correction.
    let raw = (a - d) / 2
    if (!distinct) {
      const up = m.fontBoundingBoxAscent, down = m.fontBoundingBoxDescent
      if (Number.isFinite(up) && Number.isFinite(down) && (up > 0 || down > 0))
        raw = ((a - d) - (up - down)) / 2
      else if (Math.abs(a - d) > size * 0.4) raw = 0
    }
    middle.offset = Math.max(-size * 0.15, Math.min(size * 0.15, raw))
    return middle
  }

  private _snapRect(x: number, y: number, w: number, h: number) {
    return snapRectToPixels(this.ctx, x, y, w, h)
  }

  private _snapStrokeRect(x: number, y: number, w: number, h: number, lineWidth: number) {
    return snapStrokeRectToPixels(this.ctx, x, y, w, h, lineWidth)
  }

  private _snapLine(x1: number, y1: number, x2: number, y2: number, lineWidth: number) {
    return snapLineToPixels(this.ctx, x1, y1, x2, y2, lineWidth)
  }

  private _count(key: keyof DrawListStats): void {
    if (!DrawList._profileEnabled) return
    DrawList._stats[key]++
  }
}

export function paintTreeExpander(dl: DrawList, x: number, y: number, expanded: boolean, fontSize: number, color: Color): void {
  const half = Math.max(2.6, fontSize * 0.24)
  const depth = Math.max(1.8, half * 0.58)
  dl.chevron(x, y, expanded ? 'down' : 'right', color,
    half, depth, depth * 0.6, 1.4)
}
