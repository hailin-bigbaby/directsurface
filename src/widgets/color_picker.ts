import { paintFocusOutline } from '../rendering/focus_ring'
import { isImeCompositionKey } from '../core/keyboard_event'
import { colorPickerLayout } from './color_picker_layout'
import { colorToHex, parseHexColor } from '../rendering/paint_color'
import { pointInRect } from '../core/geometry'
import type { RenderBoxOptions } from '../layout/render_box'
// ColorPicker: 颜色选择器
// 架构：触发器（RenderColorPicker）+ 独立弹出层（ColorPickerPopup，interceptor 模式）
// 通过 popup anchor 引用按需解析位置，窗口移动时弹出层跟随
// 拖拽为实时预览，点击"确认"才提交颜色，"取消"恢复原色

import { DrawList, prepareCircleShadow } from '../rendering/draw_list'
import { paintSingleLineText } from '../rendering/text_painter'
import { paintFormFieldShell } from './form_field_shell'
import { rgba, type ResolvedTheme, type Color } from '../theme/theme'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import { RenderObject } from '../core/render_object'
import { runCleanupSteps, type DisposeFn } from '../core/disposable'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton, type PointerEvent as PopupPointerEvent, type WheelPointerEvent } from '../gestures/hit_test'
import { PopupManager, type Popup, type PopupContext } from '../core/popup_manager'
import { PopupRenderNode } from '../core/popup_render_surface'
import { TextMeasurer } from '../core/text_measurer'
import { PopupSurfaceShell } from '../core/popup_shell'
import { FocusManager } from '../core/focus_manager'
import {
  GET_POPUP_ANCHOR_RECT,
  type PopupAnchor,
  type PopupAnchorTarget,
  resolvePopupAnchorTarget,
  resolvePopupAnchorRect,
} from '../core/popup_anchor'
import {
  deriveColorPickerStyle,
  deriveTextInputStyle,
  resolveBgColor,
  resolveContrastText,
  type ColorPickerStyleTokens,
  type TextInputStyleTokens,
} from '../theme/component_styles'
import { drawPopupPanel, paintPickerFooterButtons } from '../rendering/popup_painter'
import { FocusableControl, type ControlInteractionSnapshot } from './focusable_control'
import { formFieldPaintContext, type FormFieldStatus } from './form_field_shell'
import { paintTriggerFieldShell, triggerPaintBounds } from './trigger_field_shell'
import {
  ValueEditorEventEmitter,
  type ValueEditor,
  type ValueEditorValueChangeListener,
} from './value_editor'

// ---- HSV 工具函数 ----

interface HSV { h: number; s: number; v: number; a: number }

// Called inside the swatch/track clip. Keep cells square at every aspect ratio.
function paintTransparency(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  if (w <= 0 || h <= 0) return
  const cell = h / 2
  ctx.fillStyle = '#fff'
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = '#aaa'
  for (let column = 0; column < Math.ceil(w / cell); column++) {
    ctx.fillRect(x + column * cell, y + (column % 2) * cell, cell, cell)
  }
}

function sameColor(left: Color, right: Color): boolean {
  return left.r === right.r &&
    left.g === right.g &&
    left.b === right.b &&
    left.a === right.a
}

function hsvToRgb(h: number, s: number, v: number): { r: number; g: number; b: number } {
  const i = Math.floor(h / 60) % 6
  const f = h / 60 - Math.floor(h / 60)
  const p = v * (1 - s)
  const q = v * (1 - f * s)
  const tt = v * (1 - (1 - f) * s)
  const lut: [number, number, number][] = [
    [v, tt, p], [q, v, p], [p, v, tt],
    [p, q, v], [tt, p, v], [v, p, q],
  ]
  const rgb = lut[i]!
  return { r: Math.round(rgb[0] * 255), g: Math.round(rgb[1] * 255), b: Math.round(rgb[2] * 255) }
}

// The hue rail is independent of theme, selection, DPI and the drawing context.
const hueStops = ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff0000'] as const

function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b)
  const d = max - min
  let h = 0
  if (d !== 0) {
    if (max === r) h = ((g - b) / d + 6) % 6
    else if (max === g) h = (b - r) / d + 2
    else h = (r - g) / d + 4
    h *= 60
  }
  return { h, s: max === 0 ? 0 : d / max, v: max }
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value))
}

function clampHue(value: number): number {
  const normalized = value % 360
  return normalized < 0 ? normalized + 360 : normalized
}

// ---- ColorPickerPopup ----

type DragTarget = 'sv' | 'hue' | 'alpha' | null
type FocusZone = 'sv' | 'hue' | 'alpha' | 'hex'

export class ColorPickerPopup extends PopupSurfaceShell implements Popup {
  private _hsv: HSV = { h: 0, s: 1, v: 1, a: 1 }
  private _originalHsv: HSV = { h: 0, s: 1, v: 1, a: 1 }  // 取消时恢复
  private _anchor?: PopupAnchor
  private _dragging: DragTarget = null
  private _hoveredBtn: 'ok' | 'cancel' | 'clear' | null = null
  private _focusZone: FocusZone = 'sv'
  private _hexValue = '#FFFFFFFF'
  private _hexCursor = 1
  private _selectHex = false

  private _onConfirm?: (color: Color) => boolean | void
  private _onCancel?: () => void
  private _onClear?: () => boolean | void
  private _onTab?: (direction: 1 | -1) => void
  private _onClose?: () => void
  private _clearable = false
  constructor() {
    super()
    this.setPopupSurfaceRoot(new PopupRenderNode({
      paint: (_node, context, offset) => this._paintSurface(context, offset),
      onPointerDown: (_node, event) => this._handleSurfacePointerDown(event),
      onPointerMove: (_node, event) => this._handleSurfacePointerMove(event),
      onPointerLeave: (_node, event) => this._handleSurfaceHoverExit(event),
      onPointerUp: (_node, event) => this._handleSurfacePointerUp(event),
      onPointerCancel: (_node, event) => this._handleSurfaceSequenceCancel(event),
    }))
    this.setPopupSurfaceSync((root, popupContext) => {
      const rect = this._popupRect(popupContext)
      root.offset = { x: rect.x, y: rect.y }
      root.layout({
        minWidth: rect.w,
        maxWidth: rect.w,
        minHeight: rect.h,
        maxHeight: rect.h,
      }, false, { theme: popupContext.theme })
    })
  }

  debugState(): {
    focusZone: FocusZone
    hexValue: string
    hexCursor: number
    color: Color
  } {
    return {
      focusZone: this._focusZone,
      hexValue: this._hexValue,
      hexCursor: this._hexCursor,
      color: this._currentColor(),
    }
  }

  open(opts: {
    color: Color
    anchor: PopupAnchor
    onConfirm: (color: Color) => boolean | void
    onCancel: () => void
    clearable?: boolean
    onClear?: () => boolean | void
    onTab?: (direction: 1 | -1) => void
    onClose: () => void
  }): void {
    if (this.popupOpen) this.close()
    const previousFocus = FocusManager.instance.current
    const { r, g, b } = opts.color
    const hsv = rgbToHsv(r, g, b)
    this._hsv = { ...hsv, a: opts.color.a }
    this._originalHsv = { ...this._hsv }
    this._anchor = opts.anchor
    this._onConfirm = opts.onConfirm
    this._onCancel = opts.onCancel
    this._clearable = opts.clearable ?? false
    this._onClear = opts.onClear
    this._onTab = opts.onTab
    this._onClose = opts.onClose
    this._dragging = null
    this._hoveredBtn = null
    this._focusZone = 'sv'
    this._hexCursor = 1
    this._syncHexInput()
    this.resetPopupSurface()
    this.openPopup({ owner: resolvePopupAnchorTarget(opts.anchor) })
    if (previousFocus) FocusManager.instance.setFocus(previousFocus)
  }

  private _confirm(tabDirection?: 1 | -1): boolean {
    if (this._hexValue.length !== 9) {
      this._setFocusZone('hex')
      this.requestPopupPaint()
      return false
    }
    if (this._onConfirm?.(this._currentColor()) === false) {
      this.requestPopupPaint()
      return false
    }
    const onTab = this._onTab
    this.close()
    if (tabDirection && onTab) onTab(tabDirection)
    return true
  }

  private _cancel(): void {
    this._onCancel?.()
    this.close()
  }

  private _clear(): boolean {
    if (!this._clearable || this._onClear?.() === false) {
      this.requestPopupPaint()
      return false
    }
    this.close()
    return true
  }

  onEscape(e: KeyboardEvent): boolean {
    if (!this.visible || isImeCompositionKey(e)) return false
    e.preventDefault()
    this._cancel()
    return true
  }

  onKeyDown(e: KeyboardEvent): boolean {
    if (!this.visible || isImeCompositionKey(e)) return false
    if (e.key === 'Tab') {
      if (this._onTab) {
        e.preventDefault()
        e.stopPropagation()
        this._confirm(e.shiftKey ? -1 : 1)
        return true
      }
      e.preventDefault()
      this._stepFocus(e.shiftKey ? -1 : 1)
      return true
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      this._confirm()
      return true
    }
    if (this._focusZone === 'hex') {
      const handled = this._handleHexKey(e)
      if (handled) return true
    }
    if (e.key.startsWith('Arrow')) {
      e.preventDefault()
      this._adjustFocusedControl(e.key)
      return true
    }
    return false
  }

  private _currentColor(): Color {
    const { r, g, b } = hsvToRgb(this._hsv.h, this._hsv.s, this._hsv.v)
    return { r, g, b, a: this._hsv.a }
  }

  private _syncHexInput(): void {
    this._selectHex = false
    this._hexValue = colorToHex(this._currentColor(), true).toUpperCase()
    this._hexCursor = Math.max(1, Math.min(this._hexCursor, this._hexValue.length - 1))
  }

  private _applyColor(color: Color): void {
    const hsv = rgbToHsv(color.r, color.g, color.b)
    this._hsv = { ...hsv, a: clamp01(color.a) }
    this._syncHexInput()
  }

  private _setFocusZone(zone: FocusZone): void {
    if (this._focusZone === zone) return
    this._focusZone = zone
    PopupManager.instance.requestPaint()
  }

  private _stepFocus(delta: 1 | -1): void {
    const zones: FocusZone[] = ['sv', 'hue', 'alpha', 'hex']
    const currentIndex = zones.indexOf(this._focusZone)
    const nextIndex = (currentIndex + delta + zones.length) % zones.length
    this._selectHex = false
    this._focusZone = zones[nextIndex]!
    PopupManager.instance.requestPaint()
  }

  private _adjustFocusedControl(key: string): void {
    if (this._focusZone === 'sv') {
      const nextS = this._hsv.s + (key === 'ArrowLeft' ? -0.02 : key === 'ArrowRight' ? 0.02 : 0)
      const nextV = this._hsv.v + (key === 'ArrowUp' ? 0.02 : key === 'ArrowDown' ? -0.02 : 0)
      this._hsv = {
        ...this._hsv,
        s: clamp01(nextS),
        v: clamp01(nextV),
      }
    } else if (this._focusZone === 'hue') {
      const delta = key === 'ArrowLeft' || key === 'ArrowDown' ? -2 : 2
      this._hsv = { ...this._hsv, h: clampHue(this._hsv.h + delta) }
    } else if (this._focusZone === 'alpha') {
      const delta = key === 'ArrowLeft' || key === 'ArrowDown' ? -0.02 : 0.02
      this._hsv = { ...this._hsv, a: clamp01(this._hsv.a + delta) }
    }
    this._syncHexInput()
    PopupManager.instance.requestPaint()
  }

  private _handleHexKey(e: KeyboardEvent): boolean {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      this._selectHex = true
      this.requestPopupPaint()
      return true
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return false
    const digit = /^[0-9a-fA-F]$/.test(e.key)
    const erase = e.key === 'Backspace' || e.key === 'Delete'
    if (e.key === '#' || (this._selectHex && (digit || erase))) {
      this._hexValue = '#'
      this._hexCursor = 1
    }
    this._selectHex = false
    if (this._hexValue.length < 9) {
      if (digit || erase || e.key === '#') {
        e.preventDefault()
        const pos = this._hexCursor
        if (digit) {
          this._hexValue = this._hexValue.slice(0, pos) + e.key.toUpperCase() + this._hexValue.slice(pos)
          this._hexCursor = Math.min(8, pos + 1)
          if (this._hexValue.length === 9) this._applyColor(parseHexColor(this._hexValue)!)
        } else if (erase) {
          const at = e.key === 'Backspace' ? pos - 1 : pos
          if (at >= 1) {
            this._hexValue = this._hexValue.slice(0, at) + this._hexValue.slice(at + 1)
            this._hexCursor = at
          }
        }
        this.requestPopupPaint()
        return true
      }
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); return true }
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault()
      this._hexCursor = Math.max(1, this._hexCursor - 1)
      PopupManager.instance.requestPaint()
      return true
    }
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      this._hexCursor = Math.min(8, this._hexValue.length, this._hexCursor + 1)
      PopupManager.instance.requestPaint()
      return true
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      this._stepHexDigit(1)
      return true
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      this._stepHexDigit(-1)
      return true
    }
    if (e.key === 'Home') {
      e.preventDefault()
      this._hexCursor = 1
      PopupManager.instance.requestPaint()
      return true
    }
    if (e.key === 'End') {
      e.preventDefault()
      this._hexCursor = Math.min(8, this._hexValue.length)
      PopupManager.instance.requestPaint()
      return true
    }
    if (e.key === 'Backspace') {
      e.preventDefault()
      this._hexCursor = Math.max(1, this._hexCursor - 1)
      this._replaceHexDigit('0')
      return true
    }
    if (e.key === 'Delete') {
      e.preventDefault()
      this._replaceHexDigit('0')
      return true
    }
    if (/^[0-9a-fA-F]$/.test(e.key)) {
      e.preventDefault()
      this._replaceHexDigit(e.key.toUpperCase(), true)
      return true
    }
    return false
  }

  private _stepHexDigit(delta: 1 | -1): void {
    const digits = '0123456789ABCDEF'
    const current = this._hexValue[this._hexCursor] ?? '0'
    const currentIndex = Math.max(0, digits.indexOf(current))
    const nextIndex = (currentIndex + delta + digits.length) % digits.length
    this._replaceHexDigit(digits[nextIndex]!)
  }

  private _replaceHexDigit(digit: string, advance = false): void {
    const index = Math.max(1, Math.min(8, this._hexCursor))
    const nextChars = this._hexValue.split('')
    nextChars[index] = digit
    const parsed = parseHexColor(nextChars.join(''))
    if (!parsed) return
    this._applyColor(parsed)
    if (advance) this._hexCursor = Math.min(8, index + 1)
    else this._hexCursor = index
    PopupManager.instance.requestPaint()
  }

  private _layout(context: PopupContext = PopupManager.instance.context) {
    return colorPickerLayout(context, resolvePopupAnchorRect(this._anchor), this._clearable)
  }

  private _popupRect(context: PopupContext = PopupManager.instance.context) {
    const { popX: x, popY: y, popW: w, popH: h } = this._layout(context)
    return { x, y, w, h }
  }

  private _btnRects(context: PopupContext = PopupManager.instance.context) {
    return this._layout(context).buttons
  }

  // ---- Interceptor 接口 ----

  private _handleSurfacePointerDown(event: PopupPointerEvent, popupContext: PopupContext = PopupManager.instance.context): void {
    const point = event.position
    // 检查按钮
    const layout = this._layout(popupContext)
    const { buttons: btns, hex } = layout
    if (pointInRect(point, btns.ok)) { this._confirm(); return }
    if (pointInRect(point, btns.cancel)) { this._cancel(); return }
    if (btns.clear && pointInRect(point, btns.clear)) { this._clear(); return }

    if (pointInRect(point, hex)) {
      this._setFocusZone('hex')
      this._selectHex = false
      this._hexCursor = this._hexCursorAt(point, layout)
      PopupManager.instance.requestPaint()
      return
    }

    // 拖拽色板/条
    this._dragging = this._targetAt(point, layout)
    if (this._dragging) {
      this._setFocusZone(this._dragging)
      this._applyDrag(point, popupContext, layout)
    }
  }

  private _handleSurfacePointerMove(event: PopupPointerEvent, popupContext: PopupContext = PopupManager.instance.context): void {
    const point = event.position
    if (this._dragging) {
      this._applyDrag(point, popupContext)
      return
    }
    // hover 按钮
    const btns = this._btnRects(popupContext)
    const prev = this._hoveredBtn
    if (pointInRect(point, btns.ok)) this._hoveredBtn = 'ok'
    else if (pointInRect(point, btns.cancel)) this._hoveredBtn = 'cancel'
    else if (btns.clear && pointInRect(point, btns.clear)) this._hoveredBtn = 'clear'
    else this._hoveredBtn = null
    if (this._hoveredBtn !== prev) PopupManager.instance.requestPaint()
  }

  private _handleSurfacePointerUp(_event: PopupPointerEvent): void {
    this._dragging = null
  }

  private _handleSurfaceHoverExit(_event: PopupPointerEvent): void {
    if (this._hoveredBtn === null) return
    this._hoveredBtn = null
    PopupManager.instance.requestPaint()
  }

  private _handleSurfaceSequenceCancel(_event: PopupPointerEvent): void {
    const hadDragging = this._dragging !== null
    const hadHover = this._hoveredBtn !== null
    this._dragging = null
    this._hoveredBtn = null
    if (hadDragging || hadHover) PopupManager.instance.requestPaint()
  }

  onOutsidePointerDown(_event: PopupPointerEvent): boolean {
    if (!this.visible) return false
    if (this._hitAnchor(_event.position)) {
      this._cancel()
      return true
    }
    this._cancel()
    return false
  }

  onWheel(_event: WheelPointerEvent): boolean {
    return true
  }

  private _anchorRect(): { x: number; y: number; w: number; h: number } {
    const anchorRect = resolvePopupAnchorRect(this._anchor)
    return { x: anchorRect.x, y: anchorRect.y, w: anchorRect.w, h: anchorRect.h }
  }

  private _hitAnchor(point: Offset): boolean {
    const rect = this._anchorRect()
    return point.x >= rect.x && point.x <= rect.x + rect.w &&
      point.y >= rect.y && point.y <= rect.y + rect.h
  }

  private _targetAt(point: Offset, layout = this._layout()): DragTarget {
    const { style, svX, svY, hueY, alphaY, svSize, svHeight } = layout
    const barH = style.barHeight

    if (point.x >= svX && point.x <= svX + svSize &&
        point.y >= svY && point.y <= svY + svHeight) return 'sv'

    if (point.y >= hueY && point.y <= hueY + barH &&
        point.x >= svX && point.x <= svX + svSize) return 'hue'

    if (point.y >= alphaY && point.y <= alphaY + barH &&
        point.x >= svX && point.x <= svX + svSize) return 'alpha'

    return null
  }

  private _hexCursorAt(point: Offset, { hex, inputStyle }: ReturnType<typeof colorPickerLayout>): number {
    const x = point.x - hex.x - inputStyle.padding
    for (let i = 1; i < this._hexValue.length; i++) {
      if (x < this._hexAdvance(i + 1, inputStyle)) return i
    }
    return Math.min(8, this._hexValue.length)
  }

  private _hexAdvance(index: number, input: TextInputStyleTokens): number {
    return TextMeasurer.measureWidth(this._hexValue.slice(0, index), input.fontSize, input.fontFamily)
  }

  private _applyDrag(point: Offset, popupContext: PopupContext = PopupManager.instance.context, layout = this._layout(popupContext)): void {
    const { svX, svY, svSize, svHeight } = layout

    if (this._dragging === 'sv') {
      const s = clamp01((point.x - svX) / svSize)
      const v = clamp01(1 - (point.y - svY) / svHeight)
      this._hsv = { ...this._hsv, s, v }
    } else if (this._dragging === 'hue') {
      const h = clamp01((point.x - svX) / svSize) * 360
      this._hsv = { ...this._hsv, h }
    } else if (this._dragging === 'alpha') {
      const a = clamp01((point.x - svX) / svSize)
      this._hsv = { ...this._hsv, a }
    }
    this._syncHexInput()
    PopupManager.instance.requestPaint()
  }

  // ---- 绘制 ----

  protected override onPopupClose(): void {
    super.onPopupClose()
    this._dragging = null
    this._hoveredBtn = null
    this._onClose?.()
  }

  private _paintSurface(context: PaintContext, offset: Offset): void {
    const popupContext = PopupManager.instance.context
    const layout = this._layout(popupContext)
    const { style: s, popupStyle, inputStyle, svX, svY, svSize, svHeight, hueY, alphaY, previewY,
      detailX, detailW, split, hex: hexRect, buttons: btns } = layout
    const r = { x: offset.x, y: offset.y, w: layout.popW, h: layout.popH }
    const barH = s.barHeight
    const ctx = context.ctx
    const dl = new DrawList(context)
    const focusBorder = resolveBgColor(inputStyle.inputBorder, 'focused')

    drawPopupPanel(dl, r.x, r.y, r.w, r.h, popupStyle)

    // ---- SV 方块 ----
    const { r: hr, g: hg, b: hb } = hsvToRgb(this._hsv.h, 1, 1)
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(svX, svY, svSize, svHeight, s.borderRadius)
    ctx.clip()
    ctx.fillStyle = `rgb(${hr},${hg},${hb})`
    ctx.fillRect(svX, svY, svSize, svHeight)
    const gradW = ctx.createLinearGradient(svX, svY, svX + svSize, svY)
    gradW.addColorStop(0, 'rgba(255,255,255,1)')
    gradW.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradW
    ctx.fillRect(svX, svY, svSize, svHeight)
    const gradB = ctx.createLinearGradient(svX, svY, svX, svY + svHeight)
    gradB.addColorStop(0, 'rgba(0,0,0,0)')
    gradB.addColorStop(1, 'rgba(0,0,0,1)')
    ctx.fillStyle = gradB
    ctx.fillRect(svX, svY, svSize, svHeight)
    ctx.restore()
    dl.strokeRect(svX, svY, svSize, svHeight, context.theme.borderSubtle, 1, s.borderRadius)

    // SV 光标
    const cursorX = svX + this._hsv.s * svSize
    const cursorY = svY + (1 - this._hsv.v) * svHeight
    const cursorR = s.fontSize * 0.4
    ctx.save()
    if (context.theme.contrastMode !== 'high') prepareCircleShadow(ctx, cursorX, cursorY, cursorR, rgba(0, 0, 0, 0.45), 3)
    ctx.strokeStyle = 'rgba(0,0,0,0.45)'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.arc(cursorX, cursorY, cursorR, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = '#fff'
    ctx.lineWidth = 1.75
    ctx.beginPath()
    ctx.arc(cursorX, cursorY, cursorR, 0, Math.PI * 2)
    ctx.stroke()
    ctx.restore()
    if (this._focusZone === 'sv') {
      paintFocusOutline(dl, context.theme, svX - 1, svY - 1, svSize + 2, svHeight + 2, focusBorder, s.borderRadius)
    }

    // ---- 色相条 ----
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(svX, hueY, svSize, barH, barH / 2)
    ctx.clip()
    const hueGrad = ctx.createLinearGradient(svX, hueY, svX + svSize, hueY)
    for (let i = 0; i < hueStops.length; i++) hueGrad.addColorStop(i / 6, hueStops[i]!)
    ctx.fillStyle = hueGrad
    ctx.fillRect(svX, hueY, svSize, barH)
    ctx.restore()
    this._paintBarThumb(ctx, s, svX + (this._hsv.h / 360) * svSize, hueY + barH / 2, context.theme)
    if (this._focusZone === 'hue') {
      paintFocusOutline(dl, context.theme, svX - 1, hueY - 1, svSize + 2, barH + 2, focusBorder, barH / 2)
    }

    // ---- 透明度条 ----
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(svX, alphaY, svSize, barH, barH / 2)
    ctx.clip()
    paintTransparency(ctx, svX, alphaY, svSize, barH)
    const color = this._currentColor()
    const { r: cr, g: cg, b: cb } = color
    const alphaGrad = ctx.createLinearGradient(svX, alphaY, svX + svSize, alphaY)
    alphaGrad.addColorStop(0, `rgba(${cr},${cg},${cb},0)`)
    alphaGrad.addColorStop(1, `rgba(${cr},${cg},${cb},1)`)
    ctx.fillStyle = alphaGrad
    ctx.fillRect(svX, alphaY, svSize, barH)
    ctx.restore()
    this._paintBarThumb(ctx, s, svX + this._hsv.a * svSize, alphaY + barH / 2, context.theme)
    if (this._focusZone === 'alpha') {
      paintFocusOutline(dl, context.theme, svX - 1, alphaY - 1, svSize + 2, barH + 2, focusBorder, barH / 2)
    }

    // ---- 预览行：原色 + 新色 ----
    const previewH = layout.previewHeight
    const original = this._originalHsv
    const origColor = { ...hsvToRgb(original.h, original.s, original.v), a: original.a }
    if (split) dl.line(detailX - layout.pad, svY, detailX - layout.pad, layout.btnY - layout.gap, context.theme.borderSubtle, 1)
    const external = detailW >= s.fontSize * 8
    const labelW = external ? Math.ceil(s.fontSize * 2.5) : 0
    const swatchGap = Math.min(2, layout.gap)
    const previewW = split ? detailW - labelW
      : Math.max(1, (detailW - 2 * labelW - swatchGap) / 2)
    for (const index of [0, 1] as const) {
      const swatch = index ? color : origColor
      const x = detailX + labelW + (split ? 0 : index * (previewW + swatchGap))
      const y = previewY + (split ? index * (previewH + layout.gap) : 0)
      this._paintSwatch(ctx, dl, x, y, previewW, previewH, swatch, s)
      const ink = external ? s.text : resolveContrastText(context.theme, swatch, rgba(255, 255, 255), popupStyle.bgColor)
      const right = !split && index === 1
      dl.fillText(index ? '当前' : '原色', external ? (right ? detailX + detailW : detailX) : x + previewW / 2,
        y + previewH / 2, ink, s.previewLabelFontSize, s.fontFamily, external ? (right ? 'right' : 'left') : 'center', 'middle', 500)
    }

    const incomplete = this._hexValue.length !== 9
    if (hexRect.x > detailX) dl.fillText('HEX', detailX, hexRect.y + hexRect.h / 2, s.text,
      s.previewLabelFontSize, s.fontFamily, 'left', 'middle')
    paintFormFieldShell(context, { x: hexRect.x, y: hexRect.y }, hexRect.w, hexRect.h, {
      focused: this._focusZone === 'hex',
      status: incomplete ? 'error' : 'default',
    })
    dl.pushClip(hexRect.x + 1, hexRect.y + 1, Math.max(0, hexRect.w - 2), hexRect.h - 2)
    if (this._selectHex && this._focusZone === 'hex') {
      dl.fillRect(hexRect.x + inputStyle.padding, hexRect.y + 4,
        this._hexAdvance(this._hexValue.length, inputStyle), hexRect.h - 8, inputStyle.selectionBg, 3)
    }
    dl.fillText(
      this._hexValue,
      hexRect.x + inputStyle.padding,
      hexRect.y + hexRect.h / 2,
      inputStyle.text,
      inputStyle.fontSize,
      inputStyle.fontFamily,
      'left',
      'middle',
    )
    if (this._focusZone === 'hex' && !this._selectHex) {
      const cursorX = hexRect.x + inputStyle.padding + this._hexAdvance(this._hexCursor, inputStyle)
      dl.line(cursorX, hexRect.y + 4, cursorX, hexRect.y + hexRect.h - 4, focusBorder, 1.5)
    }

    dl.popClip()
    if (incomplete) {
      const room = btns.clear?.x ?? btns.cancel.x
      const width = room - svX - layout.gap
      if (width > s.fontSize) paintSingleLineText(dl, {
        text: width >= s.fontSize * 5.1 ? '颜色值不完整' : '需8位', x: svX,
        y: layout.btnY + btns.ok.h / 2, maxWidth: width, color: inputStyle.errorBorder,
        fontSize: s.previewLabelFontSize, fontFamily: s.fontFamily })
    }

    // ---- 确认/取消按钮 ----
    paintPickerFooterButtons(dl, context.theme,
      { x: r.x, y: layout.btnY, width: r.w, height: btns.ok.h },
      { padding: layout.pad, separator: context.theme.borderSubtle, footerButtonBg: s.cancelButtonBg,
        borderRadius: s.borderRadius, fontSize: s.fontSize, fontFamily: s.fontFamily, text: s.text,
        textDisabled: s.textDisabled, hoveredKey: this._hoveredBtn, buttons: [
          ...(btns.clear ? [{ key: 'clear' as const, label: '清空', slot: btns.clear }] : []),
          { key: 'cancel', label: '取消', slot: btns.cancel },
          { key: 'ok', label: '确定', enabled: !incomplete, slot: btns.ok },
        ] })
  }

  private _paintSwatch(
    ctx: CanvasRenderingContext2D, dl: DrawList,
    x: number, y: number, w: number, h: number,
    color: Color,
    style: ColorPickerStyleTokens,
  ): void {
    if (color.a < 1) {
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, style.borderRadius)
      ctx.clip()
      paintTransparency(ctx, x, y, w, h)
      ctx.restore()
    }
    dl.fillRect(x, y, w, h, color, style.borderRadius)
    dl.strokeRect(x, y, w, h, style.borderColor, 1, style.borderRadius)
  }

  private _paintBarThumb(ctx: CanvasRenderingContext2D, style: ColorPickerStyleTokens, x: number, y: number, theme: ResolvedTheme): void {
    const rr = style.barThumbRadius
    ctx.save()
    if (theme.contrastMode !== 'high') prepareCircleShadow(ctx, x, y, rr, rgba(0, 0, 0, 0.4), 3)
    ctx.beginPath()
    ctx.arc(x, y, rr, 0, Math.PI * 2)
    ctx.fillStyle = '#fff'
    ctx.fill()
    ctx.strokeStyle = 'rgba(0,0,0,0.32)'
    ctx.lineWidth = 1
    ctx.stroke()
    ctx.restore()
  }

  dispose(): void {
    this.close()
    this.disposePopupSurface()
  }
}

// ---- RenderColorPicker: 触发器 ----

export type ColorPickerValueChangeReason = 'confirm'

export class RenderColorPicker extends FocusableControl implements
  InteractiveRenderObject,
  ValueEditor<Color, ColorPickerValueChangeReason, undefined> {
  override get paintBounds() { return triggerPaintBounds(super.paintBounds, this.currentTheme) }
  static override debugTypeName = 'RenderColorPicker'
  color: Color
  label: string
  private _valueState: 'value' | 'empty' | 'mixed' = 'value'
  get valueState() { return this._valueState }
  set valueState(value: 'value' | 'empty' | 'mixed') {
    if (value === this._valueState) return
    this._valueState = value; this.markNeedsLayout(); this.markNeedsPaint()
  }
  emptyText: string
  private get valueText() { return this.valueState === 'empty' ? this.emptyText : this.valueState === 'mixed' ? '混合颜色（未修改）' : colorToHex(this.color, true).toUpperCase() }
  onChange?: (color: Color) => void

  private _disabled = false
  private _readonly = false
  private _status: FormFieldStatus = 'default'
  private _prefixText = ''
  private _suffixText = ''
  private _popup: ColorPickerPopup
  private readonly _valueEditorEvents = new ValueEditorEventEmitter<
    Color,
    ColorPickerValueChangeReason,
    undefined
  >()

  constructor(opts: RenderBoxOptions & {
    color?: Color
    label?: string
    valueState?: 'value' | 'empty' | 'mixed'
    emptyText?: string
    disabled?: boolean
    readonly?: boolean
    status?: FormFieldStatus
    prefixText?: string
    suffixText?: string
    onChange?: (color: Color) => void
  }) {
    super(opts)
    this.color = opts.color ?? { r: 100, g: 149, b: 237, a: 1 }
    this.label = opts.label ?? ''
    this._valueState = opts.valueState ?? 'value'
    this.emptyText = opts.emptyText ?? '无颜色'
    this._disabled = opts.disabled ?? false
    this._readonly = opts.readonly ?? false
    this._status = opts.status ?? 'default'
    this._prefixText = opts.prefixText ?? ''
    this._suffixText = opts.suffixText ?? ''
    this.onChange = opts.onChange
    this._popup = new ColorPickerPopup()
    if (this._readonly) this._syncReadonlyFocusRegistration()
  }

  get disabled(): boolean { return this._disabled }
  set disabled(value: boolean) {
    if (this._disabled === value) return
    if (value && this.isFocused) this.blur()
    this._disabled = value
    this.setDisabledState(value)
    this._syncReadonlyFocusRegistration()
  }

  get readonly(): boolean { return this._readonly }
  set readonly(value: boolean) {
    if (this._readonly === value) return
    if (value && this.isFocused) this.blur()
    this._readonly = value
    if (value) {
      this._interaction.leaveHover()
    }
    this._syncReadonlyFocusRegistration()
    this.markNeedsPaint()
  }

  getValue(): Color {
    return { ...this.color }
  }

  setValue(value: Color): void {
    if (sameColor(this.color, value)) return
    this._popup.close()
    this.color = { ...value }
    this.markNeedsPaint()
  }

  subscribeValueChange(
    listener: ValueEditorValueChangeListener<Color, ColorPickerValueChangeReason, undefined>,
  ): DisposeFn {
    return this._valueEditorEvents.subscribeValueChange(listener)
  }

  subscribeBlur(listener: () => void): DisposeFn {
    return this._valueEditorEvents.subscribeBlur(listener)
  }

  override get isFocused(): boolean {
    return super.isFocused || this._popup.visible
  }

  override blur(): void {
    this._popup.close()
    super.blur()
  }

  get status(): FormFieldStatus { return this._status }
  set status(status: FormFieldStatus) {
    if (this._status === status) return
    this._status = status
    this.markNeedsPaint()
  }

  get prefixText(): string { return this._prefixText }
  set prefixText(prefixText: string) {
    if (this._prefixText === prefixText) return
    this._prefixText = prefixText
    this.markNeedsPaint()
  }

  get suffixText(): string { return this._suffixText }
  set suffixText(suffixText: string) {
    if (this._suffixText === suffixText) return
    this._suffixText = suffixText
    this.markNeedsPaint()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  override focusIn(): void {
    if (this.readonly) return
    super.focusIn()
  }

  [GET_POPUP_ANCHOR_RECT](): { x: number; y: number; width: number; height: number } {
    const g = this.globalOffset
    return {
      x: g.x,
      y: g.y,
      width: this.size.width,
      height: this.size.height,
    }
  }

  override getMinLayoutWidthHint(): number { return 128 }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const input = this._inputTokens(context.theme)
    const s = this._styleTokens(context.theme)
    const height = Math.max(constraints.minHeight, Math.min(input.height, constraints.maxHeight))
    const swatchW = this._triggerSwatchWidth(height, s)
    const valueText = this.valueText
    const labelW = this.label
      ? TextMeasurer.measureWidth(this.label, input.fontSize, input.fontFamily)
      : 0
    const valueW = TextMeasurer.measureWidth(valueText, input.fontSize, input.fontFamily)
    const prefixW = this.prefixText ? TextMeasurer.measureWidth(this.prefixText, input.fontSize, input.fontFamily) : 0
    const suffixW = this.suffixText ? TextMeasurer.measureWidth(this.suffixText, input.fontSize, input.fontFamily) : 0
    const gap = Math.max(4, Math.round(input.itemSpacing * 0.75))
    const gapCount = [this.label, this.prefixText, this.suffixText].filter(Boolean).length + 1
    const naturalWidth = input.padding * 2 + labelW + prefixW + valueW + suffixW + swatchW + gapCount * gap
    const width = constraints.maxWidth === Infinity
      ? naturalWidth
      : constraints.maxWidth
    this.size = {
      width: Math.max(constraints.minWidth, width),
      height,
    }
  }

  performPaint(context: PaintContext, offset: Offset): void {
    context = formFieldPaintContext(context, this.themeForLayoutMetrics(context.theme))
    const dl = new DrawList(context)
    const { y } = offset
    const input = this._inputTokens(context.theme)
    const s = this._styleTokens(context.theme)
    const readonlyVisual = this.readonly && !this.disabled
    const shell = paintTriggerFieldShell(context, offset, this.size.width, {
      editable: true,
      readonly: readonlyVisual,
      height: this.size.height,
      focused: readonlyVisual ? false : this._popup.visible || this.isFocused,
      hovered: readonlyVisual ? false : this._interaction.isHovered,
      disabled: this.disabled,
      status: this.status,
      leadingText: this.label,
      prefixText: this.prefixText,
      suffixText: this.suffixText,
      reserveTrailingWidth: this._triggerSwatchWidth(this.size.height, s),
    })

    const valueText = this.valueText
    const textColor = this.disabled
      ? input.textDisabled
      : input.text
    dl.pushClip(shell.valueRect.x, y, shell.valueRect.w, shell.fieldHeight)
    paintSingleLineText(dl, {
      text: valueText,
      x: shell.valueRect.x,
      y: y + shell.fieldHeight / 2,
      maxWidth: shell.valueRect.w,
      color: textColor,
      fontSize: input.fontSize,
      fontFamily: input.fontFamily,
    })
    dl.popClip()

    // 右侧色块：棋盘格 + 当前颜色填充
    const swatchRect = shell.trailingRect
    if (!swatchRect) return
    const ctx = context.ctx
    const pad = s.triggerInset
    const innerX = swatchRect.x + pad
    const innerY = swatchRect.y + pad
    const innerW = Math.max(0, swatchRect.w - pad * 2)
    const innerH = Math.max(0, swatchRect.h - pad * 2)
    const color = this.disabled || readonlyVisual ? { ...this.color, a: Math.max(0.34, this.color.a * 0.58) } : this.color
    if (this.valueState !== 'value' || color.a < 1) {
      ctx.save()
      ctx.beginPath()
      ctx.roundRect(innerX, innerY, innerW, innerH, s.innerBorderRadius)
      ctx.clip()
      paintTransparency(ctx, innerX, innerY, innerW, innerH)
      ctx.restore()
    }
    if (this.valueState === 'value') dl.fillRect(innerX, innerY, innerW, innerH, color, s.innerBorderRadius)
    dl.strokeRect(innerX, innerY, innerW, innerH, s.borderColor, 1, s.innerBorderRadius)
  }

  private _openPopup(): void {
    if (this.isDisabled || this.readonly || this._popup.visible) return
    this._popup.open({
      color: this.color,
      anchor: this as PopupAnchorTarget,
      onConfirm: (color) => {
        const previousValue = { ...this.color }
        const nextValue = { ...color }
        const valueChanged = !sameColor(previousValue, nextValue)
        this.color = nextValue
        this.valueState = 'value'
        runCleanupSteps([
          () => this.onChange?.({ ...nextValue }),
          () => {
            if (!valueChanged) return
            this._valueEditorEvents.emitValueChange({
              value: { ...nextValue },
              previousValue,
              reason: 'confirm',
            })
          },
          () => this.markNeedsPaint(),
        ])
      },
      onCancel: () => {
        // 不更新 color，保持原值
        this.markNeedsPaint()
      },
      onClose: () => { this.markNeedsPaint() },
    })
    this.markNeedsPaint()
  }

  onPointerDown(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    if (this.isDisabled || this.readonly || !this.hitTest(e.position)) return
    this.requestFocus()
    if (this._popup.visible) this._popup.close()
    else this._openPopup()
  }

  onPointerMove(e: PointerEvent): void {
    if (this.isDisabled) return
    const isHovered = !this.readonly && this.hitTest(e.position)
    const hoverChanged = isHovered
      ? this._interaction.enterHover()
      : this._interaction.leaveHover()
    if (hoverChanged) this.markNeedsPaint()
  }

  onPointerUp(_e: PointerEvent): void {}

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.isDisabled || isImeCompositionKey(event)) return false
    if (this.readonly) {
      if (event.key === 'Escape' && this._popup.visible) {
        event.preventDefault()
        this._popup.close()
        return true
      }
      return false
    }
    if (event.key === 'Escape' && this._popup.visible) {
      event.preventDefault()
      this._popup.close()
      return true
    }
    if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'ArrowDown') return false
    event.preventDefault()
    if (this._popup.visible) this._popup.close()
    else this._openPopup()
    return true
  }

  onPointerCancel(_e: PointerEvent): void {
    const hadHover = this._interaction.leaveHover()
    if (hadHover) this.markNeedsPaint()
  }

  onPointerLeave(_e: PointerEvent): void {
    if (!this._interaction.leaveHover()) return
    this.markNeedsPaint()
  }

  hitTest(point: Offset): boolean {
    const g = this.globalOffset
    const fieldHeight = this.size.height
    return point.x >= g.x && point.x <= g.x + this.size.width &&
           point.y >= g.y && point.y <= g.y + fieldHeight
  }

  dispose(): void {
    runCleanupSteps([
      () => this._valueEditorEvents.dispose(),
      () => this._popup.dispose(),
      () => super.dispose(),
      () => { this.onChange = undefined },
    ])
  }

  protected override onDisabledStateChanged(disabled: boolean, previous: ControlInteractionSnapshot): void {
    if (!disabled) return
    if (previous.hovered) this._interaction.leaveHover()
    if (this._popup.visible) this._popup.close()
  }

  protected override onFocusChanged(focused: boolean): void {
    if (!focused && !this._popup.visible) this._valueEditorEvents.emitBlur()
  }

  private _syncReadonlyFocusRegistration(): void {
    if (!FocusManager.available) return
    if (this.readonly) {
      FocusManager.instance.unregister(this)
      return
    }
    if (!this.disabled) FocusManager.instance.register(this)
  }

  private _inputTokens(theme: ResolvedTheme): TextInputStyleTokens {
    return deriveTextInputStyle(theme)
  }

  private _styleTokens(theme: ResolvedTheme): ColorPickerStyleTokens {
    return deriveColorPickerStyle(theme)
  }

  private _triggerSwatchWidth(height: number, style: ColorPickerStyleTokens): number {
    return Math.max(height, height * style.triggerSwatchWidthFactor)
  }
}
