import { WheelRows } from '../gestures/wheel_scroll'
import type { WheelPointerEvent } from '../gestures/hit_test'
import type { Offset } from '../core/render_object'
import { ScrollbarAxisController } from '../gestures/scrollbar_interaction_controller'
import type { ScrollbarGeometry } from '../rendering/scrollbar'
import { clampScrollOffset } from '../virtualization/fixed_virtual_range'

/** Offsets and extents here are row counts, including any special rows. */
export class OptionRowScroll {
  readonly axis = new ScrollbarAxisController('vertical')
  offset = 0

  constructor(
    private readonly count: () => number,
    private readonly visible: () => number,
    private readonly invalidate: () => void,
  ) {}

  max(): number {
    return clampScrollOffset(Infinity, Math.max(1, this.visible()), this.count())
  }

  set(next: number): void {
    const offset = clampScrollOffset(next, Math.max(1, this.visible()), this.count())
    if (offset === this.offset) return
    this.offset = offset
    this.invalidate()
  }

  reveal(row: number): void {
    if (row < 0) return
    const rows = Math.max(1, this.visible())
    const next = Math.max(row - rows + 1, Math.min(this.offset, row))
    this.offset = clampScrollOffset(next, rows, this.count())
  }

  private readonly wheelRows = new WheelRows()

  wheel(event: WheelPointerEvent, height: number): void {
    const delta = event.deltaY
    this.set(this.offset + this.wheelRows.take(event, height, Math.sign(delta) * (Math.abs(delta) < 8 ? 1 : 3)))
  }

  endDrag(point?: Offset, geometry?: ScrollbarGeometry): void {
    const pointer = this.axis.activePointerKey
    const changed = point && geometry
      ? this.axis.endPointer(point, geometry, pointer).stateChanged
      : this.axis.cancelPointer(pointer)
    if (changed) this.invalidate()
  }
}
