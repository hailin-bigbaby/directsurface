import { deriveComponentPolicy } from './component_policy'
import { ensureContrastColor, perceivedLuminance } from './interaction_style'
import { memoizeThemeRecipe } from './recipe_cache'
import { lerpColor, rgba } from './theme'

// Resolve once per compiled theme, never retain canvas gradients across frames.
export const deriveControlFinish = memoizeThemeRecipe(theme => {
  if (deriveComponentPolicy(theme).control !== 'satin') return null
  const light = perceivedLuminance(theme.surfaceContent) >= 140
  const white = rgba(255, 255, 255)
  const edge = light ? rgba(174, 187, 207) : rgba(85, 99, 119)
  const seam = light ? rgba(196, 206, 221) : rgba(71, 84, 103)
  const field = light ? lerpColor(theme.fieldBg, white, .85) : theme.fieldBg
  const error = lerpColor(theme.accentDanger, light ? theme.surfacePanel : white, light ? .09 : .34)
  const top = light ? rgba(38, 68, 119, .055) : rgba(1, 3, 10, .22)
  return {
    field, edge, seam, error,
    errorText: ensureContrastColor(light ? rgba(192, 42, 57) : rgba(255, 134, 135), theme.surfaceContent, 4.5),
    label: lerpColor(theme.textPrimary, theme.textSecondary, light ? .15 : .12),
    unitInk: lerpColor(theme.textSecondary, theme.textPrimary, .38),
    readonly: light ? lerpColor(theme.surfaceDataHeader, theme.surfaceCanvas, .5) : theme.surfaceControlActive,
    invalid: lerpColor(field, theme.accentDanger, light ? .02 : .075),
    highlight: rgba(255, 255, 255, light ? .72 : .07),
    sheen: { topColor: top, bottomColor: rgba(255, 255, 255, 0), edgeDepth: theme.framePadding * .7 },
    railTop: light ? theme.surfaceContent : theme.surfaceControlHover,
    railBottom: light ? theme.surfaceCanvas : theme.surfaceControlActive,
    shadow: rgba(0, 21, 57, light ? .15 : .4),
    primary: {
      top: lerpColor(theme.accentPrimary, light ? rgba(131, 207, 255) : rgba(138, 221, 255), .42),
      bottom: lerpColor(theme.accentPrimary, theme.accentPrimaryHover, .34),
      rim: lerpColor(theme.accentPrimary, light ? theme.accentPrimaryActive : theme.textAccent, .32),
      inner: rgba(255, 255, 255, .18),
    },
    secondary: {
      top: light ? white : lerpColor(theme.surfaceControlHover, white, .075),
      bottom: light ? theme.surfaceDataHeader : theme.surfaceControl,
      rim: edge,
      inner: rgba(255, 255, 255, light ? .82 : .10),
    },
  }
})

// Low-amplitude reflections over the actual fill. Store colours only: Canvas
// gradients belong to a single draw list and must never escape into the theme.
export const deriveSurfaceAccents = memoizeThemeRecipe(theme => {
  const light = perceivedLuminance(theme.surfaceContent) >= 140
  const shade = light ? theme.textPrimary : theme.surfaceCanvas
  const tint = (alpha: number) => ({ ...shade, a: alpha })
  const shine = (alpha: number) => rgba(255, 255, 255, alpha)
  const raised = (top: number, bottom: number) => ({
    hairline: true,
    sheen: { topColor: shine(top), bottomColor: tint(bottom) },
  })
  return {
    satin: raised(light ? .62 : .12, light ? .065 : .29),
    glass: raised(light ? .48 : .075, light ? .055 : .22),
    elevated: raised(light ? .28 : .055, light ? .025 : .14),
    selection: { ...raised(light ? .29 : .095, light ? .055 : .18), topHighlightColor: shine(light ? .62 : .14) },
    accent: raised(.14, light ? .16 : .22),
    track: { hairline: true, sheen: { topColor: tint(light ? .11 : .29), bottomColor: shine(light ? .48 : .08) } },
    inset: {
      hairline: true,
      sheen: { topColor: tint(light ? .06 : .20), bottomColor: shine(light ? .46 : .045),
        edgeDepth: theme.controlHeight * .32 },
    },
  }
})
