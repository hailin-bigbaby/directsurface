import type { TreeStyleTokens } from '../theme/component_styles'
import type { AnimationClock } from '../animation/animation_clock'
import { AnimationController } from '../animation/animation_controller'
import { Curves } from '../animation/curves'
import { withCanvasState } from '../rendering/canvas_state'
import type { PaintContext } from '../rendering/paint_context'
import { paintTreeExpander, type DrawList } from '../rendering/draw_list'
import { surfaceFinish } from '../rendering/surface_material'
import { deriveComponentPolicy, type ResolvedComponentPolicy } from '../theme/component_policy'
import { lerpColor, rgba, type Color, type ResolvedTheme } from '../theme/theme'

// At most two clocks per tree, independent of the number of virtual rows.
export class TreeMotion {
  private arrow?: AnimationController
  private hover?: AnimationController
  private arrowKey?: string
  private hoverKey?: string

  constructor(private readonly repaint: () => void, private readonly clock: () => AnimationClock | undefined) {}

  private start(theme: ResolvedTheme, current?: AnimationController): AnimationController | undefined {
    const clock = this.clock()
    if (!deriveComponentPolicy(theme).transitionMs || (!clock && typeof requestAnimationFrame !== 'function')) {
      current?.dispose()
      return
    }
    const animation = current ?? new AnimationController({ clock, curve: Curves.easeOut })
    if (!current) animation.addListener(this.repaint)
    animation.duration = deriveComponentPolicy(theme).transitionMs
    animation.resetValue(0)
    animation.forward()
    return animation
  }

  expand(key: string, theme: ResolvedTheme): void {
    this.arrowKey = key
    this.arrow = this.start(theme, this.arrow)
  }

  enter(key: string, theme: ResolvedTheme): void {
    this.hoverKey = key
    this.hover = this.start(theme, this.hover)
  }

  hoverAmount(key: string): number {
    return this.hoverKey === key ? this.hover?.value ?? 1 : 1
  }

  expander(context: PaintContext, dl: DrawList, key: string, x: number, y: number,
    expanded: boolean, size: number, color: Color): void {
    const progress = key === this.arrowKey ? this.arrow?.value ?? 1 : 1
    const ctx = context.ctx
    if (progress >= 1 || !deriveComponentPolicy(context.theme).transitionMs ||
        typeof ctx.rotate !== 'function' || typeof ctx.translate !== 'function') {
      paintTreeExpander(dl, x, y, expanded, size, color)
      return
    }
    withCanvasState(ctx, () => {
      ctx.translate(x, y)
      ctx.rotate((expanded ? progress : 1 - progress) * Math.PI / 2)
      paintTreeExpander(dl, 0, 0, false, size, color)
    })
  }

  dispose(): void {
    this.arrow?.dispose()
    this.hover?.dispose()
    this.arrow = this.hover = undefined
    this.arrowKey = this.hoverKey = undefined
  }
}

/** One set of positions for both pointer hit testing and painting. */
export function treeNodeSlots(baseX: number, y: number, height: number, indent: number,
  checkSize: number, checkGap: number, checkFirst: boolean, checkable = true) {
  const size = Math.max(0, Math.min(checkSize, height - 6))
  const checkWidth = size ? size + checkGap : 0
  const checkX = checkFirst ? baseX : baseX + indent
  const arrowLeft = checkFirst ? baseX + checkWidth : baseX
  return {
    arrowX: arrowLeft + indent / 2,
    arrowLeft,
    checkboxRect: size && checkable ? { x: checkX, y: y + (height - size) / 2, w: size, h: size } : null,
    iconX: baseX + indent + checkWidth,
  }
}

export function treeSelectionBounds(x: number, y: number, width: number, height: number, start: number,
  style: ResolvedComponentPolicy['tree'], rounded?: boolean) {
  const extent = rounded === false ? 'row' : rounded && style.extent === 'row' ? 'inset' : style.extent
  const inset = extent === 'row' ? 0 : style.inset
  const dy = extent === 'row' ? 0 : 1
  const left = extent === 'content' ? Math.max(x + inset, start) : x + inset
  return { left, top: y + dy, width: Math.max(0, x + width - left - inset), height: Math.max(0, height - 2 * dy),
    radius: extent === 'row' ? 0 : style.radius }
}

export function paintTreeHierarchy(dl: DrawList, flat: { depth: number; isLast?: boolean; continuations?: readonly boolean[]; expanded: boolean; hasChildren: boolean },
  rowY: number, height: number, indent: number, nodeAxisX: number,
  style: TreeStyleTokens, lineStyle: ResolvedComponentPolicy['tree']['lines']): void {
  const centerY = rowY + height / 2
  if (lineStyle === 'none') return
  const firstX = nodeAxisX - flat.depth * indent
  if (lineStyle === 'guide') {
    paintTreeGuides(dl, firstX, rowY, height,
      flat.depth, indent, style.levelLine)
    return
  }
  const branchX = (level: number): number =>
    firstX + level * indent
  if (flat.depth <= 0 && (!flat.hasChildren || !flat.expanded)) return
  const color = style.levelLine
  const lineWidth = style.branchWidth

  for (let level = 0; level < flat.depth - 1; level += 1) {
    if (!flat.continuations?.[level + 1]) continue
    const x = branchX(level)
    dl.line(x, rowY, x, rowY + height, color, lineWidth)
  }

  if (flat.depth > 0) {
    const parentX = branchX(flat.depth - 1)
    const verticalEndY = flat.isLast ? centerY : rowY + height
    const arrowClearance = flat.hasChildren ? style.fontSize * 0.5 + 3 : 2
    const horizontalEndX = Math.max(parentX, nodeAxisX - arrowClearance)
    dl.line(parentX, rowY, parentX, verticalEndY, color, lineWidth)
    dl.line(parentX, centerY, horizontalEndX, centerY, color, lineWidth)
  }

  if (flat.hasChildren && flat.expanded) {
    const arrowBottomY = centerY + style.fontSize * 0.25
    dl.line(nodeAxisX, arrowBottomY, nodeAxisX, rowY + height, color, lineWidth)
  }
}

function paintTreeGuides(dl: DrawList, firstX: number, y: number, height: number,
  depth: number, indent: number, color: Color): void {
  if (!depth) return
  const ink = { ...color, a: color.a * 0.36 }
  for (let level = 0; level < depth; level++) {
    const x = firstX + level * indent
    dl.line(x, y, x, y + height, ink)
  }
}

export function paintTreeFolder(dl: DrawList, theme: ResolvedTheme, x: number, cy: number, size: number): void {
  const y = cy - size * 0.38
  const edge = lerpColor(theme.accentPrimary, theme.textAccent, 0.3)
  const front = lerpColor(edge, rgba(255, 255, 255), 0.29)
  dl.fillRect(x, y, size * 0.48, size * 0.42, edge, 2)
  dl.fillAndStrokeRect(x, y + size * 0.16, size, size * 0.64, front, edge, 1, 2,
    surfaceFinish(theme, 'selection'))
}
