import { rgba, type Color } from './theme'

export interface OklabColor {
  readonly l: number
  readonly a: number
  readonly b: number
  readonly alpha: number
}

export interface OklchColor {
  /** Perceptual lightness in [0, 1]. */
  readonly l: number
  /** Perceptual chroma >= 0 (typical sRGB peak ~0.32). */
  readonly c: number
  /** Hue angle in degrees [0, 360). */
  readonly h: number
  /** Opacity in [0, 1]. */
  readonly alpha: number
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(1, value))
}

function normalizeHue(hueDeg: number): number {
  if (!Number.isFinite(hueDeg)) return 0
  const mod = hueDeg % 360
  return mod < 0 ? mod + 360 : mod
}

function srgbChannelToLinear(channel8: number): number {
  const c = clamp01(channel8 / 255)
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function linearToSrgbChannel(linear: number): number {
  const clamped = clamp01(linear)
  const encoded = clamped <= 0.0031308
    ? 12.92 * clamped
    : 1.055 * (clamped ** (1 / 2.4)) - 0.055
  return Math.round(clamp01(encoded) * 255)
}

function oklabToLinearRgb(l: number, a: number, b: number): readonly [number, number, number] {
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b
  const s_ = l - 0.0894841775 * a - 1.2914855480 * b

  const l3 = l_ * l_ * l_
  const m3 = m_ * m_ * m_
  const s3 = s_ * s_ * s_

  const r = +4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3
  const g = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3
  const bl = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.7076147010 * s3
  return [r, g, bl]
}

function isInSrgbGamut(r: number, g: number, b: number): boolean {
  const eps = 1e-5
  return (
    r >= -eps && r <= 1 + eps &&
    g >= -eps && g <= 1 + eps &&
    b >= -eps && b <= 1 + eps
  )
}

export function srgbToOklab(color: Color): OklabColor {
  const r = srgbChannelToLinear(color.r)
  const g = srgbChannelToLinear(color.g)
  const b = srgbChannelToLinear(color.b)

  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b

  const l_ = Math.cbrt(l)
  const m_ = Math.cbrt(m)
  const s_ = Math.cbrt(s)

  return {
    l: 0.2104542553 * l_ + 0.7936177850 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.4285922050 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.8086757660 * s_,
    alpha: clamp01(color.a),
  }
}

export function oklabToSrgb(lab: OklabColor): Color {
  const l = clamp01(lab.l)
  const alpha = clamp01(lab.alpha)
  if (l <= 0) return rgba(0, 0, 0, alpha)
  if (l >= 1) return rgba(255, 255, 255, alpha)

  const [r0, g0, b0] = oklabToLinearRgb(l, lab.a, lab.b)
  if (isInSrgbGamut(r0, g0, b0)) {
    return rgba(
      linearToSrgbChannel(r0),
      linearToSrgbChannel(g0),
      linearToSrgbChannel(b0),
      alpha,
    )
  }

  const c = Math.hypot(lab.a, lab.b)
  if (c <= 1e-7) {
    const gray = linearToSrgbChannel(r0)
    return rgba(gray, gray, gray, alpha)
  }
  const cosH = lab.a / c
  const sinH = lab.b / c
  let low = 0
  let high = c
  for (let i = 0; i < 18; i++) {
    const mid = (low + high) * 0.5
    const [rm, gm, bm] = oklabToLinearRgb(l, mid * cosH, mid * sinH)
    if (isInSrgbGamut(rm, gm, bm)) {
      low = mid
    } else {
      high = mid
    }
  }
  const [rf, gf, bf] = oklabToLinearRgb(l, low * cosH, low * sinH)
  return rgba(
    linearToSrgbChannel(rf),
    linearToSrgbChannel(gf),
    linearToSrgbChannel(bf),
    alpha,
  )
}

export function srgbToOklch(color: Color): OklchColor {
  const lab = srgbToOklab(color)
  const c = Math.hypot(lab.a, lab.b)
  const h = c <= 1e-6 ? 0 : normalizeHue((Math.atan2(lab.b, lab.a) * 180) / Math.PI)
  return {
    l: clamp01(lab.l),
    c,
    h,
    alpha: lab.alpha,
  }
}

export function oklchToSrgb(l: number, c: number, hDeg: number, alpha = 1): Color {
  const clampedL = clamp01(l)
  const clampedAlpha = clamp01(alpha)
  if (clampedL <= 0) return rgba(0, 0, 0, clampedAlpha)
  if (clampedL >= 1) return rgba(255, 255, 255, clampedAlpha)

  const chroma = Math.max(0, Number.isFinite(c) ? c : 0)
  const rad = (normalizeHue(hDeg) * Math.PI) / 180
  return oklabToSrgb({
    l: clampedL,
    a: chroma * Math.cos(rad),
    b: chroma * Math.sin(rad),
    alpha: clampedAlpha,
  })
}

export function oklch(l: number, c: number, hDeg: number, alpha = 1): Color {
  return oklchToSrgb(l, c, hDeg, alpha)
}

export function withAlpha(color: Color, alpha: number): Color {
  return rgba(color.r, color.g, color.b, clamp01(alpha))
}

/**
 * Perceptually uniform color interpolation in Oklab with premultiplied alpha.
 * Avoids sRGB midpoint desaturation and hue drift when mixing chromatic tokens.
 */
export function mixColorOklab(from: Color, to: Color, t: number): Color {
  if (t <= 0) return rgba(from.r, from.g, from.b, clamp01(from.a))
  if (t >= 1) return rgba(to.r, to.g, to.b, clamp01(to.a))

  const labA = srgbToOklab(from)
  const labB = srgbToOklab(to)
  const wA = labA.alpha * (1 - t)
  const wB = labB.alpha * t
  const outAlpha = labA.alpha + (labB.alpha - labA.alpha) * t
  if (outAlpha <= 1e-7) return rgba(0, 0, 0, 0)

  const weightSum = wA + wB
  const mixRatio = weightSum > 1e-7 ? wB / weightSum : t
  return oklabToSrgb({
    l: labA.l + (labB.l - labA.l) * mixRatio,
    a: labA.a + (labB.a - labA.a) * mixRatio,
    b: labA.b + (labB.b - labA.b) * mixRatio,
    alpha: outAlpha,
  })
}

export function shiftOklchLightness(color: Color, deltaL: number, chromaScale = 1): Color {
  const lch = srgbToOklch(color)
  return oklchToSrgb(
    clamp01(lch.l + deltaL),
    Math.max(0, lch.c * chromaScale),
    lch.h,
    lch.alpha,
  )
}
