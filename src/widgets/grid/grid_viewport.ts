import { indexAtOffset } from '../../virtualization/offset_index'
import { pointInRect } from '../../core/geometry'
import {
  resolveScrollbarGeometryForState,
  type ScrollbarGeometry,
} from '../../rendering/scrollbar'
import { ScrollbarAxisController } from '../../gestures/scrollbar_interaction_controller'
import { constrainSize, type Offset, type BoxConstraints } from '../../core/render_object'
import type { ResolvedTheme } from '../../theme/theme'
import {
  deriveGridCellStyle,
  deriveScrollbarStyle,
  type GridFilterPopupStyleTokens,
  type GridHeaderActionStyleTokens,
  type ScrollbarStyleTokens,
} from '../../theme/component_styles'
import { calcFixedVirtualRange, scrollToFixedIndex } from '../../virtualization/fixed_virtual_range'
import { VariableVirtualizer } from '../../virtualization/variable_virtual_range'
import { ScrollController } from '../../virtualization/scroll_controller'
import { ImGuiDarkTheme } from '../../theme/default_theme'
import { clampRectToPopupViewport, type PopupViewport } from '../../core/popup_manager'
import {
  gridHeaderActionRectContains,
  intersectGridHeaderActionRect,
  resolveGridHeaderActionLayout,
} from './grid_header_actions'
import type { GridColumnDef, GridGroupDef, GridSortState } from './grid_types'

export interface GridColumnSizingOptions<T extends Record<string, any> = any> {
  preferredWidth?: (column: GridColumnDef<T>, colIndex: number) => number
}

export const GRID_COLUMN_RESIZE_HANDLE_SIZE = 4

// Fractional column widths can sum to just over the viewport width.
const GRID_GEOMETRY_EPSILON = 1e-7
export interface GridColumnClip {
  colIndex: number
  columnX: number
  clipX: number
  clipW: number
}

export class GridViewport<T extends Record<string, any> = any> {
  rowHeight: number
  headerHeight: number
  filterRowHeight: number
  footerHeight: number
  readonly vScrollbarController = new ScrollbarAxisController('vertical')
  readonly hScrollbarController = new ScrollbarAxisController('horizontal')
  readonly vScrollbar = this.vScrollbarController.state
  readonly hScrollbar = this.hScrollbarController.state

  resizingCol = -1
  resizeStartX = 0
  resizeStartW = 0
  resizeCurrentX = 0
  hoveredResizeCol = -1
  hoveredHeaderCol = -1
  hoveredFilterCol = -1

  draggingCol = -1
  dragColStartX = 0
  dropTargetCol = -1

  private _variableRows?: VariableVirtualizer<unknown>
  private readonly _scroll = new ScrollController()
  private _colWidths: number[] = []
  private _starts = new Float64Array(1)
  private _clips?: {
    x: number; width: number; scroll: number; left: number; right: number; count: number
    visible: readonly GridColumnClip[]
  }
  private _size = { width: 600, height: 400 }
  private _usesThemeRowHeight: boolean
  private _usesThemeHeaderHeight: boolean
  private _scrollbarWidth: number
  private _scrollbarStyle: ScrollbarStyleTokens
  private readonly _fitRows: number
  private _minRowHeight: number
  private _reserveScrollbars: boolean
  private readonly _autoHorizontalGutter: boolean
  private _horizontalOverflow?: boolean
  private _heightWithoutHBar?: number
  private _lastColumns: GridColumnDef<T>[] = []
  private _lastVisibleRowCount = 0

  onHorizontalScroll?: () => void
  onScrollChange?: (scrollY: number) => void
  onViewportScroll?: () => void

  constructor(options: {
    rowHeight?: number
    fitRows?: number
    headerHeight?: number
    filterRowHeight?: number
    reserveScrollbars?: boolean
    autoHorizontalGutter?: boolean
    onScrollChange?: (scrollY: number) => void
    footerHeight?: number
  }) {
    const defaultStyle = deriveGridCellStyle(ImGuiDarkTheme)
    this._usesThemeRowHeight = options.rowHeight === undefined
    this._usesThemeHeaderHeight = options.headerHeight === undefined
    this.rowHeight = options.rowHeight ?? defaultStyle.rowHeight
    this._minRowHeight = this.rowHeight
    this._fitRows = Number.isFinite(options.fitRows) ? Math.max(0, Math.floor(options.fitRows!)) : 0
    this.headerHeight = options.headerHeight ?? defaultStyle.headerHeight
    this._scrollbarStyle = deriveScrollbarStyle(ImGuiDarkTheme)
    this._scrollbarWidth = this._scrollbarStyle.gutterSize
    this.filterRowHeight = options.filterRowHeight ?? 0
    this.footerHeight = options.footerHeight ?? 0
    this._reserveScrollbars = options.reserveScrollbars ?? true
    this._autoHorizontalGutter = options.autoHorizontalGutter ?? false
    this.onScrollChange = options.onScrollChange
  }

  get size(): { width: number; height: number } { return { ...this._size } }
  get colWidths(): readonly number[] { return this._colWidths }
  get scrollX(): number { return this._scroll.scrollX }
  get scrollY(): number { return this._scroll.offset }
  get reserveScrollbars(): boolean { return this._reserveScrollbars }
  set reserveScrollbars(value: boolean) { this._reserveScrollbars = value }

  get viewWidth(): number {
    const vertical = this.reserveScrollbars || this._effectiveScrollbarReservation().vertical
    return Math.max(0, this._size.width - (vertical ? this.scrollbarWidth() : 0))
  }

  get viewHeight(): number {
    const horizontal = this._reserveScrollbars === false
      ? this._effectiveScrollbarReservation().horizontal
      : this.reserveHorizontalGutter()
    return Math.max(0, this._size.height - this.headerSectionHeight - this.footerHeight - (horizontal ? this.scrollbarWidth() : 0))
  }

  get headerSectionHeight(): number {
    return this.headerHeight + this.filterRowHeight
  }

  syncThemeMetrics(theme: ResolvedTheme): void {
    const tokens = deriveGridCellStyle(theme)
    if (this._usesThemeRowHeight) this.rowHeight = tokens.rowHeight
    if (this._usesThemeHeaderHeight) this.headerHeight = tokens.headerHeight
    this._scrollbarStyle = deriveScrollbarStyle(theme)
    this._scrollbarWidth = this._scrollbarStyle.gutterSize
    this._horizontalOverflow = undefined
  }

  setRowHeight(value: number): boolean {
    const next = Math.max(1, Number.isFinite(value) ? value : this.rowHeight)
    if (!this._usesThemeRowHeight && next === this._minRowHeight) return false
    this._minRowHeight = next
    this._usesThemeRowHeight = false
    this.rowHeight = next
    return true
  }

  setHeaderHeight(value: number): boolean {
    const next = Math.max(1, Number.isFinite(value) ? value : this.headerHeight)
    if (!this._usesThemeHeaderHeight && next === this.headerHeight) return false
    this._usesThemeHeaderHeight = false
    this.headerHeight = next
    return true
  }

  performLayout(
    constraints: BoxConstraints,
    theme: ResolvedTheme,
    columns: GridColumnDef<T>[],
    sizing: GridColumnSizingOptions<T> = {},
  ): { width: number; height: number } {
    this.syncThemeMetrics(theme)
    this._size = constrainSize(constraints, {
      width: constraints.maxWidth === Infinity ? 600 : constraints.maxWidth,
      height: constraints.maxHeight === Infinity ? 400 : constraints.maxHeight,
    })
    this.initColumnWidths(columns, theme, sizing)
    if (this._fitRows) {
      const minimum = this._usesThemeRowHeight ? this.rowHeight : this._minRowHeight
      const horizontal = this.reserveHorizontalGutter()
      const free = this._size.height - this.headerSectionHeight - this.footerHeight - (horizontal ? this._scrollbarWidth : 0)
      this.rowHeight = Math.max(minimum, Math.floor(free / this._fitRows))
    }
    // Column resizing can clear the width cache before the next layout starts.
    this._heightWithoutHBar = this._autoHorizontalGutter && this._reserveScrollbars && !this.reserveHorizontalGutter()
      ? this.viewHeight : undefined
    return this._size
  }

  focusedEndVisible(itemCount: number, focusedItemIndex: number): boolean {
    const height = this._heightWithoutHBar
    return height !== undefined && height > 0 && itemCount > 0 && focusedItemIndex === itemCount - 1 &&
      this.scrollY + height >= this.totalContentHeight(itemCount) - GRID_GEOMETRY_EPSILON
  }

  resetColumnWidths(): void {
    this.installColumnWidths([])
  }

  // Layout owns its new arrays; callers restoring column order may retain theirs.
  replaceColumnWidths(widths: readonly number[]): void {
    this.installColumnWidths(widths.slice())
  }

  private installColumnWidths(widths: number[]): void {
    this._horizontalOverflow = undefined
    this._colWidths = widths
    this._clips = undefined
    if (this._starts.length !== widths.length + 1) this._starts = new Float64Array(widths.length + 1)
    for (let i = 0; i < widths.length; i++) this._starts[i + 1] = this._starts[i]! + widths[i]!
  }

  initColumnWidths(
    columns: GridColumnDef<T>[],
    theme: ResolvedTheme,
    sizing: GridColumnSizingOptions<T> = {},
  ): void {
    this._lastColumns = columns
    this._horizontalOverflow = undefined
    const totalWidth = this._size.width - (this._reserveScrollbars ? this.scrollbarWidth() : 0)
    const fixed = columns.filter(column => column.width).reduce((sum, column) => sum + (column.width ?? 0), 0)
    const flexCount = columns.filter(column => !column.width).length
    const flexWidth = flexCount > 0 ? Math.max(60, (totalWidth - fixed) / flexCount) : 0
    const nextWidths = this._colWidths.length === columns.length
      ? [...this._colWidths]
      : columns.map(() => 0)
    const stretchColumns: number[] = []

    const preferredWidth = (column: GridColumnDef<T>, colIndex: number): number => {
      const measured = sizing.preferredWidth?.(column, colIndex)
      if (measured !== undefined && Number.isFinite(measured)) {
        return Math.max(this.columnMinWidth(column), measured)
      }
      return Math.max(this.columnMinWidth(column), column.width ?? flexWidth)
    }

    if (this._colWidths.length !== columns.length) {
      for (let index = 0; index < columns.length; index++) {
        const column = columns[index]!
        const mode = column.widthMode ?? 'interactive'
        if (mode === 'stretch') {
          stretchColumns.push(index)
          nextWidths[index] = this.columnMinWidth(column)
        } else if (mode === 'autoContent') {
          nextWidths[index] = preferredWidth(column, index)
        } else {
          nextWidths[index] = Math.max(this.columnMinWidth(column), column.width ?? flexWidth)
        }
      }
      this.installColumnWidths(this.applyStretchColumnWidths(columns, nextWidths, stretchColumns, totalWidth))
      return
    }
    for (let index = 0; index < columns.length; index++) {
      const column = columns[index]!
      const mode = column.widthMode ?? 'interactive'
      if (mode === 'stretch') {
        stretchColumns.push(index)
        nextWidths[index] = Math.max(this.columnMinWidth(column), nextWidths[index] ?? column.width ?? flexWidth)
      } else if (mode === 'autoContent') {
        nextWidths[index] = preferredWidth(column, index)
      } else if (column.width !== undefined) {
        nextWidths[index] = Math.max(this.columnMinWidth(column), column.width)
      }
    }
    this.installColumnWidths(this.applyStretchColumnWidths(columns, nextWidths, stretchColumns, totalWidth))
  }

  /** All body geometry, including group rows, uses display-item indices. */
  rowHeightAt(index: number): number {
    return this._variableRows?.getSize(index) ?? this.rowHeight
  }

  rowOffset(index: number): number {
    return this._variableRows?.prefixIndex.offsetOf(index) ?? index * this.rowHeight
  }

  rowIndexAtOffset(offset: number, count: number): number {
    if (offset < 0 || offset >= this.totalContentHeight(count)) return -1
    return this._variableRows?.prefixIndex.findIndexAtOffset(offset) ?? Math.floor(offset / this.rowHeight)
  }

  setRowSizes(keys: readonly unknown[], heights: readonly number[]): void {
    const rows = this._variableRows ?? new VariableVirtualizer<unknown>({ estimatedItemSize: this.rowHeight })
    const fixedIndex = Math.floor(this.scrollY / this.rowHeight)
    const anchor = this.scrollY <= 0 ? null : this._variableRows ? rows.captureAnchor(this.scrollY)
      : keys[fixedIndex] === undefined ? null
      : { key: keys[fixedIndex], index: fixedIndex, offsetWithinItem: this.scrollY - fixedIndex * this.rowHeight }
    if (keys.length !== rows.keys.length || keys.some((key, i) => key !== rows.keys[i])) {
      const retained = new Set(keys)
      for (const key of rows.keys) if (!retained.has(key)) rows.sizeCache.invalidateKey(key)
      rows.syncItems(keys)
    }
    for (let i = 0; i < heights.length; i++) rows.setMeasuredSizeAt(i, heights[i]!)
    this._variableRows = rows
    this._lastVisibleRowCount = keys.length
    if (anchor && keys.length) {
      const found = rows.sizeCache.getIndex(anchor.key)
      const index = found < 0 ? Math.min(anchor.index, keys.length - 1) : found
      anchor.offsetWithinItem = Math.min(anchor.offsetWithinItem, Math.max(0, rows.getSize(index) - 1))
    }
    this.setScrollY(keys.length, anchor ? rows.preserveAnchor(anchor, this.viewHeight) : this.scrollY)
  }

  updateRowSizes(updates: ReadonlyMap<number, number>): void {
    const rows = this._variableRows
    if (!rows) return
    const anchor = this.scrollY > 0 ? rows.captureAnchor(this.scrollY) : null
    let changed = false
    for (const [index, height] of updates) {
      if (rows.setMeasuredSizeAt(index, height)) changed = true
    }
    if (!changed) return
    if (anchor) {
      const found = rows.sizeCache.getIndex(anchor.key)
      const index = found < 0 ? anchor.index : found
      anchor.offsetWithinItem = Math.min(anchor.offsetWithinItem, Math.max(0, rows.getSize(index) - 1))
    }
    this.setScrollY(rows.itemCount, anchor ? rows.preserveAnchor(anchor, this.viewHeight) : this.scrollY)
  }

  clearRowSizes(): void {
    if (!this._variableRows) return
    const anchor = this._variableRows.captureAnchor(this.scrollY)
    this._variableRows = undefined
    if (anchor) this.setScrollY(this._lastVisibleRowCount,
      anchor.index * this.rowHeight + Math.min(anchor.offsetWithinItem, Math.max(0, this.rowHeight - 1)))
  }

  pageStep(index: number, direction: number, count: number): number {
    if (!this._variableRows) return Math.max(1, Math.floor(this.viewHeight / this.rowHeight) - 1)
    const offset = Math.max(0, Math.min(this.totalContentHeight(count) - 1,
      this.rowOffset(index) + direction * Math.max(1, this.viewHeight - this.rowHeightAt(index))))
    return Math.max(1, Math.abs(this.rowIndexAtOffset(offset, count) - index))
  }

  totalContentHeight(visibleRowCount: number): number {
    return this._variableRows?.totalSize ?? visibleRowCount * this.rowHeight
  }

  totalContentWidth(): number {
    return this._starts[this._colWidths.length]!
  }

  // Configured pins remain intact. At narrow widths release inner pins
  // into the scrollable region, keeping the leading hierarchy first.
  private pinBudget(): number {
    if (this.totalContentWidth() <= this.viewWidth + GRID_GEOMETRY_EPSILON) return this.viewWidth + GRID_GEOMETRY_EPSILON
    return Math.max(0, this.viewWidth - 32)
  }

  canPinColumn(columns: GridColumnDef<T>[], target: number): boolean {
    let width = 0
    for (let index = 0; index < columns.length; index++) {
      const column = columns[index]!
      if (index === target || this.isLeftPinned(column) || column.pinned === 'right') {
        width += this._colWidths[index] ?? column.width ?? this.columnMinWidth(column)
      }
    }
    return width <= this.pinBudget()
  }

  fixedColumnCount(columns: GridColumnDef<T>[]): number {
    let count = 0
    if (!this.isLeftPinned(columns[0])) return 0
    const budget = this.pinBudget()
    while (count < columns.length && this.isLeftPinned(columns[count]) && this.colX(count + 1) <= budget) count++
    return count
  }

  rightFixedColumnCount(columns: GridColumnDef<T>[]): number {
    let count = 0
    let index = columns.length - 1
    if (columns[index]?.pinned !== 'right') return 0
    const budget = this.pinBudget() - this.fixedContentWidth(columns)
    while (index >= 0 && columns[index]?.pinned === 'right' && this.totalContentWidth() - this.colX(index) <= budget) {
      count++
      index--
    }
    return count
  }

  fixedContentWidth(columns: GridColumnDef<T>[]): number {
    return this.colX(this.fixedColumnCount(columns))
  }

  fixedRegionWidth(columns: GridColumnDef<T>[]): number {
    return Math.min(this.fixedContentWidth(columns), this.viewWidth)
  }

  rightFixedContentWidth(columns: GridColumnDef<T>[]): number {
    return this.colX(columns.length) - this.colX(columns.length - this.rightFixedColumnCount(columns))
  }

  rightFixedRegionWidth(columns: GridColumnDef<T>[]): number {
    return Math.min(
      this.rightFixedContentWidth(columns),
      Math.max(0, this.viewWidth - this.fixedRegionWidth(columns)),
    )
  }

  scrollableContentWidth(columns: GridColumnDef<T>[]): number {
    const left = this.fixedContentWidth(columns)
    const right = this.rightFixedContentWidth(columns)
    const content = Math.max(0, this.totalContentWidth() - left - right)
    const available = Math.max(0, this.viewWidth - left - right)
    return Math.abs(content - available) <= GRID_GEOMETRY_EPSILON ? available : content
  }

  scrollableViewWidth(columns: GridColumnDef<T>[]): number {
    return Math.max(0, this.viewWidth - this.fixedRegionWidth(columns) - this.rightFixedRegionWidth(columns))
  }

  /** Preserve boundary containment without measuring the other axis on every frame. */
  scrollByWheel(columns: GridColumnDef<T>[], rows: number, dx: number, dy: number): 'moved' | 'contained' | 'bubble' {
    const x = this.scrollX
    const y = this.scrollY
    if (dx) this.setScrollX(columns, x + dx)
    if (dy) this.setScrollY(rows, y + dy)
    if (x !== this.scrollX || y !== this.scrollY) return 'moved'
    return (dx && this.canScrollX(columns)) || (dy && this.canScrollY(rows)) ? 'contained' : 'bubble'
  }

  canScrollX(columns: GridColumnDef<T>[]): boolean {
    return this.scrollableContentWidth(columns) > this.scrollableViewWidth(columns)
  }

  canScrollY(visibleRowCount: number): boolean {
    return this.totalContentHeight(visibleRowCount) > this.viewHeight
  }

  isFixedColumn(columns: GridColumnDef<T>[], colIndex: number): boolean {
    return this.isLeftFixedColumn(columns, colIndex) || this.isRightFixedColumn(columns, colIndex)
  }

  isLeftFixedColumn(columns: GridColumnDef<T>[], colIndex: number): boolean {
    return colIndex >= 0 && colIndex < this.fixedColumnCount(columns)
  }

  isRightFixedColumn(columns: GridColumnDef<T>[], colIndex: number): boolean {
    return colIndex >= Math.max(0, columns.length - this.rightFixedColumnCount(columns)) &&
      colIndex < columns.length
  }

  colX(colIndex: number): number {
    return this._starts[colIndex] ?? (colIndex < 0 ? 0 : this.totalContentWidth())
  }

  columnRegion(
    columns: GridColumnDef<T>[],
    colIndex: number,
    originX: number,
  ): { x: number; w: number } {
    if (this.isLeftFixedColumn(columns, colIndex)) {
      return { x: originX, w: this.fixedRegionWidth(columns) }
    }
    if (this.isRightFixedColumn(columns, colIndex)) {
      const rightWidth = this.rightFixedRegionWidth(columns)
      return { x: originX + this.viewWidth - rightWidth, w: rightWidth }
    }
    return {
      x: originX + this.fixedRegionWidth(columns),
      w: this.scrollableViewWidth(columns),
    }
  }

  // Only geometry is cached. Column data and style callbacks stay live.
  visibleColumnClips(columns: GridColumnDef<T>[], originX: number) {
    const width = this.viewWidth
    const scroll = this.scrollX
    const left = this.fixedColumnCount(columns)
    const right = columns.length - this.rightFixedColumnCount(columns)
    const cached = this._clips
    if (cached && cached.x === originX && cached.width === width && cached.scroll === scroll &&
        cached.left === left && cached.right === right && cached.count === columns.length) return cached.visible

    const visible: GridColumnClip[] = []
    const append = (start: number, end: number, limit: number) => {
      for (let colIndex = start; colIndex < end; colIndex++) {
        const columnX = this.cellX(columns, originX, colIndex)
        if (columnX >= limit) break
        const clip = this.visibleCellRect(columns, originX, colIndex, columnX)
        if (clip.w > 0) visible.push({ colIndex, columnX, clipX: clip.x, clipW: clip.w })
      }
    }
    const rightEdge = originX + width
    append(0, left, rightEdge)
    const centerRight = rightEdge - this.rightFixedRegionWidth(columns)
    const first = indexAtOffset(this._starts, this.colX(left) + scroll)
    append(Math.max(left, first), right, centerRight)
    append(right, columns.length, rightEdge)
    this._clips = { x: originX, width, scroll, left, right, count: columns.length, visible }
    return visible
  }

  visibleCellRect(
    columns: GridColumnDef<T>[],
    originX: number,
    colIndex: number,
    columnX = this.cellX(columns, originX, colIndex),
  ): { x: number; w: number } {
    const columnWidth = this._colWidths[colIndex] ?? 0
    const region = this.columnRegion(columns, colIndex, originX)
    const x = Math.max(region.x, columnX)
    const right = Math.min(columnX + columnWidth, region.x + region.w)
    return {
      x,
      w: Math.max(0, right - x),
    }
  }

  cellX(columns: GridColumnDef<T>[], originX: number, colIndex: number): number {
    if (this.isLeftFixedColumn(columns, colIndex)) return originX + this.colX(colIndex)
    if (this.isRightFixedColumn(columns, colIndex)) {
      const rightStart = columns.length - this.rightFixedColumnCount(columns)
      const localX = this.colX(colIndex) - this.colX(rightStart)
      return originX + this.viewWidth - this.rightFixedRegionWidth(columns) + localX
    }
    return (
      originX +
      this.fixedRegionWidth(columns) +
      (this.colX(colIndex) - this.fixedContentWidth(columns)) -
      this.scrollX
    )
  }

  cellGlobalRect(
    columns: GridColumnDef<T>[],
    globalOffset: Offset,
    rowIndex: number,
    colIndex: number,
  ): { x: number; y: number; w: number; h: number } {
    return {
      x: this.cellX(columns, globalOffset.x, colIndex),
      y: globalOffset.y + this.headerSectionHeight + this.rowOffset(rowIndex) - this.scrollY,
      w: this._colWidths[colIndex] ?? 0,
      h: this.rowHeightAt(rowIndex),
    }
  }

  editorRowBounds(y: number, height: number, bodyY: number): { y: number; h: number } {
    if (height <= this.viewHeight) return { y, h: height }
    const top = Math.max(bodyY, y)
    const bottom = Math.min(bodyY + this.viewHeight, y + height)
    return { y: top, h: Math.max(0, bottom - top) }
  }

  setScrollX(columns: GridColumnDef<T>[], scrollX: number): void {
    const viewportSize = this.scrollableViewWidth(columns)
    const contentSize = this.scrollableContentWidth(columns)
    const before = this.scrollX
    if (viewportSize <= 0 || contentSize <= viewportSize) {
      this._scroll.setScrollX(0, { viewportSize: 0, contentSize: 0 })
    } else {
      this._scroll.setScrollX(scrollX, { viewportSize, contentSize })
    }
    if (before !== this.scrollX) {
      this.onHorizontalScroll?.()
      this.onViewportScroll?.()
    }
  }

  setScrollY(visibleRowCount: number, scrollY: number): void {
    this._lastVisibleRowCount = visibleRowCount
    const before = this.scrollY
    const next = this._scroll.setOffset(scrollY, {
      viewportSize: this.viewHeight,
      contentSize: this.totalContentHeight(visibleRowCount),
    })
    if (next !== before) {
      this.onViewportScroll?.()
      this.onScrollChange?.(next)
    }
  }

  clampScrollOffsets(columns: GridColumnDef<T>[], visibleRowCount: number, keepFocusedEnd = false): void {
    if (columns !== this._lastColumns) this._horizontalOverflow = undefined
    this._lastColumns = columns
    this._lastVisibleRowCount = visibleRowCount
    this.setScrollX(columns, this.scrollX)
    const followEnd = keepFocusedEnd && this.reserveHorizontalGutter()
    this.setScrollY(visibleRowCount, followEnd ? this.totalContentHeight(visibleRowCount) - this.viewHeight : this.scrollY)
  }

  refreshHover(position: Offset | undefined, origin: Offset, columns: GridColumnDef<T>[], count: number): number {
    const inside = position && position.x >= origin.x && position.x < origin.x + this.viewWidth
    this.hoveredHeaderCol = inside && this.inHeader(position, origin) ? this.colAtX(position.x, origin, columns) : -1
    return inside ? this.rowAtY(position.y, origin, count) : -1
  }

  rowAtY(globalY: number, globalOffset: Offset, visibleRowCount: number): number {
    const bodyY = globalOffset.y + this.headerSectionHeight
    if (globalY < bodyY || globalY >= bodyY + this.viewHeight) return -1
    const relativeY = globalY - bodyY + this.scrollY
    const rowIndex = this.rowIndexAtOffset(relativeY, visibleRowCount)
    return rowIndex < visibleRowCount ? rowIndex : -1
  }

  colAtX(globalX: number, globalOffset: Offset, columns: GridColumnDef<T>[]): number {
    if (globalX < globalOffset.x || globalX >= globalOffset.x + this.viewWidth) return -1

    const local = globalX - globalOffset.x
    if (local < this.fixedRegionWidth(columns)) return indexAtOffset(this._starts, local)
    const right = columns.length - this.rightFixedColumnCount(columns)
    const rightX = this.viewWidth - this.rightFixedRegionWidth(columns)
    if (local >= rightX) return Math.min(columns.length - 1, indexAtOffset(this._starts, this.colX(right) + (local - rightX)))
    const index = indexAtOffset(this._starts, local + this.scrollX)
    return index < right ? index : -1
  }

  inHeader(position: Offset, globalOffset: Offset): boolean {
    return (
      position.y >= globalOffset.y &&
      position.y <= globalOffset.y + this.headerHeight &&
      position.x >= globalOffset.x &&
      position.x <= globalOffset.x + this.viewWidth
    )
  }

  inFilterRow(position: Offset, globalOffset: Offset): boolean {
    return this.filterRowHeight > 0 &&
      position.y >= globalOffset.y + this.headerHeight &&
      position.y <= globalOffset.y + this.headerSectionHeight &&
      position.x >= globalOffset.x &&
      position.x <= globalOffset.x + this.viewWidth
  }

  filterRowColAt(position: Offset, globalOffset: Offset, columns: GridColumnDef<T>[]): number {
    if (!this.inFilterRow(position, globalOffset)) return -1
    return this.colAtX(position.x, globalOffset, columns)
  }

  filterIconAt(
    position: Offset,
    globalOffset: Offset,
    columns: GridColumnDef<T>[],
    options: {
      sortable: boolean
      sortState: GridSortState
      groupBy: GridGroupDef<T>[]
      paddingH: number
      fontSize: number
      metrics: GridHeaderActionStyleTokens
    },
  ): number {
    if (!this.inHeader(position, globalOffset)) return -1
    for (const { colIndex: index, columnX, clipX, clipW } of this.visibleColumnClips(columns, globalOffset.x)) {
      const column = columns[index]
      if (!column?.filterable) continue
      const columnWidth = this._colWidths[index] ?? 0
      const groupIndex = options.groupBy.findIndex(group => group.key === column.key)
      const activeSort = options.sortState.key === column.key && !!options.sortState.order
      const layout = resolveGridHeaderActionLayout({
        columnX,
        columnWidth,
        headerY: globalOffset.y,
        headerHeight: this.headerHeight,
        paddingH: options.paddingH,
        fontSize: options.fontSize,
        metrics: options.metrics,
        title: column.title,
        activeSort,
        showSort: groupIndex >= 0 || (!!column.sortable && (options.sortable || activeSort)),
        showFilter: true,
        groupIndex,
      })
      if (!layout.filterRect) continue
      const hitRect = intersectGridHeaderActionRect(layout.filterRect, {
        x: clipX,
        y: globalOffset.y,
        w: clipW,
        h: this.headerHeight,
      })
      if (hitRect && gridHeaderActionRectContains(hitRect, position)) return index
    }
    return -1
  }

  filterPopupLayout(
    columns: GridColumnDef<T>[],
    globalOffset: Offset,
    colIndex: number,
    viewport: PopupViewport,
    style: GridFilterPopupStyleTokens,
    preferredHeight: number,
    minimumHeight: number,
  ): { x: number; y: number; w: number; h: number } {
    const columnWidth = this._colWidths[colIndex] ?? 0
    const columnX = this.cellX(columns, globalOffset.x, colIndex)
    const viewportW = Math.max(0, viewport.width - style.viewportMargin * 2)
    const viewportH = Math.max(0, viewport.height - style.viewportMargin * 2)
    const popupW = Math.min(
      viewportW,
      Math.max(style.minWidth, Math.min(style.maxWidth, style.preferredWidth)),
    )
    const preferredPopupH = Math.min(
      viewportH,
      Math.max(style.minHeight, Math.min(style.maxHeight, preferredHeight)),
    )
    const popupX = columnX + columnWidth - popupW
    const viewportY = viewport.y ?? 0
    const viewportTop = viewportY + style.viewportMargin
    const viewportBottom = viewportY + viewport.height - style.viewportMargin
    const belowY = globalOffset.y + this.headerSectionHeight + style.anchorGap
    const aboveBottom = globalOffset.y - style.anchorGap
    const availableBelow = Math.max(0, viewportBottom - belowY)
    const availableAbove = Math.max(0, aboveBottom - viewportTop)
    const minimumUsableHeight = Math.min(minimumHeight, preferredPopupH)
    const placeBelow = availableBelow >= minimumUsableHeight || availableBelow >= availableAbove
    const sideHeight = placeBelow ? availableBelow : availableAbove
    // If neither side fits the controls and a usable list, let the popup
    // overlap its anchor. The viewport clamp keeps the footer reachable.
    const popupH = sideHeight < minimumUsableHeight ? preferredPopupH : Math.min(preferredPopupH, sideHeight)
    const popupY = placeBelow ? belowY : aboveBottom - popupH

    const popupRect = clampRectToPopupViewport(
      { x: popupX, y: popupY, width: popupW, height: popupH },
      viewport,
      style.viewportMargin,
    )

    return {
      x: popupRect.x,
      y: popupRect.y,
      w: popupW,
      h: popupH,
    }
  }

  inVScrollbar(position: Offset, globalOffset: Offset, visibleRowCount: number): boolean {
    const geometry = this.vScrollbarGeometry(globalOffset, visibleRowCount)
    return geometry.maxScroll > 0 && pointInRect(position, geometry.hitRect)
  }

  inHScrollbar(position: Offset, globalOffset: Offset, columns: GridColumnDef<T>[]): boolean {
    const geometry = this.hScrollbarGeometry(globalOffset, columns)
    return geometry.maxScroll > 0 && pointInRect(position, geometry.hitRect)
  }

  vScrollbarGeometry(globalOffset: Offset, visibleRowCount: number): ScrollbarGeometry {
    return resolveScrollbarGeometryForState({
      axis: 'vertical',
      trackRect: {
        x: globalOffset.x + this.viewWidth,
        y: globalOffset.y + this.headerSectionHeight,
        width: this.scrollbarWidth(),
        height: this.viewHeight,
      },
      viewportSize: this.viewHeight,
      contentSize: this.totalContentHeight(visibleRowCount),
      scrollOffset: this.scrollY,
      style: this._scrollbarStyle,
      state: this.vScrollbar,
    })
  }

  hScrollbarGeometry(globalOffset: Offset, columns: GridColumnDef<T>[]): ScrollbarGeometry {
    const scrollableViewWidth = this.scrollableViewWidth(columns)
    return resolveScrollbarGeometryForState({
      axis: 'horizontal',
      trackRect: {
        x: globalOffset.x + this.fixedRegionWidth(columns),
        y: globalOffset.y + this.headerSectionHeight + this.viewHeight + this.footerHeight,
        width: scrollableViewWidth,
        height: this.scrollbarWidth(),
      },
      viewportSize: scrollableViewWidth,
      contentSize: this.scrollableContentWidth(columns),
      scrollOffset: this.scrollX,
      style: this._scrollbarStyle,
      state: this.hScrollbar,
    })
  }

  resizeColAt(
    position: Offset,
    globalOffset: Offset,
    columns: GridColumnDef<T>[],
    resizableColumns: boolean,
  ): number {
    if (!resizableColumns) return -1
    if (!this.inHeader(position, globalOffset)) return -1
    for (const { colIndex: index, columnX, clipX, clipW } of this.visibleColumnClips(columns, globalOffset.x)) {
      if ((columns[index]?.widthMode ?? 'interactive') === 'fixed') continue
      const separatorX = columnX + (this._colWidths[index] ?? 0)
      if (separatorX > clipX + clipW + 1e-7) continue
      if (
        separatorX >= globalOffset.x &&
        separatorX <= globalOffset.x + this.viewWidth &&
        Math.abs(position.x - separatorX) <= GRID_COLUMN_RESIZE_HANDLE_SIZE
      ) {
        return index
      }
    }
    return -1
  }

  scrollToRow(visibleRowCount: number, rowIndex: number): void {
    this._lastVisibleRowCount = visibleRowCount
    this.setScrollY(
      visibleRowCount,
      this._variableRows ? this._variableRows.scrollToIndex({
        index: rowIndex, viewportSize: this.viewHeight, currentOffset: this.scrollY, align: 'nearest',
      }) : scrollToFixedIndex({
        itemCount: visibleRowCount,
        itemSize: this.rowHeight,
        viewportSize: this.viewHeight,
        currentOffset: this.scrollY,
        index: rowIndex,
        align: 'nearest',
      }),
    )
  }

  scrollToColumn(columns: GridColumnDef<T>[], colIndex: number): boolean {
    if (colIndex < 0 || colIndex >= columns.length) return false
    if (this.isFixedColumn(columns, colIndex)) return false

    const viewportSize = this.scrollableViewWidth(columns)
    const columnWidth = this._colWidths[colIndex] ?? 0
    if (viewportSize <= 0 || columnWidth <= 0) return false

    const itemStart = this.colX(colIndex) - this.fixedContentWidth(columns)
    const itemEnd = itemStart + columnWidth
    const viewportStart = this.scrollX
    const viewportEnd = viewportStart + viewportSize
    let nextScrollX = viewportStart

    if (columnWidth > viewportSize) {
      if (itemEnd <= viewportStart) nextScrollX = itemEnd - viewportSize
      else if (itemStart >= viewportEnd) nextScrollX = itemStart
      else return false
    } else if (itemStart < viewportStart) {
      nextScrollX = itemStart
    } else if (itemEnd > viewportEnd) {
      nextScrollX = itemEnd - viewportSize
    } else {
      return false
    }

    this.setScrollX(columns, nextScrollX)
    return this.scrollX !== viewportStart
  }

  scrollToColumnPoint(
    columns: GridColumnDef<T>[],
    colIndex: number,
    columnOffsetX: number,
    insets: { start: number; end: number } = { start: 0, end: 0 },
  ): boolean {
    if (colIndex < 0 || colIndex >= columns.length) return false
    if (this.isFixedColumn(columns, colIndex)) return false

    const viewportSize = this.scrollableViewWidth(columns)
    const columnWidth = this._colWidths[colIndex] ?? 0
    if (viewportSize <= 0 || columnWidth <= 0) return false

    const startInset = Math.max(0, Math.min(viewportSize, insets.start))
    const endInset = Math.max(0, Math.min(viewportSize - startInset, insets.end))
    const pointOffsetX = Math.max(0, Math.min(columnWidth, columnOffsetX))
    const pointX = this.colX(colIndex) - this.fixedContentWidth(columns) + pointOffsetX
    const viewportStart = this.scrollX
    const visibleStart = viewportStart + startInset
    const visibleEnd = viewportStart + viewportSize - endInset
    let nextScrollX = viewportStart

    if (pointX < visibleStart) nextScrollX = pointX - startInset
    else if (pointX > visibleEnd) nextScrollX = pointX - viewportSize + endInset
    else return false

    this.setScrollX(columns, nextScrollX)
    return this.scrollX !== viewportStart
  }

  visibleVirtualRange(visibleRowCount: number) {
    this._lastVisibleRowCount = visibleRowCount
    if (this._variableRows) return this._variableRows.calcRange({
      viewportSize: this.viewHeight, scrollOffset: this.scrollY, overscan: 1,
    })
    return calcFixedVirtualRange({
      itemCount: visibleRowCount,
      itemSize: this.rowHeight,
      viewportSize: this.viewHeight,
      scrollOffset: this.scrollY,
      overscan: 1,
    })
  }

  normalizeColumnMoveTarget(
    columns: GridColumnDef<T>[],
    fromIndex: number,
    toIndex: number,
  ): number {
    if (fromIndex < 0 || fromIndex >= columns.length) return -1
    if (toIndex < 0 || toIndex >= columns.length) return -1
    const leftCount = this.fixedColumnCount(columns)
    const rightStart = columns.length - this.rightFixedColumnCount(columns)
    if (this.isLeftFixedColumn(columns, fromIndex)) return -1
    if (this.isRightFixedColumn(columns, fromIndex)) return -1
    return Math.max(leftCount, Math.min(Math.max(leftCount, rightStart - 1), toIndex))
  }

  scrollbarWidth(theme?: ResolvedTheme): number {
    return theme ? deriveScrollbarStyle(theme).gutterSize : this._scrollbarWidth
  }

  private reserveHorizontalGutter(): boolean {
    if (!this._reserveScrollbars) return this.totalContentWidth() - this._size.width > GRID_GEOMETRY_EPSILON
    if (!this._autoHorizontalGutter) return true
    if (this._horizontalOverflow !== undefined) return this._horizontalOverflow
    // Match the horizontal track between pinned columns, keeping the vertical gutter stable.
    const width = this.scrollableViewWidth(this._lastColumns)
    this._horizontalOverflow = width > 0 && this.scrollableContentWidth(this._lastColumns) > width
    return this._horizontalOverflow
  }

  private _effectiveScrollbarReservation(
    columns: GridColumnDef<T>[] = this._lastColumns,
    visibleRowCount = this._lastVisibleRowCount,
  ): { vertical: boolean; horizontal: boolean } {
    const scrollbarWidth = this.scrollbarWidth()
    const contentWidth = this.totalContentWidth()
    let vertical = false
    let horizontal = false
    for (let index = 0; index < 3; index++) {
      const viewWidth = Math.max(0, this._size.width - (vertical ? scrollbarWidth : 0))
      const viewHeight = Math.max(0, this._size.height - this.headerSectionHeight - this.footerHeight - (horizontal ? scrollbarWidth : 0))
      const nextHorizontal = contentWidth - viewWidth > GRID_GEOMETRY_EPSILON
      const nextVertical = this.totalContentHeight(visibleRowCount) > viewHeight
      if (nextVertical === vertical && nextHorizontal === horizontal) break
      vertical = nextVertical
      horizontal = nextHorizontal
    }
    if (columns.length === 0 && contentWidth === 0) horizontal = false
    return { vertical, horizontal }
  }

  private isLeftPinned(column: GridColumnDef<T> | undefined): boolean {
    return column?.pinned === 'left' || (column?.pinned === undefined && column?.fixed === true)
  }

  private columnMinWidth(column: GridColumnDef<T>): number {
    return column.minWidth ?? (column.type === 'checkbox' ? 52 : 40)
  }

  private applyStretchColumnWidths(
    columns: GridColumnDef<T>[],
    widths: number[],
    stretchColumns: number[],
    totalWidth: number,
  ): number[] {
    if (stretchColumns.length === 0) return widths
    const stretchSet = new Set(stretchColumns)
    const nonStretchWidth = widths.reduce((sum, width, index) =>
      stretchSet.has(index) ? sum : sum + width, 0)
    // Freeze the widest minimums first, then divide the balance between flexible columns.
    let remaining = Math.max(0, totalWidth - nonStretchWidth)
    const minimum = (index: number) => Math.max(this.columnMinWidth(columns[index]!), columns[index]!.width ?? 0)
    stretchColumns.sort((a, b) => minimum(b) - minimum(a))
    for (const [position, index] of stretchColumns.entries()) {
      const share = remaining / (stretchColumns.length - position)
      widths[index] = Math.max(minimum(index), share)
      remaining -= widths[index]!
    }
    return widths
  }
}
