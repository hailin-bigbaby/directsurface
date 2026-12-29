import { pointInHalfOpenRect } from '../core/geometry'
import type { Offset } from '../core/render_object'
import { DrawList } from '../rendering/draw_list'
import type { Color } from '../theme/theme'
import {
  resolveBgColor,
  resolveTextColor,
  type InteractionState,
  type NumberStepperStyleTokens,
} from '../theme/component_styles'

export type NumberStepperDirection = 'up' | 'down'

export interface NumberStepperRect {
  x: number
  y: number
  w: number
  h: number
}

export function resolveNumberStepperWidth(
  hostWidth: number,
  configuredWidth: number | undefined,
): number {
  if (configuredWidth === undefined || !Number.isFinite(configuredWidth) || configuredWidth <= 0) return 0
  return Math.min(configuredWidth, Math.max(0, hostWidth - 2))
}

export function resolveNumberStepperDirection(
  position: Offset,
  rect: NumberStepperRect,
  configuredWidth: number | undefined,
): NumberStepperDirection | null {
  if (!pointInHalfOpenRect(position, rect)) return null
  const width = resolveNumberStepperWidth(rect.w, configuredWidth)
  if (width <= 0 || position.x < rect.x + rect.w - width) return null
  return position.y < rect.y + rect.h / 2 ? 'up' : 'down'
}

export function paintNumberStepper(
  dl: DrawList,
  opts: {
    rect: NumberStepperRect
    tokens: NumberStepperStyleTokens
    hovered?: NumberStepperDirection | null
    pressed?: NumberStepperDirection | null
    disabled?: boolean
  },
): void {
  const { rect, tokens } = opts
  if (rect.w <= 0 || rect.h <= 0) return
  const halfHeight = rect.h / 2
  const upperState = resolveState('up', opts)
  const lowerState = resolveState('down', opts)

  const quiet = tokens.integrated && !opts.disabled && !opts.hovered && !opts.pressed
  const dividerColor: Color = tokens.divider
    ? quiet ? { ...tokens.divider, a: tokens.divider.a * .76 } : tokens.divider
    : { ...tokens.border, a: Math.min(tokens.border.a, 0.55) * (quiet ? 0.6 : 1) }
  const width = Math.max(0, rect.w - 1)
  const height = Math.max(0, halfHeight - 1)
  if (tokens.integrated && !opts.disabled) {
    // Integrated steppers share the field's inset surface when idle.
    if (upperState !== 'normal') dl.fillRect(rect.x, rect.y + 1, width, height, resolveBgColor(tokens.background, upperState), 0)
    if (lowerState !== 'normal') dl.fillRect(rect.x, rect.y + halfHeight, width, height, resolveBgColor(tokens.background, lowerState), 0)
  } else {
    dl.fillRect(rect.x, rect.y + 1, width, height, resolveBgColor(tokens.background, upperState), 0)
    dl.fillRect(rect.x, rect.y + halfHeight, width, height, resolveBgColor(tokens.background, lowerState), 0)
  }
  const inset = tokens.divider ? 1 : quiet ? Math.min(3, rect.w / 4, Math.max(0, (rect.h - 2) / 2)) : 0
  if (rect.h > 2) dl.line(rect.x, rect.y + 1 + inset, rect.x, rect.y + rect.h - 1 - inset, dividerColor, 1)
  if (rect.w > 2) dl.line(rect.x + inset, rect.y + halfHeight, rect.x + rect.w - 1 - inset, rect.y + halfHeight, dividerColor, 1)

  const maxArrowW = Math.max(0, (rect.w - 3) / 2)
  const maxArrowH = Math.max(0, (halfHeight - 3) / 2)
  if (maxArrowW < 1.2 || maxArrowH < 1) return

  const arrowW = Math.min(3.4, Math.max(1.2, rect.w * 0.2), maxArrowW)
  const arrowH = Math.min(2.2, Math.max(1, rect.h * 0.09), maxArrowH)
  const centerX = rect.x + rect.w / 2
  const upperY = rect.y + halfHeight / 2
  const lowerY = rect.y + halfHeight + halfHeight / 2
  if (typeof dl.chevron === 'function') {
    const lineWidth = Math.min(1.35, Math.max(0.8, arrowW * 0.6))
    dl.chevron(centerX, upperY, 'up', resolveTextColor(tokens.arrowText, upperState), arrowW, arrowH * 0.65, arrowH * 0.5, lineWidth)
    dl.chevron(centerX, lowerY, 'down', resolveTextColor(tokens.arrowText, lowerState), arrowW, arrowH * 0.65, arrowH * 0.5, lineWidth)
  } else {
    dl.fillPolygon([
      { x: centerX - arrowW, y: upperY + arrowH },
      { x: centerX + arrowW, y: upperY + arrowH },
      { x: centerX, y: upperY - arrowH },
    ], resolveTextColor(tokens.arrowText, upperState))
    dl.fillPolygon([
      { x: centerX - arrowW, y: lowerY - arrowH },
      { x: centerX + arrowW, y: lowerY - arrowH },
      { x: centerX, y: lowerY + arrowH },
    ], resolveTextColor(tokens.arrowText, lowerState))
  }
}

function resolveState(
  direction: NumberStepperDirection,
  opts: {
    hovered?: NumberStepperDirection | null
    pressed?: NumberStepperDirection | null
    disabled?: boolean
  },
): InteractionState {
  if (opts.disabled) return 'disabled'
  if (opts.pressed === direction) return 'pressed'
  if (opts.hovered === direction) return 'hovered'
  return 'normal'
}
