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
          if (success) this.refresh()
          else this.reset()
        } else if (frame.hit || frame.request || this.lease) {
          this.apply(this.lease?.value ?? frame.request ?? this.current())
        }
      }
    }
  }

  /** Only the routed path is relevant. Never walk through a child to a clickable parent. */
  hit(path: HitTestResult | undefined): void {
    if (this.frame && this.frame !== this.latest) return
    const entry = path?.deepest
    this.target = entry?.cursorOwner ?? entry?.target
    if (path && this.frame) this.frame.request = undefined
    this.dirty = false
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

  afterLayout(): void {
    if (this.dirty && !this.pressed && !this.frame) this.refresh()
  }

  refresh(): void {
    const point = this.position
    if (this.lease || this.frame || this.refreshing) return
    if (!point) {
      if (this.applied) this.apply('default')
      return
    }
    this.refreshing = true
    try {
      const overlay = this.overlayAt?.(point)
      const path = overlay === undefined ? this.hitTest(point) : undefined
      if (point !== this.position || this.lease) return
      this.hit(path)
      this.apply(overlay ?? this.current())
    } finally {
      this.refreshing = false
    }
  }

  reset(keepPosition = false): void {
    this.latest = undefined
    this.lease = undefined
    this.pressed = false
    this.dirty = keepPosition && !!this.position
    this.target = undefined
    if (!keepPosition) this.position = undefined
    this.apply('default')
  }

  private current(): string {
    return (this.position && this.target?.cursorAt?.(this.position)) || 'default'
  }

  private apply(value: string): void {
    if (value === this.applied) return
    this.write(value)
    this.applied = value
  }
}
