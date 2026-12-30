import { FocusManager, FocusRegistration } from '../core/focus_manager'
import { isImeCompositionKey } from '../core/keyboard_event'
import { unionRect } from '../core/geometry'
import { isPrimaryPointerButton, type PointerActivationEvent, type PointerEvent } from '../gestures/hit_test'
import { hasPointerListeners } from '../gestures/pointer_event_listeners'
import { pointerKey, type PointerKey } from '../gestures/pointer_identity'
import { paintFocusRing } from './focusable_control'
import { paintIconGlyph, type IconName } from './icon'
import { deriveComponentPolicy } from '../theme/component_policy'
import { surfaceFinish } from '../rendering/surface_material'
import { TextMeasurer } from '../core/text_measurer'
import { RenderObject, constrainSize, type BoxConstraints, type LayoutContext, type Offset } from '../core/render_object'
import { RenderBox, replaceBoxChild, resolveChildLayout, type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext, PaintSurface } from '../rendering/paint_context'
import type { ResolvedTheme } from '../theme/theme'
import { blendColor, deriveCardStyle, type CardStyleTokens, type CardVariant } from '../theme/component_styles'
import { resolveControlSurfaceOptions, surfaceFrame, surfaceInnerClip, surfacePaintBounds } from './surface_appearance'

export type RenderCardStyleOverrides = Partial<Pick<
  CardStyleTokens,
  | 'backgroundColor'
  | 'borderColor'
  | 'borderWidth'
  | 'borderRadius'
  | 'padding'
  | 'shadowColor'
  | 'shadowBlur'
  | 'shadowOffsetX'
  | 'shadowOffsetY'
  | 'highlightColor'
  | 'highlightWidth'
>>

export interface RenderCardOptions extends RenderBoxOptions {
  title: string
  description?: string
  child?: RenderBox
  actions?: RenderBox
  variant?: CardVariant
  style?: RenderCardStyleOverrides
  icon?: IconName
  clickable?: boolean
  onClick?: () => void
  selected?: boolean
  disabled?: boolean
  hoverStyle?: Pick<RenderCardStyleOverrides, 'backgroundColor' | 'borderColor' | 'shadowColor' | 'shadowBlur' | 'shadowOffsetX' | 'shadowOffsetY'>
}

export class RenderCard extends RenderBox {
  static override debugTypeName = 'RenderCard'
  override get paintBounds() {
    const style = deriveCardStyle(this.currentTheme, this.variant)
    const overrides = this.styleOverrides
    const normal = surfacePaintBounds(super.paintBounds, overrides.shadowBlur ?? style.shadowBlur,
      overrides.shadowOffsetX ?? style.shadowOffsetX, overrides.shadowOffsetY ?? style.shadowOffsetY)
    const hover = this.hoverStyle
    if (!hover) return normal
    return unionRect(normal, surfacePaintBounds(super.paintBounds, hover.shadowBlur ?? overrides.shadowBlur ?? style.shadowBlur,
      hover.shadowOffsetX ?? overrides.shadowOffsetX ?? style.shadowOffsetX, hover.shadowOffsetY ?? overrides.shadowOffsetY ?? style.shadowOffsetY))
  }

  title: string
  description: string
  child?: RenderBox
  actions?: RenderBox
  variant: CardVariant
  styleOverrides: RenderCardStyleOverrides

  readonly icon?: IconName
  readonly hoverStyle?: RenderCardOptions['hoverStyle']
  private _clickable?: boolean
  private _onClick?: () => void
  private _disabled = false
  private _selected = false
  private _focused = false
  private _hovered = false
  private _pressed?: PointerKey
  private _released?: PointerKey
  private _registration?: FocusRegistration
  private _headerHeight = 0
  private _headerTextClipWidth = 0

  constructor(options: RenderCardOptions) {
    super(options)
    this.title = options.title
    this.description = options.description ?? ''
    this.child = options.child
    this.actions = options.actions
    this.variant = options.variant ?? 'default'
    this.styleOverrides = options.style ?? {}
    this.icon = options.icon
    this.hoverStyle = options.hoverStyle
    this._clickable = options.clickable
    this._onClick = options.onClick
    this._selected = options.selected ?? false
    this._disabled = options.disabled ?? false
    if (this.clickable) this.syncInteraction()
    if (this.child) this.child.parent = this
    if (this.actions) this.actions.parent = this
  }

  get clickable(): boolean { return this._clickable ?? !!this._onClick }
  set clickable(value: boolean) {
    this._clickable = value
    this.syncInteraction()
  }
  get onClick() { return this._onClick }
  set onClick(value: (() => void) | undefined) {
    this._onClick = value
    this.syncInteraction()
  }
  get selected() { return this._selected }
  set selected(value: boolean) {
    if (this._selected === value) return
    this._selected = value
    this.markNeedsPaint()
  }
  get disabled() { return this._disabled }
  set disabled(value: boolean) {
    if (this._disabled === value) return
    this._disabled = value
    this.syncInteraction()
  }

  private get active() { return this.clickable && !this.disabled && this.visible }

  private syncInteraction(): void {
    this.resetPress()
    if (this.active) {
      this._registration ??= new FocusRegistration(this)
      this._registration.refresh()
    } else {
      this._hovered = false
      this._registration?.release()
      this._focused = false
    }
    this.owner?.invalidateCursor(this)
    this.markNeedsPaint()
  }

  get isFocused() { return this._focused }

  focusIn(): void {
    if (!this.active) return
    this._focused = true
    this.markNeedsPaint()
  }

  focusOut(): void {
    this._focused = false
    this.resetPress()
    this.markNeedsPaint()
  }

  override cursorAt(position: Offset) {
    if (!this.clickable) return super.cursorAt(position)
    return this.disabled ? this.inactiveCursor() : this.cursor ?? 'pointer'
  }

  private ownsHit(event: PointerEvent): boolean {
    const path = event.path?.path
    if (!path) return this.hitTest(event.position)
    for (let i = path.length - 1; i >= 0; i--) {
      const target = path[i]!.target
      if (target === this) return true
      // Hover observers and analytics alone do not own the click.
      if (target === this.actions || target.onPointerActivate ||
          (target.hasPointerEventListeners && hasPointerListeners(target, ['pointerdown', 'pointerup', 'pointeractivate', 'dblclick'])) ||
          target.onPointerDown || target.onPointerUp || target.onDoubleClick || target.onWheel) return false
    }
    return false
  }

  get onPointerDown() { return this.clickable ? this.pointerDown : undefined }

  private pointerDown(event: PointerEvent): void {
    if (!this.active || !isPrimaryPointerButton(event) || !this.ownsHit(event) || this._pressed) return
    this._released = undefined
    this._pressed = pointerKey(event)
    if (FocusManager.available) FocusManager.instance.setFocus(this)
    this.markNeedsPaint()
  }

  get onPointerMove() { return this.clickable ? this.pointerMove : undefined }

  private pointerMove(event: PointerEvent): void {
    if (!this.active) return
    const hovered = this.ownsHit(event) && this.hitTest(event.position)
    if (hovered === this._hovered) return
    this._hovered = hovered
    this.markNeedsPaint()
  }

  get onPointerUp() { return this.clickable ? this.pointerUp : undefined }

  private pointerUp(event: PointerEvent): void {
    if (!this._pressed || this._pressed !== pointerKey(event)) return
    this._released = this.ownsHit(event) && this.hitTest(event.position) ? this._pressed : undefined
    this._pressed = undefined
    this.markNeedsPaint()
  }

  private resetPress(): void {
    this._pressed = undefined
    this._released = undefined
  }

  get onPointerCancel() { return this.clickable ? this.pointerCancel : undefined }

  private pointerCancel(event: PointerEvent): void {
    if (this._pressed && this._pressed !== pointerKey(event)) return
    this.pointerLeave()
  }

  get onPointerLeave() { return this.clickable ? this.pointerLeave : undefined }

  private pointerLeave(): void {
    if (!this._hovered && !this._pressed) return
    this._hovered = false
    this.resetPress()
    this.markNeedsPaint()
  }

  get onPointerActivate() { return this.active ? this.activateCard : undefined }

  private activateCard(event: PointerActivationEvent): void {
    if (event.targetEntry.target !== this || this._released !== pointerKey(event)) return
    this._released = undefined
    if (this.active) this._onClick?.()
  }

  onKeyDown(event: KeyboardEvent): boolean {
    if (!this.active || !this.isFocused || event.altKey || event.ctrlKey || event.metaKey ||
        isImeCompositionKey(event) || (event.key !== 'Enter' && event.key !== ' ')) return false
    event.preventDefault()
    if (!event.repeat) this._onClick?.()
    return true
  }

  protected override onVisibilityChanged(): void { this.syncInteraction() }

  protected override onAncestorHidden(): void {
    this.pointerLeave()
    this.resetPress()
  }

  override dispose(): void {
    this._registration?.release()
    this._onClick = undefined
    this.resetPress()
    super.dispose()
  }

  protected override get supportsAdorners(): boolean {
    return true
  }

  setChild(child?: RenderBox): void {
    replaceBoxChild(this, this.child, child, value => { this.child = value })
  }

  setActions(actions?: RenderBox): void {
    replaceBoxChild(this, this.actions, actions, value => { this.actions = value })
  }

  visitChildren(visitor: (child: RenderObject) => void): void {
    this.visitManagedChildren(visitor, () => {
      if (this.actions) visitor(this.actions)
      if (this.child) visitor(this.child)
    })
  }

  override visitContentChildren(visitor: (child: RenderObject) => void): void {
    if (this.actions) visitor(this.actions)
    if (this.child) visitor(this.child)
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const style = this._resolveStyle(context)
    const maxWidth = Math.max(0, (constraints.maxWidth === Infinity ? 400 : constraints.maxWidth) - style.padding * 2)
    const titleWidth = TextMeasurer.measureWidth(
      this.title,
      style.titleFontSize,
      context.theme.fontFamily,
      style.titleFontWeight,
    )
    const descriptionWidth = this.description
      ? TextMeasurer.measureWidth(
          this.description,
          style.descriptionFontSize,
          context.theme.fontFamily,
          style.descriptionFontWeight,
        )
      : 0

    let headerTextHeight = style.titleLineHeight
    if (this.description) {
      headerTextHeight += style.headerGap + style.descriptionLineHeight
    }

    let actionsWidth = 0
    let actionsHeight = 0
    const actionsParticipates = this.actions?.participatesInLayout ?? false
    if (actionsParticipates && this.actions) {
      this.actions.layout({ minWidth: 0, maxWidth, minHeight: 0, maxHeight: constraints.maxHeight }, true, context)
      actionsWidth = this.actions.outerSize.width
      actionsHeight = this.actions.outerSize.height
    }

    const headerGap = style.contentGap
    const textNaturalWidth = Math.max(titleWidth + (this.icon ? style.titleFontSize + 6 : 0), descriptionWidth)
    const actionTextLaneMin = Math.min(textNaturalWidth, Math.max(48, Math.min(160, maxWidth * 0.4)))
    const stackActions = actionsWidth > 0 && maxWidth - actionsWidth - headerGap < actionTextLaneMin

    this._headerHeight = stackActions
      ? headerTextHeight + style.headerGap + actionsHeight
      : Math.max(headerTextHeight, actionsHeight)
    const childParticipates = this.child?.participatesInLayout ?? false
    const contentY = style.padding + this._headerHeight + (childParticipates ? style.contentGap : 0)
    let childWidth = 0
    let childHeight = 0
    if (childParticipates && this.child) {
      const availableHeight = Math.max(0, constraints.maxHeight - contentY - style.padding)
      const childLayout = resolveChildLayout(this.child, {
        minWidth: maxWidth,
        maxWidth,
        minHeight: Number.isFinite(availableHeight) ? availableHeight : 0,
        maxHeight: availableHeight,
      }, 'start', 'start')
      this.child.layout(childLayout.constraints, true, context)
      childWidth = this.child.outerSize.width
      childHeight = this.child.outerSize.height
    }

    const width = Math.max(textNaturalWidth, childWidth, actionsWidth) + style.padding * 2
    const height = style.padding * 2 + this._headerHeight + (childParticipates ? style.contentGap + childHeight : 0)
    this.size = constrainSize(constraints, { width, height })

    const actualMaxWidth = Math.max(0, this.size.width - style.padding * 2)
    if (childParticipates && this.child) {
      this.child.positionInSlot({
        x: style.padding,
        y: contentY,
        width: actualMaxWidth,
        height: childHeight,
      }, this.child.resolveHorizontalAlignment('start'), 'start')
    }
    if (actionsParticipates && this.actions) {
      const actionSlot = stackActions
        ? {
            x: style.padding,
            y: style.padding + headerTextHeight + style.headerGap,
            width: actionsWidth,
            height: actionsHeight,
          }
        : {
            x: style.padding + Math.max(0, actualMaxWidth - actionsWidth),
            y: style.padding,
            width: actionsWidth,
            height: this._headerHeight,
          }
      this.actions.positionInSlot(
        actionSlot,
        this.actions.resolveHorizontalAlignment('start'),
        this.actions.resolveVerticalAlignment(stackActions ? 'start' : 'center'),
      )
    }
    this._headerTextClipWidth = stackActions || actionsWidth === 0
      ? actualMaxWidth
      : Math.max(0, (this.actions ? this.actions.offset.x - style.padding : actualMaxWidth) - headerGap)
  }

  protected override resolvePaintSurface(theme: ResolvedTheme): PaintSurface {
    const defaults = deriveCardStyle(theme, this.variant)
    const style = this.selected || this._hovered || this._pressed ? this._resolveStyle({ theme }) : this.styleOverrides
    const background = style.backgroundColor ?? defaults.backgroundColor
    const highlight = (style.highlightWidth ?? defaults.highlightWidth) > 0 &&
      (style.highlightColor ?? defaults.highlightColor).a > 0
    const composed = background.a > 0 && !highlight && surfaceFinish(theme, 'elevated')?.sheen
    return { background, kind: composed ? 'composed' : 'solid' }
  }

  private contentClip(origin: Offset, style: CardStyleTokens) {
    const inset = style.highlightWidth > 0 && style.highlightColor.a > 0
      ? Math.max(style.borderWidth, 1 + style.highlightWidth) : style.borderWidth
    const { radius, borderWidth } = surfaceFrame(this.size.width, this.size.height, style.borderRadius, inset)
    if (!radius && !borderWidth && this.size.width > 0 && this.size.height > 0) return
    return surfaceInnerClip({ ...origin, ...this.size }, radius, borderWidth)
  }

  override getContentClip(origin = this.globalOffset, theme = this.currentTheme) {
    return this.contentClip(origin, this._resolveStyle({ theme }))
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const style = this._resolveStyle(context)
    const dl = new DrawList(context)
    if (style.shadowBlur > 0 && style.shadowColor.a > 0) {
      dl.outerShadow(
        offset.x,
        offset.y,
        this.size.width,
        this.size.height,
        style.shadowBlur,
        style.shadowColor,
        style.borderRadius,
        style.shadowOffsetX,
        style.shadowOffsetY,
      )
    }
    const hasExplicitHighlight = style.highlightWidth > 0 && style.highlightColor.a > 0
    dl.fillAndStrokeRect(
      offset.x,
      offset.y,
      this.size.width,
      this.size.height,
      style.backgroundColor,
      style.borderWidth > 0 ? style.borderColor : undefined,
      style.borderWidth,
      style.borderRadius,
      hasExplicitHighlight ? { hairline: true } : surfaceFinish(context.theme, 'elevated') ??
        resolveControlSurfaceOptions(style.backgroundColor, style.borderColor, { interactive: false, ...deriveComponentPolicy(context.theme).controlSurface }),
    )
    if (hasExplicitHighlight && this.size.width > 2 && this.size.height > 2) {
      dl.strokeRect(
        offset.x + 1,
        offset.y + 1,
        this.size.width - 2,
        this.size.height - 2,
        style.highlightColor,
        style.highlightWidth,
        Math.max(0, style.borderRadius - 1),
      )
    }
    const textClipWidth = Math.max(0, Math.min(this.size.width - style.padding * 2, this._headerTextClipWidth))
    dl.pushClip(offset.x + style.padding, offset.y + style.padding, textClipWidth, this._headerHeight)
    try {
      this.paintHeader(dl, context, offset, style)
    } finally {
      dl.popClip()
    }
    if (this.actions || this.child) {
      const clip = this.contentClip(offset, style)
      if (!clip) this.paintContentChildren(context, offset)
      else if (clip.width > 0 && clip.height > 0) this.paintClippedChildren(context, offset, clip)
    }
    if (this.isFocused && this.active) {
      paintFocusRing(dl, context.theme.focusBorder, offset.x, offset.y, this.size.width, this.size.height, style.borderRadius)
    }
    this.paintAdornerChildren(context, offset)
  }

  private paintHeader(dl: DrawList, context: PaintContext, offset: Offset, style: CardStyleTokens) {
    const titleY = offset.y + style.padding + style.titleLineHeight / 2
    if (this.icon) paintIconGlyph(context, {
      name: this.icon, x: offset.x + style.padding, y: titleY - style.titleFontSize / 2,
      size: style.titleFontSize, color: style.titleColor,
    })
    dl.fillText(
      this.title,
      offset.x + style.padding + (this.icon ? style.titleFontSize + 6 : 0),
      titleY,
      style.titleColor,
      style.titleFontSize,
      context.theme.fontFamily,
      'left',
      'middle',
      style.titleFontWeight,
    )
    if (this.description) {
      dl.fillText(
        this.description,
        offset.x + style.padding,
        offset.y + style.padding + style.titleLineHeight + style.headerGap + style.descriptionLineHeight / 2,
        style.descriptionColor,
        style.descriptionFontSize,
        context.theme.fontFamily,
        'left',
        'middle',
        style.descriptionFontWeight,
      )
    }
  }

  private _resolveStyle(context: LayoutContext | PaintContext): CardStyleTokens {
    const { theme } = context
    const style = { ...deriveCardStyle(theme, this.variant), ...this.styleOverrides }
    if (this.selected) {
      style.backgroundColor = blendColor(style.backgroundColor, theme.selectionBg, 0.65)
      style.borderColor = theme.focusBorder
      style.borderWidth = Math.max(1, style.borderWidth)
    }
    if (this.disabled) {
      style.titleColor = style.descriptionColor = theme.textDisabled
    } else if (this.active && (this._hovered || this._pressed)) {
      style.backgroundColor = blendColor(style.backgroundColor, theme.textAccent, 0.06)
      style.borderColor = theme.focusBorder
      Object.assign(style, this.hoverStyle)
      if (this._pressed) style.backgroundColor = blendColor(style.backgroundColor, theme.textAccent, 0.12)
    }
    return style
  }
}
