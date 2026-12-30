import { surfaceFinish } from '../rendering/surface_material'
import { paintSurfaceBackground, paintSurfaceBorder, surfaceFrame, surfaceInnerClip } from './surface_appearance'
import { RenderObject, constrainSize, type BoxConstraints, type LayoutContext, type Offset } from '../core/render_object'
import { RenderBox, replaceBoxChild, RenderPanel, resolveChildLayout, type RenderPanelOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext, PaintSurface } from '../rendering/paint_context'
import { deriveBorderStyle, type BorderBackground } from '../theme/component_styles'
import type { Color, ResolvedTheme } from '../theme/theme'

export type BorderAccentSide = 'left' | 'right' | 'top' | 'bottom'

function normalizeNonNegative(value: number): number {
  return Number.isFinite(value) ? Math.max(0, value) : 0
}

function normalizeOptionalNonNegative(value: number | undefined): number | undefined {
  return value === undefined ? undefined : normalizeNonNegative(value)
}

export interface RenderBorderOptions extends RenderPanelOptions {
  material?: 'glass' | 'elevated'
  background?: BorderBackground | Color
  borderColor?: Color
  borderWidth?: number
  cornerRadius?: number
  accentSide?: BorderAccentSide
  accentWidth?: number
  child?: RenderBox
}

export class RenderBorder extends RenderPanel {
  static override debugTypeName = 'RenderBorder'
  private readonly _material?: RenderBorderOptions['material']
  private _background: BorderBackground | Color
  private _borderColor?: Color
  private _borderWidth?: number
  private _cornerRadius?: number
  private _accentSide?: BorderAccentSide
  private _accentWidth: number
  child?: RenderBox
  constructor(options: RenderBorderOptions = {}) {
    super(options)
    this._material = options.material
    this._background = options.background ?? 'panel'
    this._borderColor = options.borderColor
    this._borderWidth = normalizeOptionalNonNegative(options.borderWidth)
    this._cornerRadius = normalizeOptionalNonNegative(options.cornerRadius)
    this._accentSide = options.accentSide
    this._accentWidth = normalizeNonNegative(options.accentWidth ?? 3)
    this.child = options.child
    if (options.child) options.child.parent = this
  }

  get background(): BorderBackground | Color { return this._background }
  set background(value: BorderBackground | Color) {
    if (this._background === value) return
    this._background = value
    this.markNeedsPaint()
  }

  get borderColor(): Color | undefined { return this._borderColor }
  set borderColor(value: Color | undefined) {
    if (this._borderColor === value) return
    this._borderColor = value
    this.markNeedsPaint()
  }

  get borderWidth(): number | undefined { return this._borderWidth }
  set borderWidth(value: number | undefined) {
    const normalized = normalizeOptionalNonNegative(value)
    if (this._borderWidth === normalized) return
    this._borderWidth = normalized
    this.markNeedsPaint()
  }

  get cornerRadius(): number | undefined { return this._cornerRadius }
  set cornerRadius(value: number | undefined) {
    const normalized = normalizeOptionalNonNegative(value)
    if (this._cornerRadius === normalized) return
    this._cornerRadius = normalized
    this.markNeedsPaint()
  }

  get accentSide(): BorderAccentSide | undefined { return this._accentSide }
  set accentSide(value: BorderAccentSide | undefined) {
    if (this._accentSide === value) return
    this._accentSide = value
    this.markNeedsPaint()
  }

  get accentWidth(): number { return this._accentWidth }
  set accentWidth(value: number) {
    const normalized = normalizeNonNegative(value)
    if (this._accentWidth === normalized) return
    this._accentWidth = normalized
    this.markNeedsPaint()
  }

  protected override get supportsAdorners(): boolean {
    return true
  }

  setChild(child?: RenderBox): void {
    replaceBoxChild(this, this.child, child, value => { this.child = value })
  }

  visitChildren(visitor: (child: RenderObject) => void): void {
    this.visitManagedChildren(visitor, () => {
      if (this.child) visitor(this.child)
    })
  }

  override visitContentChildren(visitor: (child: RenderObject) => void): void {
    if (this.child) visitor(this.child)
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    if (!this.child) {
      this.size = this.inflatePaddingSize(constraints, { width: 0, height: 0 })
      return
    }

    const inner = this.deflatePaddingConstraints(constraints)
    const layout = resolveChildLayout(this.child, inner, 'stretch', 'stretch')
    this.child.layout(layout.constraints, true, context)
    this.size = this.inflatePaddingSize(constraints, this.child.outerSize)
    const offset = this.contentOffset
    const content = this.contentSize
    this.child.positionInSlot({
      x: offset.x,
      y: offset.y,
      width: content.width,
      height: content.height,
    }, layout.horizontalAlignment, layout.verticalAlignment)
  }

  protected override resolvePaintSurface(theme: ResolvedTheme): PaintSurface {
    const background = typeof this._background === 'string'
      ? deriveBorderStyle(theme, this._background).backgroundColor : this._background
    const finish = this._material && surfaceFinish(theme, this._material)
    return { background, kind: finish?.sheen ? 'composed' : 'solid' }
  }

  private frameStyle(theme: ResolvedTheme) {
    const style = deriveBorderStyle(theme, typeof this._background === 'string' ? this._background : 'panel')
    const { radius, borderWidth } = surfaceFrame(this.size.width, this.size.height,
      this._cornerRadius ?? style.borderRadius, this._borderWidth ?? style.borderWidth)
    return {
      background: typeof this._background === 'string' ? style.backgroundColor : this._background,
      border: this._borderColor ?? style.borderColor, borderWidth, borderRadius: radius,
      accentColor: style.accentColor,
    }
  }

  override getContentClip(origin = this.globalOffset, theme = this.currentTheme) {
    const { borderRadius, borderWidth } = this.frameStyle(theme)
    if (!borderWidth && !borderRadius && this.size.width > 0 && this.size.height > 0) return
    return surfaceInnerClip({ ...origin, ...this.size }, borderRadius, borderWidth)
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const style = this.frameStyle(context.theme)
    const { borderRadius: radius, borderWidth } = style
    const rect = { ...offset, ...this.size }
    const dl = new DrawList(context)
    const finish = this._material && surfaceFinish(context.theme, this._material)
    paintSurfaceBackground(dl, rect, 'framed', style, finish)
    if (this._accentSide && this._accentWidth > 0 && rect.width > 0 && rect.height > 0) {
      const accent = this.accentRect(offset)
      dl.pushRoundedClip(offset.x, offset.y, this.size.width, this.size.height, radius)
      try { dl.fillRect(accent.x, accent.y, accent.width, accent.height, style.accentColor, 0) }
      finally { dl.popClip() }
    }
    if (this.child && rect.width > 0 && rect.height > 0) {
      if (borderWidth > 0 || radius > 0) {
        const clip = surfaceInnerClip(rect, radius, borderWidth)
        if (clip.width > 0 && clip.height > 0) this.paintClippedChildren(context, offset, clip)
      } else {
        this.paintContentChildren(context, offset)
      }
    }
    paintSurfaceBorder(dl, rect, 'framed', style)
    this.paintAdornerChildren(context, offset)
  }

  private accentRect(offset: Offset): { x: number; y: number; width: number; height: number } {
    const width = Math.min(this._accentWidth, this.size.width)
    const height = Math.min(this._accentWidth, this.size.height)
    switch (this._accentSide) {
      case 'right':
        return { x: offset.x + this.size.width - width, y: offset.y, width, height: this.size.height }
      case 'top':
        return { x: offset.x, y: offset.y, width: this.size.width, height }
      case 'bottom':
        return { x: offset.x, y: offset.y + this.size.height - height, width: this.size.width, height }
      default:
        return { x: offset.x, y: offset.y, width, height: this.size.height }
    }
  }
}
