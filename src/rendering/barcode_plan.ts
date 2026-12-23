import type { Size } from '../core/render_object'
import { qrcodegen } from './qrcode'

export type BarcodeType = 'ean13' | 'ena13' | 'ean8' | 'upca' | 'itf' | 'code39' | 'code128' | 'qrcode'

export interface BarcodeOptions {
  type?: BarcodeType | string
  text?: string
  width?: number
  height?: number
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
}

export interface BarcodeMetrics extends Size {
  valid: boolean
  type: Exclude<BarcodeType, 'ena13'>
  message?: string
}

export interface BarcodeVectorPlan extends BarcodeMetrics {
  modules: boolean[]
  qrBorder?: number
  barHeight: number
  displayText: string
}

export interface BarcodePlan extends BarcodeVectorPlan {
  moduleWidth: number
  symbolWidth: number
  symbolOffsetX: number
  fitsWidth: boolean
  fitsHeight: boolean
  fixedModuleWidth: boolean
}

const defaultBarcodeWidth = 120
const defaultBarcodeHeight = 48
const defaultQrSize = 48
const defaultQuietZone = 10
export const defaultQrBorder = 2
const maxBarcodePlanCacheSize = 256
const barcodePlanCache = new Map<string, BarcodePlan>()

const eanL: Record<string, string> = {
  '0': '0001101',
  '1': '0011001',
  '2': '0010011',
  '3': '0111101',
  '4': '0100011',
  '5': '0110001',
  '6': '0101111',
  '7': '0111011',
  '8': '0110111',
  '9': '0001011',
}

const eanG: Record<string, string> = {
  '0': '0100111',
  '1': '0110011',
  '2': '0011011',
  '3': '0100001',
  '4': '0011101',
  '5': '0111001',
  '6': '0000101',
  '7': '0010001',
  '8': '0001001',
  '9': '0010111',
}

const eanR: Record<string, string> = {
  '0': '1110010',
  '1': '1100110',
  '2': '1101100',
  '3': '1000010',
  '4': '1011100',
  '5': '1001110',
  '6': '1010000',
  '7': '1000100',
  '8': '1001000',
  '9': '1110100',
}

const eanParity = [
  'LLLLLL',
  'LLGLGG',
  'LLGGLG',
  'LLGGGL',
  'LGLLGG',
  'LGGLLG',
  'LGGGLL',
  'LGLGLG',
  'LGLGGL',
  'LGGLGL',
]

const code39Patterns: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  '$': 'nwnwnwnnn',
  '/': 'nwnwnnnwn',
  '+': 'nwnnnwnwn',
  '%': 'nnnwnwnwn',
  '*': 'nwnnwnwnn',
}

const code128Patterns = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312',
  '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222',
  '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131',
  '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321',
  '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121',
  '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321',
  '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224',
  '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114',
  '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112',
  '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113',
  '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412',
  '211214', '211232', '2331112',
]

export function normalizeBarcodeType(type: BarcodeOptions['type']): Exclude<BarcodeType, 'ena13'> {
  const raw = String(type ?? 'code128').toLowerCase()
  if (raw === 'ena13' || raw === 'ean13') return 'ean13'
  if (raw === 'ean8' || raw === 'upca' || raw === 'itf') return raw
  if (raw === 'code39') return 'code39'
  if (raw === 'qrcode') return 'qrcode'
  return 'code128'
}

export function measureBarcode(options: BarcodeOptions): BarcodeMetrics {
  const plan = createBarcodePlan(options)
  return toBarcodeMetrics(plan)
}

export function barcodeToVectorPlan(options: BarcodeOptions): BarcodeVectorPlan {
  const plan = createBarcodePlan(options)
  return {
    width: plan.width,
    height: plan.height,
    valid: plan.valid,
    type: plan.type,
    message: plan.message,
    modules: [...plan.modules],
    qrBorder: plan.qrBorder,
    barHeight: plan.barHeight,
    displayText: plan.displayText,
  }
}

export function toBarcodeMetrics(plan: BarcodePlan): BarcodeMetrics {
  return {
    width: plan.width,
    height: plan.height,
    valid: plan.valid,
    type: plan.type,
    message: plan.message,
  }
}

export function createBarcodePlan(options: BarcodeOptions): BarcodePlan {
  const key = [
    normalizeBarcodeType(options.type),
    options.text ?? '',
    options.width ?? '',
    options.height ?? '',
    options.showText === false ? '0' : '1',
    options.quietZone ?? '',
    options.qrCorrection ?? '',
    options.qrMode, options.qrVersion, options.qrCharset, options.code128Set,
    options.moduleWidth ?? '',
    options.barHeight ?? '',
  ].join('\u0000')
  const cached = barcodePlanCache.get(key)
  if (cached) {
    barcodePlanCache.delete(key)
    barcodePlanCache.set(key, cached)
    return cached
  }
  const plan = createBarcodePlanUncached(options)
  barcodePlanCache.set(key, plan)
  if (barcodePlanCache.size > maxBarcodePlanCacheSize) {
    const oldestKey = barcodePlanCache.keys().next().value
    if (oldestKey) barcodePlanCache.delete(oldestKey)
  }
  return plan
}

function createBarcodePlanUncached(options: BarcodeOptions): BarcodePlan {
  const type = normalizeBarcodeType(options.type)
  if (type === 'qrcode') {
    return createQrPlan(options, type)
  }
  const quietZone = options.quietZone ?? defaultQuietZone
  const width = Math.max(1, options.width ?? defaultBarcodeWidth)
  const height = Math.max(1, options.height ?? defaultBarcodeHeight)
  const fixedModuleWidth = options.moduleWidth !== undefined
  if (!Number.isInteger(quietZone) || quietZone < 0 || quietZone > 1024
    || (fixedModuleWidth && !isFinitePositiveNumber(options.moduleWidth))
    || (options.barHeight !== undefined && !isFinitePositiveNumber(options.barHeight))) {
    return invalidLinearPlan(type, width, height, '条码属性无效', fixedModuleWidth)
  }
  const text = options.text ?? ''
  const encoded = type === 'code128' ? encodeCode128(text, options.code128Set)
    : type === 'code39' ? encodeCode39(text)
    : type === 'itf' ? encodeInterleaved(text)
    : encodeRetail(text, type)
  if (!encoded.valid) {
    return invalidLinearPlan(type, width, height, encoded.message, fixedModuleWidth)
  }
  const modules = addQuiet(encoded.modules, quietZone)
  const showText = options.showText !== false
  const textHeight = showText ? 14 : 0
  const barHeight = options.barHeight ?? Math.max(1, height - textHeight)
  const moduleWidth = options.moduleWidth ?? width / modules.length
  const symbolWidth = modules.length * moduleWidth
  const symbolOffsetX = Math.max(0, (width - symbolWidth) / 2)
  const fitsWidth = symbolWidth <= width + 1e-9
  const fitsHeight = barHeight + textHeight <= height + 1e-9
  if ((fixedModuleWidth && !fitsWidth) || (options.barHeight !== undefined && !fitsHeight)) {
    return {
      type,
      valid: false,
      message: '条码空间不足',
      modules: [],
      width,
      height,
      barHeight,
      displayText: '',
      moduleWidth,
      symbolWidth,
      symbolOffsetX,
      fitsWidth,
      fitsHeight,
      fixedModuleWidth,
    }
  }
  return {
    type,
    valid: true,
    modules,
    width,
    height,
    barHeight,
    displayText: encoded.text,
    moduleWidth,
    symbolWidth,
    symbolOffsetX,
    fitsWidth,
    fitsHeight,
    fixedModuleWidth,
  }
}

function invalidLinearPlan(
  type: Exclude<BarcodeType, 'ena13' | 'qrcode'>,
  width: number,
  height: number,
  message: string | undefined,
  fixedModuleWidth: boolean,
): BarcodePlan {
  return {
    type,
    valid: false,
    message,
    modules: [],
    width,
    height,
    barHeight: height,
    displayText: '',
    moduleWidth: 0,
    symbolWidth: 0,
    symbolOffsetX: 0,
    fitsWidth: false,
    fitsHeight: false,
    fixedModuleWidth,
  }
}

function isFinitePositiveNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function encodeQr(options: BarcodeOptions) {
  const ecc = qrcodegen.QrCode.Ecc
  const levels = { L: ecc.LOW, M: ecc.MEDIUM, Q: ecc.QUARTILE, H: ecc.HIGH }
  const text = options.text ?? ''
  const version = options.qrVersion ?? 0
  if (!Number.isInteger(version) || version < 0 || version > 40) throw new Error('二维码版本必须为 0–40')
  const segment = qrcodegen.QrSegment
  const mode = options.qrMode ?? 'auto'
  const charset = options.qrCharset ?? 'utf8'
  if (!version && !options.qrCorrection && mode === 'auto' && charset === 'utf8') {
    return qrcodegen.QrCode.encodeText(text, ecc.MEDIUM)
  }
  let segments: qrcodegen.QrSegment[]
  if (mode === 'numeric') segments = [segment.makeNumeric(text)]
  else if (mode === 'alphanumeric') segments = [segment.makeAlphanumeric(text)]
  else if (mode === 'byte' || charset !== 'utf8') {
    if (charset === 'latin1' && /[^\x00-\xff]/.test(text)) throw new Error('内容超出 Latin-1 字符集')
    const bytes = charset === 'latin1' ? Array.from(text, c => c.charCodeAt(0)) : segment.toUtf8ByteArray(text)
    segments = [segment.makeBytes(bytes)]
    if (charset === 'utf8-eci') segments.unshift(segment.makeEci(26))
  } else segments = segment.makeSegments(text)
  return qrcodegen.QrCode.encodeSegments(segments, levels[options.qrCorrection ?? 'M'],
    version || 1, version || 40, -1, !options.qrCorrection)
}

function createQrPlan(options: BarcodeOptions, type: Exclude<BarcodeType, 'ena13'>): BarcodePlan {
  const size = Math.max(1, options.width ?? options.height ?? defaultQrSize)
  const height = Math.max(1, options.height ?? size)
  try {
    const border = options.quietZone ?? defaultQrBorder
    if (!Number.isInteger(border) || border < 0 || border > 1024) throw new Error('二维码留白无效')
    const qr = encodeQr(options)
    const modules: boolean[] = []
    for (let row = 0; row < qr.size; row++) {
      for (let col = 0; col < qr.size; col++) {
        modules.push(qr.getModule(col, row))
      }
    }
    return {
      type,
      valid: true,
      modules,
      width: size,
      height,
      qrBorder: border,
      barHeight: qr.size,
      displayText: String(qr.size),
      moduleWidth: 0,
      symbolWidth: size,
      symbolOffsetX: 0,
      fitsWidth: true,
      fitsHeight: true,
      fixedModuleWidth: false,
    }
  } catch (error) {
    return {
      type,
      valid: false,
      message: String(error),
      modules: [],
      width: size,
      height,
      barHeight: height,
      displayText: '',
      moduleWidth: 0,
      symbolWidth: size,
      symbolOffsetX: 0,
      fitsWidth: true,
      fitsHeight: true,
      fixedModuleWidth: false,
    }
  }
}

function encodeRetail(text: string, type: 'ean8' | 'ean13' | 'upca') {
  const digits = text.replace(/\s/g, '')
  const length = type === 'ean8' ? 8 : type === 'upca' ? 12 : 13
  const name = type === 'upca' ? 'UPC-A' : 'EAN-' + length
  if (!/^\d+$/.test(digits) || (digits.length !== length - 1 && digits.length !== length)) {
    return { valid: false, modules: [], text: '', message: name + ' 需要 ' + (length - 1) + ' 或 ' + length + ' 位数字' }
  }
  const body = digits.slice(0, length - 1)
  let sum = 0
  for (let i = 0; i < body.length; i++) sum += Number(body[i]) * ((body.length - i) % 2 ? 3 : 1)
  const full = body + (10 - sum % 10) % 10
  if (digits.length === length && digits !== full) {
    return { valid: false, modules: [], text: '', message: name + ' 校验位错误' }
  }
  // UPC-A has the same bars as EAN-13 with a leading zero.
  const parity = type === 'ean13' ? eanParity[Number(full[0])]! : type === 'ean8' ? 'LLLL' : 'LLLLLL'
  const data = type === 'ean13' ? full.slice(1) : full
  let bits = '101'
  for (let i = 0; i < parity.length; i++) bits += (parity[i] === 'L' ? eanL : eanG)[data[i]!]
  bits += '01010'
  for (const digit of data.slice(parity.length)) bits += eanR[digit]
  return { valid: true, modules: bitsToModules(bits + '101'), text: full }
}

const itfPatterns = ['nnwwn', 'wnnnw', 'nwnnw', 'wwnnn', 'nnwnw', 'wnwnn', 'nwwnn', 'nnnww', 'wnnwn', 'nwnwn']

function encodeInterleaved(text: string) {
  if (!/^(\d\d)+$/.test(text)) {
    return { valid: false, modules: [], text: '', message: '交叉二五码需要偶数位数字' }
  }
  let bits = '1010'
  for (let i = 0; i < text.length; i += 2) {
    const bars = itfPatterns[Number(text[i])]!
    const spaces = itfPatterns[Number(text[i + 1])]!
    for (let j = 0; j < 5; j++) {
      bits += bars[j] === 'w' ? '111' : '1'
      bits += spaces[j] === 'w' ? '000' : '0'
    }
  }
  return { valid: true, modules: bitsToModules(bits + '11101'), text }
}

function encodeCode39(text: string): { valid: boolean; modules: boolean[]; text: string; message?: string } {
  if (!text || text.includes('*')) return { valid: false, modules: [], text: '', message: 'Code 39 内容不能为空或包含起止符 *' }
  const value = text.toUpperCase()
  const content = `*${value}*`
  const modules: boolean[] = []
  for (let index = 0; index < content.length; index++) {
    const char = content[index]!
    const pattern = code39Patterns[char]
    if (!pattern) {
      return { valid: false, modules: [], text: '', message: `Unsupported CODE39 character: ${char}` }
    }
    appendCode39Pattern(modules, pattern)
    if (index < content.length - 1) modules.push(false)
  }
  return { valid: true, modules, text: value }
}

function appendCode39Pattern(modules: boolean[], pattern: string): void {
  for (let i = 0; i < pattern.length; i++) {
    const width = pattern[i] === 'w' ? 3 : 1
    const black = i % 2 === 0
    for (let j = 0; j < width; j++) modules.push(black)
  }
}

function encodeCode128(text: string, set: BarcodeOptions['code128Set'] = 'auto'): { valid: boolean; modules: boolean[]; text: string; message?: string } {
  if (text.length === 0) {
    return { valid: false, modules: [], text: '', message: 'CODE128 内容不能为空' }
  }
  const codes: number[] = []
  if (set === 'A') {
    if (/[^\x00-\x5f]/.test(text)) return { valid: false, modules: [], text: '', message: 'Code 128 A 仅支持 ASCII 0–95' }
    codes.push(103)
    for (const c of text) codes.push((c.charCodeAt(0) + 64) % 96)
  } else if (set === 'C') {
    if (!/^(\d\d)+$/.test(text)) return { valid: false, modules: [], text: '', message: 'Code 128 C 需要偶数位数字' }
    codes.push(105)
    appendCode128DigitPairs(codes, text)
  } else {
    if (/[^\x20-\x7f]/.test(text)) return { valid: false, modules: [], text: '', message: 'CODE128 仅支持 ASCII 32-127' }
    // Set C saves one symbol per pair. Switch only when this pays for the latch.
    let numeric = false
    for (let i = 0; i < text.length;) {
      let end = i
      if (set === 'auto') while (end < text.length && /[0-9]/.test(text[end]!)) end++
      const count = end - i
      const usePairs = count >= (i === 0 && end === text.length ? 2 : i === 0 || end === text.length ? 4 : 6)
      if (!usePairs || count % 2) {
        if (!i) codes.push(104)
        else if (numeric) codes.push(100)
        numeric = false
        codes.push(text.charCodeAt(i++) - 32)
        if (!usePairs) continue
      }
      codes.push(i === 0 ? 105 : 99)
      appendCode128DigitPairs(codes, text.slice(i, end))
      numeric = true
      i = end
    }
  }
  let checksum = codes[0]!
  for (let i = 1; i < codes.length; i++) checksum += codes[i]! * i
  codes.push(checksum % 103, 106)
  const modules: boolean[] = []
  for (const code of codes) {
    appendCode128Pattern(modules, code128Patterns[code]!)
  }
  return { valid: true, modules, text }
}

function appendCode128DigitPairs(codes: number[], digits: string): void {
  for (let index = 0; index < digits.length; index += 2) {
    codes.push(Number(digits.slice(index, index + 2)))
  }
}

function appendCode128Pattern(modules: boolean[], pattern: string): void {
  let black = true
  for (const char of pattern) {
    const width = Number(char)
    for (let i = 0; i < width; i++) modules.push(black)
    black = !black
  }
}

function bitsToModules(bits: string): boolean[] {
  return Array.from(bits, bit => bit === '1')
}

function addQuiet(modules: boolean[], quietZone: number): boolean[] {
  return [...Array(Math.max(0, quietZone)).fill(false), ...modules, ...Array(Math.max(0, quietZone)).fill(false)]
}
