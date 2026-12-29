import { isImeCompositionKey } from '../../../core/keyboard_event'
import { TextMeasurer } from '../../../core/text_measurer'
import { DisposableBag } from '../../../core/disposable'
import { PopupManager, clampRectToPopupViewport, type Popup, type PopupContext } from '../../../core/popup_manager'
import {
  ResizablePopupPanelShell,
  type PopupResizablePanelLayout,
} from '../../../core/popup_shell'
import {
  type PopupAnchor,
  resolvePopupAnchorRect,
  resolvePopupAnchorTarget,
} from '../../../core/popup_anchor'
import type { PaintContext } from '../../../rendering/paint_context'
import { DrawList } from '../../../rendering/draw_list'
import { drawPopupPanel, drawPopupResizeGrip } from '../../../rendering/popup_painter'
import { PopupRenderSurface } from '../../../core/popup_render_surface'
import type { PointerEvent as PopupPointerEvent, WheelPointerEvent as PopupWheelPointerEvent } from '../../../gestures/hit_test'
import { RenderDataGrid } from '../../grid_view'
import {
  deriveGridCellStyle,
  derivePopupStyle,
  deriveScrollbarStyle,
  deriveTextInputStyle,
  deriveWindowChromeStyle,
  resolveTextColor,
  type PopupStyleTokens,
  type TextInputStyleTokens,
} from '../../../theme/component_styles'
import type { ResolvedTheme } from '../../../theme/theme'
import { calcFixedVirtualRange, scrollToFixedIndex } from '../../../virtualization/fixed_virtual_range'
import type {
  GridColumnDef,
  GridDropdownGridPopupDebugState,
  GridEmbeddedPopupGrid,
  GridPopupAnchorData,
} from '../grid_types'
import { PopupTextInput } from '../../popup_text_input'

interface DropdownGridPopupLayout extends PopupResizablePanelLayout {
  anchorRect: { x: number; y: number; w: number; h: number }
  theme: ResolvedTheme
  popupStyle: PopupStyleTokens
  inputStyle: TextInputStyleTokens
  colWidths: number[]
  panelW: number
  panelH: number
  panelX: number
  panelY: number
  itemH: number
  headerH: number
  searchInputH: number
  searchH: number
  gridH: number
}

export interface DropdownGridPopupOptions {
  createEmbeddedGrid: () => GridEmbeddedPopupGrid
}

export interface DropdownGridPopupOpenOptions {
  columns: Array<{ key: string; title: string; width?: number }>
  rows: Array<Record<string, any>>
  valueKey: string
  labelKey: string
  selectedValue: string
  anchor: PopupAnchor<GridPopupAnchorData>
  /** Keep text editing and focus on the anchor; the popup only supplies candidates. */
  ownerInput?: boolean
  searchable?: boolean
  searchBehavior?: 'internal' | 'external'
  searchText?: string
  maxVisibleItems?: number
  onSelect: (value: string, row: Record<string, any>) => boolean | void
  onSearchTextChange?: (value: string) => void
  onClose: () => void
}

export class DropdownGridPopup extends ResizablePopupPanelShell implements Popup {
  private static readonly MIN_PANEL_WIDTH = 200
  private static readonly MIN_FLEX_COL_WIDTH = 60
  private static readonly RESIZE_GRIP_SIZE = 16
  private static readonly RESIZE_FOOTER_HEIGHT = 16

  private readonly _createEmbeddedGrid: DropdownGridPopupOptions['createEmbeddedGrid']
  private _columns: Array<{ key: string; title: string; width?: number }> = []
  private _rows: Array<Record<string, any>> = []
  private _filteredRows: Array<Record<string, any>> = []
  private _valueKey = ''
  private _labelKey = ''
  private _preferredLabel?: { style: ReturnType<typeof deriveGridCellStyle>; revision: number; width: number; dirty: boolean }
  private _selectedValue = ''
  private _keyboardIndex = -1
  private _searchText = ''
  private _ownerInput = false
  private _aboveAnchor = false
  private _searchable = false
  private _searchBehavior: 'internal' | 'external' = 'internal'
  private _scrollOffset = 0
  private _maxVisibleItems = 8
  private _anchor?: PopupAnchor<GridPopupAnchorData>
  private _grid: GridEmbeddedPopupGrid | null = null
  private readonly _gridSurface = new PopupRenderSurface(undefined, (root, popupContext) => {
    if (root !== this._grid) return
    this._syncGridLayout(this._layout(popupContext))
  })
  private _onSelect?: (value: string, row: Record<string, any>) => boolean | void
  private _onSearchTextChange?: (value: string) => void
  private _onClose?: () => void
  private readonly _searchInput = new PopupTextInput(() => PopupManager.instance.requestPaint())
  private readonly _disposables = new DisposableBag()

  constructor(options?: DropdownGridPopupOptions) {
    super()
    this._createEmbeddedGrid = options?.createEmbeddedGrid ?? (() => new RenderDataGrid<Record<string, any>>({
      columns: [],
      rows: [],
      editable: false,
      resizableColumns: false,
      sortable: false,
      reserveScrollbars: false,
      appearance: 'flush',
    }) as GridEmbeddedPopupGrid)
  }

  get selectedValue(): string { return this._selectedValue }

  set selectedValue(value: string) {
    const nextValue = String(value ?? '')
    if (nextValue === this._selectedValue) return
    this._selectedValue = nextValue
    this._setKeyboardIndex(this._selectedIndex(), { allowNone: true })
    if (this.visible) this.requestPopupPaint()
  }

  get searchText(): string { return this._searchText }

  set searchText(value: string) {
    this._setSearchText(value, { syncInput: true, emit: false })
  }

  open(opts: DropdownGridPopupOpenOptions): void {
    if (this.popupOpen) this.close()
    this._searchInput.endSession()
    this._columns = opts.columns
    this._preferredLabel = undefined
    this._aboveAnchor = false
    this._rows = opts.rows
    this._filteredRows = [...opts.rows]
    this._valueKey = opts.valueKey
    this._labelKey = opts.labelKey
    this._selectedValue = opts.selectedValue
    this._anchor = opts.anchor
    this._ownerInput = opts.ownerInput ?? false
    this._searchable = !this._ownerInput && (opts.searchable ?? false)
    this._searchBehavior = opts.searchBehavior ?? 'internal'
    this._maxVisibleItems = opts.maxVisibleItems ?? 8
    this._onSelect = opts.onSelect
    this._onSearchTextChange = opts.onSearchTextChange
    this._onClose = opts.onClose
    this._searchText = ''
    this._keyboardIndex = this._selectedIndex()
    if (this._ownerInput && opts.searchText && this._keyboardIndex < 0 && this._filteredRows.length > 0) this._keyboardIndex = 0
    this._scrollOffset = 0
    this._grid = this._createEmbeddedGrid()
    this._grid.onRowClick = row => this._activateRow(row)
    this._grid.onRowActivate = row => this._activateRow(row)
    this._grid.onScrollChange = scrollY => this._syncScrollFromGrid(scrollY)
    this._gridSurface.setRoot(this._grid)
    this._scrollToKeyboard()
    this.openPopup({ owner: resolvePopupAnchorTarget(opts.anchor), ...(this._ownerInput ? { interactionMode: 'nonmodal' as const, closeOnTransient: true } : {}) })

    this._setSearchText(opts.searchText ?? '', { syncInput: false, emit: false })

    if (!this._searchable) {
      this.requestPopupPaint()
      return
    }

    this._searchInput.beginSession({
      value: this._searchText,
      placeholder: '搜索...',
      onInput: value => {
        if (!this._searchable) return
        this._setSearchText(value, { syncInput: false, emit: true })
      },
      onCompositionUpdate: () => {
        PopupManager.instance.requestPaint()
      },
      onCompositionEnd: value => {
        if (!this._searchable) return
        this._setSearchText(value, { syncInput: false, emit: true })
      },
      onKeyDown: e => {
        this._handleNavigationKey(e)
      },
    })

    this.requestPopupPaint()
  }

  setColumns(columns: Array<{ key: string; title: string; width?: number }>): void {
    if (columns === this._columns) return
    this._columns = columns
    this._preferredLabel = undefined
    if (this._searchBehavior === 'internal') this._applyFilterRows()
    else this._syncGrid()
    if (this.visible) this.requestPopupPaint()
  }

  setRows(rows: Array<Record<string, any>>): void {
    if (rows === this._rows) return
    this._rows = rows
    if (this._preferredLabel) this._preferredLabel.dirty = true
    if (this._searchBehavior === 'external') {
      this._filteredRows = [...rows]
      this._syncGrid()
      const selectedIndex = this._selectedIndex()
      this._setKeyboardIndex(this._ownerInput && selectedIndex < 0 ? 0 : selectedIndex, { allowNone: !this._ownerInput })
    } else {
      this._applyFilterRows()
    }
    if (this.visible) this.requestPopupPaint()
  }

  onKeyDown(event: KeyboardEvent): boolean {
    return this._handleNavigationKey(event)
  }

  paint(context: PaintContext): void {
    if (!this.visible) return
    const layout = this._layout(PopupManager.instance.context)
    const dl = new DrawList(context)
    const px = layout.panelX
    const py = layout.panelY
    const pw = layout.panelW

    drawPopupPanel(dl, px, py, pw, layout.panelH, layout.popupStyle)

    let contentY = py + layout.popupStyle.padding
    if (this._searchable) {
      const sx = px + layout.popupStyle.padding
      const sw = Math.max(0, pw - layout.popupStyle.padding * 2)
      this._searchInput.paint(context, {
        x: sx,
        y: contentY,
        w: sw,
        h: layout.searchInputH,
      }, context.theme)
      contentY += layout.searchInputH + layout.popupStyle.padding
    }

    const gridX = px + layout.popupStyle.padding
    const gridW = Math.max(0, pw - layout.popupStyle.padding * 2)
    const innerRadius = layout.popupStyle.borderRadius > 0
      ? Math.max(2, layout.popupStyle.borderRadius - 2)
      : 0
    dl.pushRoundedClip(gridX, contentY, gridW, layout.gridH, innerRadius)
    this._gridSurface.paint(context.setTheme(context.theme), PopupManager.instance.context)
    dl.popClip()
    const footerLineY = contentY + layout.gridH + 0.5
    dl.line(px + 1, footerLineY, px + pw - 1, footerLineY, context.theme.borderSubtle, 1)
    this._paintResizeGrip(dl, layout)
  }

  debugState(popupContext: PopupContext = PopupManager.instance.context): GridDropdownGridPopupDebugState {
    const layout = this._layout(popupContext)
    this._syncGridLayout(layout)
    const gridState = this._grid?.debugState()
    return {
      filteredRows: [...this._filteredRows],
      keyboardIndex: this._keyboardIndex,
      scrollOffset: this._scrollOffset,
      searchText: this._searchText,
      searchable: this._searchable,
      searchBehavior: this._searchBehavior,
      gridScrollY: gridState?.scrollY ?? 0,
      gridFocusedRow: gridState?.focusedRow ?? -1,
      gridSortState: gridState?.sortState ?? { key: '', order: null },
      selectedValue: this._selectedValue,
      panelX: layout.panelX,
      panelW: layout.panelW,
      panelH: layout.panelH,
      panelY: layout.panelY,
      anchorRect: { ...layout.anchorRect },
      resizeGripRect: { ...layout.resizeGripRect },
    }
  }

  dispose(): void {
    this.close()
    this._gridSurface.dispose()
    this._searchInput.dispose()
    this._disposables.dispose()
    this._onSelect = undefined
    this._onClose = undefined
  }

  protected override getResizablePanelLayout(
    popupContext: PopupContext = PopupManager.instance.context,
  ): PopupResizablePanelLayout {
    return this._layout(popupContext)
  }

  protected override getMinPanelWidth(layout: PopupResizablePanelLayout): number {
    const resolvedLayout = layout as DropdownGridPopupLayout
    const totalFixed = this._columns.reduce((sum, column) => sum + (column.width ?? 0), 0)
    const flexCount = this._columns.filter(column => !column.width).length
    const rowCount = Math.max(this._filteredRows.length, 1)
    const visibleCount = Math.max(1, Math.min(rowCount, this._maxVisibleItems))
    const verticalScrollbarW = rowCount > visibleCount ? deriveScrollbarStyle(resolvedLayout.theme).gutterSize : 0
    const minContentW = totalFixed +
      flexCount * DropdownGridPopup.MIN_FLEX_COL_WIDTH +
      verticalScrollbarW
    return Math.max(
      resolvedLayout.anchorRect.w,
      DropdownGridPopup.MIN_PANEL_WIDTH,
      minContentW + resolvedLayout.popupStyle.padding * 2,
    )
  }

  protected override getMinPanelHeight(layout: PopupResizablePanelLayout): number {
    const resolvedLayout = layout as DropdownGridPopupLayout
    return resolvedLayout.searchH +
      resolvedLayout.headerH +
      resolvedLayout.itemH +
      resolvedLayout.popupStyle.padding * 2
  }

  protected override onPanelResizeStart(
    event: PopupPointerEvent,
    popupContext: PopupContext,
    _layout: PopupResizablePanelLayout,
  ): void {
    this._gridSurface.handlePointerCancel({ ...event, type: 'cancel' }, popupContext)
  }

  protected override onPanelResizeGripHoverChanged(
    hovered: boolean,
    event: PopupPointerEvent,
    popupContext: PopupContext,
    _layout: PopupResizablePanelLayout,
  ): void {
    if (!hovered) return
    this._gridSurface.handlePointerCancel({ ...event, type: 'cancel' }, popupContext)
  }

  protected override onPanelPointerDown(
    event: PopupPointerEvent,
    popupContext: PopupContext,
    layout: PopupResizablePanelLayout,
  ): void {
    const resolvedLayout = layout as DropdownGridPopupLayout
    const point = event.position
    const searchY = resolvedLayout.panelY + resolvedLayout.popupStyle.padding
    const searchX = resolvedLayout.panelX + resolvedLayout.popupStyle.padding
    const searchW = Math.max(0, resolvedLayout.panelW - resolvedLayout.popupStyle.padding * 2)
    if (
      this._searchable &&
      this._searchInput.hitTest(point, { x: searchX, y: searchY, w: searchW, h: resolvedLayout.searchInputH })
    ) {
      this._gridSurface.handlePointerCancel({ ...event, type: 'cancel' }, popupContext)
      this._searchInput.handlePointerDown(point, {
        x: searchX,
        y: searchY,
        w: searchW,
        h: resolvedLayout.searchInputH,
      }, event.clickCount)
      return
    }
    const handled = this._gridSurface.handlePointerDown(event, popupContext)
    if (handled && this.visible && this._searchable) this._searchInput.focus()
  }

  protected override onPanelPointerMove(
    event: PopupPointerEvent,
    popupContext: PopupContext,
    _layout: PopupResizablePanelLayout,
  ): void {
    const hoveredBefore = this._grid?.debugState().hoveredRow
    this._searchInput.handlePointerMove(event.position)
    this._gridSurface.handlePointerMove(event, popupContext)
    if (hoveredBefore !== this._grid?.debugState().hoveredRow) this.requestPopupPaint()
  }

  protected override onPanelPointerUp(
    event: PopupPointerEvent,
    popupContext: PopupContext,
    _layout: PopupResizablePanelLayout,
  ): void {
    this._searchInput.handlePointerUp()
    this._gridSurface.handlePointerUp(event, popupContext)
  }

  protected override onPanelPointerCancel(
    event: PopupPointerEvent,
    popupContext: PopupContext,
    _layout: PopupResizablePanelLayout,
  ): void {
    this._searchInput.handlePointerCancel()
    this._gridSurface.handlePointerCancel(event, popupContext)
  }

  protected override onPanelWheel(
    event: PopupWheelPointerEvent,
    popupContext: PopupContext,
    _layout: PopupResizablePanelLayout,
  ): void {
    this._gridSurface.handleWheel(event, popupContext)
  }

  protected override onPopupClose(): void {
    super.onPopupClose()
    this._searchInput.endSession()
    this._onSearchTextChange = undefined
    this._searchBehavior = 'internal'
    const onClose = this._onClose
    this._onClose = undefined
    this._gridSurface.setRoot(null)
    this._grid?.dispose()
    this._grid = null
    onClose?.()
  }

  private _syncGrid(colWidths?: number[]): void {
    if (!this._grid) return
    const columns = this._columns.map((col, index) => ({
      key: col.key,
      title: col.title,
      type: 'text',
      width: colWidths?.[index] ?? col.width,
      editable: false,
      sortable: false,
    }) as GridColumnDef<Record<string, any>>)
    const current = this._grid.columns
    if (current.length !== columns.length || current.some((column, index) => {
      const next = columns[index]!
      return column.key !== next.key || column.title !== next.title ||
        column.type !== next.type || column.width !== next.width ||
        column.editable !== next.editable || column.sortable !== next.sortable
    })) this._grid.columns = columns
    if (this._grid.rows !== this._filteredRows) this._grid.rows = this._filteredRows
  }

  private _syncGridLayout(layout: DropdownGridPopupLayout): void {
    if (!this._grid) return
    this._syncGrid(layout.colWidths)
    this._grid.rowHeight = layout.itemH
    this._grid.headerHeight = layout.headerH
    this._grid.offset = {
      x: layout.panelX + layout.popupStyle.padding,
      y: layout.panelY + layout.popupStyle.padding + layout.searchH,
    }
    this._grid.layout({
      minWidth: 0,
      maxWidth: Math.max(0, layout.panelW - layout.popupStyle.padding * 2),
      minHeight: 0,
      maxHeight: layout.gridH,
    }, false, { theme: layout.theme })
    this._grid.focusRow(this._filteredRows[this._keyboardIndex] ?? null, { select: true, scroll: false })
  }

  private _labelWidth(style: ReturnType<typeof deriveGridCellStyle>, gutter: number): number {
    const revision = TextMeasurer.revision
    const cached = this._preferredLabel
    const valid = cached?.style === style && cached.revision === revision
    if (valid && !cached.dirty) return Math.max(DropdownGridPopup.MIN_FLEX_COL_WIDTH, cached.width - gutter)
    const column = this._columns.find(c => c.key === this._labelKey && !c.width)
    let width = DropdownGridPopup.MIN_FLEX_COL_WIDTH
    if (column) {
      // Sample the original candidates once so filtering never makes the panel oscillate.
      const measure = (s: string) => Math.ceil(TextMeasurer.measureWidth(s.slice(0, 128), style.fontSize, style.fontFamily))
        + 2 * style.paddingH + 2
      width = Math.max(width, measure(column.title))
      for (let i = 0; i < Math.min(24, this._rows.length); i++)
        width = Math.max(width, measure(String(this._rows[i]![column.key] ?? '')))
    }
    // External search replaces the row array on each keystroke. Preserve the
    // widest result (including the scrollbar) until the popup is reopened.
    const previous = valid && this._searchBehavior === 'external' ? cached.width : 0
    const preferred = Math.max(previous, width + gutter)
    this._preferredLabel = { style, revision, width: preferred, dirty: false }
    return preferred - gutter
  }

  private _layout(popupContext: PopupContext = PopupManager.instance.context): DropdownGridPopupLayout {
    const theme = popupContext.theme
    const popupStyle = derivePopupStyle(theme)
    const inputStyle = deriveTextInputStyle(theme)
    const gridStyle = deriveGridCellStyle(theme)
    const itemH = gridStyle.rowHeight
    const headerH = gridStyle.headerHeight
    const searchInputH = inputStyle.height
    const searchH = this._searchable ? searchInputH + popupStyle.padding : 0
    const anchorRect = resolvePopupAnchorRect(this._anchor as PopupAnchor<GridPopupAnchorData>)
    const totalFixed = this._columns.reduce((sum, column) => sum + (column.width ?? 0), 0)
    const flexCount = this._columns.filter(c => !c.width).length
    const rowCount = Math.max(this._filteredRows.length, 1)
    const naturalVisibleCount = Math.max(1, Math.min(rowCount, this._maxVisibleItems))
    const verticalScrollbarW = rowCount > naturalVisibleCount ? deriveScrollbarStyle(theme).gutterSize : 0
    const minContentW = totalFixed +
      flexCount * DropdownGridPopup.MIN_FLEX_COL_WIDTH +
      verticalScrollbarW
    const minPanelW = Math.max(
      anchorRect.w,
      DropdownGridPopup.MIN_PANEL_WIDTH,
      minContentW + popupStyle.padding * 2,
    )
    const preferred = flexCount && this.panelWidthOverride == null
      ? this._labelWidth(gridStyle, this._searchBehavior === 'external' ? verticalScrollbarW : 0) - DropdownGridPopup.MIN_FLEX_COL_WIDTH : 0
    const requestedPanelW = this.panelWidthOverride ?? Math.max(minPanelW, minContentW + popupStyle.padding * 2 + preferred)
    const maxPanelW = Math.max(0, popupContext.viewport.width - 8)
    const panelW = Math.min(maxPanelW, Math.max(minPanelW, requestedPanelW))
    const contentW = Math.max(minContentW, panelW - popupStyle.padding * 2)
    const columnContentW = Math.max(totalFixed + flexCount * DropdownGridPopup.MIN_FLEX_COL_WIDTH, contentW - verticalScrollbarW)
    const extra = Math.min(preferred, Math.max(0, columnContentW - totalFixed - flexCount * DropdownGridPopup.MIN_FLEX_COL_WIDTH))
    const flexW = flexCount ? (columnContentW - totalFixed - extra) / flexCount : 0
    let colWidths = this._columns.map(c => c.width ?? (c.key === this._labelKey ? flexW + extra : flexW))

    const minGridH = headerH + itemH
    const naturalGridH = headerH + naturalVisibleCount * itemH
    const footerH = DropdownGridPopup.RESIZE_FOOTER_HEIGHT
    const minPanelH = searchH + minGridH + popupStyle.padding + footerH
    const requestedPanelH = this.panelHeightOverride ?? (searchH + naturalGridH + popupStyle.padding + footerH)
    const maxPanelH = Math.max(minPanelH, popupContext.viewport.height - 8)
    const panelH = Math.max(minPanelH, Math.min(requestedPanelH, maxPanelH))
    const gridH = Math.max(minGridH, panelH - searchH - popupStyle.padding - footerH)

    // Filtering may shorten the panel. Keep its attachment edge stable while it fits.
    const top = popupContext.viewport.y ?? 0
    const above = anchorRect.y - top - 8
    const below = top + popupContext.viewport.height - anchorRect.y - anchorRect.h - 8
    if ((this._aboveAnchor ? above : below) < panelH) this._aboveAnchor = above > below
    let panelY = this._aboveAnchor ? anchorRect.y - panelH - 4 : anchorRect.y + anchorRect.h + 4
    const panelRect = clampRectToPopupViewport({ x: anchorRect.x, y: panelY, width: panelW, height: panelH }, popupContext, 4)
    const panelX = panelRect.x
    panelY = panelRect.y

    return {
      anchorRect,
      theme,
      popupStyle,
      inputStyle,
      colWidths,
      panelW,
      panelH,
      panelX,
      panelY,
      itemH,
      headerH,
      searchInputH,
      searchH,
      gridH,
      resizeGripRect: this.createResizeGripRect(
        panelX,
        panelY,
        panelW,
        panelH,
        DropdownGridPopup.RESIZE_GRIP_SIZE,
      ),
    }
  }

  private _applyFilterRows(): void {
    const q = this._searchText.toLowerCase()
    this._filteredRows = q
      ? this._rows.filter(r =>
          this._columns.some(c => String(r[c.key] ?? '').toLowerCase().includes(q))
        )
      : [...this._rows]
    this._scrollOffset = 0
    this._setKeyboardIndex(this._selectedIndex(), { allowNone: true })
  }

  private _setSearchText(
    value: string,
    options: { syncInput: boolean; emit: boolean },
  ): void {
    const nextValue = String(value ?? '')
    const changed = nextValue !== this._searchText
    this._searchText = nextValue
    if (options.syncInput && this._searchInput.value !== nextValue) {
      this._searchInput.setValue(nextValue)
      this._searchInput.setSelection(nextValue.length, nextValue.length)
    }
    if (changed) {
      if (this._searchBehavior === 'internal') {
        this._applyFilterRows()
      }
      if (options.emit) this._onSearchTextChange?.(nextValue)
    }
    if (this.visible) this.requestPopupPaint()
  }

  private _handleNavigationKey(event: KeyboardEvent): boolean {
    if (!this.visible || event.defaultPrevented || isImeCompositionKey(event) || event.key === 'Process' || this._searchInput.composing) return false
    if (event.key === 'Tab') {
      this.close()
      return false
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      this.close()
      return true
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      this._setKeyboardIndex(this._keyboardIndex + 1)
      this.requestPopupPaint()
      return true
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      this._setKeyboardIndex(this._keyboardIndex - 1)
      this.requestPopupPaint()
      return true
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      const row = this._filteredRows[this._keyboardIndex]
      if (row) this._select(row)
      return true
    }
    return false
  }

  private _selectedIndex(): number {
    return this._filteredRows.findIndex(r => String(r[this._valueKey] ?? '') === this._selectedValue)
  }

  private _setKeyboardIndex(index: number, opts: { allowNone?: boolean } = {}): void {
    if (this._filteredRows.length === 0 || (opts.allowNone && index < 0)) {
      this._keyboardIndex = -1
      this._scrollOffset = 0
      this._grid?.focusRow(null, { select: true, scroll: false })
      return
    }
    this._keyboardIndex = Math.max(0, Math.min(this._filteredRows.length - 1, Math.floor(index)))
    this._scrollToKeyboard()
  }

  private _scrollToKeyboard(): void {
    if (this._keyboardIndex < 0 || this._filteredRows.length === 0) {
      this._scrollOffset = 0
      this._grid?.focusRow(null, { select: true, scroll: false })
      return
    }
    const itemH = this._itemHeight()
    const visibleCount = Math.max(1, Math.min(this._filteredRows.length, this._maxVisibleItems))
    const scrollY = scrollToFixedIndex({
      itemCount: this._filteredRows.length,
      itemSize: itemH,
      viewportSize: visibleCount * itemH,
      currentOffset: this._scrollOffset * itemH,
      index: this._keyboardIndex,
      align: 'nearest',
    })
    const range = calcFixedVirtualRange({
      itemCount: this._filteredRows.length,
      itemSize: itemH,
      viewportSize: visibleCount * itemH,
      scrollOffset: scrollY,
      overscan: 0,
    })
    this._scrollOffset = Math.max(0, range.visibleStartIndex)
    this._grid?.focusRow(this._filteredRows[this._keyboardIndex] ?? null, { select: true })
  }

  private _syncScrollFromGrid(scrollY: number): void {
    const itemH = this._itemHeight()
    const range = calcFixedVirtualRange({
      itemCount: this._filteredRows.length,
      itemSize: itemH,
      viewportSize: Math.max(1, Math.min(this._filteredRows.length, this._maxVisibleItems)) * itemH,
      scrollOffset: scrollY,
      overscan: 0,
    })
    this._scrollOffset = Math.max(0, range.visibleStartIndex)
  }

  private _select(row: Record<string, any>): void {
    this._selectedValue = String(row[this._valueKey] ?? '')
    if (this._onSelect?.(this._selectedValue, row) === false) {
      PopupManager.instance.requestPaint()
      return
    }
    this.close()
  }

  private _activateRow(row: Record<string, any>): void {
    const index = this._filteredRows.indexOf(row)
    if (index >= 0) this._setKeyboardIndex(index)
    this._select(row)
  }

  private _itemHeight(theme: ResolvedTheme = PopupManager.instance.context.theme): number {
    return deriveTextInputStyle(theme).height
  }

  private _paintResizeGrip(dl: DrawList, layout: DropdownGridPopupLayout): void {
    const gripColor = resolveTextColor(
      deriveWindowChromeStyle(layout.theme).gripText,
      this.panelResizing ? 'pressed' : this.panelResizeGripHovered ? 'hovered' : 'normal',
    )
    const grip = layout.resizeGripRect
    drawPopupResizeGrip(dl, grip.x, grip.y, grip.w, grip.h, gripColor)
  }
}
