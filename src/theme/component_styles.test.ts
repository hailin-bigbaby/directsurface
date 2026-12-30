import { it, expect } from 'vitest'
import { createTheme } from './theme'
import { contrastRatio, deriveDividerStyle, deriveSplitterStyle } from './component_styles'
import { ImGuiDarkTheme, ImGuiLightTheme } from './default_theme'
import { SilverLightTheme, GraphiteDarkTheme, PorcelainLightTheme, ModernCompactLightTheme } from './modern_theme'

it('derives opaque structural edges without changing decorative separators', () => {
    const high = createTheme(ImGuiDarkTheme, { contrastMode: 'high' })
    for (const theme of [SilverLightTheme, GraphiteDarkTheme, ImGuiLightTheme, ImGuiDarkTheme,
      PorcelainLightTheme, ModernCompactLightTheme, high]) {
      const style = deriveSplitterStyle(theme)
      expect(deriveSplitterStyle(theme)).toBe(style)
      expect(style.subtle.line.normalBg.a).toBe(1)
      expect(contrastRatio(style.subtle.line.normalBg, theme.surfaceContent)).toBeGreaterThanOrEqual(theme === high ? 3 : 1.35)
      expect(style.subtle.hitSize).toBe(7)
      expect(deriveDividerStyle(theme).color).toEqual(theme === high ? theme.borderDataStrong : theme.borderSubtle)
    }
  })
