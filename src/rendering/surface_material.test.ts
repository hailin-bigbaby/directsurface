import { describe, expect, it, vi } from 'vitest'
import { ImGuiLightTheme, ImGuiDarkTheme } from '../theme/default_theme'
import { ModernCompactLightTheme } from '../theme/modern_theme'
import { GraphiteDarkTheme, ModernCompactLightTheme, PorcelainLightTheme, SilverLightTheme } from '../theme/modern_theme'
import { colorToCSS, createTheme } from '../theme/theme'
import { paintPanelFill, lensFill, paintChromeStrip, paintIndicator, surfaceFinish } from './surface_material'
import type { DrawList } from './draw_list'

describe('polished surface materials', () => {
  it.each([ImGuiLightTheme, ImGuiDarkTheme, ModernCompactLightTheme, ModernCompactLightTheme,
    PorcelainLightTheme, SilverLightTheme, GraphiteDarkTheme])('uses the original strip colour with cached lighting', theme => {
    const dl = { fillRect: vi.fn(), fillAndStrokeRect: vi.fn() }
    paintChromeStrip(dl as unknown as DrawList, theme, 0, 0, 100, 30, theme.surfaceDataHeader)
    expect(dl.fillAndStrokeRect.mock.calls[0]?.[4]).toBe(theme.surfaceDataHeader)
    for (const role of ['glass', 'elevated', 'satin', 'selection', 'track', 'inset'] as const) {
      const finish = surfaceFinish(theme, role)
      expect(finish?.sheen).toBeDefined()
      expect(surfaceFinish(theme, role)).toBe(finish)
      expect(surfaceFinish(theme, role, true)).toBeUndefined()
    }
    expect(surfaceFinish(theme, 'inset')?.sheen).not.toEqual(surfaceFinish(theme, 'satin')?.sheen)
  })

  it('softens only the dark grid strip and keeps disabled headers flat', () => {
    const theme = GraphiteDarkTheme
    const dl = { fillRect: vi.fn(), fillAndStrokeRect: vi.fn() }
    for (const role of ['chrome', 'grid'] as const) {
      paintChromeStrip(dl as unknown as DrawList, theme, 0, 0, 100, 30, theme.surfaceDataHeader, false, role)
    }
    const [chrome, grid] = dl.fillAndStrokeRect.mock.calls
    expect(grid![8].sheen.topColor.a).toBeLessThan(chrome![8].sheen.topColor.a)
    paintChromeStrip(dl as unknown as DrawList, theme, 0, 0, 100, 30, theme.surfaceDataHeader, true, 'grid')
    expect(dl.fillRect).toHaveBeenCalledTimes(1)
  })

  it('respects explicit flat surfaces and high contrast on both palettes', () => {
    for (const base of [ImGuiLightTheme, GraphiteDarkTheme]) {
      const flat = createTheme(base, { components: {
        chrome: 'flat', panel: 'flat', selection: 'flat', control: 'flat', track: 'flat',
      } })
      for (const theme of [flat, createTheme(base, { contrastMode: 'high' })]) {
        for (const role of ['glass', 'elevated', 'satin', 'selection', 'track', 'inset'] as const) {
          expect(surfaceFinish(theme, role)).toBeUndefined()
        }
      }
    }
  })

  it('uses the original fill when the host lacks gradients or the lens is too small', () => {
    const color = SilverLightTheme.accentPrimary
    const ctx = {} as CanvasRenderingContext2D
    expect(lensFill(ctx, 0, 18, color, 'indicator')).toBe(colorToCSS(color))
    const addColorStop = vi.fn()
    ctx.createLinearGradient = vi.fn(() => ({ addColorStop }))
    expect(lensFill(ctx, 8, 2, color, 'thumb')).toBe(colorToCSS(color))
    lensFill(ctx, 8, 16, color, 'progress')
    expect(ctx.createLinearGradient).toHaveBeenCalledWith(0, 8, 0, 24)
    expect(addColorStop.mock.calls[1]![1]).toBe(colorToCSS(color))
  })
})

it('clamps compact indicators to the track and skips non-finite values', () => {
  const dl = { fillAndStrokeRect: vi.fn() }
  const paint = (fraction: number) => paintIndicator(dl as unknown as DrawList, GraphiteDarkTheme,
    0, 0, 72, 6, fraction, GraphiteDarkTheme.surfacePanel, GraphiteDarkTheme.textAccent)
  paint(NaN)
  expect(dl.fillAndStrokeRect).toHaveBeenCalledOnce()
  paint(2)
  expect(dl.fillAndStrokeRect.mock.calls[2]![2]).toBe(72)
})

it('fades toast reflections with panel opacity without leaving a residual highlight', () => {
  const fillAndStrokeRect = vi.fn()
  const dl = { fillAndStrokeRect } as unknown as DrawList
  for (const a of [0, 0.485, 0.97]) {
    paintPanelFill(dl, GraphiteDarkTheme, 0, 0, 320, 52, { ...GraphiteDarkTheme.surfacePopup, a }, 8)
  }
  expect(fillAndStrokeRect).toHaveBeenCalledTimes(2)
  const [half, full] = fillAndStrokeRect.mock.calls.map(call => call[8])
  expect(half.sheen.topColor.a).toBeCloseTo(full.sheen.topColor.a / 2)
  expect(half.topHighlightColor.a).toBeCloseTo(full.topHighlightColor.a / 2)
})
