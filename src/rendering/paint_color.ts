import type { Color } from '../theme/theme'

const namedColors = new Map([
  ['black', 0xff000000], ['silver', 0xffc0c0c0], ['gray', 0xff808080], ['grey', 0xff808080], ['white', 0xffffffff],
  ['maroon', 0xff800000], ['red', 0xffff0000], ['purple', 0xff800080], ['fuchsia', 0xffff00ff],
  ['green', 0xff008000], ['lime', 0xff00ff00], ['olive', 0xff808000], ['yellow', 0xffffff00],
  ['navy', 0xff000080], ['blue', 0xff0000ff], ['teal', 0xff008080], ['aqua', 0xff00ffff],
  ['rebeccapurple', 0xff663399], ['transparent', 0x00000000],
])

export function parsePaintColor(value: string): number | undefined {
  let css = value.trim().toLowerCase()
  const named = namedColors.get(css)
  if (named !== undefined) return named
  if (/^#[0-9a-f]{3,4}$/.test(css)) css = '#' + [...css.slice(1)].map(char => char + char).join('')
  if (/^#[0-9a-f]{6}$/.test(css)) return 0xff000000 + parseInt(css.slice(1), 16)
  if (/^#[0-9a-f]{8}$/.test(css)) return parseInt(css.slice(7) + css.slice(1, 7), 16)
  const channels = /^rgba?\(([^)]+)\)$/.exec(css)?.[1]?.split(',')
  if (!channels || channels.length < 3 || channels.length > 4 || channels.some(channel => !channel.trim())) return undefined
  const [red, green, blue, alpha = 1] = channels.map(Number)
  if (red === undefined || green === undefined || blue === undefined || ![red, green, blue, alpha].every(Number.isFinite)) return undefined
  return ((byte(alpha * 255) << 24) | (byte(red) << 16) | (byte(green) << 8) | byte(blue)) >>> 0
}

function byte(value: number): number {
  return Math.min(255, Math.max(0, Math.round(value)))
}

export function colorToHex(color: Color, includeAlpha = color.a < 1): string {
  const hex = (value: number) => byte(value).toString(16).padStart(2, '0')
  return '#' + hex(color.r) + hex(color.g) + hex(color.b) + (includeAlpha ? hex(color.a * 255) : '')
}

/** Strict #RRGGBB or #RRGGBBAA for property editors. */
export function parseHexColor(value: string): Color | undefined {
  const text = value.trim()
  const match = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(text)
  if (!match) return undefined
  const hex = match[1]!
  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16),
    a: hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1,
  }
}
