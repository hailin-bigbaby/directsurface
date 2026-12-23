import { intersectRects } from '../core/anchored_popup_layout'
import { FocusManager, type AuxiliaryFocusRootRegistration, type Focusable } from '../core/focus_manager'
import { PopupManager, popupViewportRect, type PopupContext } from '../core/popup_manager'
import { PopupRenderNode } from '../core/popup_render_surface'
import { PopupSurfaceShell } from '../core/popup_shell'
import type { Offset, Rect, RenderObject } from '../core/render_object'
import type { PointerEvent, WheelPointerEvent } from '../gestures/hit_test'
import { pointerKey, type PointerKey } from '../gestures/pointer_identity'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { fitSingleLineText, paintSingleLineText } from '../rendering/text_painter'
import { deriveCompletionStyle } from '../theme/component_styles'
import type { CodeEditorCompletionItem } from './code_editor'
import type { CodeEditorCompletionSession } from './code_editor_completion_session'
import { RenderCodeEditorHoverCardContent } from './code_editor_hover_card_content'

const border = 1
const padding = 4 + border
const iconInset = border + 8
const iconWidth = 16
const labelInset = iconInset + iconWidth + 6
const detailPadding = 12
const railWidth = 10
const icons = { method: 'ƒ', action: 'ƒ', field: '◇', variable: 'v', class: 'C', interface: 'I',
  enum: 'E', type: 'T', module: '▤', keyword: '‹›', dataset: '▦', rule: '=', operator: '±',
  constant: 'K', snippet: '{}', text: '□' } as const
const statusLabels: Record<string, string> = {
  'Loading suggestions…': '正在获取建议…', 'Updating suggestions…': '更新中，暂不可接受',
  'No suggestions': '无可用建议', 'Suggestions unavailable': '建议暂不可用',
}
const gap = 4
const detailGap = 8

export interface CompletionPopupLayout extends Rect {
  footerHeight: number
  rowCount: number
  rowHeight: number
  fontSize: number
}

interface CompletionAnchor {
  x: number
  line: Rect
}

export class CodeEditorCompletionPopup extends PopupSurfaceShell {
  private readonly _root: PopupRenderNode
  private _layout: CompletionPopupLayout | null = null
  private _anchor: CompletionAnchor | null = null
  private _occludingWindows: readonly Rect[] = []
  private _hoverItem?: CodeEditorCompletionItem
  private _railDrag?: { pointer: PointerKey; grabOffset: number }
  private _press?: { pointer: PointerKey; item: CodeEditorCompletionItem; position: Offset }
  private _anchorRoot?: RenderObject
  private _editor?: RenderObject & Focusable
  private _detail?: RenderCodeEditorHoverCardContent
  private _detailItem?: CodeEditorCompletionItem
  private _detailRect: Rect | null = null
  private _readingCompact = false
  private _detailReplacesList = false
  private _detailFocus?: AuxiliaryFocusRootRegistration
  private _enteringDetails = false

  constructor(
    private readonly session: CodeEditorCompletionSession,
    private readonly options: {
      anchor: () => CompletionAnchor | null
      fontSize: () => number
      fontFamily: () => string
      lineHeight: () => number
      boundaryRect?: () => Rect
      width?: number
      rows?: number
      confirmable: () => boolean
      footer: () => string
      retry: () => void
      status: () => string | undefined
      strict: boolean
      keepSessionWithoutSpace: boolean
      accept: (item: CodeEditorCompletionItem) => boolean
      onDismiss: () => void
    },
  ) {
    super()
    this._root = new PopupRenderNode({
      paint: (_node, context, offset) => this._paint(context, offset),
      visitChildren: (_node, visitor) => { if (this._detail) visitor(this._detail) },
      onPointerDown: (_node, event) => this._pointerDown(event),
      onPointerMove: (_node, event) => this._pointerMove(event),
      onPointerUp: (_node, event) => this._pointerUp(event),
      onPointerCancel: (_node, event) => this._cancelPointer(event),
      onPointerLeave: (_node, event) => { this._hoverItem = undefined; this._cancelPointer(event); this.invalidate() },
      onWheel: (_node, event) => this._wheel(event),
    })
    this.setPopupSurfaceRoot(this._root)
    this.setPopupSurfaceSync((root, context) => this._sync(root, context))
  }

  show(owner: RenderObject & Focusable, anchorRoot: RenderObject): void {
    if (!this.visible) {
      this._editor = owner
      this._anchorRoot = anchorRoot
      this.openPopup({ owner, anchorRoot, interactionMode: 'nonmodal', closeOnTransient: true })
    }
    else this.requestPopupPaint()
  }

  hide(): void { super.close() }

  dispose(): void {
    this.hide()
    this.disposePopupSurface()
    this._root.dispose()
  }

  override close(): void {
    if (!this.visible) return
    this.hide()
    this.options.onDismiss()
  }

  override hitTest(point: Offset, context: PopupContext): boolean {
    if (context.occludingWindows?.some(rect => contains(rect, point))) return false
    const hit = super.hitTest(point, context)
    return this.visible && hit && (contains(this._layout, point) || contains(this._detailRect, point))
  }

  override paint(context: PaintContext): void {
    if (!this.visible) return
    const popupContext = PopupManager.instance.contextFor(this)
    const occluders = popupContext.occludingWindows
    if (!occluders?.length) {
      super.paint(context, popupContext)
      return
    }
    const visible = uncoveredRects(popupViewportRect(popupContext), occluders)
    if (!visible.length) {
      this._sync(this._root, popupContext)
      return
    }
    context.save()
    try {
      context.ctx.beginPath()
      for (const rect of visible) context.ctx.rect(rect.x, rect.y, rect.width, rect.height)
      context.ctx.clip()
      super.paint(context, popupContext)
    } finally {
      context.restore()
    }
  }

  get layout(): CompletionPopupLayout | null { return this._layout }
  get lacksSpace(): boolean { return this._anchor !== null && this._layout === null }
  get detailRect(): Rect | null { return this._detailRect }
  get detailFocused(): boolean { return !!this._detail && FocusManager.instance.current === this._detail }
  get enteringDetails(): boolean { return this._enteringDetails }

  focusDetails(): boolean {
    const focus = FocusManager.instance
    if (!this.visible || focus.current !== this._editor || !this._inOwnerWindow()) return false
    this._readingCompact = true
    this._sync(this._root, PopupManager.instance.contextFor(this))
    const detail = this._detail
    if (!detail) { this._readingCompact = false; return false }
    this._detailFocus ??= focus.registerAuxiliaryRoot(this._root, {
      owner: this._editor,
      order: PopupManager.instance.stack.indexOf(this),
    })
    this._enteringDetails = true
    try {
      focus.setFocus(detail)
      return this.detailFocused
    } finally {
      this._enteringDetails = false
      if (!this.detailFocused) this._releaseDetailFocus()
    }
  }

  invalidate(): void {
    if (this.visible) this.requestPopupPaint()
  }

  anchorDidMove(): void {
    if (!this.visible) return
    const anchor = this.options.anchor()
    const previous = this._anchor
    if (!anchor || !previous || anchor.x !== previous.x || anchor.line.y !== previous.line.y ||
      anchor.line.height !== previous.line.height) this.invalidate()
  }

  cancelPress(): void { this._press = undefined }

  override onWheel(event: WheelPointerEvent, context: PopupContext = this.popupContext): boolean {
    this.cancelPress()
    return super.onWheel(event, context)
  }

  protected override onPopupClose(): void {
    this.cancelPress()
    this._layout = null
    this._readingCompact = false
    this._detailReplacesList = false
    this._hoverItem = undefined
    this._railDrag = undefined
    this._anchor = null
    this._dropDetails()
    this._editor = undefined
    this._anchorRoot = undefined
    super.onPopupClose()
  }

  private _sync(root: RenderObject, context: PopupContext): void {
    this._occludingWindows = context.occludingWindows ?? []
    const anchor = this.options.anchor()
    const viewport = popupViewportRect(context)
    const bounds = this.options.boundaryRect ? intersectRects(viewport, this.options.boundaryRect()) : viewport
    if (!anchor || anchor.x < bounds.x || anchor.x >= bounds.x + bounds.width ||
      anchor.line.y >= bounds.y + bounds.height || anchor.line.y + anchor.line.height <= bounds.y) {
      this.close()
      return
    }
    this._anchor = anchor
    const fontSize = this.options.fontSize()
    const rowHeight = Math.max(24, this.options.lineHeight(), Math.ceil(fontSize * 1.6))
    const maxRows = Math.max(1, Math.min(12, Math.floor(this.options.rows ?? 8)))
    const listWidth = Math.max(240, Math.min(560, this.options.width ?? 320))
    const footer = Math.max(22, Math.ceil(fontSize * 1.5))
    const count = this.options.status() ? 1 : Math.min(maxRows, this.session.items.length)
    const below = anchor.line.y + anchor.line.height + gap
    const above = anchor.line.y - gap
    const lowerSpace = bounds.y + bounds.height - gap - below
    const upperSpace = above - bounds.y - gap
    const wantedHeight = count * rowHeight + padding * 2 + footer
    const openBelow = lowerSpace >= wantedHeight || lowerSpace >= upperSpace
    const available = openBelow ? lowerSpace : upperSpace
    const footerHeight = available >= padding * 2 + rowHeight + footer ? footer : 0
    const rowCount = Math.min(count, Math.floor((available - padding * 2 - footerHeight) / rowHeight))
    const width = Math.min(listWidth, bounds.width - gap * 2)
    if (rowCount < 1 || width <= labelInset * 2) {
      if (this.options.keepSessionWithoutSpace) {
        this.cancelPress()
        this._layout = null
        if (this.detailFocused) this._returnToEditor()
        this._dropDetails()
      } else {
        this.close()
      }
      return
    }
    const minimumHeight = this.session.state === 'failed' ? 72 : this.options.status() ? 48 : 0
    const height = Math.min(available, Math.max(minimumHeight, rowCount * rowHeight + padding * 2 + footerHeight))
    const x = Math.max(bounds.x + gap, Math.min(anchor.x - labelInset, bounds.x + bounds.width - width - gap))
    const y = openBelow ? below : above - height
    if (this._layout && (this._layout.x !== x || this._layout.y !== y ||
      this._layout.width !== width || this._layout.rowHeight !== rowHeight || this._layout.rowCount !== rowCount)) {
      this.cancelPress()
    }
    this._layout = { x, y, width, height, rowCount, rowHeight, fontSize, footerHeight }
    this.session.setVisibleCount(rowCount)
    this._syncDetails(bounds, context, openBelow)
    const detail = this._detailRect
    const left = Math.min(x, detail?.x ?? x)
    const top = Math.min(y, detail?.y ?? y)
    const outerWidth = Math.max(x + width, detail ? detail.x + detail.width : x) - left
    const outerHeight = Math.max(y + height, detail ? detail.y + detail.height : y) - top
    root.offset = { x: left, y: top }
    root.layout({
      minWidth: outerWidth, maxWidth: outerWidth, minHeight: outerHeight, maxHeight: outerHeight,
    }, false, { theme: context.theme })
    if (detail && this._detail) this._detail.offset = { x: detail.x - left + detailPadding, y: detail.y - top + detailPadding }
  }

  private _syncDetails(bounds: Rect, context: PopupContext, openBelow: boolean): void {
    const layout = this._layout!
    const item = this.session.currentItem
    const right = layout.x + layout.width + detailGap
    const spaceRight = bounds.x + bounds.width - gap - right
    const spaceLeft = layout.x - detailGap - bounds.x - gap
    const bottom = layout.y + layout.height
    const verticalSpace = openBelow ? bounds.y + bounds.height - gap - layout.y : bottom - bounds.y - gap
    const data = item?.presentation?.()
    const signature = data?.signature || item?.detail || item?.summary
    const documentation = data?.documentation || item?.documentation
    const source = item?.sourceLabel || data?.source
    const minWidth = Math.max(240, layout.fontSize * 11)
    const stacked = Math.max(spaceRight, spaceLeft) < minWidth
    const top = openBelow ? bottom + detailGap : bounds.y + gap
    const stackedSpace = stacked ? (openBelow ? bounds.y + bounds.height - gap - top : layout.y - detailGap - top) : verticalSpace
    const minHeight = detailPadding * 2 + layout.rowHeight * 2
    this._detailReplacesList = this._readingCompact && stacked && (stackedSpace < minHeight || bounds.width - 2 * gap < minWidth)
    const available = this._detailReplacesList ? verticalSpace : stackedSpace
    if (!item || !(signature || documentation || item.sourceLabel || item.deprecated) ||
      available < minHeight || (bounds.width - 2 * gap < minWidth && !this._detailReplacesList)) {
      if (this.detailFocused) this._returnToEditor()
      this._dropDetails()
      return
    }
    const onRight = spaceRight >= minWidth
    const width = this._detailReplacesList ? layout.width : Math.min(340, stacked ? bounds.width - gap * 2 : onRight ? spaceRight : spaceLeft)
    if (this._detailItem !== item) {
      this._dropDetails()
      this._detailItem = item
      const detail = new CompletionDetailContent({
        signatureHeader: !!data?.signature,
        hover: {
          label: item.label,
          type: signature,
          range: item.range ?? this.session.range!,
          sections: [
            ...(documentation ? [{ kind: 'text' as const, lines: documentation.split(/\r?\n/) }] : []),
            ...(data?.parameters?.length ? [{ kind: 'list' as const, lines: [...data.parameters] }] : []),
            ...(data?.returns ? [{ kind: 'text' as const, lines: ['返回值 · ' + data.returns] }] : []),
            ...(source ? [{ kind: 'reference' as const, lines: ['来源 · ' + source] }] : []),
            ...(item.deprecated ? [{ kind: 'warning' as const, lines: ['已弃用'] }] : []),
          ],
        },
        onRequestClose: () => this._returnToEditor(),
        onFocusChange: focused => {
          this.invalidate()
          if (!focused) queueMicrotask(() => {
            if (this._detail === detail && !this.detailFocused && FocusManager.instance.current !== this._editor) this.close()
          })
        },
      })
      detail.parent = this._root
      if (this._root.owner) detail.attach(this._root.owner)
      this._detail = detail
    }
    const contentWidth = width - detailPadding * 2
    const maxHeight = Math.min(320, available) - detailPadding * 2 - layout.rowHeight
    this._detail!.layout({
      minWidth: contentWidth, maxWidth: contentWidth, minHeight: 0, maxHeight,
    }, false, { theme: context.theme })
    const height = this._detail!.size.height + detailPadding * 2 + layout.rowHeight
    const detailRect = {
      x: this._detailReplacesList ? layout.x : stacked ? Math.min(layout.x, bounds.x + bounds.width - gap - width) : onRight ? right : layout.x - detailGap - width,
      y: this._detailReplacesList ? (openBelow ? layout.y : bottom - height) : stacked ? openBelow ? top : layout.y - detailGap - height : openBelow ? layout.y : bottom - height,
      width, height,
    }
    if (uncoveredRects(detailRect, this._occludingWindows).length === 0) {
      if (this.detailFocused) this._returnToEditor()
      this._dropDetails()
      return
    }
    this._detailRect = detailRect
  }

  private _inOwnerWindow(): boolean {
    return FocusManager.instance.activeRoot === this._anchorRoot
  }

  private _returnToEditor(): void {
    const editor = this._editor
    if (editor && this.detailFocused && this._inOwnerWindow()) FocusManager.instance.setFocus(editor)
    this._releaseDetailFocus()
    if (FocusManager.instance.current !== editor) this.close()
    else this.invalidate()
  }

  private _releaseDetailFocus(): void {
    const registration = this._detailFocus
    this._readingCompact = false
    this._detailFocus = undefined
    registration?.dispose({ restoreFocus: false })
  }

  private _dropDetails(): void {
    if (this._detailFocus) this._releaseDetailFocus()
    const detail = this._detail
    this._detail = undefined
    this._detailItem = undefined
    this._detailRect = null
    if (detail) {
      detail.parent = undefined
      detail.dispose()
    }
  }

  private _itemAt(point: Offset): CodeEditorCompletionItem | undefined {
    const rect = this._layout
    if (this._detailReplacesList || !rect || point.x < rect.x || point.x >= rect.x + rect.width) return
    if (this.session.items.length > rect.rowCount && point.x >= rect.x + rect.width - railWidth) return
    const row = Math.floor((point.y - rect.y - padding) / rect.rowHeight)
    return this.session.itemAt(this.session.itemIndexAtVisibleRow(row))
  }

  private _pointerDown(event: PointerEvent): void {
    const layout = this._layout
    if (!layout || this._detailReplacesList || !contains(layout, event.position)) return
    if (event.position.y >= layout.y + layout.height - layout.footerHeight) {
      if (this.session.state === 'failed') this.options.retry()
      event.preventActivation?.()
      return
    }
    const rail = this._railGeometry(layout)
    if (rail && contains(rail.track, event.position)) {
      this.cancelPress()
      const onThumb = event.position.y >= rail.thumb.y && event.position.y < rail.thumb.y + rail.thumb.height
      this._railDrag = { pointer: pointerKey(event), grabOffset: onThumb ? event.position.y - rail.thumb.y : rail.thumb.height / 2 }
      event.preventActivation?.()
      event.setPointerCapture?.()
      if (!onThumb) this._scrollRail(event.position)
      return
    }
    const item = this._itemAt(event.position)
    if (!item) return
    event.preventActivation?.()
    if (!this.options.strict) {
      this.options.accept(item)
    } else if (!this._press) {
      this._press = { pointer: pointerKey(event), item, position: { ...event.position } }
      event.setPointerCapture?.()
    }
  }

  private _railGeometry(layout: CompletionPopupLayout) {
    const count = this.session.items.length
    if (count <= layout.rowCount) return null
    const track = { x: layout.x + layout.width - railWidth, y: layout.y + padding,
      width: railWidth, height: layout.rowCount * layout.rowHeight }
    const height = Math.max(24, track.height * layout.rowCount / count)
    const y = track.y + (track.height - height) * this.session.visibleStart / (count - layout.rowCount)
    return { track, thumb: { x: track.x + 3, y, width: 4, height } }
  }

  private _scrollRail(point: Offset): void {
    const layout = this._layout
    if (!layout || !this._railDrag) return
    const rail = this._railGeometry(layout)
    if (!rail) return
    const fraction = (point.y - rail.track.y - this._railDrag.grabOffset) / Math.max(1, rail.track.height - rail.thumb.height)
    const start = Math.round(fraction * (this.session.items.length - layout.rowCount))
    if (this.session.scrollVisibleRows(start - this.session.visibleStart)) this.invalidate()
  }

  private _pointerMove(event: PointerEvent): void {
    if (this._railDrag?.pointer === pointerKey(event)) {
      this._scrollRail(event.position)
      return
    }
    const hover = this._itemAt(event.position)
    if (this._hoverItem !== hover) { this._hoverItem = hover; this.invalidate() }
    if (this._press?.pointer === pointerKey(event) && !this._matchesPress(event.position)) this.cancelPress()
  }

  private _pointerUp(event: PointerEvent): void {
    if (this._railDrag?.pointer === pointerKey(event)) { this._railDrag = undefined; event.releasePointerCapture?.(); return }
    const press = this._press
    if (!press || press.pointer !== pointerKey(event)) return
    const matches = this._matchesPress(event.position)
    this.cancelPress()
    event.releasePointerCapture?.()
    if (matches) this.options.accept(press.item)
  }

  private _matchesPress(point: Offset): boolean {
    const press = this._press
    return !!press && Math.hypot(point.x - press.position.x, point.y - press.position.y) <= 4 &&
      !this._occludingWindows.some(rect => contains(rect, point)) &&
      this._itemAt(point) === press.item
  }

  private _cancelPointer(event: PointerEvent): void {
    if (this._railDrag?.pointer === pointerKey(event)) this._railDrag = undefined
    if (this._press?.pointer === pointerKey(event)) this.cancelPress()
  }

  private _wheel(event: WheelPointerEvent): boolean {
    if (!contains(this._layout, event.position)) return true
    const rowHeight = this._layout?.rowHeight ?? 26
    if (event.deltaY && this.session.scrollVisibleRows(Math.sign(event.deltaY) *
      Math.max(1, Math.round(Math.abs(event.deltaY) / rowHeight)))) this.invalidate()
    return true
  }

  private _paint(context: PaintContext, offset: Offset): void {
    const layout = this._layout
    if (!layout) return
    const dl = new DrawList(context)
    const theme = context.theme
    const listOffset = { x: offset.x + layout.x - this._root.offset.x, y: offset.y + layout.y - this._root.offset.y }
    if (!this._detailReplacesList || !this._detail) this._paintList(context, listOffset, layout)
    const detail = this._detail
    const rect = this._detailRect
    if (!detail || !rect) return
    const x = offset.x + rect.x - this._root.offset.x
    const y = offset.y + rect.y - this._root.offset.y
    paintCompletionPanel(dl, x, y, rect.width, rect.height, deriveCompletionStyle(theme).panel)
    if (this.detailFocused) dl.strokeRect(x + 1, y + 1, rect.width - 2, rect.height - 2, deriveCompletionStyle(theme).marker, 2, 4)
    dl.pushClip(x, y, rect.width, rect.height)
    detail.paint(context, { x: offset.x + detail.offset.x, y: offset.y + detail.offset.y })
    paintSingleLineText(dl, {
      text: this.detailFocused ? 'Esc 返回编辑' : 'F1 查看详情',
      x: x + detailPadding,
      y: y + rect.height - layout.rowHeight / 2,
      maxWidth: rect.width - labelInset * 2,
      color: theme.textSecondary,
      fontFamily: theme.fontFamily,
      fontSize: Math.round(layout.fontSize * 0.85),
    })
    dl.popClip()
  }

  private _paintList(context: PaintContext, offset: Offset, layout: CompletionPopupLayout): void {
    const dl = new DrawList(context)
    const theme = context.theme
    paintCompletionPanel(dl, offset.x, offset.y, layout.width, layout.height, deriveCompletionStyle(theme).panel)
    dl.pushClip(offset.x, offset.y, layout.width, layout.height)
    const status = this.options.status()
    if (status) {
      paintSingleLineText(dl, {
        text: statusLabels[status] ?? status,
        x: offset.x + labelInset,
        y: offset.y + padding + layout.rowHeight / 2,
        maxWidth: layout.width - labelInset * 2,
        color: theme.textSecondary,
        fontFamily: theme.fontFamily,
        fontSize: layout.fontSize,
      })
    }
    const style = deriveCompletionStyle(theme)
    const family = this.options.fontFamily()
    const items = this.session.visibleItems()
    for (const [index, item] of items.entries()) {
      const y = offset.y + padding + index * layout.rowHeight
      const center = y + layout.rowHeight / 2
      const selected = this.session.visibleStart + index === this.session.selectedIndex
      const explicit = selected && this.options.confirmable()
      const bg = explicit ? style.selected : selected ? style.preselect : item === this._hoverItem ? style.hover : style.bg
      const rowInsetX = Math.max(border + 2, 4)
      const rowRightInset = Math.max(rowInsetX, railWidth)
      const rowW = Math.max(0, layout.width - rowInsetX - rowRightInset)
      const rowH = Math.max(0, layout.rowHeight - 2)
      const rowRadius = style.panel.borderRadius > 0 ? Math.min(style.panel.borderRadius, 4) : 0
      if (bg !== style.bg && rowW > 0 && rowH > 0) dl.fillRect(offset.x + rowInsetX, y + 1, rowW, rowH, bg, rowRadius)
      const color = style.text(bg)
      if (explicit && rowH > 4) dl.fillRect(offset.x + rowInsetX, y + 3, 2, rowH - 4, color, 1)
      else if (selected && rowW > 2 && rowH > 2) dl.strokeRectDashed(offset.x + rowInsetX, y + 1, rowW, rowH, style.marker)
      const iconColor = explicit ? color : style.symbol(bg, item.kind === 'method' || item.kind === 'action')
      const iconX = offset.x + iconInset + iconWidth / 2
      if (item.kind === 'field') {
        dl.line(iconX, center - 5, iconX + 5, center, iconColor, 1.5)
        dl.line(iconX + 5, center, iconX, center + 5, iconColor, 1.5)
        dl.line(iconX, center + 5, iconX - 5, center, iconColor, 1.5)
        dl.line(iconX - 5, center, iconX, center - 5, iconColor, 1.5)
      } else {
        const boxed = item.kind === 'class' || item.kind === 'interface' || item.kind === 'enum' || item.kind === 'type'
        if (boxed) dl.strokeRect(iconX - 6, center - 6, 12, 12, iconColor, 1.5, 1)
        if (item.kind === 'variable') dl.strokeCircle(iconX, center, 6, iconColor, 1.5)
        const glyph = icons[item.kind ?? 'text'] ?? icons.text
        dl.fillText(glyph, iconX, center, iconColor, boxed || item.kind === 'variable' ? 10 : 14, family, 'center', 'middle')
      }
      const labelX = offset.x + labelInset
      const available = layout.width - labelInset - railWidth - 8
      const info = item.presentation?.()
      const secondary = item.sourceLabel || info?.summary || item.summary || ''
      const small = Math.max(12, Math.round(layout.fontSize * 0.85))
      const summary = fitSingleLineText(secondary, Math.min(112, available - 132), small, family)
      const nameWidth = available - (summary.width ? 12 + summary.width : 0)
      const name = fitSingleLineText(item.label, nameWidth, layout.fontSize, family)
      const prefix = this.session.currentPrefix
      const match = prefix ? name.text.toLowerCase().indexOf(prefix.toLowerCase()) : -1
      const parts = match < 0 ? [name.text] : [name.text.slice(0, match), name.text.slice(match, match + prefix.length), name.text.slice(match + prefix.length)]
      let x = labelX
      for (const [partIndex, part] of parts.entries()) {
        x += paintSingleLineText(dl, { text: part, x, y: center, maxWidth: Math.max(0, labelX + nameWidth - x),
          color, fontSize: layout.fontSize, fontFamily: family, fontWeight: partIndex === 1 ? 600 : 400 }).width
      }
      if (item === this._hoverItem && !selected) dl.line(offset.x + 3, y + layout.rowHeight - 1, offset.x + layout.width - railWidth, y + layout.rowHeight - 1, style.panel.borderColor)
      if (item.deprecated) dl.line(labelX, center, x, center, color)
      if (summary.text) dl.fillText(summary.text, offset.x + layout.width - railWidth - 8, center,
        style.secondary(bg), small, family, 'right', 'middle')
    }
    const rail = this._railGeometry(layout)
    if (rail) {
      const { thumb } = rail
      dl.fillRect(offset.x + thumb.x - layout.x, offset.y + thumb.y - layout.y, thumb.width, thumb.height, style.panel.borderColor, 2)
    }
    if (layout.footerHeight) {
      const y = offset.y + layout.height - layout.footerHeight
      dl.line(offset.x + 1, y, offset.x + layout.width - 1, y, theme.borderSubtle)
      paintSingleLineText(dl, { text: this.session.state === 'failed' ? '点击重试 · Esc 关闭' : status ? 'Esc 关闭' : this.options.footer(),
        x: offset.x + iconInset, y: y + layout.footerHeight / 2, maxWidth: layout.width - 2 * iconInset,
        color: style.secondary(style.bg), fontSize: Math.max(12, Math.round(layout.fontSize * 0.85)), fontFamily: theme.fontFamily })
    }
    dl.popClip()
  }
}

// Paint the shadow first: outerShadow needs no destination-over blend support and is skipped when canvas shadows are unavailable.
function paintCompletionPanel(
  dl: DrawList, x: number, y: number, width: number, height: number,
  style: ReturnType<typeof deriveCompletionStyle>['panel'],
): void {
  if (style.shadowBlur > 0 && style.shadowColor.a > 0) {
    dl.outerShadow(x, y, width, height, style.shadowBlur, style.shadowColor, style.borderRadius, style.shadowOffsetX, style.shadowOffsetY)
  }
  dl.fillAndStrokeRect(x, y, width, height, style.bgColor, style.borderColor, 1, style.borderRadius, { hairline: true })
}

class CompletionDetailContent extends RenderCodeEditorHoverCardContent {
  override onKeyDown(event: KeyboardEvent): boolean {
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return super.onKeyDown(event)
    const step = Math.ceil(this.currentTheme.fontSize * 1.5)
    const page = Math.max(step, this.size.height - step)
    let delta: number
    switch (event.key) {
      case 'ArrowUp': delta = -step; break
      case 'ArrowDown': delta = step; break
      case 'PageUp': delta = -page; break
      case 'PageDown': delta = page; break
      case 'Home': delta = -Infinity; break
      case 'End': delta = Infinity; break
      default: return super.onKeyDown(event)
    }
    this.scrollVerticallyBy(delta)
    event.preventDefault()
    return true
  }
}

function contains(rect: Rect | null, point: Offset): boolean {
  return !!rect && point.x >= rect.x && point.x < rect.x + rect.width &&
    point.y >= rect.y && point.y < rect.y + rect.height
}

function uncoveredRects(rect: Rect, covers: readonly Rect[]): Rect[] {
  return covers.reduce((regions, cover) => regions.flatMap(region => subtractRect(region, cover)), [rect])
}

function subtractRect(region: Rect, cover: Rect): Rect[] {
  const right = region.x + region.width
  const bottom = region.y + region.height
  const x1 = Math.max(region.x, cover.x)
  const x2 = Math.min(right, cover.x + cover.width)
  const y1 = Math.max(region.y, cover.y)
  const y2 = Math.min(bottom, cover.y + cover.height)
  if (x1 >= x2 || y1 >= y2) return [region]
  return [
    { x: region.x, y: region.y, width: region.width, height: y1 - region.y },
    { x: region.x, y: y2, width: region.width, height: bottom - y2 },
    { x: region.x, y: y1, width: x1 - region.x, height: y2 - y1 },
    { x: x2, y: y1, width: right - x2, height: y2 - y1 },
  ].filter(rect => rect.width > 0 && rect.height > 0)
}
