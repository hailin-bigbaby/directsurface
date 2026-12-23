import { constrainSize, type BoxConstraints, type LayoutContext, type Offset } from '../core/render_object'
import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import type { PaintContext } from '../rendering/paint_context'
import { createBarcodePlan, defaultQrBorder, measureBarcode, toBarcodeMetrics,
  type BarcodeMetrics, type BarcodeOptions, type BarcodePlan } from '../rendering/barcode_plan'
export { barcodeToVectorPlan, measureBarcode, normalizeBarcodeType,
  type BarcodeMetrics, type BarcodeOptions, type BarcodeType, type BarcodeVectorPlan } from '../rendering/barcode_plan'
import { deriveEmptyStyle } from '../theme/component_styles'
import { colorToCSS } from '../theme/theme'

export interface RenderBarcodeOptions extends BarcodeOptions, RenderBoxOptions {}

export function paintBarcode(ctx: CanvasRenderingContext2D, x: number, y: number, options: BarcodeOptions): BarcodeMetrics {
  const plan = createBarcodePlan(options)
  const foreground = options.foreground ?? '#000'
  const background = options.background ?? '#fff'
  if (!plan.valid) {
    paintBarcodePlaceholder(
      ctx,
      x,
      y,
      plan.width,
      plan.height,
      barcodePlaceholderLabel(plan),
    )
    return toBarcodeMetrics(plan)
  }
  ctx.save()
  ctx.fillStyle = background
  ctx.fillRect(x, y, plan.width, plan.height)
  if (plan.type === 'qrcode') {
    paintQrCode(ctx, x, y, plan, foreground)
  } else {
    paintLinearBarcode(ctx, x, y, plan, foreground)
  }
  ctx.restore()
  return toBarcodeMetrics(plan)
}

export function barcodeToSvgVNode(options: BarcodeOptions): any {
  const plan = createBarcodePlan(options)
  if (!plan.valid) {
    return placeholderSvg(plan)
  }
  const foreground = options.foreground ?? '#000'
  const background = options.background ?? '#fff'
  const children: any[] = [
    svgEle('rect', { x: 0, y: 0, width: '100%', height: '100%', fill: background }),
  ]
  if (plan.type === 'qrcode') {
    children.push(qrPathSvg(plan, foreground))
  } else {
    children.push(linearPathSvg(plan, foreground))
    if (options.showText !== false && plan.displayText) {
      children.push(svgEle('text', {
        x: plan.width / 2,
        y: plan.height - 3,
        fill: foreground,
        'font-size': 10,
        'text-anchor': 'middle',
        'font-family': 'sans-serif',
      }, plan.displayText))
    }
  }
  return svgEle('svg', {
    viewBox: `0 0 ${plan.width} ${plan.height}`,
    width: plan.width,
    height: plan.height,
    stroke: 'none',
  }, children)
}

export class RenderBarcode extends RenderBox {
  static override debugTypeName = 'RenderBarcode'
  type: BarcodeOptions['type']
  text: string
  foreground?: string
  background?: string
  showText?: boolean
  qrCorrection?: 'L' | 'M' | 'Q' | 'H'
  qrMode?: 'auto' | 'numeric' | 'alphanumeric' | 'byte'
  qrVersion?: number
  qrCharset?: 'utf8' | 'utf8-eci' | 'latin1'
  code128Set?: 'auto' | 'A' | 'B' | 'C'
  quietZone?: number
  moduleWidth?: number
  barHeight?: number

  constructor(options: RenderBarcodeOptions = {}) {
    super(options)
    this.type = options.type ?? 'code128'
    this.text = options.text ?? ''
    this.foreground = options.foreground
    this.background = options.background
    this.showText = options.showText
    this.qrCorrection = options.qrCorrection
    this.qrMode = options.qrMode
    this.qrVersion = options.qrVersion
    this.qrCharset = options.qrCharset
    this.code128Set = options.code128Set
    this.quietZone = options.quietZone
    this.moduleWidth = options.moduleWidth
    this.barHeight = options.barHeight
  }

  visitChildren(): void {}

  setValue(text: string): void {
    if (this.text === text) return
    this.text = text
    this.markNeedsLayout()
  }

  performLayout(constraints: BoxConstraints, _context: LayoutContext): void {
    const metrics = measureBarcode(this._options())
    this.size = constrainSize(constraints, metrics)
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const options = {
      ...this._options(),
      width: this.size.width,
      height: this.size.height,
    }
    const plan = createBarcodePlan(options)
    if (!plan.valid) {
      const style = deriveEmptyStyle(context.theme)
      paintBarcodePlaceholder(
        context.ctx,
        offset.x,
        offset.y,
        plan.width,
        plan.height,
        barcodePlaceholderLabel(plan),
        {
          background: colorToCSS(style.backgroundColor),
          border: colorToCSS(style.borderColor),
          text: colorToCSS(style.descriptionColor),
          fontFamily: context.theme.fontFamily,
        },
      )
      return
    }
    paintBarcode(context.ctx, offset.x, offset.y, options)
  }

  debugState(): BarcodeMetrics {
    return measureBarcode(this._options())
  }

  private _options(): BarcodeOptions {
    return {
      type: this.type,
      text: this.text,
      width: this.width,
      height: this.height,
      foreground: this.foreground,
      background: this.background,
      showText: this.showText,
      qrCorrection: this.qrCorrection,
      qrMode: this.qrMode,
      qrVersion: this.qrVersion,
      qrCharset: this.qrCharset,
      code128Set: this.code128Set,
      quietZone: this.quietZone,
      moduleWidth: this.moduleWidth,
      barHeight: this.barHeight,
    }
  }
}

function paintLinearBarcode(ctx: CanvasRenderingContext2D, x: number, y: number, plan: BarcodePlan, foreground: string): void {
  const moduleWidth = plan.moduleWidth
  ctx.fillStyle = foreground
  let start = -1
  for (let i = 0; i <= plan.modules.length; i++) {
    if (plan.modules[i] && start < 0) start = i
    if ((!plan.modules[i] || i === plan.modules.length) && start >= 0) {
      const barWidth = (i - start) * moduleWidth
      ctx.fillRect(
        x + plan.symbolOffsetX + start * moduleWidth,
        y,
        plan.fixedModuleWidth ? barWidth : Math.max(1, barWidth),
        plan.barHeight,
      )
      start = -1
    }
  }
  if (plan.displayText && plan.barHeight < plan.height) {
    ctx.font = '10px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'alphabetic'
    ctx.fillText(plan.displayText, x + plan.width / 2, y + plan.height - 3)
  }
}

function paintQrCode(ctx: CanvasRenderingContext2D, x: number, y: number, plan: BarcodePlan, foreground: string): void {
  const qrSize = Number(plan.displayText)
  const qrBorder = plan.qrBorder ?? defaultQrBorder
  const cells = qrSize + qrBorder * 2
  const cellSize = Math.min(plan.width, plan.height) / cells
  const offsetX = x + Math.max(0, (plan.width - cellSize * cells) / 2)
  const offsetY = y + Math.max(0, (plan.height - cellSize * cells) / 2)
  // Snap shared edges, never expand each cell independently into its white neighbours.
  const transform = ctx.getTransform?.()
  const snap = transform && !transform.b && !transform.c &&
    Math.min(Math.abs(transform.a), Math.abs(transform.d)) * cellSize >= 1
  const edges = (origin: number, scale: number, offset: number) => Array.from({ length: qrSize + 1 }, (_, i) => {
    const at = origin + (i + qrBorder) * cellSize
    return snap ? (Math.round(at * scale + offset) - offset) / scale : at
  })
  const xs = edges(offsetX, transform?.a, transform?.e)
  const ys = edges(offsetY, transform?.d, transform?.f)
  ctx.fillStyle = foreground
  for (let row = 0; row < qrSize; row++) {
    for (let col = 0; col < qrSize; col++) {
      if (plan.modules[row * qrSize + col]) {
        ctx.fillRect(xs[col]!, ys[row]!, xs[col + 1]! - xs[col]!, ys[row + 1]! - ys[row]!)
      }
    }
  }
}

function linearPathSvg(plan: BarcodePlan, foreground: string): any {
  const moduleWidth = plan.moduleWidth
  const parts: string[] = []
  let start = -1
  for (let i = 0; i <= plan.modules.length; i++) {
    if (plan.modules[i] && start < 0) start = i
    if ((!plan.modules[i] || i === plan.modules.length) && start >= 0) {
      const x = plan.symbolOffsetX + start * moduleWidth
      const width = (i - start) * moduleWidth
      parts.push(`M${round(x)} 0h${round(width)}v${round(plan.barHeight)}h-${round(width)}z`)
      start = -1
    }
  }
  return svgEle('path', { d: parts.join(' '), fill: foreground })
}

function qrPathSvg(plan: BarcodePlan, foreground: string): any {
  const qrSize = Number(plan.displayText)
  const qrBorder = plan.qrBorder ?? defaultQrBorder
  const cells = qrSize + qrBorder * 2
  const cellSize = Math.min(plan.width, plan.height) / cells
  const offsetX = Math.max(0, (plan.width - cellSize * cells) / 2)
  const offsetY = Math.max(0, (plan.height - cellSize * cells) / 2)
  const parts: string[] = []
  for (let row = 0; row < qrSize; row++) {
    for (let col = 0; col < qrSize; col++) {
      if (plan.modules[row * qrSize + col]) {
        parts.push(`M${round(offsetX + (col + qrBorder) * cellSize)} ${round(offsetY + (row + qrBorder) * cellSize)}h${round(cellSize)}v${round(cellSize)}h-${round(cellSize)}z`)
      }
    }
  }
  return svgEle('path', { d: parts.join(' '), fill: foreground })
}

function placeholderSvg(plan: BarcodePlan): any {
  return svgEle('svg', {
    viewBox: `0 0 ${plan.width} ${plan.height}`,
    width: plan.width,
    height: plan.height,
  }, [
    svgEle('rect', { width: '100%', height: '100%', fill: '#f9fafb', stroke: '#9ca3af' }),
    svgEle('text', {
      x: plan.width / 2,
      y: plan.height / 2 + 4,
      fill: '#6b7280',
      'font-size': 10,
      'text-anchor': 'middle',
      'font-family': 'sans-serif',
    }, barcodePlaceholderLabel(plan)),
  ])
}

function barcodePlaceholderLabel(plan: BarcodePlan): string {
  return plan.type === 'qrcode' ? 'QR' : plan.message ?? 'CODE'
}

function paintBarcodePlaceholder(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  label: string,
  style: {
    background?: string
    border?: string
    text?: string
    fontFamily?: string
  } = {},
): void {
  ctx.save()
  ctx.strokeStyle = style.border ?? '#9ca3af'
  ctx.fillStyle = style.background ?? '#f9fafb'
  ctx.lineWidth = 1
  ctx.fillRect(x, y, width, height)
  ctx.strokeRect(x + 0.5, y + 0.5, Math.max(0, width - 1), Math.max(0, height - 1))
  ctx.fillStyle = style.text ?? '#6b7280'
  ctx.font = `10px ${style.fontFamily ?? 'sans-serif'}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, x + width / 2, y + height / 2)
  ctx.restore()
}

function svgEle(sel: string, attrs: Record<string, unknown>, children?: any[] | string): any {
  return {
    sel,
    data: {
      ns: 'http://www.w3.org/2000/svg',
      attrs,
    },
    children: typeof children === 'string' ? undefined : children,
    text: typeof children === 'string' ? children : undefined,
  }
}

function round(value: number): string {
  return Number(value.toFixed(3)).toString()
}
