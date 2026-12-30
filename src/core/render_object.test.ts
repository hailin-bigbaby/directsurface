import { describe, expect, it, vi } from 'vitest'
import { PaintContext } from '../rendering/paint_context'
import {
  PipelineOwner,
  RenderObject,
  type BoxConstraints,
  type LayoutContext,
  type Offset,
  type RenderLifecycleAware,
  type RenderLoadedContext,
} from './render_object'
import { RenderStackPanel } from '../layout/render_flex'
import { RenderText } from '../widgets/basic'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { rgba, type ResolvedTheme } from '../theme/theme'
import { RenderSlider } from '../widgets/slider'
import { RenderProgressBar } from '../widgets/progress_bar'
import { RenderSplitter } from '../widgets/splitter'
import { RenderScrollViewer } from '../widgets/scroll_view'
import { RenderDataGrid, type GridColumnDef } from '../widgets/grid_view'
import { RenderDatePicker } from '../widgets/date_picker'
import { RenderTabs } from '../widgets/tabs'
import { RenderTable } from '../widgets/table'
import { RenderTreeView } from '../widgets/tree'
import { RenderWindow } from '../widgets/window'
import { PopupManager } from './popup_manager'
import { FocusManager } from './focus_manager'
import { RenderBorder } from '../widgets/border'
import { RenderCanvas } from '../layout/render_anchor'
import { RenderClip } from '../layout/render_box'

const constraints: BoxConstraints = {
  minWidth: 0,
  maxWidth: 100,
  minHeight: 0,
  maxHeight: 50,
}

function createPaintContext(): PaintContext {
  const gradient = { addColorStop: vi.fn() }
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 10 })),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    createLinearGradient: vi.fn(() => gradient),
  } as unknown as CanvasRenderingContext2D
  return new PaintContext(ctx)
}

interface GridRowData {
  id: number
  name: string
}

class TestNode extends RenderObject {
  children: TestNode[] = []
  layoutCalls = 0
  paintCalls = 0
  lastConstraints?: BoxConstraints

  addChild(child: TestNode): void {
    child.parent = this
    this.children.push(child)
  }

  triggerPaint(): void {
    this.requestPaint()
  }

  triggerLayout(): void {
    this.requestLayout()
  }

  performLayout(input: BoxConstraints, _context?: LayoutContext): void {
    this.layoutCalls++
    this.lastConstraints = { ...input }
    this.size = { width: input.maxWidth, height: input.maxHeight }
    for (const child of this.children) child.layout(input)
  }

  performPaint(_context: PaintContext, _offset: Offset): void {
    this.paintCalls++
  }

  visitChildren(visitor: (child: RenderObject) => void): void {
    for (const child of this.children) visitor(child)
  }
}

class ContextTrackingNode extends TestNode {
  lastPass?: LayoutContext['pass']

  override performLayout(input: BoxConstraints, context: LayoutContext): void {
    this.lastPass = context.pass
    super.performLayout(input)
  }
}

class LoadedTestNode extends TestNode implements RenderLifecycleAware {
  readonly loadedContexts: RenderLoadedContext[] = []

  onLoaded(context: RenderLoadedContext): void {
    this.loadedContexts.push(context)
  }
}

class DebugStateTestNode extends TestNode {
  debugState(): { selected: boolean } {
    return { selected: true }
  }
}

class StableDebugTypeNode extends TestNode {
  static override debugTypeName = 'StableDebugTypeNode'
}

class ChildSizeReadingNode extends RenderObject {
  constructor(private readonly child: RenderObject) {
    super()
    child.parent = this
  }

  performLayout(_input: BoxConstraints, context: LayoutContext): void {
    this.child.layout({
      minWidth: 0,
      maxWidth: 64,
      minHeight: 0,
      maxHeight: 32,
    }, true, context)
    this.child.offset = { x: 11, y: 13 }
    this.size = {
      width: this.child.size.width + 6,
      height: this.child.size.height + 4,
    }
  }

  performPaint(_context: PaintContext, _offset: Offset): void {}

  visitChildren(visitor: (child: RenderObject) => void): void {
    visitor(this.child)
  }
}

describe('RenderObject pipeline ownership', () => {
  it('disposes every child and detaches even when an earlier child throws', () => {
    const parent = new RenderStackPanel({ orientation: 'vertical' })
    const first = new RenderText('first')
    const second = new RenderText('second')
    parent.addChild(first)
    parent.addChild(second)
    const firstDispose = vi.spyOn(first, 'dispose').mockImplementation(() => {
      throw new Error('first child failed')
    })
    const secondDispose = vi.spyOn(second, 'dispose')

    expect(() => parent.dispose()).toThrow('first child failed')
    expect(firstDispose).toHaveBeenCalledTimes(1)
    expect(secondDispose).toHaveBeenCalledTimes(1)
    expect(first.parent).toBeUndefined()
    expect(second.parent).toBeUndefined()
    expect(parent.parent).toBeUndefined()
  })

  it('keeps committed layout metrics across measurement and failed layout only for this owner', () => {
    class MetricNode extends TestNode {
      get metrics() { return this.themeForLayoutMetrics() }
    }
    const node = new MetricNode()
    const local = { ...ImGuiDarkTheme, fontSize: 13 }
    node.attach(new PipelineOwner({}, ImGuiDarkTheme))
    node.layout(constraints, false, { theme: local })
    node.measure(constraints, { theme: ImGuiLightTheme })
    expect(node.metrics).toBe(local)
    vi.spyOn(node, 'performLayout').mockImplementationOnce(() => { throw new Error('layout failed') })
    expect(() => node.layout(constraints)).toThrow('layout failed')
    expect(node.metrics).toBe(local)
    node.detach()
    node.attach(new PipelineOwner({}, ImGuiLightTheme))
    expect(node.metrics).toBe(ImGuiLightTheme)
    node.dispose()
  })

  it('collapses invisible nodes out of layout paint and hit testing', () => {
    const node = new TestNode()
    node.visible = false

    node.layout(constraints)
    node.paint(createPaintContext(), { x: 0, y: 0 })

    expect(node.size).toEqual({ width: 0, height: 0 })
    expect(node.layoutCalls).toBe(0)
    expect(node.paintCalls).toBe(0)
    expect(node.hitTest({ x: 1, y: 1 })).toBe(false)
    expect(node.debugInfo().visible).toBe(false)
  })

  it('schedules layout and paint requests through PipelineOwner callbacks', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const root = new TestNode()
    root.attach(owner)

    root.layout(constraints)
    root.paint({ ctx: {} as CanvasRenderingContext2D } as PaintContext, { x: 0, y: 0 })

    root.markNeedsPaint()
    root.markNeedsLayout()

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(onNeedLayout).toHaveBeenCalledTimes(1)
  })

  it('coalesces frame commits by owner and flushes reentrant work next time', () => {
    const onNeedFrameCommit = vi.fn()
    const owner = new PipelineOwner({ onNeedFrameCommit })
    const root = new TestNode()
    const first = vi.fn()
    const second = vi.fn(() => {
      owner.scheduleFrameCommit(root, first)
    })
    root.attach(owner)

    owner.scheduleFrameCommit(root, first)
    owner.scheduleFrameCommit(root, second)

    expect(onNeedFrameCommit).toHaveBeenCalledTimes(1)
    owner.flushFrameCommits()
    expect(second).toHaveBeenCalledTimes(1)
    expect(first).not.toHaveBeenCalled()

    owner.flushFrameCommits()
    expect(first).toHaveBeenCalledTimes(1)
  })

  it('cancels pending frame commits when their render owner detaches', () => {
    const owner = new PipelineOwner()
    const root = new TestNode()
    const commit = vi.fn()
    root.attach(owner)

    owner.scheduleFrameCommit(root, commit)
    root.detach()
    owner.flushFrameCommits()

    expect(commit).not.toHaveBeenCalled()
  })

  it('detects nested changes on a shallow-frozen theme reference', () => {
    const textPrimary = { ...ImGuiLightTheme.textPrimary }
    const theme = Object.freeze({ ...ImGuiLightTheme, textPrimary }) as ResolvedTheme
    const owner = new PipelineOwner({}, theme)

    textPrimary.r = 1

    expect(owner.updateTheme(theme)).toBe('paint')
    expect(owner.theme.textPrimary).toEqual(rgba(1, textPrimary.g, textPrimary.b, textPrimary.a))
  })

  it('exposes layout debug info for inspector tooling', () => {
    const owner = new PipelineOwner()
    const root = new TestNode()
    const child = new DebugStateTestNode()
    root.addChild(child)
    root.attach(owner)
    root.offset = { x: 7, y: 9 }
    child.offset = { x: 3, y: 4 }
    child.debugName = 'field-editor'

    root.layout(constraints, false, { theme: ImGuiDarkTheme })

    const info = child.debugInfo()

    expect(info.debugId).toBeGreaterThan(0)
    expect(info.debugName).toBe('field-editor')
    expect(info.typeName).toBe('DebugStateTestNode')
    expect(info.offset).toEqual({ x: 3, y: 4 })
    expect(info.globalOffset).toEqual({ x: 10, y: 13 })
    expect(info.size).toEqual({ width: 100, height: 50 })
    expect(info.constraints).toEqual(constraints)
    expect(info.needsLayout).toBe(false)
    expect(info.needsPaint).toBe(true)
    expect(info.state).toEqual({ selected: true })
  })

  it('uses stable debug type names before constructor names', () => {
    const stable = new StableDebugTypeNode()
    const instanceOverride = new StableDebugTypeNode()
    instanceOverride.debugTypeName = 'InstanceDebugTypeNode'

    expect(stable.debugInfo().typeName).toBe('StableDebugTypeNode')
    expect(instanceOverride.debugInfo().typeName).toBe('InstanceDebugTypeNode')
  })

  it('uses local stable debug type names for built-in render classes', () => {
    expect(new RenderBorder().debugInfo().typeName).toBe('RenderBorder')
    expect(new RenderCanvas().debugInfo().typeName).toBe('RenderCanvas')
  })

  it('requests overlay repaint when a popup is open and a render object becomes paint-dirty', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const root = new TestNode()
    const overlayPaint = vi.spyOn(PopupManager.instance, 'requestPaint')
    const popup = {
      hitTest: () => false,
      close: vi.fn(),
    }

    root.attach(owner)
    root.layout(constraints)
    root.paint({ ctx: {} as CanvasRenderingContext2D } as PaintContext, { x: 0, y: 0 })
    PopupManager.instance.open(popup)

    root.markNeedsPaint()

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(overlayPaint).toHaveBeenCalledTimes(1)

    PopupManager.instance.closeAll()
    PopupManager.disposeInstance()
  })

  it('flushes dirty layout nodes with their last known constraints', () => {
    const owner = new PipelineOwner()
    const root = new TestNode()
    root.attach(owner)
    root.layout(constraints)

    root.markNeedsLayout()
    owner.flushLayout()

    expect(root.layoutCalls).toBe(2)
    expect(root.lastConstraints).toEqual(constraints)
  })

  it('syncs owner to children added after parent attach during layout', () => {
    const owner = new PipelineOwner()
    const root = new TestNode()
    const child = new TestNode()
    root.attach(owner)

    root.addChild(child)

    expect(child.owner).toBeUndefined()

    root.layout(constraints)

    expect(child.owner).toBe(owner)
  })

  it('does not fire onLoaded for detached manual layout', () => {
    const node = new LoadedTestNode()

    node.layout(constraints)

    expect(node.loadedContexts).toHaveLength(0)
  })

  it('fires onLoaded once after first attached layout with owner, theme, size, and constraints', () => {
    const theme = { ...ImGuiDarkTheme, fontSize: ImGuiDarkTheme.fontSize + 2 }
    const owner = new PipelineOwner({}, theme)
    const node = new LoadedTestNode()
    node.attach(owner)

    node.layout(constraints)
    node.layout({ minWidth: 0, maxWidth: 120, minHeight: 0, maxHeight: 80 })
    node.detach()
    node.attach(owner)
    node.layout({ minWidth: 0, maxWidth: 140, minHeight: 0, maxHeight: 90 })

    expect(node.loadedContexts).toHaveLength(1)
    expect(node.loadedContexts[0]?.owner).toBe(owner)
    expect(node.loadedContexts[0]?.theme).toBe(theme)
    expect(node.loadedContexts[0]?.size).toEqual({ width: 100, height: 50 })
    expect(node.loadedContexts[0]?.constraints).toEqual(constraints)
  })

  it('uses the layout context theme for onLoaded', () => {
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    const node = new LoadedTestNode()
    node.attach(owner)

    node.layout(constraints, false, { theme: ImGuiLightTheme })

    expect(node.loadedContexts).toHaveLength(1)
    expect(node.loadedContexts[0]?.theme).toBe(ImGuiLightTheme)
  })

  it('measures without firing onLoaded before the first real layout', () => {
    const owner = new PipelineOwner()
    const node = new LoadedTestNode()
    node.attach(owner)

    const measured = node.measure(constraints)

    expect(measured).toEqual({ width: 100, height: 50 })
    expect(node.loadedContexts).toHaveLength(0)

    node.layout(constraints)

    expect(node.loadedContexts).toHaveLength(1)
  })

  it('measures without replacing the last committed layout constraints', () => {
    const owner = new PipelineOwner()
    const node = new TestNode()
    node.attach(owner)
    node.layout(constraints)

    node.measure({ minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 120 })

    expect(node.debugInfo().constraints).toEqual(constraints)
    expect(owner.getLastLayoutConstraints(node)).toEqual(constraints)
  })

  it('measures without replacing committed size or offset', () => {
    const node = new TestNode()
    node.offset = { x: 12, y: 8 }
    node.layout(constraints)

    const measured = node.measure({ minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 120 })

    expect(measured).toEqual({ width: 240, height: 120 })
    expect(node.size).toEqual({ width: 100, height: 50 })
    expect(node.offset).toEqual({ x: 12, y: 8 })
  })

  it('lets measured parents read measured child sizes without committing child geometry', () => {
    const child = new TestNode()
    const parent = new ChildSizeReadingNode(child)
    child.layout({ minWidth: 0, maxWidth: 18, minHeight: 0, maxHeight: 12 })
    child.offset = { x: 3, y: 5 }

    const measured = parent.measure({ minWidth: 0, maxWidth: 200, minHeight: 0, maxHeight: 120 })

    expect(measured).toEqual({ width: 70, height: 36 })
    expect(child.size).toEqual({ width: 18, height: 12 })
    expect(child.offset).toEqual({ x: 3, y: 5 })
  })

  it('measures without clearing dirty layout or paint state', () => {
    const owner = new PipelineOwner()
    const node = new TestNode()
    node.attach(owner)
    node.layout(constraints)
    node.paint(createPaintContext(), { x: 0, y: 0 })
    node.markNeedsLayout()

    node.measure({ minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 120 })

    expect(node.needsLayout).toBe(true)
    expect(node.needsPaint).toBe(false)
  })

  it('inherits measure pass for nested child layout calls without explicit context', () => {
    const owner = new PipelineOwner()
    const root = new ContextTrackingNode()
    const child = new ContextTrackingNode()
    root.addChild(child)
    root.attach(owner)

    root.measure(constraints)

    expect(root.lastPass).toBe('measure')
    expect(child.lastPass).toBe('measure')
    expect(child.needsLayout).toBe(true)
    expect(child.debugInfo().constraints).toBeUndefined()
  })

  it('fires onLoaded for a child dynamically added to an attached tree after its first layout', () => {
    const owner = new PipelineOwner()
    const root = new TestNode()
    const child = new LoadedTestNode()
    root.attach(owner)
    root.layout(constraints)

    root.addChild(child)
    root.layout(constraints)

    expect(child.owner).toBe(owner)
    expect(child.loadedContexts).toHaveLength(1)
    expect(child.loadedContexts[0]?.size).toEqual({ width: 100, height: 50 })
  })

  it('does not fire onLoaded from a stale detached layout when a child is attached before being laid out in the tree', () => {
    class UnmeasuredLateChildParent extends TestNode {
      readonly lateChild = new LoadedTestNode()
      shouldLayoutLateChild = false

      override performLayout(input: BoxConstraints): void {
        this.layoutCalls++
        this.lastConstraints = { ...input }
        this.size = { width: input.maxWidth, height: input.maxHeight }
        if (!this.children.includes(this.lateChild)) this.addChild(this.lateChild)
        if (this.shouldLayoutLateChild) this.lateChild.layout(input)
      }
    }

    const owner = new PipelineOwner()
    const root = new UnmeasuredLateChildParent()
    root.lateChild.layout({ minWidth: 0, maxWidth: 10, minHeight: 0, maxHeight: 10 })
    root.attach(owner)

    root.layout(constraints)

    expect(root.lateChild.owner).toBe(owner)
    expect(root.lateChild.loadedContexts).toHaveLength(0)

    root.shouldLayoutLateChild = true
    root.layout(constraints)

    expect(root.lateChild.loadedContexts).toHaveLength(1)
    expect(root.lateChild.loadedContexts[0]?.size).toEqual({ width: 100, height: 50 })
    expect(root.lateChild.loadedContexts[0]?.constraints).toEqual(constraints)
  })

  it('fires onLoaded for children that are attached by owner sync after parent layout', () => {
    class LateChildParent extends TestNode {
      readonly lateChild = new LoadedTestNode()

      override performLayout(input: BoxConstraints): void {
        this.layoutCalls++
        this.lastConstraints = { ...input }
        this.size = { width: input.maxWidth, height: input.maxHeight }
        if (!this.children.includes(this.lateChild)) this.addChild(this.lateChild)
        this.lateChild.layout(input)
      }
    }

    const owner = new PipelineOwner()
    const root = new LateChildParent()
    root.attach(owner)

    root.layout(constraints)

    expect(root.lateChild.owner).toBe(owner)
    expect(root.lateChild.loadedContexts).toHaveLength(1)
  })

  it('routes invalidation through the owner after attach', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const root = new TestNode()
    root.attach(owner)
    root.layout(constraints)
    root.paint({ ctx: {} as CanvasRenderingContext2D } as PaintContext, { x: 0, y: 0 })

    root.triggerPaint()
    root.triggerLayout()

expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(onNeedLayout).toHaveBeenCalledTimes(1)
  })

  it('tracks dirty paint bounds for the smallest invalidated subtree', () => {
    const owner = new PipelineOwner()
    const root = new TestNode()
    const child = new TestNode()
    root.addChild(child)
    root.attach(owner)
    root.layout(constraints)
    child.paint(createPaintContext(), child.globalOffset)
    child.offset = { x: 12, y: 8 }
    child.size = { width: 24, height: 10 }

    child.markNeedsPaint()

    expect(owner.hasDirtyPaintInSubtree(root)).toBe(true)
    expect(owner.getDirtyPaintRectInSubtree(root)).toEqual({
      x: 12,
      y: 8,
      width: 24,
      height: 10,
    })
  })

  it('accumulates explicit damage while a render object is already paint-dirty', () => {
    const owner = new PipelineOwner()
    const root = new TestNode()
    root.attach(owner)
    root.layout(constraints)
    root.paint(createPaintContext(), root.globalOffset)

    root.markNeedsPaint({ x: 10, y: 8, width: 20, height: 12 })
    root.markNeedsPaint({ x: 42, y: 30, width: 18, height: 10 })

    expect(owner.getDirtyPaintRectInSubtree(root)).toEqual({
      x: 10,
      y: 8,
      width: 50,
      height: 32,
    })
  })

  it('includes ancestor damage when a descendant already marked it paint-dirty', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const root = new TestNode()
    const child = new TestNode()
    root.addChild(child)
    root.attach(owner)
    root.layout(constraints)
    root.paint(createPaintContext(), root.globalOffset)
    child.paint(createPaintContext(), child.globalOffset)
    owner.clearPaintRequests()
    onNeedPaint.mockClear()
    child.size = { width: 10, height: 10 }

    child.markNeedsPaint()
    expect(root.needsPaint).toBe(true)
    root.markNeedsPaint()
    root.markNeedsPaint()

    expect(owner.getDirtyPaintRectInSubtree(root)).toEqual(root.paintBounds)
    expect(owner.debugPaintState().paintCount).toBe(2)
    expect(onNeedPaint).toHaveBeenCalledTimes(1)
  })

  it('resubmits paint after an unpainted dirty request was consumed', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const root = new TestNode()
    root.attach(owner)
    root.layout(constraints)
    root.paint(createPaintContext(), root.globalOffset)
    owner.clearPaintRequests()
    onNeedPaint.mockClear()
    root.markNeedsPaint()
    owner.clearPaintRequests()
    expect(root.needsPaint).toBe(true)

    root.markNeedsPaint()

    expect(owner.hasDirtyPaintInSubtree(root)).toBe(true)
    expect(owner.getDirtyPaintRectInSubtree(root)).toEqual(root.paintBounds)
    expect(onNeedPaint).toHaveBeenCalledTimes(2)
  })

  it.each(['main', 'transient'] as const)('keeps damage queued during a tracked %s replay', layer => {
    const owner = new PipelineOwner()
    const node = new TestNode()
    node.attach(owner)
    node.layout(constraints)
    const first = { x: 1, y: 2, width: 3, height: 4 }
    const next = { x: 40, y: 30, width: 8, height: 9 }
    const request = (rect: typeof first) => layer === 'main'
      ? node.markNeedsPaint(rect) : node.markNeedsTransientPaint(rect)
    const paint = vi.spyOn(node, layer === 'main' ? 'performPaint' : 'performTransientPaint')
      .mockImplementationOnce(() => request(next))
    request(first)
    const replay = () => owner.paintWithRequestTracking(() => {
      if (layer === 'main') node.paint(createPaintContext(), node.globalOffset)
      else owner.replayTransientPaint(createPaintContext())
    })
    replay()
    expect(paint).toHaveBeenCalledTimes(1)
    // Until the replay succeeds the owner conservatively unions both requests.
    expect(layer === 'main' ? owner.getDirtyPaintRectInSubtree(node) : owner.getTransientPaintRect())
      .toEqual({ x: 1, y: 2, width: 47, height: 37 })
    replay()
    expect(paint).toHaveBeenCalledTimes(2)
    expect(layer === 'main' ? owner.hasDirtyPaintInSubtree(node) : owner.hasTransientPaint()).toBe(false)
  })

  it('inherits nested content clips during independent transient replay and restores after failure', () => {
    class ClippedNode extends TestNode {
      override getContentClip() { return { ...this.globalOffset, width: 80, height: 40 } }
    }
    const outer = new ClippedNode(), inner = new ClippedNode(), caret = new TestNode()
    outer.addChild(inner); inner.addChild(caret)
    outer.offset = { x: 10, y: 20 }; inner.offset = { x: 5, y: 6 }
    const context = createPaintContext()
    const paint = vi.spyOn(caret, 'performTransientPaint').mockImplementation(() => { throw new Error('paint') })
    expect(() => caret.paintTransient(context, caret.globalOffset)).toThrow('paint')
    expect(context.ctx.rect).toHaveBeenCalledWith(15, 26, 80, 40)
    expect(context.ctx.rect).toHaveBeenCalledWith(10, 20, 80, 40)
    expect(context.ctx.save).toHaveBeenCalledTimes(1)
    expect(context.ctx.restore).toHaveBeenCalledTimes(1)
    paint.mockClear()
    inner.visible = false
    caret.paintTransient(context, caret.globalOffset)
    expect(paint).not.toHaveBeenCalled()
  })

  it('keeps a content clip off its adorners while retaining an outer viewport clip', () => {
    class ClipNode extends TestNode {
      override getContentClip() { return { ...this.globalOffset, width: 80, height: 40 } }
    }
    class AdornedNode extends ClipNode {
      adorner = new TestNode()
      constructor() { super(); this.addChild(this.adorner) }
      override visitAdornerChildren(visitor: (child: RenderObject) => void): void { visitor(this.adorner) }
    }
    const outer = new ClipNode(), inner = new AdornedNode()
    outer.addChild(inner)
    outer.offset = { x: 10, y: 20 }; inner.offset = { x: 5, y: 6 }
    const context = createPaintContext(), paint = vi.spyOn(inner.adorner, 'performTransientPaint')
    inner.adorner.paintTransient(context, inner.adorner.globalOffset)
    expect(paint).toHaveBeenCalledOnce()
    expect(context.ctx.rect).toHaveBeenCalledTimes(1)
    expect(context.ctx.rect).toHaveBeenCalledWith(10, 20, 80, 40)
  })

  it('replays the same nested rounded geometry for a caret and leaves host adorners outside its inner clip', () => {
    const caret = new RenderText('x'), adorner = new RenderText('a')
    const frame = new RenderBorder({ child: caret, borderWidth: 2, cornerRadius: 14 })
    frame.addAdorner(adorner)
    const root = new RenderClip({ child: frame, cornerRadius: 20 })
    root.offset = { x: 6, y: 8 }
    root.layout({ ...constraints, minWidth: 100, minHeight: 50 })
    const context = createPaintContext()
    const paint = vi.spyOn(caret, 'performTransientPaint')
    caret.paintTransient(context, caret.globalOffset)
    expect(paint).toHaveBeenCalledOnce()
    expect(context.ctx.roundRect).toHaveBeenCalledWith(8, 10, 96, 46, 12)
    expect(context.ctx.roundRect).toHaveBeenCalledWith(6, 8, 100, 50, 20)
    expect(context.ctx.save).toHaveBeenCalledOnce()
    expect(context.ctx.restore).toHaveBeenCalledOnce()
    vi.mocked(context.ctx.roundRect).mockClear()
    adorner.paintTransient(context, adorner.globalOffset)
    expect(context.ctx.roundRect).toHaveBeenCalledOnce()
    expect(context.ctx.roundRect).toHaveBeenCalledWith(6, 8, 100, 50, 20)
    frame.borderWidth = 0
    expect(caret.getParentContentClip()).toEqual({ x: 6, y: 8, width: 100, height: 50, radius: 14 })
    frame.cornerRadius = 0
    expect(caret.getParentContentClip()).toBeUndefined()
    root.dispose()
  })

  it('balances nested clips on a child paint exception and skips empty transient bounds', () => {
    const child = new RenderText('x')
    const root = new RenderClip({ child, cornerRadius: 10 })
    root.layout(constraints)
    const context = createPaintContext()
    vi.spyOn(child, 'performPaint').mockImplementation(() => { throw Error('child') })
    expect(() => root.paint(context, root.globalOffset)).toThrow('child')
    expect(context.ctx.save).toHaveBeenCalledOnce()
    expect(context.ctx.restore).toHaveBeenCalledOnce()
    const caret = vi.spyOn(child, 'performTransientPaint')
    root.size = { width: 0, height: 10 }
    child.paintTransient(context, child.globalOffset)
    expect(caret).not.toHaveBeenCalled()
    root.dispose()
  })

  it('skips transient drawing from inactive tab-like children even when their visible flag is true', () => {
    class ActiveContainer extends TestNode {
      active?: RenderObject
      override isFocusChildActive(child: RenderObject) { return child === this.active }
    }
    const root = new ActiveContainer(), first = new TestNode(), second = new TestNode()
    root.addChild(first); root.addChild(second); root.active = first
    const firstPaint = vi.spyOn(first, 'performTransientPaint'), secondPaint = vi.spyOn(second, 'performTransientPaint')
    first.paintTransient(createPaintContext(), first.globalOffset)
    second.paintTransient(createPaintContext(), second.globalOffset)
    expect(firstPaint).toHaveBeenCalledOnce()
    expect(secondPaint).not.toHaveBeenCalled()
  })

  it('marks RenderText dirty for layout when text changes after attach', () => {
    const onNeedLayout = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout })
    const flex = new RenderStackPanel({ orientation: 'vertical' })
    flex.attach(owner)
    flex.layout(constraints)

    flex.addChild(new RenderText('item'))

    expect(onNeedLayout).toHaveBeenCalledTimes(1)
    expect(flex.needsLayout).toBe(true)
  })

  it('marks RenderSlider dirty for paint when value changes after attach', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const slider = new RenderSlider({ value: 0 })
    slider.attach(owner)
    slider.layout(constraints)
    slider.paint(createPaintContext(), { x: 0, y: 0 })

    slider.value = 0.5

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(slider.needsPaint).toBe(true)
  })

  it('marks RenderProgressBar dirty for paint when value changes after attach', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const progress = new RenderProgressBar({ value: 0.2 })
    progress.attach(owner)
    progress.layout(constraints)
    progress.paint(createPaintContext(), { x: 0, y: 0 })

    progress.value = 0.8

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(progress.needsPaint).toBe(true)
  })

  it('marks RenderSplitter dirty for layout when ratio changes after attach', () => {
    const onNeedLayout = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout })
    const first = new RenderStackPanel({ orientation: 'vertical' })
    const second = new RenderStackPanel({ orientation: 'vertical' })
    const splitter = new RenderSplitter({
      first,
      second,
      ratio: 0.5,
    })
    splitter.attach(owner)
    splitter.layout(constraints)

    splitter.ratio = 0.25

    expect(onNeedLayout).toHaveBeenCalledTimes(1)
    expect(splitter.needsLayout).toBe(true)
  })

  it('marks RenderDataGrid dirty for layout when columns change after attach', () => {
    const onNeedLayout = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout })
    const columns: GridColumnDef<GridRowData>[] = [
      { key: 'id', title: 'ID', type: 'number', width: 40, editable: false },
    ]
    const grid = new RenderDataGrid<GridRowData>({
      columns,
      rows: [{ id: 1, name: 'Alpha' }],
    })
    grid.attach(owner)
    grid.layout(constraints)

    grid.columns = [
      ...columns,
      { key: 'name', title: 'Name', type: 'text', width: 80 },
    ]

    expect(onNeedLayout).toHaveBeenCalledTimes(1)
    expect(grid.needsLayout).toBe(true)
  })

  it('marks RenderDataGrid dirty for paint when rows change after attach', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const grid = new RenderDataGrid<GridRowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40, editable: false },
      ],
      rows: [{ id: 1, name: 'Alpha' }],
    })
    grid.attach(owner)
    grid.layout(constraints)
    grid.paint(createPaintContext(), { x: 0, y: 0 })

    grid.rows = [{ id: 2, name: 'Beta' }]

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(grid.needsPaint).toBe(true)
  })

  it('marks RenderDataGrid dirty for paint when sortState changes after attach', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const grid = new RenderDataGrid<GridRowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40, editable: false, sortable: true },
      ],
      rows: [{ id: 1, name: 'Alpha' }],
      sortable: true,
    })
    grid.attach(owner)
    grid.layout(constraints)
    grid.paint(createPaintContext(), { x: 0, y: 0 })

    grid.sortState = { key: 'id', order: 'asc' }

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(onNeedLayout).not.toHaveBeenCalled()
    expect(grid.needsPaint).toBe(true)
  })

  it('marks RenderDataGrid dirty for paint when selection changes programmatically', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const grid = new RenderDataGrid<GridRowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40, editable: false },
      ],
      rows: [{ id: 1, name: 'Alpha' }, { id: 2, name: 'Beta' }],
    })
    grid.attach(owner)
    grid.layout(constraints)
    grid.paint(createPaintContext(), { x: 0, y: 0 })

    grid.setSelectedRows([grid.rows[1]!])

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(onNeedLayout).not.toHaveBeenCalled()
    expect(grid.needsPaint).toBe(true)
  })

  it('marks RenderScrollViewer dirty for layout when child changes after attach', () => {
    const onNeedLayout = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout })
    const initialChild = new RenderStackPanel({ orientation: 'vertical' })
    const replacementChild = new RenderStackPanel({ orientation: 'vertical' })
    const view = new RenderScrollViewer({
      child: initialChild,
    })
    view.attach(owner)
    view.layout(constraints)

    view.setChild(replacementChild)

    expect(onNeedLayout).toHaveBeenCalledTimes(1)
    expect(view.needsLayout).toBe(true)
    expect(replacementChild.parent).toBe(view)
  })

  it('marks RenderWindow dirty for layout when children are replaced after attach', () => {
    const onNeedLayout = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout })
    const first = new RenderStackPanel({ orientation: 'vertical' })
    const second = new RenderStackPanel({ orientation: 'vertical' })
    const win = new RenderWindow({
      title: 'Test',
      width: 200,
      height: 120,
    })
    win.setChildren([first])
    win.attach(owner)
    win.layout(constraints)

    win.setChildren([second])

    expect(onNeedLayout).toHaveBeenCalledTimes(1)
    expect(win.needsLayout).toBe(true)
    expect(first.parent).toBeUndefined()
    expect(second.parent).toBe(win)
  })

  it('marks RenderDataGrid dirty for paint when focusRow changes focus programmatically', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const grid = new RenderDataGrid<GridRowData>({
      columns: [
        { key: 'id', title: 'ID', type: 'number', width: 40, editable: false },
      ],
      rows: [{ id: 1, name: 'Alpha' }, { id: 2, name: 'Beta' }],
    })
    grid.attach(owner)
    grid.layout(constraints)
    grid.paint(createPaintContext(), { x: 0, y: 0 })

    grid.focusRow(grid.rows[1]!, { select: true, scroll: false })

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(grid.needsPaint).toBe(true)
  })

  it('marks RenderDataGrid dirty for paint when presentation hooks change after attach', () => {
    const assertPaintDirty = (mutate: (grid: RenderDataGrid<GridRowData>) => void) => {
      const onNeedPaint = vi.fn()
      const owner = new PipelineOwner({ onNeedPaint })
      const grid = new RenderDataGrid<GridRowData>({
        columns: [
          { key: 'id', title: 'ID', type: 'number', width: 40, editable: false },
          { key: 'name', title: 'Name', type: 'text', width: 80 },
        ],
        rows: [{ id: 1, name: 'Alpha' }],
      })
      grid.attach(owner)
      grid.layout(constraints)
      grid.paint(createPaintContext(), { x: 0, y: 0 })

      mutate(grid)

      expect(onNeedPaint).toHaveBeenCalledTimes(1)
      expect(grid.needsPaint).toBe(true)
    }

    assertPaintDirty(grid => {
      grid.getCellDisplayText = () => 'display'
    })
    assertPaintDirty(grid => {
      grid.resolveRowStyle = () => null
    })
    assertPaintDirty(grid => {
      grid.resolveCellStyle = () => null
    })
  })

  it('marks RenderTabs dirty for paint when activeKey changes after attach', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const tabs = new RenderTabs({
      tabs: [
        { key: 'controls', label: 'Controls' },
        { key: 'grid', label: 'Grid' },
      ],
      activeKey: 'controls',
    })
    tabs.attach(owner)
    tabs.layout(constraints)
    tabs.paint(createPaintContext(), { x: 0, y: 0 })

    tabs.activeKey = 'grid'

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(onNeedLayout).not.toHaveBeenCalled()
    expect(tabs.needsPaint).toBe(true)
  })

  it('marks RenderDatePicker dirty for paint when value changes after attach', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const picker = new RenderDatePicker({
      value: '2026-04-14',
    })
    picker.attach(owner)
    picker.layout(constraints)
    picker.paint(createPaintContext(), { x: 0, y: 0 })

    picker.value = '2026-04-15'

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(onNeedLayout).not.toHaveBeenCalled()
    expect(picker.needsPaint).toBe(true)
  })

  it('marks RenderTable dirty for paint when rows change after attach', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const table = new RenderTable<GridRowData>({
      columns: [
        { key: 'id', title: 'ID', width: 40 },
      ],
      rows: [{ id: 1, name: 'Alpha' }],
      rowHeight: 20,
      headerHeight: 20,
    })
    table.attach(owner)
    table.layout(constraints)
    table.paint(createPaintContext(), { x: 0, y: 0 })

    table.rows = [{ id: 2, name: 'Beta' }]

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(onNeedLayout).not.toHaveBeenCalled()
    expect(table.needsPaint).toBe(true)
  })

  it('marks RenderTable dirty for paint when sortState changes after attach', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const table = new RenderTable<GridRowData>({
      columns: [
        { key: 'id', title: 'ID', width: 40, sortable: true },
      ],
      rows: [{ id: 1, name: 'Alpha' }],
      rowHeight: 20,
      headerHeight: 20,
    })
    table.attach(owner)
    table.layout(constraints)
    table.paint(createPaintContext(), { x: 0, y: 0 })

    table.sortState = { key: 'id', order: 'asc' }

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(onNeedLayout).not.toHaveBeenCalled()
    expect(table.needsPaint).toBe(true)
  })

  it('marks RenderTable dirty for paint when selection changes programmatically', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const table = new RenderTable<GridRowData>({
      columns: [
        { key: 'id', title: 'ID', width: 40 },
      ],
      rows: [{ id: 1, name: 'Alpha' }, { id: 2, name: 'Beta' }],
      rowHeight: 20,
      headerHeight: 20,
    })
    table.attach(owner)
    table.layout(constraints)
    table.paint(createPaintContext(), { x: 0, y: 0 })

    table.setSelectedRows([1])

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(onNeedLayout).not.toHaveBeenCalled()
    expect(table.needsPaint).toBe(true)
  })

  it('marks RenderTreeView dirty for paint when roots change after attach', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const tree = new RenderTreeView({
      roots: [{ key: 'root', label: 'Root' }],
    })
    tree.attach(owner)
    tree.layout(constraints)
    tree.paint(createPaintContext(), { x: 0, y: 0 })

    tree.roots = [{ key: 'next', label: 'Next' }]

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(onNeedLayout).not.toHaveBeenCalled()
    expect(tree.needsPaint).toBe(true)
  })

  it('schedules layout and repaint to reveal a changed TreeView selection after attach', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const tree = new RenderTreeView({
      roots: [{ key: 'root', label: 'Root' }],
    })
    tree.attach(owner)
    tree.layout(constraints)
    tree.paint(createPaintContext(), { x: 0, y: 0 })

    tree.selectedKey = 'root'

    expect(onNeedLayout).toHaveBeenCalledTimes(1)
    expect(tree.needsLayout).toBe(true)
    tree.layout(constraints)
    expect(tree.needsLayout).toBe(false)
    expect(tree.needsPaint).toBe(true)
    tree.paint(createPaintContext(), { x: 0, y: 0 })
    expect(tree.needsPaint).toBe(false)
  })

  it('marks RenderTreeView dirty for paint when expandedKeys change after attach', () => {
    const onNeedLayout = vi.fn()
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout, onNeedPaint })
    const tree = new RenderTreeView({
      roots: [{
        key: 'root',
        label: 'Root',
        children: [{ key: 'child', label: 'Child' }],
      }],
    })
    tree.attach(owner)
    tree.layout(constraints)
    tree.paint(createPaintContext(), { x: 0, y: 0 })

    tree.expandedKeys = ['root']

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(onNeedLayout).not.toHaveBeenCalled()
    expect(tree.needsPaint).toBe(true)
  })
})


describe('paint request tracking', () => {
  it.each(['main', 'transient'] as const)('keeps damage queued during a direct %s flush', layer => {
    const owner = new PipelineOwner()
    const node = new TestNode()
    node.attach(owner)
    node.layout(constraints)
    const first = { x: 1, y: 2, width: 3, height: 4 }
    const next = { x: 40, y: 30, width: 8, height: 9 }
    const request = (rect: typeof first) => layer === 'main'
      ? node.markNeedsPaint(rect) : node.markNeedsTransientPaint(rect)
    const paint = vi.spyOn(node, layer === 'main' ? 'performPaint' : 'performTransientPaint')
      .mockImplementationOnce(() => request(next))
    request(first)
    if (layer === 'main') owner.flushPaint(createPaintContext())
    else owner.flushTransientPaint(createPaintContext())
    expect(paint).toHaveBeenCalledTimes(1)
    expect(layer === 'main' ? owner.getDirtyPaintRectInSubtree(node) : owner.getTransientPaintRect()).toEqual(next)
    if (layer === 'main') owner.flushPaint(createPaintContext())
    else owner.flushTransientPaint(createPaintContext())
    expect(paint).toHaveBeenCalledTimes(2)
    expect(layer === 'main' ? owner.hasDirtyPaintInSubtree(node) : owner.hasTransientPaint()).toBe(false)
  })

  it('defers new transient replay participants and skips those detached during the pass', () => {
    const owner = new PipelineOwner()
    const first = new TestNode()
    const removed = new TestNode()
    const added = new TestNode()
    for (const node of [first, removed, added]) {
      node.attach(owner)
      node.layout(constraints)
    }
    const firstPaint = vi.spyOn(first, 'performTransientPaint').mockImplementationOnce(() => {
      removed.detach()
      added.markNeedsTransientPaint()
    })
    const removedPaint = vi.spyOn(removed, 'performTransientPaint')
    const addedPaint = vi.spyOn(added, 'performTransientPaint')
    first.markNeedsTransientPaint()
    removed.markNeedsTransientPaint()
    owner.paintWithRequestTracking(() => owner.replayTransientPaint(createPaintContext()))
    expect(firstPaint).toHaveBeenCalledTimes(1)
    expect(removedPaint).not.toHaveBeenCalled()
    expect(addedPaint).not.toHaveBeenCalled()
    expect(owner.hasTransientPaint()).toBe(true)
    owner.paintWithRequestTracking(() => owner.replayTransientPaint(createPaintContext()))
    expect(addedPaint).toHaveBeenCalledTimes(1)
    expect(owner.hasTransientPaint()).toBe(false)
  })

  it('does not resurrect requests for nodes detached during painting', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const root = new TestNode()
    root.attach(owner)
    root.markNeedsPaint()
    root.markNeedsTransientPaint()
    onNeedPaint.mockClear()
    owner.paintWithRequestTracking(() => {
      root.markNeedsPaint()
      root.markNeedsTransientPaint()
      root.detach()
    })
    expect(owner.debugPaintState()).toMatchObject({ paintCount: 0, transientPaintCount: 0 })
    expect(onNeedPaint).not.toHaveBeenCalled()
  })
})


it('restores failed transient flush damage without reviving a detached participant', () => {
  const owner = new PipelineOwner()
  const node = new TestNode()
  const removed = new TestNode()
  node.attach(owner)
  removed.attach(owner)
  node.markNeedsTransientPaint({ x: 0, y: 0, width: 10, height: 10 })
  removed.markNeedsTransientPaint({ x: 100, y: 100, width: 10, height: 10 })
  const paint = vi.spyOn(node, 'performTransientPaint').mockImplementationOnce(() => {
    removed.detach()
    node.markNeedsTransientPaint({ x: 20, y: 20, width: 10, height: 10 })
    throw new Error('transient failure')
  })
  expect(() => owner.flushTransientPaint(createPaintContext())).toThrow('transient failure')
  expect(owner.getTransientPaintRect()).toEqual({ x: 0, y: 0, width: 30, height: 30 })
  expect(owner.debugPaintState().transientPaintCount).toBe(1)
  owner.flushTransientPaint(createPaintContext())
  expect(paint).toHaveBeenCalledTimes(2)
  expect(owner.hasTransientPaint()).toBe(false)
  node.dispose()
  removed.dispose()
  paint.mockRestore()
})

describe('RenderObject ancestor hiding', () => {
  it('captures old interaction state before blur while deferring external cleanup', () => {
    const order: string[] = [], cleaned: string[] = []
    class SessionNode extends TestNode {
      session = 'old'
      protected override captureAncestorHiddenCleanup(): () => void {
        const previous = this.session
        this.session = ''
        order.push('prepare')
        return () => { order.push('release'); cleaned.push(previous) }
      }
    }
    const root = new TestNode(), leaf = new SessionNode()
    root.addChild(leaf)
    const focus = vi.spyOn(FocusManager, 'clearFocusWithinIfInitialized').mockImplementation(() => {
      order.push('focus')
      expect(leaf.session).toBe('')
      root.visible = true
      leaf.session = 'new'
    })
    try {
      root.visible = false
      expect(order).toEqual(['prepare', 'focus', 'release'])
      expect(cleaned).toEqual(['old'])
      expect(leaf.session).toBe('new')
    } finally {
      focus.mockRestore(); root.dispose()
    }
  })

  it('continues preparing and cleaning other descendants when a preparation hook throws', () => {
    const prepared = vi.fn(), cleaned = vi.fn()
    class ThrowingNode extends TestNode {
      protected override captureAncestorHiddenCleanup(): () => void { throw new Error('prepare cleanup') }
    }
    class HealthyNode extends TestNode {
      protected override captureAncestorHiddenCleanup(): () => void { prepared(); return cleaned }
    }
    const root = new TestNode()
    root.addChild(new ThrowingNode()); root.addChild(new HealthyNode())
    expect(() => { root.visible = false }).toThrow('prepare cleanup')
    expect(root.size).toEqual({ width: 0, height: 0 })
    expect(prepared).toHaveBeenCalledOnce()
    expect(cleaned).toHaveBeenCalledOnce()
    root.dispose()
  })

  class ObservedNode extends TestNode {
    hidden = vi.fn()
    visibility = vi.fn()
    protected override onAncestorHidden(): void { this.hidden() }
    protected override onVisibilityChanged(visible: boolean): void { this.visibility(visible) }
  }

  it('preserves focus and popup cleanup ordering before notifying descendant hooks', () => {
    const root = new ObservedNode(), leaf = new ObservedNode(), order: string[] = []
    root.addChild(leaf)
    const focus = vi.spyOn(FocusManager, 'clearFocusWithinIfInitialized').mockImplementation(() => { order.push('focus') })
    const popup = vi.spyOn(PopupManager.instance, 'closeOwnedBy').mockImplementation(() => { order.push('popup'); return false })
    leaf.hidden.mockImplementation(() => { order.push('ancestor') })
    root.visibility.mockImplementation(() => { order.push('self') })
    try {
      root.visible = false
      expect(order).toEqual(['focus', 'popup', 'ancestor', 'self'])
    } finally {
      focus.mockRestore(); popup.mockRestore(); root.dispose()
    }
  })

  it('notifies nested descendants without changing their own visible flags or visibility hooks', () => {
    const root = new ObservedNode(), nested = new ObservedNode(), leaf = new ObservedNode()
    root.addChild(nested); nested.addChild(leaf)
    root.visible = false
    expect(root.hidden).not.toHaveBeenCalled()
    expect(root.visibility).toHaveBeenCalledWith(false)
    for (const node of [nested, leaf]) {
      expect(node.hidden).toHaveBeenCalledOnce()
      expect(node.visibility).not.toHaveBeenCalled()
      expect(node.visible).toBe(true)
    }
    root.visible = false; root.visible = true
    expect(leaf.hidden).toHaveBeenCalledOnce()
    root.dispose()
  })

  it('finishes the original subtree notification after redisplay, reparenting and an exception', () => {
    const root = new ObservedNode(), first = new ObservedNode(), second = new ObservedNode()
    root.addChild(first); root.addChild(second)
    first.hidden.mockImplementation(() => {
      root.visible = true
      root.children = []
      second.parent = undefined
      throw new Error('hidden cleanup')
    })
    expect(() => { root.visible = false }).toThrow('hidden cleanup')
    expect(first.hidden).toHaveBeenCalledOnce()
    expect(second.hidden).toHaveBeenCalledOnce()
    expect(second.visibility).not.toHaveBeenCalled()
    expect(root.visible).toBe(true)
    first.parent = undefined
    first.dispose(); second.dispose(); root.dispose()
  })
})
