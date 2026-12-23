import { describe, expect, it } from 'vitest'
import { createTheme, rgba } from './theme'
import {
  compositeColor,
  contrastRatio,
  deriveCheckboxStyle,
  deriveDropdownStyle,
  deriveGridCellStyle,
  derivePopupStyle,
  deriveTextInputStyle,
  resolveBgColor,
  resolveMutedSortArrowColor,
  resolveTextColor,
  validateTheme,
} from './component_styles'
import { resolveControlSurfaceOptions } from '../widgets/surface_appearance'
import { createSeedTheme } from './theme_seed'
import { SlateLightTheme, ObsidianDarkTheme } from './default_theme'
import { PorcelainLightTheme } from './modern_theme'

describe('createSeedTheme & flagship elevation physics', () => {
  it('generates WCAG-valid themes across all 360 accent hues in light, dark, and high-contrast modes', () => {
    const hues = [0, 30, 60, 95, 130, 165, 200, 248, 285, 325]
    for (const mode of ['light', 'dark'] as const) {
      for (const contrastMode of ['normal', 'high'] as const) {
        for (const accentHue of hues) {
          const theme = createSeedTheme({ mode, accentHue, contrastMode })
          expect(validateTheme(theme)).toEqual([])

          // Sort arrow 3:1 readability check on data headers
          const grid = deriveGridCellStyle(theme)
          const headerBg = resolveBgColor(grid.headerBgState, 'normal')
          const baseArrow = resolveTextColor(grid.headerArrowText, 'normal')
          const mutedArrow = resolveMutedSortArrowColor(theme, baseArrow, headerBg)
          expect(
            contrastRatio(mutedArrow, compositeColor(headerBg, theme.surfacePanel), theme.surfacePanel),
          ).toBeGreaterThanOrEqual(3)
        }
      }
    }
  })

  it('maintains concentric outer-popup vs inner-item corner geometry and Z-axis shadow hierarchy', () => {
    for (const theme of [SlateLightTheme, PorcelainLightTheme, ObsidianDarkTheme]) {
      expect(validateTheme(theme)).toEqual([])
      const popup = derivePopupStyle(theme)
      const dropdown = deriveDropdownStyle(theme)
      const input = deriveTextInputStyle(theme)

      // Outer popup radius = inner capsule radius + itemInsetX (4px)
      expect(popup.borderRadius).toBe(dropdown.itemRadius + dropdown.itemInsetX)
      expect(popup.borderRadius).toBeGreaterThan(input.borderRadius)

      // Strictly increasing Z-elevation blur: Card (Z1) < Popup (Z2) < Window/Modal (Z3/Z4)
      expect(theme.elevation.cardShadowBlur).toBeLessThan(theme.elevation.popupShadowBlur)
      expect(theme.elevation.popupShadowBlur).toBeLessThan(theme.elevation.windowShadowBlur)
    }
  })

  it('keeps field errors readable without changing danger button fills', () => {
    for (const theme of [ObsidianDarkTheme, createSeedTheme({ mode: 'dark', contrastMode: 'high' })]) {
      const input = deriveTextInputStyle(theme)
      expect(contrastRatio(input.errorText, theme.surfacePanel)).toBeGreaterThanOrEqual(4.5)
      expect(input.errorBorder).toEqual(theme.accentDanger)
    }
  })

  it('preserves preset radii on equivalent overrides and isolates window changes', () => {
    for (const radiusScale of ['sharp', 'standard', 'soft'] as const) {
      const theme = createSeedTheme({ radiusScale })
      const dropdown = deriveDropdownStyle(theme)
      expect(derivePopupStyle(theme).borderRadius).toBe(dropdown.itemRadius + dropdown.itemInsetX)
      expect(createTheme(theme, { frameRounding: theme.frameRounding }).radius).toEqual(theme.radius)
      expect(createTheme(theme, { windowRounding: theme.windowRounding }).radius).toEqual(theme.radius)
      expect(createTheme(theme, { windowRounding: 18 }).radius).toEqual({ ...theme.radius, xl: 18 })
    }
  })

  it('supports neutral tone, density, and radius presets cleanly', () => {
    const compactSharp = createSeedTheme({
      mode: 'light',
      neutralTone: 'warm-stone',
      density: 'compact',
      radiusScale: 'sharp',
    })
    const comfortableSoft = createSeedTheme({
      mode: 'dark',
      neutralTone: 'porcelain',
      density: 'comfortable',
      radiusScale: 'soft',
    })

    expect(validateTheme(compactSharp)).toEqual([])
    expect(validateTheme(comfortableSoft)).toEqual([])
    expect(compactSharp.controlHeight).toBe(28)
    expect(comfortableSoft.controlHeight).toBe(32)
    expect(comfortableSoft.radius.md).toBeGreaterThan(compactSharp.radius.md)
  })

  it('respects explicit radius overrides on sharp frameRounding=0 bases and suppresses decorative bevels in high contrast', () => {
    const sharp = createTheme(SlateLightTheme, { frameRounding: 0, windowRounding: 0 })
    expect(derivePopupStyle(sharp).borderRadius).toBe(0)
    expect(deriveDropdownStyle(sharp).itemRadius).toBe(0)
    expect(deriveCheckboxStyle(sharp).borderRadius).toBe(0)

    const customPopupRadius = createTheme(sharp, { radius: { sm: 4, lg: 8 } })
    expect(derivePopupStyle(customPopupRadius).borderRadius).toBe(8)
    expect(deriveDropdownStyle(customPopupRadius).itemRadius).toBe(4)
    expect(deriveCheckboxStyle(customPopupRadius).borderRadius).toBe(4)

    // High-contrast bright yellow primary button must not receive decorative dark bottom bevel or chalky top line
    const hcSurface = resolveControlSurfaceOptions(
      rgba(255, 230, 0),
      rgba(255, 230, 0),
      { interactive: true, highContrast: true },
    )
    expect(hcSurface).toEqual({ hairline: true })
  })
})
