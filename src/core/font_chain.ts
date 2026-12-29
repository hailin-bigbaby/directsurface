import { formatCanvasFont } from './text_measurer'
import { BoundedCache } from './bounded_cache'

export type FontRole = 'ui' | 'mono' | 'numeric'
export type Family = Readonly<{ name: string, kind: 'named' | 'generic' }>
export type FontChain = Readonly<{
  families: readonly Family[]
  css: string
  epoch: number
}>
export interface FontRequest {
  sizePx: number
  weight?: number
  style?: 'normal' | 'italic'
  direction?: 'ltr' | 'rtl'
  locale?: string
  letterSpacingPx?: number
  wordSpacingPx?: number
  kerning?: 'auto' | 'normal' | 'none'
}
export type FontDescriptor = Readonly<Required<FontRequest> & { chain: FontChain, css: string }>

/** Build at style creation. Keep the already resolved chain shared by all sizes. */
export function describeFont(chain: FontChain, request: FontRequest): FontDescriptor {
  const { sizePx, weight = 400, style = 'normal', direction = 'ltr', locale = 'und',
    letterSpacingPx = 0, wordSpacingPx = 0, kerning = 'auto' } = request
  if (![sizePx, weight, letterSpacingPx, wordSpacingPx].every(Number.isFinite)
    || sizePx <= 0 || !Number.isInteger(weight) || weight < 1 || weight > 1000) {
    throw new RangeError('Invalid font metrics')
  }
  const css = formatCanvasFont(sizePx, chain.css, weight, style)
  return Object.freeze({ chain, sizePx, weight, style, direction, locale,
    letterSpacingPx, wordSpacingPx, kerning, css })
}
const generics = new Set(['serif','sans-serif','monospace','cursive','fantasy','system-ui',
  'ui-serif','ui-sans-serif','ui-monospace','ui-rounded','emoji','math','fangsong'])
const parsed = new BoundedCache<string, readonly Family[]>(256)
const named = (name: string): Family => Object.freeze({ name, kind: 'named' })
const generic = (name: string): Family => Object.freeze({ name, kind: 'generic' })
const invalid = (): never => { throw new TypeError('Invalid font-family declaration') }

// Parse family names, not the CSS font shorthand. Keep quoted keywords as names.
export function parseFontFamilies(input: string): readonly Family[] {
  const hit = parsed.get(input)
  if (hit) return hit
  if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(input)) {
    const lower = input.toLowerCase()
    const one = Object.freeze([generics.has(lower) ? generic(lower) : named(input)])
    if (input.length <= 2048) parsed.set(input, one)
    return one
  }
  const list: Family[] = []
  let i = 0
  const space = () => { while (i < input.length && /[ \t\n\r\f]/.test(input[i]!)) i++ }
  do {
    space()
    const quote = input[i] === '"' || input[i] === "'" ? input[i++] : undefined
    let name = ''
    while (i < input.length && input[i] !== (quote ?? ',')) {
      const c = input[i++]!
      if (c === '\\') {
        const hex = /^[\da-f]{1,6}/i.exec(input.slice(i))
        if (hex) {
          const cp = parseInt(hex[0], 16)
          if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) invalid()
          name += String.fromCodePoint(cp)
          i += hex[0].length
          if (i < input.length && /\s/.test(input[i]!)) i++
        } else {
          if (i === input.length) invalid()
          name += input[i++]
        }
      } else if (!quote && /\s/.test(c)) {
        space()
        if (i < input.length && input[i] !== ',') name += ' '
      } else {
        if (!quote && !/[-_a-zA-Z0-9\u0080-\uffff]/.test(c)) invalid()
        name += c
      }
    }
    if (quote && input[i++] !== quote) invalid()
    space()
    if (!name.trim() || /[\x00-\x1f]/.test(name) || (i < input.length && input[i] !== ',')) invalid()
    const lower = name.toLowerCase()
    list.push(!quote && generics.has(lower) ? generic(lower) : named(name))
  } while (i++ < input.length)
  Object.freeze(list)
  if (input.length <= 2048 && list.length <= 64) parsed.set(input, list)
  return list
}

export const primaryUIFamily = 'Source Han Sans CN'
const ui = [primaryUIFamily, 'PingFang SC', 'Microsoft YaHei UI', 'Microsoft YaHei']
const defaults = { ui, mono: ['Cascadia Code','Consolas',...ui], numeric: ['Inter',...ui] }

// One resolver per immutable resource generation. Call at style creation, not per glyph.
export function createFontResolver(epoch = 0, primary: string | null = primaryUIFamily) {
  const cache = new BoundedCache<string, FontChain>(128)
  return (input = '', role: FontRole = 'ui', policy: 'ui' | 'preserve' = 'ui'): FontChain => {
    const key = role + ':' + policy + ':' + input
    const cached = cache.get(key)
    if (cached) return cached
    const declared = input.trim() ? parseFontFamilies(input) : []
    const tail = declared[declared.length - 1]
    const preserve = policy === 'preserve' || declared.some((f,i) => f.kind === 'generic' && (i === 0 || i < declared.length - 1))
    const list = [...declared]
    if (!preserve) {
      if (tail?.kind === 'generic') list.pop()
      const seen = new Set(list.map(f => f.name.toLowerCase()))
      for (const name of declared.length ? ui : defaults[role]) {
        if (!seen.has(name.toLowerCase())) list.push(named(name))
      }
      list.push(tail?.kind === 'generic' ? tail : generic(role === 'mono' ? 'monospace' : 'sans-serif'))
    }
    if (!list.length) invalid()
    const families = Object.freeze(preserve ? list : list.flatMap(f =>
      f.name.toLowerCase() === primaryUIFamily.toLowerCase() ? (primary ? [named(primary)] : []) : [f]))
    const css = families.map(f => f.kind === 'generic' ? f.name : JSON.stringify(f.name)).join(', ')
    const result = Object.freeze({ families, css, epoch })
    if (input.length <= 2048 && families.length <= 64) {
      cache.set(key, result)
      if (css.length <= 2048) parsed.set(css, families)
    }
    return result
  }
}
