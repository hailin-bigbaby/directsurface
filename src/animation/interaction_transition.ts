import type { AnimationClock } from './animation_clock'
import { AnimationController } from './animation_controller'
import { resolveThemeMotion, type ResolvedTheme, type ThemeMotionTokens } from '../theme/theme'

/** Read the current host on each transition, including after reparenting or a theme switch. */
export function createInteractionTransition(
  host: () => { theme: ResolvedTheme; animationClock?: AnimationClock },
  speed: keyof ThemeMotionTokens,
  options: Omit<ConstructorParameters<typeof AnimationController>[0], 'clock' | 'timing'>,
): AnimationController {
  return new AnimationController({
    ...options,
    timing: () => {
      const { theme, animationClock } = host()
      return { clock: animationClock, duration: theme.contrastMode === 'high' ? 0 : resolveThemeMotion(theme)[speed] }
    },
  })
}
