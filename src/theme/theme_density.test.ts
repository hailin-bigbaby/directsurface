import { describe, expect, it } from 'vitest'
import { ImGuiLightTheme, ObsidianDarkTheme } from './default_theme'
import { createTheme } from './theme'
import { withThemeDensity } from './theme_density'
import {
  deriveButtonStyle, deriveCardStyle, deriveDropdownStyle, deriveGridCellStyle,
  deriveTextInputStyle, deriveToolbarStyle, deriveWindowChromeStyle,
} from './component_styles'

describe('explicit interface density', () => {
  it.each([
    ['compact', 28, 30, 30, 5, 26, 12],
    ['standard', 32, 36, 36, 7, 29, 13],
    ['comfortable', 36, 40, 38, 9, 32, 15],
  ] as const)('shares %s dimensions across recipes', (density, height, rowHeight, headerHeight, padding, titleHeight, cardPadding) => {
    const theme = withThemeDensity(ObsidianDarkTheme, density)
    expect(theme).toBe(withThemeDensity(ObsidianDarkTheme, density))
    const button = deriveButtonStyle(theme)
    expect(button.fontSize + 2 * button.paddingV).toBe(height)
    expect(deriveTextInputStyle(theme)).toMatchObject({ height, padding })
    expect(deriveDropdownStyle(theme).itemHeight).toBe(height)
    expect(deriveGridCellStyle(theme)).toMatchObject({ rowHeight, headerHeight, paddingH: padding })
    const toolbar = deriveToolbarStyle(theme)
    expect(toolbar.itemHeight).toBe(height)
    expect(toolbar.minHeight).toBe(height + toolbar.padding * 2)
    expect(deriveCardStyle(theme).padding).toBe(cardPadding)
    expect(deriveWindowChromeStyle(theme).titleHeight).toBe(titleHeight)
  })

  it('retains typography identity fields and allows final business overrides', () => {
    const base = createTheme(ImGuiLightTheme, {
      fontFamily: 'Custom', typography: { titleFontWeight: 750, numericFontFamily: 'Digits' },
    })
    const roomy = withThemeDensity(base, 'comfortable')
    expect(withThemeDensity(base, null)).toBe(base)
    expect(roomy).toMatchObject({
      fontFamily: 'Custom', typography: { titleFontWeight: 750, numericFontFamily: 'Digits' },
      accentPrimary: base.accentPrimary, motion: base.motion, radius: base.radius, elevation: base.elevation,
    })
    expect(createTheme(roomy, { dataRowHeight: 25 })).toMatchObject({ controlHeight: 36, dataRowHeight: 25 })
    expect(base.dataRowHeight).toBe(30)
    expect(Object.isFrozen(roomy.typography)).toBe(true)
  })
})
