import type { ResolvedTheme } from './theme'
import { isCompiledTheme } from './theme_registry'

type ThemeRecipe<T> = (theme: ResolvedTheme) => T
type ThemeVariantRecipe<TVariant extends PropertyKey, T> =
  (theme: ResolvedTheme, variant: TVariant) => T

export function freezeRecipeValue<T>(value: T): T {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const nested of Object.values(value as Record<string, unknown>)) freezeRecipeValue(nested)
  return Object.freeze(value)
}

export function memoizeThemeRecipe<T>(recipe: ThemeRecipe<T>): ThemeRecipe<T> {
  const cache = new WeakMap<ResolvedTheme, T>()
  return theme => {
    // Resolved themes are deeply frozen by the compiler. Avoid retaining a
    // result for ad-hoc mutable theme objects whose tokens may still change.
    if (!isCompiledTheme(theme)) return recipe(theme)
    const cached = cache.get(theme)
    if (cached !== undefined) return cached
    const resolved = freezeRecipeValue(recipe(theme))
    cache.set(theme, resolved)
    return resolved
  }
}

export function memoizeThemeVariantRecipe<TVariant extends PropertyKey, T>(
  recipe: ThemeVariantRecipe<TVariant, T>,
  defaultVariant: TVariant,
): (theme: ResolvedTheme, variant?: TVariant) => T {
  const cache = new WeakMap<ResolvedTheme, Map<TVariant, T>>()
  return (theme, variant = defaultVariant) => {
    if (!isCompiledTheme(theme)) return recipe(theme, variant)
    let variants = cache.get(theme)
    if (!variants) {
      variants = new Map<TVariant, T>()
      cache.set(theme, variants)
    }
    const cached = variants.get(variant)
    if (cached !== undefined) return cached
    const resolved = freezeRecipeValue(recipe(theme, variant))
    variants.set(variant, resolved)
    return resolved
  }
}
