import { createTheme, type ResolvedTheme } from './theme'
import { isCompiledTheme } from './theme_registry'
import { interfaceDensityOverrides, type ThemeDensity } from './theme_foundations'

const variants = new WeakMap<ResolvedTheme, Partial<Record<ThemeDensity, ResolvedTheme>>>()

/** Apply an explicit UI density to a base theme. Pass null to use its original metrics. */
export function withThemeDensity(base: ResolvedTheme, density: ThemeDensity | null): ResolvedTheme {
  if (density === null) return base
  if (!isCompiledTheme(base)) return createTheme(base, interfaceDensityOverrides(density))
  let cache = variants.get(base)
  if (!cache) {
    cache = {}
    variants.set(base, cache)
  }
  return cache[density] ??= createTheme(base, interfaceDensityOverrides(density))
}
