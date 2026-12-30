import { RenderComboBox } from './dropdown'
import { RenderTextBox } from './text_field'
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

export type PaginationRegion = 'total' | 'sizes' | 'prev' | 'pager' | 'next' | 'summary' | 'jumper'
export interface PaginationChange {
  page: number
  pageSize: number
  total: number
  totalPages: number
  reason: 'page' | 'pageSize' | 'jump'
}

export type PaginationOptions = {
  currentPage: number
  maxVisiblePages?: number
  showSummary?: boolean
  disabled?: boolean
  layout?: readonly PaginationRegion[]
  showJumper?: boolean
  onChange?: (page: number) => void
} & ({
  totalPages: number
  total?: never
  pageSize?: never
} | {
  total: number
  pageSize: number
  totalPages?: never
  pageSizes?: readonly number[]
  showTotal?: boolean
  showSizeChanger?: boolean
  resetPageOnSizeChange?: boolean
  onPageSizeChange?: (size: number) => void
  onPaginationChange?: (change: PaginationChange) => void
})

function integer(value: number, min: number): number {
  return Number.isFinite(value) ? Math.max(min, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(value))) : min
}

type PaginationSegment =
  | { kind: 'sizes' | 'jumper' | 'total'; label: string }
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

  private _total?: number
  private _pageSize = 1
  private _pageSizes: number[] = []
  private readonly _regions: PaginationRegion[]
  private readonly _resetOnSize: boolean
  private readonly _sizes?: RenderComboBox
  private readonly _jumper?: RenderTextBox
  private _closing = false
  onPageSizeChange?: (size: number) => void
  onPaginationChange?: (change: PaginationChange) => void

  constructor(options: PaginationOptions) {
    super({ disabled: options.disabled ?? false })
    this._maxVisiblePages = Math.max(3, integer(options.maxVisiblePages ?? 5, 3))
    this._showSummary = options.showSummary ?? (options.layout?.includes('summary') ?? options.total === undefined)
    this.onChange = options.onChange
    const regions = options.layout ?? ['total', 'sizes', 'prev', 'pager', 'next', 'summary', 'jumper']
    this._regions = [...new Set(regions)]
    this._resetOnSize = true
    if (options.total !== undefined) {
      this._total = integer(options.total, 0)
      this._pageSize = integer(options.pageSize, 1)
      this._totalPages = Math.max(1, Math.ceil(this._total / this._pageSize))
      this._resetOnSize = options.resetPageOnSizeChange ?? true
      this.onPageSizeChange = options.onPageSizeChange
      this.onPaginationChange = options.onPaginationChange
      if (options.showTotal === false) this._regions = this._regions.filter(key => key !== 'total')
      if ((options.showSizeChanger ?? options.layout?.includes('sizes')) && this._regions.includes('sizes')) {
        this._pageSizes = [...new Set((options.pageSizes ?? [10, 20, 50, 100]).filter(n => Number.isSafeInteger(n) && n > 0))]
        this._sizes = new RenderComboBox({
          options: this._sizeOptions(), value: String(this._pageSize), disabled: this.disabled,
          onChange: value => this._changeSize(Number(value), true),
        })
        this._sizes.parent = this
      }
    } else this._totalPages = integer(options.totalPages, 1)
    this._currentPage = this._normalizePage(options.currentPage)
    if ((options.showJumper ?? options.layout?.includes('jumper')) && this._regions.includes('jumper')) {
      this._jumper = new RenderTextBox({
        value: String(this.currentPage), disabled: this.disabled || this._total === 0,
        onSubmit: value => this._jump(value),
        onBlur: value => this._jump(value),
        onKeyDown: e => {
          if (e.key !== 'Escape') return false
          this._syncJump()
          this.requestFocus()
          e.preventDefault()
          return true
        },
      })
      this._jumper.parent = this
    }
  }

  private _sizeOptions() {
    return [...new Set([...this._pageSizes, this._pageSize])].map(n => ({ value: String(n), label: n + ' 条/页' }))
  }

  get total(): number | undefined { return this._total }
  set total(value: number) {
    if (this._total === undefined) throw new Error('total requires record-count pagination')
    this._total = integer(value, 0)
    this._recalculate(this.currentPage)
  }

  get pageSize(): number { return this._pageSize }
  set pageSize(value: number) { this._changeSize(value, false) }

  private _changeSize(value: number, user: boolean): void {
    if (this._total === undefined) throw new Error('pageSize requires record-count pagination')
    const size = integer(value, 1)
    if (this._pageSize === size || (user && this.disabled)) return
    const previous = this.currentPage
    this._pageSize = size
    this._recalculate(this._resetOnSize ? 1 : previous)
    if (this._sizes && !user) {
      this._sizes.options = this._sizeOptions()
      this._sizes.value = String(size)
    }
    if (user) this._notify('pageSize', previous)
  }

  private _recalculate(page: number): void {
    this._totalPages = Math.max(1, Math.ceil(this._total! / this._pageSize))
    this._currentPage = this._normalizePage(page)
    this._pressedIndex = -1
    this._syncJump()
    if (this._jumper) this._jumper.disabled = this.disabled || this._total === 0
    this.markNeedsLayout()
  }

  private _notify(reason: PaginationChange['reason'], previous: number): void {
    const page = this.currentPage
    const snapshot = this._total === undefined ? undefined :
      { page, pageSize: this.pageSize, total: this._total, totalPages: this.totalPages, reason }
    if (reason === 'pageSize') this.onPageSizeChange?.(this.pageSize)
    if (previous !== page) this.onChange?.(page)
    if (snapshot) this.onPaginationChange?.(snapshot)
  }

  private _syncJump(): void {
    if (this._jumper) this._jumper.value = String(this.currentPage)
  }

  private _jump(value: string): void {
    if (!this._closing && !this.disabled && this._jumper?.visible && /^\d+$/.test(value.trim())) {
      this._goToPage(Number(value), 'jump')
    }
    this._syncJump()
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
    this._syncJump()
    this.markNeedsLayout()
  }

  get totalPages(): number { return this._totalPages }
  set totalPages(value: number) {
    if (this._total !== undefined) throw new Error('totalPages is derived from total and pageSize')
    const next = integer(value, 1)
    if (next === this._totalPages) return
    this._pressedIndex = -1
    this._totalPages = next
    this._currentPage = this._normalizePage(this._currentPage)
    this._syncJump()
    this.markNeedsLayout()
  }

  visitChildren(visitor: (child: RenderObject) => void): void {
    if (this._sizes) visitor(this._sizes)
    if (this._jumper) visitor(this._jumper)
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const style = derivePaginationStyle(context.theme)
    const rects = this._segmentRects(style, context.theme.fontFamily, constraints.maxWidth)
    const last = rects.at(-1)
    const width = last ? last.x + last.width : 0
    this.size = constrainSize(constraints, {
      width,
      height: style.height,
    })
    for (const child of [this._sizes, this._jumper]) {
      if (!child) continue
      const rect = rects.find(r => r.segment.kind === (child === this._sizes ? 'sizes' : 'jumper'))
      child.visible = !!rect
      if (!rect) continue
      const w = child === this._jumper ? 60 : rect.width
      const h = Math.max(0, this.size.height - 4)
      child.layout({ minWidth: w, maxWidth: w, minHeight: h, maxHeight: h }, true, context)
      child.offset = { x: rect.x + rect.width - w, y: 2 }
    }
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

    const clip = this.size.width < 140
    if (clip) dl.pushClip(x, y, this.size.width, this.size.height)
    for (const rect of rects) {
      const { segment, index } = rect
      const segX = x + rect.x
      if (segment.kind === 'sizes' || segment.kind === 'jumper') {
        const child = segment.kind === 'sizes' ? this._sizes : this._jumper
        if (segment.kind === 'jumper') dl.fillText(segment.label, segX, y + this.size.height / 2,
          colors.summaryText, style.fontSize, theme.fontFamily, 'left', 'middle')
        if (child?.visible) child.paint(context, { x: x + child.offset.x, y: y + child.offset.y })
        continue
      }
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
    if (clip) dl.popClip()
  }

  onPointerDown(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    if (this.isDisabled) return
    if (!this.hitTest(event.position)) {
      return
    }
    const hit = this._segmentAt(event.position.x)
    if (!hit || hit.segment.disabled) return
    this.requestFocus()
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
    this._closing = true
    this.onPaginationChange = undefined
    this.onPageSizeChange = undefined
    super.dispose()
    this.onChange = undefined
  }

  protected override onDisabledStateChanged(disabled: boolean, _previous: ControlInteractionSnapshot): void {
    if (this._sizes) this._sizes.disabled = disabled
    if (this._jumper) this._jumper.disabled = disabled || this._total === 0
    if (!disabled) return
    this._hoveredIndex = -1
    this._pressedIndex = -1
  }

  override cursorAt(position: Offset) {
    const hit = this._segmentAt(position.x)
    return hit && !hit.segment.disabled ? 'pointer' : super.cursorAt(position)
  }

  private _goToPage(page: number, reason: 'page' | 'jump' = 'page'): void {
    const previous = this.currentPage
    const next = this._normalizePage(page)
    if (next === this._currentPage) return
    this._pressedIndex = -1
    this._currentPage = next
    this._syncJump()
    this.markNeedsLayout()
    this._notify(reason, previous)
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
      if (segment.kind !== 'page' && segment.kind !== 'prev' && segment.kind !== 'next') continue
      if (localX >= x && localX < x + width) return { segment, index }
    }
  }

  private _segmentRects(style: PaginationStyleTokens, fontFamily: string, limit = this.size.width) {
    const rects = this._segments().map(segment => ({
      segment, width: this._segmentWidth(style, fontFamily, segment), x: 0, index: 0,
    }))
    const measure = () => rects.reduce((w, item) => w + item.width + style.itemGap, -style.itemGap)
    for (const kind of ['summary', 'total', 'ellipsis', 'page', 'jumper', 'sizes']) {
      if (measure() <= limit + 1e-6) break
      for (let i = rects.length - 1; i >= 0; i--) {
        const segment = rects[i]!.segment
        if (segment.kind === kind && !(segment.kind === 'page' && segment.selected)) rects.splice(i, 1)
      }
    }
    if (measure() > limit + 1e-6) {
      for (const rect of rects) {
        if (rect.segment.kind === 'prev' || rect.segment.kind === 'next') {
          rect.segment.label = rect.segment.kind === 'prev' ? '‹' : '›'
          rect.width = style.minItemWidth
        }
      }
    }
    const overflow = measure() - limit
    if (overflow > 0 && rects.length) {
      const available = Math.max(0, limit - style.itemGap * (rects.length - 1))
      const ratio = available / Math.max(1, rects.reduce((sum, r) => sum + r.width, 0))
      for (const rect of rects) rect.width *= ratio
    }
    let x = 0
    rects.forEach((rect, index) => {
      rect.x = x
      rect.index = index
      x += rect.width + style.itemGap
    })
    return rects
  }

  private _segmentWidth(style: PaginationStyleTokens, fontFamily: string, segment: PaginationSegment): number {
    if (segment.kind === 'sizes') return 112
    if (segment.kind === 'jumper') return 68 + TextMeasurer.measureWidth(segment.label, style.fontSize, fontFamily)
    const textWidth = TextMeasurer.measureWidth(segment.label, style.fontSize, fontFamily)
    if (segment.kind === 'summary') return textWidth + style.itemPaddingH
    if (segment.kind === 'ellipsis') return Math.max(style.minItemWidth * 0.5, textWidth + style.itemPaddingH)
    return Math.max(style.minItemWidth, textWidth + style.itemPaddingH * 2)
  }

  private _segments(): PaginationSegment[] {
    const segments: PaginationSegment[] = []
    for (const region of this._regions) {
      switch (region) {
        case 'prev': segments.push({ kind: 'prev', label: '上一页', disabled: this.currentPage <= 1 }); break
        case 'next': segments.push({ kind: 'next', label: '下一页', disabled: this.currentPage >= this.totalPages }); break
        case 'pager': segments.push(...this._visiblePages()); break
        case 'summary':
          if (this._showSummary) segments.push({ kind: 'summary', label: `第 ${this.currentPage} / ${this.totalPages} 页` })
          break
        case 'total':
          if (this._total !== undefined) segments.push({ kind: 'total', label: `共 ${this._total} 条` })
          break
        case 'sizes': if (this._sizes) segments.push({ kind: 'sizes', label: '' }); break
        case 'jumper': if (this._jumper) segments.push({ kind: 'jumper', label: '跳至' }); break
      }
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
      disabled: this.isDisabled || this._total === 0,
    }
  }

  private _normalizePage(page: number): number {
    const next = Math.floor(page) || 1
    return Math.max(1, Math.min(this._totalPages, next))
  }
}
