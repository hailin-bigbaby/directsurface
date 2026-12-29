import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnimationClock } from '../animation/animation_clock'
import { OverlayInvalidator } from '../core/overlay_invalidator'
import { PopupManager } from '../core/popup_manager'
import { deriveNotificationStyle } from '../theme/component_styles'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { createSeedTheme } from '../theme/theme_seed'
import { createTheme, rgba } from '../theme/theme'
import { RenderModal } from './modal'
import { NotificationManager } from './notification'

function setPopupTestContext(theme = ImGuiDarkTheme, viewport = { width: 1920, height: 1080, dpr: 1 }): void {
  PopupManager.instance.setContextProvider(() => ({ theme, viewport }))
}

afterEach(() => {
  PopupManager.instance.dispose()
  OverlayInvalidator.disposeInstance()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('NotificationManager lifecycle', () => {
  it('skips a tall retry without deleting either it or the shorter message and restores it after resize', () => {
    const manager = new NotificationManager()
    const viewport = { width: 500, height: 110, dpr: 1 }
    setPopupTestContext(ImGuiDarkTheme, viewport)
    const short = manager.notify({ type: 'success', title: 'Saved' })
    const tall = manager.notify({ type: 'error', title: 'Retry', message: 'Network error',
      action: { label: 'Retry', onInvoke: vi.fn() } })
    const sync = () => manager.hitTest({ x: 0, y: 0 }, PopupManager.instance.context)
    sync()
    const surface = (manager as any)._notificationSurface
    expect(surface._cards).toHaveLength(1)
    expect(surface._cards[0].entry.id).toBe(short.id)
    expect(tall.closed).toBe(false)
    viewport.height = 500
    sync()
    expect(surface._cards).toHaveLength(2)
    expect(surface._cards[0].entry.id).toBe(tall.id)
    manager.dispose()
  })

  it('moves the real hit rectangle with the stack and releases the clock', () => {
    const clock = new AnimationClock()
    PopupManager.instance.setContextProvider(() => ({ animationClock: clock, theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 } }))
    const manager = new NotificationManager()
    const add = (title: string) => {
      manager.notify({ type: 'error', title })
      manager.hitTest({ x: 0, y: 0 }, PopupManager.instance.context)
    }
    add('First')
    clock.tick(0)
    clock.tick(500)
    const surface = (manager as any)._notificationSurface
    const card = surface._cards[0]
    const top = card.offset.y
    add('Second')
    clock.tick(510)
    clock.tick(545)
    expect(card.offset.y).toBeGreaterThan(top)
    expect(surface.notificationAt({ x: card.globalOffset.x + 12, y: card.globalOffset.y + 10 })).toBe(card.entry.id)
    clock.tick(1000)
    expect(card.offset.y).toBe(top + surface._cards[0].size.height + manager.cardSpacing)
    manager.dispose()
    expect(clock.subscriberCount).toBe(0)
  })

  it('auto-closes and removes notifications with disposable timers', () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const manager = new NotificationManager()

    manager.show('info', 'Saved', '', 100)

    expect(manager.hasItems).toBe(true)
    expect(vi.getTimerCount()).toBe(1)

    vi.advanceTimersByTime(100)

    expect(manager.hasItems).toBe(true)
    expect(vi.getTimerCount()).toBe(1)

    vi.advanceTimersByTime(320)

    expect(manager.hasItems).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears auto and removal timers on dispose', () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const manager = new NotificationManager()

    const id = manager.show('success', 'Done', '', 500)
    manager.close(id)

    expect(manager.hasItems).toBe(true)
    expect(vi.getTimerCount()).toBe(1)

    manager.dispose()

    expect(manager.hasItems).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('removes a notification using the exit animation duration captured at creation', () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const slowTheme = createTheme(ImGuiDarkTheme, { motion: { slowDuration: 400 } })
    const fastTheme = createTheme(ImGuiDarkTheme, { motion: { slowDuration: 40 } })
    setPopupTestContext(slowTheme)
    const manager = new NotificationManager()
    const id = manager.show('info', 'Saved', '', 0)

    setPopupTestContext(fastTheme)
    manager.close(id)
    vi.advanceTimersByTime(60)

    expect(manager.hasItems).toBe(true)

    vi.advanceTimersByTime(360)

    expect(manager.hasItems).toBe(false)
  })

  it('uses the shared overlay invalidator before the legacy repaint callback', () => {
    const invalidator = vi.fn()
    OverlayInvalidator.instance.setPaintInvalidator(invalidator)
    const manager = new NotificationManager()

    manager.show('info', 'Saved', '', 0)

    expect(invalidator).toHaveBeenCalledTimes(1)

    manager.dispose()
  })

  it('registers active notifications as passive overlays', () => {
    const manager = new NotificationManager()

    manager.show('info', 'Saved', '', 0)

    expect(PopupManager.instance.stack).toContain(manager)
    expect(PopupManager.instance.current).toBe(null)
    expect(PopupManager.instance.hasOpen).toBe(false)
    expect(PopupManager.instance.hasOverlays).toBe(true)

    manager.dispose()

    expect(PopupManager.instance.stack).not.toContain(manager)
  })

  it('has safe canvas defaults before updateCanvas and correct dimensions after', () => {
    const manager = new NotificationManager()
    setPopupTestContext()
    expect(manager.cardWidth).toBe(280)
    expect(manager.margin).toBeGreaterThan(0)

    manager.show('info', 'Test', '', 0)
    expect(manager.hasItems).toBe(true)
    expect(manager.cardWidth).toBe(280)

    manager.dispose()
  })

  it('refreshes derived geometry when popup context changes', () => {
    const manager = new NotificationManager()
    setPopupTestContext(ImGuiDarkTheme)
    const before = {
      cardHeight: manager.cardHeight,
      cardSpacing: manager.cardSpacing,
      margin: manager.margin,
    }

    setPopupTestContext({
      ...ImGuiLightTheme,
      fontSize: ImGuiLightTheme.fontSize + 2,
      itemSpacing: ImGuiLightTheme.itemSpacing + 2,
      windowPadding: ImGuiLightTheme.windowPadding + 2,
    })
    const expected = deriveNotificationStyle(PopupManager.instance.context.theme)

    expect(manager.cardHeight).toBe(expected.cardHeight)
    expect(manager.cardSpacing).toBe(expected.cardSpacing)
    expect(manager.margin).toBe(expected.margin)
    expect(manager.cardHeight).toBeGreaterThan(before.cardHeight)
    expect(manager.cardSpacing).toBeGreaterThan(before.cardSpacing)
    expect(manager.margin).toBeGreaterThan(before.margin)
  })

  it('relayouts both controls on the same notification when density changes', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const manager = new NotificationManager()
    try {
      setPopupTestContext(ImGuiLightTheme)
      manager.notify({ type: 'error', title: 'Retry', duration: 0, dismissible: true,
        action: { label: 'Retry', onInvoke: () => {} } })
      for (const [density, size] of [['standard', 26], ['comfortable', 30], ['compact', 26]] as const) {
        setPopupTestContext(createSeedTheme({ density }))
        manager.hitTest({ x: 0, y: 0 }, PopupManager.instance.context)
        const card = (manager as any)._notificationSurface._cards[0]
        expect(card._actionButton.size.height).toBe(size)
        expect(card._closeButton.size).toEqual({ width: size, height: size })
        expect(card._actionButton.offset.y + size).toBeLessThanOrEqual(card.size.height)
      }
    } finally {
      manager.dispose()
      vi.unstubAllGlobals()
    }
  })

  it('derives every notification accent from semantic theme colors', () => {
    const theme = createTheme(ImGuiLightTheme, {
      accentPrimary: rgba(1, 2, 3),
      accentSuccess: rgba(4, 5, 6),
      accentWarning: rgba(7, 8, 9),
      accentDanger: rgba(10, 11, 12),
    })

    expect(deriveNotificationStyle(theme).accents).toEqual({
      info: rgba(1, 2, 3),
      success: rgba(4, 5, 6),
      warning: rgba(7, 8, 9),
      error: rgba(10, 11, 12),
    })
  })

  it('keeps at most three current generations and invalidates replaced handles', () => {
    const manager = new NotificationManager()
    const first = manager.notify({ type: 'info', title: '1', duration: 0 })
    manager.notify({ type: 'info', title: '2', duration: 0 })
    manager.notify({ type: 'info', title: '3', duration: 0 })
    manager.notify({ type: 'info', title: '4', duration: 0 })

    expect(first.closed).toBe(true)

    const keyed = manager.notify({ type: 'warning', title: 'Old', key: 'save', duration: 0 })
    const replacement = manager.notify({ type: 'success', title: 'New', key: 'save', duration: 0 })
    expect(keyed.closed).toBe(true)
    expect(keyed.update({ title: 'Stale' })).toBe(false)
    expect(replacement.closed).toBe(false)
    manager.dispose()
  })

  it('recovers after a viewport that cannot fit one notification grows again', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    setPopupTestContext(ImGuiDarkTheme, { width: 320, height: 40, dpr: 1 })
    const manager = new NotificationManager()
    const overflowed = manager.notify({ type: 'error', title: 'Too short', duration: 0 })

    manager.hitTest({ x: 0, y: 0 }, PopupManager.instance.context)
    expect(overflowed.closed).toBe(true)
    expect(manager.hasItems).toBe(false)

    setPopupTestContext(ImGuiDarkTheme, { width: 800, height: 600, dpr: 1 })
    const visible = manager.notify({ type: 'error', title: 'Recovered', duration: 0 })

    expect(visible.closed).toBe(false)
    expect(manager.hasItems).toBe(true)
    manager.dispose()
  })

  it('lays out mixed-height notifications and closes the gap using the surviving heights', () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    setPopupTestContext(ImGuiDarkTheme, { width: 800, height: 600, dpr: 1 })
    const manager = new NotificationManager()
    const oldest = manager.notify({ type: 'info', title: 'Title only', duration: 0, dismissible: false })
    const middle = manager.notify({
      type: 'info',
      title: 'One line',
      message: '文档内容已经保存。',
      duration: 0,
      dismissible: false,
    })
    manager.notify({
      type: 'warning',
      title: 'Two lines',
      message: '由于服务端校验未通过，当前修改暂未保存，请检查输入后重试。请确认必填项目并重新提交。',
      duration: 0,
      dismissible: false,
    })

    manager.hitTest({ x: 0, y: 0 }, PopupManager.instance.context)
    const surface = (manager as any)._notificationSurface
    const [newestCard, middleCard, oldestCard] = surface._cards
    expect(oldestCard.size.height).toBeLessThan(middleCard.size.height)
    expect(middleCard.size.height).toBeLessThan(newestCard.size.height)
    expect(middleCard.offset.y).toBe(newestCard.offset.y + newestCard.size.height + manager.cardSpacing)
    expect(oldestCard.offset.y).toBe(middleCard.offset.y + middleCard.size.height + manager.cardSpacing)

    expect(middle.close()).toBe(true)
    vi.advanceTimersByTime(320)
    manager.hitTest({ x: 0, y: 0 }, PopupManager.instance.context)

    const [remainingNewest, remainingOldest] = surface._cards
    expect(remainingOldest.entry.id).toBe(oldest.id)
    expect(remainingOldest.offset.y).toBe(
      remainingNewest.offset.y + remainingNewest.size.height + manager.cardSpacing,
    )
    manager.dispose()
  })

  it('overflows only the oldest generation when an update grows the newest toast', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    setPopupTestContext(ImGuiDarkTheme, { width: 800, height: 140, dpr: 1 })
    const reasons: string[] = []
    const manager = new NotificationManager()
    const oldest = manager.notify({
      type: 'info',
      title: 'Oldest',
      duration: 0,
      dismissible: false,
      onClose: reason => reasons.push(reason),
    })
    const newest = manager.notify({
      type: 'info',
      title: 'Newest',
      message: '一行正文',
      duration: 0,
      dismissible: false,
    })

    manager.hitTest({ x: 0, y: 0 }, PopupManager.instance.context)
    expect(oldest.closed).toBe(false)
    expect(newest.closed).toBe(false)

    expect(newest.update({
      message: '由于服务端校验未通过，当前修改暂未保存，请检查输入后重试。请确认必填项目并重新提交。',
    })).toBe(true)
    manager.hitTest({ x: 0, y: 0 }, PopupManager.instance.context)

    expect(oldest.closed).toBe(true)
    expect(newest.closed).toBe(false)
    expect(reasons).toEqual(['overflow'])
    expect((manager as any)._store.entries.map((entry: any) => entry.id)).toEqual([newest.id])
    manager.dispose()
  })

  it('opens details without closing sibling actionable errors', () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    setPopupTestContext(ImGuiDarkTheme, { width: 800, height: 600, dpr: 1 })
    const manager = new NotificationManager()
    let detailsModal!: RenderModal
    const first = manager.notify({ type: 'error', title: 'First', duration: 0 })
    const selected = manager.notify({
      type: 'error',
      title: 'Selected',
      duration: 0,
      action: {
        label: 'Details',
        onInvoke: () => {
          detailsModal = new RenderModal({ title: 'Details', content: 'Safe details' })
          detailsModal.show()
        },
      },
    })
    const third = manager.notify({ type: 'error', title: 'Third', duration: 0 })

    manager.hitTest({ x: 0, y: 0 }, PopupManager.instance.context)
    const surface = (manager as any)._notificationSurface
    const actionButton = surface._cards[1]._actionButton
    const point = {
      x: actionButton.globalOffset.x + actionButton.size.width / 2,
      y: actionButton.globalOffset.y + actionButton.size.height / 2,
    }
    const event = (type: 'down' | 'up') => ({ pointerId: 1, type, position: point })

    expect(PopupManager.instance.handlePointerDown(event('down'))).toBe(true)
    PopupManager.instance.handlePointerUp(event('up'))

    expect(first.closed).toBe(false)
    expect(selected.closed).toBe(false)
    expect(third.closed).toBe(false)
    expect(manager.hasItems).toBe(true)
    expect(PopupManager.instance.stack).toEqual([manager, detailsModal])

    vi.advanceTimersByTime(320)
    expect(selected.closed).toBe(true)
    expect(first.closed).toBe(false)
    expect(third.closed).toBe(false)

    detailsModal.hide()
    detailsModal.dispose()
    expect(first.closed).toBe(false)
    expect(third.closed).toBe(false)
    manager.dispose()
  })

  it('routes an actionable toast through nonmodal pointer handling', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    setPopupTestContext(ImGuiDarkTheme, { width: 800, height: 600, dpr: 1 })
    const onInvoke = vi.fn()
    const manager = new NotificationManager()
    manager.notify({
      type: 'error',
      title: 'Save failed',
      duration: 0,
      action: { label: 'Retry', onInvoke },
    })

    expect(PopupManager.instance.current).toBe(null)
    expect(PopupManager.instance.hasOpen).toBe(false)
    manager.hitTest({ x: 0, y: 0 }, PopupManager.instance.context)
    const surface = (manager as any)._notificationSurface
    const actionButton = surface._cards[0]._actionButton
    const point = {
      x: actionButton.globalOffset.x + actionButton.size.width / 2,
      y: actionButton.globalOffset.y + actionButton.size.height / 2,
    }
    const event = (type: 'down' | 'up') => ({ pointerId: 1, type, position: point })

    expect(PopupManager.instance.handlePointerDown(event('down'))).toBe(true)
    PopupManager.instance.handlePointerUp(event('up'))

    expect(onInvoke).toHaveBeenCalledTimes(1)
    manager.dispose()
  })

  it('resumes the remaining timeout after the pointer leaves a nonmodal toast', () => {
    vi.useFakeTimers()
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    setPopupTestContext(ImGuiDarkTheme, { width: 800, height: 600, dpr: 1 })
    const manager = new NotificationManager()
    const handle = manager.notify({ type: 'success', title: 'Saved', duration: 100 })

    manager.hitTest({ x: 0, y: 0 }, PopupManager.instance.context)
    const surface = (manager as any)._notificationSurface
    const card = surface._cards[0]
    const inside = {
      x: card.globalOffset.x + card.size.width / 2,
      y: card.globalOffset.y + card.size.height / 2,
    }
    const move = (position: { x: number; y: number }) => ({ pointerId: 1, type: 'move' as const, position })

    expect(PopupManager.instance.handlePointerMove(move(inside))).toBe(true)
    vi.advanceTimersByTime(200)
    expect(handle.closed).toBe(false)

    expect(PopupManager.instance.handlePointerMove(move({ x: 20, y: 300 }))).toBe(false)
    vi.advanceTimersByTime(500)

    expect(handle.closed).toBe(true)
    manager.dispose()
  })

  it('rejects invalid new options without changing the active set', () => {
    const manager = new NotificationManager()
    expect(() => manager.notify({ type: 'info', title: '  ' })).toThrow('title must not be blank')
    expect(() => manager.notify({ type: 'info', title: 'Info', duration: Number.NaN })).toThrow('finite number')
    expect(manager.hasItems).toBe(false)
    manager.dispose()
  })
})
