// Splitter: 可拖拽分割面板
// 水平（左右）或垂直（上下）分割，拖拽或键盘调整比例

import { FocusManager } from '../core/focus_manager'
import { PopupManager } from '../core/popup_manager'
import { DrawList } from '../rendering/draw_list'
import {
  deriveSplitterStyle,
  resolveBgColor,
  resolveTextColor,
} from '../theme/component_styles'
import type { PaintContext } from '../rendering/paint_context'
import { deriveComponentPolicy } from '../theme/component_policy'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import { RenderObject } from '../core/render_object'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { HitTestResult, isPrimaryPointerButton, type HitTestTarget } from '../gestures/hit_test'
import { RenderBox } from '../layout/render_box'
import { FocusableControl, paintFocusRing, type ControlInteractionSnapshot } from './focusable_control'
import { assertFiniteNumber } from '../core/finite_geometry'

export type SplitDirection = 'horizontal' | 'vertical'

export const defaultSplitterSize = 5

export function splitGeometry(extent: number, ratio: number, size = defaultSplitterSize) {
  const bar = Math.min(Math.max(0, extent), Math.max(0, size))
  const available = Math.max(0, extent - bar)
  const first = Math.max(0, Math.min(available, Math.round(available * ratio)))
  return { first, second: available - first, bar }
}

export class RenderSplitter extends FocusableControl implements InteractiveRenderObject {
  static override debugTypeName = 'RenderSplitter'
  first: RenderObject
  second: RenderObject
  direction: SplitDirection

  private _ratio = 0.5
  private _disabled: boolean
  private _minRatio = 0.1
  private _maxRatio = 0.9
  private _fixedSize = 0
  readonly splitterSize: number
  readonly variant: 'standard' | 'subtle' | 'dock'
  private _collapsed: 'first' | 'second' | null = null

  private _releaseCursor?: () => void
  private _dragging = false
  private _dragStartPos = 0
  private _dragStartRatio = 0
  private _releasePointerCapture?: () => void
  private _onChange?: (ratio: number) => void
  private _disposeChildren = true
  private _disposed = false

  private get _hovered(): boolean {
    return this._interaction.isHovered
  }

  private set _hovered(value: boolean) {
    if (value) this._interaction.enterHover()
    else this._interaction.leaveHover()
  }

  constructor(opts: {
    first: RenderObject
    second: RenderObject
    direction?: SplitDirection
    ratio?: number
    disabled?: boolean
    minRatio?: number
    maxRatio?: number
    splitterSize?: number
    variant?: 'standard' | 'subtle' | 'dock'
    collapsed?: 'first' | 'second' | null
    fixedSize?: number
    onChange?: (ratio: number) => void
  }) {
    super({ disabled: !!opts.disabled || !!opts.collapsed })
    this.variant = opts.variant ?? 'standard'
    this._collapsed = opts.collapsed ?? null
    this.first = opts.first
    this.second = opts.second
    this.direction = opts.direction ?? 'horizontal'
    this._disabled = opts.disabled ?? false
    this._minRatio = assertFiniteNumber(opts.minRatio ?? 0.1, 'Splitter minRatio')
    this._maxRatio = assertFiniteNumber(opts.maxRatio ?? 0.9, 'Splitter maxRatio')
    this.splitterSize = assertFiniteNumber(opts.splitterSize ?? (this.variant === 'subtle' ? 1 : defaultSplitterSize), 'Splitter splitterSize')
    this._fixedSize = assertFiniteNumber(opts.fixedSize ?? 0, 'Splitter fixedSize')
    const ratio = assertFiniteNumber(opts.ratio ?? 0.5, 'Splitter ratio')
    this._ratio = Math.max(this._minRatio, Math.min(this._maxRatio, ratio))
    this._onChange = opts.onChange

    this.first.parent = this
    this.second.parent = this
  }

  get ratio(): number { return this._ratio }
  set ratio(value: number) {
    assertFiniteNumber(value, 'Splitter ratio')
    const clamped = Math.max(this.minRatio, Math.min(this.maxRatio, value))
    if (this._ratio === clamped) return
    this._ratio = clamped
    this.markNeedsLayout()
  }

  get minRatio(): number { return this._minRatio }
  set minRatio(value: number) {
    assertFiniteNumber(value, 'Splitter minRatio')
    if (this._minRatio === value) return
    this._minRatio = value
    this.ratio = this._ratio
    this.markNeedsLayout()
  }

  get maxRatio(): number { return this._maxRatio }
  set maxRatio(value: number) {
    assertFiniteNumber(value, 'Splitter maxRatio')
    if (this._maxRatio === value) return
    this._maxRatio = value
    this.ratio = this._ratio
    this.markNeedsLayout()
  }

  get fixedSize(): number { return this._fixedSize }
  set fixedSize(value: number) {
    assertFiniteNumber(value, 'Splitter fixedSize')
    if (this._fixedSize === value) return
    this._fixedSize = value
    this.markNeedsLayout()
  }

  get disabled(): boolean { return this._disabled }
  set disabled(value: boolean) {
    if (this._disabled === value) return
    this._disabled = value
    this.setDisabledState(value || !!this._collapsed)
  }

  get collapsed() { return this._collapsed }
  set collapsed(value: 'first' | 'second' | null) {
    if (value === this._collapsed) return
    this._collapsed = value
    if (value) this.owner?.cancelPointersForSubtree(this._dragging ? this : this[value])
    this.setDisabledState(this._disabled || !!value)
    this.markNeedsLayout()
    if (value) {
      const hidden = this[value]
      const owners = new Set<object>()
      const snapshot = (child: RenderObject) => {
        if (owners.has(child)) return
        owners.add(child)
        child.visitChildren(snapshot)
      }
      snapshot(hidden)
      // A popup can restore its opener when it closes.
      try { PopupManager.instance.closeOwnedByAny(owners) }
      finally { FocusManager.clearFocusWithinIfInitialized(hidden) }
    }
  }

  // Both children remain owned for disposal, but only expanded content can receive focus.
  override visitContentChildren(visitor: (child: RenderObject) => void): void {
    if (!this._disposeChildren) return
    if (this.collapsed !== 'first') visitor(this.first)
    if (this.collapsed !== 'second') visitor(this.second)
  }

  override isFocusChildActive(child: RenderObject): boolean {
    return !(this.collapsed && this[this.collapsed] === child) && super.isFocusChildActive(child)
  }

  visitChildren(visitor: (child: RenderObject) => void): void {
    if (!this._disposeChildren) return
    visitor(this.first)
    visitor(this.second)
  }

  private _endInteractions(): void {
    this.owner?.cancelPointersForSubtree(this)
    // A standalone owner may not provide a dispatcher.
    if (this._dragging || this._hovered) this._cancelDrag()
  }

  override detach(): void {
    try { this._endInteractions() } finally { super.detach() }
  }

  disposeKeepingChildren(): void {
    if (this._disposed) return
    if (this.first.parent === this) this.first.parent = undefined
    if (this.second.parent === this) this.second.parent = undefined
    this._disposeChildren = false
    this.dispose()
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const w = constraints.maxWidth === Infinity ? 400 : constraints.maxWidth
    const h = this.fixedSize > 0
      ? this.fixedSize
      : constraints.maxHeight === Infinity
        ? 300
        : constraints.maxHeight
    this.size = { width: w, height: h }

    if (this.collapsed) {
      const active = this.collapsed === 'first' ? this.second : this.first
      this._layoutChildInSlot(active, { x: 0, y: 0, width: w, height: h }, context)
      return
    }
    if (this.direction === 'horizontal') {
      const { first: firstW, second: secondW, bar } = this._splitGeometry(w)

      this._layoutChildInSlot(this.first, { x: 0, y: 0, width: firstW, height: h }, context)
      this._layoutChildInSlot(this.second, { x: firstW + bar, y: 0, width: secondW, height: h }, context)
    } else {
      const { first: firstH, second: secondH, bar } = this._splitGeometry(h)

      this._layoutChildInSlot(this.first, { x: 0, y: 0, width: w, height: firstH }, context)
      this._layoutChildInSlot(this.second, { x: 0, y: firstH + bar, width: w, height: secondH }, context)
    }
  }

  private _splitGeometry(extent: number): { first: number; second: number; bar: number } {
    if (this.collapsed) return { first: this.collapsed === 'first' ? 0 : extent, second: this.collapsed === 'second' ? 0 : extent, bar: 0 }
    return splitGeometry(extent, this.ratio, this.splitterSize)
  }

  private _layoutChildInSlot(child: RenderObject, slot: { x: number; y: number; width: number; height: number }, context: LayoutContext): void {
    if (!(child instanceof RenderBox)) {
      child.layout({ minWidth: 0, maxWidth: slot.width, minHeight: 0, maxHeight: slot.height }, true, context)
      child.offset = { x: slot.x, y: slot.y }
      return
    }
    const horizontalAlignment = child.resolveHorizontalAlignment('stretch')
    const verticalAlignment = child.resolveVerticalAlignment('stretch')
    child.layout({
      minWidth: horizontalAlignment === 'stretch' && child.width === undefined ? slot.width : 0,
      maxWidth: slot.width,
      minHeight: verticalAlignment === 'stretch' && child.height === undefined ? slot.height : 0,
      maxHeight: slot.height,
    }, true, context)
    child.positionInSlot(slot, horizontalAlignment, verticalAlignment)
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const s = deriveSplitterStyle(context.theme)
    const dl = new DrawList(context)
    const { x, y } = offset
    const { width: w, height: h } = this.size
    const state = this.isDisabled
      ? 'disabled'
      : this._dragging
        ? 'pressed'
        : this._interaction.isHovered
          ? 'hovered'
          : 'normal'
    const splitterColor = resolveBgColor(s.barBg, state)
    const gripColor = resolveTextColor(s.gripText, state)

    this.visitContentChildren(child => child.paint(context, { x: x + child.offset.x, y: y + child.offset.y }))

    const { first, bar } = this._splitGeometry(this.direction === 'horizontal' ? w : h)
    if (bar <= 0 || w <= 0 || h <= 0) return
    const slim = deriveComponentPolicy(context.theme).chrome === 'glass'
    if (this.variant === 'dock') {
      const horizontal = this.direction === 'horizontal'
      const length = horizontal ? h : w
      const grip = Math.min(length, context.theme.controlHeight)
      const thickness = Math.min(bar, 3)
      const active = this.isFocusVisible || state === 'pressed' || state === 'hovered'
      const ink = active ? context.theme.focusBorder : context.theme.contrastMode === 'high'
        ? context.theme.textPrimary : context.theme.borderDataStrong
      const pos = first + (bar - thickness) / 2
      if (active) {
        if (horizontal) dl.fillRect(x + first, y, bar, h, splitterColor)
        else dl.fillRect(x, y + first, w, bar, splitterColor)
      }
      if (horizontal) dl.fillRect(x + pos, y + (h - grip) / 2, thickness, grip, ink, thickness / 2)
      else dl.fillRect(x + (w - grip) / 2, y + pos, grip, thickness, ink, thickness / 2)
      return
    }
    if (this.variant === 'subtle' || slim) {
      const horizontal = this.direction === 'horizontal'
      const extent = horizontal ? w : h
      const active = this.isFocusVisible || state === 'pressed'
      const thickness = Math.min(extent, active ? s.subtle.pressedSize : state === 'hovered' ? s.subtle.hoverSize : 1)
      if (slim && this.variant !== 'subtle') {
        if (horizontal) dl.fillRect(x + first, y, bar, h, context.theme.surfaceNav, 0)
        else dl.fillRect(x, y + first, w, bar, context.theme.surfaceNav, 0)
      }
      const start = Math.min(extent - thickness, Math.max(0, Math.round(first + (bar - thickness) / 2)))
      const color = resolveBgColor(s.subtle.line, active ? 'pressed' : state)
      if (horizontal) dl.fillRect(x + start, y, thickness, h, color, 0)
      else dl.fillRect(x, y + start, w, thickness, color, 0)
      return
    }
    if (this.direction === 'horizontal') {
      const sx = x + first
      dl.fillRect(sx, y, bar, h, splitterColor, 0)
      if (this.isFocused && !this.isDisabled) {
        paintFocusRing(dl, context.theme.focusBorder, sx - 1, y, bar + 2, h, 0)
      }
      if (this._interaction.isHovered || this._dragging) {
        const cx = sx + bar / 2
        for (let i = -1; i <= 1; i++) {
          dl.fillCircle(cx, y + h / 2 + i * 6, 2, gripColor)
        }
      }
    } else {
      const sy = y + first
      dl.fillRect(x, sy, w, bar, splitterColor, 0)
      if (this.isFocused && !this.isDisabled) {
        paintFocusRing(dl, context.theme.focusBorder, x, sy - 1, w, bar + 2, 0)
      }
      if (this._interaction.isHovered || this._dragging) {
        const cy = sy + bar / 2
        for (let i = -1; i <= 1; i++) {
          dl.fillCircle(x + w / 2 + i * 6, cy, 2, gripColor)
        }
      }
    }
  }

  override cursorAt(position: Offset) {
    if (!this.isDisabled && this._inSplitter(position)) {
      return this.direction === 'horizontal' ? 'col-resize' : 'row-resize'
    }
    return super.cursorAt(position)
  }

  private _inSplitter(p: Offset): boolean {
    const g = this.globalOffset
    const { first, bar } = this._splitGeometry(this.direction === 'horizontal' ? this.size.width : this.size.height)
    if (bar <= 0 || this.size.width <= 0 || this.size.height <= 0) return false
    if (this.variant === 'subtle') {
      const x = p.x - g.x, y = p.y - g.y
      if (x < 0 || x >= this.size.width || y < 0 || y >= this.size.height || this.isDisabled) return false
      const axis = this.direction === 'horizontal' ? x : y
      const hit = Math.max(bar, deriveSplitterStyle(this.currentTheme).subtle.hitSize)
      const start = first + (bar - hit) / 2
      return axis >= start && axis < start + hit
    }
    if (this.direction === 'horizontal') {
      const sx = g.x + first
      return p.x >= sx && p.x <= sx + bar &&
        p.y >= g.y && p.y <= g.y + this.size.height
    }
    const sy = g.y + first
    return p.y >= sy && p.y <= sy + bar &&
      p.x >= g.x && p.x <= g.x + this.size.width
  }

  hitTest(point: Offset): boolean {
    const g = this.globalOffset
    return point.x >= g.x && point.x <= g.x + this.size.width &&
      point.y >= g.y && point.y <= g.y + this.size.height
  }

  override hitTestPath(point: Offset, result: HitTestResult): boolean {
    if (!this.hitTest(point)) return false

    const g = this.globalOffset
    if (this.collapsed) {
      const active = this.collapsed === 'first' ? this.second : this.first
      active.prepareForRenderOrHitTest()
      return active.hitTestPath(point, result)
    }

    result.add({
      target: this as unknown as HitTestTarget,
      localPosition: { x: point.x - g.x, y: point.y - g.y },
    })

    if (this._inSplitter(point)) return true

    const children = [this.second, this.first]
    for (const child of children) {
      child.prepareForRenderOrHitTest()
      const childResult = new HitTestResult()
      if (!child.hitTestPath(point, childResult)) continue
      for (const entry of childResult.path) result.add(entry)
      break
    }
    return true
  }

  onPointerDownCapture(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    if (!this._canBeginDrag(e)) return
    this._beginDrag(e)
    e.stopPropagation?.()
  }

  onPointerDown(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    if (!this._canBeginDrag(e)) return
    this._beginDrag(e)
  }

  onPointerMoveCapture(e: PointerEvent): void {
    this._updateHover(e)
  }

  onPointerMove(e: PointerEvent): void {
    if (this.isDisabled) return
    if (this._dragging) {
      const geometry = this._splitGeometry(this.direction === 'horizontal' ? this.size.width : this.size.height)
      const total = geometry.first + geometry.second
      if (total <= 0) return
      const delta = this.direction === 'horizontal'
        ? e.position.x - this._dragStartPos
        : e.position.y - this._dragStartPos
      const previous = this.ratio
      this.ratio = this._dragStartRatio + delta / total
      if (previous !== this.ratio) this._onChange?.(this.ratio)
      return
    }

    this._updateHover(e)
  }

  private _updateHover(e: PointerEvent): void {
    if (this.isDisabled || this._dragging) return
    const isHovered = this._inSplitter(e.position)
    if (this.variant !== 'standard') {
      if (isHovered) this.owner?.setCursor(this.direction === 'horizontal' ? 'col-resize' : 'row-resize')
      else if (this._interaction.isHovered) this.owner?.setCursor('default')
    }
    const hoverChanged = isHovered
      ? this._interaction.enterHover()
      : this._interaction.leaveHover()
    if (hoverChanged) this.markNeedsPaint()
  }

  onPointerUp(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    const wasDragging = this._dragging
    this._dragging = false
    this._releaseCursor?.()
    this._releaseCursor = undefined
    this._interaction.release()
    this._releaseCapture()
    if (wasDragging) {
      if (this.variant !== 'standard') {
        // The window's pointer-up handler resets its own resize cursor.
        e.stopPropagation?.()
        if (!this._inSplitter(e.position)) this.owner?.setCursor('default')
      }
      this._updateHover(e)
      this.markNeedsPaint()
    }
  }

  onPointerCancel(_e: PointerEvent): void {
    this._cancelDrag()
  }

  private _cancelDrag(): void {
    if (this.variant !== 'standard' && (this._dragging || this._hovered)) this.owner?.setCursor('default')
    const hadState = this._dragging || this._interaction.isHovered || this._interaction.isPressed
    this._dragging = false
    this._releaseCursor?.()
    this._releaseCursor = undefined
    this._interaction.release()
    this._interaction.leaveHover()
    this._releaseCapture()
    if (hadState) this.markNeedsPaint()
  }

  onPointerLeave(_e: PointerEvent): void {
    if (this.variant !== 'standard' && this._hovered && !this._dragging) this.owner?.setCursor('default')
    if (!this._interaction.leaveHover()) return
    this.markNeedsPaint()
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.isDisabled) return false
    const step = 0.02
    switch (event.key) {
      case 'Home':
        event.preventDefault()
        this._setRatio(this.minRatio)
        return true
      case 'End':
        event.preventDefault()
        this._setRatio(this.maxRatio)
        return true
      case 'ArrowLeft':
        if (this.direction !== 'horizontal') return false
        event.preventDefault()
        this._setRatio(this.ratio - step)
        return true
      case 'ArrowRight':
        if (this.direction !== 'horizontal') return false
        event.preventDefault()
        this._setRatio(this.ratio + step)
        return true
      case 'ArrowUp':
        if (this.direction !== 'vertical') return false
        event.preventDefault()
        this._setRatio(this.ratio - step)
        return true
      case 'ArrowDown':
        if (this.direction !== 'vertical') return false
        event.preventDefault()
        this._setRatio(this.ratio + step)
        return true
      default:
        return false
    }
  }

  private _setRatio(value: number): void {
    const before = this.ratio
    this.ratio = value
    if (before !== this.ratio) this._onChange?.(this.ratio)
  }

  private _releaseCapture(): void {
    this._releasePointerCapture?.()
    this._releasePointerCapture = undefined
  }

  private _canBeginDrag(e: PointerEvent): boolean {
    return !this.isDisabled && !this._dragging && this._inSplitter(e.position)
  }

  private _beginDrag(e: PointerEvent): void {
    this.requestFocus()
    e.setPointerCapture?.()
    this._releasePointerCapture = e.releasePointerCapture
    this._interaction.press()
    this._dragging = true
    this._releaseCursor = this.owner?.holdCursor(this, this.direction === 'horizontal' ? 'col-resize' : 'row-resize')
    this._dragStartPos = this.direction === 'horizontal' ? e.position.x : e.position.y
    this._dragStartRatio = this.ratio
    this.markNeedsPaint()
  }

  protected override onDisabledStateChanged(disabled: boolean, previous: ControlInteractionSnapshot): void {
    if (!disabled) return
    if (this.variant !== 'standard' && (previous.hovered || this._dragging)) this.owner?.setCursor('default')
    this._dragging = false
    this._releaseCursor?.()
    this._releaseCursor = undefined
    if (previous.pressed) this._interaction.release()
    if (previous.hovered) this._interaction.leaveHover()
    this._releaseCapture()
  }

  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this._endInteractions()
    super.dispose()
    this._onChange = undefined
  }
}
