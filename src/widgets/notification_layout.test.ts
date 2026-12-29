import { describe, expect, it } from 'vitest'
import {
  calculateNotificationLayout,
  measureNotificationToastLayout,
  fitNotificationMessage,
} from './notification_layout'

describe('calculateNotificationLayout', () => {
  it('places newest items inside an offset viewport', () => {
    const result = calculateNotificationLayout({
      viewport: { x: 20, y: 30, width: 320, height: 240, dpr: 1 },
      preferredCardWidth: 280,
      itemHeights: [40, 48, 64],
      spacing: 8,
      margin: 12,
      maxVisible: 3,
    })

    expect(result.effectiveCapacity).toBe(3)
    expect(result.placements).toEqual([
      { index: 0, rect: { x: 48, y: 42, width: 280, height: 40 } },
      { index: 1, rect: { x: 48, y: 90, width: 280, height: 48 } },
      { index: 2, rect: { x: 48, y: 146, width: 280, height: 64 } },
    ])
  })

  it('shrinks card width and returns zero capacity when no full card fits', () => {
    expect(calculateNotificationLayout({
      viewport: { width: 240, height: 140, dpr: 1 },
      preferredCardWidth: 280,
      itemHeights: [40, 48, 64],
      spacing: 8,
      margin: 12,
      maxVisible: 3,
    })).toMatchObject({ cardWidth: 216, effectiveCapacity: 2 })

    expect(calculateNotificationLayout({
      viewport: { width: 320, height: 40, dpr: 1 },
      preferredCardWidth: 280,
      itemHeights: [40],
      spacing: 8,
      margin: 12,
      maxVisible: 3,
    })).toMatchObject({ effectiveCapacity: 0, placements: [] })
  })

  it('bounds every effective capacity from zero through the visible maximum', () => {
    for (const [height, capacity] of [[40, 0], [64, 1], [120, 2], [192, 3]] as const) {
      const result = calculateNotificationLayout({
        viewport: { width: 320, height, dpr: 1 },
        preferredCardWidth: 280,
        itemHeights: [40, 48, 64],
        spacing: 8,
        margin: 12,
        maxVisible: 3,
      })

      expect(result.effectiveCapacity).toBe(capacity)
      expect(result.placements).toHaveLength(capacity)
      expect(result.placements.every(placement => placement.rect.y + placement.rect.height <= height - 12)).toBe(true)
    }
  })

  it('stops at the first older item that cannot fit instead of skipping it', () => {
    const result = calculateNotificationLayout({
      viewport: { width: 320, height: 120, dpr: 1 },
      preferredCardWidth: 280,
      itemHeights: [40, 100, 40],
      spacing: 8,
      margin: 12,
      maxVisible: 3,
    })

    expect(result.effectiveCapacity).toBe(1)
    expect(result.placements.map(placement => placement.index)).toEqual([0])
  })
})

describe('measureNotificationToastLayout', () => {
  const baseInput = {
    cardWidth: 280,
    minCardHeight: 40,
    maxCardHeight: 62,
    accentWidth: 4,
    padding: 6,
    iconSize: 16,
    titleHeight: 14,
    titleMessageGap: 4,
    messageFontSize: 13,
    messageLineHeight: 16,
    fontFamily: 'sans-serif',
  }

  it('grows from title-only to one and two message lines without exceeding the maximum', () => {
    const titleOnly = measureNotificationToastLayout({ ...baseInput, message: '' })
    const oneLine = measureNotificationToastLayout({ ...baseInput, message: '文档内容已经保存。' })
    const twoLines = measureNotificationToastLayout({
      ...baseInput,
      cardWidth: 150,
      message: '由于服务端校验未通过，当前修改暂未保存，请检查输入后重试。',
    })

    expect(titleOnly.cardHeight).toBe(40)
    expect(titleOnly.messageLines).toEqual([])
    expect(oneLine.cardHeight).toBeGreaterThan(titleOnly.cardHeight)
    expect(oneLine.messageLines).toHaveLength(1)
    expect(twoLines.cardHeight).toBeGreaterThan(oneLine.cardHeight)
    expect(twoLines.cardHeight).toBeLessThanOrEqual(baseInput.maxCardHeight)
    expect(twoLines.messageLines).toHaveLength(2)
  })

  it('does not reserve action space when the action is absent', () => {
    const ordinary = measureNotificationToastLayout({ ...baseInput, message: '文档内容已经保存。' })
    const actionable = measureNotificationToastLayout({
      ...baseInput,
      message: '文档内容已经保存。',
      actionSize: { width: 84, height: 26 },
    })

    expect(ordinary.actionRect).toBeUndefined()
    expect(ordinary.cardHeight).toBeLessThan(actionable.cardHeight)
  })

  it('reserves the actual close and action control widths', () => {
    const result = measureNotificationToastLayout({
      ...baseInput,
      message: '错误编号：DEMO-1001',
      actionSize: { width: 84, height: 26 },
      closeSize: 26,
    })

    expect(result.closeRect).toBeDefined()
    expect(result.actionRect).toBeDefined()
    expect(result.titleRect.width).toBeGreaterThan(result.messageRect.width)
    expect(result.messageRect.x + result.messageRect.width).toBeLessThanOrEqual(result.actionRect!.x)
    expect(result.actionRect!.x + result.actionRect!.width + 4).toBeLessThanOrEqual(result.closeRect!.x)
  })

  it('stacks actions at narrow widths without overlapping or clipping the card', () => {
    const result = measureNotificationToastLayout({ ...baseInput, cardWidth: 150,
      message: '请稍后重试', actionSize: { width: 72, height: 26 }, secondaryWidth: 105 })
    expect(result.secondaryRect!.y + 26).toBeLessThan(result.actionRect!.y)
    expect(result.actionRect!.width).toBe(138)
    expect(result.actionRect!.y + 26).toBeLessThan(result.cardHeight)
  })

  it('reserves a separate footer for two actions without reducing body width', () => {
    const input = { ...baseInput, message: '网络连接异常，请稍后重试。', closeSize: 26 }
    const result = measureNotificationToastLayout({ ...input, actionSize: { width: 70, height: 26 }, secondaryWidth: 80 })
    expect(result.messageRect.width).toBe(measureNotificationToastLayout(input).messageRect.width)
    expect(result.actionRect!.y).toBeGreaterThanOrEqual(result.messageRect.y + result.messageRect.height)
    expect(result.secondaryRect!.x + result.secondaryRect!.width).toBeLessThan(result.actionRect!.x)
    expect(result.actionRect!.y + 26).toBeLessThanOrEqual(result.cardHeight)
  })

  it('keeps close-only message content outside the close control', () => {
    const result = measureNotificationToastLayout({
      ...baseInput,
      message: '网络连接异常，请重试。',
      closeSize: 26,
    })

    expect(result.closeRect).toBeDefined()
    expect(result.messageRect.x + result.messageRect.width).toBeLessThan(result.closeRect!.x)
  })
})

describe('fitNotificationMessage', () => {
  it('keeps a fitting ASCII identifier on one line', () => {
    const fontSize = 12
    const fontFamily = 'sans-serif'
    const lines = fitNotificationMessage('错误编号：DEMO-1001', 72, fontSize, fontFamily)

    expect(lines).toHaveLength(2)
    expect(lines[1]).toBe('DEMO-1001')
  })

  it('does not leave punctuation at the start of the second line', () => {
    const lines = fitNotificationMessage('网络连接异常，请重试。', 58, 12, 'sans-serif')

    expect(lines).toHaveLength(2)
    expect(lines[1]).not.toMatch(/^[，。！？；：、]/)
  })
})
