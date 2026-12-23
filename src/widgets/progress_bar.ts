import { pushSurfaceInnerClip } from './surface_appearance'
// ProgressBar: 进度条组件
// 支持确定进度（0-1）、不确定动画（indeterminate）、颜色自定义

import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import { snapRectToPixels } from '../rendering/pixel_geometry'
import { colorToCSS, type Color } from '../theme/theme'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { RenderObject } from '../core/render_object'
import type { DisposeFn } from '../core/disposable'
import { compositeColor, deriveProgressBarStyle, resolveContrastText } from '../theme/component_styles'

export interface RenderProgressBarOptions extends RenderBoxOptions {
  value?: number
  label?: string
  color?: Color
}

export class RenderProgressBar extends RenderBox {
  static override debugTypeName = 'RenderProgressBar'
  private _value: number          // 0.0 ~ 1.0，-1 表示 indeterminate
  label: string
  color?: Color          // 自定义进度颜色，不设则用 sliderGrab
  private _usesThemeHeight: boolean

  override get height(): number { return super.height ?? deriveProgressBarStyle(ImGuiDarkTheme).height }
  override set height(value: number) { super.height = value }

  private _animOffset = 0
  private _animDisposer?: DisposeFn

  constructor(opts: RenderProgressBarOptions) {
    super({ ...opts, height: opts.height ?? deriveProgressBarStyle(ImGuiDarkTheme).height })
    this._value = 0
    this.label = opts.label ?? ''
    this.color = opts.color
    this._usesThemeHeight = opts.height === undefined
    this.value = opts.value ?? 0
  }

  get value(): number { return this._value }
  set value(value: number) {
    if (value < 0) {
      this.startIndeterminate()
      return
    }
    this.stopIndeterminate(Math.max(0, Math.min(1, value)))
  }

  setValue(value: number): void {
    this.value = value
  }

  // 启动不确定动画
  startIndeterminate(): void {
    if (this._value === -1 && this._animDisposer) return
    this._value = -1
    this.markNeedsPaint()
    if (this._animDisposer) return
    this._animOffset = 0
    this._animDisposer = this.registerAnimation(elapsed => {
      this._animOffset = (elapsed % 800) / 800
      this.markNeedsPaint()
    })
  }

  stopIndeterminate(finalValue = 0): void {
    const clampedValue = Math.max(0, Math.min(1, finalValue))
    this._value = clampedValue
    if (this._animDisposer) {
      this._animDisposer()
      this._animDisposer = undefined
    }
    this.markNeedsPaint()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const s = deriveProgressBarStyle(context.theme)
    if (this._usesThemeHeight) this.setHeightDuringLayout(s.height)
    this.size = {
      width: constraints.maxWidth === Infinity ? 200 : constraints.maxWidth,
      height: this.height ?? s.height,
    }
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const s = deriveProgressBarStyle(context.theme)
    const dl = new DrawList(context)
    const { x, y } = offset
    const { width: w, height: h } = this.size
    const r = h / 2  // 圆角 = 高度一半（胶囊形）

    // 轨道背景
    dl.fillRect(x, y, w, h, s.trackBg, r)
    pushSurfaceInnerClip(dl, { x, y, width: w, height: h }, r)

    const fillColor = this.color ?? s.fillBg
    const effectiveTrackBg = compositeColor(s.trackBg, context.theme.surfacePanel)
    const textOnFill = this.color
      ? resolveContrastText(context.theme, fillColor, context.theme.textOnAccent, effectiveTrackBg)
      : s.textOnFill
    const displayText = this.label || (this.value >= 0 ? `${Math.round(this.value * 100)}%` : '')
    const labelFontFamily = this.label ? s.fontFamily : s.numericFontFamily
    const labelWeight = s.labelFontWeight

    const trackRect = snapRectToPixels(context.ctx, x, y, w, h)
    let activeFillX = x
    let activeFillW = 0
    if (this.value < 0) {
      const barW = w * 0.35
      const travel = w + barW
      activeFillX = x - barW + this._animOffset * travel
      activeFillW = barW
    } else {
      activeFillW = Math.max(0, Math.min(w, w * this.value))
    }
    // Share identical snapped (determinate) or subpixel (indeterminate) fill geometry between
    // fill rendering and inverted label clipping so rounded edges match pixel-for-pixel at all DPRs.
    const fillRect = this.value < 0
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
      ctx.fillStyle = colorToCSS(fillColor)
      ctx.beginPath()
      ctx.roundRect(fillRect.x, fillRect.y, fillRect.w, fillRect.h, activeFillRadius)
      ctx.fill()
      ctx.restore()
      dl.popClip()
    }

    if (displayText && opaqueFill && textClipW > 0) {
      // Paint unfilled label before opaque fill so the rounded fill covers it with exact pixel parity on all DPRs.
      dl.pushClip(textClipLeft, y, textClipW, h)
      dl.fillText(displayText, centerX, centerY, s.text, s.labelFontSize, labelFontFamily, 'center', 'middle', labelWeight)
      dl.popClip()
    }

    paintFillCapsule()

    if (displayText && textClipW > 0) {
      if (!opaqueFill) {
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
          // under default nonzero winding on Canvas 2D.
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

  dispose(): void {
    this._animDisposer?.()
    this._animDisposer = undefined
    super.dispose()
  }
}
