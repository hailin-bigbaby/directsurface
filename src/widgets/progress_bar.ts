import { paintProgress } from './progress_painter'
// ProgressBar: 进度条组件
// 支持确定进度（0-1）、不确定动画（indeterminate）、颜色自定义

import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import type { Color } from '../theme/theme'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { RenderObject } from '../core/render_object'
import type { DisposeFn } from '../core/disposable'
import { deriveProgressBarStyle } from '../theme/component_styles'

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
    paintProgress(context, new DrawList(context), { ...offset, ...this.size }, this.value,
      { label: this.label, color: this.color, phase: this._animOffset })
  }

  dispose(): void {
    this._animDisposer?.()
    this._animDisposer = undefined
    super.dispose()
  }
}
