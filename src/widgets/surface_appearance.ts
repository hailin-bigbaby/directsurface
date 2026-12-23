import type { DrawList, RoundedSurfaceOptions } from '../rendering/draw_list'
import { rgba, type Color } from '../theme/theme'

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
  pressed?: boolean
  disabled?: boolean
  highContrast?: boolean
}

function surfaceLuminance(color: Color): number {
  return color.r * 0.299 + color.g * 0.587 + color.b * 0.114
}

/**
 * Derive directional micro-elevation edges (bottom tactile bevel on light controls,
 * subtle top rim highlight on dark controls) strictly from the resolved fill/border colors
 * so every theme inherits crisp non-plastic depth without hardcoded gradients.
 */
export function resolveControlSurfaceOptions(
  background: Color,
  border?: Color,
  options?: ControlChromeElevationOptions,
): RoundedSurfaceOptions {
  if (background.a <= 0 || options?.disabled || options?.highContrast) {
    return { hairline: true }
  }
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
    const chromaSpan = Math.max(background.r, background.g, background.b) -
      Math.min(background.r, background.g, background.b)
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

const controlShadow = { blur: 2, offsetY: 1 }

// Reserve the largest footprint even while pressed or borderless. The previous
// frame may still contain the shadow outside the new surface.
export function surfacePaintBounds(bounds: SurfaceFrameRect, blur = controlShadow.blur,
  dx = 0, dy = controlShadow.offsetY): SurfaceFrameRect {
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
  const resolved = resolveControlSurfaceOptions(style.background, style.border, options)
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
    },
  )
  if (
    options?.interactive &&
    !options.pressed &&
    !options.disabled &&
    !options.highContrast &&
    style.background.a >= 0.85 &&
    rect.width > 4 &&
    rect.height > 4 &&
    typeof dl.outerShadow === 'function'
  ) {
    const isLight = surfaceLuminance(style.background) >= 140
    const microShadow = isLight ? rgba(15, 23, 42, 0.048) : rgba(0, 0, 0, 0.18)
    dl.outerShadow(rect.x, rect.y, rect.width, rect.height, controlShadow.blur, microShadow, style.borderRadius, 0, controlShadow.offsetY)
  }
}

export interface SurfaceFrameRect {
  x: number
  y: number
  width: number
  height: number
}

export function paintSurfaceBackground(
  dl: DrawList,
  rect: SurfaceFrameRect,
  appearance: SurfaceAppearance,
  style: SurfaceFrameStyle,
): void {
  dl.fillRect(
    rect.x,
    rect.y,
    rect.width,
    rect.height,
    style.background,
    appearance === 'framed' ? style.borderRadius : 0,
  )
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

/** Push the content clip inside a frame; callers paint the frame after popping it. */
export function pushSurfaceInnerClip(
  dl: DrawList, rect: SurfaceFrameRect, borderRadius: number, borderWidth = 1,
): void {
  const inset = Math.max(0, borderWidth)
  dl.pushRoundedClip(rect.x + inset, rect.y + inset,
    Math.max(0, rect.width - inset * 2), Math.max(0, rect.height - inset * 2),
    Math.max(0, borderRadius - inset))
}
