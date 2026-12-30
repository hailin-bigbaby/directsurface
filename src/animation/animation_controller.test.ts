import { afterEach, describe, expect, it, vi } from 'vitest'
import { AnimationController, type AnimationStatus } from './animation_controller'
import { Curves } from './curves'
import { AnimationClock } from './animation_clock'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AnimationController', () => {
  it('honors cancellation in a start status listener before scheduling', () => {
    const clock = new AnimationClock()
    const animation = new AnimationController({ clock, duration: 100 })
    animation.addStatusListener(status => { if (status === 'forward') animation.stop() })
    animation.forward()
    expect(animation.status).toBe('idle')
    expect(animation.isAnimating).toBe(false)
    expect(clock.subscriberCount).toBe(0)
  })

  it('preserves a synchronous reversal without replaying the old notification', () => {
    const animation = new AnimationController({ duration: 0 })
    const values = vi.fn()
    animation.addListener(value => { if (value === 1) animation.reverse() })
    animation.addListener(values)
    animation.forward()
    expect(animation.value).toBe(0)
    expect(animation.status).toBe('dismissed')
    expect(values.mock.calls).toEqual([[0]])
  })

  it('cleans up a failed fallback frame and accepts a new animation', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    try {
      const animation = new AnimationController({ duration: 100 })
      const fail = () => { throw new Error('render failed') }
      animation.addListener(fail)
      animation.forward()
      expect(() => frames.shift()!(0)).toThrow('render failed')
      expect(animation.isAnimating).toBe(false)
      expect(animation.status).toBe('idle')
      animation.removeListener(fail)
      animation.forward()
      frames.shift()!(10)
      frames.shift()!(110)
      expect(animation.status).toBe('completed')
    } finally { vi.unstubAllGlobals() }
  })

  it('clears its running state when a clock listener fails', () => {
    const clock = new AnimationClock()
    const animation = new AnimationController({ clock, duration: 100 })
    animation.addListener(() => { throw new Error('listener failed') })
    animation.forward()
    expect(() => clock.tick(0)).toThrow('listener failed')
    expect(animation.isAnimating).toBe(false)
    expect(animation.status).toBe('idle')
    expect(clock.subscriberCount).toBe(0)
  })
  it('reaches the exact target on the runtime clock even with a custom curve endpoint', () => {
    const clock = new AnimationClock()
    const animation = new AnimationController({ clock, duration: 100, curve: () => 0.9 })
    animation.forward()
    clock.tick(0)
    clock.tick(100)
    expect(animation.value).toBe(1)
    expect(animation.status).toBe('completed')
    expect(clock.subscriberCount).toBe(0)
  })
  it('samples an injected clock without allocating its own rAF and finishes once', () => {
    const raf = vi.fn()
    vi.stubGlobal('requestAnimationFrame', raf)
    const clock = new AnimationClock()
    const animation = new AnimationController({ clock, duration: 100, curve: Curves.linear })
    const values: number[] = []
    animation.addListener(value => values.push(value))
    animation.forward()
    clock.tick(50)
    clock.tick(100)
    clock.tick(150)
    expect(values).toEqual([0, 0.5, 1])
    expect(animation.status).toBe('completed')
    expect(animation.isAnimating).toBe(false)
    expect(clock.subscriberCount).toBe(0)
    expect(raf).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('preserves a replacement animation started from a clock listener', () => {
    const clock = new AnimationClock()
    const animation = new AnimationController({ clock, duration: 100, curve: Curves.linear })
    let reversed = false
    animation.addListener(value => {
      if (value === 1 && !reversed) { reversed = true; animation.reverse() }
    })
    animation.forward()
    clock.tick(0)
    clock.tick(100)
    expect(animation.status).toBe('reverse')
    expect(clock.subscriberCount).toBe(1)
    clock.tick(120)
    clock.tick(170)
    expect(animation.value).toBe(0.5)
    animation.dispose()
    expect(clock.subscriberCount).toBe(0)
  })
  it('clamps initial and target values to the 0..1 range', () => {
    const fromAbove = new AnimationController({ initialValue: 2, duration: 0 })
    const fromBelow = new AnimationController({ initialValue: -1, duration: 0 })

    fromAbove.animateTo(-10)
    fromBelow.animateTo(10)

    expect(fromAbove.value).toBe(0)
    expect(fromBelow.value).toBe(1)
  })

  it('completes synchronously when duration is zero', () => {
    const values: number[] = []
    const statuses: AnimationStatus[] = []
    const controller = new AnimationController({ duration: 0, curve: Curves.linear })

    controller.addListener(value => values.push(value))
    controller.addStatusListener(status => statuses.push(status))

    controller.forward()

    expect(controller.value).toBe(1)
    expect(controller.status).toBe('completed')
    expect(values).toEqual([1])
    expect(statuses).toEqual(['forward', 'completed'])
  })

  it('cancels a previous frame when a new animation starts', () => {
    let nextId = 1
    const canceled: number[] = []

    vi.stubGlobal('requestAnimationFrame', vi.fn(() => nextId++))
    vi.stubGlobal('cancelAnimationFrame', vi.fn((id: number) => canceled.push(id)))

    const controller = new AnimationController({ duration: 100, curve: Curves.linear })
    controller.forward()
    controller.reverse()

    expect(canceled).toEqual([1])
  })

  it('removes value and status listeners', () => {
    const values: number[] = []
    const statuses: AnimationStatus[] = []
    const valueListener = (value: number) => values.push(value)
    const statusListener = (status: AnimationStatus) => statuses.push(status)
    const controller = new AnimationController({ duration: 0 })

    controller.addListener(valueListener)
    controller.addStatusListener(statusListener)
    controller.removeListener(valueListener)
    controller.removeStatusListener(statusListener)

    controller.forward()

    expect(values).toEqual([])
    expect(statuses).toEqual([])
  })

  it('clears listeners on dispose', () => {
    const values: number[] = []
    const statuses: AnimationStatus[] = []
    const controller = new AnimationController({ duration: 0 })

    controller.addListener(value => values.push(value))
    controller.addStatusListener(status => statuses.push(status))
    controller.dispose()
    controller.forward()

    expect(values).toEqual([])
    expect(statuses).toEqual([])
  })

  it('requests each fallback tick once and emits a single exact endpoint', () => {
    const frames: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => frames.push(cb))
    const onTick = vi.fn()
    const listener = vi.fn()
    const controller = new AnimationController({ duration: 100, onTick, curve: t => t * 0.9 })
    controller.addListener(listener)
    controller.forward()
    for (const time of [0, 50, 100]) frames.shift()!(time)
    expect(onTick).toHaveBeenCalledTimes(3)
    expect(listener.mock.calls).toEqual([[0], [0.45], [1]])
    expect(controller.isAnimating).toBe(false)
    expect(frames).toHaveLength(0)
    vi.unstubAllGlobals()
  })

  it('tracks isAnimating status', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())

    const controller = new AnimationController({ duration: 100 })

    expect(controller.isAnimating).toBe(false)
    controller.forward()
    expect(controller.isAnimating).toBe(true)
    controller.stop()
    expect(controller.isAnimating).toBe(false)

    vi.restoreAllMocks()
  })
})
