import { paintFocusOutline } from '../rendering/focus_ring'
import { RenderScrollBox } from '../layout/render_scroll_box'
import { paintSelectionBand } from '../rendering/selection_painter'
import { deriveSelectionSurface } from '../theme/selection_style'
import { paintChromeStrip, paintHeaderState } from '../rendering/surface_material'
// Table: 虚拟滚动表格
// 只渲染可见行，支持列排序、行选中、行 hover

import { type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { paintHBar, paintVBar, resolveScrollbarGeometryForState, type ScrollbarGeometry } from '../rendering/scrollbar'
import { fitSingleLineText, paintSingleLineText } from '../rendering/text_painter'
import {
  deriveScrollbarStyle,
  deriveTableRowStyle,
  resolveBgColor,
  resolveMutedSortArrowColor,
  resolveTextColor,
  type TableRowStyleTokens,
  type ScrollbarStyleTokens,
} from '../theme/component_styles'
import { RenderObject, constrainSize, type BoxConstraints, type LayoutContext, type Offset } from '../core/render_object'
import type { ResolvedTheme, Color } from '../theme/theme'
import type { PointerEvent, WheelPointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import { pointerKey } from '../gestures/pointer_identity'
import { ScrollbarAxisController } from '../gestures/scrollbar_interaction_controller'
import { calcFixedVirtualRange } from '../virtualization/fixed_virtual_range'
import { ScrollController } from '../virtualization/scroll_controller'
import { FocusManager } from '../core/focus_manager'
import { TextMeasurer } from '../core/text_measurer'
import type { Focusable } from '../core/focus_manager'
import { SelectionController } from '../core/selection_controller'
import { ImGuiDarkTheme } from '../theme/default_theme'
import type { GridCellTextOverflow } from './grid/grid_types'

// Ignore subpixel accumulation from summing equally sized flexible columns.
const TABLE_GEOMETRY_EPSILON = 1e-7

export interface TableColumn<T = any> {
  key: string
  title: string
  width?: number          // 固定宽度，不设则平均分配
  minWidth?: number
  align?: 'left' | 'center' | 'right'
  cellTextOverflow?: GridCellTextOverflow
  sortable?: boolean
  render?: (value: any, row: T, rowIndex: number) => string  // 自定义渲染文字
  renderColor?: (value: any, row: T, context: TableCellColorContext) => Color
}

export interface TableCellColorContext {
  theme: ResolvedTheme
  backgroundColor: Color
  rowIndex: number
  columnKey: string
  columnIndex: number
  selected: boolean
  hovered: boolean
  focused: boolean
}

export type SortOrder = 'asc' | 'desc' | null
export type TableSortOrder = SortOrder

export interface TableSortState {
  key: string
  order: TableSortOrder
}

export class RenderTable<T extends Record<string, any> = any> extends RenderScrollBox implements InteractiveRenderObject, Focusable {
  rowHeight: number
  headerHeight: number
  selectedRows: Set<number>
  onRowClick?: (row: T, index: number) => void
  onSortChange?: (sort: TableSortState) => void

  private _columns: TableColumn<T>[]
  private _rows: T[]
  private _sortedRowsCache?: { key: string; order: SortOrder; source: T[]; values: unknown[]; sorted: T[] }
  private _scroll = new ScrollController()
  private _hoveredRow = -1
  private _focused = false
  private _focusedRow = -1       // 键盘焦点行
  private _rowSelection = new SelectionController()
  private _sortState: TableSortState = { key: '', order: null }
  private readonly _vScrollbarController = new ScrollbarAxisController('vertical')
  private readonly _hScrollbarController = new ScrollbarAxisController('horizontal')
  private readonly _vScrollbar = this._vScrollbarController.state
  private readonly _hScrollbar = this._hScrollbarController.state
  private _colWidthsState: number[] = []
  private _cachedContentWidth?: number
  private _previousHeightWithoutHBar?: number
  private _resizingCol = -1
  private _resizeStartX = 0
  private _resizeStartW = 0
  private _resizeCurrentX = 0
  private _usesThemeRowHeight: boolean
  private _usesThemeHeaderHeight: boolean
  private _cellTextOverflow: GridCellTextOverflow

  constructor(opts: RenderBoxOptions & {
    columns: TableColumn<T>[]
    rows: T[]
    rowHeight?: number
    headerHeight?: number
    cellTextOverflow?: GridCellTextOverflow
    onRowClick?: (row: T, index: number) => void
    onSortChange?: (sort: TableSortState) => void
  }) {
    super(opts)
    this._columns = opts.columns
    this._rows = opts.rows
    this._usesThemeRowHeight = opts.rowHeight === undefined
    this._usesThemeHeaderHeight = opts.headerHeight === undefined
    const _defaultRowStyle = deriveTableRowStyle(ImGuiDarkTheme)
    this.rowHeight = opts.rowHeight ?? _defaultRowStyle.rowHeight
    this.headerHeight = opts.headerHeight ?? _defaultRowStyle.headerHeight
    this._cellTextOverflow = opts.cellTextOverflow ?? 'ellipsis'
    this.onRowClick = opts.onRowClick
    this.onSortChange = opts.onSortChange
    this.selectedRows = this._rowSelection.selectedItems
    FocusManager.instance.register(this)
  }

  get columns(): TableColumn<T>[] { return this._columns }
  set columns(columns: TableColumn<T>[]) {
    if (columns === this._columns) return
    this._columns = columns
    this._colWidthsState = []
    this._cachedContentWidth = undefined
    this._resizingCol = -1
    this._syncDataState()
    this.markNeedsPaint()
  }

  get rows(): T[] { return this._rows }
  set rows(rows: T[]) {
    if (rows === this._rows) return
    this._rows = rows
    this._sortedRowsCache = undefined
    this._syncDataState()
    this.markNeedsPaint()
  }

  get sortState(): TableSortState { return { ...this._sortState } }
  set sortState(sortState: TableSortState) {
    const normalized = this._normalizeSortState(sortState)
    if (normalized.key === this._sortState.key && normalized.order === this._sortState.order) return
    this._sortState = normalized
    this._syncDataState()
    this.markNeedsPaint()
  }

  get cellTextOverflow(): GridCellTextOverflow { return this._cellTextOverflow }
  set cellTextOverflow(value: GridCellTextOverflow) {
    const next = value === 'clip' ? 'clip' : 'ellipsis'
    if (next === this._cellTextOverflow) return
    this._cellTextOverflow = next
    this.markNeedsPaint()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  debugState(): {
    scrollX: number
    scrollY: number
    hoveredRow: number
    focusedRow: number
    sortState: TableSortState
    rowHeight: number
    headerHeight: number
    colWidths: number[]
  } {
    return {
      scrollX: this._scrollX,
      scrollY: this._scrollY,
      hoveredRow: this._hoveredRow,
      focusedRow: this._focusedRow,
      sortState: { ...this._sortState },
      rowHeight: this.rowHeight,
      headerHeight: this.headerHeight,
      colWidths: [...this._colWidths()],
    }
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    this._syncThemeMetrics(context.theme)
    this.size = constrainSize(constraints, {
      width: constraints.maxWidth === Infinity ? 400 : constraints.maxWidth,
      height: constraints.maxHeight === Infinity ? 300 : constraints.maxHeight,
    })
    if (context.pass === 'measure') return
    this._ensureColumnWidths()
    this._clampState()
  }

  // 计算每列实际宽度
  private _colWidths(): number[] {
    this._ensureColumnWidths()
    return this._colWidthsState
  }

  private _ensureColumnWidths(): void {
    if (this._colWidthsState.length === this.columns.length) return
    const scrollbarW = this._scrollbarWidth()
    const totalW = Math.max(0, this.size.width - scrollbarW)
    const fixed = this.columns.filter(c => c.width).reduce((s, c) => s + c.width!, 0)
    const flexCount = this.columns.filter(c => !c.width).length
    const flexW = flexCount > 0 ? Math.max(60, (totalW - fixed) / flexCount) : 0
    this._colWidthsState = this.columns.map(column => column.width ?? flexW)
    this._cachedContentWidth = undefined
  }

  private _visibleRows(): T[] {
    const { key, order } = this._sortState
    if (!key || !order) return this.rows

    const cached = this._sortedRowsCache
    // Public rows are mutable. Detect in-place edits/reordering as well as setter updates.
    if (cached && cached.key === key && cached.order === order && cached.source.length === this.rows.length
      && this.rows.every((row, i) => row === cached.source[i] && Object.is(this._sortValue(row[key]), cached.values[i]))) {
      return cached.sorted
    }
    const values = this.rows.map(row => this._sortValue(row[key]))
    const sorted = this.rows.map((row, index) => ({ row, index }))
      .sort((a, b) => {
        const cmp = this._compareValues(values[a.index], values[b.index])
        return cmp === 0 ? a.index - b.index : order === 'asc' ? cmp : -cmp
      }).map(item => item.row)
    this._sortedRowsCache = { key, order, source: this.rows.slice(), values, sorted }
    return sorted
  }

  private _sortValue(value: unknown): unknown {
    return value == null || typeof value === 'number' ? value : String(value)
  }

  private _compareValues(a: unknown, b: unknown): number {
    if (a == null && b == null) return 0
    if (a == null) return -1
    if (b == null) return 1
    if (typeof a === 'number' && typeof b === 'number') return a - b
    return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
  }

  // 总内容高度
  private get _totalContentH(): number {
    return this.rows.length * this.rowHeight
  }

  private get _totalContentW(): number {
    this._ensureColumnWidths()
    const width = this._cachedContentWidth ??= this._colWidthsState.reduce((sum, width) => sum + width, 0)
    const viewW = this._viewW
    return Math.abs(width - viewW) < TABLE_GEOMETRY_EPSILON ? viewW : width
  }

  private get _viewW(): number {
    return this.size.width - this._scrollbarWidth()
  }

  private get _hasHBar(): boolean {
    const width = this._viewW
    return width > 0 && this._totalContentW > width
  }

  private get _viewH(): number {
    return Math.max(0, this.size.height - this.headerHeight - (this._hasHBar ? this._scrollbarWidth() : 0))
  }

  private get _scrollX(): number {
    return this._scroll.scrollX
  }

  private get _scrollY(): number {
    return this._scroll.offset
  }

  private _clampState(): void {
    this._scroll.setScrollX(this._scrollX, { viewportSize: this._viewW, contentSize: this._totalContentW })
    const rowCount = this.rows.length
    const height = this._viewH
    const previous = this._previousHeightWithoutHBar
    const horizontal = this._hasHBar
    // Follow the bottom only when the new bar would cover the focused last row.
    const keepLastVisible = horizontal && previous !== undefined && height < previous &&
      rowCount > 0 && this._focusedRow === rowCount - 1 &&
      this._scrollY + previous >= this._totalContentH - TABLE_GEOMETRY_EPSILON
    this._previousHeightWithoutHBar = horizontal ? undefined : height
    this._scroll.setOffset(keepLastVisible ? this._totalContentH - height : this._scrollY,
      { viewportSize: height, contentSize: this._totalContentH })
    if (this._hoveredRow >= rowCount) this._hoveredRow = -1
    if (this._focusedRow >= rowCount) this._focusedRow = rowCount - 1
    this._rowSelection.clampDiscrete(rowCount)
    if (this._focusedRow < 0 && this._rowSelection.focus !== null) this._focusedRow = this._rowSelection.focus
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const dl = new DrawList(context)
    const { x, y } = offset
    const { width: w, height: h } = this.size
    const s = this._rowTokens(context.theme)
    const sb = this._scrollbarTokens(context.theme)
    const colWidths = this._colWidths()
    const scrollbarW = sb.gutterSize
    const viewW = this._viewW
    const bodyY = y + this.headerHeight
    const bodyH = this._viewH

    dl.fillRect(x, y, w, h, s.normalBg, s.frameRounding)
    // Keep state backgrounds out of the frame, including translucent theme borders.
    dl.pushRoundedClip(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2), Math.max(0, s.frameRounding - 1))

    paintChromeStrip(dl, context.theme, x, y, viewW, this.headerHeight, resolveBgColor(s.headerBgState, 'normal'))
    let colX = x - this._scrollX
    for (let ci = 0; ci < this.columns.length; ci++) {
      const col = this.columns[ci]!
      const cw = colWidths[ci]!
      const cellX = colX
      const isSortedColumn = this._sortState.key === col.key && !!this._sortState.order
      const headerState = isSortedColumn ? 'selected' : 'normal'

      if (cellX + cw > x && cellX < x + viewW) {
        const clipX = Math.max(x, cellX)
        const clipW = Math.max(0, Math.min(cellX + cw, x + viewW) - clipX)
        dl.pushClip(clipX, y, clipW, this.headerHeight)

        if (isSortedColumn) {
          paintHeaderState(dl, context.theme, clipX, y, clipW, this.headerHeight, resolveBgColor(s.headerBgState, headerState), true)
        }

        const textRightInset = col.sortable ? s.cellPaddingH + 18 : s.cellPaddingH
        const textClipW = Math.max(0, cw - s.cellPaddingH - textRightInset)
        if (textClipW > 0) {
          paintSingleLineText(dl, {
            text: col.title,
            x: cellX + s.cellPaddingH,
            y: y + this.headerHeight / 2,
            maxWidth: textClipW,
            color: resolveTextColor(s.headerTextState, headerState),
            fontSize: s.fontSize,
            fontFamily: s.fontFamily,
            fontWeight: 600,
          })
        }

        if (col.sortable) {
          const arrowX = cellX + cw - s.cellPaddingH - 8
          const arrowY = y + this.headerHeight / 2
          const arrowColor = resolveTextColor(s.headerArrowText, isSortedColumn ? 'selected' : 'normal')
          if (this._sortState.key === col.key && this._sortState.order === 'asc') {
            dl.chevron(arrowX, arrowY, 'up', arrowColor)
          } else if (this._sortState.key === col.key && this._sortState.order === 'desc') {
            dl.chevron(arrowX, arrowY, 'down', arrowColor)
          } else {
            const headerBg = resolveBgColor(s.headerBgState, headerState)
            const mutedArrowColor = resolveMutedSortArrowColor(context.theme, arrowColor, headerBg)
            dl.chevron(arrowX, arrowY - 2.6, 'up', mutedArrowColor)
            dl.chevron(arrowX, arrowY + 2.6, 'down', mutedArrowColor)
          }
        }

        dl.popClip()
      }
      colX += cw
    }

    // Use real column boundaries, never the clipped edge of a partially visible cell.
    const columnEdges: number[] = []
    let edgeX = x - this._scrollX
    for (const width of colWidths) {
      edgeX += width
      if (edgeX > x && edgeX <= x + viewW) columnEdges.push(edgeX)
    }
    dl.pushClip(x, y, viewW, this.headerHeight)
    for (const edge of columnEdges) dl.line(edge, y, edge, bodyY, s.cellSeparatorColor, 0.5)
    if (this._resizingCol >= 0) {
      const guideX = this._resizeCurrentX || x - this._scrollX + colWidths.slice(0, this._resizingCol + 1).reduce((sum, width) => sum + width, 0)
      const separatorX = Math.max(x, Math.min(x + viewW, guideX))
      dl.line(separatorX, y, separatorX, bodyY, s.focusedBorder, 2)
    }
    dl.popClip()

    const visibleRows = this._visibleRows()
    dl.pushClip(x, bodyY, viewW, bodyH)
    const virtualRange = calcFixedVirtualRange({
      itemCount: visibleRows.length,
      itemSize: this.rowHeight,
      viewportSize: bodyH,
      scrollOffset: this._scrollY,
      overscan: 1,
    })

    if (virtualRange.startIndex >= 0) {
      for (let ri = virtualRange.startIndex; ri <= virtualRange.endIndex; ri++) {
        const row = visibleRows[ri]!
        const rowY = bodyY + ri * this.rowHeight - this._scrollY
        const isSelected = this.selectedRows.has(ri)
        const isHovered = this._hoveredRow === ri
        const rowState = { selected: isSelected, hovered: isHovered }
        let rowBg: Color | null = isSelected || isHovered
          ? resolveBgColor(s.rowBgState, rowState)
          : null
        if (rowBg === null && ri % 2 === 1) rowBg = s.stripeBg

        const surface = deriveSelectionSurface(context.theme, isSelected, this.isFocused, isHovered, 1, 'table')
        if (surface) {
          rowBg = surface.fill
          paintSelectionBand(dl, x, rowY, viewW, this.rowHeight, surface, 0, isSelected ? surface.edge : null)
        } else if (rowBg) dl.fillRect(x, rowY, viewW, this.rowHeight, rowBg, 0)

        let cellX = x - this._scrollX
        for (let ci = 0; ci < this.columns.length; ci++) {
          const col = this.columns[ci]!
          const cw = colWidths[ci]!

          if (cellX + cw > x && cellX < x + viewW) {
            const clipX = Math.max(x, cellX)
            const clipW = Math.max(0, Math.min(cellX + cw, x + viewW) - clipX)
            const contentX = clipX + 1
            const contentW = Math.max(0, clipW - 2)
            dl.pushClip(contentX, rowY, contentW, this.rowHeight)

            const rawVal = row[col.key]
            const text = col.render ? col.render(rawVal, row, ri) : String(rawVal ?? '')
            const color = col.renderColor
              ? col.renderColor(rawVal, row, {
                theme: context.theme,
                backgroundColor: rowBg ?? s.normalBg,
                rowIndex: ri,
                columnKey: col.key,
                columnIndex: ci,
                selected: isSelected,
                hovered: isHovered,
                focused: this._focused && this._focusedRow === ri,
              })
              : surface?.text ?? resolveTextColor(s.rowTextState, rowState)

            const align = col.align ?? 'left'
            let textX = cellX + s.cellPaddingH
            if (align === 'center') textX = cellX + cw / 2
            else if (align === 'right') textX = cellX + cw - s.cellPaddingH

            const paintText = this._resolvePaintText(
              text,
              col.cellTextOverflow ?? this._cellTextOverflow,
              Math.max(0, cw - s.cellPaddingH * 2),
              s.fontSize,
              s.fontFamily,
            )
            dl.fillText(paintText, textX, rowY + this.rowHeight / 2, color, s.fontSize, s.fontFamily, align, 'middle')
            dl.popClip()
          }
          cellX += cw
        }
      }
      // Paint each shared edge once, after every row background, so stripes and
      // interaction fills cannot erase any part of the grid.
      const gridTop = Math.max(bodyY, bodyY + virtualRange.startIndex * this.rowHeight - this._scrollY)
      const gridBottom = Math.min(bodyY + bodyH, bodyY + (virtualRange.endIndex + 1) * this.rowHeight - this._scrollY)
      for (const edge of columnEdges) dl.line(edge, gridTop, edge, gridBottom, s.cellSeparatorColor, 0.5)
      for (let ri = virtualRange.startIndex; ri <= virtualRange.endIndex; ri++) {
        const relativeBottom = (ri + 1) * this.rowHeight - this._scrollY
        const bottom = bodyY + relativeBottom
        if (relativeBottom > 0 && relativeBottom <= bodyH) {
          dl.line(x, bottom, x + viewW, bottom, s.rowSeparatorColor, 0.5)
        }
      }
      if (this._focused && this._focusedRow >= virtualRange.startIndex && this._focusedRow <= virtualRange.endIndex && FocusManager.keyboardFocusVisible) {
        const rowY = bodyY + this._focusedRow * this.rowHeight - this._scrollY
        paintFocusOutline(dl, context.theme, x + 1, rowY + 1, Math.max(0, viewW - 2), Math.max(0, this.rowHeight - 2), resolveBgColor(s.rowBorderState, 'focused'), 0)
      }
    }

    dl.popClip()
    dl.line(x, bodyY, x + viewW, bodyY, s.rowSeparatorColor, 0.5)
    paintVBar({
      dl,
      style: sb,
      trackX: x + viewW,
      trackY: bodyY,
      trackW: scrollbarW,
      trackH: bodyH,
      viewSize: this._viewH,
      contentSize: this._totalContentH,
      scrollOffset: this._scrollY,
      state: this._vScrollbar,
    })
    paintHBar({
      dl,
      style: sb,
      trackX: x,
      trackY: bodyY + bodyH,
      trackW: viewW,
      trackH: scrollbarW,
      viewSize: this._viewW,
      contentSize: this._totalContentW,
      scrollOffset: this._scrollX,
      state: this._hScrollbar,
    })
    dl.popClip()
    // The frame owns the perimeter and must remain above all content and gutters.
    dl.strokeRect(x, y, w, h, s.windowBorder, 1, s.frameRounding)
  }

  // ---- 交互 ----

  private _rowAtPoint(point: Offset): number {
    const g = this.globalOffset
    const bodyY = g.y + this.headerHeight
    if (
      point.x < g.x ||
      point.x >= g.x + this._viewW ||
      point.y < bodyY ||
      point.y >= bodyY + this._viewH
    ) return -1
    const relY = point.y - bodyY + this._scrollY
    if (relY < 0) return -1
    const ri = Math.floor(relY / this.rowHeight)
    return ri < this.rows.length ? ri : -1
  }

  private _vScrollbarGeometry(): ScrollbarGeometry {
    const g = this.globalOffset
    const scrollbarW = this._scrollbarWidth()
    return resolveScrollbarGeometryForState({
      axis: 'vertical',
      trackRect: { x: g.x + this._viewW, y: g.y + this.headerHeight, width: scrollbarW, height: this._viewH },
      viewportSize: this._viewH,
      contentSize: this._totalContentH,
      scrollOffset: this._scrollY,
      style: deriveScrollbarStyle(this.currentTheme),
      state: this._vScrollbar,
    })
  }

  private _hScrollbarGeometry(): ScrollbarGeometry {
    const g = this.globalOffset
    const scrollbarW = this._scrollbarWidth()
    return resolveScrollbarGeometryForState({
      axis: 'horizontal',
      trackRect: { x: g.x, y: g.y + this.headerHeight + this._viewH, width: this._viewW, height: scrollbarW },
      viewportSize: this._viewW,
      contentSize: this._totalContentW,
      scrollOffset: this._scrollX,
      style: deriveScrollbarStyle(this.currentTheme),
      state: this._hScrollbar,
    })
  }

  private _inHeader(p: Offset): boolean {
    const g = this.globalOffset
    return p.y >= g.y && p.y <= g.y + this.headerHeight &&
           p.x >= g.x && p.x <= g.x + this._viewW
  }

  private _resizeColAt(p: Offset): number {
    if (!this._inHeader(p)) return -1
    const g = this.globalOffset
    const threshold = 4
    const colWidths = this._colWidths()
    let separatorX = g.x - this._scrollX
    for (let index = 0; index < this.columns.length; index++) {
      separatorX += colWidths[index]!
      if (
        separatorX >= g.x &&
        separatorX <= g.x + this._viewW &&
        Math.abs(p.x - separatorX) <= threshold
      ) return index
    }
    return -1
  }

  private _colAtX(globalX: number): number {
    const g = this.globalOffset
    if (globalX >= g.x + this._viewW) return -1
    const colWidths = this._colWidths()
    let cx = g.x - this._scrollX
    for (let i = 0; i < this.columns.length; i++) {
      cx += colWidths[i]!
      if (globalX < cx) return i
    }
    return -1
  }

  private _cellText(row: T, rowIndex: number, column: TableColumn<T>): string {
    const rawVal = row[column.key]
    return column.render ? column.render(rawVal, row, rowIndex) : String(rawVal ?? '')
  }

  private _resolvePaintText(
    text: string,
    overflow: GridCellTextOverflow,
    maxWidth: number,
    fontSize: number,
    fontFamily: string,
  ): string {
    if (overflow !== 'ellipsis') return text
    return fitSingleLineText(text, maxWidth, fontSize, fontFamily).text
  }

  private _syncOverflowTooltip(position: Offset): void {
    this.tooltip = undefined
    const rowIndex = this._rowAtPoint(position)
    if (rowIndex < 0) return
    const colIndex = this._colAtX(position.x)
    const column = this.columns[colIndex]
    const row = this._visibleRows()[rowIndex]
    if (!column || !row) return

    const text = this._cellText(row, rowIndex, column)
    if (!text) return

    const s = this._rowTokens(this.currentTheme)
    const columnWidth = this._colWidths()[colIndex] ?? column.width ?? 0
    const availableWidth = Math.max(0, columnWidth - s.cellPaddingH * 2)
    if (TextMeasurer.measureWidth(text, s.fontSize, s.fontFamily) > availableWidth) {
      this.tooltip = text
    }
  }

  private _captureDrag(event: PointerEvent): void {
    event.stopPropagation?.()
    event.setPointerCapture?.()
  }

  private _hasCapturedDrag(): boolean {
    return this._resizingCol >= 0 || this._vScrollbar.dragging || this._hScrollbar.dragging
  }

  onPointerDown(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    if (!this.hitTest(e.position)) {
      FocusManager.instance.clearFocus()
      this._focusedRow = -1
      return
    }

    const key = pointerKey(e)
    const verticalResult = this._vScrollbarController.beginPointer(
      e.position,
      this._vScrollbarGeometry(),
      key,
    )
    if (verticalResult.handled) {
      e.stopPropagation?.()
      e.preventActivation?.()
      if (verticalResult.capturePointer) e.setPointerCapture?.()
      if (verticalResult.scrollOffset !== undefined) {
        this._scroll.setOffset(verticalResult.scrollOffset, {
          viewportSize: this._viewH,
          contentSize: this._totalContentH,
        })
      }
      this.markNeedsPaint()
      return
    }

    const horizontalResult = this._hScrollbarController.beginPointer(
      e.position,
      this._hScrollbarGeometry(),
      key,
    )
    if (horizontalResult.handled) {
      e.stopPropagation?.()
      e.preventActivation?.()
      if (horizontalResult.capturePointer) e.setPointerCapture?.()
      if (horizontalResult.scrollOffset !== undefined) {
        this._scroll.setScrollX(horizontalResult.scrollOffset, {
          viewportSize: this._viewW,
          contentSize: this._totalContentW,
        })
      }
      this.markNeedsPaint()
      return
    }

    const resizeCol = this._resizeColAt(e.position)
    if (resizeCol >= 0) {
      this._captureDrag(e)
      this._resizingCol = resizeCol
      this._resizeStartX = e.position.x
      this._resizeStartW = this._colWidths()[resizeCol]!
      this._resizeCurrentX = e.position.x
      return
    }

    if (this._inHeader(e.position)) {
      const ci = this._colAtX(e.position.x)
      if (ci >= 0 && this.columns[ci]?.sortable) {
        const col = this.columns[ci]!
        if (this._sortState.key === col.key) {
          this._sortState.order = this._sortState.order === 'asc' ? 'desc' : this._sortState.order === 'desc' ? null : 'asc'
        } else {
          this._sortState = { key: col.key, order: 'asc' }
        }
        this._clampState()
        this.onSortChange?.({ ...this._sortState })
        this.markNeedsPaint()
      }
      return
    }

    const ri = this._rowAtPoint(e.position)
    const visibleRows = this._visibleRows()
    if (ri >= 0) {
      if (e.shiftKey && this._rowSelection.anchor !== null) {
        this._rowSelection.extendDiscreteRange(ri)
      } else if (e.ctrlKey || e.metaKey) {
        this._rowSelection.toggle(ri)
      } else {
        this._rowSelection.selectOnly(ri)
      }
      this._focusedRow = ri
      this._rowSelection.setFocus(ri)
      this._scrollToRow(ri)
      this.onRowClick?.(visibleRows[ri]!, ri)
      FocusManager.instance.setFocus(this)
      this.markNeedsPaint()
    }
  }

  private _syncDataState(): void {
    this._sortState = this._normalizeSortState(this._sortState)
    this._clampState()
  }

  private _normalizeSortState(sortState: TableSortState): TableSortState {
    if (!sortState.key || !sortState.order) return { key: '', order: null }
    const column = this._columns.find(col => col.key === sortState.key)
    if (!column?.sortable) return { key: '', order: null }
    return { key: sortState.key, order: sortState.order }
  }

  setSelectedRows(rows: Iterable<number>): void {
    const nextRows = new Set<number>()
    const rowCount = this.rows.length
    for (const row of rows) {
      if (row >= 0 && row < rowCount) nextRows.add(row)
    }
    const changed = nextRows.size !== this.selectedRows.size || [...nextRows].some(row => !this.selectedRows.has(row))
    if (!changed) return
    this._rowSelection.replaceSelected(nextRows)
    const nextRowList = [...nextRows]
    if (!nextRows.has(this._focusedRow)) this._focusedRow = nextRowList[0] ?? -1
    if (this._focused) this._rowSelection.setFocus(this._focusedRow >= 0 ? this._focusedRow : null)
    this.markNeedsPaint()
  }

  onPointerMove(e: PointerEvent): void {
    this.tooltip = undefined
    if (this._resizingCol >= 0) {
      e.stopPropagation?.()
      this._resizeCurrentX = e.position.x
      this.markNeedsPaint()
      return
    }

    if (this._vScrollbar.dragging) {
      const result = this._vScrollbarController.updatePointer(
        e.position,
        this._vScrollbarGeometry(),
        pointerKey(e),
      )
      if (!result.handled) return
      e.stopPropagation?.()
      this._scroll.setOffset(result.scrollOffset ?? this._scrollY, {
        viewportSize: this._viewH,
        contentSize: this._totalContentH,
      })
      this.markNeedsPaint()
      return
    }

    if (this._hScrollbar.dragging) {
      const result = this._hScrollbarController.updatePointer(
        e.position,
        this._hScrollbarGeometry(),
        pointerKey(e),
      )
      if (!result.handled) return
      e.stopPropagation?.()
      this._scroll.setScrollX(result.scrollOffset ?? this._scrollX, {
        viewportSize: this._viewW,
        contentSize: this._totalContentW,
      })
      this.markNeedsPaint()
      return
    }

    const verticalHoverChanged = this._vScrollbarController.updateHover(e.position, this._vScrollbarGeometry())
    const horizontalHoverChanged = this._hScrollbarController.updateHover(e.position, this._hScrollbarGeometry())
    if (verticalHoverChanged || horizontalHoverChanged) this.markNeedsPaint()

    const ri = this._rowAtPoint(e.position)
    if (ri !== this._hoveredRow) {
      this._hoveredRow = ri
      this.markNeedsPaint()
    }
    this._syncOverflowTooltip(e.position)
  }

  onPointerUp(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    const key = pointerKey(e)
    if ((this._vScrollbar.dragging && !this._vScrollbarController.ownsPointer(key)) ||
      (this._hScrollbar.dragging && !this._hScrollbarController.ownsPointer(key))) return
    const resizedCol = this._resizingCol
    if (this._hasCapturedDrag()) {
      e.stopPropagation?.()
      e.releasePointerCapture?.()
    }
    if (resizedCol >= 0) {
      const minWidth = this.columns[resizedCol]?.minWidth ?? 40
      this._colWidthsState[resizedCol] = Math.max(minWidth, this._resizeStartW + e.position.x - this._resizeStartX)
      this._cachedContentWidth = undefined
      this._clampState()
      this.markNeedsPaint()
    }
    this._resizingCol = -1
    this._resizeCurrentX = 0
    this._vScrollbarController.endPointer(e.position, this._vScrollbarGeometry(), key)
    this._hScrollbarController.endPointer(e.position, this._hScrollbarGeometry(), key)
  }

  onPointerCancel(e: PointerEvent): void {
    const key = pointerKey(e)
    if ((this._vScrollbar.dragging && !this._vScrollbarController.ownsPointer(key)) ||
      (this._hScrollbar.dragging && !this._hScrollbarController.ownsPointer(key))) return
    if (this._hasCapturedDrag()) {
      e.stopPropagation?.()
      e.releasePointerCapture?.()
    }
    this._resizingCol = -1
    this._resizeCurrentX = 0
    this._vScrollbarController.cancelPointer(key)
    this._hScrollbarController.cancelPointer(key)
    this._hoveredRow = -1
    this.tooltip = undefined
    this.markNeedsPaint()
  }

  onPointerLeave(_e: PointerEvent): void {
    const verticalHoverChanged = this._vScrollbarController.clearHover()
    const horizontalHoverChanged = this._hScrollbarController.clearHover()
    const hadHover = verticalHoverChanged || horizontalHoverChanged || this._hoveredRow !== -1
    this._hoveredRow = -1
    this.tooltip = undefined
    if (hadHover) this.markNeedsPaint()
  }

  // ---- Focusable ----
  get isFocused(): boolean { return this._focused }
  focusIn(): void {
    this._focused = true
    if (this._focusedRow < 0 && this.rows.length) {
      this._focusedRow = this.selectedRows.values().next().value ?? 0
    }
    if (this._focusedRow >= 0) this._rowSelection.setFocus(this._focusedRow)
    this.markNeedsPaint()
  }
  focusOut(): void {
    this._focused = false
    this._focusedRow = -1
    this._rowSelection.clearRange(null)
    this.markNeedsPaint()
  }

  onKeyDown(event: KeyboardEvent): boolean {
    const visibleRows = this._visibleRows()
    if ((event.ctrlKey || event.metaKey) && event.key === 'a') {
      event.preventDefault()
      this._rowSelection.selectAllDiscrete(visibleRows.length, { focus: this._focusedRow >= 0 ? this._focusedRow : null })
      if (this._focusedRow < 0 && visibleRows.length > 0) this._focusedRow = this._rowSelection.focus ?? (visibleRows.length - 1)
      this.markNeedsPaint()
      return true
    }
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return false
    event.preventDefault()
    const dir = event.key === 'ArrowUp' ? -1 : 1
    const next = this._rowSelection.moveDiscreteFocus(dir, visibleRows.length, {
      extend: event.shiftKey,
      preserveSelection: event.ctrlKey || event.metaKey,
    })
    if (next === null || next === this._focusedRow) return true

    this._focusedRow = next
    if (!event.shiftKey && !event.ctrlKey && !event.metaKey) {
      this.onRowClick?.(visibleRows[next]!, next)
    }
    this._scrollToRow(next)
    this.markNeedsPaint()
    return true
  }

  private _scrollToRow(ri: number): void {
    this._scroll.scrollToIndex({
      itemCount: this.rows.length,
      itemSize: this.rowHeight,
      viewportSize: this._viewH,
      index: ri,
      align: 'nearest',
    })
  }
  override onWheel(e: WheelPointerEvent): boolean {
    if (!this.hitTest(e.position)) return false
    this.tooltip = undefined
    return this.scrollByWheel(e)
  }

  applyScroll(e: WheelPointerEvent): boolean {
    const canScrollX = this._hasHBar
    const canScrollY = this._totalContentH > this._viewH
    const beforeX = this._scroll.scrollX
    const beforeY = this._scroll.scrollY
    if (e.deltaX !== 0) {
      this._scroll.scrollByX(e.deltaX, { viewportSize: this._viewW, contentSize: this._totalContentW })
    }
    if (e.deltaY !== 0) {
      this._scroll.scrollBy(e.deltaY, { viewportSize: this._viewH, contentSize: this._totalContentH })
    }
    if (this._scroll.scrollX === beforeX && this._scroll.scrollY === beforeY) {
      return (e.deltaX !== 0 && canScrollX) || (e.deltaY !== 0 && canScrollY)
    }
    this.markNeedsPaint()
    return true
  }

  private _syncThemeMetrics(theme: ResolvedTheme): void {
    const s = this._rowTokens(theme)
    if (this._usesThemeRowHeight) this.rowHeight = s.rowHeight
    if (this._usesThemeHeaderHeight) this.headerHeight = s.headerHeight
  }

  private _rowTokens(theme: ResolvedTheme): TableRowStyleTokens {
    return deriveTableRowStyle(theme)
  }

  private _scrollbarTokens(theme: ResolvedTheme): ScrollbarStyleTokens {
    return deriveScrollbarStyle(theme)
  }

  private _scrollbarWidth(theme: ResolvedTheme = this.currentTheme): number {
    return this._scrollbarTokens(theme).gutterSize
  }

  dispose(): void {
    this._sortedRowsCache = undefined
    FocusManager.instance.unregister(this)
    this._vScrollbarController.reset()
    this._hScrollbarController.reset()
    this._hoveredRow = -1
    this._focused = false
    this._focusedRow = -1
    this._rowSelection.clearRange(null)
    super.dispose()
  }
}
