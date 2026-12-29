import { deriveComponentPolicy } from '../theme/component_policy'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import { RenderObject, constrainSize } from '../core/render_object'
import type { PointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import { paintControlSurface, surfacePaintBounds } from './surface_appearance'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { TextMeasurer } from '../core/text_measurer'
import { derivePaginationStyle, resolveBgColor, resolveTextColor, type PaginationStyleTokens } from '../theme/component_styles'
import { FocusableControl, paintFocusRing, type ControlInteractionSnapshot } from './focusable_control'

type PaginationSegment =
  | { kind: 'prev'; label: string; disabled: boolean }
  | { kind: 'next'; label: string; disabled: boolean }
  | { kind: 'page'; label: string; page: number; selected: boolean; disabled: boolean }
  | { kind: 'ellipsis'; label: string }
  | { kind: 'summary'; label: string }

type InteractiveSegment = Extract<PaginationSegment, { kind: 'prev' | 'next' | 'page' }>

export class RenderPagination extends FocusableControl implements InteractiveRenderObject {
  static override debugTypeName = 'RenderPagination'
  onChange?: (page: number) => void

  private _currentPage: number
  private _totalPages: number
  private _maxVisiblePages: number
  private _showSummary: boolean
  private _hoveredIndex = -1
  private _pressedIndex = -1

  constructor(options: {
    currentPage: number
    totalPages: number
    maxVisiblePages?: number
    showSummary?: boolean
    disabled?: boolean
    onChange?: (page: number) => void
  }) {
    super({ disabled: options.disabled ?? false })
    this._currentPage = 1
    this._totalPages = 1
    this._maxVisiblePages = Math.max(3, options.maxVisiblePages ?? 5)
    this._showSummary = options.showSummary ?? true
    this.onChange = options.onChange
    this.totalPages = options.totalPages
    this.currentPage = options.currentPage
  }

  get disabled(): boolean { return this.isDisabled }
  set disabled(value: boolean) {
    this.setDisabledState(value)
  }

  get currentPage(): number { return this._currentPage }
  set currentPage(value: number) {
    const next = this._normalizePage(value)
    if (next === this._currentPage) return
    this._pressedIndex = -1
    this._currentPage = next
    this.markNeedsLayout()
  }

  get totalPages(): number { return this._totalPages }
  set totalPages(value: number) {
    const next = Math.max(1, Math.floor(value) || 1)
    if (next === this._totalPages) return
    this._pressedIndex = -1
    this._totalPages = next
    this._currentPage = this._normalizePage(this._currentPage)
    this.markNeedsLayout()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const style = derivePaginationStyle(context.theme)
    const last = this._segmentRects(style, context.theme.fontFamily).at(-1)
    const width = last ? last.x + last.width : 0
    this.size = constrainSize(constraints, {
      width,
      height: style.height,
    })
  }

  override get paintBounds() {
    return deriveComponentPolicy(this.currentTheme).pagination === 'buttons' ? surfacePaintBounds(super.paintBounds) : super.paintBounds
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const theme = this.themeForLayoutMetrics(context.theme)
    const style = derivePaginationStyle(theme)
    const colors = derivePaginationStyle(context.theme)
    const dl = new DrawList(context)
    const rects = this._segmentRects(style, theme.fontFamily)
    const { x, y } = offset

    const raised = deriveComponentPolicy(context.theme).pagination === 'buttons'
    if (!raised) {
      dl.fillRect(x, y, this.size.width, this.size.height, colors.backgroundColor, style.borderRadius)
      dl.strokeRect(x, y, this.size.width, this.size.height, colors.borderColor, 1, style.borderRadius)
    }

    for (const rect of rects) {
      const { segment, index } = rect
      const segX = x + rect.x
      const isInteractive = segment.kind === 'prev' || segment.kind === 'next' || segment.kind === 'page'
      if (isInteractive) {
        const interactive = segment as InteractiveSegment
        const state = {
          disabled: this.isDisabled || interactive.disabled,
          selected: segment.kind === 'page' && segment.selected,
          hovered: this._hoveredIndex === index,
          pressed: this._pressedIndex === index && this._hoveredIndex === index,
          focused: this.isFocusVisible && segment.kind === 'page' && segment.selected,
        }
        const bg = resolveBgColor(colors.itemBg, state)
        if (raised) {
          paintControlSurface(dl, { x: segX, y: y + 2, width: rect.width, height: Math.max(0, this.size.height - 4) }, {
            background: bg, border: context.theme.borderControl,
            borderWidth: state.selected && !state.disabled ? 0 : 1, borderRadius: style.borderRadius,
          }, { interactive: true, role: state.selected ? 'primary' : 'secondary', ...deriveComponentPolicy(context.theme).controlSurface, disabled: state.disabled, pressed: state.pressed })
        } else {
          dl.fillRect(segX, y + 2, rect.width, Math.max(0, this.size.height - 4), bg, style.borderRadius)
        }
        if (state.focused && !state.disabled) {
          paintFocusRing(dl, context.theme.focusBorder, segX, y + 2, rect.width, Math.max(0, this.size.height - 4), style.borderRadius, bg)
        }
        dl.fillText(
          segment.label,
          segX + rect.width / 2,
          y + this.size.height / 2,
          resolveTextColor(colors.itemText, state),
          style.fontSize,
          style.fontFamily,
          'center',
          'middle',
        )
      } else if (segment.kind === 'summary') {
        dl.fillText(
          segment.label,
          segX,
          y + this.size.height / 2,
          colors.summaryText,
          style.fontSize,
          style.fontFamily,
          'left',
          'middle',
        )
      } else {
        dl.fillText(
          segment.label,
          segX + rect.width / 2,
          y + this.size.height / 2,
          colors.summaryText,
          style.fontSize,
          style.fontFamily,
          'center',
          'middle',
        )
      }
    }
  }

  onPointerDown(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    if (this.isDisabled) return
    if (!this.hitTest(event.position)) {
      return
    }
    this.requestFocus()
    const hit = this._segmentAt(event.position.x)
    if (!hit || hit.segment.disabled) return
    const { index } = hit
    this._hoveredIndex = index
    this._pressedIndex = index
    this.markNeedsPaint()
  }

  onPointerMove(event: PointerEvent): void {
    if (this.isDisabled) return
    if (!this.hitTest(event.position)) {
      if (this._hoveredIndex >= 0) {
        this._hoveredIndex = -1
        this.markNeedsPaint()
      }
      return
    }
    const index = this._segmentAt(event.position.x)?.index ?? -1
    if (index !== this._hoveredIndex) {
      this._hoveredIndex = index
      this.markNeedsPaint()
    }
  }

  onPointerUp(event: PointerEvent): void {
    if (this._pressedIndex < 0) return
    const pressedIndex = this._pressedIndex
    this._pressedIndex = -1
    const hit = this.hitTest(event.position) ? this._segmentAt(event.position.x) : undefined
    if (hit?.index === pressedIndex) this._activateSegment(hit.segment)
    this.markNeedsPaint()
  }

  onPointerCancel(_event: PointerEvent): void {
    if (this._hoveredIndex >= 0 || this._pressedIndex >= 0) {
      this._hoveredIndex = -1
      this._pressedIndex = -1
      this.markNeedsPaint()
    }
  }

  onPointerLeave(_event: PointerEvent): void {
    if (this._hoveredIndex >= 0) {
      this._hoveredIndex = -1
      this.markNeedsPaint()
    }
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.isDisabled) return false
    switch (event.key) {
      case 'ArrowLeft':
      case 'ArrowUp':
        event.preventDefault()
        this._goToPage(this._currentPage - 1)
        return true
      case 'ArrowRight':
      case 'ArrowDown':
        event.preventDefault()
        this._goToPage(this._currentPage + 1)
        return true
      case 'Home':
        event.preventDefault()
        this._goToPage(1)
        return true
      case 'End':
        event.preventDefault()
        this._goToPage(this._totalPages)
        return true
      default:
        return false
    }
  }

  override dispose(): void {
    super.dispose()
    this.onChange = undefined
  }

  protected override onDisabledStateChanged(disabled: boolean, _previous: ControlInteractionSnapshot): void {
    if (!disabled) return
    this._hoveredIndex = -1
    this._pressedIndex = -1
  }

  private _goToPage(page: number): void {
    const next = this._normalizePage(page)
    if (next === this._currentPage) return
    this._pressedIndex = -1
    this._currentPage = next
    this.onChange?.(next)
    this.markNeedsLayout()
  }

  private _activateSegment(segment: InteractiveSegment): void {
    if (segment.kind === 'prev') {
      if (!segment.disabled) this._goToPage(this._currentPage - 1)
      return
    }
    if (segment.kind === 'next') {
      if (!segment.disabled) this._goToPage(this._currentPage + 1)
      return
    }
    if (segment.kind === 'page') {
      this._goToPage(segment.page)
    }
  }

  private _segmentAt(globalX: number) {
    if (this.isDisabled) return
    const theme = this.themeForLayoutMetrics()
    const localX = globalX - this.globalOffset.x
    for (const { segment, index, x, width } of this._segmentRects(derivePaginationStyle(theme), theme.fontFamily)) {
      if (segment.kind === 'ellipsis' || segment.kind === 'summary') continue
      if (localX >= x && localX < x + width) return { segment, index }
    }
  }

  private _segmentRects(style: PaginationStyleTokens, fontFamily: string) {
    let x = 0
    return this._segments().map((segment, index) => {
      const width = this._segmentWidth(style, fontFamily, segment)
      const rect = { segment, index, x, width }
      x += width + style.itemGap
      return rect
    })
  }

  private _segmentWidth(style: PaginationStyleTokens, fontFamily: string, segment: PaginationSegment): number {
    const textWidth = TextMeasurer.measureWidth(segment.label, style.fontSize, fontFamily)
    if (segment.kind === 'summary') return textWidth + style.itemPaddingH
    if (segment.kind === 'ellipsis') return Math.max(style.minItemWidth * 0.5, textWidth + style.itemPaddingH)
    return Math.max(style.minItemWidth, textWidth + style.itemPaddingH * 2)
  }

  private _segments(): PaginationSegment[] {
    const pages = this._visiblePages()
    const segments: PaginationSegment[] = [
      { kind: 'prev', label: '上一页', disabled: this._currentPage <= 1 },
      ...pages,
      { kind: 'next', label: '下一页', disabled: this._currentPage >= this._totalPages },
    ]
    if (this._showSummary) {
      segments.push({ kind: 'summary', label: `第 ${this._currentPage} / ${this._totalPages} 页` })
    }
    return segments
  }

  private _visiblePages(): PaginationSegment[] {
    if (this._totalPages <= 0) return []
    if (this._totalPages <= this._maxVisiblePages + 2) {
      return Array.from({ length: this._totalPages }, (_, index) => this._pageSegment(index + 1))
    }

    const half = Math.floor(this._maxVisiblePages / 2)
    let start = Math.max(2, this._currentPage - half)
    let end = Math.min(this._totalPages - 1, start + this._maxVisiblePages - 1)
    if (end - start + 1 < this._maxVisiblePages) {
      start = Math.max(2, end - this._maxVisiblePages + 1)
    }

    const segments: PaginationSegment[] = [this._pageSegment(1)]
    if (start > 2) segments.push({ kind: 'ellipsis', label: '…' })
    for (let page = start; page <= end; page += 1) segments.push(this._pageSegment(page))
    if (end < this._totalPages - 1) segments.push({ kind: 'ellipsis', label: '…' })
    segments.push(this._pageSegment(this._totalPages))
    return segments
  }

  private _pageSegment(page: number): PaginationSegment {
    return {
      kind: 'page',
      label: String(page),
      page,
      selected: page === this._currentPage,
      disabled: this.isDisabled,
    }
  }

  private _normalizePage(page: number): number {
    const next = Math.floor(page) || 1
    return Math.max(1, Math.min(this._totalPages, next))
  }
}
