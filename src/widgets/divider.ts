import { RenderBox } from '../layout/render_box'
import type { PaintContext } from '../rendering/paint_context'
import type { BoxConstraints, LayoutContext, Offset } from '../core/render_object'
import { DrawList } from '../rendering/draw_list'
import { deriveDividerStyle } from '../theme/component_styles'
import { RenderObject, constrainSize } from '../core/render_object'

export type DividerAxis = 'horizontal' | 'vertical'

function dimension(value: number | undefined, fallback: number): number {
  const n = value ?? fallback
  return Number.isFinite(n) ? Math.max(0, n) : 0
}

export class RenderDivider extends RenderBox {
  static override debugTypeName = 'RenderDivider'
  axis: DividerAxis
  extent?: number
  thickness?: number
  inset?: number

  constructor(options?: {
    axis?: DividerAxis
    extent?: number
    thickness?: number
    inset?: number
  }) {
    super()
    this.axis = options?.axis ?? 'horizontal'
    this.extent = options?.extent
    this.thickness = options?.thickness
    this.inset = options?.inset
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const style = deriveDividerStyle(context.theme)
    const horizontal = this.axis === 'horizontal'
    const length = dimension(this.extent, horizontal ? constraints.maxWidth : constraints.maxHeight)
    const breadth = style.inset * 2 + dimension(this.thickness, style.thickness)
    this.size = constrainSize(constraints, horizontal
      ? { width: length, height: breadth }
      : { width: breadth, height: length })
  }

  performPaint(context: PaintContext, offset: Offset): void {
    const style = deriveDividerStyle(context.theme)
    const thickness = dimension(this.thickness, style.thickness)
    const inset = dimension(this.inset, style.inset)
    const dx = this.axis === 'horizontal' ? inset : 0
    const dy = this.axis === 'vertical' ? inset : 0
    const w = this.size.width - 2 * dx, h = this.size.height - 2 * dy
    if (w <= 0 || h <= 0 || !thickness) return
    new DrawList(context).boundary(offset.x + dx, offset.y + dy, w, h, this.axis, style.color, thickness)
  }
}
