import { rgba, type Color } from './theme'

// Seed generation, component recipes and validation use the same sRGB
// compositing order. Resolve a translucent background before its foreground.
function linearColorChannel(channel: number): number {
  const normalized = channel / 255
  return normalized <= 0.03928
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4
}

function relativeLuminance(color: Color): number {
  return 0.2126 * linearColorChannel(color.r) +
    0.7152 * linearColorChannel(color.g) +
    0.0722 * linearColorChannel(color.b)
}

export function compositeColor(foreground: Color, background: Color): Color {
  const alpha = foreground.a + background.a * (1 - foreground.a)
  if (alpha <= 0) return rgba(0, 0, 0, 0)
  return {
    r: (foreground.r * foreground.a + background.r * background.a * (1 - foreground.a)) / alpha,
    g: (foreground.g * foreground.a + background.g * background.a * (1 - foreground.a)) / alpha,
    b: (foreground.b * foreground.a + background.b * background.a * (1 - foreground.a)) / alpha,
    a: alpha,
  }
}

export function contrastRatio(foreground: Color, background: Color, backdrop: Color = rgba(255, 255, 255)): number {
  const opaqueBackground = background.a < 1 ? compositeColor(background, backdrop) : background
  const opaqueForeground = foreground.a < 1 ? compositeColor(foreground, opaqueBackground) : foreground
  const foregroundLuminance = relativeLuminance(opaqueForeground)
  const backgroundLuminance = relativeLuminance(opaqueBackground)
  const lighter = Math.max(foregroundLuminance, backgroundLuminance)
  const darker = Math.min(foregroundLuminance, backgroundLuminance)
  return (lighter + 0.05) / (darker + 0.05)
}
