import { deriveSurfaceAccents } from '../theme/control_finish'
import { deriveComponentPolicy } from '../theme/component_policy'
import { colorToCSS, lerpColor, rgba, type Color, type ResolvedTheme } from '../theme/theme'
import { snapPointToPixels } from './pixel_geometry'
import { prepareCircleShadow, type DrawList, type RoundedSurfaceOptions } from './draw_list'

// Overlays share a light source. Their transparent middle preserves the state's base colour.
function finish(rim: number, light: number, shade: number): RoundedSurfaceOptions {
  return {
    hairline: true,
    topHighlightColor: rgba(255, 255, 255, rim),
    sheen: {
      topColor: rgba(255, 255, 255, light),
      bottomColor: rgba(13, 29, 57, shade),
    },
  }
}

// Satin, accent, inset, glass and elevated surfaces share the same painter.
// Lens and indicator fills use the actual path so they need no second shadow pass.
export const accentFinish: RoundedSurfaceOptions = {
  hairline: true,
  topHighlightColor: rgba(193, 235, 255, 0.54),
  sheen: { topColor: rgba(115, 211, 255, 0.34), bottomColor: rgba(0, 17, 103, 0.28) },
}

export const dangerFinish: RoundedSurfaceOptions = {
  hairline: true,
  topHighlightColor: rgba(255, 228, 226, 0.46),
  sheen: { topColor: rgba(255, 172, 162, 0.23), bottomColor: rgba(92, 9, 21, 0.24) },
}

export const indicatorFinish: RoundedSurfaceOptions = {
  hairline: true,
  topHighlightColor: rgba(220, 249, 255, 0.62),
  sheen: { topColor: rgba(205, 246, 255, 0.36), bottomColor: rgba(0, 49, 148, 0.18) },
}

export const popupSheen = {
  diagonal: true,
  topColor: rgba(148, 197, 255, 0.085),
  bottomColor: rgba(87, 116, 182, 0.04),
}

const silver = {
  satin: finish(0.95, 0.78, 0.095),
  glass: {
    hairline: true,
    topHighlightColor: rgba(255, 255, 255, 0.92),
    sheen: { topColor: rgba(255, 255, 255, 0.74), bottomColor: rgba(80, 119, 192, 0.085) },
  },
  elevated: {
    hairline: true, topHighlightColor: rgba(255, 255, 255, 0.92),
    sheen: { diagonal: true, topColor: rgba(255, 255, 255, 0.54), bottomColor: rgba(69, 111, 183, 0.045) },
  },
  selection: finish(0.94, 0.49, 0.10),
  inset: {
    hairline: true,
    topHighlightColor: rgba(28, 47, 80, 0.07),
    sheen: { topColor: rgba(35, 58, 95, 0.075), bottomColor: rgba(255, 255, 255, 0.72) },
  },
}

const graphite: typeof silver = {
  satin: finish(0.36, 0.19, 0.28),
  glass: {
    hairline: true,
    topHighlightColor: rgba(205, 227, 255, 0.24),
    sheen: { topColor: rgba(203, 222, 255, 0.14), bottomColor: rgba(3, 15, 39, 0.32) },
  },
  elevated: {
    hairline: true, topHighlightColor: rgba(255, 255, 255, 0.15),
    sheen: { diagonal: true, topColor: rgba(207, 228, 255, 0.08), bottomColor: rgba(0, 12, 34, 0.16) },
  },
  selection: finish(0.46, 0.19, 0.22),
  inset: {
    hairline: true,
    topHighlightColor: rgba(0, 0, 0, 0.25),
    sheen: { topColor: rgba(0, 0, 0, 0.22), bottomColor: rgba(178, 208, 255, 0.046) },
  },
}

export function blendFinish(from: RoundedSurfaceOptions, to: RoundedSurfaceOptions, progress: number): RoundedSurfaceOptions {
  if (progress <= 0) return from
  if (progress >= 1) return to
  const mix = (a?: Color, b?: Color) => lerpColor(a ?? rgba(0, 0, 0, 0), b ?? rgba(0, 0, 0, 0), progress)
  return {
    hairline: true,
    topHighlightColor: mix(from.topHighlightColor, to.topHighlightColor),
    sheen: {
      topColor: mix(from.sheen?.topColor, to.sheen?.topColor),
      bottomColor: mix(from.sheen?.bottomColor, to.sheen?.bottomColor),
    },
  }
}

const graphiteButton = finish(0.17, 0.105, 0.16)

export function controlFinish(light: boolean, pressed = false): RoundedSurfaceOptions {
  const palette = light ? silver : graphite
  return pressed ? palette.inset : light ? silver.satin : graphiteButton
}

export function surfaceFinish(theme: ResolvedTheme, role: keyof typeof silver | 'track', disabled = false): RoundedSurfaceOptions | undefined {
  if (disabled || theme.contrastMode === 'high') return undefined
  const policy = deriveComponentPolicy(theme)
  const key = role === 'track' ? 'track' : role === 'glass' ? 'chrome'
    : role === 'elevated' ? 'panel' : role === 'selection' ? 'selection' : 'control'
  const mode = policy[key]
  const finishKey = role === 'track' ? 'inset' : role
  if (mode === 'flat' && theme.components?.[key] === 'flat') return undefined
  if (mode === 'flat' || mode === 'standard') return deriveSurfaceAccents(theme)[role]
  const { r, g, b } = theme.surfaceContent
  return (r * 0.299 + g * 0.587 + b * 0.114 >= 140 ? silver : graphite)[finishKey]
}

// Dense column headers need a quieter reflection than window chrome.
const darkGridGlass = finish(0.14, 0.075, 0.18)

export function paintChromeStrip(
  dl: DrawList, theme: ResolvedTheme, x: number, y: number, width: number, height: number,
  color: Color, disabled = false, role: 'chrome' | 'grid' = 'chrome',
): void {
  const glass = surfaceFinish(theme, 'glass', disabled)
  const material = role === 'grid' && glass === graphite.glass ? darkGridGlass : glass
  if (material) dl.fillAndStrokeRect(x, y, width, height, color, undefined, 0, 0, material)
  else dl.fillRect(x, y, width, height, color, 0)
}

/** Tint the existing strip without covering its reflected edge. */
export function paintHeaderState(
  dl: DrawList, theme: ResolvedTheme, x: number, y: number, width: number, height: number,
  fallback: Color, selected: boolean, disabled = false,
): void {
  if (disabled || deriveComponentPolicy(theme).chrome === 'flat') {
    dl.fillRect(x, y, width, height, fallback, 0)
    return
  }
  dl.fillRect(x, y, width, height, selected ? { ...theme.focusBorder, a: 0.12 } : theme.stateHoverOverlay, 0)
  if (selected && height >= 2) dl.fillRect(x, y + height - 2, width, 2, theme.focusBorder, 0)
}

export function paintPanelFill(
  dl: DrawList, theme: ResolvedTheme, x: number, y: number, width: number, height: number,
  color: Color, radius: number,
): void {
  const finish = surfaceFinish(theme, 'elevated')
  if (color.a <= 0) return
  if (!finish) {
    dl.fillRect(x, y, width, height, color, radius)
    return
  }
  const fade = (c: Color) => ({ ...c, a: c.a * color.a })
  const treatment = color.a >= 1 ? finish : {
    ...finish,
    topHighlightColor: finish.topHighlightColor && fade(finish.topHighlightColor),
    sheen: finish.sheen && { ...finish.sheen, topColor: fade(finish.sheen.topColor), bottomColor: fade(finish.sheen.bottomColor) },
  }
  dl.fillAndStrokeRect(x, y, width, height, color, undefined, 0, radius, treatment)
}

export function indicatorSurface(theme: ResolvedTheme, accent = indicatorFinish): RoundedSurfaceOptions {
  return deriveComponentPolicy(theme).indicatorTone === 'accent' ? accent : deriveSurfaceAccents(theme).accent
}

// Compact indicators share the same inset well and illuminated fill as a full-size slider.
export function paintIndicator(
  dl: DrawList, theme: ResolvedTheme, x: number, y: number, width: number, height: number,
  fraction: number, track: Color, fill: Color, plain = false, outline?: Color,
): void {
  if (width <= 0 || height <= 0) return
  const radius = height / 2
  const inset = surfaceFinish(theme, 'track', plain)
  if (outline && !plain && height >= 3) dl.fillAndStrokeRect(x, y, width, height, track, outline, 1, radius, inset)
  else if (inset) dl.fillAndStrokeRect(x, y, width, height, track, undefined, 0, radius, inset)
  else dl.fillRect(x, y, width, height, track, radius)
  if (!Number.isFinite(fraction) || fraction <= 0) return
  const span = Math.min(1, fraction) * width
  if (!plain && deriveComponentPolicy(theme).indicator === 'lens') {
    dl.fillAndStrokeRect(x, y, span, height, fill, undefined, 0, radius, indicatorSurface(theme))
  } else dl.fillRect(x, y, span, height, fill, radius)
}

/** Use one device-aligned centre for the caster, fill, rim and any inner mark. */
export function paintLensCircle(
  ctx: CanvasRenderingContext2D, cx: number, cy: number, radius: number, fill: Color,
  role: 'thumb' | 'indicator', shadow: Color, blur: number, dy: number, strength = 1,
) {
  const center = snapPointToPixels(ctx, cx, cy)
  if (radius <= 0) return center
  ctx.save()
  try {
    if (shadow.a > 0) prepareCircleShadow(ctx, center.x, center.y, radius, shadow, blur, dy)
    ctx.beginPath()
    ctx.arc(center.x, center.y, radius, 0, Math.PI * 2)
    ctx.fillStyle = lensFill(ctx, center.y - radius, radius * 2, fill, role, strength)
    ctx.fill()
  } finally {
    ctx.restore()
  }
  return center
}

// A single caster fill keeps the reflection from casting another shadow.
export function lensFill(
  ctx: CanvasRenderingContext2D, y: number, height: number, color: Color, role: 'thumb' | 'indicator' | 'progress', strength = 1,
): string | CanvasGradient {
  if (height <= 2 || typeof ctx.createLinearGradient !== 'function') return colorToCSS(color)
  const gradient = ctx.createLinearGradient(0, y, 0, y + height)
  const thumb = role === 'thumb'
  const highlight = role === 'progress' ? rgba(90, 223, 255) : rgba(255, 255, 255)
  const light = thumb ? 0.8 : role === 'progress' ? 0.55 : 0.25
  const top = lerpColor(color, highlight, light)
  const bottom = lerpColor(color, rgba(26, 46, 86), thumb ? 0.17 : 0.23)
  gradient.addColorStop(0, colorToCSS(strength === 1 ? top : lerpColor(bottom, top, strength)))
  gradient.addColorStop(0.46, colorToCSS(color))
  gradient.addColorStop(1, colorToCSS(strength === 1 ? bottom : lerpColor(top, bottom, strength)))
  return gradient
}
