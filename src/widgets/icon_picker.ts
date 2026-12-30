import type { ScrollViewport } from '../core/scroll_viewport_client'
import { PopupManager, type PopupContext } from '../core/popup_manager'
import { pointerKey, type PointerKey } from '../gestures/pointer_identity'
import { GET_POPUP_ANCHOR_RECT } from '../core/popup_anchor'
import { isImeCompositionKey } from '../core/keyboard_event'
import { constrainSize, type BoxConstraints, type LayoutContext, type Offset, type RenderObject } from '../core/render_object'
import { isPrimaryPointerButton, type PointerEvent } from '../gestures/hit_test'
import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { paintSingleLineText } from '../rendering/text_painter'
import { derivePopupStyle, deriveTextInputStyle } from '../theme/component_styles'
import { FocusableControl } from './focusable_control'
import { layoutFormFieldInlineContent, paintFormFieldInlineDecorations, paintFormFieldShell, pointInFormFieldRect } from './form_field_shell'
import { builtInIconCatalog, builtInIconCategoryLabels, paintIconGlyph, type IconName } from './icon'
import { PopoverPopup } from './popover'
import { RenderScrollViewer } from './scroll_view'
import { RenderSearchBox } from './search_box'

export interface IconPickerOptions extends RenderBoxOptions {
  value?: IconName | null
  placeholder?: string
  columns?: number
  iconSize?: number
  clearable?: boolean
  disabled?: boolean
  readonly?: boolean
  onChange?: (value: IconName | null) => void
}

const icons = builtInIconCatalog.map(({ name, category }) => ({
  name, keywords: name.toLowerCase() + ' ' + builtInIconCategoryLabels[category].toLowerCase(),
}))

class IconGrid extends RenderBox {
  names: IconName[] = []
  active = -1
  selected: IconName | null = null
  private pointer?: Offset
  private viewport?: ScrollViewport
  private ownerKey?: PointerKey
  get hovered(): number { return this.pointer ? this.indexAt(this.pointer) : -1 }
  clearHover(): void { this.pointer = undefined }

  setScrollViewport(viewport: ScrollViewport): void {
    if (this.viewport?.scrollY !== viewport.scrollY) this.onPointerCancel()
    this.viewport = viewport
  }

  columns = 1
  private pressed = -1
  readonly cell: number

  constructor(readonly count: number, readonly iconSize: number, readonly choose: (name: IconName) => void) {
    super()
    this.cell = Math.max(32, iconSize + 16)
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints): void {
    const width = Math.min(constraints.maxWidth, this.count * this.cell)
    this.columns = Math.max(1, Math.min(this.count, Math.floor(width / this.cell)))
    this.size = constrainSize(constraints, { width, height: Math.max(1, Math.ceil(this.names.length / this.columns)) * this.cell })
  }

  private indexAt(point: Offset): number {
    if (!this.hitTest(point) || !this.size.width) return -1
    const col = Math.floor((point.x - this.globalOffset.x) * this.columns / this.size.width)
    const row = Math.floor((point.y - this.globalOffset.y) / this.cell)
    const i = row * this.columns + col
    return col >= 0 && col < this.columns && i >= 0 && i < this.names.length ? i : -1
  }

  override cursorAt(point: Offset) { return this.indexAt(point) >= 0 ? 'pointer' : undefined }

  onPointerDown(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event) || this.ownerKey) return
    this.ownerKey = pointerKey(event)
    this.pressed = this.indexAt(event.position)
  }

  onPointerMove(event: PointerEvent): void {
    const previous = this.hovered
    this.pointer = event.position
    if (previous !== this.hovered) this.markNeedsPaint()
  }

  onPointerLeave(): void {
    this.clearHover()
    this.markNeedsPaint()
  }

  onPointerCancel(): void {
    this.ownerKey = undefined
    this.pressed = -1
  }

  onPointerUp(event: PointerEvent): void {
    if (this.ownerKey !== pointerKey(event)) return
    const i = this.pressed
    this.onPointerCancel()
    if (i >= 0 && i === this.indexAt(event.position) && isPrimaryPointerButton(event)) this.choose(this.names[i]!)
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const dl = new DrawList(context)
    const theme = context.theme
    if (!this.names.length) {
      dl.fillText('无匹配图标', offset.x + this.size.width / 2, offset.y + this.cell / 2,
        theme.textSecondary, theme.fontSize, theme.fontFamily, 'center', 'middle')
      return
    }
    const scroll = this.viewport
    if (!scroll) return
    const hovered = this.hovered
    const first = Math.floor(scroll.scrollY / this.cell) * this.columns
    const end = Math.min(this.names.length, Math.ceil((scroll.scrollY + scroll.viewHeight) / this.cell) * this.columns)
    const w = this.size.width / this.columns
    const size = Math.min(w, this.iconSize)
    for (let i = first; i < end; i++) {
      const x = offset.x + i % this.columns * w
      const y = offset.y + Math.floor(i / this.columns) * this.cell
      const name = this.names[i]!
      const selected = name === this.selected
      if (selected || i === hovered) dl.fillRect(x + 2, y + 2, w - 4, this.cell - 4,
        selected ? theme.selectionBg : theme.stateHoverOverlay, 4)
      if (i === this.active) dl.strokeRect(x + 2, y + 2, w - 4, this.cell - 4, theme.focusBorder, 1, 4)
      paintIconGlyph(context, { name, size, x: x + (w - size) / 2, y: y + (this.cell - size) / 2,
        color: selected ? theme.textAccent : theme.textPrimary })
    }
  }
}

class IconSearchBox extends RenderSearchBox {
  protected override handleEditingKey(event: KeyboardEvent): boolean {
    return this.onKeyDown?.(event) === true
  }
}

class IconPanel extends RenderBox {
  readonly search: RenderSearchBox
  readonly grid: IconGrid
  readonly viewer: RenderScrollViewer
  private reveal = false

  constructor(count: number, size: number, choose: (icon: IconName) => void) {
    super()
    this.grid = new IconGrid(count, size, choose)
    this.viewer = new RenderScrollViewer({ child: this.grid })
    this.search = new IconSearchBox({ value: '', placeholder: '搜索图标名称或分类',
      onChange: text => this.filter(text), onSearch: () => this.confirm(),
      onKeyDown: e => this.navigate(e) })
    this.search.parent = this
    this.viewer.parent = this
  }

  reset(selected: IconName | null): void {
    this.search.value = ''
    this.grid.selected = selected
    this.filter('')
  }

  private filter(query: string): void {
    const q = query.trim().toLowerCase()
    const grid = this.grid
    grid.names = icons.filter(icon => icon.keywords.includes(q)).map(icon => icon.name)
    grid.active = grid.names.length ? Math.max(0, grid.selected ? grid.names.indexOf(grid.selected) : 0) : -1
    grid.clearHover()
    grid.onPointerCancel()
    grid.markNeedsLayout()
    this.reveal = true
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  private confirm(): void {
    const name = this.grid.names[this.grid.active]
    if (name) this.grid.choose(name)
  }

  private navigate(event: KeyboardEvent): boolean {
    if (isImeCompositionKey(event) || this.search.isComposing || event.altKey || event.ctrlKey || event.metaKey) return false
    const grid = this.grid
    const step = event.key === 'ArrowDown' ? grid.columns : event.key === 'ArrowUp' ? -grid.columns :
      event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (!step || !grid.names.length) return false
    event.preventDefault()
    grid.active = Math.min(grid.names.length - 1, Math.max(0, grid.active + step))
    grid.clearHover()
    this.revealActive()
    this.markNeedsPaint()
    return true
  }

  private revealActive(): void {
    const { grid, viewer } = this
    const top = Math.floor(Math.max(0, grid.active) / grid.columns) * grid.cell
    if (top < viewer.scrollY) viewer.scrollY = top
    else if (top + grid.cell > viewer.scrollY + viewer.size.height) viewer.scrollY = top + grid.cell - viewer.size.height
  }

  visitChildren(visitor: (child: RenderObject) => void): void {
    visitor(this.search)
    visitor(this.viewer)
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const h = context.theme.controlHeight
    this.size = constrainSize(constraints, { width: this.grid.count * this.grid.cell + 16, height: 2 * h + this.grid.cell * 6 + 8 })
    const { width, height } = this.size
    const line = Math.min(h, height / 3)
    this.search.layout({ minWidth: width, maxWidth: width, minHeight: line, maxHeight: line }, true, context)
    const body = Math.max(0, height - 2 * line - 6)
    this.viewer.layout({ minWidth: width, maxWidth: width, minHeight: body, maxHeight: body }, true, context)
    this.viewer.offset = { x: 0, y: line + 6 }
    if (this.reveal && context.pass !== 'measure') {
      this.reveal = false
      this.revealActive()
    }
  }

  performPaint(context: PaintContext, offset: Offset): void {
    this.search.paint(context, offset)
    this.viewer.paint(context, { x: offset.x, y: offset.y + this.viewer.offset.y })
    const grid = this.grid
    const text = grid.names[grid.hovered] ?? grid.names[grid.active] ?? ''
    paintSingleLineText(new DrawList(context), { text, x: offset.x + 4,
      y: offset.y + this.size.height - this.search.size.height / 2, maxWidth: Math.max(0, this.size.width - 8),
      color: context.theme.textSecondary, fontSize: context.theme.fontSize, fontFamily: context.theme.fontFamily })
  }
}

class IconPickerPopup extends PopoverPopup {
  private lastBounds?: { x: number; y: number; width: number; height: number }

  entrancePaintBounds(context: PopupContext) {
    const { panelRect: r } = this.debugState(context)
    const style = derivePopupStyle(context.theme)
    const pad = Math.ceil(2 * style.shadowBlur + Math.max(Math.abs(style.shadowOffsetX), Math.abs(style.shadowOffsetY))) + 2
    const bounds = { x: r.x - pad, y: r.y - pad, width: r.width + pad * 2, height: r.height + pad * 2 }
    const old = this.lastBounds
    this.lastBounds = bounds
    if (old && (old.x !== bounds.x || old.y !== bounds.y || old.width !== bounds.width || old.height !== bounds.height)) return
    return bounds
  }

  protected override requestSurfacePaint(): void {
    // Preparing the filter while closed changes no pixels. Opening invalidates
    // the complete panel once its anchor and viewport are available.
    if (this.visible) this.requestPopupPaint()
  }

  protected override requestPopupPaint(fallback?: () => void): void {
    // On close the previous footprint must be erased, even if the anchor moved.
    if (!this.visible) return super.requestPopupPaint(fallback)
    PopupManager.instance.requestEntrancePaint(this, false, fallback)
  }

  override open(): void {
    this.lastBounds = undefined
    super.open()
  }
}

export class RenderIconPicker extends FocusableControl {
  static override debugTypeName = 'RenderIconPicker'
  private readonly panel: IconPanel
  private readonly popup: PopoverPopup
  private current: IconName | null
  private locked: boolean
  private pressed?: { key: PointerKey; part: 'clear' | 'open' }
  private hovered = false
  readonly clearable: boolean
  readonly placeholder: string
  onChange?: (value: IconName | null) => void

  constructor(options: IconPickerOptions = {}) {
    super(options)
    this.current = options.value ?? null
    this.locked = !!options.readonly
    this.clearable = options.clearable ?? true
    this.placeholder = options.placeholder ?? '选择图标'
    this.onChange = options.onChange
    const columns = Math.min(24, Math.max(1, Math.floor(options.columns || 8)))
    const size = Math.min(64, Math.max(8, options.iconSize || 18))
    this.panel = new IconPanel(columns, size, name => this.commit(name))
    this.popup = new IconPickerPopup({ anchor: this, content: this.panel, width: Math.max(180, columns * this.panel.grid.cell + 40),
      onClose: () => { this.pressed = undefined; this.markNeedsPaint() } })
  }

  get value(): IconName | null { return this.current }
  set value(value: IconName | null) {
    this.close()
    this.current = value
    this.markNeedsPaint()
  }
  get disabled(): boolean { return this.isDisabled }
  set disabled(value: boolean) {
    if (value) {
      this.pressed = undefined
      this.hovered = false
      this.close()
    }
    this.setDisabledState(value)
  }
  get readonly(): boolean { return this.locked }
  set readonly(value: boolean) {
    if (value) {
      this.pressed = undefined
      this.hovered = false
      this.close()
    }
    this.locked = value
    this.markNeedsPaint()
    this.owner?.invalidateCursor(this)
  }
  get isOpen(): boolean { return this.popup.visible }

  [GET_POPUP_ANCHOR_RECT]() { return { ...this.globalOffset, ...this.size } }

  open(): void {
    if (this.disabled || this.locked || !this.visible || this.isOpen) return
    this.requestFocus()
    this.panel.reset(this.current)
    this.popup.open()
    this.panel.search.requestFocus()
    this.markNeedsPaint()
  }

  close(): void {
    this.pressed = undefined
    this.popup.close()
  }

  private commit(value: IconName | null): void {
    if (this.disabled || this.locked) return
    this.close()
    if (value === this.current) return
    this.value = value
    this.onChange?.(value)
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    this.size = constrainSize(constraints, { width: 210, height: context.theme.controlHeight })
  }

  private inline(offset: Offset) {
    return layoutFormFieldInlineContent(deriveTextInputStyle(this.currentTheme), offset, this.size.width, this.size.height, {
      leadingIcon: this.current ?? undefined, showClearButton: this.clearable && !!this.current && !this.locked && !this.disabled,
      reserveTrailingWidth: this.currentTheme.fontSize,
    })
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const dl = new DrawList(context)
    const style = deriveTextInputStyle(context.theme)
    paintFormFieldShell(context, offset, this.size.width, this.size.height, {
      focused: this.isFocused || this.isOpen, hovered: this.hovered, disabled: this.disabled, readonly: this.locked, trigger: true,
    }, dl)
    const layout = this.inline(offset)
    paintFormFieldInlineDecorations(context, layout, {
      leadingIcon: this.current ?? undefined, trailingIcon: this.locked ? 'lock' : 'chevron-down',
      showClearButton: !!layout.clearRect, disabled: this.disabled,
    })
    paintSingleLineText(dl, { text: this.current ?? this.placeholder, x: layout.valueRect.x,
      y: offset.y + this.size.height / 2, maxWidth: layout.valueRect.w,
      color: this.disabled ? style.textDisabled : this.current ? style.text : style.placeholderText,
      fontSize: style.fontSize, fontFamily: style.fontFamily })
  }

  override cursorAt(_position: Offset) {
    return this.disabled ? this.inactiveCursor() : this.locked ? 'default' : 'pointer'
  }

  private part(point: Offset) {
    return pointInFormFieldRect(this.inline(this.globalOffset).clearRect, point) ? 'clear' : 'open'
  }

  onPointerDown(event: PointerEvent): void {
    if (isPrimaryPointerButton(event) && !this.locked && !this.disabled && this.hitTest(event.position)) {
      this.requestFocus()
      this.pressed = { key: pointerKey(event), part: this.part(event.position) }
    }
  }
  onPointerMove(): void {
    if (!this.hovered && !this.disabled && !this.locked) { this.hovered = true; this.markNeedsPaint() }
  }
  onPointerLeave(): void { this.hovered = false; this.pressed = undefined; this.markNeedsPaint() }
  onPointerCancel(): void { this.pressed = undefined }
  onPointerUp(event: PointerEvent): void {
    if (this.pressed?.key !== pointerKey(event)) return
    const pressed = this.pressed.part
    this.pressed = undefined
    if (!pressed || !isPrimaryPointerButton(event) || !this.hitTest(event.position) || pressed !== this.part(event.position)) return
    if (pressed === 'clear') this.commit(null)
    else this.open()
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (this.disabled || this.locked || isImeCompositionKey(event)) return false
    if (event.key === 'Delete' && this.clearable) this.commit(null)
    else if (['Enter', ' ', 'ArrowDown'].includes(event.key)) this.open()
    else return false
    event.preventDefault()
    return true
  }

  protected override onVisibilityChanged(visible: boolean): void {
    if (!visible) this.close()
    super.onVisibilityChanged(visible)
  }

  override detach(): void {
    this.close()
    super.detach()
  }

  override dispose(): void {
    this.popup.disposePopup()
    this.panel.dispose()
    this.onChange = undefined
    super.dispose()
  }
}
