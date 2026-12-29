import type { HitTestTarget, WheelPointerEvent } from './hit_test'
import type { RenderObject } from '../core/render_object'
import { resolveThemeMotion } from '../theme/theme'

export interface ScrollPolicy {
  readonly axisLock?: 'auto' | 'none' | 'x' | 'y'
  readonly behavior?: 'auto' | 'instant'
}

export interface ScrollTarget {
  readonly scrollPolicy?: ScrollPolicy
  applyScroll(delta: WheelPointerEvent): boolean
}

export type WheelTarget = Pick<HitTestTarget, 'onWheel' | 'applyScroll' | 'scrollPolicy' | 'smoothWheel'> &
  Partial<Pick<RenderObject, 'owner' | 'isAnimationVisible'>>
type Overlay = Pick<import('../core/popup_manager').PopupContext, 'animationClock' | 'theme' | 'hostHidden'> & {
  isCurrent(): boolean
  invalidate(): void
}

// Keep the old direct-call contract for unmarked integer wheel steps.
export function scrollPixels(e: WheelPointerEvent, step: number, policy?: ScrollPolicy): WheelPointerEvent {
  if (e.scrollInput === 'resolved') return e
  let x = e.deltaX, y = e.deltaY
  if (!Number.isFinite(x) || !Number.isFinite(y)) x = y = 0
  if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
    x = Math.abs(y) > Math.abs(x) ? y : x
    y = 0
  }
  const lock = policy?.axisLock ?? 'auto'
  if (lock === 'x') y = 0
  else if (lock === 'y') x = 0
  else if (lock === 'auto') {
    if (Math.abs(y) >= 2 * Math.abs(x)) x = 0
    else if (Math.abs(x) >= 2 * Math.abs(y)) y = 0
  }
  if (step > 0 && !e.scrollInput && Number.isInteger(e.deltaX) && Number.isInteger(e.deltaY)) {
    x = Math.sign(x) * step
    y = Math.sign(y) * step
  }
  return { ...e, deltaX: x, deltaY: y, scrollInput: 'resolved' }
}

export function webWheelDelta(e: WheelEvent, width: number, height: number) {
  const mode = e.deltaMode
  const deltaX = e.deltaX * (mode === 1 ? 16 : mode === 2 ? width : 1)
  const deltaY = e.deltaY * (mode === 1 ? 16 : mode === 2 ? height : 1)
  const amount = Math.abs(deltaX || deltaY)
  const stepped = mode === 1 || (mode === 0 && !(deltaX && deltaY) && (amount === 100 || amount === 120))
  return { deltaX, deltaY, scrollInput: stepped ? 'step' as const : 'pixel' as const }
}

/** One gesture per dispatcher. System momentum samples are applied directly. */
export class WheelScroll {
  private last = -Infinity
  private turn = 0
  private generation = 0
  private shift = false
  private axis: 'x' | 'y' | undefined
  private target?: WeakRef<WheelTarget>
  private stop?: () => void
  private remainingX = 0
  private remainingY = 0

  cancel() {
    this.generation++
    this.stop?.()
    this.stop = undefined
    this.remainingX = this.remainingY = 0
    this.turn = 0
    this.axis = this.target = undefined
    this.last = -Infinity
  }

  route(target: WheelTarget, event: WheelPointerEvent, overlay?: Overlay): boolean {
    if (!target.onWheel && !target.applyScroll) return false
    if (event.scrollInput && event.scrollInput !== 'resolved' && !event.ctrlKey && !event.metaKey &&
        (target.applyScroll || target.smoothWheel)) {
      return this.dispatch(target, event, undefined, overlay) !== false
    }
    const generation = this.generation
    const consumed = target.onWheel ? target.onWheel(event) !== false :
      target.applyScroll!(event.scrollInput ? scrollPixels(event, 0, target.scrollPolicy) : event)
    if (consumed && generation === this.generation) {
      this.cancel()
      overlay?.invalidate()
    }
    return consumed
  }

  dispatch(target: WheelTarget, event: WheelPointerEvent, now = event.timeStamp ?? performance.now(), overlay?: Overlay) {
    // A nested control may decline the event. Keep the parent's pending
    // distance and axis until a different target actually consumes it.
    const continuing = this.target?.deref() === target && now >= this.last &&
      now - this.last <= 140 && this.shift === !!event.shiftKey
    const generation = ++this.generation
    const sample = scrollPixels(event, 1, target.scrollPolicy)
    let { deltaX: x, deltaY: y } = sample
    // Windows may send the two axes separately. Require a sustained turn
    // before admitting isolated small orthogonal samples in the same burst.
    if (continuing && this.axis && (target.scrollPolicy?.axisLock ?? 'auto') === 'auto') {
      const main = this.axis === 'y' ? y : x
      const cross = this.axis === 'y' ? x : y
      this.turn = main ? 0 : this.turn + cross
      if (main && Math.abs(cross) < .75 * Math.abs(main)) {
        if (this.axis === 'y') x = 0
        else y = 0
      } else if (!main && Math.abs(cross) < 6 && Math.abs(this.turn) < 8) return true
    }
    if (!x && !y) return false
    const owner = target.owner
    const clock = owner?.animationClock ?? overlay?.animationClock
    const theme = owner?.theme ?? overlay?.theme
    const duration = event.scrollInput === 'step' && theme && target.scrollPolicy?.behavior !== 'instant'
      ? Math.min(100, resolveThemeMotion(theme).fastDuration) : 0
    const animate = clock && duration > 0 && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const immediate = animate ? { ...sample, deltaX: x / 4, deltaY: y / 4 }
      : x === sample.deltaX && y === sample.deltaY ? sample : { ...sample, deltaX: x, deltaY: y }
    const consumed = target.onWheel ? target.onWheel(immediate) : target.applyScroll!(immediate)
    if (this.generation !== generation || consumed === false) return consumed
    overlay?.invalidate()
    if (target.owner !== owner || (overlay && !overlay.isCurrent())) { this.cancel(); return consumed }
    this.stop?.()
    this.stop = undefined
    if (!continuing || !animate) this.remainingX = this.remainingY = 0
    if (!continuing) this.target = new WeakRef(target)
    this.last = now
    this.shift = !!event.shiftKey
    this.turn = 0
    this.axis = x && y ? undefined : x ? 'x' : 'y'
    if (!clock || !animate) return consumed
    const dx = this.remainingX = (x * this.remainingX > 0 ? this.remainingX : 0) + x * .75
    const dy = this.remainingY = (y * this.remainingY > 0 ? this.remainingY : 0) + y * .75
    this.stop = clock.subscribe(elapsed => {
      if (target.owner !== owner || (owner && (clock !== owner.animationClock || target.isAnimationVisible === false)) ||
          (overlay && (overlay.hostHidden || !overlay.isCurrent()))) { this.cancel(); return }
      const tail = Math.pow(Math.max(0, 1 - (elapsed + 12) / duration), 2)
      const deltaX = this.remainingX - dx * tail, deltaY = this.remainingY - dy * tail
      this.remainingX = dx * tail
      this.remainingY = dy * tail
      if (!tail) this.cancel()
      const delta = { ...sample, deltaX, deltaY }
      // Only old smoothWheel implementations lack a separate position sink.
      const moved = target.applyScroll ? target.applyScroll(delta) : target.onWheel!(delta)
      if (moved === false && generation === this.generation) this.cancel()
      else if (overlay?.isCurrent()) overlay.invalidate()
    })
    return consumed
  }
}

/** Lightweight position sink for vertical popup lists without a render tree. */
export class VerticalScrollTarget implements ScrollTarget {
  private limit = 0

  constructor(private readonly read: () => number, private readonly write: (offset: number) => void) {}

  withLimit(maximum: number): this {
    this.limit = Math.max(0, maximum)
    return this
  }

  applyScroll(event: WheelPointerEvent): boolean {
    if (!Number.isFinite(event.deltaY) || !event.deltaY) return false
    const before = this.read()
    const next = Math.max(0, Math.min(this.limit, before + event.deltaY))
    if (next === before) return false
    this.write(next)
    return true
  }
}

/** Row-indexed popups cannot draw partial rows. Retain fractional input. */
export class WheelRows {
  private remainder = 0
  private time = -Infinity
  take(event: WheelPointerEvent, height: number, legacy: number, now = event.timeStamp ?? performance.now()): number {
    if (!event.scrollInput || !(height > 0)) return legacy
    const delta = scrollPixels(event, height).deltaY
    if (now - this.time > 140 || now < this.time || delta * this.remainder < 0) this.remainder = 0
    this.time = now
    this.remainder += delta / height
    const rows = Math.trunc(this.remainder)
    this.remainder -= rows
    return rows
  }
}
