import { describe, expect, it, vi } from 'vitest'
import { drawPopupPanel, paintPickerFooterButtons, pickerFooterLayout } from './popup_painter'
import { SilverLightTheme, GraphiteDarkTheme } from '../theme/modern_theme'
import { deriveDatePickerStyle, derivePopupStyle, type PopupStyleTokens } from '../theme/component_styles'
import { rgba } from '../theme/theme'

it('keeps polished confirmation compact, flat and centered without emphasizing disabled actions', () => {
  for (const theme of [SilverLightTheme, GraphiteDarkTheme]) {
    const dl = { line: vi.fn(), fillRect: vi.fn(), fillText: vi.fn() }
    const draw = (enabled: boolean) => paintPickerFooterButtons(dl as unknown as Parameters<typeof paintPickerFooterButtons>[0],
      theme, { x: 0, y: 0, width: 210, height: 44 }, {
        ...deriveDatePickerStyle(theme), text: theme.textPrimary, textDisabled: theme.textDisabled, borderRadius: 8,
        padding: 0, hoveredKey: null, buttons: [{ key: 'today', label: '今天' }, { key: 'ok', label: '确定', enabled },
          { key: 'cancel', label: '取消' }],
      })
    draw(true)
    expect(dl.fillRect).toHaveBeenCalledTimes(1)
    const [x, y, w, h, color] = dl.fillRect.mock.calls[0]!
    expect([x + w / 2, y + h / 2]).toEqual([105, 22])
    expect(h).toBeLessThanOrEqual(28)
    expect(color).not.toEqual(theme.accentPrimary)
    expect(dl.fillText.mock.calls[1]![8]).toBe(500)
    draw(false)
    expect(dl.fillRect).toHaveBeenCalledTimes(1)
    expect(dl.fillText.mock.calls[4]![3]).toEqual(theme.textDisabled)
  }
})

it('uses the filter hit targets for labels and keyboard focus, skipping disabled feedback', () => {
  const theme = GraphiteDarkTheme
  const dl = { line: vi.fn(), fillRect: vi.fn(), fillText: vi.fn(), strokeRect: vi.fn() }
  const draw = (enabled: boolean) => paintPickerFooterButtons<'cancel' | 'apply'>(dl as never, theme,
    { x: 10, y: 10, width: 320, height: 44 }, {
      ...deriveDatePickerStyle(theme), text: theme.textPrimary, textDisabled: theme.textDisabled,
      borderRadius: 8, hoveredKey: 'apply',
      buttons: [
        { key: 'cancel', label: '取消', slot: { x: 170, y: 16, w: 70, h: 32 } },
        { key: 'apply', label: '确定', role: 'primary', enabled, pressed: true, focused: true,
          slot: { x: 250, y: 16, w: 70, h: 32 } },
      ],
    })
  draw(true)
  expect(dl.fillText.mock.calls.map(call => call[1])).toEqual([205, 285])
  expect(dl.strokeRect.mock.calls[0]!.slice(0, 4)).toEqual([251, 17, 68, 30])
  draw(false)
  expect(dl.strokeRect).toHaveBeenCalledOnce()
  expect(dl.fillRect).toHaveBeenCalledOnce()
  expect(dl.fillText.mock.calls[3]![3]).toBe(theme.textDisabled)
})

describe('drawPopupPanel', () => {
  it('draws panel fill and border before casting the shadow behind the popup', () => {
    const calls: string[] = []
    const dl = {
      fillRect: vi.fn(() => { calls.push('fill') }),
      strokeRect: vi.fn(() => { calls.push('stroke') }),
      outerShadow: vi.fn(() => { calls.push('shadow') }),
    } as unknown as {
      fillRect: ReturnType<typeof vi.fn>
      strokeRect: ReturnType<typeof vi.fn>
      outerShadow: ReturnType<typeof vi.fn>
    }

    const style: PopupStyleTokens = {
      shadowColor: rgba(0, 0, 0, 0.3),
      shadowBlur: 24,
      shadowOffsetX: 0,
      shadowOffsetY: 10,
      borderColor: rgba(30, 30, 30, 1),
      borderRadius: 6,
      bgColor: rgba(255, 255, 255, 1),
      padding: 8,
      fontSize: 14,
      fontFamily: 'sans-serif',
      text: rgba(0, 0, 0, 1),
      textDisabled: rgba(120, 120, 120, 1),
      danger: rgba(255, 0, 0, 1),
    }

    drawPopupPanel(dl as never, 12, 24, 240, 180, style)

    expect(calls).toEqual(['fill', 'stroke', 'shadow'])
    expect(dl.outerShadow).toHaveBeenCalledWith(
      12,
      24,
      240,
      180,
      style.shadowBlur,
      style.shadowColor,
      style.borderRadius,
      style.shadowOffsetX,
      style.shadowOffsetY,
    )
  })
})

it('reserves the same nonnegative footer cells for painting and hit testing', () => {
  expect(pickerFooterLayout(128, 4, 3)).toEqual({ inset: 4, buttonWidth: 40 })
  expect(pickerFooterLayout(5, 4, 3).buttonWidth).toBe(0)
  expect(pickerFooterLayout(100, 4, 0).buttonWidth).toBe(0)
})

it('scales reflections during a popup fade without a final frame jump', () => {
  const style = derivePopupStyle(GraphiteDarkTheme)
  const fillAndStrokeRect = vi.fn()
  for (const a of [0.5, 1]) drawPopupPanel({ fillAndStrokeRect, outerShadow: vi.fn() } as never,
    0, 0, 100, 60, { ...style, bgColor: { ...style.bgColor, a } })
  const [half, full] = fillAndStrokeRect.mock.calls.map(call => call[8].sheen.topColor.a)
  expect(half).toBeCloseTo(full / 2)
})
