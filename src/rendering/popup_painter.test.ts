import { describe, expect, it, vi } from 'vitest'
import { drawPopupPanel } from './popup_painter'
import type { PopupStyleTokens } from '../theme/component_styles'
import { rgba } from '../theme/theme'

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
