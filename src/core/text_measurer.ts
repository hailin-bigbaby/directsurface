import { BoundedCache } from './bounded_cache'

// TextMeasurer: 文字测量 LRU 缓存
// 避免每次 performLayout 都创建临时 canvas

const CACHE_SIZE = 4096

/** Font and ink bounds are distances from the alphabetic baseline in logical pixels. */
export interface TextMeasureResult {
  readonly width: number
  readonly fontBoundingBoxAscent?: number
  readonly fontBoundingBoxDescent?: number
  readonly actualBoundingBoxAscent?: number
  readonly actualBoundingBoxDescent?: number
  readonly actualBoundingBoxLeft?: number
  readonly actualBoundingBoxRight?: number
}

type Measure = (font: string, text: string) => TextMeasureResult

/** CSS font, logical pixels and alphabetic baseline. Never estimate print geometry. */
export function measureTextMetrics(font: string, text: string): TextMeasureResult {
  const measure = canvasTextMeasurer()
  if (!measure) throw new Error('Text measurement requires a browser canvas')
  return measure(font, text)
}

/** The same CSS font shorthand and typed key are used by measurement and drawing. */
export function formatCanvasFont(size: number, family: string, weight?: string | number, style?: 'normal' | 'italic'): string {
  return [style === 'italic' ? 'italic' : '', weight ?? '', size + 'px', family].filter(Boolean).join(' ')
}

export function textCacheKey(
  size: number, family: string, weight?: string | number, style?: 'normal' | 'italic',
  text?: string, maxWidth?: number,
): string {
  return JSON.stringify([String(size), family, typeof weight, String(weight), style, text, String(maxWidth)])
}

// 全局共享一个离屏 canvas 用于测量
let _measureCanvas: HTMLCanvasElement | null = null
let _measureCtx: CanvasRenderingContext2D | null = null

function getMeasureCtx(): CanvasRenderingContext2D | null {
  if (_measureCtx) return _measureCtx
  if (
    typeof document === 'undefined'
    || typeof HTMLCanvasElement === 'undefined'
    || typeof CanvasRenderingContext2D === 'undefined'
  ) {
    return null
  }
  _measureCanvas = document.createElement('canvas')
  _measureCanvas.width = 1
  _measureCanvas.height = 1
  _measureCtx = _measureCanvas.getContext('2d')
  return _measureCtx
}

/** Use the same canvas as controls when a caller needs full font metrics. */
export function canvasTextMeasurer() {
  const ctx = getMeasureCtx()
  if (!ctx) return undefined
  return (font: string, text: string): TextMetrics => {
    ctx.font = font
    return ctx.measureText(text)
  }
}

function estimateTextWidth(text: string, fontSize: number): number {
  // 在 jsdom 等没有 2D canvas 的环境里给出稳定的近似宽度，
  // 这样 layout 相关测试不需要额外 mock 文字测量。
  return text.length * fontSize * 0.6
}

const _cache = new BoundedCache<string, number>(CACHE_SIZE)
let _revision = 0

export const TextMeasurer = {
  /** Changes when font measurements are invalidated. */
  get revision(): number { return _revision },
  /**
   * 测量文字宽度（带缓存）
   */
  measureWidth(
    text: string,
    fontSize: number,
    fontFamily: string,
    fontWeight?: string | number,
    fontStyle?: 'normal' | 'italic',
  ): number {
    if (!text) return 0
    const key = textCacheKey(fontSize, fontFamily, fontWeight, fontStyle, text)
    const cached = _cache.get(key)
    if (cached !== undefined) return cached

    const revision = _revision
    const ctx = getMeasureCtx()
    let width: number
    if (!ctx) {
      width = estimateTextWidth(text, fontSize)
    } else {
      ctx.font = formatCanvasFont(fontSize, fontFamily, fontWeight, fontStyle)
      width = ctx.measureText(text).width
    }
    if (revision === _revision) _cache.set(key, width)
    return width
  },

  /**
   * 测量文字高度（行高估算）
   */
  lineHeight(fontSize: number): number {
    return fontSize * 1.4
  },

  /**
   * 清空缓存（字体变化时调用）
   */
  clearCache(): void {
    _revision++
    _cache.clear()
    _measureCanvas = null
    _measureCtx = null
  },
}
