import { createTheme, type ResolvedTheme } from './theme'
import { DefaultFontFamily, DefaultMonoFontFamily, DefaultNumericFontFamily, resolveThemeFonts } from './theme_foundations'
import type { FontResources } from '../core/font_resources'

export let applicationFontSource: FontResources | undefined
let generation = -1
let roles: ReturnType<typeof resolveThemeFonts>
let variants = new WeakMap<ResolvedTheme, ResolvedTheme>()

/** Installed by the host before mounting. The authored theme remains the rollback source. */
export function setApplicationFontSource(source?: FontResources): void {
  applicationFontSource = source
  generation = -1
  variants = new WeakMap()
}

export function withApplicationFonts(theme: ResolvedTheme): ResolvedTheme {
  const active = applicationFontSource
  if (!active) return theme
  if (active.epoch !== generation) {
    roles = resolveThemeFonts(active.resolve)
    generation = active.epoch
    variants = new WeakMap()
  }
  const cached = variants.get(theme)
  if (cached) return cached
  const fontFamily = theme.fontFamily === DefaultFontFamily ? roles.fontFamily : theme.fontFamily
  const typography = theme.typography
  const monoFontFamily = typography.monoFontFamily === DefaultMonoFontFamily
    ? roles.monoFontFamily : typography.monoFontFamily
  const numericFontFamily = typography.numericFontFamily === DefaultNumericFontFamily
    ? roles.numericFontFamily : typography.numericFontFamily
  const resolved = fontFamily === theme.fontFamily && monoFontFamily === typography.monoFontFamily &&
    numericFontFamily === typography.numericFontFamily ? theme :
    createTheme(theme, { fontFamily, typography: { monoFontFamily, numericFontFamily } })
  variants.set(theme, resolved)
  return resolved
}
