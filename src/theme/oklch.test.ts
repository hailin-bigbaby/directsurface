import { describe, expect, it } from 'vitest'
import { rgba } from './theme'
import {
  mixColorOklab,
  oklabToSrgb,
  oklch,
  oklchToSrgb,
  shiftOklchLightness,
  srgbToOklab,
  srgbToOklch,
  withAlpha,
} from './oklch'

describe('oklch perceptual color engine', () => {
  it('round-trips achromatic white, black, and neutral greys accurately', () => {
    expect(oklchToSrgb(0, 0, 240)).toEqual(rgba(0, 0, 0))
    expect(oklchToSrgb(1, 0, 240)).toEqual(rgba(255, 255, 255))

    for (const gray of [0, 32, 96, 160, 224, 255]) {
      const original = rgba(gray, gray, gray, 0.8)
      const lab = srgbToOklab(original)
      const restored = oklabToSrgb(lab)
      expect(Math.abs(restored.r - gray)).toBeLessThanOrEqual(1)
      expect(Math.abs(restored.g - gray)).toBeLessThanOrEqual(1)
      expect(Math.abs(restored.b - gray)).toBeLessThanOrEqual(1)
      expect(restored.a).toBeCloseTo(0.8, 5)
    }
  })

  it('round-trips blue, emerald, amber, and crimson within 1 sRGB unit', () => {
    const samples = [
      rgba(21, 90, 168),
      rgba(15, 122, 79),
      rgba(180, 83, 9),
      rgba(189, 45, 45),
      rgba(242, 245, 249),
      rgba(17, 20, 26),
    ]
    for (const sample of samples) {
      const lch = srgbToOklch(sample)
      const back = oklchToSrgb(lch.l, lch.c, lch.h, lch.alpha)
      expect(Math.abs(back.r - sample.r)).toBeLessThanOrEqual(1)
      expect(Math.abs(back.g - sample.g)).toBeLessThanOrEqual(1)
      expect(Math.abs(back.b - sample.b)).toBeLessThanOrEqual(1)
    }
  })

  it('gamut-clips out-of-gamut high-chroma colors into valid [0, 255] sRGB channels while preserving lightness ordering', () => {
    const dark = oklch(0.35, 0.4, 250)
    const mid = oklch(0.58, 0.4, 250)
    const bright = oklch(0.82, 0.4, 250)

    for (const color of [dark, mid, bright]) {
      expect(color.r).toBeGreaterThanOrEqual(0)
      expect(color.r).toBeLessThanOrEqual(255)
      expect(color.g).toBeGreaterThanOrEqual(0)
      expect(color.g).toBeLessThanOrEqual(255)
      expect(color.b).toBeGreaterThanOrEqual(0)
      expect(color.b).toBeLessThanOrEqual(255)
    }

    expect(srgbToOklch(mid).l).toBeGreaterThan(srgbToOklch(dark).l)
    expect(srgbToOklch(bright).l).toBeGreaterThan(srgbToOklch(mid).l)
  })

  it('interpolates colors in Oklab without midpoint muddiness and preserves endpoints', () => {
    const blue = rgba(21, 90, 168)
    const white = rgba(255, 255, 255)
    expect(mixColorOklab(blue, white, 0)).toEqual(blue)
    expect(mixColorOklab(blue, white, 1)).toEqual(white)

    const mid = mixColorOklab(blue, white, 0.5)
    const midLch = srgbToOklch(mid)
    expect(midLch.l).toBeGreaterThan(srgbToOklch(blue).l)
    expect(midLch.l).toBeLessThan(1)
    expect(midLch.c).toBeGreaterThan(0.02)
  })

  it('shifts lightness and updates alpha cleanly', () => {
    const base = rgba(24, 98, 184)
    const lighter = shiftOklchLightness(base, 0.08)
    const darker = shiftOklchLightness(base, -0.08)
    expect(srgbToOklch(lighter).l).toBeGreaterThan(srgbToOklch(base).l)
    expect(srgbToOklch(darker).l).toBeLessThan(srgbToOklch(base).l)
    expect(withAlpha(base, 0.25)).toEqual(rgba(24, 98, 184, 0.25))
  })
})
