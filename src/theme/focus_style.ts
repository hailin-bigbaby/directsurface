import type { ResolvedTheme } from './theme'

// One immutable recipe per contrast mode. Fields already paint their own border.
const ringWidth = 1.5
const haloWidth = 3
const haloAlpha = .10
const regular = Object.freeze({
  control: Object.freeze({ ringWidth, haloWidth, haloAlpha, inset: haloWidth / 2 }),
  solid: Object.freeze({ ringWidth, haloWidth: 0 }),
  field: Object.freeze({ ringWidth: 0, haloWidth, haloAlpha, inset: .5 }),
})
const highRing = Object.freeze({ ringWidth: 2, haloWidth: 0, haloAlpha: 0, inset: .5 })
const high = Object.freeze({
  control: highRing,
  solid: highRing,
  field: Object.freeze({ ringWidth: 0, haloWidth: 0, haloAlpha: 0, inset: .5 }),
})

export function focusStyle(theme: ResolvedTheme) {
  return theme.contrastMode === 'high' ? high : regular
}

export function focusStrokeWidth(theme: ResolvedTheme): number {
  return focusStyle(theme).solid.ringWidth
}
