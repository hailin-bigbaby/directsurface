import { describe, expect, it } from 'vitest'
import { validateTheme } from './component_styles'
import { GraphiteDarkTheme, SilverLightTheme } from './modern_theme'

describe('SilverLightTheme and GraphiteDarkTheme', () => {
  it('pass theme validation cleanly with deeply frozen tokens and paired layout metrics', () => {
    for (const theme of [SilverLightTheme, GraphiteDarkTheme]) {
      expect(validateTheme(theme)).toEqual([])
      expect(Object.isFrozen(theme)).toBe(true)
      expect(Object.isFrozen(theme.elevation)).toBe(true)
      expect(Object.isFrozen(theme.radius)).toBe(true)
      expect(theme.controlHeight).toBe(30)
      expect(theme.frameRounding).toBe(7)
      expect(theme.windowRounding).toBe(12)
    }
    for (const theme of [SilverLightTheme, GraphiteDarkTheme]) {
      expect(theme.borderControl.a).toBeGreaterThan(theme.borderPanel.a)
      expect(theme.borderControl.a).toBeLessThan(theme.borderControlHover.a)
    }
  })
})
