import { isImeCompositionKey } from '../core/keyboard_event'
import { runCleanupSteps } from '../core/disposable'
import type { FocusRegistration } from '../core/focus_manager'
import type { Offset } from '../core/render_object'
import type { GestureArenaMember } from '../gestures/gesture_arena'
import { isPrimaryPointerButton, type PointerEvent } from '../gestures/hit_test'
import { PendingPointerGesture } from '../gestures/pending_pointer_gesture'
import type { PointerType } from '../gestures/pointer_identity'

/** Hover and leave honor the pointer that owns the pending press. */
export class FieldHover {
  hovered = false

  constructor(
    private readonly gesture: PendingPointerGesture,
    private readonly hit: (position: Offset) => boolean,
    private readonly cancel: () => void,
    private readonly invalidate: () => void,
  ) {}

  move(event: PointerEvent): void {
    if (this.gesture.hasOwner && !this.gesture.owns(event)) return
    const hovered = this.hit(event.position)
    if (hovered === this.hovered) return
    this.hovered = hovered
    this.invalidate()
  }

  leave(event: PointerEvent): void {
    if (this.gesture.hasOwner && !this.gesture.owns(event)) return
    const hovered = this.hovered
    this.hovered = false
    this.cancel()
    if (hovered) this.invalidate()
  }
}

interface TriggerFieldActions {
  enabled: () => boolean
  hit: (position: Offset) => boolean
  hitClear: (position: Offset) => boolean
  focus: () => void
  toggle: () => void
  visible: () => boolean
  close: () => void
  clear: () => void
  invalidate: () => void
}

/** A popup trigger opens on press. Only clear waits for a matching release. */
export class TriggerFieldInteraction {
  private readonly gesture = new PendingPointerGesture()
  private disposed = false
  private pressed = false
  readonly hover: FieldHover

  constructor(private readonly field: TriggerFieldActions) {
    this.hover = new FieldHover(this.gesture, point => this.enabled && field.hit(point), () => this.cancel(), field.invalidate)
  }

  get action(): 'clear' | null { return this.pressed ? 'clear' : null }

  keyDown(event: KeyboardEvent): boolean {
    if (!this.enabled || event.defaultPrevented || isImeCompositionKey(event)) return false
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
      event.preventDefault()
      this.field.toggle()
      return true
    }
    if (event.key === 'Escape' && this.field.visible()) {
      event.preventDefault()
      this.field.close()
      return true
    }
    return false
  }

  down(event: PointerEvent, member: GestureArenaMember): void {
    if (this.ignore(event) || !isPrimaryPointerButton(event) || !this.enabled || !this.field.hit(event.position)) return
    if (this.field.hitClear(event.position)) {
      event.preventActivation?.()
      this.cancel()
      this.pressed = true
      this.gesture.begin(event, member, { captureOnAccept: false })
      this.field.invalidate()
      return
    }
    this.field.focus()
    if (this.enabled) this.field.toggle()
  }

  up(event: PointerEvent): void {
    if (!isPrimaryPointerButton(event) || this.ignore(event) || !this.pressed) return
    const clear = this.enabled && this.field.hitClear(event.position)
    this.gesture.resolveTerminal(
      clear ? 'accepted' : 'rejected',
      () => { this.pressed = false },
      this.field.invalidate,
      () => { if (clear) this.field.clear() },
    )
  }

  accept(id: number, type: PointerType): void {
    this.gesture.accept(id, type)
  }

  reject(id: number, type: PointerType): void {
    if (!this.gesture.reject(id, type)) return
    this.pressed = false
    this.field.invalidate()
  }

  cancel(): void {
    const pressed = this.pressed
    this.gesture.resolveTerminal('rejected', () => { this.pressed = false }, () => {
      if (pressed) this.field.invalidate()
    })
  }

  disableOrReadonly(registration: FocusRegistration, closeAndBlur: () => void): void {
    runCleanupSteps([
      () => {
        this.hover.hovered = false
        this.cancel()
      },
      closeAndBlur,
      () => registration.refresh(),
      this.field.invalidate,
    ])
  }

  dispose(...cleanup: Array<() => void>): void {
    this.disposed = true
    this.gesture.resolveTerminal('rejected', () => { this.pressed = false }, ...cleanup)
  }

  private get enabled(): boolean { return !this.disposed && this.field.enabled() }

  private ignore(event: PointerEvent): boolean {
    return this.gesture.hasOwner && !this.gesture.owns(event)
  }
}
