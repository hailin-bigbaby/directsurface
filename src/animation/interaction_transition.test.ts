import { expect, it } from 'vitest'
import { ImGuiLightTheme } from '../theme/default_theme'
import { createTheme } from '../theme/theme'
import { AnimationClock } from './animation_clock'
import { createInteractionTransition } from './interaction_transition'

it('resolves clock and motion at interaction time and releases subscriptions', () => {
  const first = new AnimationClock()
  const second = new AnimationClock()
  const host = { animationClock: first, theme: ImGuiLightTheme }
  const animation = createInteractionTransition(() => host, 'normalDuration', {})
  animation.forward()
  expect(first.subscriberCount).toBe(1)
  first.tick(0)
  first.tick(host.theme.motion.normalDuration)
  expect(animation.value).toBe(1)
  expect(first.subscriberCount).toBe(0)
  host.animationClock = second
  animation.reverse()
  expect(second.subscriberCount).toBe(1)
  second.tick(0)
  second.tick(40)
  host.theme = createTheme(host.theme, { components: { motion: 'none' } })
  animation.forward()
  expect(animation.value).toBe(1)
  expect(second.subscriberCount).toBe(0)
  animation.dispose()
})
