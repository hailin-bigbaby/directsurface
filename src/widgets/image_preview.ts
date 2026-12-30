import { nextGraphemeBoundary } from '../core/grapheme'
import { TextMeasurer } from '../core/text_measurer'
import { withCanvasState } from '../rendering/canvas_state'
import { intrinsicImageSize } from '../core/image_source'
import { fitImageRect } from '../rendering/image_geometry'
import { constrainSize, type BoxConstraints, type LayoutContext, type Offset, type Size } from '../core/render_object'
import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { deriveTextStyle, ensureContrastColor } from '../theme/component_styles'
import { colorToCSS, type Color } from '../theme/theme'
import { paintIconGlyph, type IconName } from './icon'
import { isEncodedImage, type DrawableImage, type ImageRequest, type ImageSource } from '../core/image_loader'
import { resolveImageLoader } from '../core/image_loader_binding'

export type ImagePreviewFit = 'cover' | 'contain' | 'fill' | 'none'
export type AvatarPresence = 'online' | 'busy' | 'offline'
export type ImagePreviewShape = 'rectangle' | 'rounded' | 'circle'
export type ImagePreviewSource = ImageSource | null | undefined
export type ImagePreviewLoadState = 'empty' | 'loading' | 'loaded' | 'error'

interface ImageMetrics {
  width: number
  height: number
}

export interface ImagePreviewDebugState {
  sourceType: 'none' | 'url' | 'canvas'
  loadState: ImagePreviewLoadState
  fit: ImagePreviewFit
  shape: ImagePreviewShape
  displayRect: { x: number; y: number; width: number; height: number }
  imageSize: Size | null
}

export interface RenderImagePreviewOptions extends RenderBoxOptions {
  source?: ImagePreviewSource
  src?: string
  size?: number
  fit?: ImagePreviewFit
  shape?: ImagePreviewShape
  cornerRadius?: number
  backgroundColor?: Color
  borderColor?: Color
  borderWidth?: number
  presence?: AvatarPresence
  placeholderText?: string
  placeholderColor?: Color
  placeholderIcon?: IconName
  crossOrigin?: string
}

const defaultExtent = 40

export class RenderImagePreview extends RenderBox {
  static override debugTypeName = 'RenderImagePreview'
  private _fit: ImagePreviewFit
  shape: ImagePreviewShape
  cornerRadius?: number
  backgroundColor?: Color
  borderColor?: Color
  borderWidth: number
  placeholderColor?: Color
  private _placeholderText?: string
  private _initials = ''
  private _presence?: AvatarPresence
  placeholderIcon?: IconName
  crossOrigin?: string

  private _source: ImagePreviewSource
  private _image: CanvasImageSource | null = null
  private _imageRequest: ImageRequest | null = null
  private _resizeTimer?: ReturnType<typeof setTimeout>
  private _imageUse: DrawableImage | null = null
  private _loadState: ImagePreviewLoadState = 'empty'
  private _loadToken = 0
  private _displayRect = { x: 0, y: 0, width: 0, height: 0 }
  private _imageSize: Size | null = null

  constructor(options: RenderImagePreviewOptions = {}) {
    super({
      ...options,
      width: options.width ?? options.size,
      height: options.height ?? options.size,
    })
    this._source = options.source ?? options.src ?? null
    this._fit = options.fit ?? 'cover'
    this.shape = options.shape ?? 'rounded'
    this.cornerRadius = options.cornerRadius
    this.backgroundColor = options.backgroundColor
    this.borderColor = options.borderColor
    this.borderWidth = options.borderWidth ?? 0
    this.placeholderColor = options.placeholderColor
    this._presence = options.presence
    this.placeholderText = options.placeholderText
    this.placeholderIcon = options.placeholderIcon
    this.crossOrigin = options.crossOrigin
    this._syncSource()
  }

  get presence() { return this._presence }
  set presence(value: AvatarPresence | undefined) {
    if (value === this._presence) return
    this._presence = value
    this.markNeedsPaint()
  }

  get placeholderText() { return this._placeholderText }
  set placeholderText(value: string | undefined) {
    if (this._placeholderText === value) return
    this._placeholderText = value
    const text = value?.toUpperCase() ?? ''
    this._initials = text.slice(0, nextGraphemeBoundary(text, nextGraphemeBoundary(text, 0)))
    this.markNeedsPaint()
  }

  get fit(): ImagePreviewFit {
    return this._fit
  }

  set fit(value: ImagePreviewFit) {
    if (value === this._fit) return
    this._fit = value
    // A thumbnail cannot supply the pixels needed for a natural-size crop.
    if (value === 'none' && (typeof this._source === 'string' || isEncodedImage(this._source))) this._syncSource()
    this.markNeedsLayout()
  }

  get source(): ImagePreviewSource {
    return this._source
  }

  set source(value: ImagePreviewSource) {
    this.setSource(value)
  }

  get loadState(): ImagePreviewLoadState {
    return this._loadState
  }

  setSource(source: ImagePreviewSource): void {
    if (this._source === source) return
    this._source = source
    this._syncSource()
    this.markNeedsLayout()
  }

  visitChildren(): void {}

  performLayout(constraints: BoxConstraints, _context: LayoutContext): void {
    const natural = intrinsicImageSize(this._image)
    const width = this.width ?? (this.height && natural ? this.height * natural.width / natural.height : defaultExtent)
    const height = this.height ?? (this.width && natural ? this.width * natural.height / natural.width : defaultExtent)
    this.size = constrainSize(constraints, { width, height })
    this._imageSize = natural ? { ...natural } : null
    this._displayRect = this._resolveDisplayRect(natural)
    this._scheduleResample()
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const dl = new DrawList(context)
    if (this.size.width <= 0 || this.size.height <= 0) return
    const avatar = this.shape === 'circle' && !!this._initials
    const bg = this.backgroundColor ?? (avatar ? context.theme.accentPrimary : context.theme.surfaceDataHeader)
    const border = this.borderColor ?? context.theme.borderSubtle
    const radius = this._resolvedRadius()
    if (this.shape === 'circle') {
      dl.fillCircle(offset.x + this.size.width / 2, offset.y + this.size.height / 2, radius, bg)
    } else {
      dl.fillRect(offset.x, offset.y, this.size.width, this.size.height, bg, radius)
    }

    const image = this._loadState === 'loaded' ? this._image : null
    if (image && this._imageSize) {
      this._paintClipped(context, offset, radius, () => {
        context.ctx.drawImage(
          image,
          offset.x + this._displayRect.x,
          offset.y + this._displayRect.y,
          this._displayRect.width,
          this._displayRect.height,
        )
      })
    } else {
      this._paintClipped(context, offset, radius, () => this._paintPlaceholder(context, offset, bg))
    }

    if (this.borderWidth > 0) {
      if (this.shape === 'circle') {
        dl.strokeCircle(offset.x + this.size.width / 2, offset.y + this.size.height / 2, radius, border, this.borderWidth)
      } else {
        dl.strokeRect(offset.x, offset.y, this.size.width, this.size.height, border, this.borderWidth, radius)
      }
    }
    if (this.presence && this.shape === 'circle' && radius >= 8) {
      const { theme } = context
      const indicator = this.presence === 'online' ? theme.accentSuccess
        : this.presence === 'busy' ? theme.accentDanger : theme.textSecondary
      const ring = Math.min(radius / 3, theme.fontSize * .5)
      const shift = radius - ring
      const x = offset.x + this.size.width / 2 + shift
      const y = offset.y + this.size.height / 2 + shift
      dl.fillCircle(x, y, ring, context.surface.background)
      dl.fillCircle(x, y, ring * .68, ensureContrastColor(indicator, context.surface.background, 3))
    }
  }

  debugState(): ImagePreviewDebugState {
    return {
      sourceType: typeof this._source === 'string' ? 'url' : this._source ? 'canvas' : 'none',
      loadState: this._loadState,
      fit: this.fit,
      shape: this.shape,
      displayRect: { ...this._displayRect },
      imageSize: this._imageSize ? { ...this._imageSize } : null,
    }
  }

  override dispose(): void {
    this._loadToken += 1
    this._clearLoadingImage()
    this._imageUse?.release()
    this._imageUse = null
    this._image = null
    super.dispose()
  }

  private _scheduleResample(): void {
    if (!this._imageUse?.needsResample || this._imageRequest || this.fit === 'none' ||
        (typeof this._source !== 'string' && !isEncodedImage(this._source))) return
    clearTimeout(this._resizeTimer)
    const { width, height } = this.size
    if (width <= 0 || height <= 0 || !this._imageUse.needsResample(width, height)) return
    // Coalesce interactive resizing and keep the old pixels until the replacement is ready.
    this._resizeTimer = setTimeout(() => this._syncSource({ width, height }), 100)
  }

  private _syncSource(resize?: Size): void {
    this._loadToken += 1
    const token = this._loadToken
    this._clearLoadingImage()
    if (!resize) {
      this._imageUse?.release()
      this._imageUse = null
      this._image = null
      this._imageSize = null
    }
    if (!this._source) {
      this._loadState = 'empty'
      this.markNeedsPaint()
      return
    }
    const loader = resolveImageLoader(this)
    if (typeof this._source !== 'string' && !isEncodedImage(this._source)) {
      this._imageUse = loader.borrow(this._source)
      this._image = this._imageUse.source
      this._loadState = 'loaded'
      this.markNeedsPaint()
      return
    }
    if (!resize) this._loadState = 'loading'
    let completed = false
    const options = this.fit === 'none' ? { crossOrigin: this.crossOrigin } :
      { crossOrigin: this.crossOrigin, targetWidth: resize?.width ?? this.width, targetHeight: resize?.height ?? this.height }
    const request = loader.load(this._source, options, result => {
      completed = true
      if (this._loadToken !== token) { result.image?.release(); return }
      this._imageRequest = null
      if (result.image) {
        this._imageUse?.release()
        this._imageUse = result.image
        this._image = result.image.source
        this._loadState = 'loaded'
        this.markNeedsLayout()
      } else if (!resize) {
        this._image = null
        this._loadState = 'error'
        this.markNeedsPaint()
      }
    })
    if (!completed) this._imageRequest = request
  }

  private _clearLoadingImage(): void {
    clearTimeout(this._resizeTimer)
    this._imageRequest?.cancel()
    this._imageRequest = null
  }

  private _resolveDisplayRect(natural: ImageMetrics | null) {
    const { width, height } = this.size
    const box = { x: 0, y: 0, width, height }
    if (!natural || width <= 0 || height <= 0) return box
    return fitImageRect(box, natural, this.fit === 'fill' ? 'stretch' : this.fit)
  }

  private _paintClipped(context: PaintContext, offset: Offset, radius: number, paint: () => void): void {
    const ctx = context.ctx
    withCanvasState(ctx, () => {
      ctx.beginPath()
      if (this.shape === 'circle') {
        const r = Math.min(this.size.width, this.size.height) / 2
        ctx.arc(offset.x + this.size.width / 2, offset.y + this.size.height / 2, r, 0, Math.PI * 2)
      } else if (radius > 0) {
        ctx.roundRect(offset.x, offset.y, this.size.width, this.size.height, radius)
      } else {
        ctx.rect(offset.x, offset.y, this.size.width, this.size.height)
      }
      ctx.clip()
      paint()
    })
  }

  private _paintPlaceholder(context: PaintContext, offset: Offset, background: Color): void {
    const dl = new DrawList(context)
    const textStyle = deriveTextStyle(context.theme)
    const centerX = offset.x + this.size.width / 2
    const centerY = offset.y + this.size.height / 2
    if (this._initials) {
      const edge = Math.min(this.size.width, this.size.height)
      const size = Math.min(edge * .55, Math.max(12, edge * .36))
      const width = TextMeasurer.measureWidth(this._initials, size, textStyle.fontFamily, 600)
      const room = this.shape === 'circle' ? edge * .8 : this.size.width * .9
      const ink = this.placeholderColor ?? (this.shape === 'circle' ? context.theme.textOnAccent : context.theme.textSecondary)
      dl.fillText(
        this._initials,
        centerX,
        centerY,
        ensureContrastColor(ink, background, 4.5, context.surface.background),
        width > room ? size * room / width : size,
        textStyle.fontFamily,
        'center',
        'middle',
        600,
      )
      return
    }
    if (this.placeholderIcon) {
      const iconSize = Math.min(this.size.width, this.size.height) * 0.52
      paintIconGlyph(context, {
        name: this.placeholderIcon,
        x: centerX - iconSize / 2,
        y: centerY - iconSize / 2,
        size: iconSize,
        color: this.placeholderColor ?? context.theme.textSecondary,
      })
      return
    }
    const ctx = context.ctx
    const size = Math.max(8, Math.min(this.size.width, this.size.height) * 0.34)
    withCanvasState(ctx, () => {
      ctx.strokeStyle = colorToCSS(context.theme.textSecondary)
      ctx.lineWidth = Math.max(1, size * 0.08)
      ctx.beginPath()
      ctx.arc(centerX, centerY - size * 0.2, size * 0.22, 0, Math.PI * 2)
      ctx.stroke()
      ctx.beginPath()
      ctx.arc(centerX, centerY + size * 0.38, size * 0.38, Math.PI, 0)
      ctx.stroke()
    })
  }

  private _resolvedRadius(): number {
    if (this.shape === 'circle') return Math.min(this.size.width, this.size.height) / 2
    if (this.shape === 'rectangle') return 0
    return this.cornerRadius ?? Math.min(8, Math.min(this.size.width, this.size.height) / 5)
  }
}
