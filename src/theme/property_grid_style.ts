import { memoizeThemeRecipe } from './recipe_cache'
import { lerpColor, type ResolvedTheme } from './theme'

export const propertyEditorInsets = { x: 1, y: 3, radius: 3 } as const

export const derivePropertyGridStyle = memoizeThemeRecipe((theme: ResolvedTheme) => {
  const icon = Math.max(0, Math.min(theme.dataRowHeight - 4, theme.fontSize))
  const resetSize = Math.max(0, Math.min(theme.dataRowHeight - 2, icon + 6))
  return {
    rowHeight: theme.dataRowHeight,
    groupHeight: theme.dataHeaderHeight,
    nameColumnRatio: 0.38,
    nameBackground: lerpColor(theme.surfacePanel, theme.surfaceNav, 0.48),
    indent: theme.fontSize,
    nameInset: icon + 8,
    groupInset: icon + 15,
    groupAxis: (icon + 14) / 2,
    icon, resetSize, resetOffset: resetSize / 2 + 7,
    resetHover: theme.surfaceControlHover,
    resetPressed: theme.selectionBg,
    resetRadius: theme.radius.sm,
  }
})
