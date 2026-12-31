import { deriveControlFinish } from '../theme/control_finish'
import { TextMeasurer } from '../core/text_measurer'
import { constrainSize, type BoxConstraints, type LayoutContext, type Offset, type Rect, RenderObject } from '../core/render_object'
import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { wrapMeasuredTextLines } from '../rendering/text_block_layout'
import { fitSingleLineText } from '../rendering/text_painter'
import { deriveLabeledFieldStyle } from '../theme/component_styles'
import { paintFieldStatus, FIELD_UNIT, type FieldUnit, formFieldPaintContext, type FormFieldStatus, type FormFieldTextAlign } from './form_field_shell'
import { RenderValidationBadge } from './validation_badge'

export type FormFieldValidationDisplay = 'compact' | 'inline' | 'status-only' | 'none'
export type FormFieldMetaTone = 'default' | 'success' | 'warning' | 'danger'
export type FormFieldLabelOverflow = 'expand' | 'clip' | 'ellipsis'
export type FormFieldLabelPlacement = 'inline' | 'top'

export interface RenderFormFieldOptions extends RenderBoxOptions {
  label?: string
  helperText?: string
  child?: RenderBox
  unit?: string
  metaText?: string
  metaTone?: FormFieldMetaTone
  labelAlign?: FormFieldTextAlign
  labelWidth?: number
  labelGap?: number
  labelOverflow?: FormFieldLabelOverflow
  labelPlacement?: FormFieldLabelPlacement
  required?: boolean
  status?: FormFieldStatus
  message?: string
  validationDisplay?: FormFieldValidationDisplay
}

export class RenderFormField extends RenderBox {
  static override debugTypeName = 'RenderFormField'
  label: string
  child?: RenderBox
  private _unit = ''
  private _metaText = ''
  private _metaTone: FormFieldMetaTone = 'default'
  private _validationBadge?: RenderValidationBadge
  private _validationBadgeHost?: RenderBox
  private _labelAlign?: FormFieldTextAlign
  private _labelWidth?: number
  private _parentLabelWidthOverride?: number
  private _parentLabelOverflowOverride?: FormFieldLabelOverflow
  private _parentLabelPlacementOverride?: FormFieldLabelPlacement
  private _parentValidationDisplayOverride?: FormFieldValidationDisplay
  private _labelGap?: number
  private _labelOverflow: FormFieldLabelOverflow = 'expand'
  private _labelPlacement: FormFieldLabelPlacement = 'inline'
  private _required = false
  private _status: FormFieldStatus = 'default'
  private _helperText = ''
  private _feedbackLines: string[] = []
  private _message = ''
  private _validationDisplay: FormFieldValidationDisplay = 'compact'
  private _resolvedLabelWidth = 0
  private _resolvedLabelPlacement: FormFieldLabelPlacement = 'inline'
  private _paintLabelText = ''
  private _paintLabelWidth = 0
  private _labelOverflowed = false
  private _labelRowHeight = 0
  private _editorRowTop = 0
  private _rowHeight = 0
  private _childOuterRight = 0
  private _metaBelow = false
  private _hideMeta = false

  constructor(options: RenderFormFieldOptions) {
    super(options)
    this.label = options.label ?? ''
    this._helperText = options.helperText ?? ''
    this.child = options.child
    this._unit = options.unit ?? ''
    this._metaText = options.metaText ?? ''
    this._metaTone = options.metaTone ?? 'default'
    this._labelAlign = options.labelAlign
    this._labelWidth = options.labelWidth
    this._labelGap = options.labelGap
    this._labelOverflow = options.labelOverflow ?? 'expand'
    this._labelPlacement = options.labelPlacement ?? 'inline'
    this._required = options.required ?? false
    this._status = options.status ?? 'default'
    this._message = options.message ?? ''
    this._validationDisplay = options.validationDisplay ?? 'compact'
    if (this.child) this.child.parent = this
    this._syncValidationBadge()
    this._syncChildValidationState()
  }

  protected override get supportsAdorners(): boolean {
    return true
  }

  get labelAlign(): FormFieldTextAlign | undefined { return this._labelAlign }
  set labelAlign(value: FormFieldTextAlign | undefined) {
    if (this._labelAlign === value) return
    this._labelAlign = value
    this.markNeedsPaint()
  }

  get labelWidth(): number | undefined { return this._labelWidth }
  set labelWidth(value: number | undefined) {
    if (this._labelWidth === value) return
    this._labelWidth = value
    this.markNeedsLayout()
  }

  get parentLabelWidthOverride(): number | undefined { return this._parentLabelWidthOverride }
  setParentLabelWidthOverride(value: number | undefined, options: { markNeedsLayout?: boolean } = {}): void {
    if (this._parentLabelWidthOverride === value) return
    this._parentLabelWidthOverride = value
    if (options.markNeedsLayout ?? true) this.markNeedsLayout()
  }

  get parentLabelOverflowOverride(): FormFieldLabelOverflow | undefined { return this._parentLabelOverflowOverride }
  setParentLabelOverflowOverride(value: FormFieldLabelOverflow | undefined, options: { markNeedsLayout?: boolean } = {}): void {
    if (this._parentLabelOverflowOverride === value) return
    this._parentLabelOverflowOverride = value
    if (options.markNeedsLayout ?? true) this.markNeedsLayout()
  }

  get parentLabelPlacementOverride(): FormFieldLabelPlacement | undefined { return this._parentLabelPlacementOverride }
  setParentLabelPlacementOverride(value: FormFieldLabelPlacement | undefined, options: { markNeedsLayout?: boolean } = {}): void {
    if (this._parentLabelPlacementOverride === value) return
    this._parentLabelPlacementOverride = value
    if (options.markNeedsLayout ?? true) this.markNeedsLayout()
  }

  get parentValidationDisplayOverride(): FormFieldValidationDisplay | undefined { return this._parentValidationDisplayOverride }
  setParentValidationDisplayOverride(value: FormFieldValidationDisplay | undefined, options: { markNeedsLayout?: boolean } = {}): void {
    if (this._parentValidationDisplayOverride === value) return
    this._parentValidationDisplayOverride = value
    this._syncValidationBadge()
    this._syncChildValidationState()
    if (options.markNeedsLayout ?? true) this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get labelGap(): number | undefined { return this._labelGap }
  set labelGap(value: number | undefined) {
    if (this._labelGap === value) return
    this._labelGap = value
    this.markNeedsLayout()
  }

  get labelOverflow(): FormFieldLabelOverflow { return this._labelOverflow }
  set labelOverflow(value: FormFieldLabelOverflow) {
    if (this._labelOverflow === value) return
    this._labelOverflow = value
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get labelPlacement(): FormFieldLabelPlacement { return this._labelPlacement }
  set labelPlacement(value: FormFieldLabelPlacement) {
    if (this._labelPlacement === value) return
    this._labelPlacement = value
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get resolvedLabelPlacement(): FormFieldLabelPlacement { return this._resolvedLabelPlacement }
  get labelOverflowed(): boolean { return this._labelOverflowed }

  get required(): boolean { return this._required }
  set required(value: boolean) {
    if (this._required === value) return
    this._required = value
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get status(): FormFieldStatus { return this._status }
  set status(value: FormFieldStatus) {
    if (this._status === value) return
    this._status = value
    this._syncValidationBadge()
    this._syncChildValidationState()
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get helperText(): string { return this._helperText }
  set helperText(value: string) {
    if (this._helperText === value) return
    this._helperText = value
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  private get _hasInlineMessage(): boolean {
    return this._resolvedValidationDisplay() === 'inline' && !!this._message
  }

  get message(): string { return this._message }
  set message(value: string) {
    if (this._message === value) return
    this._message = value
    this._syncValidationBadge()
    this._syncChildValidationState()
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get validationDisplay(): FormFieldValidationDisplay { return this._validationDisplay }
  set validationDisplay(value: FormFieldValidationDisplay) {
    if (this._validationDisplay === value) return
    this._validationDisplay = value
    this._syncValidationBadge()
    this._syncChildValidationState()
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  get validationBadge(): RenderValidationBadge | undefined { return this._validationBadge }
  get metaText(): string { return this._metaText }
  set metaText(value: string) {
    if (this._metaText === value) return
    this._metaText = value
    this.markNeedsLayout()
    this.markNeedsPaint()
  }
  get metaTone(): FormFieldMetaTone { return this._metaTone }
  set metaTone(value: FormFieldMetaTone) {
    if (this._metaTone === value) return
    this._metaTone = value
    this.markNeedsPaint()
  }
  get unit(): string { return this._unit }
  set unit(value: string) {
    if (this._unit === value) return
    this._unit = value
    this.markNeedsLayout()
    this.markNeedsPaint()
  }

  setChild(child?: RenderBox): void {
    if (this.child === child) return
    if (this.child) {
      this.child.parent = undefined
      if (this.child.owner) this.child.detach()
    }
    this.child = child
    if (child) {
      child.parent = this
      if (this.owner && child.owner !== this.owner) child.attach(this.owner)
    }
    this._syncValidationBadge()
    this._syncChildValidationState()
    this.markNeedsLayout()
  }

  visitChildren(visitor: (child: RenderObject) => void): void {
    this.visitManagedChildren(visitor, () => {
      if (this.child) visitor(this.child)
    })
  }

  override visitContentChildren(visitor: (child: RenderObject) => void): void {
    if (this.child) visitor(this.child)
  }

  override getMinLayoutWidthHint(): number | undefined {
    return this.child?.getMinLayoutWidthHint() ?? super.getMinLayoutWidthHint()
  }

  /** @internal The reserved lane belongs to this field, never to the editor value. */
  [FIELD_UNIT]?: FieldUnit
  readonly isFieldHost = true
  private _indicatorLane = 0
  private _feedbackInset = 0
  private _externalUnitWidth = 0

  private _editorMinimum(context: LayoutContext): number {
    const hint = this.child?.getMinLayoutWidthHint()
    if (hint !== undefined) return hint
    return this.child && 'focusIn' in this.child ? context.theme.fontSize * 6 : 0
  }

  private _unitWidth(context: LayoutContext, style: ReturnType<typeof deriveLabeledFieldStyle>, integrated: boolean): number {
    if (!this._unit) return 0
    const finish = integrated && deriveControlFinish(context.theme)
    const measured = TextMeasurer.measureWidth(this._unit, style.unitFontSize, context.theme.fontFamily,
      finish ? context.theme.typography.labelFontWeight : undefined)
    if (finish) return Math.max(context.theme.fontSize * 3, Math.ceil(measured) + context.theme.framePadding * 2)
    return measured + style.unitGap * (integrated ? 2 : 1)
  }

  /** Width needed even after moving the label and metadata above/below the editor. */
  minimumStackedWidth(context: LayoutContext): number {
    const base = this._editorMinimum(context)
    const minimum = this.child && 'focusIn' in this.child ? Math.max(base, context.theme.fontSize * 8) : base
    if (!minimum || !this.child) return minimum
    if (!this._unit && !this._showsCompactIndicator()) return minimum + this.child.margin.left + this.child.margin.right
    const style = deriveLabeledFieldStyle(context.theme)
    const integrated = 'supportsFieldUnit' in this.child && this.child.supportsFieldUnit
    const unit = this._unitWidth(context, style, !!integrated)
    const badge = this._showsCompactIndicator() ? style.indicatorSize + style.indicatorGap : 0
    return minimum + unit + badge + this.child.margin.left + this.child.margin.right
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    if (context.pass !== 'measure') this._syncValidationBadge()
    const style = deriveLabeledFieldStyle(context.theme)
    const labelWidth = this._parentLabelWidthOverride ?? this._labelWidth ?? style.labelWidth
    const gap = this.label ? this._labelGap ?? style.labelGap : 0
    const naturalLabelWidth = TextMeasurer.measureWidth(this.label, style.labelFontSize, context.theme.fontFamily, style.labelFontWeight)
    const requiredWidth = this._required
      ? TextMeasurer.measureWidth(' *', style.labelFontSize, context.theme.fontFamily)
      : 0
    let labelOverflow = this._parentLabelOverflowOverride ?? this._labelOverflow
    let labelPlacement = this.label ? this._parentLabelPlacementOverride ?? this._labelPlacement : 'inline'
    let inlineLabelWidth = labelOverflow === 'expand'
      ? Math.max(labelWidth, naturalLabelWidth + requiredWidth)
      : labelWidth
    const indicatorLane = this._showsCompactIndicator() ? style.indicatorSize + style.indicatorGap : 0
    const integrated = !!this._unit && this.child && 'supportsFieldUnit' in this.child && this.child.supportsFieldUnit
    const unitTotalWidth = this._unitWidth(context, style, !!integrated)
    const metaWidth = this._metaText
      ? TextMeasurer.measureWidth(this._metaText, style.metaFontSize, context.theme.fontFamily)
      : 0
    const preferredMeta = this._metaText ? style.metaGap + metaWidth : 0
    const minimum = this._editorMinimum(context) || (preferredMeta ? style.labelFontSize * 5 : 0)
    const inline = labelPlacement === 'inline' ? inlineLabelWidth + gap : 0
    const free = constraints.maxWidth - unitTotalWidth - indicatorLane
    const canStack = constraints.maxHeight >= style.labelLineHeight + gap + context.theme.controlHeight
    if (minimum > 0 && this.label && free - inline < minimum) {
      if (canStack) labelPlacement = 'top'
      else {
        inlineLabelWidth = Math.min(inlineLabelWidth, Math.max(requiredWidth, free - minimum - gap))
        labelOverflow = 'ellipsis'
      }
    }
    const below = preferredMeta > 0 && free - (labelPlacement === 'top' || !this.label ? 0 : inlineLabelWidth + gap) - preferredMeta < minimum
    const metaTotalWidth = below ? 0 : preferredMeta
    const extra = below && constraints.maxHeight >= context.theme.controlHeight + style.metaLineHeight + style.messageGap
      + (labelPlacement === 'top' ? style.labelLineHeight + gap : 0) ? style.metaLineHeight + style.messageGap : 0

    const editorRowTop = labelPlacement === 'top' ? style.labelLineHeight + gap : 0
    const resolvedLabelWidth = labelPlacement === 'top'
      ? constraints.maxWidth === Infinity
        ? Math.max(constraints.minWidth, naturalLabelWidth + requiredWidth)
        : constraints.maxWidth
      : this.label ? inlineLabelWidth : requiredWidth
    const editorX = labelPlacement === 'inline' ? resolvedLabelWidth + gap : 0
    const externalUnitWidth = integrated ? 0 : unitTotalWidth
    const maxWidth = Math.max(0, constraints.maxWidth - editorX - externalUnitWidth - metaTotalWidth - indicatorLane)
    if (context.pass !== 'measure') {
      this[FIELD_UNIT] = integrated ? { text: this._unit, width: unitTotalWidth } : undefined
      this._indicatorLane = indicatorLane
      this._externalUnitWidth = externalUnitWidth
    }
    const feedback = this._hasInlineMessage ? this._message : this._helperText
    const feedbackInset = this._hasInlineMessage && (this._status === 'error' || this._status === 'warning')
      ? style.indicatorSize + style.indicatorGap : 0
    const availableHeight = Math.max(0, constraints.maxHeight - editorRowTop - extra)
    const margin = this.child?.margin
    const availableWidth = Math.max(0, maxWidth - (margin?.left ?? 0) - (margin?.right ?? 0))
    const childBounds = { minWidth: 0, maxWidth, minHeight: 0, maxHeight: availableHeight }
    let lines: string[] = []
    let feedbackHeight = 0
    const wrapFeedback = (width: number) => {
      if (width <= feedbackInset) return
      lines = wrapMeasuredTextLines(feedback, width - feedbackInset,
        text => TextMeasurer.measureWidth(text, style.messageFontSize, context.theme.fontFamily))
      feedbackHeight = style.messageGap + lines.length * style.messageLineHeight
    }

    // Only bounded fields must reserve space before laying out a height-filling editor.
    if (feedback && this.child && Number.isFinite(availableHeight)) {
      const measured = this.child.measure(childBounds, context)
      wrapFeedback(Math.min(availableWidth, measured.width))
      const editorHeight = (this.child.height ?? context.theme.controlHeight) +
        this.child.margin.top + this.child.margin.bottom
      childBounds.maxHeight = Math.min(availableHeight, Math.max(editorHeight, availableHeight - feedbackHeight))
    }
    this.child?.layout(childBounds, true, context)
    const childWidth = this.child?.outerSize.width ?? 0
    const childHeight = this.child?.outerSize.height ?? 0
    if (feedback && (!this.child || !Number.isFinite(availableHeight))) {
      wrapFeedback(Math.min(availableWidth, this.child?.size.width ?? availableWidth))
    }

    const rowHeight = Math.max(
      labelPlacement === 'inline' && (this.label || this._required) ? style.labelLineHeight : 0,
      childHeight,
      this._unit ? style.unitLineHeight : 0,
      metaTotalWidth ? style.metaLineHeight : 0,
    )
    if (this.child) {
      this.child.positionInSlot({
        x: editorX,
        y: editorRowTop,
        width: childWidth,
        height: rowHeight,
      }, this.child.resolveHorizontalAlignment('start'), this.child.resolveVerticalAlignment('center'))
    }
    this.size = constrainSize(constraints, {
      width: Math.max(
        resolvedLabelWidth,
        (labelPlacement === 'inline' ? resolvedLabelWidth + (this.child ? gap : 0) : 0) +
          childWidth + externalUnitWidth + metaTotalWidth + indicatorLane,
      ),
      height: editorRowTop + rowHeight + feedbackHeight + extra,
    })
    if (context.pass === 'measure') return

    this._feedbackInset = feedbackInset
    this._metaBelow = extra > 0
    this._hideMeta = below && !extra
    this._feedbackLines = lines
    const labelTextWidth = Math.max(0, resolvedLabelWidth - requiredWidth)
    const fittedLabel = labelOverflow === 'ellipsis'
      ? fitSingleLineText(
          this.label,
          labelTextWidth,
          style.labelFontSize,
          context.theme.fontFamily,
          style.labelFontWeight,
        ).text
      : this.label
    this._resolvedLabelWidth = resolvedLabelWidth
    this._resolvedLabelPlacement = labelPlacement
    this._paintLabelText = fittedLabel
    this._paintLabelWidth = TextMeasurer.measureWidth(
      fittedLabel,
      style.labelFontSize,
      context.theme.fontFamily,
      style.labelFontWeight,
    )
    this._labelOverflowed = naturalLabelWidth > labelTextWidth
    this._labelRowHeight = labelPlacement === 'top' ? style.labelLineHeight : rowHeight
    this._editorRowTop = editorRowTop
    this._rowHeight = rowHeight
    this._childOuterRight = editorX + childWidth
    if (!this._labelOverflowed || labelOverflow !== 'ellipsis') this.tooltip = undefined
    this._layoutValidationBadge(context)
  }

  performPaint(context: PaintContext, offset: Offset): void {
    context = formFieldPaintContext(context, this.themeForLayoutMetrics(context.theme))
    const style = deriveLabeledFieldStyle(context.theme)
    const dl = new DrawList(context)
    const labelWidth = this._resolvedLabelWidth
    const rowHeight = this._rowHeight
    const labelRowHeight = this._labelRowHeight
    const requiredWidth = this._required
      ? TextMeasurer.measureWidth('*', style.labelFontSize, context.theme.fontFamily)
      : 0
    const labelTextWidth = Math.max(0, labelWidth - requiredWidth)
    const align = this._labelAlign ?? (this._resolvedLabelPlacement === 'top' ? 'left' : 'right')
    const labelX = offset.x + (align === 'right' ? labelTextWidth : align === 'center' ? labelTextWidth / 2 : 0)
    if (labelTextWidth > 0 && this._paintLabelText) {
      const clipLabel = this._paintLabelWidth > labelTextWidth || labelRowHeight < style.labelLineHeight
      if (clipLabel) dl.pushClip(offset.x, offset.y, labelTextWidth, labelRowHeight)
      dl.fillText(
        this._paintLabelText,
        labelX,
        offset.y + labelRowHeight / 2,
        style.labelColor,
        style.labelFontSize,
        context.theme.fontFamily,
        align,
        'middle', style.labelFontWeight,
      )
      if (clipLabel) dl.popClip()
    }
    if (this._required) {
      const textWidth = Math.min(this._paintLabelWidth, labelTextWidth)
      const markX = labelX + (align === 'left' ? textWidth : align === 'center' ? textWidth / 2 : 0)
      dl.fillText(
        '*',
        markX,
        offset.y + labelRowHeight / 2,
        style.labelRequiredColor,
        style.labelFontSize,
        context.theme.fontFamily,
        'left',
        'middle',
      )
    }
    if (this._unit && this.child && !this[FIELD_UNIT]) {
      dl.fillText(
        this._unit,
        offset.x + this._childOuterRight + this._indicatorLane + style.unitGap,
        offset.y + this._editorRowTop + rowHeight / 2,
        style.unitColor,
        style.unitFontSize,
        context.theme.fontFamily,
        'left',
        'middle',
      )
    }
    if (!this._hideMeta && this._metaText && this.child) {
      const unitOffset = this._indicatorLane + this._externalUnitWidth
      dl.fillText(
        this._metaBelow ? fitSingleLineText(this._metaText, this.size.width, style.metaFontSize, context.theme.fontFamily).text : this._metaText,
        offset.x + (this._metaBelow ? Math.min(this.child.offset.x, Math.max(0, this.size.width - TextMeasurer.measureWidth(this._metaText, style.metaFontSize, context.theme.fontFamily))) : this._childOuterRight + unitOffset + style.metaGap),
        offset.y + this._editorRowTop + (this._metaBelow ? rowHeight + style.messageGap + style.metaLineHeight / 2 : rowHeight / 2),
        style.metaColors[this._metaTone],
        style.metaFontSize,
        context.theme.fontFamily,
        'left',
        'middle',
      )
    }
    if (this._feedbackLines.length) {
      const x = this.child?.offset.x ?? 0
      const top = this._editorRowTop + rowHeight + style.messageGap + (this._metaBelow ? style.metaLineHeight + style.messageGap : 0)
      const color = this._hasInlineMessage ? style.statusColors[this._status] : style.statusColors.default
      const width = Math.min(this.child?.size.width ?? this.size.width, this.size.width - x)
      if (top < this.size.height && width > 0) {
        dl.pushClip(offset.x + x, offset.y + top, width, this.size.height - top)
        if (this._feedbackInset) paintFieldStatus(dl, this._status === 'error' ? 'error' : 'warning',
          offset.x + x, offset.y + top + (style.messageLineHeight - style.indicatorSize) / 2,
          style.indicatorSize, color)
        for (const [index, line] of this._feedbackLines.entries()) {
          dl.fillText(line, offset.x + x + this._feedbackInset, offset.y + top + (index + 0.5) * style.messageLineHeight,
            color, style.messageFontSize, context.theme.fontFamily, 'left', 'middle')
        }
        dl.popClip()
      }
    }
    super.performPaint(context, offset)
  }

  private _syncChildValidationState(): void {
    const target = this.child as { status?: FormFieldStatus } | undefined
    if (!target || !('status' in target)) return
    target.status = this._resolvedValidationDisplay() === 'none' ? 'default' : this._status
  }

  private _showsCompactIndicator(): boolean {
    return this.visible &&
      this._resolvedValidationDisplay() === 'compact' &&
      !!this.child &&
      !!this._message &&
      (this._status === 'error' || this._status === 'warning')
  }

  private _syncValidationBadge(): void {
    const nextVisible = this._showsCompactIndicator()
    if (!nextVisible) {
      this._detachValidationBadge()
      return
    }
    const status = this._status as Extract<FormFieldStatus, 'error' | 'warning'>
    if (!this._validationBadge) {
      this._validationBadge = new RenderValidationBadge({
        status,
        message: this._message,
      })
      this._validationBadge.setOffsetResolver(() => this._resolveValidationBadgeOffset())
    }
    this._validationBadge.status = status
    this._validationBadge.message = this._message

    const nextHost = this._resolveValidationBadgeHost()
    if (this._validationBadgeHost !== nextHost) {
      this._validationBadgeHost?.removeAdorner(this._validationBadge)
      this._validationBadgeHost = nextHost
      this._validationBadgeHost.addAdorner(this._validationBadge)
      this._updateValidationBadgeOffset()
    }
  }

  override dispose(): void {
    this.releaseExternalAdorners()
    super.dispose()
  }

  /** @internal Used by owning layout containers before structural release. */
  releaseExternalAdorners(): void {
    this._detachValidationBadge()
  }

  protected override onVisibilityChanged(visible: boolean): void {
    if (!visible) this.releaseExternalAdorners()
  }

  private _resolveValidationBadgeHost(): RenderBox {
    let current = this.parent
    while (current) {
      if (current instanceof RenderBox && current.canHostAdorners()) return current
      current = current.parent
    }
    return this
  }

  private _layoutValidationBadge(context: LayoutContext): void {
    if (!this._validationBadge) return
    this._validationBadge.layout({
      minWidth: 0,
      maxWidth: deriveLabeledFieldStyle(context.theme).indicatorSize,
      minHeight: 0,
      maxHeight: deriveLabeledFieldStyle(context.theme).indicatorSize,
    }, true, context)
    this._updateValidationBadgeOffset()
  }

  private _resolveValidationBadgeOffset(): Offset | null {
    if (!this._validationBadge || !this._validationBadgeHost || !this.child) return null
    const anchorOffset = this.offsetToAncestor(this._validationBadgeHost)
    if (!anchorOffset) return null
    if (this._indicatorLane) return {
      x: anchorOffset.x + this._childOuterRight + this._indicatorLane - this._validationBadge.size.width,
      y: anchorOffset.y + this.child.offset.y + (this.child.size.height - this._validationBadge.size.height) / 2,
    }
    const style = deriveLabeledFieldStyle(this.currentTheme)
    return {
      x: anchorOffset.x + this.child.offset.x + this.child.size.width - Math.round(style.indicatorSize * 0.35),
      y: anchorOffset.y + this.child.offset.y - Math.round(style.indicatorSize * 0.3),
    }
  }

  private _updateValidationBadgeOffset(): void {
    this._validationBadge?.syncToHostPosition()
  }

  private _detachValidationBadge(): void {
    if (!this._validationBadge) return
    const badge = this._validationBadge
    this._validationBadgeHost?.removeAdorner(badge)
    this._validationBadgeHost = undefined
    this._validationBadge = undefined
  }

  onPointerMove(event: import('../gestures/hit_test').PointerEvent): void {
    const labelOverflow = this._parentLabelOverflowOverride ?? this._labelOverflow
    const globalOffset = this.globalOffset
    const localPosition = event.localPosition ?? {
      x: event.position.x - globalOffset.x,
      y: event.position.y - globalOffset.y,
    }
    const overLabel = localPosition.x >= 0 &&
      localPosition.x <= this._resolvedLabelWidth &&
      localPosition.y >= 0 &&
      localPosition.y <= this._labelRowHeight
    this.tooltip = labelOverflow === 'ellipsis' && this._labelOverflowed && overLabel
      ? this.label
      : undefined
  }

  onPointerLeave(): void {
    this.tooltip = undefined
  }

  private _resolvedValidationDisplay(): FormFieldValidationDisplay {
    if (this._parentValidationDisplayOverride === 'status-only' &&
        !(this._message && (this._status === 'error' || this._status === 'warning'))) {
      return this._validationDisplay
    }
    return this._parentValidationDisplayOverride ?? this._validationDisplay
  }
}

// Keep labels and feedback outside the common editor lane in both form layouts.
export class FormFieldRow {
  private above = 0
  private editor = 0
  private below = 0

  include(field: RenderFormField): number {
    const child = field.child
    if (!child) return field.outerSize.height
    const top = field.margin.top + child.offset.y
    this.above = Math.max(this.above, top)
    this.editor = Math.max(this.editor, child.size.height)
    this.below = Math.max(this.below, field.outerSize.height - top - child.size.height)
    return this.above + this.editor + this.below
  }

  // Reuse the natural layout. Re-laying out a multiline child at the whole row
  // height would give it the space reserved for a sibling's feedback.
  place(field: RenderFormField, slot: Rect): boolean {
    const child = field.child
    if (!child || field.verticalAlignment !== undefined) return false
    const center = slot.y + (slot.height + this.above - this.below) / 2
    const y = center - child.offset.y - child.size.height / 2 - field.margin.top
    field.positionInSlot({ ...slot, y }, field.resolveHorizontalAlignment('stretch'), 'start')
    return true
  }
}
