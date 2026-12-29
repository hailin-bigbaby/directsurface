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

// Avoid escaping long CSS lists for every text/width key. IDs are never recycled:
// entries still held by DrawList or TextPainter remain distinct after eviction.
const familyIds = new BoundedCache<string, number>(256)
let nextFamilyId = 0
function familyKey(family: string): string | number {
  if (family.length <= 32 || family.length > 2048) return family
  const id = familyIds.get(family)
  if (id !== undefined) return id
  familyIds.set(family, ++nextFamilyId)
  return nextFamilyId
}

// A label commonly performs several lookups with the same style. Serialize
// that tuple once, keeping free-form text last so delimiters cannot collide.
let recentStyle: {size:number, family:string, key:string|number, weight?:string|number, style?:string, prefix:string} | undefined
export function textCacheKey(
  size: number, family: string, weight?: string | number, style?: 'normal' | 'italic',
  text?: string, maxWidth?: number,
): string {
  let entry = recentStyle
  if (!entry || entry.size !== size || entry.family !== family || entry.weight !== weight || entry.style !== style) {
    const key = entry?.family === family ? entry.key : familyKey(family)
    const prefix = JSON.stringify([size, key, weight, style])
    entry = { size, family, key, weight, style, prefix }
    if (family.length <= 2048) recentStyle = entry
  }
  return text === undefined ? entry.prefix : entry.prefix + ':' + (maxWidth ?? '') + ':' + text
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

// Width entries vary from short button labels to large editor prefixes. Limit
// both their count and the retained UTF-16 key + numeric payload estimate.
const widthBudget = 1024 * 1024
const widthEntries = new Map<string, number>()
let widthBytes = 0
let previousVictim: string | undefined
let reuseWidths = true

function rememberWidth(key: string, width: number) {
  const bytes = key.length * 2 + 8
  if (bytes > widthBudget / 16) return
  // A scan just larger than the cache would otherwise evict the next requested
  // key on every miss. Bypass admission once when that pattern is detected.
  if (key === previousVictim) {
    previousVictim = undefined
    return
  }
  if (widthEntries.has(key)) return
  while (widthEntries.size >= CACHE_SIZE || widthBytes + bytes > widthBudget) {
    const victim = widthEntries.keys().next().value!
    widthEntries.delete(victim)
    widthBytes -= victim.length * 2 + 8
    previousVictim = victim.length <= 256 ? victim : undefined
  }
  widthEntries.set(key, width)
  widthBytes += bytes
}

/** @internal Verification only. Never export source text or cache keys. */
export function widthCacheUsage() {
  return { entries: widthEntries.size, bytes: widthBytes, budget: widthBudget }
}
let _revision = 0

export const TextMeasurer = {
  /** Diagnostic rollback for the width cache. Invalidate dependent layout keys together. */
  setWidthCacheEnabled(enabled: boolean): void {
    if (reuseWidths === enabled) return
    reuseWidths = enabled
    TextMeasurer.clearCache()
  },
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
    const key = reuseWidths ? textCacheKey(fontSize, fontFamily, fontWeight, fontStyle, text) : ''
    const cached = reuseWidths ? widthEntries.get(key) : undefined
    if (cached !== undefined) {
      widthEntries.delete(key)
      widthEntries.set(key, cached)
      return cached
    }

    const revision = _revision
    const ctx = getMeasureCtx()
    let width: number
    if (!ctx) {
      width = estimateTextWidth(text, fontSize)
    } else {
      ctx.font = formatCanvasFont(fontSize, fontFamily, fontWeight, fontStyle)
      width = ctx.measureText(text).width
    }
    if (reuseWidths && revision === _revision) rememberWidth(key, width)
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
    widthEntries.clear()
    widthBytes = 0
    previousVictim = undefined
    _measureCanvas = null
    _measureCtx = null
  },
}
