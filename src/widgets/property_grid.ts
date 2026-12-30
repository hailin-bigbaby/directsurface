import { indexAtOffset } from '../virtualization/offset_index'
import { runCleanupSteps } from '../core/disposable'
import { RenderScrollBox } from '../layout/render_scroll_box'
import { derivePropertyGridStyle } from '../theme/property_grid_style'
import { TreeMotion } from './tree_surface'
import { deriveComponentPolicy } from '../theme/component_policy'
import { paintChromeStrip, surfaceFinish } from '../rendering/surface_material'
import { formatPropertyValue } from '../core/property_display'
import { withPickedFile } from '../runtime/application_files'
import { isImageBase64DataUri } from '../core/image_source'
import { pointInRect } from '../core/geometry'
import { paintCheckboxBox, pushGridSurface, paintSurfaceBorder, type SurfaceAppearance } from './surface_appearance'
import { FocusManager, type Focusable } from '../core/focus_manager'
import { applicationFiles } from '../runtime/application_file_binding'
import { RenderObject, constrainSize, type BoxConstraints, type LayoutContext, type Offset, type PipelineOwner, type Rect } from '../core/render_object'
import type { PaintContext } from '../rendering/paint_context'
import { deriveSelectionSurface } from '../theme/selection_style'
import { paintSelectionBand } from '../rendering/selection_painter'
import { paintNumberStepper, resolveNumberStepperDirection, type NumberStepperDirection } from './number_stepper'
import { DrawList } from '../rendering/draw_list'
import { TextMeasurer } from '../core/text_measurer'
import { ellipsizeText } from '../core/text_overflow'
import { parseHexColor } from '../rendering/paint_color'
import { GET_POPUP_ANCHOR_RECT } from '../core/popup_anchor'
import type { InteractiveRenderObject, PointerEvent, WheelPointerEvent } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import { pointerKey, type PointerKey } from '../gestures/pointer_identity'
import { ScrollbarAxisController } from '../gestures/scrollbar_interaction_controller'
import { hitTestScrollbarGeometry, paintVBar, resolveScrollbarGeometryForState, type ScrollbarGeometry } from '../rendering/scrollbar'
import { deriveCheckboxStyle, deriveGridCellStyle, deriveScrollbarStyle, deriveSemanticTextStyle } from '../theme/component_styles'
import { ScrollController } from '../virtualization/scroll_controller'
import { paintIconGlyph, type IconName } from './icon'
import {
  PropertyGridInlineEditingController, propertyEditorFrame, normalizePropertyGridNumberDraft, stripPropertyGridUnit,
} from './property_grid_editing_controller'
import {
  PropertyGridPopupEditors,
} from './property_grid_popup_editors'

const PROPERTY_GRID_FONT_SIZE = 12
const PROPERTY_GRID_FONT_FAMILY = 'Arial, "Microsoft YaHei", sans-serif'
const PROPERTY_GRID_MIN_NAME_COLUMN_WIDTH = 72
const PROPERTY_GRID_MIN_VALUE_COLUMN_WIDTH = 72
const PROPERTY_GRID_COLUMN_DIVIDER_HIT_WIDTH = 8
const PROPERTY_GRID_DESCRIPTION_PADDING = 8
const PROPERTY_GRID_DESCRIPTION_GAP = 4
const PROPERTY_GRID_DESCRIPTION_DIVIDER_HEIGHT = 6
const PROPERTY_GRID_DESCRIPTION_DIVIDER_HIT_HEIGHT = 8
const PROPERTY_GRID_MIN_ROWS_VIEW_HEIGHT = 72

export interface PropertyGridRow {
  readonly id?: string
  readonly group: string
  readonly groupLabel?: string
  readonly parentId?: string
  readonly name: string
  readonly propPath?: string
  readonly label?: string
  readonly value: string
  readonly previewChildren?: boolean
  readonly defaultValue?: string | number | boolean
  readonly displayValue?: string
  readonly valuePresentation?: 'default' | 'compact'
  readonly kind?: PropertyGridEditorKind
  readonly editor?: PropertyGridEditorKind
  readonly editable?: boolean
  readonly description?: string
  readonly status?: 'default' | 'warning' | 'error'
  readonly errorText?: string
  readonly enumItems?: readonly PropertyGridEnumItem[]
  readonly unit?: string
  readonly step?: number
  readonly numberStepBase?: number
  readonly min?: number
  readonly max?: number
  readonly decimals?: number
  readonly clearable?: boolean
}

export interface PropertyGridEnumItem {
  readonly label: string
  readonly value: unknown
}

export type PropertyGridEditorKind = 'text' | 'number' | 'boolean' | 'enum' | 'color' | 'date' | 'json' | 'expression' | 'image-source' | 'options' | 'text-style' | (string & {})
export interface PropertyGridRowAnchor {
  readonly id?: string
  readonly group: string
  readonly name: string
  readonly cell?: 'row' | 'value'
}

export interface PropertyGridRowHit {
  readonly row: PropertyGridRow
  readonly rect: Rect
}

export type PropertyGridValueCommitRequest = (row: PropertyGridRow, nextValue: unknown) => boolean | void
export interface PropertyGridValueCommitOptions {
  readonly onCommit?: PropertyGridValueCommitRequest
  readonly displayValue?: unknown
}

export interface PropertyGridEditContext {
  readonly grid: RenderPropertyGrid
  readonly row: PropertyGridRow
  readonly editor: PropertyGridEditorKind | undefined
  commit: (nextValue: unknown, options?: PropertyGridValueCommitOptions) => boolean
  updateDisplayValue: (value: unknown) => boolean
  setError: (message: string) => void
}

export type PropertyGridEditorResult = boolean | void
export type PropertyGridEditorHandler = (context: PropertyGridEditContext) => PropertyGridEditorResult
export type PropertyGridEditRequest = (row: PropertyGridRow, context: PropertyGridEditContext) => PropertyGridEditorResult
export type PropertyGridSelectionChangeRequest = (row: PropertyGridRow | undefined) => void
export type PropertyGridEditErrorRequest = (row: PropertyGridRow, message: string) => void
export interface PropertyGridEditingState {
  readonly rowId?: string
  readonly group: string
  readonly name: string
  readonly editor: PropertyGridEditorKind
  readonly mode: 'inline' | 'popup'
  readonly draftValue?: string
  readonly errorText?: string
  readonly suspended?: boolean
}

export interface RenderPropertyGridOptions {
  appearance?: SurfaceAppearance
  rows?: readonly PropertyGridRow[]
  emptyText?: string
  /** Inspector presentation uses theme density and collapsible group headers. */
  inspector?: boolean
  collapsedGroups?: readonly string[]
  rowHeight?: number
  groupHeight?: number
  /** Group adjacent rows by their display label while retaining programmatic group keys. */
  groupByLabel?: boolean
  nameColumnWidth?: number
  showDescriptionPanel?: boolean
  descriptionEmptyText?: string
  selectedRowId?: string
  onSelectedRowChange?: PropertyGridSelectionChangeRequest
  onEditRequested?: PropertyGridEditRequest
  onValueCommit?: PropertyGridValueCommitRequest
  onEditError?: PropertyGridEditErrorRequest
  editorHandlers?: Readonly<Record<string, PropertyGridEditorHandler | undefined>>
}

interface PaintRow {
  readonly type: 'group' | 'property'
  readonly group: string
  readonly key?: string
  readonly name?: string
  readonly value?: string
  readonly row?: PropertyGridRow
  readonly depth?: number
  readonly preview?: readonly string[]
  readonly expanded?: boolean
}

interface PropertyGridDescriptionLayout {
  readonly titleLines: string[]
  readonly descriptionLines: string[]
  readonly errorLines: string[]
  readonly lineHeight: number
  readonly contentHeight: number
}

export class RenderPropertyGrid extends RenderScrollBox implements InteractiveRenderObject, Focusable {
  private readonly _expandedRows = new Set<string>()
  static override debugTypeName = 'RenderPropertyGrid'
  readonly revealOnPointerFocus = false

  tooltip = ''
  tooltipDelay = 350

  private _rows: PropertyGridRow[]
  private _paintRows: PaintRow[] = []
  private _rowStarts = new Float64Array(1)
  private readonly _rowIndices = new Map<string, number>()
  private _emptyText: string
  readonly appearance: SurfaceAppearance
  private readonly _inspector: boolean
  private readonly _fixedRowHeight?: number
  private readonly _fixedGroupHeight?: number
  private _autoColumn: boolean
  private readonly _collapsedGroups: Set<string>
  private _query = ''
  private _alphabetical = false
  private _fontSize = PROPERTY_GRID_FONT_SIZE
  private _fontFamily = PROPERTY_GRID_FONT_FAMILY
  private _rowHeight: number
  private _groupHeight: number
  private readonly _groupByLabel: boolean
  private _nameColumnWidth: number
  private _showDescriptionPanel: boolean
  private _descriptionEmptyText: string
  private _onEditRequested?: PropertyGridEditRequest
  private _onValueCommit?: PropertyGridValueCommitRequest
  private _onSelectedRowChange?: PropertyGridSelectionChangeRequest
  private _onEditError?: PropertyGridEditErrorRequest
  private _editorHandlers: Readonly<Record<string, PropertyGridEditorHandler | undefined>>
  private readonly _inlineEditing: PropertyGridInlineEditingController
  private readonly _popupEditors: PropertyGridPopupEditors
  private readonly _motion = new TreeMotion(() => this.markNeedsPaint(), () => this.owner?.animationClock)
  private _resetPress?: { pointer: PointerKey; row: PropertyGridRow }
  private _resetHover?: PropertyGridRow
  private _stepHover: NumberStepperDirection | null = null
  private _hoveredIndex = -1
  private _selectedRowId?: string
  private _revealSelectionOnLayout = false
  private _focused = false
  private readonly _scrollY = new ScrollController({ axis: 'y' })
  private readonly _vScrollbarController = new ScrollbarAxisController('vertical')
  private readonly _vScrollbar = this._vScrollbarController.state
  private _contentHeight = 0
  private _columnDividerHovered = false
  private _releaseDividerCursor?: () => void
  private _columnDividerDragging = false
  private _columnResizeStartPointerX = 0
  private _columnResizeStartWidth = 0
  private readonly _descriptionScrollY = new ScrollController({ axis: 'y' })
  private readonly _descriptionVScrollbarController = new ScrollbarAxisController('vertical')
  private readonly _descriptionVScrollbar = this._descriptionVScrollbarController.state
  private _descriptionPanelHeight = 0
  private _descriptionContentHeight = 0
  private _descriptionHeightOverride?: number
  private _descriptionDividerHovered = false
  private _descriptionDividerDragging = false
  private _descriptionResizeStartPointerY = 0
  private _descriptionResizeStartHeight = 0

  constructor(options: RenderPropertyGridOptions = {}) {
    super()
    this._scrollY.onChange = () => {
      this.tooltip = ''
      this._stepHover = null
      const pos = this.scrollHoverPosition
      this._resetHover = pos ? this._resetAt(pos) : undefined
      if (pos && !this._vScrollbar.hovered && !this._columnDividerHovered && !this._descriptionDividerHovered) {
        this._updateRowHover(pos, false)
      } else this._hoveredIndex = -1
    }
    this._rows = [...(options.rows ?? [])]
    this._emptyText = options.emptyText ?? '未选择节点'
    this.appearance = options.appearance ?? 'framed'
    this._inspector = options.inspector ?? false
    this._fixedRowHeight = options.rowHeight
    this._fixedGroupHeight = options.groupHeight
    this._autoColumn = this._inspector && options.nameColumnWidth === undefined
    this._collapsedGroups = new Set(options.collapsedGroups)
    this._rowHeight = options.rowHeight ?? 26
    this._groupHeight = options.groupHeight ?? 24
    this._groupByLabel = !!options.groupByLabel
    this._nameColumnWidth = options.nameColumnWidth ?? 112
    this._showDescriptionPanel = options.showDescriptionPanel ?? false
    this._descriptionEmptyText = options.descriptionEmptyText ?? '选择属性查看说明'
    this._selectedRowId = options.selectedRowId
    this._revealSelectionOnLayout = !!this._selectedRowId
    this._onSelectedRowChange = options.onSelectedRowChange
    this._onEditRequested = options.onEditRequested
    this._onValueCommit = options.onValueCommit
    this._onEditError = options.onEditError
    this._editorHandlers = options.editorHandlers ?? {}
    this._rebuildPaintRows()
    this._inlineEditing = new PropertyGridInlineEditingController({
      owner: this,
      getRowByKey: key => this._rowByKey(key),
      getValueRect: key => this._rowRectByKey(key, 'value'),
      getTextMetrics: () => ({
        fontSize: this._fontSize,
        fontFamily: this._fontFamily,
        inspector: this._inspector,
        paddingH: 8,
      }),
      getNumberStepperWidth: () => deriveGridCellStyle(this.currentTheme).numberStepper.width,
      measureText: (text, fontSize, fontFamily) => TextMeasurer.measureWidth(text, fontSize, fontFamily),
      commitValue: (row, nextValue, displayValue) => this._commitRowValue(row, nextValue, { displayValue }),
      reportError: (row, message) => this._onEditError?.(row, message),
      moveByTab: (rowKey, direction) => this._moveEditSelectionFrom(rowKey, direction),
      markNeedsPaint: () => this.markNeedsPaint(),
    })
    this._popupEditors = new PropertyGridPopupEditors({
      owner: this,
      getRowByKey: key => this._rowByKey(key),
      getValueRect: key => this._rowRectByKey(key, 'value'),
      isValueRectVisible: rect => this._isValueRectVisible(rect),
      commitValue: (row, nextValue, displayValue) => this._commitRowValue(row, nextValue, { displayValue }),
      moveByTab: (rowKey, direction) => this._moveEditSelectionFrom(rowKey, direction),
      markNeedsPaint: () => this.markNeedsPaint(),
    })
  }

  get rows(): readonly PropertyGridRow[] { return this._rows }
  set rows(rows: readonly PropertyGridRow[]) {
    this._resetHover = undefined
    this._stepHover = null
    this._rows = [...rows]
    this.tooltip = ''
    this._rebuildPaintRows()
    this._inlineEditing.syncRows()
    this._popupEditors.syncRows()
    if (this._selectedRowId && !this._rowByKey(this._selectedRowId)) this._selectedRowId = undefined
    this._resetDescriptionScroll()
    this.markNeedsLayout()
  }

  get emptyText(): string { return this._emptyText }
  set emptyText(value: string) {
    if (this._emptyText === value) return
    this._emptyText = value
    this.markNeedsPaint()
  }

  get nameColumnWidth(): number { return this._autoColumn && this.size.width ? this._resolvedNameColumnWidth() : this._nameColumnWidth }
  set nameColumnWidth(value: number) {
    const next = Number.isFinite(value) ? Math.max(0, value) : 0
    if (this._nameColumnWidth === next) return
    this._autoColumn = false
    this._nameColumnWidth = next
    this._inlineEditing.refreshGeometry()
    this._popupEditors.syncGeometry()
    this.markNeedsPaint()
  }

  get showDescriptionPanel(): boolean { return this._showDescriptionPanel }
  set showDescriptionPanel(value: boolean) {
    if (this._showDescriptionPanel === value) return
    this._showDescriptionPanel = value
    this._resetDescriptionScroll()
    this.markNeedsLayout()
  }

  get descriptionEmptyText(): string { return this._descriptionEmptyText }
  set descriptionEmptyText(value: string) {
    if (this._descriptionEmptyText === value) return
    this._descriptionEmptyText = value
    this.markNeedsLayout()
  }

  get descriptionPanelHeight(): number { return this._descriptionPanelHeight }
  get descriptionContentHeight(): number { return this._descriptionContentHeight }
  get descriptionScrollY(): number { return this._descriptionScrollY.offset }
  get maxDescriptionScrollY(): number {
    return Math.max(0, this._descriptionContentHeight - this._descriptionPanelHeight)
  }

  resetDescriptionPanelHeight(): void {
    if (this._descriptionHeightOverride === undefined) return
    this._descriptionHeightOverride = undefined
    this.markNeedsLayout()
  }

  get onEditRequested(): PropertyGridEditRequest | undefined { return this._onEditRequested }
  set onEditRequested(value: PropertyGridEditRequest | undefined) { this._onEditRequested = value }

  get onValueCommit(): PropertyGridValueCommitRequest | undefined { return this._onValueCommit }
  set onValueCommit(value: PropertyGridValueCommitRequest | undefined) { this._onValueCommit = value }

  get onEditError(): PropertyGridEditErrorRequest | undefined { return this._onEditError }
  set onEditError(value: PropertyGridEditErrorRequest | undefined) { this._onEditError = value }

  get editorHandlers(): Readonly<Record<string, PropertyGridEditorHandler | undefined>> { return this._editorHandlers }
  set editorHandlers(value: Readonly<Record<string, PropertyGridEditorHandler | undefined>>) { this._editorHandlers = value }

  get onSelectedRowChange(): PropertyGridSelectionChangeRequest | undefined { return this._onSelectedRowChange }
  set onSelectedRowChange(value: PropertyGridSelectionChangeRequest | undefined) { this._onSelectedRowChange = value }

  get selectedRowId(): string | undefined { return this._selectedRowId }
  set selectedRowId(value: string | undefined) {
    const next = value && this._rowByKey(value) ? value : undefined
    if (this._selectedRowId === next) return
    this._selectedRowId = next
    this._revealSelectionOnLayout = !!next
    this._resetDescriptionScroll()
    this.markNeedsLayout()
  }

  get selectedRow(): PropertyGridRow | undefined {
    return this._selectedRowId ? this._rowByKey(this._selectedRowId) : undefined
  }

  get isEditing(): boolean { return this._inlineEditing.isEditing || this._popupEditors.isEditing }
  get editingState(): PropertyGridEditingState | undefined {
    return this._inlineEditing.snapshot() ?? this._popupEditors.snapshot()
  }

  get scrollY(): number { return this._scrollY.offset }
  set scrollY(value: number) {
    const before = this._scrollY.offset
    this._scrollY.setOffset(value, { viewportSize: this._viewHeight, contentSize: this._contentHeight })
    if (this._scrollY.offset === before) return
    this._inlineEditing.refreshGeometry()
    this._popupEditors.syncGeometry()
    this.markNeedsPaint()
  }

  get contentHeight(): number { return this._contentHeight }

  get maxScrollY(): number {
    return Math.max(0, this._contentHeight - this._viewHeight)
  }

  get isFocused(): boolean { return this._focused }

  focusIn(): void {
    if (this._focused) return
    this._focused = true
    this._inlineEditing.resume()
    this.markNeedsPaint()
  }

  focusOut(): void {
    if (!this._focused) return
    if (this._inlineEditing.isEditing && !this._inlineEditing.commitEdit({ restoreFocus: false })) {
      this._inlineEditing.suspendAfterRejectedFocusOut()
    }
    this._focused = false
    this.markNeedsPaint()
  }

  shouldIgnoreKeyDown(_event: KeyboardEvent): boolean {
    return this._inlineEditing.isComposing
  }

  override attach(owner: PipelineOwner): void {
    super.attach(owner)
    if (FocusManager.available) FocusManager.instance.register(this)
  }

  protected override clearScrollHover(): void {
    super.clearScrollHover()
    this._hoveredIndex = -1
    this._stepHover = null
    this._resetHover = undefined
    this.tooltip = ''
  }

  override dispose(): void {
    this._scrollY.onChange = undefined
    runCleanupSteps([
      () => { this.tooltip = '' },
      () => this._motion.dispose(),
      () => this._inlineEditing.dispose(),
      () => this._popupEditors.dispose(),
      () => this._vScrollbarController.reset(),
      () => this._descriptionVScrollbarController.reset(),
      () => {
        this._focused = false
        if (FocusManager.available) FocusManager.instance.unregister(this)
      },
      () => super.dispose(),
    ])
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  requestEdit(group: string, name: string): boolean {
    const row = this._rows.find(item => item.group === group && item.name === name)
    if (!row?.editable) return false
    return this._requestEdit(row, { selectAll: true })
  }

  commitEdit(options?: { restoreFocus?: boolean }): boolean {
    if (this._popupEditors.isEditing || this._inlineEditing.isComposing) return false
    return this._inlineEditing.commitEdit(options)
  }

  cancelEdit(options?: { restoreFocus?: boolean }): boolean {
    return this._inlineEditing.cancelEdit(options) || this._popupEditors.cancelEdit()
  }

  activateValue(group: string, name: string): boolean {
    const row = this._rows.find(item => item.group === group && item.name === name)
    return row ? this._activateInteractiveRow(row) : false
  }

  rowRect(group: string, name: string, cell: 'row' | 'value' = 'row'): Rect | undefined {
    return this._rowRect(group, name, cell)
  }

  rowRectById(id: string, cell: 'row' | 'value' = 'row'): Rect | undefined {
    return this._rowRectByKey(id, cell)
  }

  rowAtPosition(position: Offset): PropertyGridRowHit | undefined {
    const contentWidth = this._contentWidth()
    if (position.x < this.globalOffset.x || position.x > this.globalOffset.x + contentWidth) return undefined
    if (position.y < this.globalOffset.y || position.y > this.globalOffset.y + this._viewHeight) return undefined
    const index = this._paintRowIndexAt(position.y)
    const row = index >= 0 ? this._paintRows[index]?.row : undefined
    if (!row) return undefined
    const rect = this._rowRectAtIndex(index, 'row')
    return rect && pointInRect(position, rect) ? { row, rect } : undefined
  }

  updateValue(group: string, name: string, value: unknown): boolean {
    const index = this._rows.findIndex(item => item.group === group && item.name === name)
    if (index < 0) return false
    return this._updateRowValue(this._rows[index]!, value)
  }

  commitValue(
    group: string,
    name: string,
    nextValue: unknown,
    options: { onCommit?: PropertyGridValueCommitRequest; displayValue?: unknown } = {},
  ): boolean {
    const row = this._rows.find(item => item.group === group && item.name === name)
    if (!row?.editable) return false
    return this._commitRowValue(row, nextValue, options)
  }

  performLayout(constraints: BoxConstraints, _context: LayoutContext): void {
    if (this._inspector) {
      const theme = _context.theme
      const style = derivePropertyGridStyle(theme)
      const rowHeight = this._fixedRowHeight ?? style.rowHeight
      const groupHeight = this._fixedGroupHeight ?? style.groupHeight
      if (this._rowHeight !== rowHeight || this._groupHeight !== groupHeight) {
        this._rowHeight = rowHeight
        this._groupHeight = groupHeight
        this._indexOffsets()
      }
      this._fontSize = theme.fontSize
      this._fontFamily = theme.fontFamily
    }
    const naturalHeight = this._rows.length ? this._rowStarts[this._paintRows.length]! : this._rowHeight
    this._contentHeight = naturalHeight
    const width = constraints.maxWidth === Infinity ? 320 : constraints.maxWidth
    const desiredDescriptionHeight = this._showDescriptionPanel
      ? this._measureDescriptionContentHeight(Math.max(0, width - PROPERTY_GRID_DESCRIPTION_PADDING * 2))
      : 0
    const descriptionReservation = this._showDescriptionPanel
      ? PROPERTY_GRID_DESCRIPTION_DIVIDER_HEIGHT + (this._descriptionHeightOverride ?? desiredDescriptionHeight)
      : 0
    this.size = constrainSize(constraints, {
      width,
      height: naturalHeight + descriptionReservation,
    })
    this._resolveDescriptionLayout(desiredDescriptionHeight)
    this._clampScroll()
    if (this._revealSelectionOnLayout) {
      this._revealSelectionOnLayout = false
      if (this._selectedRowId) this._scrollRowIntoView(this._selectedRowId)
    }
    this._inlineEditing.refreshGeometry()
    this._popupEditors.syncGeometry()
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
    const theme = context.theme
    const fontSize = this._fontSize
    const fontFamily = this._fontFamily
    const radius = theme.contrastMode === 'high' ? 0 : theme.radius.lg
    const frame = { ...offset, ...this.size }
    const frameStyle = { background: theme.surfacePanel, border: theme.borderPanel, borderRadius: radius }
    pushGridSurface(dl, frame, this.appearance, frameStyle)
    const scrollbarStyle = deriveScrollbarStyle(theme)
    const contentWidth = this._contentWidth(scrollbarStyle)
    const style = derivePropertyGridStyle(theme)
    const labelBg = this._inspector ? style.nameBackground : theme.surfaceNav

    if (this._paintRows.length === 0) {
      dl.fillText(
        fitText(this._emptyText, Math.max(0, contentWidth - 16), fontSize, fontFamily),
        offset.x + 8,
        offset.y + Math.min(this._rowHeight, this._viewHeight) / 2,
        theme.textSecondary,
        fontSize,
        fontFamily,
      )
    } else {
      dl.pushClip(offset.x, offset.y, contentWidth, this._viewHeight)
      const first = indexAtOffset(this._rowStarts, this.scrollY)
      let y = offset.y + (this._rowStarts[first]! - this.scrollY)
      const rowEdges: number[] = []
      const columnEdges: Array<{ x1: number; y1: number; x2: number; y2: number }> = []
      const statusBorders: Array<() => void> = []
      for (let rowIndex = first; rowIndex < this._paintRows.length; rowIndex += 1) {
        const row = this._paintRows[rowIndex]!
        const h = row.type === 'group' ? this._groupHeight : this._rowHeight
        if (y > offset.y + this._viewHeight) break
        if (row.type === 'group') {
          paintChromeStrip(dl, theme, offset.x, y, contentWidth, h, theme.surfaceDataHeader)
          const inset = this._inspector ? style.groupInset : 8
          if (this._inspector && !this._query) {
            this._motion.expander(context, dl, 'group:' + row.name, offset.x + style.groupAxis, y + h / 2, !!row.expanded, fontSize, theme.textSecondary)
          }
          dl.fillText(fitText(row.group, Math.max(0, contentWidth - inset - 6), fontSize, fontFamily),
            offset.x + inset, y + h / 2, this._inspector ? theme.textPrimary : theme.textAccent, fontSize, fontFamily, 'left', 'middle', 600)
        } else {
          const rowKey = row.key
          const nameWidth = this._resolvedNameColumnWidth(contentWidth)
          const nameInset = this._nameInset(row)
          const selected = !!rowKey && rowKey === this._selectedRowId
          const hovered = rowIndex === this._hoveredIndex
          const editing = this._inlineEditing.isEditingRow(row.row) || this._popupEditors.isEditingRow(row.row)
          const surface = this._inspector ? deriveSelectionSurface(theme, selected, this._focused || editing, hovered, 1, 'inspector') : undefined
          if (!this._inspector && (selected || hovered)) {
            dl.fillRect(offset.x, y, contentWidth, h, selected && this._focused ? theme.selectionMuted : theme.surfaceControlHover)
          } else if (surface) {
            paintSelectionBand(dl, offset.x, y, contentWidth, h, surface, 0, null)
          } else {
            dl.fillRect(offset.x, y, nameWidth, h, labelBg)
          }
          if (this._inspector) {
            const dx = offset.x + nameWidth
            columnEdges.push({ x1: dx, y1: y, x2: dx, y2: y + h })
            if (selected) paintIconGlyph(context, {
              name: 'check', x: offset.x + 4, y: y + (h - style.icon) / 2, size: style.icon,
              color: theme.contrastMode === 'high' ? surface?.text ?? theme.textPrimary : theme.textAccent,
            })
          }
          const reset = this._resetValue(row.row) !== undefined
          if (reset) {
            const center = offset.x + nameWidth - style.resetOffset
            const hot = this._resetHover === row.row
            const size = Math.min(style.resetSize, h)
            if (hot) dl.fillRect(center - size / 2, y + (h - size) / 2, size, size,
              this._resetPress?.row === row.row ? style.resetPressed : style.resetHover, style.resetRadius)
            paintIconGlyph(context, { name: 'undo', x: center - style.icon / 2, y: y + (h - style.icon) / 2,
              size: style.icon, color: hot ? theme.textAccent : surface?.text ?? theme.textSecondary })
          }
          if (this._inspector && row.expanded !== undefined) {
            this._motion.expander(context, dl, 'row:' + row.key, offset.x + nameInset - 9,
              y + h / 2, row.expanded, fontSize, theme.textSecondary)
          } else if (row.expanded !== undefined) {
            paintIconGlyph(context, {
              name: row.expanded ? 'chevron-down' : 'chevron-right',
              x: offset.x + nameInset - 16,
              y: y + (h - 12) / 2,
              size: 12,
              color: theme.textSecondary,
            })
          }
          dl.fillText(
            fitText(row.row?.label ?? row.name ?? '', Math.max(0, nameWidth - nameInset - (reset ? style.resetOffset + style.resetSize / 2 + 3 : 4)), fontSize, fontFamily),
            offset.x + nameInset,
            y + h / 2,
            surface?.text ?? theme.textPrimary,
            fontSize,
            fontFamily,
          )
          const statusY = y
          const editingError = (this._inlineEditing.isEditingRow(row.row) && !!this._inlineEditing.state?.errorText) ||
            (this._popupEditors.isEditingRow(row.row) && !!this._popupEditors.state?.errorText)
          if (row.row?.status === 'error' || editingError) {
            statusBorders.push(() => dl.strokeRect(offset.x + 1, statusY + 1, Math.max(0, contentWidth - 2), Math.max(0, h - 2), theme.accentDanger, 1, 2))
          } else if (row.row?.status === 'warning') {
            statusBorders.push(() => dl.strokeRect(offset.x + 1, statusY + 1, Math.max(0, contentWidth - 2), Math.max(0, h - 2), theme.accentWarning, 1, 2))
          } else if (selected && (!this._inspector || (!editing && theme.contrastMode === 'high'))) {
            statusBorders.push(() => dl.strokeRect(offset.x + 1, statusY + 1, Math.max(0, contentWidth - 2), Math.max(0, h - 2), this._focused ? theme.accentPrimary : theme.borderControl, 1, 2))
          }
          const valueX = offset.x + nameWidth + 8
          const valueWidth = Math.max(0, contentWidth - nameWidth - 16)
          if (row.preview?.length && valueWidth >= row.preview.length * 40 && h > 10) {
            const w = (valueWidth + 6) / row.preview.length - 6
            for (const [index, text] of row.preview.entries()) {
              const left = valueX + index * (w + 6)
              dl.fillAndStrokeRect(left, y + 4, w, h - 8, theme.fieldBg, theme.borderControl, 1, theme.radius.sm,
                surfaceFinish(theme, 'inset'))
              dl.fillText(fitText(text, w - 12, fontSize, fontFamily), left + 6, y + h / 2,
                theme.textPrimary, fontSize, fontFamily)
            }
          } else {
            this._paintValueCell(context, dl, row.row, row.value ?? '', valueX, y, valueWidth, h, fontSize, fontFamily, surface?.text)
          }
          const kind = row.row?.editor ?? row.row?.kind
          if (this._inspector && row.row?.editable && kind === 'number' && !editing && valueWidth > 24 && h > 8) {
            const tokens = deriveGridCellStyle(theme).numberStepper
            const frame = propertyEditorFrame({ x: valueX - 8, y, width: valueWidth + 16, height: h })
            paintNumberStepper(dl, { rect: { ...frame, x: frame.x + frame.w - tokens.width, w: tokens.width }, tokens, hovered: hovered ? this._stepHover : null })
          } else if ((!this._inspector || (kind !== 'text' && kind !== 'boolean' && kind !== 'number')) &&
              row.row?.editable && !(row.row.valuePresentation === 'compact' && (row.row.editor ?? row.row.kind) === 'boolean') && !this._inlineEditing.isEditingRow(row.row) && !this._popupEditors.isEditingRow(row.row)) {
            const iconSize = Math.max(0, Math.min(fontSize, h - 8))
            paintIconGlyph(context, {
              name: editIndicatorIcon(row.row),
              x: offset.x + contentWidth - 14 - iconSize / 2,
              y: y + (h - iconSize) / 2,
              size: iconSize,
              color: theme.textSecondary,
            })
          }
        }
        y += h
        if (y > offset.y + 1e-7 && y <= offset.y + this._viewHeight) rowEdges.push(y)
      }
      dl.strokeSegments(rowEdges.map(edge => ({ x1: offset.x, y1: edge, x2: offset.x + contentWidth, y2: edge })), this._inspector ? theme.borderData : theme.borderSubtle, 1)
      for (const paintBorder of statusBorders) paintBorder()
      const dividerX = offset.x + this._resolvedNameColumnWidth(contentWidth)
      const dividerColor = this._columnDividerDragging
        ? theme.accentPrimary
        : this._columnDividerHovered
          ? theme.borderControlHover
          : theme.borderSubtle
      if (this._inspector) {
        dl.strokeSegments(columnEdges, this._columnDividerDragging || this._columnDividerHovered ? dividerColor : theme.borderData,
          this._columnDividerDragging ? 2 : 1)
      } else dl.line(
        dividerX,
        offset.y,
        dividerX,
        offset.y + this._viewHeight,
        dividerColor,
        this._columnDividerDragging ? 2 : 1,
      )
      dl.popClip()
    }
    if (this._showVBar) {
      paintVBar({
        dl,
        style: scrollbarStyle,
        trackX: offset.x + contentWidth,
        trackY: offset.y,
        trackW: scrollbarStyle.gutterSize,
        trackH: this._viewHeight,
        viewSize: this._viewHeight,
        contentSize: this._contentHeight,
        scrollOffset: this.scrollY,
        state: this._vScrollbar,
      })
    }
    if (this._showDescriptionPanel) this._paintDescriptionPanel(context, dl, theme, offset, scrollbarStyle)
    dl.popClip()
    paintSurfaceBorder(dl, frame, this.appearance, frameStyle)
    this._inlineEditing.refreshGeometry()
  }

  onPointerDown(event: PointerEvent): void {
    this.scrollHoverPosition = undefined
    if (!isPrimaryPointerButton(event)) return
    if (!this.hitTest(event.position)) return
    if (FocusManager.available) FocusManager.instance.setFocus(this)
    this.tooltip = ''
    const key = pointerKey(event)
    const descriptionScrollbarResult = this._descriptionVScrollbarController.beginPointer(
      event.position,
      this._descriptionScrollbarGeometry(),
      key,
    )
    if (descriptionScrollbarResult.handled) {
      this._descriptionDividerHovered = false
      event.stopPropagation?.()
      event.preventActivation?.()
      if (descriptionScrollbarResult.capturePointer) event.setPointerCapture?.()
      if (descriptionScrollbarResult.scrollOffset !== undefined) {
        this._descriptionScrollY.setOffset(descriptionScrollbarResult.scrollOffset, {
          viewportSize: this._descriptionPanelHeight,
          contentSize: this._descriptionContentHeight,
        })
      }
      this.markNeedsPaint()
      return
    }
    if (this._isDescriptionDividerPosition(event.position)) {
      if ((event.clickCount ?? 1) >= 2) {
        this.resetDescriptionPanelHeight()
        event.stopPropagation?.()
        return
      }
      this._hoveredIndex = -1
      this._descriptionDividerDragging = true
      this._releaseDividerCursor = this.owner?.holdCursor(this, 'row-resize')
      this._descriptionResizeStartPointerY = event.position.y
      this._descriptionResizeStartHeight = this._descriptionPanelHeight
      this.owner?.setCursor('row-resize')
      event.stopPropagation?.()
      event.setPointerCapture?.()
      this.markNeedsPaint()
      return
    }
    if (this._inDescriptionPanel(event.position)) {
      event.stopPropagation?.()
      return
    }
    const scrollbarResult = this._vScrollbarController.beginPointer(
      event.position,
      this._scrollbarGeometry(),
      key,
    )
    if (scrollbarResult.handled) {
      this._revealSelectionOnLayout = false
      this._columnDividerHovered = false
      event.stopPropagation?.()
      event.preventActivation?.()
      if (scrollbarResult.capturePointer) event.setPointerCapture?.()
      if (scrollbarResult.scrollOffset !== undefined) {
        this._scrollY.setOffset(scrollbarResult.scrollOffset, {
          viewportSize: this._viewHeight,
          contentSize: this._contentHeight,
        })
        this._inlineEditing.refreshGeometry()
        this._popupEditors.syncGeometry()
      }
      this.markNeedsPaint()
      return
    }
    const header = this._paintRows[this._paintRowIndexAt(event.position.y)]
    if (this._inspector && header?.type === 'group') {
      event.stopPropagation?.()
      if (!this._query && header.name && this._finishViewEdit()) {
        this._motion.expand('group:' + header.name, this.currentTheme)
        if (header.expanded) this._collapsedGroups.add(header.name)
        else this._collapsedGroups.delete(header.name)
        const scroll = this.scrollY
        this._refreshView()
        this.scrollY = scroll
      }
      return
    }
    if (this._isColumnDividerPosition(event.position)) {
      this._inlineEditing.clearPointerState()
      this._hoveredIndex = -1
      this._columnDividerDragging = true
      this._releaseDividerCursor = this.owner?.holdCursor(this, 'col-resize')
      this._columnResizeStartPointerX = event.position.x
      this._columnResizeStartWidth = this._resolvedNameColumnWidth()
      this.owner?.setCursor('col-resize')
      event.stopPropagation?.()
      event.setPointerCapture?.()
      this.markNeedsPaint()
      return
    }
    const index = this._paintRowIndexAt(event.position.y)
    if (index < 0) return
    const paintRow = this._paintRows[index]
    if (!paintRow?.row || !paintRow.key) return
    if (this._resetAt(event.position) === paintRow.row) {
      this._resetPress = { pointer: key, row: paintRow.row }
      this._resetHover = paintRow.row
      event.setPointerCapture?.()
      event.preventActivation?.()
      event.stopPropagation?.()
      this.markNeedsPaint()
      return
    }
    const clickedValueCell = this._isValueCellPosition(event.position)
    const activeEdit = this._inlineEditing.state
    if (activeEdit?.rowKey === paintRow.key && clickedValueCell && this._inlineEditing.handlePointerDown(event)) {
      event.stopPropagation?.()
      return
    }
    if (activeEdit && activeEdit.rowKey !== paintRow.key && !this._inlineEditing.commitEdit()) {
      event.stopPropagation?.()
      event.preventActivation?.()
      return
    }
    this._selectRow(paintRow.row)
    if (paintRow.expanded !== undefined) {
      if ((event.clickCount ?? 1) === 1) this._setRowExpanded(paintRow, !paintRow.expanded)
      event.stopPropagation?.()
      return
    }
    if (!paintRow.row.editable) {
      event.stopPropagation?.()
      return
    }
    if (!clickedValueCell) {
      event.stopPropagation?.()
      return
    }
    if ((event.clickCount ?? 1) === 1 && clickedValueCell && this._shouldRequestPopupEdit(paintRow.row)) {
      this._requestEdit(paintRow.row, { pointerX: event.position.x })
      event.stopPropagation?.()
      return
    }
    if ((event.clickCount ?? 1) >= 2 || (clickedValueCell && this._shouldRequestValueEdit(paintRow.row))) {
      const opened = this._requestEdit(paintRow.row, {
        pointerX: event.position.x,
        selectWord: (event.clickCount ?? 1) >= 2,
      })
      if (opened && this._inspector && this._inlineEditing.state?.editor === 'number') {
        this._inlineEditing.handlePointerDown(event, true)
      }
      event.stopPropagation?.()
      return
    }
    if (this._activateInteractiveRow(paintRow.row)) {
      event.stopPropagation?.()
      return
    }
    event.stopPropagation?.()
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this._inlineEditing.isEditing) return this._inlineEditing.handleKeyDown(event)
    const selected = this._paintRows.find(row => row.key && row.key === this._selectedRowId)
    if (selected?.expanded !== undefined && ['Enter', ' ', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      this._setRowExpanded(selected, event.key === 'ArrowRight' || (event.key !== 'ArrowLeft' && !selected.expanded))
      event.preventDefault()
      return true
    }
    if (event.key === 'ArrowDown') {
      const moved = this._moveSelection(1)
      if (!moved) return false
      event.preventDefault()
      return true
    }
    if (event.key === 'ArrowUp') {
      const moved = this._moveSelection(-1)
      if (!moved) return false
      event.preventDefault()
      return true
    }
    if (event.key === 'Enter' || event.key === 'F2') {
      const row = this.selectedRow
      if (!row?.editable) return false
      if (!this._editRow(row)) return false
      event.preventDefault()
      return true
    }
    if (event.key === ' ') {
      const row = this.selectedRow
      if (!row?.editable) return false
      const handled = this._activateInteractiveRow(row) || this._requestEdit(row)
      if (!handled) return false
      event.preventDefault()
      return true
    }
    return false
  }

  private _resetValue(row?: PropertyGridRow) {
    if (!this._inspector || !row?.editable || row.defaultValue === undefined) return
    if ((row.editor ?? row.kind) === 'number' && !(row.clearable && row.defaultValue === '')) {
      const result = normalizePropertyGridNumberDraft(String(row.defaultValue), row)
      const original = stripPropertyGridUnit(row.value, row.unit).trim()
      if (!result || (original && Number(original) === result.value)) return
      return { value: result.value, text: result.text }
    }
    const text = formatPropertyValue(row.defaultValue)
    if (text !== row.value) return { value: row.defaultValue, text }
  }

  private _resetAt(position: Offset): PropertyGridRow | undefined {
    if (!this._inspector || !this.hitTest(position)) return
    const style = derivePropertyGridStyle(this.currentTheme)
    const x = this.globalOffset.x + this._resolvedNameColumnWidth() - style.resetOffset
    if (Math.abs(position.x - x) > style.resetSize / 2) return
    const index = this._paintRowIndexAt(position.y)
    const row = this._paintRows[index]?.row
    if (!row || !this._resetValue(row)) return
    const rect = this._rowRectAtIndex(index, 'row')
    if (rect && Math.abs(position.y - rect.y - rect.height / 2) <= style.resetSize / 2) return row
  }

  private _resetRow(row: PropertyGridRow): void {
    const key = this._keyForRow(row)
    if (!key || this._inlineEditing.isComposing) return
    const same = this._inlineEditing.state?.rowKey === key
    if (!same && !this._finishViewEdit()) return
    const current = this._rowByKey(key)
    const reset = this._resetValue(current)
    if (!current || !reset) return
    if (this._commitRowValue(current, reset.value, { displayValue: reset.text }) && same) {
      this.cancelEdit({ restoreFocus: false })
    }
  }

  override cursorAt(position: Offset) {
    if (this._isDescriptionDividerPosition(position)) return 'row-resize'
    if (this._isColumnDividerPosition(position)) return 'col-resize'
    return super.cursorAt(position)
  }

  onPointerMove(event: PointerEvent): void {
    this.trackScrollHover(event)
    if (this._resetPress && this._resetPress.pointer !== pointerKey(event)) return
    const reset = this._resetAt(event.position)
    if (reset !== this._resetHover) {
      this._resetHover = reset
      this.markNeedsPaint()
    }
    if (this._resetPress) return
    if (this._inlineEditing.handlePointerMove(event)) {
      event.stopPropagation?.()
      return
    }
    if (this._descriptionDividerDragging) {
      const nextHeight = this._descriptionResizeStartHeight - (event.position.y - this._descriptionResizeStartPointerY)
      this._descriptionHeightOverride = this._clampDescriptionPanelHeight(nextHeight)
      this._descriptionPanelHeight = this._descriptionHeightOverride
      this._clampDescriptionScroll()
      this._clampScroll()
      if (this._selectedRowId) this._scrollRowIntoView(this._selectedRowId)
      this.tooltip = ''
      this.owner?.setCursor('row-resize')
      event.stopPropagation?.()
      this.markNeedsPaint()
      return
    }
    if (this._descriptionVScrollbar.dragging) {
      const result = this._descriptionVScrollbarController.updatePointer(
        event.position,
        this._descriptionScrollbarGeometry(),
        pointerKey(event),
      )
      if (!result.handled) return
      this._descriptionScrollY.setOffset(result.scrollOffset ?? this.descriptionScrollY, {
        viewportSize: this._descriptionPanelHeight,
        contentSize: this._descriptionContentHeight,
      })
      event.stopPropagation?.()
      this.markNeedsPaint()
      return
    }
    if (this._columnDividerDragging) {
      const contentWidth = this._contentWidth()
      const nextWidth = this._columnResizeStartWidth + event.position.x - this._columnResizeStartPointerX
      const resolvedWidth = this._clampNameColumnWidth(nextWidth, contentWidth)
      const widthChanged = resolvedWidth !== this._nameColumnWidth
      this._autoColumn = false
      this._nameColumnWidth = resolvedWidth
      this._inlineEditing.refreshGeometry()
      this._popupEditors.syncGeometry()
      this.tooltip = ''
      this.owner?.setCursor('col-resize')
      event.stopPropagation?.()
      if (widthChanged) this.markNeedsPaint()
      return
    }
    if (this._vScrollbar.dragging) {
      const result = this._vScrollbarController.updatePointer(
        event.position,
        this._scrollbarGeometry(),
        pointerKey(event),
      )
      if (!result.handled) return
      this._revealSelectionOnLayout = false
      this._scrollY.setOffset(result.scrollOffset ?? this.scrollY, {
        viewportSize: this._viewHeight,
        contentSize: this._contentHeight,
      })
      this._inlineEditing.refreshGeometry()
      this._popupEditors.syncGeometry()
      event.stopPropagation?.()
      this.markNeedsPaint()
      return
    }
    if (this._descriptionVScrollbarController.updateHover(event.position, this._descriptionScrollbarGeometry())) this.markNeedsPaint()
    const hoveredDescriptionScrollbar = this._descriptionVScrollbar.hovered
    const hoveredDescriptionDivider = this._isDescriptionDividerPosition(event.position)
    if (hoveredDescriptionDivider !== this._descriptionDividerHovered) {
      this._descriptionDividerHovered = hoveredDescriptionDivider
      if (!hoveredDescriptionDivider) this.owner?.setCursor('default')
      this.markNeedsPaint()
    }
    if (hoveredDescriptionScrollbar || hoveredDescriptionDivider || this._inDescriptionPanel(event.position)) {
      this.tooltip = ''
      this._columnDividerHovered = false
      if (this._vScrollbarController.clearHover()) this.markNeedsPaint()
      if (hoveredDescriptionDivider) this.owner?.setCursor('row-resize')
      if (this._hoveredIndex >= 0) {
        this._hoveredIndex = -1
        this.markNeedsPaint()
      }
      return
    }
    if (this._vScrollbarController.updateHover(event.position, this._scrollbarGeometry())) this.markNeedsPaint()
    const hoveredScrollbar = this._vScrollbar.hovered
    if (hoveredScrollbar) {
      this.tooltip = ''
      if (this._columnDividerHovered) {
        this._columnDividerHovered = false
        this.markNeedsPaint()
      }
      if (this._hoveredIndex >= 0) {
        this._hoveredIndex = -1
        this.markNeedsPaint()
      }
      return
    }
    const hoveredDivider = this._isColumnDividerPosition(event.position)
    if (hoveredDivider !== this._columnDividerHovered) {
      this._columnDividerHovered = hoveredDivider
      if (!hoveredDivider) this.owner?.setCursor('default')
      this.markNeedsPaint()
    }
    if (hoveredDivider) {
      this.tooltip = ''
      this.owner?.setCursor('col-resize')
      if (this._hoveredIndex >= 0) {
        this._hoveredIndex = -1
        this.markNeedsPaint()
      }
      return
    }
    this._updateRowHover(event.position, true)
  }

  private _updateRowHover(position: Offset, tooltip: boolean) {
    const index = this.hitTest(position) ? this._paintRowIndexAt(position.y) : -1
    const row = this._paintRows[index]?.row
    if (this._inspector) {
      const rect = row?.editable && (row.editor ?? row.kind) === 'number' ? this._rowRectAtIndex(index, 'value') : undefined
      const direction = rect ? resolveNumberStepperDirection(position, propertyEditorFrame(rect),
        deriveGridCellStyle(this.currentTheme).numberStepper.width) : null
      if (direction !== this._stepHover) {
        this._stepHover = direction
        this.markNeedsPaint()
      }
    }
    if (tooltip) this._syncOverflowTooltip(index, position)
    if (index !== this._hoveredIndex) {
      this._hoveredIndex = index
      this.markNeedsPaint()
    }
  }

  onPointerUp(event: PointerEvent): void {
    this.trackScrollHover(event)
    if (this._resetPress) {
      if (this._resetPress.pointer !== pointerKey(event)) return
      const row = this._resetPress.row
      this._resetPress = undefined
      this._resetHover = undefined
      runCleanupSteps([
        () => event.releasePointerCapture?.(),
        () => event.stopPropagation?.(),
        () => this.markNeedsPaint(),
      ])
      if (this._resetAt(event.position) === row) this._resetRow(row)
      return
    }
    if (this._inlineEditing.handlePointerUp(event)) {
      event.stopPropagation?.()
      return
    }
    const key = pointerKey(event)
    if ((this._vScrollbar.dragging && !this._vScrollbarController.ownsPointer(key)) ||
      (this._descriptionVScrollbar.dragging && !this._descriptionVScrollbarController.ownsPointer(key))) return
    const scrollbarResult = this._vScrollbarController.endPointer(event.position, this._scrollbarGeometry(), key)
    const descriptionScrollbarResult = this._descriptionVScrollbarController.endPointer(
      event.position,
      this._descriptionScrollbarGeometry(),
      key,
    )
    const wasDragging = !!scrollbarResult.dragEnded || this._columnDividerDragging
      || !!descriptionScrollbarResult.dragEnded || this._descriptionDividerDragging
    this._columnDividerDragging = false
    this._releaseDividerCursor?.()
    this._releaseDividerCursor = undefined
    this._descriptionDividerDragging = false
    if (!wasDragging) return
    this._columnDividerHovered = this._isColumnDividerPosition(event.position)
    this._descriptionDividerHovered = this._isDescriptionDividerPosition(event.position)
    runCleanupSteps([
      () => this.owner?.setCursor(this._descriptionDividerHovered ? 'row-resize' : this._columnDividerHovered ? 'col-resize' : 'default'),
      () => event.stopPropagation?.(),
      () => event.releasePointerCapture?.(),
      () => this.markNeedsPaint(),
    ])
  }

  onPointerCancel(event: PointerEvent): void {
    this.scrollHoverPosition = undefined
    if (this._resetPress) {
      if (this._resetPress.pointer !== pointerKey(event)) return
      this._resetPress = undefined
      this._resetHover = undefined
      runCleanupSteps([
        () => event.releasePointerCapture?.(),
        () => this.markNeedsPaint(),
      ])
      return
    }
    if (this._inlineEditing.handlePointerCancel(event)) {
      event.stopPropagation?.()
      return
    }
    const key = pointerKey(event)
    if ((this._vScrollbar.dragging && !this._vScrollbarController.ownsPointer(key)) ||
      (this._descriptionVScrollbar.dragging && !this._descriptionVScrollbarController.ownsPointer(key))) return
    const hadState = this._hoveredIndex >= 0 || this._vScrollbar.dragging || this._vScrollbar.hovered
      || this._columnDividerDragging || this._columnDividerHovered
      || this._descriptionVScrollbar.dragging || this._descriptionVScrollbar.hovered
      || this._descriptionDividerDragging || this._descriptionDividerHovered
    this._vScrollbarController.cancelPointer(key)
    this._columnDividerDragging = false
    this._releaseDividerCursor?.()
    this._releaseDividerCursor = undefined
    this._columnDividerHovered = false
    this._descriptionVScrollbarController.cancelPointer(key)
    this._descriptionDividerDragging = false
    this._descriptionDividerHovered = false
    this._hoveredIndex = -1
    runCleanupSteps([
      () => { this.tooltip = '' },
      () => this.owner?.setCursor('default'),
      () => event.releasePointerCapture?.(),
      () => { if (hadState) this.markNeedsPaint() },
    ])
  }

  onPointerLeave(_event: PointerEvent): void {
    this.scrollHoverPosition = undefined
    this._inlineEditing.updateHover()
    this._stepHover = null
    this._resetHover = undefined
    const hadState = this._hoveredIndex >= 0 || this._vScrollbar.hovered || this._columnDividerHovered
      || this._descriptionVScrollbar.hovered || this._descriptionDividerHovered
    this._hoveredIndex = -1
    this._vScrollbarController.clearHover()
    if (!this._columnDividerDragging) this._columnDividerHovered = false
    this._descriptionVScrollbarController.clearHover()
    if (!this._descriptionDividerDragging) this._descriptionDividerHovered = false
    this.tooltip = ''
    if (!this._columnDividerDragging && !this._descriptionDividerDragging) this.owner?.setCursor('default')
    if (hadState) this.markNeedsPaint()
  }

  protected override legacyWheelStep(): number { return 40 }

  override onWheel(event: WheelPointerEvent): boolean {
    if (!this.hitTest(event.position) || event.deltaY === 0) return false
    if (this._isDescriptionDividerPosition(event.position)) return false
    return this.scrollByWheel(event)
  }

  applyScroll(event: WheelPointerEvent): boolean {
    if (this._inDescriptionPanel(event.position)) {
      const scrollable = this._descriptionContentHeight > this._descriptionPanelHeight
      const before = this.descriptionScrollY
      this._descriptionScrollY.scrollBy(event.deltaY, {
        viewportSize: this._descriptionPanelHeight,
        contentSize: this._descriptionContentHeight,
      })
      if (this.descriptionScrollY === before) return scrollable
      this.markNeedsPaint()
      return true
    }
    const scrollable = this._contentHeight > this._viewHeight
    const before = this.scrollY
    this._revealSelectionOnLayout = false
    this._scrollY.scrollBy(event.deltaY, { viewportSize: this._viewHeight, contentSize: this._contentHeight })
    if (this.scrollY === before) return scrollable
    this._inlineEditing.refreshGeometry()
    this._popupEditors.syncGeometry()
    this.markNeedsPaint()
    return true
  }

  private _paintValueCell(
    context: PaintContext,
    dl: DrawList,
    row: PropertyGridRow | undefined,
    value: string,
    x: number,
    y: number,
    width: number,
    height: number,
    fontSize: number,
    fontFamily: string,
    selectionText?: PaintContext['theme']['textPrimary'],
  ): void {
    const theme = context.theme
    const editor = row?.editor ?? row?.kind
    if (this._inlineEditing.isEditingRow(row)) {
      this._inlineEditing.paint(context, dl, {
        x: x - 8,
        y,
        width: width + 16,
        height,
      })
      return
    }
    if (!this._inspector && row?.editable && height > 8) {
      const cellRadius = theme.contrastMode === 'high' ? 2 : theme.radius.sm
      dl.fillAndStrokeRect(
        x - 4,
        y + 4,
        Math.max(0, width - 12),
        Math.max(0, height - 8),
        theme.fieldBg,
        theme.borderSubtle,
        1,
        cellRadius,
        surfaceFinish(theme, 'inset') ?? { hairline: true },
      )
    }
    if (editor === 'boolean') {
      const state = readBooleanState(value)
      const checked = state === 'true'
      const mixed = state === 'mixed'
      const checkbox = deriveCheckboxStyle(theme)
      const boxSize = Math.max(0, Math.min(checkbox.compactBoxSize, width, height))
      if (boxSize <= 0) return
      const boxY = y + (height - boxSize) / 2
      const boxBg = checked ? checkbox.checkedBoxBg.normalBg : checkbox.boxBg.normalBg
      const boxBorder = !checked || theme.contrastMode === 'high' ? checkbox.boxBorder.normalBg : undefined
      paintCheckboxBox(
        dl,
        { x, y: boxY, width: boxSize, height: boxSize },
        { background: boxBg, border: boxBorder, borderWidth: 1, borderRadius: checkbox.borderRadius },
        { inCell: true, checkedProgress: checked ? 1 : 0, ...deriveComponentPolicy(theme).controlSurface },
      )
      if (checked) {
        const iconSize = Math.max(0, boxSize - 2)
        paintIconGlyph(context, {
          name: 'check',
          x: x + (boxSize - iconSize) / 2,
          y: boxY + (boxSize - iconSize) / 2,
          size: iconSize,
          color: theme.textOnAccent,
        })
      }
      if (mixed && boxSize > 6) dl.fillRect(x + 3, boxY + boxSize / 2 - 1, boxSize - 6, 2, theme.accentPrimary, 1)
      if (!this._inspector && row?.valuePresentation !== 'compact') dl.fillText(state, x + boxSize + 7, y + height / 2, theme.textPrimary, fontSize, fontFamily)
      return
    }
    const swatch = parseHexColor(value)
    const side = Math.max(0, Math.min(this._inspector ? fontSize + 1 : 13, width, height - 6))
    const textX = swatch ? x + side + 7 : x
    const swatchHeight = this._inspector ? side : Math.max(0, height - 14)
    if (swatch && side > 0 && swatchHeight > 0) {
      dl.fillAndStrokeRect(x, y + (height - swatchHeight) / 2, side, swatchHeight, swatch, theme.borderControl, 1, Math.min(3, side / 2))
    }
    const display = propertyGridDisplayValue(row, value)
    const textColor = row?.status === 'error'
      ? deriveSemanticTextStyle(theme).danger
      : row?.status === 'warning'
        ? deriveSemanticTextStyle(theme).warning
        : selectionText ?? theme.textPrimary
    dl.fillText(
      fitText(display, Math.max(0, width - (textX - x) - 16), fontSize, fontFamily),
      textX,
      y + height / 2,
      textColor,
      fontSize,
      fontFamily,
    )
  }

  private _paintDescriptionPanel(
    context: PaintContext,
    dl: DrawList,
    theme: PaintContext['theme'],
    offset: Offset,
    scrollbarStyle: ReturnType<typeof deriveScrollbarStyle>,
  ): void {
    const dividerY = offset.y + this._viewHeight + PROPERTY_GRID_DESCRIPTION_DIVIDER_HEIGHT / 2
    const dividerColor = this._descriptionDividerDragging
      ? theme.accentPrimary
      : this._descriptionDividerHovered
        ? theme.borderControlHover
        : theme.borderSubtle
    dl.line(offset.x, dividerY, offset.x + this.size.width, dividerY, dividerColor, this._descriptionDividerDragging ? 2 : 1)

    const panelTop = offset.y + this._viewHeight + PROPERTY_GRID_DESCRIPTION_DIVIDER_HEIGHT
    dl.fillRect(offset.x, panelTop, this.size.width, this._descriptionPanelHeight, this._inspector ? theme.surfaceDataHeader : theme.surfacePanel)
    const showScrollbar = this._descriptionContentHeight > this._descriptionPanelHeight
    const scrollbarWidth = showScrollbar ? scrollbarStyle.gutterSize : 0
    const textWidth = Math.max(0, this.size.width - PROPERTY_GRID_DESCRIPTION_PADDING * 2 - scrollbarWidth)
    const layout = this._descriptionLayout(textWidth)
    const row = this.selectedRow
    let y = panelTop + PROPERTY_GRID_DESCRIPTION_PADDING - this.descriptionScrollY

    dl.pushClip(offset.x, panelTop, Math.max(0, this.size.width - scrollbarWidth), this._descriptionPanelHeight)
    const descriptionInset = this._inspector ? this._fontSize + 7 : 0
    if (this._inspector) paintIconGlyph(context, {
      name: 'info', x: offset.x + PROPERTY_GRID_DESCRIPTION_PADDING, y: y + (layout.lineHeight - this._fontSize) / 2,
      size: this._fontSize, color: theme.textSecondary,
    })
    for (const line of layout.titleLines) {
      dl.fillText(
        line,
        offset.x + PROPERTY_GRID_DESCRIPTION_PADDING + descriptionInset,
        y + layout.lineHeight / 2,
        this._inspector ? theme.textPrimary : theme.textAccent,
        this._fontSize,
        this._fontFamily,
        'left',
        'middle',
        600,
      )
      y += layout.lineHeight
    }
    y += PROPERTY_GRID_DESCRIPTION_GAP
    for (const line of layout.descriptionLines) {
      dl.fillText(
        line,
        offset.x + PROPERTY_GRID_DESCRIPTION_PADDING + descriptionInset,
        y + layout.lineHeight / 2,
        theme.textSecondary,
        this._fontSize,
        this._fontFamily,
      )
      y += layout.lineHeight
    }
    if (layout.errorLines.length > 0) {
      y += PROPERTY_GRID_DESCRIPTION_GAP
      const errorColor = deriveSemanticTextStyle(theme)[row?.status === 'warning' ? 'warning' : 'danger']
      for (const line of layout.errorLines) {
        dl.fillText(
          line,
          offset.x + PROPERTY_GRID_DESCRIPTION_PADDING + descriptionInset,
          y + layout.lineHeight / 2,
          errorColor,
          this._fontSize,
          this._fontFamily,
        )
        y += layout.lineHeight
      }
    }
    dl.popClip()

    if (showScrollbar) {
      paintVBar({
        dl,
        style: scrollbarStyle,
        trackX: offset.x + this.size.width - scrollbarStyle.gutterSize,
        trackY: panelTop,
        trackW: scrollbarStyle.gutterSize,
        trackH: this._descriptionPanelHeight,
        viewSize: this._descriptionPanelHeight,
        contentSize: this._descriptionContentHeight,
        scrollOffset: this.descriptionScrollY,
        state: this._descriptionVScrollbar,
      })
    }
  }

  private _descriptionLayout(textWidth: number): PropertyGridDescriptionLayout {
    const row = this.selectedRow
    const title = row ? row.label ?? row.name : '属性说明'
    const description = row?.description?.trim() || this._descriptionEmptyText
    const errorText = row?.errorText?.trim() ?? ''
    const lineHeight = Math.ceil(TextMeasurer.lineHeight(this._fontSize)) + 2
    if (this._inspector) textWidth = Math.max(0, textWidth - this._fontSize - 7)
    const titleLines = wrapPropertyGridText(title, textWidth, this._fontSize, this._fontFamily)
    const descriptionLines = wrapPropertyGridText(description, textWidth, this._fontSize, this._fontFamily)
    const errorLines = errorText
      ? wrapPropertyGridText(errorText, textWidth, this._fontSize, this._fontFamily)
      : []
    const contentHeight = PROPERTY_GRID_DESCRIPTION_PADDING * 2
      + Math.max(1, titleLines.length) * lineHeight
      + PROPERTY_GRID_DESCRIPTION_GAP
      + Math.max(1, descriptionLines.length) * lineHeight
      + (errorLines.length > 0 ? PROPERTY_GRID_DESCRIPTION_GAP + errorLines.length * lineHeight : 0)
    return { titleLines, descriptionLines, errorLines, lineHeight, contentHeight }
  }

  private _measureDescriptionContentHeight(textWidth: number): number {
    return this._descriptionLayout(textWidth).contentHeight
  }

  private _resolveDescriptionLayout(desiredHeight: number): void {
    if (!this._showDescriptionPanel) {
      this._descriptionPanelHeight = 0
      this._descriptionContentHeight = 0
      this._resetDescriptionScroll()
      return
    }
    const scrollbarWidth = deriveScrollbarStyle(this.currentTheme).gutterSize
    const fullTextWidth = Math.max(0, this.size.width - PROPERTY_GRID_DESCRIPTION_PADDING * 2)
    const maximumPanelHeight = this._maximumDescriptionPanelHeight()
    let contentHeight = this._measureDescriptionContentHeight(fullTextWidth)
    let panelHeight = this._clampDescriptionPanelHeight(this._descriptionHeightOverride ?? Math.max(desiredHeight, contentHeight))
    if (contentHeight > panelHeight) {
      contentHeight = this._measureDescriptionContentHeight(Math.max(0, fullTextWidth - scrollbarWidth))
      if (this._descriptionHeightOverride === undefined) panelHeight = Math.min(contentHeight, maximumPanelHeight)
    }
    this._descriptionPanelHeight = panelHeight
    this._descriptionContentHeight = contentHeight
    this._clampDescriptionScroll()
  }

  private _maximumDescriptionPanelHeight(): number {
    const minimumRowsHeight = Math.min(PROPERTY_GRID_MIN_ROWS_VIEW_HEIGHT, this._contentHeight)
    return Math.max(0, this.size.height - PROPERTY_GRID_DESCRIPTION_DIVIDER_HEIGHT - minimumRowsHeight)
  }

  private _clampDescriptionPanelHeight(height: number): number {
    const maximum = this._maximumDescriptionPanelHeight()
    const minimum = Math.min(36, maximum)
    return Math.max(minimum, Math.min(maximum, Number.isFinite(height) ? height : minimum))
  }

  private _resetDescriptionScroll(): void {
    this._descriptionScrollY.setOffset(0, { viewportSize: 0, contentSize: 0 })
  }

  private _clampDescriptionScroll(): void {
    this._descriptionScrollY.setOffset(this.descriptionScrollY, {
      viewportSize: this._descriptionPanelHeight,
      contentSize: this._descriptionContentHeight,
    })
  }

  private _activateInteractiveRow(row: PropertyGridRow): boolean {
    if (!row.editable) return false
    const editor = row.editor ?? row.kind
    if (editor === 'boolean') {
      const next = readBooleanState(row.value) !== 'true'
      return this._commitRowValue(row, next, { displayValue: next })
    }
    if (editor !== 'enum' || !row.enumItems?.length) return false
    const currentIndex = row.enumItems.findIndex(item => String(item.value) === row.value)
    const next = row.enumItems[(currentIndex + 1 + row.enumItems.length) % row.enumItems.length]!
    return this._commitRowValue(row, next.value, { displayValue: next.value })
  }

  private _shouldRequestPopupEdit(row: PropertyGridRow): boolean {
    if (!this._canRequestEdit(row)) return false
    const editor = row.editor ?? row.kind
    return editor === 'enum' || editor === 'color' || editor === 'date'
  }

  private _shouldRequestValueEdit(row: PropertyGridRow): boolean {
    if (!this._canRequestEdit(row)) return false
    const editor = row.editor ?? row.kind
    return editor !== 'boolean'
  }

  private _editRow(row: PropertyGridRow): boolean {
    if (!row.editable) return false
    if (this._shouldRequestPopupEdit(row) || this._shouldRequestValueEdit(row)) {
      return this._requestEdit(row)
    }
    return this._activateInteractiveRow(row)
  }

  private _requestEdit(row: PropertyGridRow, options: {
    selectAll?: boolean
    pointerX?: number
    selectWord?: boolean
  } = {}): boolean {
    if (!row.editable) return false
    const context = this._createEditContext(row)
    const editor = context.editor
    const handler = editor ? this._editorHandlers[editor] : undefined
    if (handler && handler(context) !== false) return true
    const defaultHandler = defaultPropertyGridEditorHandler(editor)
    if (defaultHandler && defaultHandler(context) !== false) return true
    if (this._onEditRequested && this._onEditRequested(row, context) !== false) return true
    return this._openBuiltInEditor(row, options)
  }

  private _canRequestEdit(row: PropertyGridRow): boolean {
    if (!row.editable) return false
    const editor = row.editor ?? row.kind
    return !!(
      this._onEditRequested ||
      (editor && (
        this._editorHandlers[editor] ||
        defaultPropertyGridEditorHandler(editor) ||
        isBuiltInPropertyGridEditor(editor)
      ))
    )
  }

  private _openBuiltInEditor(row: PropertyGridRow, options: {
    selectAll?: boolean
    pointerX?: number
    selectWord?: boolean
  }): boolean {
    const editor = row.editor ?? row.kind
    if (editor === 'boolean') return this._activateInteractiveRow(row)
    const rowKey = this._keyForRow(row)
    if (!rowKey) return false
    if (editor === 'enum' || editor === 'color' || editor === 'date') {
      if (!this._inlineEditing.commitEdit()) return false
      return this._popupEditors.beginEdit(rowKey, row)
    }
    if (editor !== 'text' && editor !== 'number') return false
    this._popupEditors.cancelEdit()
    return this._inlineEditing.beginEdit({
      rowKey,
      row,
      selectAll: options.selectAll,
      pointerX: options.pointerX,
      selectWord: options.selectWord,
    })
  }

  private _createEditContext(row: PropertyGridRow): PropertyGridEditContext {
    return {
      grid: this,
      row,
      editor: row.editor ?? row.kind,
      commit: (nextValue, options) => this._commitRowValue(row, nextValue, options),
      updateDisplayValue: value => this._updateRowValue(row, value),
      setError: message => {
        this._onEditError?.(row, message)
      },
    }
  }

  private _selectRow(row: PropertyGridRow | undefined): boolean {
    const key = row ? this._keyForRow(row) : undefined
    if (this._selectedRowId === key) return false
    this._selectedRowId = key
    this._revealSelectionOnLayout = !!key
    this._onSelectedRowChange?.(row)
    if (key) this._scrollRowIntoView(key)
    this._resetDescriptionScroll()
    this.markNeedsLayout()
    return true
  }

  private _moveSelection(direction: 1 | -1): boolean {
    const rows = this._propertyPaintRows()
    if (rows.length === 0) return false
    let index = this._selectedRowId ? rows.findIndex(row => row.key === this._selectedRowId) : -1
    index = index < 0
      ? direction > 0 ? 0 : rows.length - 1
      : Math.min(rows.length - 1, Math.max(0, index + direction))
    const row = rows[index]?.row
    return row ? this._selectRow(row) : false
  }

  private _moveEditSelectionFrom(rowKey: string, direction: 1 | -1): void {
    const rows = this._propertyPaintRows()
    const start = rows.findIndex(row => row.key === rowKey)
    if (start < 0) return
    for (let index = start + direction; index >= 0 && index < rows.length; index += direction) {
      const candidate = rows[index]
      const row = candidate?.row
      if (!candidate?.key || !row?.editable || !this._canRequestEdit(row)) continue
      this._selectRow(row)
      if ((row.editor ?? row.kind) !== 'boolean') this._requestEdit(row, { selectAll: true })
      return
    }
  }

  private _scrollRowIntoView(key: string): void {
    const index = this._rowIndexForKey(key)
    if (index < 0) return
    const rect = this._rowRectAtIndex(index, 'row')
    if (!rect) return
    if (rect.y < this.globalOffset.y) {
      this.scrollY += rect.y - this.globalOffset.y
    } else if (rect.y + rect.height > this.globalOffset.y + this._viewHeight) {
      this.scrollY += rect.y + rect.height - (this.globalOffset.y + this._viewHeight)
    }
  }

  private _updateRowValue(row: PropertyGridRow, value: unknown): boolean {
    const index = this._rows.indexOf(row)
    if (index < 0) return false
    const nextRow = {
      ...row,
      value: formatPropertyValue(value),
      displayValue: undefined,
    }
    this._rows = [
      ...this._rows.slice(0, index),
      nextRow,
      ...this._rows.slice(index + 1),
    ]
    const selectedKey = this._selectedRowId
    this._rebuildPaintRows()
    this._inlineEditing.syncRows()
    this._popupEditors.syncRows()
    if (selectedKey && this._rowByKey(selectedKey)) this._selectedRowId = selectedKey
    this.markNeedsLayout()
    this.markNeedsPaint()
    return true
  }

  private _commitRowValue(
    row: PropertyGridRow,
    nextValue: unknown,
    options: PropertyGridValueCommitOptions = {},
  ): boolean {
    if (!row.editable) return false
    const commit = options.onCommit ?? this._onValueCommit
    if (commit && commit(row, nextValue) === false) return false
    if (this._updateRowValue(row, options.displayValue ?? nextValue)) return true
    return true
  }

  private _isValueCellPosition(position: Offset): boolean {
    if (position.y > this.globalOffset.y + this._viewHeight) return false
    const contentWidth = this._contentWidth()
    const nameWidth = this._resolvedNameColumnWidth(contentWidth)
    return position.x >= this.globalOffset.x + nameWidth
  }

  private _isValueRectVisible(rect: Rect): boolean {
    const left = this.globalOffset.x
    const top = this.globalOffset.y
    const right = left + this._contentWidth()
    const bottom = top + this._viewHeight
    return rect.width > 0 && rect.height > 0 &&
      rect.x < right && rect.x + rect.width > left &&
      rect.y < bottom && rect.y + rect.height > top
  }

  private _syncOverflowTooltip(index: number, position: Offset): void {
    const paintRow = index >= 0 ? this._paintRows[index] : undefined
    const row = paintRow?.row
    if (!row) {
      this.tooltip = ''
      return
    }
    const contentWidth = this._contentWidth()
    const nameWidth = this._resolvedNameColumnWidth(contentWidth)
    const inNameCell = position.x < this.globalOffset.x + nameWidth
    if (inNameCell) {
      const label = row.label ?? row.name
      const reset = this._resetValue(row) !== undefined
      const style = derivePropertyGridStyle(this.currentTheme)
      if (reset && this._resetHover === row) {
        this.tooltip = '恢复默认值'
        return
      }
      this.tooltip = this._textOverflows(label, Math.max(0, nameWidth - this._nameInset(paintRow) - (reset ? style.resetOffset + style.resetSize / 2 + 3 : 4))) ? label : ''
      return
    }
    const display = propertyGridDisplayValue(row, paintRow.value)
    const editor = row.editor ?? row.kind
    const leadingWidth = editor === 'boolean' ? 19 : parseHexColor(row.value) ? 20 : 0
    const valueWidth = Math.max(0, contentWidth - nameWidth - 16)
    const availableWidth = Math.max(0, valueWidth - leadingWidth - 16)
    this.tooltip = this._textOverflows(display, availableWidth) ? display : ''
  }

  private _textOverflows(text: string, availableWidth: number): boolean {
    return !!text && TextMeasurer.measureWidth(text, this._fontSize, this._fontFamily) > availableWidth
  }

  private _isColumnDividerPosition(position: Offset): boolean {
    if (this._paintRows.length === 0 || !this.hitTest(position) || this._inScrollbar(position)) return false
    if (position.y > this.globalOffset.y + this._viewHeight) return false
    if (this._inspector && this._paintRows[this._paintRowIndexAt(position.y)]?.type === 'group') return false
    const dividerX = this.globalOffset.x + this._resolvedNameColumnWidth()
    return Math.abs(position.x - dividerX) <= PROPERTY_GRID_COLUMN_DIVIDER_HIT_WIDTH / 2
  }

  private _isDescriptionDividerPosition(position: Offset): boolean {
    if (!this._showDescriptionPanel || !this.hitTest(position)) return false
    const dividerY = this.globalOffset.y + this._viewHeight + PROPERTY_GRID_DESCRIPTION_DIVIDER_HEIGHT / 2
    return Math.abs(position.y - dividerY) <= PROPERTY_GRID_DESCRIPTION_DIVIDER_HIT_HEIGHT / 2
  }

  private _inDescriptionPanel(position: Offset): boolean {
    if (!this._showDescriptionPanel || !this.hitTest(position)) return false
    const top = this.globalOffset.y + this._viewHeight + PROPERTY_GRID_DESCRIPTION_DIVIDER_HEIGHT
    return position.y >= top && position.y <= top + this._descriptionPanelHeight
  }

  private _descriptionScrollbarGeometry(): ScrollbarGeometry {
    const style = deriveScrollbarStyle(this.currentTheme)
    const g = this.globalOffset
    const top = g.y + this._viewHeight + PROPERTY_GRID_DESCRIPTION_DIVIDER_HEIGHT
    return resolveScrollbarGeometryForState({
      axis: 'vertical',
      trackRect: { x: g.x + this.size.width - style.gutterSize, y: top, width: style.gutterSize, height: this._descriptionPanelHeight },
      viewportSize: this._descriptionPanelHeight,
      contentSize: this._descriptionContentHeight,
      scrollOffset: this.descriptionScrollY,
      style,
      state: this._descriptionVScrollbar,
    })
  }

  private _resolvedNameColumnWidth(contentWidth = this._contentWidth()): number {
    return this._clampNameColumnWidth(this._autoColumn ? Math.round(contentWidth * derivePropertyGridStyle(this.currentTheme).nameColumnRatio) : this._nameColumnWidth, contentWidth)
  }

  private _clampNameColumnWidth(width: number, contentWidth: number): number {
    const maxWidth = Math.max(0, contentWidth - PROPERTY_GRID_MIN_VALUE_COLUMN_WIDTH)
    const minWidth = Math.min(PROPERTY_GRID_MIN_NAME_COLUMN_WIDTH, maxWidth)
    return Math.max(minWidth, Math.min(maxWidth, width))
  }

  private _keyForRow(row: PropertyGridRow): string | undefined {
    return this._paintRows.find(paintRow => paintRow.row === row)?.key
  }

  private _rowByKey(key: string): PropertyGridRow | undefined {
    return this._paintRows[this._rowIndexForKey(key)]?.row
  }

  private _rowIndexForKey(key: string): number {
    return this._rowIndices.get(key) ?? -1
  }

  private _propertyPaintRows(): PaintRow[] {
    return this._paintRows.filter(row => !!row.row)
  }

  private _rowRect(group: string, name: string, cell: 'row' | 'value'): Rect | undefined {
    const index = this._paintRows.findIndex(paintRow => paintRow.row?.group === group && paintRow.row.name === name)
    return index >= 0 ? this._rowRectAtIndex(index, cell) : undefined
  }

  private _rowRectByKey(key: string, cell: 'row' | 'value'): Rect | undefined {
    const index = this._rowIndexForKey(key)
    return index >= 0 ? this._rowRectAtIndex(index, cell) : undefined
  }

  private _rowRectAtIndex(index: number, cell: 'row' | 'value'): Rect | undefined {
    const row = this._paintRows[index]
    if (!row) return
    const contentWidth = this._contentWidth()
    const inset = cell === 'value' ? this._resolvedNameColumnWidth(contentWidth) : 0
    const origin = this.globalOffset
    return {
      x: origin.x + inset,
      y: origin.y + (this._rowStarts[index]! - this.scrollY),
      width: Math.max(0, contentWidth - inset),
      height: row.type === 'group' ? this._groupHeight : this._rowHeight,
    }
  }

  [GET_POPUP_ANCHOR_RECT](anchor?: PropertyGridRowAnchor): Rect {
    if (anchor) {
      const rect = anchor.id
        ? this._rowRectByKey(anchor.id, anchor.cell ?? 'row')
        : this._rowRect(anchor.group, anchor.name, anchor.cell ?? 'row')
      if (rect) return rect
    }
    return { x: this.globalOffset.x, y: this.globalOffset.y, width: this.size.width, height: this.size.height }
  }

  setView(query: string, alphabetical: boolean): boolean {
    if (!this._finishViewEdit()) return false
    this._query = query.trim().toLowerCase()
    this._alphabetical = alphabetical
    this._refreshView()
    return true
  }

  private _finishViewEdit(): boolean {
    if (this._inlineEditing.isEditing && !this.commitEdit({ restoreFocus: false })) return false
    this._popupEditors.cancelEdit()
    return true
  }

  private _refreshView(): void {
    this._hoveredIndex = -1
    this._resetHover = undefined
    this._stepHover = null
    this.tooltip = ''
    this._rebuildPaintRows()
    if (this._selectedRowId && !this._rowByKey(this._selectedRowId)) this._selectRow(undefined)
    this._resetDescriptionScroll()
    this.scrollY = 0
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  private _rebuildPaintRows(): void {
    const paintRows: PaintRow[] = []
    const keyCounts = new Map<string, number>()
    const parents = new Set(this._rows.flatMap(row => row.parentId === undefined ? [] : [row.parentId]))
    const openDepths = new Map<string, number>()
    let activeGroup = ''
    const flat = this._alphabetical || !!this._query
    const summaries = new Map<string, string[]>()
    if (this._inspector) {
      const previewIds = new Set(this._rows.filter(row => row.previewChildren).map(row => row.id))
      for (const child of this._rows) {
        if (!child.parentId || !previewIds.has(child.parentId)) continue
        const values = summaries.get(child.parentId) ?? []
        values.push((child.label ?? child.name) + '  ' + child.value)
        summaries.set(child.parentId, values)
      }
    }
    const keyed = this._rows.map(row => {
      const base = row.id ?? row.propPath ?? row.group + '\u0000' + row.name
      const count = keyCounts.get(base) ?? 0
      keyCounts.set(base, count + 1)
      return { row, key: count ? base + '\u0000' + count : base }
    })
    if (this._alphabetical) keyed.sort((a, b) => (a.row.label ?? a.row.name).localeCompare(b.row.label ?? b.row.name, 'zh-CN'))
    for (const { row, key } of keyed) {
      if (this._query && ![row.name, row.label, row.groupLabel, row.group, row.propPath].some(text => text?.toLowerCase().includes(this._query))) continue
      const parentDepth = flat || row.parentId === undefined ? -1 : openDepths.get(row.parentId)
      if (parentDepth === undefined) continue
      const depth = parentDepth + 1
      const group = this._groupByLabel ? row.groupLabel ?? row.group : row.group
      if (!this._alphabetical && group !== activeGroup) {
        activeGroup = group
        paintRows.push({ type: 'group', group: row.groupLabel ?? activeGroup, name: group, expanded: !!this._query || !this._collapsedGroups.has(group) })
      }
      if (this._inspector && !flat && this._collapsedGroups.has(group)) continue
      const expanded = !flat && row.id !== undefined && parents.has(row.id) ? this._expandedRows.has(row.id) : undefined
      if (expanded && row.id !== undefined) openDepths.set(row.id, depth)
      paintRows.push({
        type: 'property',
        group: row.group,
        key,
        name: row.name,
        preview: row.id && !flat ? summaries.get(row.id) : undefined,
        value: row.value || (row.id && summaries.get(row.id)?.join('      ')) || '',
        row,
        depth,
        expanded,
      })
    }
    this._paintRows = paintRows
    this._rowIndices.clear()
    for (let i = 0; i < paintRows.length; i++) {
      const key = paintRows[i]!.key
      if (key !== undefined && !this._rowIndices.has(key)) this._rowIndices.set(key, i)
    }
    this._indexOffsets()
  }

  private _indexOffsets(): void {
    const count = this._paintRows.length
    if (this._rowStarts.length !== count + 1) this._rowStarts = new Float64Array(count + 1)
    for (let i = 0; i < count; i++) {
      this._rowStarts[i + 1] = this._rowStarts[i]! + (this._paintRows[i]!.type === 'group' ? this._groupHeight : this._rowHeight)
    }
  }

  private _nameInset(row: PaintRow): number {
    const style = derivePropertyGridStyle(this.currentTheme)
    return (this._inspector ? style.nameInset : 8) + (row.depth ?? 0) * (this._inspector ? style.indent : 14)
      + (row.expanded === undefined ? 0 : 16)
  }

  private _setRowExpanded(row: PaintRow, expanded: boolean): void {
    const id = row.row?.id
    if (id === undefined || row.expanded === expanded) return
    if (this._inspector) this._motion.expand('row:' + row.key, this.currentTheme)
    if (expanded) this._expandedRows.add(id)
    else this._expandedRows.delete(id)
    this._rebuildPaintRows()
    this._hoveredIndex = -1
    this.tooltip = ''
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  private _paintRowIndexAt(globalY: number): number {
    if (globalY < this.globalOffset.y || globalY > this.globalOffset.y + this._viewHeight) return -1
    const index = indexAtOffset(this._rowStarts, globalY - this.globalOffset.y + this.scrollY)
    return index < this._paintRows.length ? index : -1
  }

  private _clampScroll(): void {
    this._scrollY.setOffset(this.scrollY, { viewportSize: this._viewHeight, contentSize: this._contentHeight })
  }

  private _contentWidth(style = deriveScrollbarStyle(this.currentTheme)): number {
    return Math.max(0, this.size.width - (this._showVBar ? style.gutterSize : 0))
  }

  private _inScrollbar(point: Offset): boolean {
    return hitTestScrollbarGeometry(point, this._scrollbarGeometry())
  }

  private _scrollbarGeometry(): ScrollbarGeometry {
    const style = deriveScrollbarStyle(this.currentTheme)
    const g = this.globalOffset
    return resolveScrollbarGeometryForState({
      axis: 'vertical',
      trackRect: { x: g.x + this.size.width - style.gutterSize, y: g.y, width: style.gutterSize, height: this._viewHeight },
      viewportSize: this._viewHeight,
      contentSize: this._contentHeight,
      scrollOffset: this.scrollY,
      style,
      state: this._vScrollbar,
    })
  }

  private get _showVBar(): boolean {
    return this._contentHeight > this._viewHeight
  }

  private get _viewHeight(): number {
    if (!this._showDescriptionPanel) return this.size.height
    return Math.max(0, this.size.height - PROPERTY_GRID_DESCRIPTION_DIVIDER_HEIGHT - this._descriptionPanelHeight)
  }
}

function wrapPropertyGridText(text: string, maxWidth: number, fontSize: number, fontFamily: string): string[] {
  const normalized = text.replace(/\r\n?/g, '\n')
  if (!normalized) return ['']
  if (!Number.isFinite(maxWidth) || maxWidth <= 0) return normalized.split('\n')
  const measure = (value: string) => TextMeasurer.measureWidth(value, fontSize, fontFamily)
  const lines: string[] = []
  for (const paragraph of normalized.split('\n')) {
    if (!paragraph) {
      lines.push('')
      continue
    }
    const tokens = paragraph.match(/\s+|[A-Za-z0-9_./:@#%+~-]+|./gu) ?? []
    let line = ''
    let pendingSpace = ''
    for (const token of tokens) {
      if (/^\s+$/.test(token)) {
        if (line) pendingSpace = ' '
        continue
      }
      const candidate = line ? `${line}${pendingSpace}${token}` : token
      pendingSpace = ''
      if (measure(candidate) <= maxWidth) {
        line = candidate
        continue
      }
      if (line) {
        lines.push(line)
        line = ''
      }
      if (measure(token) <= maxWidth) {
        line = token
        continue
      }
      let fragment = ''
      for (const char of token) {
        const next = fragment + char
        if (fragment && measure(next) > maxWidth) {
          lines.push(fragment)
          fragment = char
        } else {
          fragment = next
        }
      }
      line = fragment
    }
    lines.push(line)
  }
  return lines.length > 0 ? lines : ['']
}

function fitText(text: string, width: number, fontSize: number, fontFamily: string): string {
  return ellipsizeText(text, width, value => TextMeasurer.measureWidth(value, fontSize, fontFamily))
}

function editIndicatorIcon(row: PropertyGridRow): IconName {
  const editor = row.editor ?? row.kind ?? 'text'
  if (editor === 'boolean') return 'checkbox-checked'
  if (editor === 'enum') return 'chevron-down'
  return 'more-horizontal'
}

function defaultPropertyGridEditorHandler(editor: PropertyGridEditorKind | undefined): PropertyGridEditorHandler | undefined {
  if (editor === 'image-source') return openImageSourceFilePicker
  return undefined
}

function isBuiltInPropertyGridEditor(editor: PropertyGridEditorKind | undefined): boolean {
  return editor === 'text' || editor === 'number' || editor === 'boolean' ||
    editor === 'enum' || editor === 'color' || editor === 'date'
}

function openImageSourceFilePicker(context: PropertyGridEditContext): boolean {
  const files = applicationFiles(context.grid)
  if (!files.pickerAvailable) {
    context.setError(`${context.row.group}.${context.row.name} requires a file picker.`)
    return false
  }
  void withPickedFile(files, { accept: 'image/*' }, file => files.readDataUrl(file)).then(source => {
    if (source === undefined) return
    if (!isImageBase64DataUri(source)) {
      context.setError(`${context.row.group}.${context.row.name} must be a base64 image data URI.`)
      return
    }
    context.commit(source)
  }).catch(error => context.setError(error instanceof Error ? error.message : String(error)))
  return true
}


function formattedDisplayValue(row: PropertyGridRow | undefined, value: string): string {
  if (!row?.unit || value.trim().endsWith(row.unit)) return value
  if (!Number.isFinite(Number(value))) return value
  return `${value} ${row.unit}`
}

function enumDisplayValue(row: PropertyGridRow | undefined, value: string): string {
  const item = row?.enumItems?.find(option => String(option.value) === value)
  return item ? item.label : value
}

function propertyGridDisplayValue(row: PropertyGridRow | undefined, value = row?.value ?? ''): string {
  if (row?.displayValue !== undefined) return row.displayValue
  const editor = row?.editor ?? row?.kind
  if (editor === 'boolean') return readBooleanState(value)
  return editor === 'enum' ? enumDisplayValue(row, value) : formattedDisplayValue(row, value)
}

function readBooleanState(value: unknown): 'true' | 'false' | 'mixed' {
  if (value === 'mixed') return 'mixed'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  const text = String(value).trim().toLowerCase()
  if (text === 'mixed') return 'mixed'
  return text === 'true' || text === '1' || text === 'yes' || text === 'on' ? 'true' : 'false'
}
