import { invalidateFonts } from '../core/font_changes'
import { DefaultFontFamily } from '../theme/default_theme'

export const DirectSurfaceFontFamily = DefaultFontFamily

export async function loadDirectSurfaceFonts(): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return

  const fonts = document.fonts
  await fonts.ready
  invalidateFonts(fonts)
}
