import { RenderBox } from './render_box'
import type { PointerEvent, WheelPointerEvent } from '../gestures/hit_test'
import { scrollPixels, type ScrollPolicy, type ScrollTarget } from '../gestures/wheel_scroll'

/** Continuous scrolling. Hosts own gesture state; the control owns its geometry. */
export abstract class RenderScrollBox extends RenderBox implements ScrollTarget {
  declare readonly scrollPolicy?: ScrollPolicy

  // Retain coordinates only, never a dispatch path or capture callbacks.
  protected scrollHoverPosition?: PointerEvent['position']

  protected trackScrollHover(event: PointerEvent): void {
    if (event.pointerType === 'touch' || event.buttons) {
      this.scrollHoverPosition = undefined
      return
    }
    const point = this.scrollHoverPosition ??= { x: 0, y: 0 }
    point.x = event.position.x
    point.y = event.position.y
  }

  protected clearScrollHover(): void {
    this.scrollHoverPosition = undefined
  }

  protected override onVisibilityChanged(visible: boolean): void {
    if (!visible) this.clearScrollHover()
  }

  override detach(): void {
    this.clearScrollHover()
    super.detach()
  }

  /** Preserves unmarked, integer onWheel calls from older applications. */
  protected legacyWheelStep(_event: WheelPointerEvent): number { return 60 }

  /** Override only for work which should happen once per physical input. */
  onWheel(event: WheelPointerEvent): boolean {
    if (!this.hitTest(event.position)) return false
    return this.scrollByWheel(event)
  }

  protected scrollByWheel(event: WheelPointerEvent): boolean {
    if (event.scrollInput === 'resolved') return this.applyScroll(event)
    const step = this.legacyWheelStep(event)
    // Legacy pixel callers supply intentional two-axis coordinates.
    if (!event.scrollInput && step === 0) return this.applyScroll(event)
    return this.applyScroll(scrollPixels(event, step, this.scrollPolicy))
  }

  /** Apply a logical delta, including animation frames. Return false to bubble. */
  abstract applyScroll(delta: WheelPointerEvent): boolean
}
