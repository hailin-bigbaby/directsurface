import { reportFrameworkInternalError } from './internal_error_reporter'
import type { Offset, RenderObject } from './render_object'
import type { HitTestResult, PointerEvent } from '../gestures/hit_test'

const cursorNames = [
  'default', 'pointer', 'text', 'wait', 'crosshair', 'move', 'grab', 'grabbing', 'not-allowed',
  'col-resize', 'row-resize', 'ew-resize', 'ns-resize', 'nwse-resize', 'nesw-resize',
] as const

export type MouseCursor = typeof cursorNames[number]

export function normalizeCursor(value: MouseCursor | undefined): MouseCursor | undefined {
  return value !== undefined && cursorNames.includes(value) ? value : undefined
}

interface CursorFrame {
  event: PointerEvent
  request?: string
  releasePath?: HitTestResult
  hit?: boolean
}

/** @internal One per output surface. A nested dispatch supersedes the outer sample. */
export class CursorController {
  private position?: Offset
  private target?: { cursorAt?(position: Offset): string | undefined }
  private applied?: string
  private frame?: CursorFrame
  private latest?: CursorFrame
  private lease?: { source: RenderObject; pointer: number; value: string }
  private dirty = false
  private targetDirty = false
  private pressed = false
  private refreshing = false

  constructor(
    private readonly write: (value: string) => void,
    private readonly hitTest: (position: Offset) => HitTestResult | undefined,
    private readonly overlayAt?: (position: Offset) => string | undefined,
  ) {}

  dispatch<T>(event: PointerEvent, route: (sample: PointerEvent) => T): T {
    const previous = this.frame
    const frame: CursorFrame = { event, request: undefined, hit: false }
    this.frame = frame
    const mouse = event.pointerType !== 'touch'
    if (mouse) {
      this.latest = frame
      this.position = event.position
      if (event.type === 'down') this.pressed = true
    }
    let success = false
    try {
      const result = route(event)
      success = true
      return result
    } finally {
      this.frame = previous
      if (mouse && this.latest === frame) {
        this.latest = undefined
        const ending = event.type === 'up' || event.type === 'cancel'
        if (!success || ending) {
          this.pressed = false
          if (this.lease?.pointer === event.pointerId) this.lease = undefined
          if (success) this.refresh(this.dirty ? undefined : frame.releasePath)
          else this.reset()
        } else if (frame.hit || frame.request || this.lease) {
          this.apply(this.lease?.value ?? frame.request ?? this.current())
        }
      }
    }
  }

  /** Reuse the activation hit only if callbacks leave the route and geometry intact. */
  rememberRelease(path: HitTestResult): void {
    if (this.frame && this.frame === this.latest && this.frame.event.type === 'up') {
      this.frame.releasePath = path
    }
  }

  /** A popup can appear under a stationary pointer before it receives a move. */
  preview(point: Offset, path: HitTestResult): string | undefined {
    if (this.lease) return this.lease.value
    if (!this.frame && !this.pressed) {
      this.position = point
      this.hit(path)
    }
    const entry = path.deepest
    const value = (entry?.cursorOwner ?? entry?.target)?.cursorAt?.(point)
    if (value !== undefined) this.applied = value
    return value
  }

  /** Only the routed path is relevant. Never walk through a child to a clickable parent. */
  hit(path: HitTestResult | undefined): void {
    if (this.frame && this.frame !== this.latest) return
    const entry = path?.deepest
    this.target = entry?.cursorOwner ?? entry?.target
    if (path && this.frame) this.frame.request = undefined
    this.dirty = false
    this.targetDirty = false
    if (this.frame) this.frame.hit = true
  }

  /** Compatibility for controls that still issue an imperative cursor request. */
  request(value: string): void {
    const frame = this.frame
    if (frame) {
      if (frame !== this.latest) return
      if (value && value !== 'default') frame.request = value
      else if (!frame.hit && !frame.request) frame.request = 'default'
    } else if (!this.lease) {
      if (value && value !== 'default') this.apply(value)
      else this.refresh()
    }
  }

  hold(source: RenderObject, value: string): () => void {
    const frame = this.frame
    if (!frame || frame !== this.latest) return () => {}
    const token = { source, pointer: frame.event.pointerId, value }
    this.lease = token
    return () => {
      if (this.lease !== token) return
      this.lease = undefined
      if (!this.frame) this.refresh()
    }
  }

  invalidate(target: RenderObject): void {
    if (this.target !== target || this.frame || this.lease) return
    if (this.dirty) this.refresh()
    else this.apply(this.current())
  }

  detach(target: RenderObject): void {
    if (this.lease?.source === target) {
      this.lease = undefined
      this.pressed = false
    }
    if (this.target === target) this.target = undefined
    this.geometryChanged()
  }

  geometryChanged(): boolean {
    if (!this.position) return false
    this.dirty = true
    return true
  }

  /** Recheck configured hints after a control repaints its own disabled state. */
  targetChanged(node: RenderObject): void {
    if (this.target === node && !this.frame && node.cursor !== undefined) this.targetDirty = true
  }

  afterLayout(): void {
    if (this.pressed || this.frame || this.lease) return
    if (this.dirty) this.refresh()
    else if (this.targetDirty) {
      this.targetDirty = false
      this.apply(this.current())
    }
  }

  refresh(releasePath?: HitTestResult): void {
    const point = this.position
    if (this.lease || this.frame || this.refreshing) return
    if (!point) {
      if (this.applied) this.apply('default')
      return
    }
    this.refreshing = true
    try {
      const overlay = this.overlayAt?.(point)
      const path = overlay === undefined ? releasePath ?? this.hitTest(point) : undefined
      if (point !== this.position || this.lease) return
      this.hit(path)
      this.apply(overlay ?? this.current())
    } catch (error) {
      // Only supplementary feedback is optional. Route and activation errors still propagate.
      this.fail('query', error)
    } finally {
      this.refreshing = false
    }
  }

  reset(keepPosition = false): void {
    this.latest = undefined
    this.lease = undefined
    this.pressed = false
    this.targetDirty = false
    this.dirty = keepPosition && !!this.position
    this.target = undefined
    if (!keepPosition) this.position = undefined
    this.apply('default')
  }

  private current(): string {
    try {
      return (this.position && this.target?.cursorAt?.(this.position)) || 'default'
    } catch (error) {
      this.fail('target', error)
      return 'default'
    }
  }

  private apply(value: string): void {
    if (value === this.applied) return
    try {
      this.write(value)
      this.applied = value
    } catch (error) {
      this.applied = undefined
      this.fail('write', error, value !== 'default')
    }
  }

  private fail(scope: string, error: unknown, restore = true): void {
    this.lease = undefined
    this.dirty = false
    this.target = undefined
    reportFrameworkInternalError('cursor.' + scope, error)
    if (restore) this.apply('default')
  }
}
