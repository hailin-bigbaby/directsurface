import type { Rect } from '../core/render_object'
import { TextMeasurer } from '../core/text_measurer'
import type { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { snapRectToPixels } from '../rendering/pixel_geometry'
import { lensFill, surfaceFinish, paintIndicator } from '../rendering/surface_material'
import { paintSingleLineText } from '../rendering/text_painter'
import { deriveComponentPolicy } from '../theme/component_policy'
import { compositeColor, deriveProgressBarStyle, resolveContrastText } from '../theme/component_styles'
import { colorToCSS, lerpColor, rgba, type Color, type ResolvedTheme } from '../theme/theme'
import { pushSurfaceInnerClip } from './surface_appearance'

export function progressLabelSlot(theme: ResolvedTheme, label = '', family?: string) {
  const s = deriveProgressBarStyle(theme)
  const measured = TextMeasurer.measureWidth(label || '100%', s.labelFontSize, family ?? s.numericFontFamily, s.labelFontWeight)
  return { width: Math.ceil(Math.max(s.labelFontSize * 4, measured)), gap: Math.max(6, theme.itemSpacing) }
}

interface ProgressPaintOptions {
  label?: string
  color?: Color
  phase?: number
  loading?: boolean
  cell?: { text: Color; disabled: boolean }
}

/** One label and track layout for standalone bars, loading dialogs and compact grid cells. */
export function paintProgress(context: PaintContext, dl: DrawList, rect: Rect,
  value: number, options: ProgressPaintOptions = {}): void {
  const { label = '', color, phase = 0, cell } = options
  const s = deriveProgressBarStyle(context.theme)
  const { x } = rect
  let { y, width: w, height: h } = rect
  if (w <= 0 || h <= 0) return
  const policy = deriveComponentPolicy(context.theme)
  const labelFontFamily = label && !cell ? s.fontFamily : s.numericFontFamily
  const labelWeight = s.labelFontWeight
  let displayText = label || (value >= 0 && h >= 14 ? `${Math.round(value * 100)}%` : '')
  const placement = cell ? context.theme.components?.progressLabel ?? 'trailing' : policy.progressLabel
  if (placement === 'trailing' && displayText) {
    const { gap, width: labelW } = progressLabelSlot(context.theme, label, labelFontFamily)
    const slot = label && !cell ? Math.min(labelW, Math.floor(w * 0.45)) : labelW
    const trackW = w - slot - gap
    const hideTrack = trackW < s.fontSize * 2
    // The grid already clips each cell to its visible region.
    if (!cell) dl.pushClip(x, y, w, h)
    paintSingleLineText(dl, { text: displayText, x: x + w, y: y + h / 2, align: 'right',
      maxWidth: hideTrack ? w : slot, fontSize: s.labelFontSize, fontFamily: labelFontFamily,
      fontWeight: labelWeight, color: cell?.text ?? context.theme.textPrimary })
    if (!cell) dl.popClip()
    if (hideTrack) return
    displayText = ''
    w = trackW
    const trackH = Math.min(h, Math.max(6, Math.round(s.fontSize * 0.65)))
    y += (h - trackH) / 2
    h = trackH
  }
  // The row already owns its material. Do not allocate a gradient for each visible cell.
  if (cell && placement === 'trailing') {
    paintIndicator(dl, context.theme, x, y, w, h, value, s.trackBg, s.fillBg, true)
    return
  }
  const r = Math.min(h, w) / 2

  // 轨道背景
  const inset = surfaceFinish(context.theme, 'track', !!cell)
  if (inset) dl.fillAndStrokeRect(x, y, w, h, s.trackBg, undefined, 0, r, inset)
  else dl.fillRect(x, y, w, h, s.trackBg, r)
  pushSurfaceInnerClip(dl, { x, y, width: w, height: h }, r)

  const fillColor = color ?? s.fillBg
  const textOnFill = color && displayText
    ? resolveContrastText(context.theme, fillColor, context.theme.textOnAccent,
      compositeColor(s.trackBg, context.theme.surfacePanel))
    : s.textOnFill

  let activeFillX = x
  let activeFillW = 0
  if (value < 0) {
    const barW = w * 0.35
    const travel = w + barW
    activeFillX = x - barW + phase * travel
    activeFillW = barW
  } else {
    activeFillW = Math.max(0, Math.min(w, w * value))
  }
  // Share identical snapped (determinate) or subpixel (indeterminate) fill geometry between
  // fill rendering and inverted label clipping so rounded edges match pixel-for-pixel at all DPRs.
  const fillRect = value < 0
    ? { x: activeFillX, y, w: activeFillW, h }
    : snapRectToPixels(context.ctx, activeFillX, y, activeFillW, h)
  const activeFillRadius = Math.min(r, fillRect.w / 2, fillRect.h / 2)
  const textClipLeft = x + 2
  const textClipW = Math.max(0, w - 4)
  const centerX = x + w / 2
  const centerY = y + h / 2
  const opaqueFill = fillColor.a >= 0.99

  const paintFillCapsule = (): void => {
    if (fillRect.w <= 0 || fillRect.h <= 0) return
    dl.pushRoundedClip(x, y, w, h, r)
    const ctx = context.ctx
    ctx.save()
    if (options.loading && placement === 'inline' && context.theme.contrastMode !== 'high' &&
        typeof ctx.createLinearGradient === 'function') {
      const gradient = ctx.createLinearGradient(x, y, x, y + h)
      gradient.addColorStop(0, colorToCSS(lerpColor(fillColor, rgba(255, 255, 255), 0.18)))
      gradient.addColorStop(1, colorToCSS(fillColor))
      ctx.fillStyle = gradient
    } else {
      ctx.fillStyle = !color && !cell && policy.indicator === 'lens'
        ? lensFill(ctx, fillRect.y, fillRect.h, fillColor, policy.indicatorTone === 'accent' ? 'progress' : 'indicator')
        : colorToCSS(fillColor)
    }
    ctx.beginPath()
    ctx.roundRect(fillRect.x, fillRect.y, fillRect.w, fillRect.h, activeFillRadius)
    ctx.fill()
    ctx.restore()
    dl.popClip()
  }

  if (displayText && opaqueFill && textClipW > 0) {
    dl.pushClip(textClipLeft, y, textClipW, h)
    dl.fillText(displayText, centerX, centerY, s.text, s.labelFontSize, labelFontFamily, 'center', 'middle', labelWeight)
    dl.popClip()
  }

  paintFillCapsule()

  if (displayText && textClipW > 0) {
    if (!opaqueFill) {
      const trackRect = snapRectToPixels(context.ctx, x, y, w, h)
      const ctx = context.ctx
      const supportsWindingCutout =
        fillRect.w > 0 &&
        fillRect.h > 0 &&
        typeof ctx.moveTo === 'function' &&
        typeof ctx.lineTo === 'function' &&
        typeof ctx.closePath === 'function' &&
        typeof ctx.roundRect === 'function' &&
        typeof ctx.clip === 'function'
      dl.pushClip(textClipLeft, y, textClipW, h)
      if (supportsWindingCutout) {
        // Outer rect strictly encloses fillRect and is wound CCW so CW roundRect always subtracts cleanly
        const outerLeft = Math.min(trackRect.x, fillRect.x) - 1
        const outerTop = Math.min(trackRect.y, fillRect.y) - 1
        const outerRight = Math.max(trackRect.x + trackRect.w, fillRect.x + fillRect.w) + 1
        const outerBottom = Math.max(trackRect.y + trackRect.h, fillRect.y + fillRect.h) + 1
        ctx.save()
        ctx.beginPath()
        ctx.moveTo(outerLeft, outerTop)
        ctx.lineTo(outerLeft, outerBottom)
        ctx.lineTo(outerRight, outerBottom)
        ctx.lineTo(outerRight, outerTop)
        ctx.closePath()
        ctx.roundRect(fillRect.x, fillRect.y, fillRect.w, fillRect.h, activeFillRadius)
        ctx.clip()
        dl.fillText(displayText, centerX, centerY, s.text, s.labelFontSize, labelFontFamily, 'center', 'middle', labelWeight)
        ctx.restore()
      } else {
        dl.fillText(displayText, centerX, centerY, s.text, s.labelFontSize, labelFontFamily, 'center', 'middle', labelWeight)
      }
      dl.popClip()
    }
    if (fillRect.w > 0 && fillRect.h > 0) {
      const ctx = context.ctx
      dl.pushClip(textClipLeft, y, textClipW, h)
      if (typeof ctx.roundRect === 'function' && typeof ctx.clip === 'function') {
        ctx.save()
        ctx.beginPath()
        ctx.roundRect(fillRect.x, fillRect.y, fillRect.w, fillRect.h, activeFillRadius)
        ctx.clip()
        dl.fillText(displayText, centerX, centerY, textOnFill, s.labelFontSize, labelFontFamily, 'center', 'middle', labelWeight)
        ctx.restore()
      } else {
        dl.pushRoundedClip(fillRect.x, fillRect.y, fillRect.w, fillRect.h, activeFillRadius)
        dl.fillText(displayText, centerX, centerY, textOnFill, s.labelFontSize, labelFontFamily, 'center', 'middle', labelWeight)
        dl.popClip()
      }
      dl.popClip()
    }
  }
  dl.popClip()
  if (s.trackBorder.a > 0) {
    dl.strokeRect(x, y, w, h, s.trackBorder, 1, r)
  }
}
