import { paintFocusOutline } from '../rendering/focus_ring'
import { RenderScrollBox } from '../layout/render_scroll_box'
import { paintSelectionBand } from '../rendering/selection_painter'
import { isImeCompositionKey } from '../core/keyboard_event'
// Tree: 树形组件
// 支持展开/折叠、节点选中、缩进层级、虚拟滚动

import { intersectRectsOrNull, pointInRect } from '../core/geometry'
import { runCleanupSteps } from '../core/disposable'
import { type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import { hitTestScrollbarGeometry, paintHBar, paintVBar, resolveScrollbarViewport, resolveScrollbarGeometryForState, type ScrollbarGeometry, type ScrollbarViewportState } from '../rendering/scrollbar'
import { TextMeasurer } from '../core/text_measurer'
import {
  blendColor,
  deriveCheckboxStyle,
  deriveScrollbarStyle,
  deriveTreeStyle,
  resolveBgColor,
  resolveContrastText,
  resolveTextColor,
  type CheckboxStyleTokens,
  type InteractionStateFlags,
  type ScrollbarStyleTokens,
  type TreeLabelTokenKind,
  type TreeStyleTokens,
} from '../theme/component_styles'
import type { PaintContext } from '../rendering/paint_context'
import { RenderObject, constrainSize, type BoxConstraints, type LayoutContext, type Offset, type Rect } from '../core/render_object'
import { paintTreeFolder, paintTreeHierarchy, TreeMotion, treeNodeSlots, treeSelectionBounds } from './tree_surface'
import { deriveSelectionSurface } from '../theme/selection_style'
import { deriveComponentPolicy } from '../theme/component_policy'
import { type ResolvedTheme } from '../theme/theme'
import type { PointerEvent, WheelPointerEvent, InteractiveRenderObject } from '../gestures/recognizers'
import { isPrimaryPointerButton } from '../gestures/hit_test'
import { pointerKey } from '../gestures/pointer_identity'
import { ScrollbarAxisController } from '../gestures/scrollbar_interaction_controller'
import { calcFixedVirtualRange } from '../virtualization/fixed_virtual_range'
import { ScrollController } from '../virtualization/scroll_controller'
import { FocusManager, FocusRegistration } from '../core/focus_manager'
import type { Focusable } from '../core/focus_manager'
import type { CopyableSelection } from '../core/clipboard'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { isIconName, paintIconGlyph } from './icon'
import {
  paintSurfaceBackground,
  paintSurfaceBorder,
  pushSurfaceContentClip,
  type SurfaceAppearance,
  paintCheckboxBox,
} from './surface_appearance'

export type { TreeLabelTokenKind }

export interface TreeLabelToken {
  text: string
  kind: TreeLabelTokenKind
}

export interface TreeNode<T = any> {
  key: string
  label: string
  labelTokens?: readonly TreeLabelToken[]
  tooltip?: string
  /** Short mark drawn on a document icon in polished trees. */
  iconLabel?: string
  icon?: string          // 内置 IconName、emoji 或单字符图标
  selectable?: boolean
  checkable?: boolean
  data?: T
  children?: TreeNode<T>[]
}

export type TreeSelectionMode = 'single' | 'check'
export type TreeLineStyle = 'branch' | 'guide' | 'none'

export interface TreeCheckChange<T = any> {
  checkedKeys: string[]
  halfCheckedKeys: string[]
  checkedNodes: TreeNode<T>[]
  halfCheckedNodes: TreeNode<T>[]
  toggledNode: TreeNode<T>
}

export interface TreeContextMenuRequest<T = unknown> {
  node: TreeNode<T>
  position: Offset
  source: 'pointer' | 'keyboard'
}

export interface TreeVisibleNodeDebugTarget {
  key: string
  rect: Rect
}

export interface TreeViewDebugState {
  scrollX: number
  totalContentW: number
  viewportWidth: number
  viewportHeight: number
  showHBar: boolean
  showVBar: boolean
  scrollY: number
  focusedIndex: number
  hoveredKey: string
  totalContentH: number
  rowHeight: number
  indentWidth: number
  checkedKeys: string[]
  halfCheckedKeys: string[]
  visibleNodes: readonly TreeVisibleNodeDebugTarget[]
}

// 扁平化后的节点（用于虚拟滚动）
interface FlatNode<T> {
  node: TreeNode<T>
  depth: number
  hasChildren: boolean
  expanded: boolean
  isLast: boolean
  continuations: readonly boolean[]
  reserveIcon: boolean
}

interface TreeVisibleNodePaintSnapshot {
  globalOffset: Offset
  size: { width: number; height: number }
  scrollY: number
  scrollX: number
  fontRevision: number
  flatRevision: number
  theme: ResolvedTheme
}

export class RenderTreeView<T = any> extends RenderScrollBox implements InteractiveRenderObject, Focusable, CopyableSelection {
  readonly revealOnPointerFocus = false
  static override debugTypeName = 'RenderTreeView'
  private _lastLabelKey?: string
  checkOnClickNode: boolean
  expandOnClickNode?: boolean
  onSelect?: (node: TreeNode<T>) => void
  onExpand?: (node: TreeNode<T>, expanded: boolean) => void
  onActivate?: (node: TreeNode<T>) => void
  onCheck?: (payload: TreeCheckChange<T>) => void
  onContextMenuRequest?: (request: TreeContextMenuRequest<T>) => boolean | void

  private _roots: TreeNode<T>[]
  private _selectedKey = ''
  private readonly _selectOnContextMenu: boolean
  private _selectionMode: TreeSelectionMode
  private _checkedLeafKeys = new Set<string>()
  private _fullyCheckedKeys = new Set<string>()
  private _halfCheckedKeys = new Set<string>()
  private readonly _treeMotion = new TreeMotion(() => this.markNeedsPaint(), () => this.owner?.animationClock)
  private _expanded = new Set<string>()
  private _flatNodes: FlatNode<T>[] = []
  private _hoveredKey = ''
  private _scroll = new ScrollController()
  private _horizontalScroll = new ScrollController({ axis: 'x' })
  private _viewport: ScrollbarViewportState = { width: 0, height: 0, showHBar: false, showVBar: false }
  private _totalW = 0
  private _rowExtents: Array<{ left: number; right: number; textWidth: number }> = []
  private _widthRevision = -1
  private _fontRevision = -1
  private _widthTheme?: ResolvedTheme
  private _widthSelectionMode?: TreeSelectionMode
  private _focusedIndex = -1   // 键盘焦点行索引
  private readonly _focusMode: 'self' | 'owner'
  private _ownerNavigationActive = false
  private readonly _pickerRows: boolean
  private _pointerNavigation = false
  private _disposed = false
  private _ownerScrollRelease?: () => void
  private _focused = false
  private readonly _focusRegistration = new FocusRegistration(this, () => !this._disposed && !this.disabled && this.visible && this._focusMode !== 'owner')
  private _disabled: boolean
  private _appearance: SurfaceAppearance
  private _transparentBackground: boolean
  private _lineStyle?: TreeLineStyle
  private _roundedRows?: boolean
  private _rowHeight: number
  private readonly _hScrollbarController = new ScrollbarAxisController('horizontal')
  private readonly _hScrollbar = this._hScrollbarController.state
  private readonly _vScrollbarController = new ScrollbarAxisController('vertical')
  private readonly _vScrollbar = this._vScrollbarController.state
  private _indentWidth: number
  private _framePadding: number
  private _revealSelectedOnNextLayout = false
  private _suppressNextFocusReveal = false
  private _copyable: boolean
  private _copyText?: (node: TreeNode<T>) => string | null | undefined
  private _flatRevision = 0
  private _paintedVisibleNodes: TreeVisibleNodeDebugTarget[] = []
  private _visibleNodePaintSnapshot: TreeVisibleNodePaintSnapshot | null = null

  focusIn(): void {
    if (this._disposed || this.disabled || !this.visible || this._focusMode === 'owner') return
    this._focused = true
    if (this._flatNodes.length > 0) {
      const selectedIndex = this._selectedKey
        ? this._flatNodes.findIndex(flat => flat.node.key === this._selectedKey)
        : -1
      if (selectedIndex >= 0) this._focusedIndex = selectedIndex
      else if (this._selectionMode === 'check') {
        const checkedIndex = this._findCheckAnchorIndex()
        if (checkedIndex >= 0) this._focusedIndex = checkedIndex
        else if (this._focusedIndex < 0) this._focusedIndex = 0
      } else if (this._focusedIndex < 0) this._focusedIndex = 0
    }
    if (!this._suppressNextFocusReveal) this._scrollToFocused()
    this._suppressNextFocusReveal = false
    this.markNeedsPaint()
  }
  focusOut(): void { this._blur() }
  get isFocused(): boolean { return this._focused }

  constructor(opts: RenderBoxOptions & {
    roots: TreeNode<T>[]
    /** Owner mode keeps native and framework focus on an external input. */
    focusMode?: 'self' | 'owner'
    /** Popup rows group the expander, checkmark and text into one visual target. */
    pickerRows?: boolean
    selectOnContextMenu?: boolean
    checkOnClickNode?: boolean
    expandOnClickNode?: boolean
    selectionMode?: TreeSelectionMode
    checkedKeys?: readonly string[]
    defaultCheckedKeys?: readonly string[]
    defaultExpandedKeys?: string[]
    disabled?: boolean
    /** Controls whether the tree owns its outer frame. @default 'flush' */
    appearance?: SurfaceAppearance
    /** Omit panel background fill so a parent surface (such as a popup) shows through. */
    transparentBackground?: boolean
    /** Connector line style. Defaults to the theme's hierarchy policy. */
    lineStyle?: TreeLineStyle
    /** Use inset rounded row highlights (ideal for embedded dropdown trees). */
    roundedRows?: boolean
    onSelect?: (node: TreeNode<T>) => void
    onExpand?: (node: TreeNode<T>, expanded: boolean) => void
    onActivate?: (node: TreeNode<T>) => void
    onCheck?: (payload: TreeCheckChange<T>) => void
    onContextMenuRequest?: (request: TreeContextMenuRequest<T>) => boolean | void
    copyable?: boolean
    copyText?: (node: TreeNode<T>) => string | null | undefined
  }) {
    super(opts)
    this.checkOnClickNode = opts.checkOnClickNode ?? false
    this.expandOnClickNode = opts.expandOnClickNode
    this._roots = opts.roots
    this._focusMode = opts.focusMode ?? 'self'
    this._pickerRows = opts.pickerRows ?? false
    this._selectOnContextMenu = opts.selectOnContextMenu ?? true
    this._selectionMode = opts.selectionMode ?? 'single'
    this.onSelect = opts.onSelect
    this.onExpand = opts.onExpand
    this.onActivate = opts.onActivate
    this.onCheck = opts.onCheck
    this.onContextMenuRequest = opts.onContextMenuRequest
    const _defaultTreeStyle = deriveTreeStyle(ImGuiDarkTheme)
    this._rowHeight = _defaultTreeStyle.rowHeight
    this._indentWidth = _defaultTreeStyle.indentWidth
    this._framePadding = _defaultTreeStyle.paddingH
    this._disabled = opts.disabled ?? false
    this._appearance = opts.appearance ?? 'flush'
    this._transparentBackground = opts.transparentBackground ?? false
    this._lineStyle = opts.lineStyle
    this._roundedRows = opts.roundedRows
    this._copyable = opts.copyable ?? true
    this._copyText = opts.copyText

    for (const key of opts.defaultExpandedKeys ?? []) {
      this._expanded.add(key)
    }
    for (const key of opts.checkedKeys ?? opts.defaultCheckedKeys ?? []) {
      this._checkedLeafKeys.add(key)
    }
    this._buildFlatNodes()
    this._recomputeCheckState()
    this._focusRegistration.refresh()
  }

  get selectionMode(): TreeSelectionMode { return this._selectionMode }
  set selectionMode(mode: TreeSelectionMode) {
    if (mode === this._selectionMode) return
    this._selectionMode = mode
    this.markNeedsPaint()
  }

  get appearance(): SurfaceAppearance { return this._appearance }
  set appearance(value: SurfaceAppearance) {
    if (value === this._appearance) return
    this._appearance = value
    this.markNeedsPaint()
  }

  get roots(): TreeNode<T>[] { return this._roots }
  set roots(roots: TreeNode<T>[]) {
    if (roots === this._roots) {
      this._syncTreeState()
      this.markNeedsPaint()
      return
    }
    this._roots = roots
    this._syncTreeState()
    this.markNeedsPaint()
  }

  /** Replace leaves of a mounted node. The caller owns the tree's unique keys. */
  replaceLeafChildren(parent: TreeNode<T>, children: TreeNode<T>[]): void {
    const previous = parent.children ?? []
    if (this._selectionMode !== 'single' || this._checkedLeafKeys.size ||
      previous.some(node => node.children?.length) || children.some(node => node.children?.length)) {
      parent.children = children
      this._syncTreeState()
      this.markNeedsPaint()
      return
    }
    const index = this._flatNodes.findIndex(row => row.node === parent)
    const keys = new Set(children.map(node => node.key))
    const removed = (key: string) => !keys.has(key) && previous.some(node => node.key === key)
    if (removed(this._selectedKey)) this._selectedKey = ''
    if (removed(this._hoveredKey)) this._hoveredKey = ''
    parent.children = children
    if (index < 0) return
    const row = this._flatNodes[index]!
    const hadChildren = row.hasChildren
    const hasChildren = children.length > 0
    if (!row.expanded && hadChildren === hasChildren) return
    this._ensureViewport()
    const removedRows = row.expanded ? previous.length : 0
    const focused = this._flatNodes[this._focusedIndex]?.node.key
    const continuations = [...row.continuations, !row.isLast]
    const reserveIcon = children.some(child => !!child.icon)
    const rows = row.expanded ? children.map((node, i): FlatNode<T> => ({
      node, continuations, reserveIcon, depth: row.depth + 1, hasChildren: false, expanded: this._expanded.has(node.key), isLast: i === children.length - 1,
    })) : []
    // Avoid spreading arbitrary child counts into splice's argument list.
    this._flatNodes = this._flatNodes.slice(0, index + 1).concat(rows, this._flatNodes.slice(index + 1 + removedRows))
    row.hasChildren = hasChildren
    if (this._focusedIndex > index + removedRows) this._focusedIndex += rows.length - removedRows
    else if (this._focusedIndex > index) {
      const retained = rows.findIndex(child => child.node.key === focused)
      this._focusedIndex = index + retained + 1
    }
    const theme = this.currentTheme, style = this._treeTokens(theme)
    const extents = [row, ...rows].map(child => this._measureRowExtent(child, theme, style))
    this._rowExtents = this._rowExtents.slice(0, index).concat(extents, this._rowExtents.slice(index + 1 + removedRows))
    this._totalW = this._rowExtents.reduce((width, extent) => Math.max(width, extent.right), 0)
    this._widthRevision = ++this._flatRevision
    this._clearPaintedVisibleNodes()
    this.tooltip = undefined
    this._ensureViewport()
    this.markNeedsPaint()
  }

  get indentWidth(): number { return this._indentWidth }

  get expandedKeys(): string[] { return [...this._expanded] }
  set expandedKeys(keys: readonly string[]) {
    const nextExpanded = new Set(keys)
    const changed = nextExpanded.size !== this._expanded.size || [...nextExpanded].some(key => !this._expanded.has(key))
    if (!changed) return
    this._expanded = nextExpanded
    this._syncTreeState()
    this.markNeedsPaint()
  }

  get selectedKey(): string { return this._selectedKey }
  set selectedKey(key: string) {
    const nextKey = key && this._isSelectableKey(key) ? key : ''
    if (nextKey === this._selectedKey) return
    this._selectedKey = nextKey
    this._revealSelectedOnNextLayout = nextKey.length > 0
    this.markNeedsLayout()
  }

  get checkedKeys(): string[] { return [...this._checkedLeafKeys] }
  set checkedKeys(keys: readonly string[]) {
    const nextKeys = new Set(keys)
    const changed = nextKeys.size !== this._checkedLeafKeys.size || [...nextKeys].some(key => !this._checkedLeafKeys.has(key))
    if (!changed) return
    this._checkedLeafKeys = nextKeys
    this._recomputeCheckState()
    this.markNeedsPaint()
  }

  get halfCheckedKeys(): string[] { return [...this._halfCheckedKeys] }

  get disabled(): boolean { return this._disabled }
  set disabled(disabled: boolean) {
    if (this._disabled === disabled) return
    this._disabled = disabled
    this.owner?.invalidateCursor(this)
    this._clearPaintedVisibleNodes()
    if (disabled) this._clearInteractionState()
    this._focusRegistration.refresh()
    this.markNeedsPaint()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  getCopyText(): string | null {
    if (this.disabled || !this._copyable) return null
    const node = this._selectedNode() ?? this._flatNodes[this._focusedIndex]?.node ?? null
    if (!node) return null
    const text = this._copyText ? this._copyText(node) : node.label
    return text ?? null
  }

  nodeAtPosition(position: Offset): TreeNode<T> | null {
    return this._flatNodeAtPosition(position)?.node ?? null
  }

  onContextMenu(position: Offset): boolean {
    const callback = this.onContextMenuRequest
    if (!callback || this.disabled || !this.visible) return false
    const flat = this._flatNodeAtPosition(position)
    if (!flat) return false

    if (this._focusMode === 'owner') this._ownerNavigationActive = true
    else {
      this._focused = true
      if (FocusManager.instance.current !== this) this._suppressNextFocusReveal = true
      FocusManager.instance.setFocus(this)
      this._suppressNextFocusReveal = false
    }
    this._focusedIndex = this._flatNodes.indexOf(flat)

    if (this._selectOnContextMenu && flat.node.selectable !== false && this._selectedKey !== flat.node.key) {
      this._selectedKey = flat.node.key
      this._revealSelectedOnNextLayout = false
      this.onSelect?.(flat.node)
    }
    this.markNeedsPaint()
    const handled = callback({
      node: flat.node,
      position: { ...position },
      source: 'pointer',
    })
    return handled !== false
  }

  isExpandToggleAtPosition(position: Offset): boolean {
    const flat = this._flatNodeAtPosition(position)
    return !!flat?.hasChildren && this._isArrowClick(position.x, flat)
  }

  nodeRect(key: string): Rect | undefined {
    this._ensureViewport()
    const index = this._flatNodes.findIndex(flat => flat.node.key === key)
    if (index < 0) return undefined
    const y = this.globalOffset.y + index * this._rowHeight - this._scrollY
    const bottom = this.globalOffset.y + this._viewH
    if (y + this._rowHeight <= this.globalOffset.y || y >= bottom) return undefined
    return intersectRectsOrNull({ x: this.globalOffset.x, y, width: this._viewW, height: this._rowHeight },
      { x: this.globalOffset.x, y: this.globalOffset.y, width: this._viewW, height: this._viewH }) ?? undefined
  }
  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    this.size = constrainSize(constraints, {
      width: constraints.maxWidth === Infinity ? 240 : constraints.maxWidth,
      height: constraints.maxHeight === Infinity ? 300 : constraints.maxHeight,
    })
    if (context.pass === 'measure') return
    this._clearPaintedVisibleNodes()
    this._ensureViewport(context.theme)
    if (this._revealSelectedOnNextLayout) this.revealSelectedKey()
  }

  debugState(): TreeViewDebugState {
    this._ensureViewport()
    return {
      scrollX: this._scrollX,
      totalContentW: this._totalW,
      viewportWidth: this._viewW,
      viewportHeight: this._viewH,
      showHBar: this._viewport.showHBar,
      showVBar: this._viewport.showVBar,
      scrollY: this._scrollY,
      focusedIndex: this._focusedIndex,
      hoveredKey: this._hoveredKey,
      totalContentH: this._totalH,
      rowHeight: this._rowHeight,
      indentWidth: this.indentWidth,
      checkedKeys: [...this._checkedLeafKeys],
      halfCheckedKeys: [...this._halfCheckedKeys],
      visibleNodes: this._debugVisibleNodes(),
    }
  }

  private _buildFlatNodes(): void {
    const navigation = this.navigationKey
    this._flatRevision += 1
    this._clearPaintedVisibleNodes()
    this._flatNodes = []
    const visit = (nodes: TreeNode<T>[], depth: number, continuations: readonly boolean[] = []) => {
      const reserveIcon = nodes.some(node => !!node.icon)
      for (let index = 0; index < nodes.length; index += 1) {
        const node = nodes[index]!
        const hasChildren = !!(node.children && node.children.length > 0)
        const expanded = this._expanded.has(node.key)
        const isLast = index === nodes.length - 1
        this._flatNodes.push({ node, depth, hasChildren, expanded, isLast, continuations, reserveIcon })
        if (hasChildren && expanded) {
          visit(node.children!, depth + 1, [...continuations, !isLast])
        }
      }
    }
    visit(this._roots, 0)
    if (navigation !== null) {
      const index = this._flatNodes.findIndex(flat => flat.node.key === navigation)
      this._ownerNavigationActive = index >= 0
      if (index >= 0) this._focusedIndex = index
    }
  }

  private _debugVisibleNodes(): TreeVisibleNodeDebugTarget[] {
    const snapshot = this._visibleNodePaintSnapshot
    if (!snapshot || this.disabled || !this.visible) return []
    const globalOffset = this.globalOffset
    if (
      snapshot.globalOffset.x !== globalOffset.x ||
      snapshot.globalOffset.y !== globalOffset.y ||
      snapshot.size.width !== this.size.width ||
      snapshot.size.height !== this.size.height ||
      snapshot.scrollY !== this._scrollY ||
      snapshot.scrollX !== this._scrollX ||
      snapshot.fontRevision !== TextMeasurer.revision ||
      snapshot.flatRevision !== this._flatRevision ||
      snapshot.theme !== this.currentTheme
    ) return []
    return this._paintedVisibleNodes.map(target => ({
      key: target.key,
      rect: { ...target.rect },
    }))
  }

  private _clearPaintedVisibleNodes(): void {
    this._paintedVisibleNodes = []
    this._visibleNodePaintSnapshot = null
  }

  private _containsKey(key: string): boolean {
    if (!key) return false
    return this._flatNodes.some(flat => flat.node.key === key)
  }

  private _isSelectableKey(key: string): boolean {
    if (!key) return false
    const node = this._findNodeByKey(this._roots, key)
    return !!node && node.selectable !== false
  }

  private _isCheckableNode(node: TreeNode<T>): boolean {
    return node.checkable !== false
  }

  private _syncTreeState(): void {
    this._buildFlatNodes()
    this._recomputeCheckState()
    this._ensureViewport()
    if (this._focusedIndex >= this._flatNodes.length) this._focusedIndex = this._flatNodes.length - 1
    if (this._hoveredKey && !this._containsKey(this._hoveredKey)) this._hoveredKey = ''
    if (this._selectedKey) {
      const selected = this._findNodeByKey(this._roots, this._selectedKey)
      if (!selected || selected.selectable === false) this._selectedKey = ''
    }
  }

  private get _totalH(): number { return this._flatNodes.length * this._rowHeight }
  private get _viewH(): number { return this._viewport.height }
  private get _viewW(): number { return this._viewport.width }
  private get _scrollY(): number { return this._scroll.offset }
  private get _scrollX(): number { return this._horizontalScroll.offset }

  private _measureRowExtent(flat: FlatNode<T>, theme: ResolvedTheme, style: ReturnType<RenderTreeView<T>['_treeTokens']>) {
    const row = this._rowLayout(flat, 0, 0, theme)
    const textWidth = flat.node.labelTokens?.length
      ? flat.node.labelTokens.reduce((width, token) => width + TextMeasurer.measureWidth(token.text, style.fontSize, style.fontFamily), 0)
      : TextMeasurer.measureWidth(flat.node.label, style.fontSize, style.fontFamily, deriveComponentPolicy(theme).metrics.treeWeight === 600 ? 600 : undefined)
    const right = Math.max(row.textX + textWidth, flat.hasChildren ? row.arrowX + this.indentWidth / 2 : 0) + this._framePadding
    return { left: flat.depth * this.indentWidth + this._framePadding, right, textWidth }
  }

  private _ensureViewport(theme: ResolvedTheme = this.currentTheme): void {
    this._syncThemeMetrics(theme)
    if (this._widthRevision !== this._flatRevision || this._widthTheme !== theme ||
      this._fontRevision !== TextMeasurer.revision || this._widthSelectionMode !== this._selectionMode) {
      const style = this._treeTokens(theme)
      this._totalW = 0
      this._rowExtents = this._flatNodes.map(flat => {
        const extent = this._measureRowExtent(flat, theme, style)
        this._totalW = Math.max(this._totalW, extent.right)
        return extent
      })
      this._widthRevision = this._flatRevision
      this._widthTheme = theme
      this._fontRevision = TextMeasurer.revision
      this._widthSelectionMode = this._selectionMode
      this._clearPaintedVisibleNodes()
    }
    this._viewport = resolveScrollbarViewport({ outerWidth: this.size.width, outerHeight: this.size.height,
      contentWidth: this._totalW, contentHeight: this._totalH, scrollbarSize: this._scrollbarWidth(theme),
      allowHorizontal: true, allowVertical: true })
    this._scroll.setOffset(this._scrollY, { viewportSize: this._viewH, contentSize: this._totalH })
    this._horizontalScroll.setOffset(this._scrollX, { viewportSize: this._viewW, contentSize: this._totalW })
  }

  performPaint(context: PaintContext, offset: Offset): void {
    this._ensureViewport(context.theme)
    const dl = new DrawList(context)
    const { x, y } = offset
    const { width: w, height: h } = this.size
    const s = this._treeTokens(context.theme)
    const sb = this._scrollbarTokens(context.theme)
    const policy = deriveComponentPolicy(context.theme)
    const treeStyle = policy.tree
    const divider = treeStyle.rowDivider === 'auto'
      ? (this._pickerRows || this._selectionMode === 'check' ? 'hierarchical' : 'none')
      : treeStyle.rowDivider
    const contentW = this._viewW
    const frame = { x, y, width: w, height: h }
    const backing = this._transparentBackground ? context.surface.background : s.panelBg
    const frameStyle = {
      background: s.panelBg,
      border: s.panelBorder,
      borderRadius: s.borderRadius,
    }
    const paintedVisibleNodes: TreeVisibleNodeDebugTarget[] = []
    const contentRect: Rect = { x, y, width: contentW, height: this._viewH }

    if (!this._transparentBackground) {
      paintSurfaceBackground(dl, frame, this._appearance, frameStyle)
    }
    pushSurfaceContentClip(dl, frame, this._appearance, frameStyle.borderRadius)
    dl.pushClip(x, y, contentW, this._viewH)

    const virtualRange = calcFixedVirtualRange({
      itemCount: this._flatNodes.length,
      itemSize: this._rowHeight,
      viewportSize: this._viewH,
      scrollOffset: this._scrollY,
      overscan: 1,
    })
    this._scroll.setOffset(virtualRange.scrollOffset, { viewportSize: this._viewH, contentSize: this._totalH })

    if (virtualRange.startIndex >= 0) {
      for (let i = virtualRange.startIndex; i <= virtualRange.endIndex; i++) {
        const flat = this._flatNodes[i]!
        const rowY = y + i * this._rowHeight - this._scrollY

        const previous = this._flatNodes[i - 1]
        if (divider !== 'none' && previous && rowY > y && rowY < y + this._viewH) {
          const inset = divider === 'full' ? 0 : this._framePadding
          const depth = divider === 'hierarchical' ? Math.min(previous.depth, flat.depth) : 0
          const from = x + inset + Math.max(0, depth * this.indentWidth - this._scrollX)
          const to = x + contentW - inset
          if (to > from) dl.line(from, rowY, to, rowY, s.rowDivider)
        }

        // 行背景
        const isSelected = flat.node.key === this._selectedKey
        const isHovered = !this.disabled && flat.node.key === this._hoveredKey
        const navigationVisible = this._ownerNavigationActive && !this._pointerNavigation
        const isFocused = !this.disabled && i === this._focusedIndex &&
          (navigationVisible || (this._focused && FocusManager.keyboardFocusVisible))
        const isSelectable = !this.disabled && flat.node.selectable !== false
        const rowState: InteractionStateFlags = {
          disabled: this.disabled,
          selected: isSelected,
          hovered: isHovered,
          focused: isFocused,
        }
        const checkboxState: InteractionStateFlags = {
          disabled: this.disabled,
          hovered: isHovered,
          focused: isFocused,
        }
        const rowLayout = this._rowLayout(flat, x - this._scrollX, rowY, context.theme)
        const arrowX = rowLayout.arrowX
        const arrowY = rowY + this._rowHeight / 2
        const active = this._focused || this._focusMode === 'owner'
        const material = isSelectable && (isSelected || isHovered)
          ? deriveSelectionSurface(context.theme, isSelected, active, isHovered, this._treeMotion.hoverAmount(flat.node.key), 'tree') : undefined
        const start = this._pickerRows ? x : Math.min(
          flat.hasChildren ? arrowX - this.indentWidth / 2 : Infinity,
          (rowLayout.checkboxRect?.x ?? rowLayout.iconX) - 4)
        const { left, top, width, height, radius } = treeSelectionBounds(
          x, rowY, contentW, this._rowHeight, start, treeStyle, this._roundedRows)
        const pickerFocus = this._pickerRows && isFocused && context.theme.contrastMode !== 'high'
        if (pickerFocus && width > 2 && height > 2) {
          dl.fillRect(left, top, width, height, s.pickerNavigationBg, radius)
          const pad = Math.min(height / 4, s.paddingH)
          dl.fillRect(left, top + pad, 2, height - 2 * pad, context.theme.focusBorder, 1)
        } else if (material && width > 2 && height > 2) {
          paintSelectionBand(dl, left, top, width, height, material, radius,
            isFocused ? context.theme.focusBorder : material.edge)
        } else if ((this.disabled || isSelected || isHovered) && width > 0 && height > 0) {
          const rowBg = !isSelectable && isHovered
            ? blendColor(backing, resolveBgColor(s.rowBg, rowState), 0.28)
            : resolveBgColor(s.rowBg, rowState)
          dl.fillRect(left, top, width, height, rowBg, radius)
        }
        if (isFocused && !pickerFocus && !material && width > 2 && height > 2) {
          if (top !== rowY) paintFocusOutline(dl, context.theme, left, top, width, height, resolveBgColor(s.rowBorder, 'focused'), radius)
          else paintFocusOutline(dl, context.theme, x + 1, rowY + 1, width - 2, height - 2, resolveBgColor(s.rowBorder, 'focused'), 0)
        }
        paintTreeHierarchy(dl, flat, rowY, this._rowHeight,
          this.indentWidth, arrowX, s, this._lineStyle ?? treeStyle.lines)
        if (flat.hasChildren) {
          this._treeMotion.expander(context, dl, flat.node.key, arrowX, arrowY, flat.expanded, s.fontSize, material?.text ?? resolveTextColor(s.arrowText, rowState))
        }

        if (rowLayout.checkboxRect) {
          const checkboxStyle = this._checkboxTokens(context.theme)
          const fullyChecked = this._fullyCheckedKeys.has(flat.node.key)
          const halfChecked = this._halfCheckedKeys.has(flat.node.key) && !fullyChecked
          const isChecked = fullyChecked || halfChecked
          const bg = isChecked
            ? resolveBgColor(checkboxStyle.checkedBoxBg, checkboxState)
            : resolveBgColor(checkboxStyle.boxBg, checkboxState)
          const border = !isChecked || context.theme.contrastMode === 'high'
            ? resolveBgColor(checkboxStyle.boxBorder, checkboxState)
            : undefined
          paintCheckboxBox(
            dl,
            {
              x: rowLayout.checkboxRect.x,
              y: rowLayout.checkboxRect.y,
              width: rowLayout.checkboxRect.w,
              height: rowLayout.checkboxRect.h,
            },
            { background: bg, border, borderWidth: 1, borderRadius: checkboxStyle.borderRadius },
            {
              checkedProgress: isChecked ? 1 : 0,
              disabled: this.disabled,
              ...deriveComponentPolicy(context.theme).controlSurface,
            },
          )
          if (fullyChecked) {
            dl.drawCheckmark(
              rowLayout.checkboxRect.x,
              rowLayout.checkboxRect.y,
              rowLayout.checkboxRect.w,
              resolveTextColor(checkboxStyle.checkMark, checkboxState),
              2,
            )
          } else if (halfChecked) {
            const pad = rowLayout.checkboxRect.w * 0.25
            const midY = rowLayout.checkboxRect.y + rowLayout.checkboxRect.h / 2
            dl.line(
              rowLayout.checkboxRect.x + pad,
              midY,
              rowLayout.checkboxRect.x + rowLayout.checkboxRect.w - pad,
              midY,
              resolveTextColor(checkboxStyle.checkMark, checkboxState),
              2,
            )
          }
        }

        // 图标
        const labelColor = pickerFocus ? resolveContrastText(context.theme, s.pickerNavigationBg, context.theme.textPrimary) : !isSelectable
          ? blendColor(resolveTextColor(s.labelText, rowState), context.theme.textDisabled, isHovered ? 0.45 : 0.62)
          : material?.text ?? resolveTextColor(s.labelText, rowState)
        const iconColor = !isSelectable
          ? blendColor(resolveTextColor(s.iconText, rowState), context.theme.textDisabled, isHovered ? 0.45 : 0.62)
          : resolveTextColor(s.iconText, rowState)
        if (flat.node.icon) {
          if (treeStyle.icons === 'file' && isSelectable && flat.node.icon === 'folder') {
            paintTreeFolder(dl, context.theme, rowLayout.iconX, arrowY, s.fontSize)
          } else if (treeStyle.icons === 'file' && isSelectable && flat.node.icon === 'document' && flat.node.iconLabel) {
            const size = s.fontSize
            dl.fillAndStrokeRect(rowLayout.iconX, arrowY - size / 2, size, size,
              context.theme.surfacePanel, context.theme.borderControl, 1, 2)
            dl.fillText(flat.node.iconLabel, rowLayout.iconX + size / 2, arrowY, context.theme.textAccent,
              size * 0.55, s.fontFamily, 'center', 'middle', 600)
          } else if (isIconName(flat.node.icon)) {
            paintIconGlyph(context, {
              name: flat.node.icon,
              x: rowLayout.iconX,
              y: arrowY - s.fontSize / 2,
              size: s.fontSize,
              color: iconColor,
            })
          } else {
            dl.fillText(flat.node.icon, rowLayout.iconX, arrowY, iconColor, s.fontSize, s.fontFamily, 'left', 'middle')
          }
        }

        if (flat.node.labelTokens?.length) {
          this._drawLabelTokens(dl, flat.node.labelTokens, rowLayout.textX, arrowY, labelColor, isSelectable, rowState, context.theme, s, backing, pickerFocus ? s.pickerNavigationBg : material?.fill)
        } else {
          dl.fillText(flat.node.label, rowLayout.textX, arrowY, labelColor, s.fontSize, s.fontFamily, 'left', 'middle', isSelected && policy.metrics.treeWeight === 600 ? 600 : undefined)
        }

        if (!this.disabled) {
          const clipped = intersectRectsOrNull({
            x,
            y: rowY,
            width: contentW,
            height: this._rowHeight,
          }, contentRect)
          if (clipped && this.nodeAtPosition({
            x: clipped.x + clipped.width / 2,
            y: clipped.y + clipped.height / 2,
          })?.key === flat.node.key) {
            paintedVisibleNodes.push({ key: flat.node.key, rect: clipped })
          }
        }
      }
    }

    dl.popClip()

    // 滚动条
    paintVBar({
      dl,
      style: sb,
      trackX: x + w - sb.gutterSize,
      trackY: y,
      trackW: sb.gutterSize,
      trackH: this._viewH,
      viewSize: this._viewH,
      contentSize: this._totalH,
      scrollOffset: this._scrollY,
      state: this._vScrollbar,
    })
    paintHBar({ dl, style: sb, trackX: x, trackY: y + h - sb.gutterSize,
      trackW: this._viewW, trackH: sb.gutterSize, viewSize: this._viewW,
      contentSize: this._totalW, scrollOffset: this._scrollX, state: this._hScrollbar })
    dl.popClip()
    paintSurfaceBorder(dl, frame, this._appearance, frameStyle)

    this._paintedVisibleNodes = paintedVisibleNodes
    this._visibleNodePaintSnapshot = {
      globalOffset: { ...this.globalOffset },
      size: { ...this.size },
      scrollY: this._scrollY,
      scrollX: this._scrollX,
      fontRevision: TextMeasurer.revision,
      flatRevision: this._flatRevision,
      theme: context.theme,
    }
  }

  private _drawLabelTokens(
    dl: DrawList,
    tokens: readonly TreeLabelToken[],
    x: number,
    y: number,
    fallbackColor: ResolvedTheme['textPrimary'],
    isSelectable: boolean,
    rowState: InteractionStateFlags,
    theme: ResolvedTheme,
    style: TreeStyleTokens,
    backing: ResolvedTheme['surfacePanel'],
    rowFill?: ResolvedTheme['surfacePanel'],
  ): void {
    const background = rowFill ?? resolveBgColor(style.rowBg, rowState)
    let cursorX = x
    for (const token of tokens) {
      if (!token.text) continue
      const tokenColor = style.labelTokenText[token.kind] ?? fallbackColor
      const color = !isSelectable
        ? blendColor(tokenColor, theme.textDisabled, rowState.hovered ? 0.45 : 0.62)
        : resolveContrastText(theme, background, tokenColor, backing)
      dl.fillText(token.text, cursorX, y, color, style.fontSize, style.fontFamily, 'left', 'middle')
      cursorX += dl.measureText(token.text, style.fontSize, style.fontFamily).width
    }
  }

  private _flatNodeAtPosition(position: Offset): FlatNode<T> | null {
    if (this.disabled || !this.visible) return null
    this._ensureViewport()
    const g = this.globalOffset
    if (position.x < g.x || position.x >= g.x + this._viewW || position.y < g.y || position.y >= g.y + this._viewH) return null
    return this._nodeAtY(position.y)
  }

  private _nodeAtY(globalY: number): FlatNode<T> | null {
    this._ensureViewport()
    const localY = globalY - this.globalOffset.y
    if (localY < 0 || localY >= this._viewH) return null
    const i = Math.floor((localY + this._scrollY) / this._rowHeight)
    return this._flatNodes[i] ?? null
  }

  private _isArrowClick(globalX: number, flat: FlatNode<T>): boolean {
    const arrowX = this._rowLayout(flat, this.globalOffset.x - this._scrollX, 0, this.currentTheme).arrowX
    return globalX >= arrowX - this.indentWidth / 2 && globalX < arrowX + this.indentWidth / 2
  }

  private _inScrollbar(p: Offset): boolean {
    return hitTestScrollbarGeometry(p, this._scrollbarGeometry()) || hitTestScrollbarGeometry(p, this._scrollbarGeometry('horizontal'))
  }

  private _scrollbarGeometry(axis: 'vertical' | 'horizontal' = 'vertical'): ScrollbarGeometry {
    this._ensureViewport()
    const g = this.globalOffset
    const size = this._scrollbarWidth()
    const vertical = axis === 'vertical'
    return resolveScrollbarGeometryForState({ axis,
      trackRect: vertical ? { x: g.x + this.size.width - size, y: g.y, width: size, height: this._viewH }
        : { x: g.x, y: g.y + this.size.height - size, width: this._viewW, height: size },
      viewportSize: vertical ? this._viewH : this._viewW,
      contentSize: vertical ? this._totalH : this._totalW,
      scrollOffset: vertical ? this._scrollY : this._scrollX,
      style: deriveScrollbarStyle(this.currentTheme), state: vertical ? this._vScrollbar : this._hScrollbar })
  }

  private _syncOverflowTooltip(position: Offset): void {
    this.tooltip = undefined
    const flat = this._flatNodeAtPosition(position)
    if (!flat) return
    const index = this._flatNodes.indexOf(flat)
    const row = this._rowLayout(flat, this.globalOffset.x - this._scrollX, 0, this.currentTheme)
    if (row.textX < this.globalOffset.x || row.textX + this._rowExtents[index]!.textWidth > this.globalOffset.x + this._viewW) {
      this.tooltip = flat.node.tooltip ?? flat.node.label
    }
  }

  private _hitsLabel(flat: FlatNode<T>, index: number, x: number): boolean {
    const row = this._rowLayout(flat, this.globalOffset.x - this._scrollX, 0, this.currentTheme)
    return x >= row.textX && x < row.textX + (this._rowExtents[index]?.textWidth ?? 0)
  }

  override cursorAt(position: Offset) {
    if (this.disabled) return this.inactiveCursor()
    const flat = this._flatNodeAtPosition(position)
    if (flat && (this.expandOnClickNode && flat.hasChildren ||
        this.checkOnClickNode && this.selectionMode === 'check' && this._isCheckableNode(flat.node))) {
      const i = Math.floor((position.y - this.globalOffset.y + this._scrollY) / this._rowHeight)
      if (this._hitsLabel(flat, i, position.x)) return 'pointer'
    }
    return super.cursorAt(position)
  }

  private _toggleBranch(flat: FlatNode<T>): void {
    const key = flat.node.key
    this._setExpanded(key, !this._expanded.has(key))
    this._buildFlatNodes()
    this._focusedIndex = this._flatNodes.findIndex(item => item.node.key === key)
    this.onExpand?.(flat.node, this._expanded.has(key))
    this.markNeedsPaint()
  }

  onPointerDown(e: PointerEvent): void {
    if (this._disposed || (this._focusMode === 'owner' && !this._ownerVisible())) return
    if (!isPrimaryPointerButton(e)) return
    if (this.disabled) return
    if (!this.hitTest(e.position)) {
      if (this._focusMode === 'self') FocusManager.instance.clearFocus()
      return
    }

    this._ensureViewport()
    if (this._vScrollbar.dragging || this._hScrollbar.dragging) return
    for (const controller of [this._vScrollbarController, this._hScrollbarController]) {
      const result = controller.beginPointer(e.position, this._scrollbarGeometry(controller.axis), pointerKey(e))
      if (!result.handled) continue
      e.stopPropagation?.()
      e.preventActivation?.()
      if (result.capturePointer) {
        e.setPointerCapture?.()
        if (this._focusMode === 'owner') {
          this._ownerScrollRelease = e.releasePointerCapture
        }
      }
      if (result.scrollOffset !== undefined) this._setAxisOffset(controller.axis, result.scrollOffset)
      this._hoveredKey = ''
      this.tooltip = undefined
      this.markNeedsPaint()
      return
    }
    // Includes the bottom-right corner occupied by both scrollbar gutters.
    if (!this._flatNodeAtPosition(e.position)) return

    this._pointerNavigation = this._pickerRows
    if (this._focusMode === 'owner') this._ownerNavigationActive = true
    else {
      this._focused = true
      if (FocusManager.instance.current !== this) this._suppressNextFocusReveal = true
      FocusManager.instance.setFocus(this)
      this._suppressNextFocusReveal = false
    }
    const flat = this._nodeAtY(e.position.y)
    if (!flat) return

    const i = this._flatNodes.indexOf(flat)
    this._focusedIndex = i

    const previousLabel = this._lastLabelKey
    this._lastLabelKey = undefined
    if (flat.hasChildren && this._isArrowClick(e.position.x, flat)) {
      this._toggleBranch(flat)
      return
    }

    const check = this._selectionMode === 'check'
    if (check) {
      const rowY = this.globalOffset.y + i * this._rowHeight - this._scrollY
      const { checkboxRect } = this._rowLayout(flat, this.globalOffset.x - this._scrollX, rowY, this.currentTheme)
      if (checkboxRect && pointInRect(e.position, checkboxRect)) {
        this._toggleCheckedNode(flat.node)
        return
      }
    }

    const label = (this.checkOnClickNode || this.expandOnClickNode === true) && this._hitsLabel(flat, i, e.position.x)
    const toggleCheck = label && check && this.checkOnClickNode && this._isCheckableNode(flat.node)
    const expand = flat.hasChildren && (this.expandOnClickNode === undefined
      ? flat.node.selectable === false : this.expandOnClickNode && label)
    // The second press still participates in activation, but must not undo the first.
    const repeated = label && previousLabel === flat.node.key && e.clickCount === 2
    if (label) this._lastLabelKey = flat.node.key
    if (toggleCheck && !repeated) this._toggleCheckedNode(flat.node)
    if (!check && flat.node.selectable !== false) {
      this._selectedKey = flat.node.key
      this._revealSelectedOnNextLayout = false
      this.onSelect?.(flat.node)
    }
    // Selection callbacks may remove or replace the branch synchronously.
    if (expand && !repeated && !this._disposed && !this.disabled && this._flatNodes[i]?.node === flat.node) {
      this._toggleBranch(flat)
    } else if (!this._disposed) this.markNeedsPaint()
  }

  onDoubleClick(position: Offset): void {
    if (this._disposed || this.disabled || (this._focusMode === 'owner' && !this._ownerVisible()) || !this.hitTest(position) || this._inScrollbar(position)) return
    const flat = this._flatNodeAtPosition(position)
    if (!flat || flat.node.selectable === false) return
    if (flat.hasChildren && this._isArrowClick(position.x, flat)) return
    if (this._focusMode === 'owner') this._ownerNavigationActive = true
    else this._focused = true
    this._focusedIndex = this._flatNodes.indexOf(flat)
    this._selectedKey = flat.node.key
    this._revealSelectedOnNextLayout = false
    this.onActivate?.(flat.node)
    this.markNeedsPaint()
  }

  private _setAxisOffset(axis: 'vertical' | 'horizontal', value: number): void {
    const before = axis === 'vertical' ? this._scrollY : this._scrollX
    if (axis === 'vertical') this._scroll.setOffset(value, { viewportSize: this._viewH, contentSize: this._totalH })
    else this._horizontalScroll.setOffset(value, { viewportSize: this._viewW, contentSize: this._totalW })
    if (before === (axis === 'vertical' ? this._scrollY : this._scrollX)) return
    this._clearPaintedVisibleNodes()
    this.tooltip = undefined
  }

  onPointerMove(e: PointerEvent): void {
    if (this._disposed || this.disabled || (this._focusMode === 'owner' && !this._ownerVisible())) return
    for (const controller of [this._vScrollbarController, this._hScrollbarController]) {
      if (!controller.state.dragging) continue
      const result = controller.updatePointer(e.position, this._scrollbarGeometry(controller.axis), pointerKey(e))
      if (!result.handled) return
      e.stopPropagation?.()
      if (result.scrollOffset !== undefined) this._setAxisOffset(controller.axis, result.scrollOffset)
      this.markNeedsPaint()
      return
    }
    let changed = false
    for (const controller of [this._vScrollbarController, this._hScrollbarController]) {
      changed = (this.hitTest(e.position)
        ? controller.updateHover(e.position, this._scrollbarGeometry(controller.axis))
        : controller.clearHover()) || changed
    }
    const flat = this._flatNodeAtPosition(e.position)
    const key = flat?.node.key ?? ''
    if (key !== this._hoveredKey) {
      if (key && this._pickerRows) this._pointerNavigation = true
      this._hoveredKey = key
      if (key) this._treeMotion.enter(key, this.currentTheme)
      changed = true
    }
    this._syncOverflowTooltip(e.position)
    if (changed) this.markNeedsPaint()
  }

  onPointerUp(e: PointerEvent): void {
    if (!isPrimaryPointerButton(e)) return
    const key = pointerKey(e)
    for (const controller of [this._vScrollbarController, this._hScrollbarController]) {
      if (controller.state.dragging && !controller.ownsPointer(key)) return
    }
    let ownedEnded = false
    let changed = false
    for (const controller of [this._vScrollbarController, this._hScrollbarController]) {
      const result = controller.endPointer(e.position, this._scrollbarGeometry(controller.axis), key)
      if (result.dragEnded) {
        if (this._focusMode === 'owner') ownedEnded = true
        else { e.stopPropagation?.(); e.releasePointerCapture?.() }
      }
      changed = result.stateChanged || changed
      if (this._focusMode === 'self' && result.stateChanged) this.markNeedsPaint()
    }
    if (this._focusMode === 'owner') runCleanupSteps([
      () => { if (ownedEnded) e.stopPropagation?.() },
      () => { if (ownedEnded) this._releaseOwnerScroll() },
      () => { if (changed) this.markNeedsPaint() },
    ])
  }

  onPointerCancel(e: PointerEvent): void {
    const key = pointerKey(e)
    for (const controller of [this._vScrollbarController, this._hScrollbarController]) {
      if (controller.state.dragging && !controller.ownsPointer(key)) return
    }
    if (this._focusMode === 'owner') {
      this._vScrollbarController.reset()
      this._hScrollbarController.reset()
      this._hoveredKey = ''
      this.tooltip = undefined
      runCleanupSteps([() => this._releaseOwnerScroll(), () => this.markNeedsPaint()])
      return
    }
    for (const controller of [this._vScrollbarController, this._hScrollbarController]) {
      if (controller.state.dragging) { e.stopPropagation?.(); e.releasePointerCapture?.() }
      controller.cancelPointer(key)
    }
    this._hoveredKey = ''
    this.tooltip = undefined
    this.markNeedsPaint()
  }

  onPointerLeave(_e: PointerEvent): void {
    const vChanged = this._vScrollbarController.clearHover()
    const hChanged = this._hScrollbarController.clearHover()
    const hadHover = vChanged || hChanged || !!this._hoveredKey
    this._hoveredKey = ''
    this.tooltip = undefined
    if (hadHover) this.markNeedsPaint()
  }

  override onWheel(e: WheelPointerEvent): boolean {
    if (this._disposed || this.disabled || (this._focusMode === 'owner' && !this._ownerVisible()) || !this.hitTest(e.position)) return false
    return this.scrollByWheel(e)
  }

  applyScroll(e: WheelPointerEvent): boolean {
    if (this._disposed || this.disabled || (this._focusMode === 'owner' && !this._ownerVisible())) return false
    this._ensureViewport()
    const dx = e.deltaX !== 0 ? e.deltaX : e.shiftKey ? e.deltaY : 0
    const dy = e.shiftKey ? 0 : e.deltaY
    const beforeX = this._scrollX
    const beforeY = this._scrollY
    if (dx !== 0 && Number.isFinite(dx)) this._setAxisOffset('horizontal', this._scrollX + dx)
    if (dy !== 0 && Number.isFinite(dy)) this._setAxisOffset('vertical', this._scrollY + dy)
    if (beforeX !== this._scrollX || beforeY !== this._scrollY) this.markNeedsPaint()
    return (Number.isFinite(dx) && dx !== 0 && this._viewport.showHBar) || (Number.isFinite(dy) && dy !== 0 && this._viewport.showVBar)
  }

  private _setExpanded(key: string, expanded: boolean): void {
    if (expanded) this._expanded.add(key)
    else this._expanded.delete(key)
    this._treeMotion.expand(key, this.currentTheme)
  }

  private _blur(): void {
    this._focused = false
    this.markNeedsPaint()
  }

  get navigationKey(): string | null {
    return this._ownerNavigationActive ? this._flatNodes[this._focusedIndex]?.node.key ?? null : null
  }

  setNavigationKey(key: string | null): boolean {
    if (this._focusMode !== 'owner') return false
    const index = key === null || this._disposed || this.disabled || !this._ownerVisible() ? -1 : this._flatNodes.findIndex(flat => flat.node.key === key)
    this._ownerNavigationActive = index >= 0
    if (index >= 0) {
      this._focusedIndex = index
      this._scrollToFocused()
    }
    this.markNeedsPaint()
    return index >= 0
  }

  handleOwnedKeyDown(event: KeyboardEvent): boolean {
    if (this._focusMode !== 'owner' || this._disposed || this.disabled || !this._ownerVisible() || event.defaultPrevented || isImeCompositionKey(event) ||
      event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return false
    if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'].includes(event.key) && !(this._selectionMode === 'check' && event.key === ' ')) return false
    if (this._pickerRows) {
      this._pointerNavigation = false
      this._hoveredKey = ''
      this.markNeedsPaint()
    }
    if (!this._ownerNavigationActive) {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return false
      const selected = this._selectionMode === 'check' ? this._findCheckAnchorIndex() : this._flatNodes.findIndex(flat => flat.node.key === this._selectedKey)
      const index = selected >= 0 ? selected : event.key === 'ArrowUp' ? this._flatNodes.length - 1 : 0
      this.setNavigationKey(this._flatNodes[index]?.node.key ?? null)
      event.preventDefault()
      return true
    }
    if (this._selectionMode === 'check' && (event.key === 'Enter' || event.key === ' ')) {
      const flat = this._flatNodes[this._focusedIndex]
      if (!flat) return false
      event.preventDefault()
      if (this._isCheckableNode(flat.node)) this._toggleCheckedNode(flat.node)
      else if (flat.hasChildren && !this._expanded.has(flat.node.key)) {
        this._setExpanded(flat.node.key, true)
        this._buildFlatNodes()
        this.onExpand?.(flat.node, true)
        this.markNeedsPaint()
      }
      return true
    }
    return this._handleNavigationKey(event)
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.disabled || !this._focused) return false
    return this._handleNavigationKey(event)
  }

  private _handleNavigationKey(event: KeyboardEvent): boolean {
    const n = this._flatNodes.length
    if (n === 0) return false

    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      const callback = this.onContextMenuRequest
      if (!callback) return false
      const flat = this._flatNodes[this._focusedIndex]
      if (!flat) return false
      if (flat.node.selectable !== false && this._selectedKey !== flat.node.key) {
        this.selectedKey = flat.node.key
        this.onSelect?.(flat.node)
      }
      const rect = this.nodeRect(flat.node.key)
      if (!rect) return false
      const handled = callback({
        node: flat.node,
        position: { x: rect.x, y: rect.y + rect.height },
        source: 'keyboard',
      })
      this.markNeedsPaint()
      if (handled === false) return false
      event.preventDefault()
      return true
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault()
      this._focusedIndex = Math.min(n - 1, this._focusedIndex + 1)
      this._scrollToFocused()
      this.markNeedsPaint()
      return true
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      this._focusedIndex = Math.max(0, this._focusedIndex - 1)
      this._scrollToFocused()
      this.markNeedsPaint()
      return true
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      const flat = this._flatNodes[this._focusedIndex]
      if (flat?.hasChildren && !this._expanded.has(flat.node.key)) {
        this._setExpanded(flat.node.key, true)
        this._buildFlatNodes()
        this._focusedIndex = this._flatNodes.findIndex(f => f.node.key === flat.node.key)
        this.onExpand?.(flat.node, true)
      } else if (flat?.hasChildren) {
        const childIndex = this._flatNodes.findIndex((candidate, index) =>
          index > this._focusedIndex &&
          candidate.depth === flat.depth + 1,
        )
        if (childIndex >= 0) {
          this._focusedIndex = childIndex
          this._scrollToFocused()
        }
      }
      this.markNeedsPaint()
      return true
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      const flat = this._flatNodes[this._focusedIndex]
      if (!flat) return true
      if (flat.hasChildren && this._expanded.has(flat.node.key)) {
        this._setExpanded(flat.node.key, false)
        this._buildFlatNodes()
        this._focusedIndex = this._flatNodes.findIndex(f => f.node.key === flat.node.key)
        this.onExpand?.(flat.node, false)
      } else if (flat.depth > 0) {
        const parentIdx = this._flatNodes.slice(0, this._focusedIndex)
          .map((f, i) => ({ f, i }))
          .reverse()
          .find(({ f }) => f.depth === flat.depth - 1)?.i ?? -1
        if (parentIdx >= 0) this._focusedIndex = parentIdx
        this._scrollToFocused()
      }
      this.markNeedsPaint()
      return true
    } else if (event.key === ' ') {
      event.preventDefault()
      const flat = this._flatNodes[this._focusedIndex]
      if (!flat) return true
      if (this._selectionMode === 'check') {
        if (this._isCheckableNode(flat.node)) {
          this._toggleCheckedNode(flat.node)
          return true
        }
        if (flat.hasChildren) {
          this._setExpanded(flat.node.key, !this._expanded.has(flat.node.key))
          this._buildFlatNodes()
          this._focusedIndex = this._flatNodes.findIndex(f => f.node.key === flat.node.key)
          this.onExpand?.(flat.node, this._expanded.has(flat.node.key))
          this.markNeedsPaint()
        }
        return true
      }
      if (flat.node.selectable === false) {
        if (flat.hasChildren) {
          this._setExpanded(flat.node.key, !this._expanded.has(flat.node.key))
          this._buildFlatNodes()
          this._focusedIndex = this._flatNodes.findIndex(f => f.node.key === flat.node.key)
          this.onExpand?.(flat.node, this._expanded.has(flat.node.key))
          this.markNeedsPaint()
        }
        return true
      }
      this.selectedKey = flat.node.key
      this.onSelect?.(flat.node)
      this.markNeedsPaint()
      return true
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const flat = this._flatNodes[this._focusedIndex]
      if (!flat) return true
      if (flat.node.selectable === false) {
        if (flat.hasChildren && !this._expanded.has(flat.node.key)) {
          this._setExpanded(flat.node.key, true)
          this._buildFlatNodes()
          this._focusedIndex = this._flatNodes.findIndex(f => f.node.key === flat.node.key)
          this.onExpand?.(flat.node, true)
          this.markNeedsPaint()
        }
        return true
      }
      this.onActivate?.(flat.node)
      this.markNeedsPaint()
      return true
    }
    return false
  }

  private _scrollToFocused(): void {
    this._ensureViewport()
    this._revealRowX(this._focusedIndex)
    this._scroll.scrollToIndex({
      itemCount: this._flatNodes.length,
      itemSize: this._rowHeight,
      viewportSize: this._viewH,
      index: this._focusedIndex,
      align: 'nearest',
    })
  }

  private _revealRowX(index: number): void {
    const extent = this._rowExtents[index]
    if (!extent || this._viewW <= 0) return
    let next = this._scrollX
    if (extent.left < next || extent.right - extent.left > this._viewW) next = Math.max(0, extent.left - this._framePadding)
    else if (extent.right > next + this._viewW) next = extent.right - this._viewW
    this._setAxisOffset('horizontal', next)
  }

  private _rowLayout(flat: FlatNode<T>, rowX: number, rowY: number, theme: ResolvedTheme): {
    arrowX: number
    checkboxRect: { x: number; y: number; w: number; h: number } | null
    iconX: number
    textX: number
  } {
    const treeStyle = this._treeTokens(theme)
    const indentX = rowX + flat.depth * this.indentWidth + this._framePadding
    const { arrowX, checkboxRect, iconX } = treeNodeSlots(indentX, rowY, this._rowHeight, this.indentWidth,
      this._selectionMode === 'check' ? treeStyle.checkSize : 0, treeStyle.checkGap,
      deriveComponentPolicy(theme).metrics.treeCheckbox === 'before', this._isCheckableNode(flat.node))
    const iconWidth = flat.node.icon ? (isIconName(flat.node.icon) ? treeStyle.fontSize
      : TextMeasurer.measureWidth(flat.node.icon, treeStyle.fontSize, treeStyle.fontFamily)) : 0
    const textX = flat.reserveIcon ? iconX + Math.max(iconWidth, treeStyle.fontSize) + 4 : iconX
    return {
      arrowX,
      checkboxRect,
      iconX,
      textX,
    }
  }

  revealSelectedKey(options: { deferUntilLayout?: boolean } = {}): void {
    if (!this._selectedKey) {
      this._revealSelectedOnNextLayout = false
      return
    }
    if (options.deferUntilLayout) {
      this._revealSelectedOnNextLayout = true
      this.markNeedsLayout()
      return
    }
    this._ensureViewport()
    // A hidden/zero-sized viewport cannot fulfill the request. Keep it for a real layout.
    if (this._viewW <= 0 || this._viewH <= 0) {
      this._revealSelectedOnNextLayout = true
      return
    }
    const selectedIndex = this._flatNodes.findIndex(flat => flat.node.key === this._selectedKey)
    if (selectedIndex < 0) {
      this._revealSelectedOnNextLayout = false
      return
    }
    const beforeX = this._scrollX
    const beforeY = this._scrollY
    this._revealRowX(selectedIndex)
    this._scroll.scrollToIndex({
      itemCount: this._flatNodes.length,
      itemSize: this._rowHeight,
      viewportSize: this._viewH,
      index: selectedIndex,
      align: 'nearest',
    })
    this._revealSelectedOnNextLayout = false
    if (beforeX !== this._scrollX || beforeY !== this._scrollY) this.markNeedsPaint()
  }

  // 外部更新数据
  setRoots(roots: TreeNode<T>[]): void {
    this.roots = roots
  }

  private _checkboxTokens(theme: ResolvedTheme): CheckboxStyleTokens {
    return deriveCheckboxStyle(theme)
  }

  private _findCheckAnchorIndex(): number {
    const checkedLeafIndex = this._flatNodes.findIndex(flat => this._checkedLeafKeys.has(flat.node.key))
    if (checkedLeafIndex >= 0) return checkedLeafIndex
    return this._flatNodes.findIndex(flat =>
      this._halfCheckedKeys.has(flat.node.key) || this._fullyCheckedKeys.has(flat.node.key),
    )
  }

  private _toggleCheckedNode(node: TreeNode<T>): void {
    const targetKeys = this._checkTargetKeys(node)
    if (targetKeys.length === 0) return
    const shouldCheck = targetKeys.some(key => !this._checkedLeafKeys.has(key))
    for (const key of targetKeys) {
      if (shouldCheck) this._checkedLeafKeys.add(key)
      else this._checkedLeafKeys.delete(key)
    }
    this._recomputeCheckState()
    this.markNeedsPaint()
    this.onCheck?.({
      checkedKeys: [...this._checkedLeafKeys],
      halfCheckedKeys: [...this._halfCheckedKeys],
      checkedNodes: this._resolveNodes([...this._checkedLeafKeys]),
      halfCheckedNodes: this._resolveNodes([...this._halfCheckedKeys]),
      toggledNode: node,
    })
  }

  private _checkTargetKeys(node: TreeNode<T>): string[] {
    const childTargets = (node.children ?? []).flatMap(child => this._checkTargetKeys(child))
    if (childTargets.length > 0) return childTargets
    return this._isCheckableNode(node) ? [node.key] : []
  }

  private _resolveNodes(keys: readonly string[]): TreeNode<T>[] {
    return keys
      .map(key => this._findNodeByKey(this._roots, key))
      .filter((node): node is TreeNode<T> => node !== null)
  }

  private _selectedNode(): TreeNode<T> | null {
    return this._selectedKey ? this._findNodeByKey(this._roots, this._selectedKey) : null
  }

  private _findNodeByKey(nodes: readonly TreeNode<T>[], key: string): TreeNode<T> | null {
    for (const node of nodes) {
      if (node.key === key) return node
      const child = node.children ? this._findNodeByKey(node.children, key) : null
      if (child) return child
    }
    return null
  }

  private _recomputeCheckState(): void {
    const nextValidCheckedLeafKeys = new Set<string>()
    const nextFullyCheckedKeys = new Set<string>()
    const nextHalfCheckedKeys = new Set<string>()
    const visit = (node: TreeNode<T>): { targetCount: number; checkedTargetCount: number } => {
      const childStats = (node.children ?? []).map(child => visit(child))
      const childTargetCount = childStats.reduce((sum, child) => sum + child.targetCount, 0)
      const childCheckedTargetCount = childStats.reduce((sum, child) => sum + child.checkedTargetCount, 0)
      const isTarget = this._isCheckableNode(node) && childTargetCount === 0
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

  expandAll(): void {
    const expandedKeys = new Set<string>()
    const visit = (nodes: TreeNode<T>[]) => {
      for (const n of nodes) {
        if (n.children?.length) {
          expandedKeys.add(n.key)
          visit(n.children)
        }
      }
    }
    visit(this._roots)
    this.expandedKeys = [...expandedKeys]
  }

  collapseAll(): void {
    this.expandedKeys = []
  }

  private _syncThemeMetrics(theme: ResolvedTheme): void {
    const s = deriveTreeStyle(theme)
    this._rowHeight = s.rowHeight
    this._indentWidth = s.indentWidth
    this._framePadding = s.paddingH
  }

  private _treeTokens(theme: ResolvedTheme): TreeStyleTokens {
    return deriveTreeStyle(theme)
  }

  private _scrollbarTokens(theme: ResolvedTheme): ScrollbarStyleTokens {
    return deriveScrollbarStyle(theme)
  }

  private _scrollbarWidth(theme: ResolvedTheme = this.currentTheme): number {
    return this._scrollbarTokens(theme).gutterSize
  }

  private _ownerVisible(): boolean {
    for (let node: RenderObject | undefined = this; node; node = node.parent) if (!node.visible) return false
    return true
  }

  private _releaseOwnerScroll(): void {
    const release = this._ownerScrollRelease
    this._ownerScrollRelease = undefined
    release?.()
  }

  protected override captureAncestorHiddenCleanup(): () => void {
    if (this._focusMode !== 'owner') return super.captureAncestorHiddenCleanup()
    this._resetOwnedInteraction()
    // Keep the retiring capture separate so a new pointer cannot overwrite its release.
    const release = this._ownerScrollRelease
    this._ownerScrollRelease = undefined
    return () => release?.()
  }

  private _resetOwnedInteraction(): void {
    this._ownerNavigationActive = false
    this._focusedIndex = -1
    this._hoveredKey = ''
    this._vScrollbarController.reset()
    this._hScrollbarController.reset()
    this.tooltip = undefined
    this._clearPaintedVisibleNodes()
  }

  override detach(): void {
    this._treeMotion.dispose()
    if (this._focusMode === 'owner') {
      this._resetOwnedInteraction()
      runCleanupSteps([() => this._releaseOwnerScroll(), () => super.detach()])
      return
    }
    this._vScrollbarController.reset()
    this._hScrollbarController.reset()
    this.tooltip = undefined
    this._clearPaintedVisibleNodes()
    super.detach()
  }

  override dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this._treeMotion.dispose()
    runCleanupSteps([() => this._disposeTree(), () => this._releaseOwnerScroll(), () => super.dispose()])
  }

  private _disposeTree(): void {
    this._focusRegistration.release()
    this._vScrollbarController.reset()
    this._hScrollbarController.reset()
    this._hoveredKey = ''
    this._focused = false
    this._ownerNavigationActive = false
    this._focusedIndex = -1
    this.onSelect = undefined
    this.onExpand = undefined
    this.onActivate = undefined
    this.onCheck = undefined
    this.onContextMenuRequest = undefined
    this._clearPaintedVisibleNodes()
  }

  protected override onVisibilityChanged(_visible: boolean): void {
    this._clearPaintedVisibleNodes()
    if (!this.visible) this._clearInteractionState()
    this._focusRegistration.refresh()
  }

  private _clearInteractionState(): void {
    this._ownerNavigationActive = false
    if (FocusManager.available && FocusManager.instance.current === this) {
      FocusManager.instance.clearFocusOf(this)
    } else if (this._focused) {
      this.focusOut()
    }
    this._hoveredKey = ''
    this._focusedIndex = -1
    this._suppressNextFocusReveal = false
    this._vScrollbarController.reset()
    this._hScrollbarController.reset()
    this.tooltip = undefined
    if (this._focusMode === 'owner') this._releaseOwnerScroll()
  }

}
