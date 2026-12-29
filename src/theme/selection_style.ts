import { deriveSurfaceAccents } from './control_finish'
import { freezeRecipeValue } from './recipe_cache'
import { deriveGridCellStyle, deriveTreeStyle, deriveListViewStyle, deriveTableRowStyle, resolveBgColor, ensureContrastColor } from './component_styles'
import { deriveComponentPolicy } from './component_policy'
import { isCompiledTheme } from './theme_registry'
import { lerpColor, rgba, type ResolvedTheme } from './theme'

type RowRole = 'tree' | 'list' | 'table' | 'grid' | 'inspector'
const roleIndex = { tree: 0, list: 1, table: 2, grid: 3, inspector: 4 }

function gridEdge(theme: ResolvedTheme) {
  return { ...theme.focusBorder, a: 0.16 }
}

// Shared by inset tree rows and full-width grid rows. Check state is independent.
function selectionStyle(theme: ResolvedTheme, selected: boolean, active: boolean, hovered: boolean, progress: number, role: RowRole) {
  if (deriveComponentPolicy(theme).selection === 'flat') {
    const colors = role === 'tree' ? deriveTreeStyle(theme).rowBg
      : role === 'list' ? deriveListViewStyle(theme).rowBg
      : role === 'table' ? deriveTableRowStyle(theme).rowBgState : deriveGridCellStyle(theme).rowBgState
    const fill = selected && !active && !hovered && theme.contrastMode !== 'high'
      ? lerpColor(theme.surfaceDataBody, theme.textSecondary, 0.17)
      : resolveBgColor(colors, { selected, hovered })
    const text = ensureContrastColor(selected && (active || hovered) ? theme.textOnSelection : theme.textPrimary,
      fill, 4.5, theme.surfaceDataBody)
    const finish = selected && active && theme.contrastMode !== 'high' && theme.components?.selection !== 'flat'
      ? deriveSurfaceAccents(theme).selection : undefined
    if (role === 'grid' && finish) return {
      fill, edge: null, text, lowerEdge: gridEdge(theme),
      finish: { topHighlightColor: finish.topHighlightColor, sheen: undefined },
    }
    return { fill, edge: null, text, finish }
  }
  const dark = theme.surfaceDataBody.r * 0.299 + theme.surfaceDataBody.g * 0.587 + theme.surfaceDataBody.b * 0.114 < 140
  const accent = selected && active
  const neutral = lerpColor(theme.surfaceDataBody, theme.textSecondary, selected ? 0.17 : 0.085 * progress)
  const base = accent
    ? lerpColor(theme.surfaceDataBody, theme.accentPrimary, dark ? 0.29 : 0.22)
    : neutral
  const fill = selected && hovered ? lerpColor(base, theme.textPrimary, 0.035 * progress) : base
  const edge = accent ? theme.focusBorder : { ...theme.textSecondary, a: selected ? 0.19 : 0.09 * progress }
  const text = ensureContrastColor(theme.textPrimary, fill, 4.5, theme.surfaceDataBody)
  // A single cell owns focus. Only active selected rows need a reflected top edge.
  if (role === 'grid') return {
    fill, edge: null, text, lowerEdge: accent ? gridEdge(theme) : undefined,
    finish: accent ? { topHighlightColor: rgba(255, 255, 255, dark ? 0.09 : 0.42), sheen: undefined } : undefined,
  }
  const opacity = selected ? 1 : progress
  const finish = {
    topHighlightColor: rgba(255, 255, 255, accent ? (dark ? 0.28 : 0.85) : (dark ? 0.08 : 0.5) * opacity),
    sheen: {
      topColor: rgba(255, 255, 255, accent ? (dark ? 0.13 : 0.52) : (dark ? 0.04 : 0.22) * opacity),
      bottomColor: rgba(0, 28, 74, accent ? (dark ? 0.28 : 0.045) : 0.035 * opacity),
    },
  }
  return { fill, edge, text, finish }
}

type SelectionSurface = ReturnType<typeof selectionStyle>
const cache = new WeakMap<ResolvedTheme, Map<number, SelectionSurface>>()

export function deriveSelectionSurface(theme: ResolvedTheme, selected: boolean, active: boolean, hovered: boolean, progress = 1, role: RowRole = 'grid') {
  if (!selected && !hovered) return undefined
  if ((progress !== 1 && hovered && deriveComponentPolicy(theme).selection !== 'flat') || !isCompiledTheme(theme)) return selectionStyle(theme, selected, active, hovered, progress, role)
  const key = roleIndex[role] * 8 + Number(selected) + 2 * Number(active) + 4 * Number(hovered)
  let states = cache.get(theme)
  if (!states) cache.set(theme, states = new Map())
  let style = states.get(key)
  if (!style) {
    style = freezeRecipeValue(selectionStyle(theme, selected, active, hovered, 1, role))
    states.set(key, style)
  }
  return style
}
