import type { PaintContext } from '../rendering/paint_context'
import { gridStripeColor } from '../theme/component_styles'
import { deriveControlFinish, deriveSurfaceAccents } from '../theme/control_finish'
import { type DrawList, type RoundedSurfaceOptions } from '../rendering/draw_list'
import { accentFinish, blendFinish, controlFinish, dangerFinish } from '../rendering/surface_material'
import { rgba, lerpColor, type Color, type ResolvedTheme } from '../theme/theme'

export type SurfaceAppearance = 'framed' | 'flush'

export interface SurfaceFrameStyle {
  background: Color
  border: Color
  borderRadius: number
  borderWidth?: number
  bottomBorder?: Color
  topHighlight?: Color
}

export interface ControlChromeElevationOptions {
  /** Subtle tactile bottom edge darkening for light surfaces and subtle top rim highlight for dark surfaces. */
  interactive?: boolean
  role?: 'secondary' | 'primary' | 'danger' | 'semantic'
  pressed?: boolean
  pressProgress?: number
  hoverProgress?: number
  theme?: ResolvedTheme
  disabled?: boolean
  highContrast?: boolean
  material?: 'standard' | 'satin' | 'flat'
}

function surfaceLuminance(color: Color): number {
  return color.r * 0.299 + color.g * 0.587 + color.b * 0.114
}

function surfaceChromaSpan(color: Color): number {
  return Math.max(color.r, color.g, color.b) - Math.min(color.r, color.g, color.b)
}

export function resolveControlSurfaceOptions(
  background: Color,
  border?: Color,
  options?: ControlChromeElevationOptions,
): RoundedSurfaceOptions {
  if (background.a <= 0 || options?.disabled || options?.highContrast || options?.material === 'flat') {
    return { hairline: true }
  }
  if (options?.material !== 'satin') return standardSurfaceOptions(background, border, options)
  const isLight = surfaceLuminance(background) >= 140
  if (!options.interactive) return { hairline: true }
  const raised = options.role === 'danger' ? dangerFinish
    : options.role === 'primary' || options.role === 'semantic' ? accentFinish : controlFinish(isLight)
  return blendFinish(raised, controlFinish(isLight, true), options.pressProgress ?? (options.pressed ? 1 : 0))
}

function standardSurfaceOptions(
  background: Color,
  border?: Color,
  options?: ControlChromeElevationOptions,
): RoundedSurfaceOptions {
  const isLight = surfaceLuminance(background) >= 140
  if (options?.pressed) {
    return {
      hairline: true,
      topHighlightColor: isLight ? rgba(0, 0, 0, 0.05) : rgba(0, 0, 0, 0.24),
    }
  }
  if (!options?.interactive) {
    return {
      hairline: true,
      topHighlightColor: isLight ? undefined : rgba(255, 255, 255, 0.045),
    }
  }
  if (isLight) {
    const chromaSpan = surfaceChromaSpan(background)
    const topAlpha = chromaSpan <= 28 ? 0.45 : 0.2
    const bottomAlpha = border && border.a > 0 ? Math.min(0.28, Math.max(0.14, border.a * 0.65)) : 0.16
    return {
      hairline: true,
      topHighlightColor: rgba(255, 255, 255, topAlpha),
      bottomBorderColor: rgba(15, 23, 42, bottomAlpha),
    }
  }
  return {
    hairline: true,
    topHighlightColor: rgba(255, 255, 255, 0.14),
    bottomBorderColor: rgba(0, 0, 0, 0.28),
  }
}

export const selectionShadow = { blur: 4, offsetY: 1 } as const

export function selectionPaintBounds(bounds: SurfaceFrameRect, overhang = 0): SurfaceFrameRect {
  return surfacePaintBounds({
    x: bounds.x - overhang, y: bounds.y - overhang,
    width: bounds.width + overhang * 2, height: bounds.height + overhang * 2,
  }, selectionShadow.blur, 0, selectionShadow.offsetY)
}

export interface ShadowGeometry {
  readonly blur: number
  readonly offsetX: number
  readonly offsetY: number
}

const shadows = {
  contact: { blur: 2, offsetX: 0, offsetY: 1 },
  raised: { blur: 3, offsetX: 0, offsetY: 1 },
  glow: { blur: 4, offsetX: 0, offsetY: 1 },
} as const

export const triggerShadow = shadows.raised

export function paintSurfaceShadow(dl: DrawList, rect: SurfaceFrameRect, spec: ShadowGeometry,
  color: Color, radius: number): void {
  dl.outerShadow(rect.x, rect.y, rect.width, rect.height, spec.blur, color, radius, spec.offsetX, spec.offsetY)
}

// Include all states so a pressed control also erases the preceding raised frame.
const controlShadow = Object.values(shadows).reduce<ShadowGeometry>((largest, layer) =>
  layer.blur > largest.blur ? layer : largest, shadows.contact)

// Reserve the largest footprint even while pressed or borderless. The previous
// frame may still contain the shadow outside the new surface.
export function surfacePaintBounds(bounds: SurfaceFrameRect, blur = controlShadow.blur,
  dx = controlShadow.offsetX, dy = controlShadow.offsetY): SurfaceFrameRect {
  if (bounds.width <= 0 || bounds.height <= 0 || blur <= 0) return bounds
  const spread = Math.ceil(blur * 2)
  return {
    x: bounds.x - spread + Math.min(0, dx),
    y: bounds.y - spread + Math.min(0, dy),
    width: bounds.width + 2 * spread + Math.abs(dx),
    height: bounds.height + 2 * spread + Math.abs(dy),
  }
}

export function paintControlSurface(
  dl: DrawList,
  rect: SurfaceFrameRect,
  style: SurfaceFrameStyle,
  options?: ControlChromeElevationOptions,
): void {
  const borderWidth = Math.max(0, style.borderWidth ?? 1)
  const finish = options?.theme && options.interactive && !options.disabled && options.role !== 'danger' && options.role !== 'semantic'
    ? deriveControlFinish(options.theme) : null
  if (finish && rect.width > 2 && rect.height > 2) {
    const { x, y, width, height } = rect
    const radius = Math.min(style.borderRadius, width / 2, height / 2)
    const face = options?.role === 'primary' ? finish.primary : finish.secondary
    const press = options?.pressProgress ?? (options?.pressed ? 1 : 0)
    const hover = options?.hoverProgress ?? 0
    const weight = press + (1 - press) * hover * .55
    const top = weight ? lerpColor(face.top, style.background, weight) : face.top
    const bottom = weight ? lerpColor(face.bottom, style.background, weight) : face.bottom
    if (press < 1) paintSurfaceShadow(dl, rect, shadows.raised, press
      ? { ...finish.shadow, a: finish.shadow.a * (1 - press) } : finish.shadow, radius)
    dl.fillRectGradient(x, y, width, height, top, bottom, radius)
    dl.strokeRect(x, y, width, height, face.rim, Math.max(1, borderWidth), radius)
    if (press < 1) dl.strokeRect(x + 1, y + 1, width - 2, height - 2, press
      ? { ...face.inner, a: face.inner.a * (1 - press) } : face.inner, 1, Math.max(0, radius - 1))
    return
  }
  const accents = options?.theme && options.interactive && options.material === 'standard' && !options.highContrast &&
    !options.disabled && style.background.a > 0 ? deriveSurfaceAccents(options.theme) : null
  const resolved = accents
    ? blendFinish(options?.role === 'primary' || options?.role === 'danger' || options?.role === 'semantic' ? accents.accent : accents.satin,
      accents.inset, options?.pressProgress ?? (options?.pressed ? 1 : 0))
    : resolveControlSurfaceOptions(style.background, style.border, options)
  const elevation = 1 - Math.max(0, Math.min(1, options?.pressProgress ?? (options?.pressed ? 1 : 0)))
  dl.fillAndStrokeRect(
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    style.background,
    borderWidth > 0 ? style.border : undefined,
    borderWidth,
    style.borderRadius,
    {
      hairline: resolved.hairline,
      bottomBorderColor: style.bottomBorder ?? resolved.bottomBorderColor,
      topHighlightColor: style.topHighlight ?? resolved.topHighlightColor,
      sheen: resolved.sheen,
    },
  )
  if (
    options?.interactive &&
    elevation > 0 &&
    !options.disabled && options.material !== 'flat' &&
    !options.highContrast &&
    style.background.a >= 0.85 &&
    rect.width > 4 &&
    rect.height > 4 &&
    typeof dl.outerShadow === 'function'
  ) {
    const isLight = surfaceLuminance(style.background) >= 140
    const isAccent = options.role === 'primary' || options.role === 'danger' || options.role === 'semantic'
    if (options.material !== 'satin') {
      const shadow = isLight ? rgba(15, 23, 42, 0.048) : rgba(0, 0, 0, 0.18)
      paintSurfaceShadow(dl, rect, shadows.contact, shadow, style.borderRadius)
    } else if (isAccent) {
      const glow = rgba(style.background.r, style.background.g, style.background.b, (isLight ? 0.08 : 0.1) * elevation)
      paintSurfaceShadow(dl, rect, shadows.glow, glow, style.borderRadius)
      paintSurfaceShadow(dl, rect, shadows.contact, rgba(0, 0, 0, 0.14 * elevation), style.borderRadius)
    } else {
      const microShadow = isLight ? rgba(25, 46, 82, 0.115 * elevation) : rgba(0, 0, 0, 0.29 * elevation)
      paintSurfaceShadow(dl, rect, shadows.raised, microShadow, style.borderRadius)
    }
  }
}

export function paintCheckboxBox(
  dl: DrawList,
  rect: SurfaceFrameRect,
  style: {
    background: Color
    border?: Color
    borderWidth?: number
    borderRadius: number
  },
  options: {
    checkedProgress: number
    inCell?: boolean
    uncheckedBackground?: Color
    disabled?: boolean
    highContrast: boolean
    material?: ControlChromeElevationOptions['material']
    glow?: boolean
  },
): void {
  const checkedProgress = Math.max(0, Math.min(1, options.checkedProgress))
  const borderWidth = Math.max(0, style.borderWidth ?? 1)
  const satin = options.material === 'satin'
  const accents = !options.inCell && options.material === 'standard' && !options.disabled && !options.highContrast && dl.theme
    ? deriveSurfaceAccents(dl.theme) : null
  let boxOptions: RoundedSurfaceOptions = { hairline: true }
  if (accents) boxOptions = blendFinish(accents.inset, accents.accent, checkedProgress)
  else if (satin && !options.disabled && !options.highContrast) {
    const light = surfaceLuminance(options.uncheckedBackground ?? style.background) >= 140
    boxOptions = blendFinish(controlFinish(light, true), accentFinish, checkedProgress)
  }
  dl.fillAndStrokeRect(
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    style.background,
    borderWidth > 0 ? style.border : undefined,
    borderWidth,
    style.borderRadius,
    boxOptions,
  )
  if (
    !options.inCell && options.glow && satin &&
    !options.disabled &&
    !options.highContrast &&
    checkedProgress > 0 &&
    typeof dl.outerShadow === 'function'
  ) {
    dl.outerShadow(
      rect.x,
      rect.y,
      rect.width,
      rect.height,
      selectionShadow.blur,
      rgba(style.background.r, style.background.g, style.background.b, 0.075 * checkedProgress),
      style.borderRadius,
      0,
      selectionShadow.offsetY,
    )
  }
}

export interface SurfaceFrameRect {
  x: number
  y: number
  width: number
  height: number
}

/** Resolve geometry once for the fill, child clip and final stroke. */
export function surfaceFrame(width: number, height: number, radius: number, borderWidth: number) {
  const limit = Math.max(0, Math.min(width, height) / 2)
  return {
    radius: Math.min(limit, Math.max(0, radius)),
    borderWidth: Math.min(limit, Math.max(0, borderWidth)),
  }
}

export function paintSurfaceBackground(
  dl: DrawList,
  rect: SurfaceFrameRect,
  appearance: SurfaceAppearance,
  style: SurfaceFrameStyle,
  finish?: RoundedSurfaceOptions,
): void {
  if (rect.width <= 0 || rect.height <= 0) return
  const radius = appearance === 'framed' ? style.borderRadius : 0
  if (finish) dl.fillAndStrokeRect(rect.x, rect.y, rect.width, rect.height, style.background, undefined, 0, radius, finish)
  else dl.fillRect(rect.x, rect.y, rect.width, rect.height, style.background, radius)
}

export function pushSurfaceContentClip(
  dl: DrawList,
  rect: SurfaceFrameRect,
  appearance: SurfaceAppearance,
  borderRadius: number,
): void {
  if (appearance === 'framed' && borderRadius > 0) {
    dl.pushRoundedClip(rect.x, rect.y, rect.width, rect.height, borderRadius)
    return
  }
  dl.pushClip(rect.x, rect.y, rect.width, rect.height)
}

export function paintSurfaceBorder(
  dl: DrawList,
  rect: SurfaceFrameRect,
  appearance: SurfaceAppearance,
  style: SurfaceFrameStyle,
): void {
  if (appearance !== 'framed') return
  const borderWidth = Math.max(0, style.borderWidth ?? 1)
  if (borderWidth <= 0) return
  dl.strokeRect(
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    style.border,
    borderWidth,
    style.borderRadius,
  )
}

export function gridSurfaceTokens<T extends { windowBg: Color; stripeBg: Color }>(
  tokens: T, appearance: SurfaceAppearance | undefined, context: PaintContext,
): T {
  if (appearance !== 'flush' || tokens.windowBg === context.surface.background) return tokens
  const windowBg = context.surface.background
  return { ...tokens, windowBg, stripeBg: gridStripeColor(context.theme, windowBg) }
}

/** A framed data view owns one edge. Flush views leave the parent surface intact. */
export function pushGridSurface(dl: DrawList, rect: SurfaceFrameRect, appearance: SurfaceAppearance, style: SurfaceFrameStyle) {
  if (appearance === 'flush') {
    pushSurfaceContentClip(dl, rect, appearance, 0)
    return
  }
  paintSurfaceBackground(dl, rect, appearance, style)
  pushSurfaceInnerClip(dl, rect, style.borderRadius)
}

export function surfaceInnerClip(rect: SurfaceFrameRect, borderRadius: number, borderWidth = 1) {
  const inset = Math.max(0, borderWidth)
  return {
    x: rect.x + inset, y: rect.y + inset,
    width: Math.max(0, rect.width - inset * 2), height: Math.max(0, rect.height - inset * 2),
    radius: Math.max(0, borderRadius - inset),
  }
}

/** Push the content clip inside a frame; callers paint the frame after popping it. */
export function pushSurfaceInnerClip(
  dl: DrawList, rect: SurfaceFrameRect, borderRadius: number, borderWidth = 1,
): void {
  const clip = surfaceInnerClip(rect, borderRadius, borderWidth)
  dl.pushRoundedClip(clip.x, clip.y, clip.width, clip.height, clip.radius)
}
