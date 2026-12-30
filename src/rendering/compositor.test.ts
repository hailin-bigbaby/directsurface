import { afterEach, describe, expect, it, vi } from 'vitest'
import { Compositor } from './compositor'

class TestOffscreenCanvas {
  width: number
  height: number
  readonly ctx = {
    clearRect: vi.fn(),
    setTransform: vi.fn(),
  }

  constructor(width: number, height: number) {
    this.width = width
    this.height = height
  }

  getContext(): CanvasRenderingContext2D {
    return this.ctx as unknown as CanvasRenderingContext2D
  }
}

function screenContext(): CanvasRenderingContext2D {
  return {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
  } as unknown as CanvasRenderingContext2D
}

afterEach(() => vi.unstubAllGlobals())

describe('Partial repaint boundaries', () => {
  it('discards a failed target state stack without resetting unrelated layers', () => {
    const reset: TestOffscreenCanvas[] = []
    const created: TestOffscreenCanvas[] = []
    class TrackedCanvas extends TestOffscreenCanvas {
      constructor(width: number, height: number) {
        super(width, height)
        created.push(this)
        Object.defineProperty(this, 'width', { set: (next: number) => {
          expect(next).toBe(width)
          reset.push(this)
        } })
      }
    }
    vi.stubGlobal('OffscreenCanvas', TrackedCanvas)
    const canvas = document.createElement('canvas')
    ;(canvas as any).getContext = () => screenContext()
    const compositor = new Compositor(canvas, 1.5)
    const before = compositor.getContext('main').ctx
    compositor.resetLayer('main')
    expect(reset).toEqual([created[compositor.getLayerOrder().indexOf('main')]])
    expect(compositor.getContext('main').ctx).toBe(before)
    expect(before.setTransform).toHaveBeenLastCalledWith(1.5, 0, 0, 1.5, 0, 0)
  })

  it('registers and unregisters runtime layers', () => {
    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas)
    const canvas = document.createElement('canvas')
    ;(canvas as any).getContext = vi.fn(() => screenContext())
    const compositor = new Compositor(canvas)

    compositor.registerLayer('popup')

    expect(compositor.getLayerOrder()).toEqual(['background', 'main', 'transient', 'overlay', 'tooltip', 'popup'])

    compositor.unregisterLayer('popup')

    expect(compositor.getLayerOrder()).toEqual(['background', 'main', 'transient', 'overlay', 'tooltip'])
  })

  it('keeps dynamic layers across resize', () => {
    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas)
    const canvas = document.createElement('canvas')
    ;(canvas as any).getContext = vi.fn(() => screenContext())
    const compositor = new Compositor(canvas)

    compositor.registerLayer('popup')
    compositor.resize(320, 240)
    const ctx = compositor.getContext('popup').ctx as unknown as ReturnType<TestOffscreenCanvas['getContext']>

    expect(compositor.getLayerOrder()).toContain('popup')
    expect(ctx).toBeTruthy()
  })

  it('keeps logical coordinates while resizing backing stores by dpr', () => {
    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas)
    const canvas = document.createElement('canvas')
    ;(canvas as any).getContext = vi.fn(() => screenContext())
    const compositor = new Compositor(canvas)

    compositor.registerLayer('popup')
    compositor.resize(320, 240, 2)
    compositor.getContext('popup')

    const popupLayer = (compositor as any).layers.get('popup') as TestOffscreenCanvas

    expect(canvas.width).toBe(640)
    expect(canvas.height).toBe(480)
    expect(popupLayer.width).toBe(640)
    expect(popupLayer.height).toBe(480)
    expect(popupLayer.ctx.setTransform).toHaveBeenCalledWith(2, 0, 0, 2, 0, 0)
  })

  it('falls back to document canvas layers when OffscreenCanvas is unavailable', () => {
    vi.stubGlobal('OffscreenCanvas', undefined)
    const canvas = document.createElement('canvas')
    ;(canvas as any).getContext = vi.fn(() => screenContext())
    const createElement = document.createElement.bind(document)
    vi.spyOn(document, 'createElement').mockImplementation(tagName => {
      const element = createElement(tagName)
      if (tagName === 'canvas') {
        ;(element as any).getContext = vi.fn(() => screenContext())
      }
      return element
    })

    const compositor = new Compositor(canvas)
    compositor.resize(320, 240, 2)
    const layers = [...(compositor as any).layers.values()] as HTMLCanvasElement[]

    expect(layers).toHaveLength(compositor.getLayerOrder().length)
    expect(layers.every(layer => layer instanceof HTMLCanvasElement)).toBe(true)
    expect(layers.every(layer => layer.width === 640 && layer.height === 480)).toBe(true)
    expect(compositor.getContext('main').ctx).toBeTruthy()
  })

  it('skips screen composite work when no layer is dirty', () => {
    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas)
    const canvas = document.createElement('canvas')
    const screen = screenContext()
    ;(canvas as any).getContext = vi.fn(() => screen)
    const compositor = new Compositor(canvas)

    compositor.composite()
    vi.clearAllMocks()

    compositor.composite()

    expect(screen.clearRect).not.toHaveBeenCalled()
    expect(screen.drawImage).not.toHaveBeenCalled()
  })

  it('composites only the union dirty rect when layers report partial damage', () => {
    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas)
    const canvas = document.createElement('canvas')
    const screen = screenContext()
    ;(canvas as any).getContext = vi.fn(() => screen)
    const compositor = new Compositor(canvas)

    compositor.composite()
    vi.clearAllMocks()

    compositor.markDirtyRect('main', { x: 10, y: 6, width: 20, height: 12 })
    compositor.composite()

    expect(screen.clearRect).toHaveBeenCalledWith(10, 6, 20, 12)
    expect(screen.rect).toHaveBeenCalledWith(10, 6, 20, 12)
    expect(screen.drawImage).toHaveBeenCalledTimes(compositor.getLayerOrder().length)
  })
  it.each([1, 1.25, 1.5, 2, 3])('keeps damage alignment idempotent at DPR %s', dpr => {
    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas)
    const canvas = document.createElement('canvas')
    ;(canvas as any).getContext = vi.fn(() => screenContext())
    const compositor = new Compositor(canvas)
    compositor.resize(100, 100, dpr)
    const aligned = compositor.getPaintRect({ x: 0.3, y: 2.1, width: 8.2, height: 6.3 })
    expect(aligned.x).toBeLessThanOrEqual(0.3)
    expect(aligned.y).toBeLessThanOrEqual(2.1)
    expect(aligned.x + aligned.width).toBeGreaterThanOrEqual(8.5)
    expect(aligned.y + aligned.height).toBeGreaterThanOrEqual(8.4 - 1e-10)
    expect(compositor.getPaintRect(aligned)).toEqual(aligned)
    compositor.clearLayer('main', aligned)
    expect(compositor.getContext('main').ctx.clearRect).toHaveBeenLastCalledWith(aligned.x, aligned.y, aligned.width, aligned.height)
  })

  it('clamps offscreen damage and skips empty rectangles', () => {
    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas)
    const canvas = document.createElement('canvas')
    ;(canvas as any).getContext = vi.fn(() => screenContext())
    const compositor = new Compositor(canvas)
    compositor.resize(100, 80, 2)
    expect(compositor.getPaintRect({ x: -20, y: -10, width: 200, height: 100 }))
      .toEqual({ x: 0, y: 0, width: 100, height: 80 })
    expect(compositor.getPaintRect({ x: 0.2, y: 0.2, width: 0, height: 10 }).width).toBe(0)
  })


  it('clears the complete backing store and normalizes invalid damage', () => {
    vi.stubGlobal('OffscreenCanvas', TestOffscreenCanvas)
    const canvas = document.createElement('canvas')
    ;(canvas as any).getContext = vi.fn(() => screenContext())
    const compositor = new Compositor(canvas)
    compositor.resize(101, 81, 1.25)
    const full = compositor.getPaintRect()
    expect(full.width * 1.25).toBe(canvas.width)
    expect(full.height * 1.25).toBe(canvas.height)
    expect(compositor.getPaintRect({ x: NaN, y: 0, width: 10, height: 10 })).toEqual(full)
    compositor.clearLayer('main')
    expect(compositor.getContext('main').ctx.clearRect).toHaveBeenLastCalledWith(0, 0, full.width, full.height)
    compositor.composite()
    compositor.markDirtyRect('main', { x: -100, y: -100, width: 10, height: 10 })
    expect(compositor.isDirty('main')).toBe(false)
  })
})
