import { GridColumnMenuController } from './grid/grid_column_menu_controller'
import { GridFilterPopupController } from './grid/grid_filter_popup_controller'
import { changedColumnFilters, GridDataModel } from './grid/grid_data_model'
import { applyGridColumnState, gridColumnState, visibleGridColumns, sampleGridRows, GRID_AUTO_FIT_MAX_WIDTH } from './grid/grid_column_layout'
import type { GridColumnState, GridColumnFilterState, GridFilterRule } from './grid/grid_types'
import { GridActionController } from './grid/grid_action_controller'
import { layoutActions, sameAction, valueFor, type ActionPart } from './grid/grid_action_layout'
import { paintActions } from './grid/grid_action_painter'
import { runCleanupSteps } from '../core/disposable'
import { focusStrokeWidth } from '../theme/focus_style'
import { RenderScrollBox } from '../layout/render_scroll_box'
import { paintGridBoundaries } from './grid/grid_boundaries'
import { paintSelectionBand } from '../rendering/selection_painter'
import { paintChromeStrip, paintHeaderState } from '../rendering/surface_material'
import { isImeCompositionKey } from '../core/keyboard_event'
import { pointInRect } from '../core/geometry'
import { gridBodyBorderSegments, gridColumnBorderEdges } from './grid/grid_border_geometry'
import { paintCheckboxBox, gridSurfaceTokens, pushGridSurface, paintSurfaceBorder, type SurfaceAppearance } from './surface_appearance'
import { FocusManager, type Focusable } from '../core/focus_manager'
import type { CopyableSelection } from '../core/clipboard'
import { GET_POPUP_ANCHOR_RECT } from '../core/popup_anchor'
import { TextMeasurer } from '../core/text_measurer'
import { ellipsizeText } from '../core/text_overflow'
import { constrainSize, type BoxConstraints, type LayoutContext, type Offset, type RenderObject } from '../core/render_object'
import { type RenderBoxOptions } from '../layout/render_box'
import type { InteractiveRenderObject, PointerEvent, WheelPointerEvent } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import { pointerKey, type PointerKey } from '../gestures/pointer_identity'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { paintHBar, paintVBar } from '../rendering/scrollbar'
import { paintSingleLineEditableText } from '../rendering/single_line_text_renderer'
import {
  deriveCheckboxStyle,
  deriveGridCellStyle,
  deriveScrollbarStyle,
  deriveTreeStyle,
  resolveBgColor,
  resolveTextColor,
  type GridCellStyleTokens,
  type ScrollbarStyleTokens,
} from '../theme/component_styles'
import { paintTreeFolder, paintTreeHierarchy, TreeMotion, treeNodeSlots } from './tree_surface'
import { gridHeaderActionRectContains, paintGridFilterIndicator, paintGridHeaderTitle, paintGridSortIndicator, resolveGridHeaderActionLayout } from './grid/grid_header_actions'
import { deriveSelectionSurface } from '../theme/selection_style'
import { deriveComponentPolicy } from '../theme/component_policy'
import { type Color, type ResolvedTheme } from '../theme/theme'
import { GridStateIndicator, type GridStateOptions } from './grid/grid_state'
import type { GridDataState } from './grid/grid_types'
import { GridViewport, type GridColumnClip } from './grid/grid_viewport'
import { gridLabelWidth, paintGridCheckbox, paintGridContent } from './grid/grid_cell_content'
import { defaultGridCellDisplayText, type GridResolvedCellPresentation } from './grid/grid_display_resolver'
import { gridFilterComparableValue } from './grid/grid_filter_condition'
import { GridLookupValueResolver } from './grid/lookup_value_index'
import { GridCellPopupEditors } from './grid/grid_cell_popup_editors'
import { GridEditingController } from './grid/grid_editing_controller'
import { releaseGridPointerCapture } from './grid/grid_pointer_controller'
import { isGridPopupEditor, resolveGridColumnEditorKind } from './grid/grid_column_editor'
import type {
  GridCellStyleOverride,
  GridCellTextOverflow,
  GridColumnDef,
  GridEmbeddedPopupGrid,
  GridPopupAnchorData,
  GridSortState,
  GridSortOrder,
  GridRowStyleOverride,
} from './grid/grid_types'
import { RenderDataGrid } from './grid_view'
import { TreeGridStructureEditController } from './tree_grid_structure_edit_controller'
import { isIconName, paintIconGlyph } from './icon'

export interface TreeGridNode<T extends Record<string, any> = any> {
  key: string
  row: T
  children?: TreeGridNode<T>[]
  icon?: string // 内置 IconName、emoji 或单字符图标
  selectable?: boolean
  checkable?: boolean
}

export type TreeGridSelectionMode = 'single' | 'check'

export interface TreeGridCheckChange<T extends Record<string, any> = any> {
  checkedKeys: string[]
  halfCheckedKeys: string[]
  checkedNodes: TreeGridNode<T>[]
  halfCheckedNodes: TreeGridNode<T>[]
  toggledNode: TreeGridNode<T>
}

export type TreeGridNodeInput<T extends Record<string, any> = any> =
  | TreeGridNode<T>
  | T
  | string
  | number
  | null

export interface TreeGridCell<T extends Record<string, any> = any> {
  node: TreeGridNode<T>
  row: T
  key: keyof T & string
  column: GridColumnDef<T>
}

export interface TreeGridSelectionState<T extends Record<string, any> = any> {
  selectedKey: string
  selectedNode: TreeGridNode<T> | null
  selectedRow: T | null
  focusedNode: TreeGridNode<T> | null
  focusedRow: T | null
  focusedKey: (keyof T & string) | null
  focusedColumn: GridColumnDef<T> | null
  focusedCell: TreeGridCell<T> | null
  checkedKeys: string[]
  halfCheckedKeys: string[]
  checkedNodes: TreeGridNode<T>[]
  halfCheckedNodes: TreeGridNode<T>[]
}

export interface TreeGridRowStyleArgs<T extends Record<string, any> = any> {
  node: TreeGridNode<T>
  row: T
  theme: ResolvedTheme
  backgroundColor: Color
  rowIndex: number
  sourceRowIndex: number
  itemIndex: number
  selected: boolean
  hovered: boolean
  focused: boolean
  editing: boolean
}

export interface TreeGridCellStyleArgs<T extends Record<string, any> = any> extends TreeGridRowStyleArgs<T> {
  value: any
  column: GridColumnDef<T>
  colIndex: number
}

export interface TreeGridCellDisplayTextArgs<T extends Record<string, any> = any> extends TreeGridCellStyleArgs<T> {
  defaultDisplayText: string
}

interface FilteredTreeGridNode<T extends Record<string, any> = any> {
  node: TreeGridNode<T>
  children: FilteredTreeGridNode<T>[]
}

export interface TreeGridVisibleNodeItem<T extends Record<string, any> = any> {
  kind: 'data'
  depth: number
  isLast?: boolean
  continuations?: readonly boolean[]
  reserveIcon?: boolean
  pathKey: string
  parentPathKey: string | null
  row: T
  sourceIndex: number
  dataRowIndex: number
  node: TreeGridNode<T>
  hasChildren: boolean
  expanded: boolean
}

export interface TreeGridOptions<T extends Record<string, any>> extends RenderBoxOptions, GridStateOptions {
  columns: GridColumnDef<T>[]
  roots: TreeGridNode<T>[]
  treeColumnKey: keyof T & string
  focusMode?: 'self' | 'owner'
  selectionMode?: TreeGridSelectionMode
  checkedKeys?: readonly string[]
  defaultCheckedKeys?: readonly string[]
  defaultExpandedKeys?: readonly string[]
  defaultExpandAll?: boolean
  rowHeight?: number
  headerHeight?: number
  reserveScrollbars?: boolean
  appearance?: SurfaceAppearance
  filters?: GridFilterRule[]
  quickFilter?: string
  autoFitColumns?: boolean
  sortable?: boolean
  resizableColumns?: boolean
  editable?: boolean
  cellTextOverflow?: GridCellTextOverflow
  getCellDisplayText?: (args: TreeGridCellDisplayTextArgs<T>) => string | null | undefined
  copyable?: boolean
  copyText?: (node: TreeGridNode<T>, column: GridColumnDef<T> | null) => string | null | undefined
  resolveRowStyle?: (args: TreeGridRowStyleArgs<T>) => GridRowStyleOverride | null | undefined
  resolveCellStyle?: (args: TreeGridCellStyleArgs<T>) => GridCellStyleOverride | null | undefined
  onCellChange?: (node: TreeGridNode<T>, key: keyof T & string, value: any) => void
  onSelect?: (node: TreeGridNode<T>) => void
  onActivate?: (node: TreeGridNode<T>) => void
  onExpand?: (node: TreeGridNode<T>, expanded: boolean) => void
  onCheck?: (payload: TreeGridCheckChange<T>) => void
}

interface TreeGridRowPresentation<T extends Record<string, any> = any> {
  args: TreeGridRowStyleArgs<T>
  override: GridRowStyleOverride | null
  material?: ReturnType<typeof deriveSelectionSurface>
  backgroundColor: { r: number; g: number; b: number; a: number } | null
  textColor: { r: number; g: number; b: number; a: number }
  borderColor: { r: number; g: number; b: number; a: number } | null
  fontSize: number
  fontFamily: string
}

interface TreeGridCellPresentation<T extends Record<string, any>> extends GridResolvedCellPresentation<T> {
  args: TreeGridCellStyleArgs<T>
}

interface TreeCellLayout {
  arrowCenterX: number
  arrowHitRect: { x: number; y: number; w: number; h: number } | null
  checkboxRect: { x: number; y: number; w: number; h: number } | null
  iconX: number
  textX: number
}

function hitsExpander(layout: TreeCellLayout, point: Offset): boolean {
  const rect = layout.arrowHitRect
  return !!rect && point.x < rect.x + rect.w && pointInRect(point, rect)
}

type TreeGridPointerOwnerMode = 'action' | 'drag' | 'number-stepper'

export class RenderTreeGrid<T extends Record<string, any> = any>
  extends RenderScrollBox implements InteractiveRenderObject, Focusable, CopyableSelection {
  static override debugTypeName = 'RenderTreeGrid'
  readonly revealOnPointerFocus = false
  editable: boolean
  onCellChange?: (node: TreeGridNode<T>, key: keyof T & string, value: any) => void
  onSelect?: (node: TreeGridNode<T>) => void
  onActivate?: (node: TreeGridNode<T>) => void
  onExpand?: (node: TreeGridNode<T>, expanded: boolean) => void
  onCheck?: (payload: TreeGridCheckChange<T>) => void

  private _columns: GridColumnDef<T>[]
  private _allColumns: GridColumnDef<T>[]
  private _defaults: GridColumnState[]
  private readonly _columnMenu: GridColumnMenuController<T>
  private readonly _filterPopup: GridFilterPopupController<T>
  private readonly _filterModel: GridDataModel<T>
  private _quickFilter = ''
  private _ruleMatch?: (row: T, index: number) => boolean
  private _filteredKeys = new Set<string>()
  autoFitColumns: boolean
  private readonly _lookupValues: GridLookupValueResolver<T>
  private _roots: TreeGridNode<T>[]
  private _treeColumnKey: keyof T & string
  private _selectionMode: TreeGridSelectionMode
  private _viewport: GridViewport<T>
  private _sortable: boolean
  private _resizableColumns: boolean
  private _appearance: SurfaceAppearance
  private _sortState: GridSortState = { key: '', order: null }
  private readonly _filterValues = new Map<string, string>()
  private _selectedKey = ''
  private _checkedLeafKeys = new Set<string>()
  private _fullyCheckedKeys = new Set<string>()
  private _halfCheckedKeys = new Set<string>()
  private readonly _treeMotion = new TreeMotion(() => this.markNeedsPaint(), () => this.owner?.animationClock)
  private _expanded = new Set<string>()
  private readonly _indicator = new GridStateIndicator(tick => this.registerAnimation(tick), rect => this.markNeedsPaint(rect))
  private _emptyIcon?: import('./icon').IconName
  private _loadingAnimation = false
  get emptyIcon() { return this._emptyIcon }
  set emptyIcon(value: import('./icon').IconName | undefined) {
    this._emptyIcon = value
    this.markNeedsPaint()
  }
  get loadingAnimation(): boolean { return this._loadingAnimation }
  set loadingAnimation(value: boolean) {
    this._loadingAnimation = value
    if (!value) this._indicator.stop()
    this.markNeedsPaint()
  }
  private _dataState: GridDataState
  private _stateMessage: string
  get dataState(): GridDataState { return this._dataState }
  set dataState(value: GridDataState) {
    if (this._dataState === value || this._disposed) return
    if (value !== 'ready' && this.editing.state && !this.editing.commitEdit()) return
    this._resetActions()
    this._closeHeader()
    this._indicator.stop()
    this._dataState = value
    this._resetOwnerInteractionState()
    this._releasePointerOwner()
    this.markNeedsPaint()
  }
  get effectiveDataState(): GridDataState {
    return this._dataState === 'ready' && !this._visibleItems.length ? 'empty' : this._dataState
  }
  get stateMessage(): string { return this._stateMessage }
  set stateMessage(value: string) {
    this._stateMessage = value
    this.markNeedsPaint()
  }

  private readonly _actions = new GridActionController<T>(this, () => this.markNeedsPaint())
  private _hoverAction?: ActionPart<T>
  private _pressAction?: { part: ActionPart<T>; node: TreeGridNode<T>; key: string }
  private _visibleItems: TreeGridVisibleNodeItem<T>[] = []
  private _visibleIndexByKey = new Map<string, number>()
  private _sourceNodes: TreeGridNode<T>[] = []
  private _candidateTheme?: ResolvedTheme
  private _sourceIndexByKey = new Map<string, number>()
  private _hoveredItemIndex = -1
  private _focusedItemIndex = -1
  private _filteredFocusKey?: string
  private readonly _focusMode: 'self' | 'owner'
  private _ownerNavigationActive = false
  private _pointerOwnerRevision = 0
  private _disposed = false
  private _focusedColIndex = -1
  private _focused = false
  private _suppressNextFocusReveal = false
  private _revealKeyOnNextLayout: string | null = null
  private _dragPointerKey?: PointerKey
  private _pointerOwnerMode?: TreeGridPointerOwnerMode
  private _releasePointerCapture?: () => void
  private _cellTextOverflow: GridCellTextOverflow
  private _getCellDisplayText?: TreeGridOptions<T>['getCellDisplayText']
  private _copyable: boolean
  private _copyText?: TreeGridOptions<T>['copyText']
  private _resolveRowStyle?: TreeGridOptions<T>['resolveRowStyle']
  private _resolveCellStyle?: TreeGridOptions<T>['resolveCellStyle']
  readonly structureEditing: TreeGridStructureEditController<T>
  readonly editing: GridEditingController<T>
  private readonly _cellPopupEditors: GridCellPopupEditors<T>

  constructor(options: TreeGridOptions<T>) {
    super(options)
    this._focusMode = options.focusMode ?? 'self'
    this._dataState = options.dataState ?? 'ready'
    this._stateMessage = options.stateMessage ?? ''
    this._emptyIcon = options.emptyIcon
    this._loadingAnimation = options.loadingAnimation ?? true
    this.autoFitColumns = options.autoFitColumns ?? false
    this._allColumns = this._withTreeColumn(options.columns, options.treeColumnKey)
    this._columns = visibleGridColumns(this._allColumns)
    this._defaults = gridColumnState(this._allColumns)
    this._filterModel = new GridDataModel({ columns: this._allColumns, rows: [], filters: options.filters })
    this._filterModel.filterLabel = (column, index) => this._displayTextForColumn(this._sourceNodes[index]!, column)
    this._filterModel.includeFilterCandidate = (index, key) => this._matchesTextFilters(this._sourceNodes[index]!, key)
    this._quickFilter = options.quickFilter?.trim().toLowerCase() ?? ''
    this._prepareRules()
    this._lookupValues = new GridLookupValueResolver(options.columns)
    this._roots = options.roots
    this._treeColumnKey = this._resolveTreeColumnKey(options.treeColumnKey)
    this._selectionMode = options.selectionMode ?? 'single'
    this._viewport = new GridViewport<T>({
      rowHeight: options.rowHeight,
      headerHeight: options.headerHeight,
      reserveScrollbars: options.reserveScrollbars,
      autoHorizontalGutter: options.reserveScrollbars === undefined,
    })
    const header = {
      owner: this, viewport: this._viewport, getGlobalOffset: () => this.globalOffset,
      getColumns: () => this._columns, onMarkNeedsPaint: () => this.markNeedsPaint(),
    }
    this._filterPopup = new GridFilterPopupController<T>({
      ...header,
      dataModel: this,
      applyFilters: (key, rules) => {
        this._filterValues.delete(key)
        this._applyFilters(rules)
      },
    })
    this._columnMenu = new GridColumnMenuController<T>({
      ...header,
      getColumns: () => this._columns.map(c => ({ ...c, sortable: c.sortable ?? this._sortable })),
      getAllColumns: () => this.columns,
      getColumnState: () => this.getColumnState(),
      getSort: () => this._sortState.order ? [{ key: this._sortState.key, order: this._sortState.order }] : [],
      getFilters: () => this.filters,
      getFilterValue: key => this.getFilterValue(key),
      canHideColumn: key => key !== this._treeColumnKey,
      canAutoFitColumns: () => this.autoFitColumns,
      setColumnState: state => this.setColumnState(state),
      setSort: sort => { this.sortState = sort[0] ?? { key: '', order: null } },
      clearColumnFilter: key => this.clearColumnFilter(key),
      clearAllFilters: () => this.clearAllFilters(),
      hasQuickFilter: () => !!this.quickFilter,
      openFilterPopup: index => this.openFilterPopup(index),
      autoFitColumn: index => this.autoFitColumn(index),
      autoFitAllColumns: () => this.autoFitAllColumns(),
      resetColumnWidths: () => this.resetColumnWidths(),
      resetColumnState: () => this.resetColumnState(),
    })
    this._viewport.onHorizontalScroll = () => this._resetActions()
    this._viewport.onViewportScroll = () => {
      this._resetActions()
      this.tooltip = undefined
      this._hoveredItemIndex = this._viewport.refreshHover(this.scrollHoverPosition, this.globalOffset, this._columns, this._visibleItems.length)
    }
    this._sortable = options.sortable ?? true
    this._resizableColumns = options.resizableColumns ?? true
    this._appearance = options.appearance ?? 'framed'
    this.editable = this._focusMode === 'owner' ? false : options.editable ?? false
    this._cellTextOverflow = options.cellTextOverflow ?? 'ellipsis'
    this._getCellDisplayText = options.getCellDisplayText
    this._copyable = options.copyable ?? true
    this._copyText = options.copyText
    this._resolveRowStyle = options.resolveRowStyle
    this._resolveCellStyle = options.resolveCellStyle
    this.onCellChange = options.onCellChange
    this.onSelect = options.onSelect
    this.onActivate = options.onActivate
    this.onExpand = options.onExpand
    this.onCheck = options.onCheck

    if (options.defaultExpandAll) this._collectExpandableKeys(this._roots, this._expanded)
    for (const key of options.defaultExpandedKeys ?? []) this._expanded.add(key)
    for (const key of options.checkedKeys ?? options.defaultCheckedKeys ?? []) this._checkedLeafKeys.add(key)

    this._reindexSourceNodes()
    this._recomputeCheckState()
    this._syncVisibleItems()
    this.structureEditing = new TreeGridStructureEditController<T>({
      getColumns: () => this._columns,
      getVisibleItems: () => this._visibleItems,
      onCellChange: (node, key, value) => this.onCellChange?.(node as TreeGridNode<T>, key, value),
      onInvalidateVisibleItems: () => this._refreshAfterDataChange(),
      onMarkNeedsPaint: () => this.markNeedsPaint(),
    })
    this._cellPopupEditors = new GridCellPopupEditors<T>({
      owner: this as any,
      structureEditing: this.structureEditing,
      getVisibleRows: () => this._visibleItems.map(item => item.row),
      onEndEdit: () => this.editing.endEdit(),
      createEmbeddedGrid: () => new RenderDataGrid<Record<string, any>>({
        columns: [],
        rows: [],
        editable: false,
        resizableColumns: false,
        sortable: false,
        reserveScrollbars: false,
        appearance: 'flush',
      }) as GridEmbeddedPopupGrid,
    })
    this.editing = new GridEditingController<T>({
      owner: this,
      focusableOwner: this,
      structureEditing: this.structureEditing,
      cellPopupEditors: this._cellPopupEditors,
      editable: () => this.editable,
      getColumns: () => this._columns,
      getVisibleRows: () => this._visibleItems.map(item => item.row),
      getVisibleRowId: () => null,
      getVisibleRowIndexForRowId: () => -1,
      getEditTextMetrics: (row, col) => this._editTextMetrics(row, col),
      measureText: (text, fontSize, fontFamily) => TextMeasurer.measureWidth(text, fontSize, fontFamily),
      getCellGlobalRect: (row, col) => this._editorRect(row, col),
      getCellEditRect: (row, col) => this._editorRect(row, col, true),
      onRevealCaret: (row, col, offset, insets) => this._viewport.scrollToColumnPoint(
        this._columns, col, this._editorInset(row, col) + offset, insets,
      ),
      onMarkNeedsPaint: () => this.markNeedsPaint(),
      onRevealCell: (row, col) => {
        this._viewport.scrollToRow(this._visibleItems.length, row)
        this._viewport.scrollToColumn(this._columns, col)
      },
      onFocusedCellChange: (row, col) => {
        this._focusedItemIndex = row
        this._focusedColIndex = col
      },
    })
    if (this._focusMode === 'self') FocusManager.instance.register(this)
  }

  override visitChildren(_visitor: (child: RenderObject) => void): void {}

  [GET_POPUP_ANCHOR_RECT](anchor?: GridPopupAnchorData): { x: number; y: number; width: number; height: number } {
    const row = anchor?.row ?? this._focusedItemIndex
    const col = anchor?.col ?? Math.max(0, this._focusedColIndex)
    const rect = this._cellGlobalRect(row, col)
    return {
      x: rect.x,
      y: rect.y,
      width: rect.w,
      height: rect.h,
    }
  }

  focusIn(): void {
    if (this._focusMode === 'owner' || this._disposed || !this.visible) return
    this._focused = true
    if (this._visibleItems.length > 0) {
      if (this._suppressNextFocusReveal && this._focusedItemIndex >= 0) {
        this._focusedItemIndex = Math.min(this._focusedItemIndex, this._visibleItems.length - 1)
      } else if (this._selectionMode === 'check') {
        const checkAnchor = this._findCheckAnchorIndex()
        if (checkAnchor >= 0) this._focusedItemIndex = checkAnchor
        else {
          const selectedIndex = this._selectedKey ? this._visibleIndexByKey.get(this._selectedKey) ?? -1 : -1
          this._focusedItemIndex = selectedIndex >= 0 ? selectedIndex : 0
        }
      } else {
        const selectedIndex = this._selectedKey ? this._visibleIndexByKey.get(this._selectedKey) ?? -1 : -1
        if (selectedIndex >= 0) this._focusedItemIndex = selectedIndex
        else if (this._focusedItemIndex < 0) this._focusedItemIndex = 0
      }
    }
    if (this._focusedColIndex < 0) this._focusedColIndex = this._defaultFocusedColumnIndex()
    else this._focusedColIndex = this._normalizeFocusedColumn(this._focusedColIndex)
    if (!this._suppressNextFocusReveal) this._scrollToFocused()
    this.markNeedsPaint()
  }

  focusOut(): void {
    this._actions.focusOut()
    this._focused = false
    this.markNeedsPaint()
  }

  get isFocused(): boolean { return this._focused }

  getCopyText(): string | null {
    if (this.effectiveDataState !== 'ready') return null
    if (!this._copyable) return null
    const item = this._selectedVisibleItem() ?? this._visibleItems[this._focusedItemIndex] ?? null
    if (!item) return null
    const column = this._focusedColIndex >= 0 ? this._columns[this._focusedColIndex] ?? null : null
    const customText = this._copyText?.(item.node, column)
    if (customText !== undefined) return customText ?? null
    if (column) return this._displayTextForColumn(item.node, column) ?? null
    const text = this._columns.map(entry => this._displayTextForColumn(item.node, entry)).join('\t')
    return text
  }

  get cellTextOverflow(): GridCellTextOverflow { return this._cellTextOverflow }
  set cellTextOverflow(value: GridCellTextOverflow) {
    const next = value === 'clip' ? 'clip' : 'ellipsis'
    if (next === this._cellTextOverflow) return
    this._cellTextOverflow = next
    this.markNeedsPaint()
  }

  private _withTreeColumn(columns: GridColumnDef<T>[], key: string): GridColumnDef<T>[] {
    const tree = columns.find(c => c.key === key) ?? columns[0]
    return tree?.hidden ? columns.map(c => c === tree ? { ...c, hidden: false } : c) : columns
  }

  get columns(): GridColumnDef<T>[] { return this._allColumns }
  get visibleColumns(): GridColumnDef<T>[] { return this._columns.slice() }
  set columns(columns: GridColumnDef<T>[]) {
    if (this._allColumns === columns) return
    this._replaceColumns(columns, true)
  }

  private _replaceColumns(columns: GridColumnDef<T>[], reset: boolean): void {
    const focused = this._columns[this._focusedColIndex]?.key
    this._closeHeader()
    this.editing.endEdit()
    this._resetActions()
    this._allColumns = this._withTreeColumn(columns, this._treeColumnKey)
    if (reset) this._defaults = gridColumnState(this._allColumns)
    this._columns = visibleGridColumns(this._allColumns)
    this._lookupValues.syncColumns(this._allColumns)
    this._treeColumnKey = this._resolveTreeColumnKey(this._treeColumnKey)
    const previous = this._sortState
    this._sortState = this._normalizeSortState(previous)
    const filtered = this._hasActiveFilter()
    this._filterModel.columns = this._allColumns
    this._prepareRules()
    for (const key of this._filterValues.keys()) {
      if (!this._allColumns.some(c => c.key === key)) this._filterValues.delete(key)
    }
    this._viewport.resetColumnWidths()
    this._viewport.hoveredHeaderCol = -1
    if (this._viewport.resizingCol >= 0) {
      this._viewport.resizingCol = -1
      this._releasePointerOwner()
    }
    if (filtered || previous.key !== this._sortState.key) this._syncVisibleItems()
    this._focusedColIndex = this._normalizeFocusedColumn(this._columns.findIndex(c => c.key === focused))
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  getColumnState(): GridColumnState[] {
    return gridColumnState(this._allColumns, this._columns, this._viewport.colWidths)
  }

  setColumnState(state: GridColumnState[]): void {
    if (this._disposed || (this.editing.state && !this.editing.commitEdit())) return
    this._replaceColumns(applyGridColumnState(this._allColumns, state), false)
  }

  resetColumnState(): void { this.setColumnState(this._defaults) }

  resetColumnWidths(): void {
    const defaults = new Map(this._defaults.map(entry => [entry.key, entry]))
    this.setColumnState(this.getColumnState().map(entry => ({
      ...entry, width: defaults.get(entry.key)?.width, widthMode: defaults.get(entry.key)?.widthMode,
    })))
  }

  private _fitWidth(column: GridColumnDef<T>): number {
    const tokens = deriveGridCellStyle(this.currentTheme)
    const measure = (text: string) => TextMeasurer.measureWidth(text, tokens.fontSize, tokens.fontFamily)
    const header = resolveGridHeaderActionLayout({
      columnX: 0, columnWidth: 1000, headerY: 0, headerHeight: this._viewport.headerHeight,
      paddingH: tokens.paddingH, fontSize: tokens.fontSize, metrics: tokens.headerAction,
      showSort: column.sortable ?? this._sortable, showFilter: !!column.filterable, groupIndex: -1,
    })
    let width = measure(column.title) + tokens.paddingH + 1000 - header.titleRight
    for (const item of sampleGridRows(this._visibleItems)) {
      if (column.actions?.length && column.key !== this._treeColumnKey) {
        const parts = layoutActions({ ...column, align: 'left' }, item.row,
          { x: 0, y: 0, w: Number.MAX_SAFE_INTEGER, h: this._viewport.rowHeight }, this.currentTheme, false)
        const last = parts[parts.length - 1]?.rect
        if (last) width = Math.max(width, last.x + last.width + 4)
        continue
      }
      const start = column.key === this._treeColumnKey
        ? this._treeCellLayout(item, 0, 0, this.currentTheme, tokens).textX : tokens.paddingH
      width = Math.max(width, measure(this._displayTextForColumn(item.node, column)) + start + tokens.paddingH)
    }
    const min = column.minWidth ?? (column.type === 'checkbox' ? 52 : 40)
    return Math.ceil(Math.max(min, Math.min(GRID_AUTO_FIT_MAX_WIDTH, width)))
  }

  autoFitColumn(column: number | string): boolean {
    const index = this._columnIndex(column)
    if (!this._columns[index]) return false
    this._fitColumns([this._columns[index]!])
    return true
  }

  autoFitAllColumns(): void { this._fitColumns(this._columns) }

  private _fitColumns(columns: GridColumnDef<T>[]): void {
    const widths = new Map(columns.map(c => [c.key, this._fitWidth(c)]))
    this.setColumnState(this.getColumnState().map(c => widths.has(c.key)
      ? { ...c, width: widths.get(c.key), widthMode: 'interactive' } : c))
  }

  private _columnIndex(column: number | string): number {
    return typeof column === 'number' ? column : this._columns.findIndex(c => c.key === column)
  }

  private _closeHeader(): void {
    this._columnMenu.closeColumnMenu()
    this._filterPopup.closeFilterPopup()
    this._viewport.hoveredFilterCol = -1
  }

  openColumnMenu(column: number | string, position?: Offset): boolean {
    const index = this._columnIndex(column)
    if (this._disposed || !this.visible || this._focusMode === 'owner' || !this._columns[index]) return false
    if (this.editing.state && !this.editing.commitEdit()) return false
    this._resetActions()
    this._filterPopup.closeFilterPopup()
    return this._columnMenu.openColumnMenu(index, position)
  }

  onContextMenu(position: Offset): boolean {
    if (!this._viewport.inHeader(position, this.globalOffset)) return false
    return this.openColumnMenu(this._viewport.colAtX(position.x, this.globalOffset, this._columns), position)
  }

  openFilterPopup(column: number | string, mode?: 'values' | 'condition'): boolean {
    const index = this._columnIndex(column)
    if (this._disposed || !this.visible || this._focusMode === 'owner' || !this._columns[index]?.filterable) return false
    if (this.editing.state && !this.editing.commitEdit()) return false
    this._resetActions()
    this._columnMenu.closeColumnMenu()
    this._filterPopup.openFilterPopup(index, mode)
    return true
  }

  refreshLookup(columnKey?: string): boolean {
    if (!this._lookupValues.refresh(this._allColumns, columnKey)) return false
    this._closeHeader()
    this._syncVisibleItems()
    this.markNeedsPaint()
    return true
  }

  get roots(): TreeGridNode<T>[] { return this._roots }
  set roots(roots: TreeGridNode<T>[]) {
    if (roots === this._roots) return
    this._closeHeader()
    this._roots = roots
    this._pruneExpandedState()
    this._reindexSourceNodes()
    this._recomputeCheckState()
    this._syncVisibleItems()
    this.markNeedsPaint()
  }

  get treeColumnKey(): keyof T & string { return this._treeColumnKey }
  set treeColumnKey(key: keyof T & string) {
    const nextKey = this._resolveTreeColumnKey(key)
    if (nextKey === this._treeColumnKey) return
    this._treeColumnKey = nextKey
    this.markNeedsPaint()
  }

  get selectionMode(): TreeGridSelectionMode { return this._selectionMode }
  set selectionMode(mode: TreeGridSelectionMode) {
    if (mode === this._selectionMode) return
    this._selectionMode = mode
    this.editing.endEdit()
    this.markNeedsPaint()
  }

  get sortState(): GridSortState { return { ...this._sortState } }
  set sortState(sortState: GridSortState) {
    const normalized = this._normalizeSortState(sortState)
    if (normalized.key === this._sortState.key && normalized.order === this._sortState.order) return
    if (!this._prepareProjectionChange()) return
    this._sortState = normalized
    this._syncVisibleItems(true)
    this.markNeedsPaint()
  }

  private _prepareProjectionChange(): boolean {
    if (this._disposed || (this.editing.state && !this.editing.commitEdit())) return false
    this._closeHeader()
    return true
  }

  private _prepareRules(): void {
    const rules = this._filterModel.filters
    this._filteredKeys = new Set(rules.map(rule => rule.key))
    this._ruleMatch = rules.length ? this._filterModel.createFilterPredicate() : undefined
  }

  get filters(): GridFilterRule[] { return this._filterModel.filters }
  set filters(rules: GridFilterRule[]) {
    if (this._filterModel.hasSameFilters(rules)) return
    if (!this._prepareProjectionChange()) return
    this._applyFilters(rules)
  }

  getFilters(): GridFilterRule[] { return this.filters }
  setFilters(rules: GridFilterRule[]): void { this.filters = rules }

  get quickFilter(): string { return this._quickFilter }
  set quickFilter(value: string) {
    const normalized = value.trim().toLowerCase()
    if (normalized === this._quickFilter) return
    if (!this._prepareProjectionChange()) return
    this._quickFilter = normalized
    this._syncVisibleItems()
    this.markNeedsPaint()
  }

  getQuickFilter(): string { return this.quickFilter }
  setQuickFilter(value: string): void { this.quickFilter = value }

  getColumnFilters(): GridColumnFilterState[] {
    return Array.from(this._filterValues, ([key, value]) => ({ key, value }))
  }

  setColumnFilters(filters: GridColumnFilterState[]): void {
    const next = changedColumnFilters(this._filterValues, filters)
    if (!next) return
    if (!this._prepareProjectionChange()) return
    this._filterValues.clear()
    for (const [key, value] of next) this._filterValues.set(key, value)
    this._syncVisibleItems()
    this.markNeedsPaint()
  }

  private _applyFilters(rules: GridFilterRule[]): void {
    this._filterModel.filters = rules
    this._prepareRules()
    this._syncVisibleItems()
    this.markNeedsPaint()
  }

  getFilterValue(key: string): string { return this._filterValues.get(key) ?? '' }

  clearColumnFilter(key: string): void {
    if (!this._filterValues.has(key) && !this._filteredKeys.has(key)) return
    if (!this._prepareProjectionChange()) return
    this._filterValues.delete(key)
    this._applyFilters(this.filters.filter(rule => rule.key !== key))
  }

  distinctFilterValues(key: string, limit?: number) {
    // Reuse the grid model's bounded cache. Its rows are in source order,
    // independent of expansion and retained ancestors.
    if (this._candidateTheme !== this.currentTheme) {
      this._candidateTheme = this.currentTheme
      this._filterModel.invalidateDistinctFilterValuesCache()
    }
    return this._filterModel.distinctFilterValues(key, limit)
  }

  get filterValues(): ReadonlyMap<string, string> { return this._filterValues }

  setFilterValue(key: string, value: string): boolean {
    const current = this._filterValues.get(key) ?? ''
    if (current === value) return false
    if (!this._prepareProjectionChange()) return false
    if (value) this._filterValues.set(key, value)
    else this._filterValues.delete(key)
    this._syncVisibleItems()
    this.markNeedsPaint()
    return true
  }

  clearAllFilters(): boolean {
    if (!this._hasActiveFilter() && !this._filterValues.size) return false
    if (!this._prepareProjectionChange()) return false
    this._quickFilter = ''
    this._filterModel.filters = []
    this._prepareRules()
    this._filterValues.clear()
    this._syncVisibleItems()
    this.markNeedsPaint()
    return true
  }

  get expandedKeys(): string[] { return [...this._expanded] }
  set expandedKeys(keys: readonly string[]) {
    const next = new Set(keys.filter(key => this._sourceIndexByKey.has(key)))
    const changed = next.size !== this._expanded.size || [...next].some(key => !this._expanded.has(key))
    if (!changed) return
    this._expanded = next
    this._syncVisibleItems()
    this.markNeedsPaint()
  }

  get selectedKey(): string { return this._selectedKey }
  set selectedKey(key: string) {
    const nextKey = key && this._isSelectableKey(key) ? key : ''
    if (nextKey === this._selectedKey) return
    this._filteredFocusKey = undefined
    this._selectedKey = nextKey
    if (nextKey) {
      this._expandAncestors(nextKey)
      this._revealKeyOnNextLayout = nextKey
      this._syncVisibleItems()
    }
    this.markNeedsPaint()
  }

  get checkedKeys(): string[] { return [...this._checkedLeafKeys] }
  set checkedKeys(keys: readonly string[]) {
    const next = new Set(keys)
    const changed = next.size !== this._checkedLeafKeys.size || [...next].some(key => !this._checkedLeafKeys.has(key))
    if (!changed) return
    this._checkedLeafKeys = next
    this._recomputeCheckState()
    this.markNeedsPaint()
  }

  get halfCheckedKeys(): string[] { return [...this._halfCheckedKeys] }

  getVisibleNodes(): readonly TreeGridNode<T>[] {
    return this._visibleItems.map(item => item.node)
  }

  getVisibleRows(): readonly T[] {
    return this._visibleItems.map(item => item.row)
  }

  getSelectionState(): TreeGridSelectionState<T> {
    const selectedNode = this.getSelectedNode()
    const focusedNode = this.getFocusedNode()
    const focusedColumn = this.getFocusedColumn()
    return {
      selectedKey: this._selectedKey,
      selectedNode,
      selectedRow: selectedNode?.row ?? null,
      focusedNode,
      focusedRow: focusedNode?.row ?? null,
      focusedKey: focusedColumn ? focusedColumn.key as keyof T & string : null,
      focusedColumn,
      focusedCell: this.getFocusedCell(),
      checkedKeys: this.checkedKeys,
      halfCheckedKeys: this.halfCheckedKeys,
      checkedNodes: this._resolveNodes([...this._checkedLeafKeys]),
      halfCheckedNodes: this._resolveNodes([...this._halfCheckedKeys]),
    }
  }

  getSelectedNode(): TreeGridNode<T> | null {
    return this._selectedKey ? this._findNodeByKey(this._roots, this._selectedKey) : null
  }

  getSelectedRow(): T | null {
    return this.getSelectedNode()?.row ?? null
  }

  getFocusedNode(): TreeGridNode<T> | null {
    return this._visibleItems[this._focusedItemIndex]?.node ?? null
  }

  getFocusedRow(): T | null {
    return this.getFocusedNode()?.row ?? null
  }

  getFocusedColumn(): GridColumnDef<T> | null {
    return this._columns[this._focusedColIndex] ?? null
  }

  getFocusedKey(): (keyof T & string) | null {
    const column = this.getFocusedColumn()
    return column ? column.key as keyof T & string : null
  }

  getFocusedCell(): TreeGridCell<T> | null {
    const node = this.getFocusedNode()
    const column = this.getFocusedColumn()
    if (!node || !column) return null
    return {
      node,
      row: node.row,
      key: column.key as keyof T & string,
      column,
    }
  }

  beginEdit(row: TreeGridNodeInput<T>, column: (keyof T & string) | number): boolean {
    if (this.effectiveDataState !== 'ready') return false
    const rowIndex = this._resolveVisibleItemIndex(row)
    const colIndex = this._resolveColumnIndex(column)
    if (rowIndex < 0 || colIndex < 0) return false
    return this.editing.beginEdit(rowIndex, colIndex)
  }

  get editingCell(): (TreeGridCell<T> & { text: string }) | null {
    const cell = this.editing.editingCell
    if (!cell) return null
    const item = this._visibleItems[cell.row]
    const column = this._columns[cell.col]
    if (!item || !column) return null
    return {
      node: item.node,
      row: item.row,
      key: column.key as keyof T & string,
      column,
      text: cell.text,
    }
  }

  commitEdit(): void {
    this.editing.commitEdit()
  }

  cancelEdit(): void {
    this.editing.cancelEdit()
  }

  focusRow(row: TreeGridNodeInput<T>, options: { select?: boolean; scroll?: boolean } = {}): boolean {
    return this.focusCell(row, -1, { ...options, select: options.select ?? true })
  }

  focusCell(
    row: TreeGridNodeInput<T>,
    column: (keyof T & string) | number,
    options: { select?: boolean; scroll?: boolean } = {},
  ): boolean {
    const select = options.select ?? false
    const rowIndex = this._resolveVisibleItemIndex(row)
    const colIndex = this._resolveColumnIndex(column)
    if (rowIndex < 0 || rowIndex >= this._visibleItems.length) {
      this._filteredFocusKey = undefined
      const changed = this._focusedItemIndex !== -1 || this._focusedColIndex !== -1
      this._focusedItemIndex = -1
      this._focusedColIndex = -1
      const previousSelectedKey = this._selectedKey
      if (select && this._selectionMode === 'single') this._selectedKey = ''
      if (changed || previousSelectedKey !== this._selectedKey) this.markNeedsPaint()
      return row === null
    }
    if (colIndex < 0 && !(typeof column === 'number' && Math.floor(column) === -1)) return false

    const item = this._visibleItems[rowIndex]
    if (!item) return false
    this._filteredFocusKey = undefined
    const previousRow = this._focusedItemIndex
    const previousCol = this._focusedColIndex
    const previousSelectedKey = this._selectedKey
    this._focusedItemIndex = rowIndex
    this._focusedColIndex = this._normalizeFocusedColumn(colIndex)
    if (select && this._selectionMode === 'single' && item.node.selectable !== false) {
      this._selectedKey = item.node.key
    }
    if (options.scroll ?? true) this._scrollToFocused()
    if (
      previousRow !== this._focusedItemIndex ||
      previousCol !== this._focusedColIndex ||
      previousSelectedKey !== this._selectedKey
    ) {
      this.markNeedsPaint()
    }
    return true
  }

  selectNode(node: TreeGridNode<T> | string | null): boolean {
    if (node === null) {
      this._filteredFocusKey = undefined
      const changed = this._selectedKey !== ''
      this._selectedKey = ''
      if (changed) this.markNeedsPaint()
      return changed
    }
    const key = typeof node === 'string' ? node : node.key
    const nextKey = key && this._isSelectableKey(key) ? key : ''
    if (!nextKey) return false
    if (nextKey === this._selectedKey) return true
    this.selectedKey = nextKey
    return true
  }

  setCellValue(row: TreeGridNodeInput<T>, key: keyof T & string, value: any): boolean {
    const rowIndex = this._resolveVisibleItemIndex(row)
    const colIndex = this._resolveColumnIndex(key)
    if (rowIndex >= 0 && colIndex >= 0) {
      const changed = this.structureEditing.commitVisibleCell(rowIndex, colIndex, value)
      if (changed) this._syncEditingViewportState()
      return changed
    }

    const node = rowIndex >= 0 ? this._visibleItems[rowIndex]?.node : this._resolveNode(row)
    if (!node) return false
    return this._setNodeCellValue(node, key, value)
  }

  private _refreshAfterDataChange(): void {
    // Value menus snapshot the candidates and cannot apply a stale draft.
    this._closeHeader()
    this._syncVisibleItems()
  }

  refreshNode(row: TreeGridNodeInput<T>): boolean {
    const node = this._resolveNode(row)
    if (!node) return false
    const sourceIndex = this._sourceIndexByKey.get(node.key)
    if (sourceIndex !== undefined) this._filterModel.rows[sourceIndex] = node.row
    this._refreshAfterDataChange()
    this._syncEditingViewportState()
    this.markNeedsPaint()
    return true
  }

  refreshData(): void {
    this._pruneExpandedState()
    this._reindexSourceNodes()
    this._recomputeCheckState()
    this._refreshAfterDataChange()
    this._syncEditingViewportState()
    this.markNeedsPaint()
  }

  debugPopupState() {
    const columnMenu = this._columnMenu.debugState()
    const filter = this._filterPopup.debugState()
    return { activePopup: columnMenu.visible ? 'column-menu' : filter.visible ? 'filter' : null, columnMenu, filter }
  }

  debugState(): {
    visibleKeys: string[]
    scrollX: number
    scrollY: number
    focusedItemIndex: number
    focusedCol: number
    focused: boolean
    selectedKey: string
    checkedKeys: string[]
    halfCheckedKeys: string[]
    edit: { row: number; col: number } | null
  } {
    return {
      visibleKeys: this._visibleItems.map(item => item.node.key),
      scrollX: this._viewport.scrollX,
      scrollY: this._viewport.scrollY,
      focusedItemIndex: this._focusedItemIndex,
      focusedCol: this._focusedColIndex,
      focused: this._focused,
      selectedKey: this._selectedKey,
      checkedKeys: [...this._checkedLeafKeys],
      halfCheckedKeys: [...this._halfCheckedKeys],
      edit: this.editing.state ? { row: this.editing.state.row, col: this.editing.state.col } : null,
    }
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    if (context.pass === 'measure') {
      this.size = constrainSize(constraints, {
        width: constraints.maxWidth === Infinity ? 600 : constraints.maxWidth,
        height: constraints.maxHeight === Infinity ? 400 : constraints.maxHeight,
      })
      return
    }
    const keepEnd = this.isFocused && this._viewport.focusedEndVisible(this._visibleItems.length, this._focusedItemIndex)
    this.size = this._viewport.performLayout(constraints, context.theme, this._columns)
    this._viewport.clampScrollOffsets(this._columns, this._visibleItems.length, keepEnd)
    this._syncEditingViewportState()
    if (this._revealKeyOnNextLayout) {
      this.revealNode(this._revealKeyOnNextLayout)
      this._revealKeyOnNextLayout = null
    }
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const dl = new DrawList(context)
    try {
      this.paintGrid(dl, context, offset)
    } finally {
      dl.restorePendingSaves()
    }
  }

  private paintGrid(dl: DrawList, context: PaintContext, offset: Offset): void {
    const tokens = gridSurfaceTokens(deriveGridCellStyle(context.theme), this._appearance, context)
    const scrollbarTokens = deriveScrollbarStyle(context.theme)
    const width = this._viewport.size.width
    const height = this._viewport.size.height
    const scrollbarWidth = this._viewport.scrollbarWidth()
    const viewWidth = this._viewport.viewWidth
    const bodyY = offset.y + this._viewport.headerHeight
    const bodyHeight = this._viewport.viewHeight

    const frame = { ...offset, width, height }
    const style = { background: tokens.windowBg, border: tokens.windowBorder, borderRadius: tokens.frameRounding }
    pushGridSurface(dl, frame, this._appearance, style)

    const visibleColumns = this._viewport.visibleColumnClips(this._columns, offset.x)
    this._paintHeader(context, dl, offset.x, offset.y, viewWidth, context.theme, tokens, visibleColumns)
    dl.pushClip(offset.x, bodyY, viewWidth, bodyHeight)
    if (this.effectiveDataState === 'ready') {
      this._paintRows(context, dl, offset.x, bodyY, viewWidth, context.theme, tokens, visibleColumns)
    } else {
      this._indicator.paint(context, dl, { x: offset.x, y: bodyY, width: viewWidth, height: bodyHeight },
        this.effectiveDataState, this.stateMessage, tokens, false, this.emptyIcon, this.loadingAnimation)
    }
    dl.popClip()
    dl.line(offset.x, bodyY, offset.x + viewWidth, bodyY, tokens.separator, 1)
    paintGridBoundaries(dl, context.theme, this._viewport, this._columns, this.effectiveDataState === 'ready' ? this._visibleItems.length : 0, offset.x, offset.y, viewWidth)
    if (this.effectiveDataState === 'ready') this._paintScrollbars(dl, offset.x, offset.y, bodyY, bodyHeight, scrollbarWidth, scrollbarTokens)
    dl.popClip()
    paintSurfaceBorder(dl, frame, this._appearance, style)
  }

  private _resetActions(): void {
    this._hoverAction = undefined
    this._pressAction = undefined
    if (this._pointerOwnerMode === 'action') this._releasePointerOwner()
    this._actions.reset()
  }

  private _actionColumn(index: number): GridColumnDef<T> | undefined {
    const column = this._columns[index]
    if (!column || column.hidden || column.key === this._treeColumnKey || this._focusMode === 'owner') return
    if (column.actions?.length) return column
    if (column.action) return { ...column, actions: [{ ...column.action, key: column.key }] }
  }

  private _actionParts(index: number, col: number, node: TreeGridNode<T>, key: string, point?: Offset) {
    const column = this._actionColumn(col)
    const item = this._visibleItems[index]
    if (this._disposed || !this.visible || this.effectiveDataState !== 'ready' ||
        item?.node !== node || item.row !== node.row || !column || column.key !== key) return []
    const cell = this._viewport.cellGlobalRect(this._columns, this.globalOffset, index, col)
    return layoutActions(column, item.row, cell, this.currentTheme, false, point)
  }

  private _actionAt(position: Offset) {
    if (!this.hitTest(position) || this.effectiveDataState !== 'ready') return
    const origin = this.globalOffset
    const col = this._viewport.colAtX(position.x, origin, this._columns)
    const column = this._actionColumn(col)
    if (!column) return
    const index = this._viewport.rowAtY(position.y, origin, this._visibleItems.length)
    const item = this._visibleItems[index]
    if (!item) return
    const node = item.node
    const key = column.key
    const part = this._actionParts(index, col, node, key, position)[0]
    return { node, index, col, part, refresh: () => this._actionParts(index, col, node, key) }
  }

  private _filterAt(position: Offset): number {
    if (this._focusMode === 'owner' || !this._viewport.inHeader(position, this.globalOffset)) return -1
    const index = this._viewport.colAtX(position.x, this.globalOffset, this._columns)
    if (!this._columns[index]?.filterable) return -1
    const { x, y } = this.globalOffset
    const rect = this._headerActions(index, x, y, tokensFromTheme(this.currentTheme)).filterRect
    return rect && gridHeaderActionRectContains(rect, position) ? index : -1
  }

  override cursorAt(position: Offset) {
    if (this._filterAt(position) >= 0) return 'pointer'
    if (this._actionAt(position)?.part?.disabled === false) return 'pointer'
    return super.cursorAt(position)
  }

  private _captureDrag(event: PointerEvent): boolean {
    return this._claimPointerOwner(event, 'drag')
  }

  private _captureNumberStepper(event: PointerEvent): boolean {
    if (this._claimPointerOwner(event, 'number-stepper')) return true
    event.preventActivation?.()
    return false
  }

  private _claimPointerOwner(
    event: PointerEvent,
    mode: TreeGridPointerOwnerMode,
  ): boolean {
    const key = pointerKey(event)
    if (this._dragPointerKey !== undefined) {
      return this._dragPointerKey === key &&
        this._pointerOwnerMode === mode
    }
    event.stopPropagation?.()
    event.setPointerCapture?.()
    this._pointerOwnerRevision += 1
    this._dragPointerKey = key
    this._pointerOwnerMode = mode
    this._releasePointerCapture = event.releasePointerCapture
    return true
  }

  private _releasePointerOwner(
    event?: PointerEvent,
    expectedMode?: TreeGridPointerOwnerMode,
    key = event && pointerKey(event),
  ): boolean {
    if (key !== undefined && this._dragPointerKey !== undefined && this._dragPointerKey !== key) return false
    if (
      expectedMode !== undefined &&
      this._dragPointerKey !== undefined &&
      this._pointerOwnerMode !== expectedMode
    ) {
      return false
    }
    const hadOwner = this._dragPointerKey !== undefined
    const releasePointerCapture = this._releasePointerCapture
    this._dragPointerKey = undefined
    this._pointerOwnerMode = undefined
    this._releasePointerCapture = undefined
    if (hadOwner) {
      this._pointerOwnerRevision += 1
      releaseGridPointerCapture(event, releasePointerCapture)
    }
    return hadOwner
  }

  private _resizedColumnWidth(colIndex: number, pointerX: number): number | null {
    const column = this._columns[colIndex]
    if (!column) return null
    const width = this._viewport.resizeStartW + pointerX - this._viewport.resizeStartX
    return Math.max(column.minWidth ?? 40, width)
  }

  private _persistResizedColumnWidth(colIndex: number, width: number): void {
    const column = this._columns[colIndex]
    if (!column || !Number.isFinite(width)) return
    if (column.width === width && (column.widthMode ?? 'interactive') === 'interactive') return
    this._allColumns = this._allColumns.map(entry => entry.key === column.key
      ? {
          ...entry,
          width,
          widthMode: 'interactive' as const,
        }
      : entry)
    this._columns = visibleGridColumns(this._allColumns)
    this._filterModel.columns = this._allColumns
    if (this._hasActiveFilter()) {
      this._prepareRules()
      this._syncVisibleItems()
    }
  }

  onPointerDown(event: PointerEvent): void {
    this.scrollHoverPosition = undefined
    if (this._disposed || (this._focusMode === 'owner' && !this._ownerNavigationVisible())) return
    if (!isPrimaryPointerButton(event)) return
    if (
      (
        this._dragPointerKey !== undefined &&
        this._dragPointerKey !== pointerKey(event)
      ) ||
      this._pointerOwnerMode === 'number-stepper'
    ) {
      event.preventActivation?.()
      return
    }
    if (!this.hitTest(event.position)) {
      if (this._focusMode === 'self') {
        this.editing.commitEdit()
        FocusManager.instance.clearFocus()
      }
      return
    }

    const globalOffset = this.globalOffset
    const filter = this._filterAt(event.position)
    if (filter >= 0) {
      event.preventActivation?.()
      this.openFilterPopup(filter)
      return
    }
    if (this.effectiveDataState !== 'ready') return
    const resizeCol = this._viewport.resizeColAt(event.position, globalOffset, this._columns, this._resizableColumns)
    if (resizeCol >= 0) {
      if (!this._captureDrag(event)) return
      this._viewport.resizingCol = resizeCol
      this._viewport.resizeStartX = event.position.x
      this._viewport.resizeStartW = this._viewport.colWidths[resizeCol] ?? 0
      this._viewport.resizeCurrentX = event.position.x
      return
    }

    const key = pointerKey(event)
    const verticalResult = this._viewport.vScrollbarController.beginPointer(
      event.position,
      this._viewport.vScrollbarGeometry(globalOffset, this._visibleItems.length),
      key,
    )
    if (verticalResult.handled) {
      event.stopPropagation?.()
      event.preventActivation?.()
      if (verticalResult.capturePointer && !this._captureDrag(event)) {
        this._viewport.vScrollbarController.cancelPointer(key)
        return
      }
      if (verticalResult.scrollOffset !== undefined) {
        this._scrollVertically(verticalResult.scrollOffset)
      }
      this.markNeedsPaint()
      return
    }

    const horizontalResult = this._viewport.hScrollbarController.beginPointer(
      event.position,
      this._viewport.hScrollbarGeometry(globalOffset, this._columns),
      key,
    )
    if (horizontalResult.handled) {
      event.stopPropagation?.()
      event.preventActivation?.()
      if (horizontalResult.capturePointer && !this._captureDrag(event)) {
        this._viewport.hScrollbarController.cancelPointer(key)
        return
      }
      if (horizontalResult.scrollOffset !== undefined) {
        this._viewport.setScrollX(this._columns, horizontalResult.scrollOffset)
      }
      this.markNeedsPaint()
      return
    }

    if (this._viewport.inHeader(event.position, globalOffset)) {
      this._toggleSortAt(event.position.x)
      return
    }

    const rowIndex = this._viewport.rowAtY(event.position.y, globalOffset, this._visibleItems.length)
    if (rowIndex < 0) return
    const item = this._visibleItems[rowIndex]
    if (!item) return
    if (this._focusMode === 'owner') {
      if (this._disposed) return
      this.setNavigationKey(item.node.key)
      const col = this._viewport.colAtX(event.position.x, globalOffset, this._columns)
      if (this._columns[col]?.key === this._treeColumnKey) {
        const cell = this._viewport.cellGlobalRect(this._columns, globalOffset, rowIndex, col)
        const layout = this._treeCellLayout(item, cell.x, cell.y, contextTheme(this.currentTheme), tokensFromTheme(this.currentTheme))
        if (hitsExpander(layout, event.position)) {
          this._toggleExpanded(item.node)
          return
        }
      }
      if (item.node.selectable !== false) {
        this.selectedKey = item.node.key
        this.onSelect?.(item.node)
      }
      this.markNeedsPaint()
      return
    }
    const colIndex = this._viewport.colAtX(event.position.x, globalOffset, this._columns)
    if (colIndex < 0) {
      this.editing.commitEdit()
      this.focusRow(rowIndex, { select: false, scroll: true })
      if (FocusManager.instance.current !== this) this._suppressNextFocusReveal = true
      FocusManager.instance.setFocus(this)
      this._suppressNextFocusReveal = false
      this.markNeedsPaint()
      return
    }
    if (this._actionColumn(colIndex)) {
      event.preventActivation?.()
      if (!this.editing.commitEdit()) return
      const hit = this._actionAt(event.position)
      if (!hit?.part || hit.part.disabled || hit.node !== item.node) return
      this.focusCell(rowIndex, colIndex, { select: false, scroll: false })
      // Receiving focus must not move the action back to a different selected row.
      this._suppressNextFocusReveal = true
      try {
        FocusManager.instance.setFocus(this)
      } finally {
        this._suppressNextFocusReveal = false
      }
      if (this._disposed || FocusManager.instance.current !== this ||
          this._visibleItems[rowIndex]?.node !== hit.node || this._focusedItemIndex !== rowIndex ||
          this._focusedColIndex !== colIndex || this.effectiveDataState !== 'ready' ||
          !this._claimPointerOwner(event, 'action')) return
      this._pressAction = { part: hit.part, node: hit.node, key: hit.node.key }
      this._hoverAction = hit.part
      this.markNeedsPaint()
      return
    }
    this._actions.reset()
    const editingState = this.editing.state
    if (
      editingState &&
      editingState.row === rowIndex &&
      editingState.col === colIndex
    ) {
      const numberStepper = this.editing.numberStepperDirectionAt(event.position)
      if (numberStepper) {
        if (!this._captureNumberStepper(event)) return
        let handled = false
        runCleanupSteps([
          () => {
            handled = this.editing.handlePointerDownInEditingCell(event.position.x, event.position.y, event)
          },
          () => { if (!handled) this._releasePointerOwner(event, 'number-stepper') },
        ])
        if (handled) return
      } else if (
        this.editing.handlePointerDownInEditingCell(
          event.position.x,
          event.position.y,
          event,
        )
      ) {
        this._captureDrag(event)
        return
      }
    }
    this.editing.commitEdit()
    this.focusCell(rowIndex, colIndex, { select: false, scroll: true })
    if (FocusManager.instance.current !== this) this._suppressNextFocusReveal = true
    FocusManager.instance.setFocus(this)
    this._suppressNextFocusReveal = false
    const column = this._columns[colIndex]
    if (!column) return
    if (column.key === this._treeColumnKey) {
      const cellRect = this._viewport.cellGlobalRect(this._columns, globalOffset, rowIndex, colIndex)
      const layout = this._treeCellLayout(item, cellRect.x, cellRect.y, contextTheme(this.currentTheme), tokensFromTheme(this.currentTheme))
      if (hitsExpander(layout, event.position)) {
        this._toggleExpanded(item.node)
        return
      }
      if (this._selectionMode === 'check' && layout.checkboxRect && pointInRect(event.position, layout.checkboxRect)) {
        this._toggleCheckedNode(item.node)
        return
      }
    }

    if (this._selectionMode === 'check') {
      this.markNeedsPaint()
      return
    }

    if (item.node.selectable === false) {
      this.markNeedsPaint()
      return
    }

    this.selectedKey = item.node.key
    this._focusedItemIndex = this._visibleIndexByKey.get(item.node.key) ?? rowIndex
    this.onSelect?.(item.node)
    this.markNeedsPaint()
  }

  onPointerMove(event: PointerEvent): void {
    const filter = this._filterAt(event.position)
    if (filter !== this._viewport.hoveredFilterCol) {
      this._viewport.hoveredFilterCol = filter
      this.markNeedsPaint()
    }
    if (this.effectiveDataState !== 'ready') return
    if (
      this._dragPointerKey !== undefined &&
      this._dragPointerKey !== pointerKey(event)
    ) {
      return
    }
    this.trackScrollHover(event)
    this.tooltip = undefined
    const globalOffset = this.globalOffset
    if (this.editing.handlePointerMove(event.position.x, event.position.y, event)) {
      return
    }
    if (this._viewport.resizingCol >= 0) {
      event.stopPropagation?.()
      this._viewport.resizeCurrentX = event.position.x
      this.markNeedsPaint()
      return
    }
    if (this._viewport.vScrollbar.dragging) {
      const result = this._viewport.vScrollbarController.updatePointer(
        event.position,
        this._viewport.vScrollbarGeometry(globalOffset, this._visibleItems.length),
        pointerKey(event),
      )
      if (!result.handled) return
      event.stopPropagation?.()
      this._scrollVertically(result.scrollOffset ?? this._viewport.scrollY)
      this.markNeedsPaint()
      return
    }
    if (this._viewport.hScrollbar.dragging) {
      const result = this._viewport.hScrollbarController.updatePointer(
        event.position,
        this._viewport.hScrollbarGeometry(globalOffset, this._columns),
        pointerKey(event),
      )
      if (!result.handled) return
      event.stopPropagation?.()
      this._viewport.setScrollX(this._columns, result.scrollOffset ?? this._viewport.scrollX)
      this.markNeedsPaint()
      return
    }

    const verticalHoverChanged = this._viewport.vScrollbarController.updateHover(
      event.position,
      this._viewport.vScrollbarGeometry(globalOffset, this._visibleItems.length),
    )
    const horizontalHoverChanged = this._viewport.hScrollbarController.updateHover(
      event.position,
      this._viewport.hScrollbarGeometry(globalOffset, this._columns),
    )
    if (verticalHoverChanged || horizontalHoverChanged) this.markNeedsPaint()
    const header = this._viewport.inHeader(event.position, globalOffset)
      ? this._viewport.colAtX(event.position.x, globalOffset, this._columns) : -1
    if (header !== this._viewport.hoveredHeaderCol) {
      this._viewport.hoveredHeaderCol = header
      this.markNeedsPaint()
    }
    const hoveredRow = this.hitTest(event.position)
      ? this._viewport.rowAtY(event.position.y, globalOffset, this._visibleItems.length)
      : -1
    if (hoveredRow !== this._hoveredItemIndex) {
      this._hoveredItemIndex = hoveredRow
      const key = this._visibleItems[hoveredRow]?.node.key
      if (key) this._treeMotion.enter(key, this.currentTheme)
      this.markNeedsPaint()
    }
    const action = this._actionAt(event.position)
    if (!sameAction(action?.part, this._hoverAction)) {
      this._hoverAction = action?.part
      this.markNeedsPaint()
    }
    if (action) {
      const part = action.part
      this.tooltip = part ? valueFor(part.action?.tooltip, part.row) ?? (part.action?.iconOnly ? part.label : undefined) : undefined
    } else this._syncOverflowTooltip(event.position)
  }

  onPointerUp(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event)) return
    const key = pointerKey(event)
    if (this._dragPointerKey !== undefined && this._dragPointerKey !== key) return
    if (this._pointerOwnerMode === 'action') {
      const pressed = this._pressAction
      this._pressAction = undefined
      this._releasePointerOwner(event)
      this.markNeedsPaint()
      const hit = this._actionAt(event.position)
      if (pressed && hit?.part && pressed.node === hit.node && pressed.key === hit.node.key &&
          sameAction(pressed.part, hit.part)) this._actions.activate(hit.part, hit.refresh)
      return
    }
    this.trackScrollHover(event)
    const pointerOwnerMode = this._pointerOwnerMode
    const resizedCol = this._viewport.resizingCol
    let resizedWidth: number | null = null
    try {
      if (resizedCol >= 0) resizedWidth = this._resizedColumnWidth(resizedCol, event.position.x)
      // Release the pointer before persisting width or notifying layout.
      this._viewport.resizingCol = -1
      this._viewport.resizeCurrentX = 0
      this._viewport.vScrollbarController.endPointer(
        event.position,
        this._viewport.vScrollbarGeometry(this.globalOffset, this._visibleItems.length),
        key,
      )
      this._viewport.hScrollbarController.endPointer(
        event.position,
        this._viewport.hScrollbarGeometry(this.globalOffset, this._columns),
        key,
      )
    } catch (error) {
      // Invalid geometry aborts the action. Cancellation still releases capture and drag state.
      try { this.onPointerCancel(event) } catch { /* Preserve the preparation error. */ }
      if (resizedCol >= 0) {
        try { this.markNeedsPaint() } catch { /* Preserve the preparation error. */ }
      }
      throw error
    }
    let released = false
    runCleanupSteps([
      () => {
        this._releasePointerOwner(event, undefined, key)
        released = true
      },
      () => {
        if (pointerOwnerMode !== 'number-stepper') return
        if (released) this.editing.finishNumberStepperPress(event.position.x, event.position.y, true, event)
        else this.editing.cancelNumberStepperPress(true, event)
      },
      () => this.editing.stopDrag(),
      () => { if (!released && resizedCol >= 0) this.markNeedsPaint() },
    ])
    if (resizedWidth !== null) {
      this._persistResizedColumnWidth(resizedCol, resizedWidth)
      this.markNeedsLayout()
    }
  }

  onPointerCancel(event: PointerEvent): void {
    this.scrollHoverPosition = undefined
    const key = pointerKey(event)
    if (this._dragPointerKey !== undefined && this._dragPointerKey !== key) return
    if (this._pressAction) {
      this._pressAction = undefined
      this._hoverAction = undefined
      this.markNeedsPaint()
    }
    const pointerOwnerMode = this._pointerOwnerMode
    this._viewport.resizingCol = -1
    this._viewport.resizeCurrentX = 0
    this._viewport.vScrollbarController.cancelPointer(key)
    this._viewport.hScrollbarController.cancelPointer(key)
    this._hoveredItemIndex = -1
    this._viewport.hoveredHeaderCol = -1
    this._viewport.hoveredFilterCol = -1
    this.tooltip = undefined
    runCleanupSteps([
      () => this._releasePointerOwner(event, undefined, key),
      () => { if (pointerOwnerMode === 'number-stepper') this.editing.cancelNumberStepperPress(true, event) },
      () => this.editing.stopDrag(),
    ])
  }

  onPointerLeave(event: PointerEvent): void {
    if (this._hoverAction) {
      this._hoverAction = undefined
      this.markNeedsPaint()
    }
    this.scrollHoverPosition = undefined
    if (
      this._dragPointerKey !== undefined &&
      this._dragPointerKey !== pointerKey(event)
    ) {
      return
    }
    const verticalHoverChanged = this._viewport.vScrollbarController.clearHover()
    const horizontalHoverChanged = this._viewport.hScrollbarController.clearHover()
    const hadHover = this._viewport.hoveredFilterCol >= 0 || this._hoveredItemIndex >= 0 || this._viewport.hoveredHeaderCol >= 0 || verticalHoverChanged || horizontalHoverChanged
    this._hoveredItemIndex = -1
    this._viewport.hoveredHeaderCol = -1
    this._viewport.hoveredFilterCol = -1
    this.tooltip = undefined
    if (hadHover) this.markNeedsPaint()
  }

  onDoubleClick(position: Offset): void {
    if (this.effectiveDataState !== 'ready') return
    if (this._disposed || (this._focusMode === 'owner' && !this._ownerNavigationVisible()) || !this.hitTest(position)) return
    const globalOffset = this.globalOffset
    if (this.autoFitColumns && this._focusMode === 'self' && this._viewport.inHeader(position, globalOffset)) {
      const resize = this._viewport.resizeColAt(position, globalOffset, this._columns, this._resizableColumns)
      if (resize >= 0) this.autoFitColumn(resize)
      return
    }
    const rowIndex = this._viewport.rowAtY(position.y, globalOffset, this._visibleItems.length)
    const item = this._visibleItems[rowIndex]
    if (!item) return
    const colIndex = this._viewport.colAtX(position.x, globalOffset, this._columns)
    const column = this._columns[colIndex]
    if (this._actionColumn(colIndex)) return
    if (column?.key === this._treeColumnKey) {
      const cellRect = this._viewport.cellGlobalRect(this._columns, globalOffset, rowIndex, colIndex)
      const layout = this._treeCellLayout(item, cellRect.x, cellRect.y, contextTheme(this.currentTheme), tokensFromTheme(this.currentTheme))
      if (hitsExpander(layout, position)) return
    }
    if (item.node.selectable === false && item.hasChildren) {
      this._toggleExpanded(item.node)
      return
    }
    if (this._focusMode === 'owner') {
      if (this._disposed || item.node.selectable === false) return
      this.setNavigationKey(item.node.key)
      this.onActivate?.(item.node)
      return
    }
    this.focusCell(rowIndex, colIndex, { select: false, scroll: true })
    if (this.editable) {
      const targetCol = colIndex >= 0 && this.structureEditing.canEditColumn(this._columns[colIndex])
        ? colIndex
        : this.structureEditing.firstEditableColumnIndex()
      if (targetCol >= 0) {
        this._focusedColIndex = targetCol
        this.editing.startEdit(rowIndex, targetCol)
        return
      }
    }
    this.onActivate?.(item.node)
    this.markNeedsPaint()
  }

  override onWheel(event: WheelPointerEvent): boolean {
    if (this.effectiveDataState !== 'ready') return false
    if (!this.hitTest(event.position)) return false
    this.tooltip = undefined
    return this.scrollByWheel(event)
  }

  private _scrollVertically(offset: number): void {
    const before = this._viewport.scrollY
    this._viewport.setScrollY(this._visibleItems.length, offset)
    if (this._focusMode === 'self' && this._viewport.scrollY !== before) this._revealKeyOnNextLayout = null
  }

  applyScroll(event: WheelPointerEvent): boolean {
    const before = this._viewport.scrollY
    const result = this._viewport.scrollByWheel(
      this._columns, this._visibleItems.length, event.deltaX, event.deltaY,
    )
    if (result !== 'moved') return result === 'contained'
    // An earlier selection must not override a subsequent manual scroll on relayout.
    if (this._focusMode === 'self' && this._viewport.scrollY !== before) this._revealKeyOnNextLayout = null
    this.markNeedsPaint()
    return true
  }

  get navigationKey(): string | null {
    return this._ownerNavigationActive ? this._visibleItems[this._focusedItemIndex]?.node.key ?? null : null
  }

  setNavigationKey(key: string | null): boolean {
    if (this._focusMode !== 'owner') return false
    const index = key === null || !this._ownerNavigationVisible() || this._disposed ? undefined : this._visibleIndexByKey.get(key)
    this._ownerNavigationActive = index !== undefined
    this._revealKeyOnNextLayout = index === undefined ? null : key
    if (index !== undefined) {
      this._focusedItemIndex = index
      this._focusedColIndex = this._treeColumnIndex()
      this._scrollToFocused()
    }
    this.markNeedsPaint()
    return index !== undefined
  }

  handleOwnedKeyDown(event: KeyboardEvent): boolean {
    if (this.effectiveDataState !== 'ready') return false
    if (this._focusMode !== 'owner' || !this._ownerNavigationVisible() || this._disposed || event.defaultPrevented ||
      isImeCompositionKey(event) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(event.key)) return false
    if (!this._ownerNavigationActive) {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return false
      const selected = this._visibleIndexByKey.get(this._selectedKey)
      const index = selected ?? (event.key === 'ArrowUp' ? this._visibleItems.length - 1 : 0)
      this.setNavigationKey(this._visibleItems[index]?.node.key ?? null)
      event.preventDefault()
      return true
    }
    const item = this._visibleItems[this._focusedItemIndex]
    if (!item) return false
    event.preventDefault()
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const index = Math.max(0, Math.min(this._visibleItems.length - 1, this._focusedItemIndex + (event.key === 'ArrowDown' ? 1 : -1)))
      this.setNavigationKey(this._visibleItems[index]?.node.key ?? null)
    } else if (event.key === 'ArrowRight') {
      if (item.hasChildren && !this._expanded.has(item.node.key)) this._toggleExpanded(item.node)
      else if (item.hasChildren) {
        const child = this._visibleItems.find(candidate => candidate.parentPathKey === item.pathKey)
        if (child) this.setNavigationKey(child.node.key)
      }
    } else if (event.key === 'ArrowLeft') {
      if (item.hasChildren && this._expanded.has(item.node.key)) this._toggleExpanded(item.node)
      else if (item.parentPathKey) this.setNavigationKey(item.parentPathKey)
    } else if (event.key === 'Enter') {
      if (item.node.selectable === false) {
        if (item.hasChildren && !this._expanded.has(item.node.key)) this._toggleExpanded(item.node)
      } else this.onActivate?.(item.node)
    }
    this.markNeedsPaint()
    return true
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this._focused && !this.editing.state && !isImeCompositionKey(event) && !event.defaultPrevented) {
      const col = Math.max(0, this._focusedColIndex)
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
        if (!this.openColumnMenu(col)) return false
        event.preventDefault()
        return true
      }
      if (event.altKey && event.key === 'ArrowDown') {
        if (!this.openFilterPopup(col)) return false
        event.preventDefault()
        return true
      }
    }
    if (this.effectiveDataState !== 'ready') return false
    if (!this._focused) return false
    if (this.editing.state) return false
    const count = this._visibleItems.length
    if (count === 0) return false

    const index = this._focusedItemIndex
    const current = this._visibleItems[index]
    const col = this._focusedColIndex
    if (current && event.key === 'F6') {
      const target = this._columns.findIndex((_, i) => !!this._actionColumn(i))
      if (target >= 0) {
        event.preventDefault()
        this._actions.reset()
        this.focusCell(index, col === target ? this._treeColumnIndex() : target, { select: false, scroll: true })
        return true
      }
    }
    const action = this._actionColumn(col)
    if (current && action?.actions) {
      const single = action.actions.length === 1 && action.actions[0]?.kind !== 'split'
      if (this._actions.keyDown(event, () => this._actionParts(index, col, current.node, action.key), single)) return true
    } else this._actions.reset()

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      this._filteredFocusKey = undefined
      if (this._focusedItemIndex < 0) this._focusedItemIndex = delta > 0 ? 0 : count - 1
      else this._focusedItemIndex = Math.max(0, Math.min(count - 1, this._focusedItemIndex + delta))
      this._focusedColIndex = this._normalizeFocusedColumn(this._focusedColIndex)
      if (this._selectionMode === 'single') {
        const focusedItem = this._visibleItems[this._focusedItemIndex]
        if (focusedItem && focusedItem.node.selectable !== false) this._selectedKey = focusedItem.node.key
      }
      this._scrollToFocused()
      this.markNeedsPaint()
      return true
    }

    const item = this._visibleItems[this._focusedItemIndex]
    if (!item) return true

    if (event.key === 'ArrowRight') {
      const nextCol = this._moveFocusedCol(1)
      if (nextCol >= 0 && this._focusedColIndex !== this._treeColumnIndex()) {
        event.preventDefault()
        this._focusedColIndex = nextCol
        this.markNeedsPaint()
        return true
      }
      event.preventDefault()
      if (item.hasChildren && !this._expanded.has(item.node.key)) {
        this._toggleExpanded(item.node)
      } else if (item.hasChildren) {
        const childIndex = this._visibleItems.findIndex((candidate, index) =>
          index > this._focusedItemIndex &&
          candidate.depth === item.depth + 1 &&
          candidate.parentPathKey === item.pathKey,
        )
        if (childIndex >= 0) {
          this._focusedItemIndex = childIndex
          this._scrollToFocused()
          this.markNeedsPaint()
        }
      }
      return true
    }

    if (event.key === 'ArrowLeft') {
      const nextCol = this._moveFocusedCol(-1)
      if (nextCol >= 0 && this._focusedColIndex !== this._treeColumnIndex()) {
        event.preventDefault()
        this._focusedColIndex = nextCol
        this.markNeedsPaint()
        return true
      }
      event.preventDefault()
      if (item.hasChildren && this._expanded.has(item.node.key)) {
        this._toggleExpanded(item.node)
      } else if (item.depth > 0 && item.parentPathKey) {
        const parentIndex = this._visibleIndexByKey.get(item.parentPathKey)
        if (parentIndex !== undefined) {
          this._focusedItemIndex = parentIndex
          this._scrollToFocused()
          this.markNeedsPaint()
        }
      }
      return true
    }

    if (event.key === ' ') {
      const checkboxToggled = this._toggleFocusedCheckboxCell()
      if (checkboxToggled) {
        event.preventDefault()
        return true
      }
      event.preventDefault()
      if (this._selectionMode === 'check') {
        if (item.node.checkable !== false) this._toggleCheckedNode(item.node)
        else if (item.hasChildren) this._toggleExpanded(item.node)
        return true
      }
      if (item.node.selectable === false) {
        if (item.hasChildren) this._toggleExpanded(item.node)
        return true
      }
      this.selectedKey = item.node.key
      this.onSelect?.(item.node)
      this.markNeedsPaint()
      return true
    }

    if (event.key === 'Enter') {
      const checkboxToggled = this._toggleFocusedCheckboxCell()
      if (checkboxToggled) {
        event.preventDefault()
        return true
      }
      event.preventDefault()
      if (this.editable) {
        const targetCol = this._focusedColIndex >= 0 && this.structureEditing.canEditColumn(this._columns[this._focusedColIndex])
          ? this._focusedColIndex
          : this.structureEditing.firstEditableColumnIndex()
        if (targetCol >= 0) {
          this._focusedColIndex = targetCol
          this.editing.startEdit(this._focusedItemIndex, targetCol)
          return true
        }
      }
      if (item.node.selectable === false && item.hasChildren) {
        this._toggleExpanded(item.node)
        return true
      }
      this.onActivate?.(item.node)
      this.markNeedsPaint()
      return true
    }

    if (event.key === 'F2' && this.editable) {
      event.preventDefault()
      const targetCol = this._focusedColIndex >= 0 && this.structureEditing.canEditColumn(this._columns[this._focusedColIndex])
        ? this._focusedColIndex
        : this.structureEditing.firstEditableColumnIndex()
      if (targetCol >= 0) {
        this._focusedColIndex = targetCol
        this.editing.startEdit(this._focusedItemIndex, targetCol)
        return true
      }
    }

    if (event.key === 'Tab') {
      const moved = event.shiftKey
        ? this._moveToPrevEditableCell(this._focusedItemIndex, this._focusedColIndex)
        : this._moveToNextEditableCell(this._focusedItemIndex, this._focusedColIndex)
      if (!moved) return false
      event.preventDefault()
      this.markNeedsPaint()
      return true
    }

    return false
  }

  expandAll(): void {
    const expanded = new Set<string>()
    this._collectExpandableKeys(this._roots, expanded)
    this._expanded = expanded
    this._syncVisibleItems()
    this.markNeedsPaint()
  }

  collapseAll(): void {
    if (this._expanded.size === 0) return
    this._expanded.clear()
    this._syncVisibleItems()
    this.markNeedsPaint()
  }

  revealNode(key: string): void {
    if (!key) return
    this._expandAncestors(key)
    this._syncVisibleItems()
    const index = this._visibleIndexByKey.get(key)
    if (index === undefined) return
    this._viewport.scrollToRow(this._visibleItems.length, index)
    this.markNeedsPaint()
  }

  private _ownerNavigationVisible(): boolean {
    for (let node: RenderObject | undefined = this; node; node = node.parent) {
      if (!node.visible) return false
    }
    return true
  }

  protected override captureAncestorHiddenCleanup(): () => void {
    if (this._focusMode !== 'owner') {
      const cleanup = super.captureAncestorHiddenCleanup()
      return () => runCleanupSteps([() => this._closeHeader(), cleanup])
    }
    // Invalidate before blur callbacks can redisplay the ancestor and start a new interaction.
    this._resetOwnerInteractionState()
    const pointerRevision = this._pointerOwnerRevision
    return () => {
      if (pointerRevision === this._pointerOwnerRevision) this._releasePointerOwner()
    }
  }

  protected override clearScrollHover(): void {
    super.clearScrollHover()
    this._hoveredItemIndex = -1
    this._viewport.hoveredHeaderCol = -1
    this._viewport.hoveredFilterCol = -1
    this.tooltip = undefined
  }

  protected override onVisibilityChanged(visible: boolean): void {
    super.onVisibilityChanged(visible)
    if (!visible) {
      this._closeHeader()
      this._resetActions()
      this._clearOwnerInteraction()
    }
  }

  private _resetOwnerInteractionState(): void {
    this._ownerNavigationActive = false
    this._revealKeyOnNextLayout = null
    this._viewport.resizingCol = -1
    this._viewport.resizeStartX = 0
    this._viewport.resizeStartW = 0
    this._viewport.resizeCurrentX = 0
    this._viewport.vScrollbarController.reset()
    this._viewport.hScrollbarController.reset()
    this._hoveredItemIndex = -1
    this._viewport.hoveredHeaderCol = -1
    this._viewport.hoveredFilterCol = -1
    this.tooltip = undefined
  }

  private _clearOwnerInteraction(): void {
    if (this._focusMode === 'owner') {
      this._resetOwnerInteractionState()
      this._releasePointerOwner()
    }
  }

  override detach(): void {
    this._closeHeader()
    this._resetActions()
    runCleanupSteps([
      () => this._treeMotion.dispose(),
      () => super.detach(),
    ])
  }

  override dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this._indicator.stop()
    this._resetActions()
    this._viewport.onHorizontalScroll = undefined
    this._viewport.onViewportScroll = undefined
    runCleanupSteps([
      () => this._treeMotion.dispose(),
      () => { if (this._focusMode === 'owner') this._resetOwnerInteractionState() },
      () => { this._ownerNavigationActive = false },
      () => this._releasePointerOwner(),
      () => this._columnMenu.dispose(),
      () => this._filterPopup.dispose(),
      () => this.editing.dispose(),
      () => this._cellPopupEditors.dispose(),
      () => this._filterModel.dispose(),
      () => this._lookupValues.clear(),
      () => FocusManager.instance.unregister(this),
      () => super.dispose(),
    ])
  }

  private _headerActions(index: number, x: number, y: number, tokens: GridCellStyleTokens) {
    const column = this._columns[index]!
    return resolveGridHeaderActionLayout({
      columnX: this._viewport.cellX(this._columns, x, index), columnWidth: this._viewport.colWidths[index]!,
      headerY: y, headerHeight: this._viewport.headerHeight, paddingH: tokens.paddingH,
      fontSize: tokens.fontSize, metrics: tokens.headerAction, title: column.title,
      showSort: column.sortable ?? this._sortable, activeSort: this._sortState.key === column.key && !!this._sortState.order,
      showFilter: this._focusMode === 'self' && !!column.filterable, groupIndex: -1,
    })
  }

  private _paintHeader(
    context: PaintContext,
    dl: DrawList,
    x: number,
    y: number,
    viewWidth: number,
    theme: ResolvedTheme,
    tokens: GridCellStyleTokens,
    visibleColumns: readonly GridColumnClip[],
  ): void {
    paintChromeStrip(dl, theme, x, y, viewWidth, this._viewport.headerHeight, resolveBgColor(tokens.headerBgState, 'normal'), false, 'grid')

    for (const { colIndex, clipX, clipW } of visibleColumns) {
      const column = this._columns[colIndex]!
      const sortable = column.sortable ?? this._sortable
      const showActive = this._sortState.key === column.key && !!this._sortState.order
      dl.pushClip(clipX, y, clipW, this._viewport.headerHeight)
      const state = showActive ? 'selected' : this._viewport.hoveredHeaderCol === colIndex ? 'hovered' : 'normal'
      if (state !== 'normal') paintHeaderState(dl, theme, clipX, y, clipW, this._viewport.headerHeight,
        resolveBgColor(tokens.headerBgState, state), showActive)

      const actions = this._headerActions(colIndex, x, y, tokens)
      paintGridHeaderTitle(dl, theme, column, actions, y, this._viewport.headerHeight, tokens,
        resolveTextColor(tokens.headerTextState, state))

      if (sortable && actions.sortRect) {
        paintGridSortIndicator(dl, theme, actions.sortRect,
          this._sortState.key === column.key ? this._sortState.order : null,
          resolveTextColor(tokens.headerArrowText, state), resolveBgColor(tokens.headerBgState, state))
      }
      if (actions.filterRect) {
        paintGridFilterIndicator(context, dl, tokens, actions.filterRect, actions.iconSize,
          this._filteredKeys.has(column.key) || !!this.getFilterValue(column.key).trim(),
          this._viewport.hoveredFilterCol === colIndex, this._filterPopup.filterPopupColumn === colIndex, false)
      }
      dl.popClip()
    }
    dl.pushClip(x, y, viewWidth, this._viewport.headerHeight)
    dl.strokeSegments(gridColumnBorderEdges(this._viewport, this._columns, x, visibleColumns).map(edge => ({
      x1: edge, y1: y, x2: edge, y2: y + this._viewport.headerHeight,
    })), tokens.separator, 0.5)
    if (this._viewport.resizingCol >= 0) {
      const index = this._viewport.resizingCol
      const guideX = this._viewport.resizeCurrentX || this._viewport.cellX(this._columns, x, index) + this._viewport.colWidths[index]!
      const separatorX = Math.max(x, Math.min(x + viewWidth, guideX))
      dl.line(separatorX, y, separatorX, y + this._viewport.headerHeight, tokens.resizeActiveColor, 2)
    }
    dl.popClip()
  }

  private _paintRows(
    context: PaintContext,
    dl: DrawList,
    x: number,
    bodyY: number,
    viewWidth: number,
    theme: ResolvedTheme,
    tokens: GridCellStyleTokens,
    visibleColumns: readonly GridColumnClip[],
  ): void {
    const virtualRange = this._viewport.visibleVirtualRange(this._visibleItems.length)
    if (virtualRange.startIndex < 0) return
    const overlays: Array<() => void> = []
    const treeTokens = deriveTreeStyle(theme)
    const checkboxTokens = deriveCheckboxStyle(theme)
    const policy = deriveComponentPolicy(theme)

    for (let itemIndex = virtualRange.startIndex; itemIndex <= virtualRange.endIndex; itemIndex++) {
      const item = this._visibleItems[itemIndex]!
      const rowY = bodyY + itemIndex * this._viewport.rowHeight - this._viewport.scrollY
      const isSelected = this._selectionMode === 'single' && item.node.key === this._selectedKey
      const isHovered = this._hoveredItemIndex === itemIndex
      const isFocused = (this._focused || this._ownerNavigationActive) && this._focusedItemIndex === itemIndex
      const isEditingRow = this.editing.state?.row === item.dataRowIndex
      const rowPresentation = this._resolveRowPresentation(itemIndex, item, isSelected, isHovered, isFocused, isEditingRow, tokens, theme)
      if (rowPresentation.material) {
        paintSelectionBand(dl, x, rowY, viewWidth, this._viewport.rowHeight, rowPresentation.material, 0,
          isSelected && !rowPresentation.borderColor ? rowPresentation.material.edge : null)
      } else if (rowPresentation.backgroundColor) dl.fillRect(x, rowY, viewWidth, this._viewport.rowHeight, rowPresentation.backgroundColor, 0)
      if (rowPresentation.borderColor) {
        const color = rowPresentation.borderColor
        overlays.push(() => dl.strokeRect(x + 1, rowY + 1, viewWidth - 2, this._viewport.rowHeight - 2, color, 1, 0))
      }

      for (const { colIndex, columnX, clipX, clipW } of visibleColumns) {
        const column = this._columns[colIndex]!
        const columnWidth = this._viewport.colWidths[colIndex]!
        const isEditingCell = this.editing.state?.row === item.dataRowIndex && this.editing.state?.col === colIndex
        const isFocusedCell = isFocused && this._focusedColIndex === colIndex
        const cellPresentation = this._resolveCellPresentation(itemIndex, item, colIndex, rowPresentation, isEditingCell, tokens)
        if (cellPresentation.backgroundColor) dl.fillRect(clipX, rowY, clipW, this._viewport.rowHeight, cellPresentation.backgroundColor, 0)
        if (cellPresentation.borderColor) {
          const color = cellPresentation.borderColor
          overlays.push(() => this._paintCellOutline(dl, clipX, rowY, clipW, color, 1))
        }

        // Plain text can intersect the padded and pinned regions in a single clip.
        const treeCell = column.key === this._treeColumnKey
        const editorInset = isEditingCell && treeCell && !isGridPopupEditor(column)
          ? this._editorInset(itemIndex, colIndex) : 0
        const actionColumn = this._actionColumn(colIndex)
        const plainText = !actionColumn && !isEditingCell && !treeCell && column.type !== 'checkbox' && !cellPresentation.content
        const left = plainText ? Math.max(clipX, columnX + tokens.paddingH) : clipX
        const right = plainText ? Math.min(clipX + clipW, columnX + columnWidth - tokens.paddingH) : clipX + clipW
        dl.pushClip(left, rowY, Math.max(0, right - left), this._viewport.rowHeight)
        if (actionColumn) {
          paintActions(context, dl, actionColumn, item.row, columnX, rowY, columnWidth, this._viewport.rowHeight,
            false, this._hoverAction, this._pressAction?.part, this._actions.focused)
        } else if (isEditingCell && !editorInset) {
          this._paintEditingCell(context, dl, item, rowY, colIndex, columnX, columnWidth, cellPresentation, tokens)
        } else if (treeCell) {
          const layout = this._treeCellLayout(item, columnX, rowY, theme, tokens, treeTokens, policy)
          paintTreeHierarchy(dl, item, rowY, this._viewport.rowHeight,
            treeTokens.indentWidth, layout.arrowCenterX, treeTokens, policy.tree.gridLines)
          if (item.hasChildren) {
            const arrowColor = rowPresentation.material?.text ?? resolveTextColor(treeTokens.arrowText,
              { selected: isSelected, hovered: isHovered })
            this._treeMotion.expander(context, dl, item.node.key, layout.arrowCenterX,
              rowY + this._viewport.rowHeight / 2, item.expanded, treeTokens.fontSize, arrowColor)
          }
          if (layout.checkboxRect && this._selectionMode === 'check') {
            const fullyChecked = this._fullyCheckedKeys.has(item.node.key)
            const halfChecked = !fullyChecked && this._halfCheckedKeys.has(item.node.key)
            const isChecked = fullyChecked || halfChecked
            const checkboxState = isHovered ? 'hovered' : 'normal'
            const bg = isChecked
              ? resolveBgColor(checkboxTokens.checkedBoxBg, checkboxState)
              : resolveBgColor(checkboxTokens.boxBg, checkboxState)
            const border = !isChecked || theme.contrastMode === 'high'
              ? resolveBgColor(checkboxTokens.boxBorder, checkboxState)
              : undefined
            paintCheckboxBox(
              dl,
              {
                x: layout.checkboxRect.x,
                y: layout.checkboxRect.y,
                width: layout.checkboxRect.w,
                height: layout.checkboxRect.h,
              },
              {
                background: bg,
                border,
                borderWidth: 1,
                borderRadius: checkboxTokens.borderRadius,
              },
              {
                inCell: true, checkedProgress: isChecked ? 1 : 0,
                ...policy.controlSurface,
              },
            )
            if (fullyChecked) {
              dl.drawCheckmark(
                layout.checkboxRect.x,
                layout.checkboxRect.y,
                layout.checkboxRect.w,
                resolveTextColor(checkboxTokens.checkMark, checkboxState),
                2,
              )
            } else if (halfChecked) {
              const pad = layout.checkboxRect.w * 0.25
              const midY = layout.checkboxRect.y + layout.checkboxRect.h / 2
              dl.line(
                layout.checkboxRect.x + pad,
                midY,
                layout.checkboxRect.x + layout.checkboxRect.w - pad,
                midY,
                resolveTextColor(checkboxTokens.checkMark, checkboxState),
                2,
              )
            }
          }
          if (item.node.icon === 'folder' && policy.tree.icons === 'file') {
            paintTreeFolder(dl, theme, layout.iconX, rowY + this._viewport.rowHeight / 2, treeTokens.fontSize)
          } else if (item.node.icon) {
            this._paintNodeIcon(
              context,
              dl,
              item.node.icon,
              layout.iconX,
              rowY + this._viewport.rowHeight / 2,
              cellPresentation.textColor,
              cellPresentation.fontSize,
              cellPresentation.fontFamily,
            )
          }
          if (isEditingCell) {
            this._paintEditingCell(context, dl, item, rowY, colIndex,
              columnX + editorInset, columnWidth - editorInset, cellPresentation, tokens)
          } else {
            const textWidth = Math.max(0, columnWidth - (layout.textX - columnX) - tokens.paddingH)
            const paintText = this._resolvePaintText(
              cellPresentation.displayText,
              column.cellTextOverflow ?? this._cellTextOverflow,
              textWidth,
              cellPresentation.fontSize,
              cellPresentation.fontFamily,
            )
            const align = cellPresentation.align
            const textX = layout.textX + (align === 'right' ? textWidth : align === 'center' ? textWidth / 2 : 0)
            dl.pushClip(layout.textX, rowY, textWidth, this._viewport.rowHeight)
            dl.fillText(paintText, textX, rowY + this._viewport.rowHeight / 2, cellPresentation.textColor,
              cellPresentation.fontSize, cellPresentation.fontFamily, align, 'middle')
            dl.popClip()
          }
        } else if (column.type === 'checkbox' || cellPresentation.content?.kind === 'rowSelection') {
          paintGridCheckbox(dl, theme, columnX + columnWidth / 2, rowY + this._viewport.rowHeight / 2,
            Math.min(columnWidth, this._viewport.rowHeight),
            cellPresentation.content?.kind === 'rowSelection' ? isSelected : !!cellPresentation.args.value, false)
        } else if (cellPresentation.content) {
          paintGridContent(context, dl, cellPresentation, columnX, rowY, columnWidth, this._viewport.rowHeight,
            tokens.paddingH, false, cellPresentation.args.backgroundColor)
        } else {
          const align = cellPresentation.align
          let textX = columnX + tokens.paddingH
          if (align === 'center') textX = columnX + columnWidth / 2
          else if (align === 'right') textX = columnX + columnWidth - tokens.paddingH
          const clipInnerW = Math.max(0, columnWidth - tokens.paddingH * 2)
          const paintText = this._resolvePaintText(
            cellPresentation.displayText,
            column.cellTextOverflow ?? this._cellTextOverflow,
            clipInnerW,
            cellPresentation.fontSize,
            cellPresentation.fontFamily,
          )
          dl.fillText(
            paintText,
            textX,
            rowY + this._viewport.rowHeight / 2,
            cellPresentation.textColor,
            cellPresentation.fontSize,
            cellPresentation.fontFamily,
            align,
            'middle',
          )
        }
        dl.popClip()
        if (isFocusedCell && !isEditingCell && this._focusMode === 'self') {
          overlays.push(() => this._paintCellOutline(dl, clipX, rowY, clipW, tokens.focusedRowBorder, focusStrokeWidth(theme)))
        }
      }
    }
    if (this._focusMode === 'owner' && this._ownerNavigationActive) {
      const rowY = bodyY + this._focusedItemIndex * this._viewport.rowHeight - this._viewport.scrollY
      overlays.push(() => dl.strokeRect(x + 1, rowY + 1, Math.max(0, viewWidth - 2), this._viewport.rowHeight - 2, tokens.focusedRowBorder, focusStrokeWidth(theme)))
    }
    const borders = gridBodyBorderSegments({ viewport: this._viewport, columns: this._columns,
      items: this._visibleItems, x, bodyY, footer: false, clips: visibleColumns })
    dl.strokeSegments([...borders.vertical, ...borders.horizontal], tokens.separator, 0.5)
    for (const paintBorder of overlays) paintBorder()
  }

  private _paintCellOutline(dl: DrawList, x: number, y: number, visibleWidth: number, color: Color, width: number): void {
    if (visibleWidth <= 2 || this._viewport.rowHeight <= 2) return
    // A narrow clipped column must not draw a collapsed outline into its neighbour.
    dl.pushClip(x, y, visibleWidth, this._viewport.rowHeight)
    try {
      dl.strokeRect(x + 1, y + 1, visibleWidth - 2, this._viewport.rowHeight - 2, color, width, 0)
    } finally {
      dl.popClip()
    }
  }

  private _paintScrollbars(
    dl: DrawList,
    x: number,
    y: number,
    bodyY: number,
    bodyHeight: number,
    scrollbarWidth: number,
    scrollbarTokens: ScrollbarStyleTokens,
  ): void {
    paintVBar({
      dl,
      style: scrollbarTokens,
      trackX: x + this._viewport.viewWidth,
      trackY: bodyY,
      trackW: scrollbarWidth,
      trackH: bodyHeight,
      viewSize: this._viewport.viewHeight,
      contentSize: this._viewport.totalContentHeight(this._visibleItems.length),
      scrollOffset: this._viewport.scrollY,
      state: this._viewport.vScrollbar,
    })
    const scrollableViewWidth = this._viewport.scrollableViewWidth(this._columns)
    if (scrollableViewWidth > 0) {
      paintHBar({
        dl,
        style: scrollbarTokens,
        trackX: x + this._viewport.fixedRegionWidth(this._columns),
        trackY: y + this._viewport.headerHeight + this._viewport.viewHeight,
        trackW: scrollableViewWidth,
        trackH: scrollbarWidth,
        viewSize: scrollableViewWidth,
        contentSize: this._viewport.scrollableContentWidth(this._columns),
        scrollOffset: this._viewport.scrollX,
        state: this._viewport.hScrollbar,
      })
    }
  }

  private _resolveRowPresentation(
    itemIndex: number,
    item: TreeGridVisibleNodeItem<T>,
    selected: boolean,
    hovered: boolean,
    focused: boolean,
    editing: boolean,
    tokens: GridCellStyleTokens,
    theme = this.currentTheme,
  ): TreeGridRowPresentation<T> {
    const material = (selected || hovered) && !editing
      ? deriveSelectionSurface(theme, selected, this._focused || this._focusMode === 'owner', hovered, this._treeMotion.hoverAmount(item.node.key)) : undefined
    let backgroundColor: TreeGridRowPresentation<T>['backgroundColor'] = null
    if (material) backgroundColor = material.fill
    else if (selected || hovered) {
      backgroundColor = resolveBgColor(tokens.rowBgState, {
        selected,
        hovered,
        focused,
      })
    }
    else if (item.dataRowIndex % 2 === 1) backgroundColor = tokens.stripeBg
    const baseArgs: TreeGridRowStyleArgs<T> = {
      node: item.node,
      row: item.row,
      theme,
      backgroundColor: backgroundColor ?? tokens.windowBg,
      rowIndex: item.dataRowIndex,
      sourceRowIndex: item.sourceIndex,
      itemIndex,
      selected,
      hovered,
      focused,
      editing,
    }
    const override = this._resolveRowStyle?.(baseArgs) ?? null
    const resolvedBackgroundColor = override?.backgroundColor ?? backgroundColor
    const args: TreeGridRowStyleArgs<T> = {
      ...baseArgs,
      backgroundColor: resolvedBackgroundColor ?? tokens.windowBg,
    }
    return {
      args,
      override,
      backgroundColor: resolvedBackgroundColor,
      material: override?.backgroundColor ? undefined : material,
      textColor: override?.textColor ?? (!override?.backgroundColor ? material?.text : undefined) ?? resolveTextColor(tokens.cellTextState, {
        selected,
        hovered,
        focused,
      }),
      borderColor: override?.borderColor ?? null,
      fontSize: override?.fontSize ?? tokens.fontSize,
      fontFamily: override?.fontFamily ?? tokens.fontFamily,
    }
  }

  private _resolveCellPresentation(
    itemIndex: number,
    item: TreeGridVisibleNodeItem<T>,
    colIndex: number,
    rowPresentation: TreeGridRowPresentation<T>,
    editing: boolean,
    tokens: GridCellStyleTokens,
  ): TreeGridCellPresentation<T> {
    const column = this._columns[colIndex]!
    const value = (item.row as any)[column.key]
    const defaultDisplayText = defaultGridCellDisplayText(
      column,
      item.row,
      item.dataRowIndex,
      this._lookupValues,
    )
    const baseCellBackground = editing
      ? resolveBgColor(tokens.editBgState, 'focused')
      : rowPresentation.backgroundColor ?? tokens.windowBg
    const baseArgs: TreeGridCellStyleArgs<T> = {
      ...rowPresentation.args,
      backgroundColor: baseCellBackground,
      value,
      column,
      colIndex,
      editing,
    }
    const displayText = this._getCellDisplayText?.({
      ...baseArgs,
      defaultDisplayText,
    }) ?? defaultDisplayText
    const override = this._resolveCellStyle?.(baseArgs) ?? null
    const backgroundColor = override?.backgroundColor ?? (editing ? resolveBgColor(tokens.editBgState, 'focused') : null)
    const args = backgroundColor && backgroundColor !== baseCellBackground
      ? { ...baseArgs, backgroundColor } : baseArgs
    return {
      args,
      displayText,
      // In check mode the tree slot already owns tri-state selection and hit testing.
      content: column.action || (this._selectionMode === 'check' && override?.content?.kind === 'rowSelection')
        ? undefined : override?.content,
      backgroundColor,
      textColor: override?.textColor ??
        (column.type === 'custom' && column.renderColor && rowPresentation.override?.textColor === undefined
          ? column.renderColor(value, item.row, {
            theme: args.theme,
            backgroundColor: args.backgroundColor,
            columnKey: column.key,
            columnIndex: colIndex,
            selected: args.selected,
            hovered: args.hovered,
            focused: args.focused,
            editing: args.editing,
          })
          : rowPresentation.textColor),
      borderColor: override?.borderColor ?? (editing ? resolveBgColor(tokens.editBorderState, 'focused') : null),
      fontSize: override?.fontSize ?? rowPresentation.fontSize,
      fontFamily: override?.fontFamily ?? rowPresentation.fontFamily,
      align: override?.align ?? column.align ?? 'left',
    }
  }

  private _treeCellLayout(
    item: TreeGridVisibleNodeItem<T>,
    columnX: number,
    rowY: number,
    theme: ResolvedTheme,
    tokens: GridCellStyleTokens,
    treeTokens = deriveTreeStyle(theme),
    policy = deriveComponentPolicy(theme),
  ): TreeCellLayout {
    const indentWidth = treeTokens.indentWidth
    const baseX = columnX + tokens.paddingH + item.depth * indentWidth
    const { arrowX: arrowCenterX, arrowLeft, checkboxRect, iconX } = treeNodeSlots(
      baseX, rowY, this._viewport.rowHeight, indentWidth,
      this._selectionMode === 'check' ? treeTokens.checkSize : 0, treeTokens.checkGap,
      policy.metrics.treeCheckbox === 'before', item.node.checkable !== false)
    const arrowHitRect = item.hasChildren
      ? { x: arrowLeft, y: rowY, w: indentWidth, h: this._viewport.rowHeight }
      : null
    const textX = item.reserveIcon ? iconX + treeTokens.fontSize + 4 : iconX
    return {
      arrowCenterX,
      arrowHitRect,
      checkboxRect,
      iconX,
      textX,
    }
  }

  private _resolvePaintText(
    text: string,
    overflow: GridCellTextOverflow,
    maxWidth: number,
    fontSize: number,
    fontFamily: string,
  ): string {
    if (overflow !== 'ellipsis') return text
    return ellipsizeText(text, maxWidth, value => TextMeasurer.measureWidth(value, fontSize, fontFamily))
  }

  private _syncOverflowTooltip(position: Offset): void {
    this.tooltip = undefined
    if (this._viewport.inHeader(position, this.globalOffset)) {
      const index = this._viewport.colAtX(position.x, this.globalOffset, this._columns)
      if (this._columns[index]) {
        const actions = this._headerActions(index, this.globalOffset.x, this.globalOffset.y, deriveGridCellStyle(this.currentTheme))
        if (actions.titleTruncated && position.x <= actions.titleRight) this.tooltip = this._columns[index]!.title
      }
      return
    }
    const itemIndex = this._viewport.rowAtY(position.y, this.globalOffset, this._visibleItems.length)
    if (itemIndex < 0) return
    const item = this._visibleItems[itemIndex]
    if (!item) return
    const colIndex = this._viewport.colAtX(position.x, this.globalOffset, this._columns)
    const column = this._columns[colIndex]
    if (!column || column.type === 'checkbox') return

    const tokens = deriveGridCellStyle(this.currentTheme)
    const rowPresentation = this._resolveRowPresentation(
      itemIndex,
      item,
      this._selectionMode === 'single' && item.node.key === this._selectedKey,
      this._hoveredItemIndex === itemIndex,
      (this._focused || this._ownerNavigationActive) && this._focusedItemIndex === itemIndex,
      this.editing.state?.row === itemIndex,
      tokens,
    )
    const cellPresentation = this._resolveCellPresentation(
      itemIndex,
      item,
      colIndex,
      rowPresentation,
      this.editing.state?.row === itemIndex && this.editing.state?.col === colIndex,
      tokens,
    )
    const text = cellPresentation.displayText
    if (!text) return

    const columnX = this._viewport.cellX(this._columns, this.globalOffset.x, colIndex)
    const columnWidth = this._viewport.colWidths[colIndex] ?? column.width ?? 0
    const availableWidth = column.key === this._treeColumnKey
      ? Math.max(0, columnWidth - (this._treeCellLayout(item, columnX, 0, this.currentTheme, tokens).textX - columnX) - tokens.paddingH)
      : gridLabelWidth(cellPresentation, Math.max(0, columnWidth - tokens.paddingH * 2), this._viewport.rowHeight)
    if (TextMeasurer.measureWidth(text, cellPresentation.fontSize, cellPresentation.fontFamily) > availableWidth) {
      this.tooltip = text
    }
  }

  private _paintEditingCell(
    context: PaintContext,
    dl: DrawList,
    item: TreeGridVisibleNodeItem<T>,
    rowY: number,
    colIndex: number,
    columnX: number,
    columnWidth: number,
    presentation: TreeGridCellPresentation<T>,
    tokens: GridCellStyleTokens,
  ): void {
    const edit = this.editing.state
    if (!edit) return
    const column = this._columns[colIndex]
    if (!column) return
    const editorKind = resolveGridColumnEditorKind(column)
    if (editorKind === 'checkbox') return
    if (editorKind === 'text' || editorKind === 'number' || editorKind === 'time') {
      const contentX = columnX + tokens.paddingH
      const contentWidth = Math.max(0, columnWidth - tokens.paddingH * 2)
      dl.pushClip(contentX - 1, rowY, contentWidth + 2, this._viewport.rowHeight)
      paintSingleLineEditableText({
        dl,
        controller: this.editing.input,
        displayText: edit.text,
        measureText: text => TextMeasurer.measureWidth(text, presentation.fontSize, presentation.fontFamily),
        fontSize: presentation.fontSize,
        fontFamily: presentation.fontFamily,
        textX: { contentX, contentWidth, align: presentation.align },
        textY: rowY + this._viewport.rowHeight / 2,
        lineTop: rowY + 4,
        lineBottom: rowY + this._viewport.rowHeight - 4,
        textColor: presentation.textColor,
        selectionBg: tokens.selectionBg,
        caretColor: presentation.textColor,
        compositionTextColor: { ...presentation.textColor, a: 0.6 },
        compositionUnderlineColor: presentation.textColor,
      })
      dl.popClip()
      return
    }

    if (column.key === this._treeColumnKey) {
      const layout = this._treeCellLayout(item, columnX, rowY, contextTheme(this.currentTheme), tokensFromTheme(this.currentTheme))
      if (item.node.icon) {
        this._paintNodeIcon(
          context,
          dl,
          item.node.icon,
          layout.iconX,
          rowY + this._viewport.rowHeight / 2,
          presentation.textColor,
          presentation.fontSize,
          presentation.fontFamily,
        )
      }
      const textWidth = Math.max(0, columnWidth - (layout.textX - columnX) - tokens.paddingH - 12)
      const paintText = this._resolvePaintText(
        presentation.displayText,
        column.cellTextOverflow ?? this._cellTextOverflow,
        textWidth,
        presentation.fontSize,
        presentation.fontFamily,
      )
      dl.pushClip(layout.textX, rowY, textWidth, this._viewport.rowHeight)
      dl.fillText(
        paintText,
        layout.textX,
        rowY + this._viewport.rowHeight / 2,
        presentation.textColor,
        presentation.fontSize,
        presentation.fontFamily,
        'left',
        'middle',
      )
      dl.popClip()
    } else {
      const align = presentation.align
      let textX = columnX + tokens.paddingH
      if (align === 'center') textX = columnX + columnWidth / 2
      else if (align === 'right') textX = columnX + columnWidth - tokens.paddingH
      const textWidth = Math.max(0, columnWidth - tokens.paddingH * 2 - 12)
      const paintText = this._resolvePaintText(
        presentation.displayText,
        column.cellTextOverflow ?? this._cellTextOverflow,
        textWidth,
        presentation.fontSize,
        presentation.fontFamily,
      )
      dl.pushClip(columnX + tokens.paddingH, rowY, textWidth, this._viewport.rowHeight)
      dl.fillText(
        paintText,
        textX,
        rowY + this._viewport.rowHeight / 2,
        presentation.textColor,
        presentation.fontSize,
        presentation.fontFamily,
        align,
        'middle',
      )
      dl.popClip()
    }

    const iconSize = tokens.fontSize * 0.8
    const arrowX = columnX + columnWidth - tokens.paddingH - tokens.fontSize / 2
    paintIconGlyph(context, {
      name: 'chevron-down',
      x: arrowX - iconSize / 2,
      y: rowY + (this._viewport.rowHeight - iconSize) / 2,
      size: iconSize,
      color: resolveTextColor(tokens.dropdownArrowText, 'normal'),
    })
  }

  private _paintNodeIcon(
    context: PaintContext,
    dl: DrawList,
    icon: string,
    x: number,
    centerY: number,
    color: Color,
    size: number,
    fontFamily: string,
  ): void {
    if (isIconName(icon)) {
      paintIconGlyph(context, {
        name: icon,
        x,
        y: centerY - size / 2,
        size,
        color,
      })
      return
    }
    dl.fillText(icon, x, centerY, color, size, fontFamily, 'left', 'middle')
  }

  private _toggleSortAt(globalX: number): void {
    const colIndex = this._viewport.colAtX(globalX, this.globalOffset, this._columns)
    if (colIndex < 0) return
    const column = this._columns[colIndex]
    if (!column) return
    if (!(column?.sortable ?? this._sortable)) return
    const key = column.key
    const current = this._sortState.key === key ? this._sortState.order : null
    const nextOrder: GridSortOrder = current === 'asc' ? 'desc' : current === 'desc' ? null : 'asc'
    this.sortState = { key: nextOrder ? key : '', order: nextOrder }
  }

  private _toggleExpanded(node: TreeGridNode<T>): void {
    this._treeMotion.expand(node.key, this.currentTheme)
    if (this._expanded.has(node.key)) this._expanded.delete(node.key)
    else this._expanded.add(node.key)
    this._syncVisibleItems()
    const nextIndex = this._visibleIndexByKey.get(node.key)
    if (nextIndex !== undefined) this._focusedItemIndex = nextIndex
    this.onExpand?.(node, this._expanded.has(node.key))
    this.markNeedsPaint()
  }

  private _toggleCheckedNode(node: TreeGridNode<T>): void {
    const targetKeys = this._checkTargetKeys(node)
    if (targetKeys.length === 0) return
    const shouldCheck = targetKeys.some(key => !this._checkedLeafKeys.has(key))
    for (const key of targetKeys) {
      if (shouldCheck) this._checkedLeafKeys.add(key)
      else this._checkedLeafKeys.delete(key)
    }
    this._recomputeCheckState()
    this.onCheck?.({
      checkedKeys: [...this._checkedLeafKeys],
      halfCheckedKeys: [...this._halfCheckedKeys],
      checkedNodes: this._resolveNodes([...this._checkedLeafKeys]),
      halfCheckedNodes: this._resolveNodes([...this._halfCheckedKeys]),
      toggledNode: node,
    })
    this.markNeedsPaint()
  }

  private _checkTargetKeys(node: TreeGridNode<T>): string[] {
    const childTargets = (node.children ?? []).flatMap(child => this._checkTargetKeys(child))
    if (childTargets.length > 0) return childTargets
    return node.checkable !== false ? [node.key] : []
  }

  private _resolveNodes(keys: readonly string[]): TreeGridNode<T>[] {
    return keys
      .map(key => this._findNodeByKey(this._roots, key))
      .filter((node): node is TreeGridNode<T> => node !== null)
  }

  private _findNodeByKey(nodes: readonly TreeGridNode<T>[], key: string): TreeGridNode<T> | null {
    for (const node of nodes) {
      if (node.key === key) return node
      const child = node.children ? this._findNodeByKey(node.children, key) : null
      if (child) return child
    }
    return null
  }

  private _findNodeByRow(nodes: readonly TreeGridNode<T>[], row: T): TreeGridNode<T> | null {
    for (const node of nodes) {
      if (node.row === row) return node
      const child = node.children ? this._findNodeByRow(node.children, row) : null
      if (child) return child
    }
    return null
  }

  private _findNodeByIdentity(nodes: readonly TreeGridNode<T>[], target: object): TreeGridNode<T> | null {
    for (const node of nodes) {
      if (node === target) return node
      const child = node.children ? this._findNodeByIdentity(node.children, target) : null
      if (child) return child
    }
    return null
  }

  private _findParentKey(targetKey: string): string | null {
    const visit = (nodes: readonly TreeGridNode<T>[], parentKey: string | null): string | null => {
      for (const node of nodes) {
        if (node.key === targetKey) return parentKey
        const found = node.children ? visit(node.children, node.key) : null
        if (found !== null) return found
      }
      return null
    }
    return visit(this._roots, null)
  }

  private _expandAncestors(key: string): void {
    let cursor = this._findParentKey(key)
    while (cursor) {
      this._expanded.add(cursor)
      cursor = this._findParentKey(cursor)
    }
  }

  private _collectExpandableKeys(nodes: readonly TreeGridNode<T>[], target: Set<string>): void {
    for (const node of nodes) {
      if (node.children?.length) {
        target.add(node.key)
        this._collectExpandableKeys(node.children, target)
      }
    }
  }

  private _pruneExpandedState(): void {
    const validKeys = new Set<string>()
    this._collectAllKeys(this._roots, validKeys)
    this._expanded = new Set([...this._expanded].filter(key => validKeys.has(key)))
    if (this._selectedKey && !validKeys.has(this._selectedKey)) this._selectedKey = ''
  }

  private _collectAllKeys(nodes: readonly TreeGridNode<T>[], target: Set<string>): void {
    for (const node of nodes) {
      target.add(node.key)
      if (node.children?.length) this._collectAllKeys(node.children, target)
    }
  }

  private _reindexSourceNodes(): void {
    this._sourceIndexByKey.clear()
    this._sourceNodes = []
    const visit = (nodes: readonly TreeGridNode<T>[]): void => {
      for (const node of nodes) {
        this._sourceIndexByKey.set(node.key, this._sourceNodes.length)
        this._sourceNodes.push(node)
        if (node.children?.length) visit(node.children)
      }
    }
    visit(this._roots)
    this._filterModel.rows = this._sourceNodes.map(node => node.row)
  }

  private _syncVisibleItems(revealAfterSort = false): void {
    this._filterModel.invalidateDistinctFilterValuesCache()
    const navigation = this.navigationKey
    const pending = this._filteredFocusKey
    const focusedKey = pending ?? this._visibleItems[this._focusedItemIndex]?.node.key
    const filterActive = this._hasActiveFilter()
    const filteredRoots = this._filteredRoots(this._roots, filterActive)
    const nextVisible: TreeGridVisibleNodeItem<T>[] = []
    this._visibleIndexByKey.clear()
    const flatten = (
      nodes: readonly FilteredTreeGridNode<T>[],
      depth: number,
      parentPathKey: string | null,
      continuations: readonly boolean[] = [],
    ): void => {
      const reserveIcon = nodes.some(child => !!child.node.icon)
      for (const filtered of nodes) {
        const sourceIndex = this._sourceIndexByKey.get(filtered.node.key) ?? nextVisible.length
        const item: TreeGridVisibleNodeItem<T> = {
          kind: 'data',
          depth,
          continuations, reserveIcon,
          isLast: filtered === nodes[nodes.length - 1],
          pathKey: filtered.node.key,
          parentPathKey,
          row: filtered.node.row,
          sourceIndex,
          dataRowIndex: nextVisible.length,
          node: filtered.node,
          hasChildren: filtered.children.length > 0,
          expanded: filterActive || this._expanded.has(filtered.node.key),
        }
        this._visibleIndexByKey.set(filtered.node.key, item.dataRowIndex)
        nextVisible.push(item)
        if (filtered.children.length > 0 && item.expanded) flatten(filtered.children, depth + 1, filtered.node.key, [...continuations, !item.isLast])
      }
    }
    flatten(filteredRoots, 0, null)
    this._resetActions()
    this._visibleItems = nextVisible
    if (navigation !== null) {
      const index = this._visibleIndexByKey.get(navigation)
      this._ownerNavigationActive = index !== undefined
      if (index !== undefined) this._focusedItemIndex = index
      else this._revealKeyOnNextLayout = null
    } else if (this._focusMode === 'self' && focusedKey !== undefined) {
      const next = this._visibleIndexByKey.get(focusedKey)
      // A filter may temporarily hide a node. Deletion, collapse and an explicit
      // user choice must never resurrect that focus later.
      this._filteredFocusKey = next === undefined && filterActive && this._sourceIndexByKey.has(focusedKey)
        ? focusedKey : undefined
      this._focusedItemIndex = next ?? (this._filteredFocusKey === undefined
        ? this._visibleIndexByKey.get(this._selectedKey) ?? -1 : -1)
    }
    if (this._hoveredItemIndex >= nextVisible.length) this._hoveredItemIndex = -1
    if (this._focusedItemIndex >= nextVisible.length) this._focusedItemIndex = nextVisible.length - 1
    this.editing?.handleVisibleRowsChanged(nextVisible.length)
    this._viewport.clampScrollOffsets(this._columns, nextVisible.length)
    if (this._focused && this._focusMode === 'self' && (revealAfterSort || pending !== undefined) &&
      this._visibleItems[this._focusedItemIndex]?.node.key === focusedKey) this._scrollToFocused()
    this.markNeedsLayout()
  }

  private _filteredRoots(nodes: readonly TreeGridNode<T>[], filterActive: boolean): FilteredTreeGridNode<T>[] {
    const sortedNodes = this._sortNodes(nodes)
    const result: FilteredTreeGridNode<T>[] = []
    for (const node of sortedNodes) {
      const filteredChildren = node.children?.length ? this._filteredRoots(node.children, filterActive) : []
      const selfMatch = !filterActive || this._matchesAllFilters(node)
      if (!filterActive || selfMatch || filteredChildren.length > 0) {
        result.push({ node, children: filteredChildren })
      }
    }
    return result
  }

  private _matchesAllFilters(node: TreeGridNode<T>): boolean {
    return this._matchesTextFilters(node) && (!this._ruleMatch ||
      this._ruleMatch(node.row, this._sourceIndexByKey.get(node.key) ?? 0))
  }

  private _matchesTextFilters(node: TreeGridNode<T>, except?: string): boolean {
    for (const [key, value] of this._filterValues) {
      const query = value.trim().toLowerCase()
      if (!query || key === except) continue
      const column = this._allColumns.find(entry => entry.key === key)
      if (!column) continue
      const displayText = this._displayTextForColumn(node, column)
      if (!displayText.toLowerCase().includes(query)) return false
    }
    return !this._quickFilter || this._columns.some(column =>
      this._displayTextForColumn(node, column).toLowerCase().includes(this._quickFilter))
  }

  private _hasActiveFilter(): boolean {
    if (this._ruleMatch || this._quickFilter) return true
    for (const value of this._filterValues.values()) {
      if (value.trim()) return true
    }
    return false
  }

  private _sortNodes(nodes: readonly TreeGridNode<T>[]): TreeGridNode<T>[] {
    if (!this._sortState.key || !this._sortState.order) return [...nodes]
    const column = this._columns.find(entry => entry.key === this._sortState.key)
    if (!column) return [...nodes]
    const sorted = [...nodes]
    sorted.sort((left, right) => {
      const compared = this._compareValues(
        column,
        (left.row as any)[column.key],
        (right.row as any)[column.key],
      )
      if (compared !== 0) return this._sortState.order === 'desc' ? -compared : compared
      const leftIndex = this._sourceIndexByKey.get(left.key) ?? 0
      const rightIndex = this._sourceIndexByKey.get(right.key) ?? 0
      return leftIndex - rightIndex
    })
    return sorted
  }

  private _compareValues(
    column: GridColumnDef<T>,
    left: unknown,
    right: unknown,
  ): number {
    if (left == null && right == null) return 0
    if (left == null) return -1
    if (right == null) return 1
    if (column.type === 'time') {
      const leftComparable = gridFilterComparableValue(column, left)
      const rightComparable = gridFilterComparableValue(column, right)
      if (leftComparable !== null && rightComparable !== null) {
        return leftComparable - rightComparable
      }
    }
    if (typeof left === 'number' && typeof right === 'number') return left - right
    if (typeof left === 'boolean' && typeof right === 'boolean') return Number(left) - Number(right)
    return String(left).localeCompare(String(right), 'zh-CN', { numeric: true, sensitivity: 'base' })
  }

  private _normalizeSortState(sortState: GridSortState): GridSortState {
    if (!sortState.key || !sortState.order) return { key: '', order: null }
    if (!this._columns.some(column => column.key === sortState.key && (column.sortable ?? this._sortable))) {
      return { key: '', order: null }
    }
    return { key: sortState.key, order: sortState.order }
  }

  private _resolveTreeColumnKey(candidate: keyof T & string): keyof T & string {
    if (this._columns.some(column => column.key === candidate)) return candidate
    return (this._columns[0]?.key ?? candidate) as keyof T & string
  }

  private _displayTextForColumn(node: TreeGridNode<T>, column: GridColumnDef<T>): string {
    const sourceIndex = this._sourceIndexByKey.get(node.key) ?? 0
    const defaultDisplayText = defaultGridCellDisplayText(
      column,
      node.row,
      sourceIndex,
      this._lookupValues,
    )
    const tokens = deriveGridCellStyle(this.currentTheme)
    return this._getCellDisplayText?.({
      node,
      row: node.row,
      theme: this.currentTheme,
      backgroundColor: tokens.windowBg,
      rowIndex: sourceIndex,
      sourceRowIndex: sourceIndex,
      itemIndex: -1,
      selected: false,
      hovered: false,
      focused: false,
      editing: false,
      value: (node.row as any)[column.key],
      column,
      colIndex: this._columns.findIndex(entry => entry.key === column.key),
      defaultDisplayText,
    }) ?? defaultDisplayText
  }

  private _isSelectableKey(key: string): boolean {
    const node = this._findNodeByKey(this._roots, key)
    return !!node && node.selectable !== false
  }

  private _selectedVisibleItem(): TreeGridVisibleNodeItem<T> | null {
    if (!this._selectedKey) return null
    const index = this._visibleIndexByKey.get(this._selectedKey)
    return index === undefined ? null : this._visibleItems[index] ?? null
  }

  private _resolveColumnIndex(column: (keyof T & string) | number): number {
    if (typeof column === 'number') {
      if (!Number.isFinite(column)) return -1
      const index = Math.floor(column)
      return index >= 0 && index < this._columns.length ? index : -1
    }
    return this._columns.findIndex(entry => entry.key === column)
  }

  private _resolveVisibleItemIndex(row: TreeGridNodeInput<T>): number {
    if (row === null) return -1
    if (typeof row === 'number') {
      if (!Number.isFinite(row)) return -1
      const index = Math.floor(row)
      return index >= 0 && index < this._visibleItems.length ? index : -1
    }
    if (typeof row === 'string') return this._visibleIndexByKey.get(row) ?? -1
    const nodeIndex = this._visibleItems.findIndex(item => item.node === row)
    if (nodeIndex >= 0) return nodeIndex
    const rowIndex = this._visibleItems.findIndex(item => item.row === row)
    if (rowIndex >= 0) return rowIndex
    const nodeKey = this._nodeKeyOf(row)
    return nodeKey ? this._visibleIndexByKey.get(nodeKey) ?? -1 : -1
  }

  private _resolveNode(row: TreeGridNodeInput<T>): TreeGridNode<T> | null {
    if (row === null) return null
    if (typeof row === 'number') return this._visibleItems[this._resolveVisibleItemIndex(row)]?.node ?? null
    if (typeof row === 'string') return this._findNodeByKey(this._roots, row)
    const node = this._findNodeByIdentity(this._roots, row)
    if (node) return node
    const rowNode = this._findNodeByRow(this._roots, row as T)
    if (rowNode) return rowNode
    const nodeKey = this._nodeKeyOf(row)
    return nodeKey ? this._findNodeByKey(this._roots, nodeKey) : null
  }

  private _nodeKeyOf(value: unknown): string | null {
    if (value &&
      typeof value === 'object' &&
      typeof (value as TreeGridNode<T>).key === 'string' &&
      typeof (value as TreeGridNode<T>).row === 'object' &&
      (value as TreeGridNode<T>).row !== null
    ) {
      return (value as TreeGridNode<T>).key
    }
    return null
  }

  private _setNodeCellValue(node: TreeGridNode<T>, key: keyof T & string, value: any): boolean {
    const column = this._allColumns.find(entry => entry.key === key)
    if (column && !this.structureEditing.canEditColumn(column)) return false
    if (!column && !(key in node.row)) return false
    const originalValue = (node.row as any)[key]
    const nextValue = column ? this.structureEditing.normalizeValue(column, value, originalValue) : value
    if (Object.is(originalValue, nextValue)) return false
    ;(node.row as any)[key] = nextValue
    this.onCellChange?.(node, key, nextValue)
    this._refreshAfterDataChange()
    this._syncEditingViewportState()
    this.markNeedsPaint()
    return true
  }

  private _scrollToFocused(): void {
    if (this._focusedItemIndex < 0) return
    this._viewport.scrollToRow(this._visibleItems.length, this._focusedItemIndex)
  }

  private _defaultFocusedColumnIndex(): number {
    const firstEditable = this.structureEditing.firstEditableColumnIndex()
    if (firstEditable >= 0) return firstEditable
    return this._columns.length > 0 ? 0 : -1
  }

  private _normalizeFocusedColumn(colIndex?: number): number {
    if (colIndex !== undefined && colIndex >= 0 && colIndex < this._columns.length) return colIndex
    if (this._focusedColIndex >= 0 && this._focusedColIndex < this._columns.length) return this._focusedColIndex
    return this._defaultFocusedColumnIndex()
  }

  private _treeColumnIndex(): number {
    return this._columns.findIndex(column => column.key === this._treeColumnKey)
  }

  private _moveFocusedCol(direction: 1 | -1): number {
    if (this._focusedColIndex < 0) return -1
    const next = this._focusedColIndex + direction
    return next >= 0 && next < this._columns.length ? next : -1
  }

  private _toggleFocusedCheckboxCell(): boolean {
    if (this._focusedItemIndex < 0 || this._focusedColIndex < 0) return false
    const column = this._columns[this._focusedColIndex]
    if (!column || resolveGridColumnEditorKind(column) !== 'checkbox') return false
    this.editing.startEdit(this._focusedItemIndex, this._focusedColIndex)
    return true
  }

  private _moveToNextEditableCell(rowIndex: number, colIndex: number): boolean {
    const columns = this._columns
    for (let row = rowIndex; row < this._visibleItems.length; row += 1) {
      const startCol = row === rowIndex ? colIndex + 1 : 0
      for (let index = startCol; index < columns.length; index += 1) {
        if (!this.structureEditing.canEditColumn(columns[index])) continue
        this.focusCell(row, index, { select: this._selectionMode === 'single', scroll: true })
        return true
      }
    }
    return false
  }

  private _moveToPrevEditableCell(rowIndex: number, colIndex: number): boolean {
    const columns = this._columns
    for (let row = rowIndex; row >= 0; row -= 1) {
      const startCol = row === rowIndex ? colIndex - 1 : columns.length - 1
      for (let index = startCol; index >= 0; index -= 1) {
        if (!this.structureEditing.canEditColumn(columns[index])) continue
        this.focusCell(row, index, { select: this._selectionMode === 'single', scroll: true })
        return true
      }
    }
    return false
  }

  private _findCheckAnchorIndex(): number {
    const checkedLeafIndex = this._visibleItems.findIndex(item => this._checkedLeafKeys.has(item.node.key))
    if (checkedLeafIndex >= 0) return checkedLeafIndex
    return this._visibleItems.findIndex(item =>
      this._halfCheckedKeys.has(item.node.key) || this._fullyCheckedKeys.has(item.node.key),
    )
  }

  private _recomputeCheckState(): void {
    const nextValidCheckedLeafKeys = new Set<string>()
    const nextFullyCheckedKeys = new Set<string>()
    const nextHalfCheckedKeys = new Set<string>()
    const visit = (node: TreeGridNode<T>): { targetCount: number; checkedTargetCount: number } => {
      const childStats = (node.children ?? []).map(child => visit(child))
      const childTargetCount = childStats.reduce((sum, child) => sum + child.targetCount, 0)
      const childCheckedTargetCount = childStats.reduce((sum, child) => sum + child.checkedTargetCount, 0)
      const isTarget = node.checkable !== false && childTargetCount === 0
      const selfChecked = isTarget && this._checkedLeafKeys.has(node.key)
      if (isTarget && selfChecked) nextValidCheckedLeafKeys.add(node.key)
      const targetCount = childTargetCount + (isTarget ? 1 : 0)
      const checkedTargetCount = childCheckedTargetCount + (selfChecked ? 1 : 0)
      if (targetCount > 0) {
        if (checkedTargetCount === targetCount) nextFullyCheckedKeys.add(node.key)
        else if (checkedTargetCount > 0) nextHalfCheckedKeys.add(node.key)
      }
      return { targetCount, checkedTargetCount }
    }
    for (const root of this._roots) visit(root)
    this._checkedLeafKeys = nextValidCheckedLeafKeys
    this._fullyCheckedKeys = nextFullyCheckedKeys
    this._halfCheckedKeys = nextHalfCheckedKeys
  }

  private _editTextMetrics(rowIndex: number, colIndex: number): {
    align: TreeGridCellPresentation<T>['align']
    paddingH: number
    fontSize: number
    fontFamily: string
    numberStepperWidth: number
  } {
    const tokens = deriveGridCellStyle(this.currentTheme)
    const item = this._visibleItems[rowIndex]
    const column = this._columns[colIndex]
    if (!item || !column) {
      return {
        align: column?.align ?? 'left',
        paddingH: tokens.paddingH,
        fontSize: tokens.fontSize,
        fontFamily: tokens.fontFamily,
        numberStepperWidth: 0,
      }
    }
    const editing = this.editing.state?.row === item.dataRowIndex && this.editing.state?.col === colIndex
    const rowPresentation = this._resolveRowPresentation(
      rowIndex,
      item,
      this._selectionMode === 'single' && item.node.key === this._selectedKey,
      this._hoveredItemIndex === rowIndex,
      (this._focused || this._ownerNavigationActive) && this._focusedItemIndex === rowIndex,
      !!editing,
      tokens,
    )
    const cellPresentation = this._resolveCellPresentation(rowIndex, item, colIndex, rowPresentation, !!editing, tokens)
    return {
      align: cellPresentation.align,
      paddingH: tokens.paddingH,
      fontSize: cellPresentation.fontSize,
      fontFamily: cellPresentation.fontFamily,
      numberStepperWidth: 0,
    }
  }

  private _cellGlobalRect(rowIndex: number, colIndex: number): { x: number; y: number; w: number; h: number } {
    return this._viewport.cellGlobalRect(this._columns, this.globalOffset, rowIndex, colIndex)
  }

  private _editorInset(row: number, col: number): number {
    const item = this._visibleItems[row]
    if (!item || this._columns[col]?.key !== this._treeColumnKey) return 0
    const tokens = deriveGridCellStyle(this.currentTheme)
    const { textX } = this._treeCellLayout(item, 0, 0, this.currentTheme, tokens)
    // Fall back to full-cell editing when the hierarchy leaves less than one character.
    if ((this._viewport.colWidths[col] ?? 0) - textX - tokens.paddingH < tokens.fontSize) return 0
    return textX - tokens.paddingH
  }

  private _editorRect(row: number, col: number, visible = false) {
    const rect = this._cellGlobalRect(row, col)
    const inset = this._editorInset(row, col)
    rect.x += inset
    rect.w -= inset
    if (visible) {
      const clip = this._viewport.visibleCellRect(this._columns, this.globalOffset.x, col)
      const right = Math.min(rect.x + rect.w, clip.x + clip.w)
      rect.x = Math.max(rect.x, clip.x)
      rect.w = Math.max(0, right - rect.x)
    }
    return rect
  }

  private _syncEditingViewportState(): void {
    const edit = this.editing.state
    if (!edit) return
    if (this._isPopupEditColumn(edit.col) && !this._isEditCellVisible(edit.row, edit.col)) {
      this.editing.endEdit()
      return
    }
    this.editing.refreshOverlayPosition()
  }

  private _isPopupEditColumn(colIndex: number): boolean {
    const column = this._columns[colIndex]
    return !!column && isGridPopupEditor(column)
  }

  private _isEditCellVisible(rowIndex: number, colIndex: number): boolean {
    if (rowIndex < 0 || rowIndex >= this._visibleItems.length) return false
    if (colIndex < 0 || colIndex >= this._columns.length) return false
    const rect = this._cellGlobalRect(rowIndex, colIndex)
    if (rect.w <= 0 || rect.h <= 0) return false
    const bodyX = this.globalOffset.x
    const bodyY = this.globalOffset.y + this._viewport.headerHeight
    const bodyRight = bodyX + this._viewport.viewWidth
    const bodyBottom = bodyY + this._viewport.viewHeight
    return rect.x < bodyRight &&
      rect.x + rect.w > bodyX &&
      rect.y < bodyBottom &&
      rect.y + rect.h > bodyY
  }
}

function contextTheme(theme: ResolvedTheme): ResolvedTheme {
  return theme
}

function tokensFromTheme(theme: ResolvedTheme): GridCellStyleTokens {
  return deriveGridCellStyle(theme)
}
