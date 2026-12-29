// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { PipelineOwner, type BoxConstraints, type LayoutContext, type Offset, type Rect, type RenderObject } from '../core/render_object'
import { FocusManager, type Focusable } from '../core/focus_manager'
import { EventDispatcher } from '../gestures/recognizers'
import { HitTestResult } from '../gestures/hit_test'
import { RenderBox } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { deriveDockWorkbenchStyle, deriveTabsStyle } from '../theme/component_styles'
import { colorToCSS, createTheme, rgba } from '../theme/theme'
import {
  DockWorkbenchManager,
  RenderDockWorkbench,
  type DockRegionNode,
  type DockWorkbenchBeforeEvent,
  type DockWorkbenchEvent,
} from './dock_workbench'
import { RenderTextBox } from './text_field'
import { RenderWindow } from './window'

class TestWorkbenchBox extends RenderBox {
  disposed = false

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(constraints: BoxConstraints, _context: LayoutContext): void {
    this.size = {
      width: constraints.maxWidth === Infinity ? 120 : constraints.maxWidth,
      height: constraints.maxHeight === Infinity ? 80 : constraints.maxHeight,
    }
  }

  performPaint(_context: PaintContext, _offset: Offset): void {}

  override dispose(): void {
    this.disposed = true
    super.dispose()
  }
}

class LifecycleWorkbenchBox extends TestWorkbenchBox {
  attached = false
  detached = false
  activated = 0
  deactivated = 0

  attachDocumentContext(): void {
    this.attached = true
  }

  detachDocumentContext(): void {
    this.detached = true
  }

  onDocumentActivated(): void {
    this.activated += 1
  }

  onDocumentDeactivated(): void {
    this.deactivated += 1
  }
}

class FocusableWorkbenchBox extends TestWorkbenchBox implements Focusable {
  focused = false
  focusInCount = 0
  focusOutCount = 0

  get isFocused(): boolean {
    return this.focused
  }

  focusIn(): void {
    this.focused = true
    this.focusInCount += 1
  }

  focusOut(): void {
    this.focused = false
    this.focusOutCount += 1
  }
}

function firstGroup(node: DockRegionNode | null): Extract<DockRegionNode, { type: 'tabs' }> | null {
  if (!node) return null
  return node.type === 'tabs' ? node : firstGroup(node.first)
}

function tabGroups(node: DockRegionNode | null): Array<Extract<DockRegionNode, { type: 'tabs' }>> {
  if (!node) return []
  if (node.type === 'tabs') return [node]
  return [...tabGroups(node.first), ...tabGroups(node.second)]
}

function createPaintContext(): {
  context: PaintContext
  clip: ReturnType<typeof vi.fn>
  ctx: CanvasRenderingContext2D
  lineWidthWrites: number[]
  strokeLineWidths: number[]
} {
  const clip = vi.fn()
  let currentLineWidth = 1
  const lineWidthWrites: number[] = []
  const strokeLineWidths: number[] = []
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip,
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(() => { strokeLineWidths.push(ctx.lineWidth) }),
    fillText: vi.fn(),
    measureText: vi.fn((text: string) => ({ width: text.length * 8 }) as TextMetrics),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
    bezierCurveTo: vi.fn(),
    rotate: vi.fn(),
    setLineDash: vi.fn(),
    createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
    strokeStyle: '',
    fillStyle: '',
    font: '',
    lineCap: 'round' as CanvasLineCap,
    lineJoin: 'round' as CanvasLineJoin,
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'middle' as CanvasTextBaseline,
    globalAlpha: 1,
    globalCompositeOperation: 'source-over' as GlobalCompositeOperation,
  } as unknown as CanvasRenderingContext2D
  Object.defineProperty(ctx, 'lineWidth', {
    get: () => currentLineWidth,
    set: value => {
      currentLineWidth = value
      lineWidthWrites.push(value)
    },
  })
  return { context: new PaintContext(ctx, ImGuiDarkTheme), clip, ctx, lineWidthWrites, strokeLineWidths }
}

function createDrawListSpy() {
  return {
    theme: ImGuiDarkTheme, outerShadow: vi.fn(), fillAndStrokeRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    line: vi.fn(),
  }
}

afterEach(() => {
  vi.useRealTimers()
  FocusManager.instance.clearFocus()
  vi.restoreAllMocks()
})

describe('DockWorkbenchManager', () => {
  it('rejects a duplicate open before changing metadata and preserves omitted fields on success', () => {
    const manager = new DockWorkbenchManager()
    const original = new TestWorkbenchBox()
    const unused = new TestWorkbenchBox()
    manager.openDocument({ itemId: 'a', title: 'A', content: original, dirty: true, closable: false, tooltip: 'tip' })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox() })
    const events: string[] = []
    manager.subscribeEvent(event => events.push(event.type))
    const veto = manager.subscribeBeforeEvent(event => event.type !== 'before-item-activate')
    const reopen = { itemId: 'a', title: 'Changed', content: unused }
    manager.openDocument(reopen)
    expect(manager.activeItemId).toBe('b')
    expect(manager.getItem('a')).toMatchObject({ title: 'A', dirty: true, closable: false, tooltip: 'tip' })
    expect(events).toEqual([])
    veto()
    manager.openDocument(reopen)
    expect(manager.activeItemId).toBe('a')
    expect(manager.getItem('a')).toMatchObject({ title: 'Changed', dirty: true, closable: false, tooltip: 'tip' })
    manager.openDocument({ ...reopen, dirty: false, tooltip: undefined })
    expect(manager.getItem('a')!.dirty).toBe(false)
    expect(manager.getItem('a')!.tooltip).toBeUndefined()
    expect(manager.getItem('a')!.content).toBe(original)
    expect(unused.disposed).toBe(false)
    unused.dispose()
    manager.dispose()
  })

  it('opens documents into the center region and tools into sibling tool regions', () => {
    const manager = new DockWorkbenchManager()

    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'output', title: 'Output', region: 'bottom', content: new TestWorkbenchBox() })

    expect(manager.getDocument('chart')?.kind).toBe('document')
    expect(manager.getDocument('chart')?.placement).toMatchObject({ mode: 'docked', region: 'center' })
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(manager.getTool('properties')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
    expect(manager.getTool('output')?.placement).toMatchObject({ mode: 'docked', region: 'bottom' })
    expect(firstGroup(manager.regions.center)?.items).toContain(manager.getDocument('chart')!.window)
    expect(firstGroup(manager.regions.left)?.items).toContain(manager.getTool('solution')!.window)
    expect(firstGroup(manager.regions.right)?.items).toContain(manager.getTool('properties')!.window)
    expect(firstGroup(manager.regions.bottom)?.items).toContain(manager.getTool('output')!.window)
  })

  it('selects a docked tab without changing the active workbench item', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'regions', title: 'Regions', region: 'right', content: new TestWorkbenchBox() })
    manager.activateItem('chart')

    expect(manager.activeItemId).toBe('chart')
    expect(firstGroup(manager.regions.right)?.activeItem).toBe(manager.getTool('regions')?.window)

    expect(manager.selectDockedItemTab('properties')).toBe(true)

    expect(manager.activeItemId).toBe('chart')
    expect(firstGroup(manager.regions.right)?.activeItem).toBe(manager.getTool('properties')?.window)
  })

  it('collapses an empty tool region without clearing runtime region sizes', async () => {
    const manager = new DockWorkbenchManager()
    manager.setRegionLayout({ leftWidth: 312 })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })

    expect(manager.regions.left).not.toBeNull()
    expect(await manager.closeItem('solution')).toBe(true)

    expect(manager.regions.left).toBeNull()
    expect(manager.regionLayout.leftWidth).toBe(312)
  })

  it('checks the nested workbench host when opening menus and committing menu or drag actions', async () => {
    const host = new RenderWindow({ title: 'Host', width: 800, height: 600 })
    const outer = new DockWorkbenchManager()
    outer.setWindowHost(host)
    host.addChild(new RenderDockWorkbench({ manager: outer, disposeManagerOnDispose: true }))
    const manager = new DockWorkbenchManager()
    const inner = new RenderDockWorkbench({ manager, disposeManagerOnDispose: true })
    outer.openDocument({ itemId: 'inner', title: 'Inner', content: inner })
    const editor = new RenderTextBox({ value: 'draft' })
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'b', title: 'B', content: editor, dirty: true })
    host.attach(new PipelineOwner())
    host.layout({ minWidth: 0, maxWidth: 800, minHeight: 0, maxHeight: 600 })
    const group = firstGroup(manager.regions.center)!
    const pane = (inner as any)._groupViews.values().next().value
    const record = manager.getDocument('b')!
    const { context, appContext } = record
    const outside = { x: 950, y: 700 }
    const disabled = (key: string) => pane._tabContextMenuItems('b').find((entry: any) => entry.key === key).disabled
    expect(disabled('float')).toBe(true)
    expect(disabled('float-group')).toBe(true)
    manager.setWindowHost(host)
    expect(disabled('float')).toBe(false)
    expect(disabled('float-group')).toBe(false)
    pane._updateTabDockDrag('b', outside)
    expect(manager.isDragging).toBe(true)
    manager.setWindowHost(undefined)
    pane._endTabDockDrag('b', outside)
    await pane._handleTabContextMenuAction('b', 'float', outside)
    await pane._handleTabContextMenuAction('b', 'float-group', outside)
    expect(manager.isDragging).toBe(false)
    expect(manager.floatingWindows).toHaveLength(0)
    expect(group.activeItem).toBe(record.window)
    expect(record.placement.mode).toBe('docked')
    expect(record.dirty).toBe(true)
    expect(record.content).toBe(editor)
    expect(record.context).toBe(context)
    expect(record.appContext).toBe(appContext)

    manager.setWindowHost(host)
    await pane._handleTabContextMenuAction('b', 'float', { x: 20, y: 40 })
    expect(host.getOwnedWindows()).toEqual([record.window])
    expect(manager.dockItem('b')).toBe(true)
    expect(host.getOwnedWindows()).toHaveLength(0)
    expect(record.content).toBe(editor)
    expect(editor.value).toBe('draft')
    expect(record.dirty).toBe(true)
    expect(record.context).toBe(context)
    expect(record.appContext).toBe(appContext)
    await pane._handleTabContextMenuAction('b', 'float-group', { x: 20, y: 40 })
    const floating = manager.floatingGroups[0]!
    expect(host.getOwnedWindows()).toEqual([floating.window])
    expect(manager.dockFloatingGroup(floating.id)).toBe(true)
    expect(record.content).toBe(editor)
    expect(record.dirty).toBe(true)
    host.dispose()
  })

  it('keeps fixed documents docked without blocking reorder, split, merge or sibling floating', () => {
    const manager = new DockWorkbenchManager()
    const host = new RenderWindow({ title: 'Host' })
    manager.setWindowHost(host)
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'home', title: 'Home', content: new TestWorkbenchBox(), floatable: false })
    const view = new RenderDockWorkbench({ manager, disposeManagerOnDispose: true })
    view.layout({ minWidth: 0, maxWidth: 800, minHeight: 0, maxHeight: 600 })
    const pane = (view as any)._groupViews.values().next().value
    const group = firstGroup(manager.regions.center)!
    const home = manager.getDocument('home')!.window
    const disabled = (id: string, key: string) => pane._tabContextMenuItems(id).find((entry: any) => entry.key === key).disabled
    expect(disabled('home', 'float')).toBe(true)
    expect(disabled('a', 'float')).toBe(false)
    expect(disabled('a', 'float-group')).toBe(true)
    expect(manager.floatItem('home')).toBe(false)
    expect(manager.floatGroup(group)).toBe(false)
    manager.beginDrag(home, { x: 900, y: 700 })
    manager.endDrag({ x: 900, y: 700 })
    expect(group.activeItem).toBe(home)
    expect(host.getOwnedWindows()).toHaveLength(0)
    expect(manager.moveItemInGroup(group, home, 0)).toBe(true)
    expect(group.items[0]).toBe(home)
    expect(manager.dockItemToGroup('home', group, 'right')).toBe(true)
    expect(manager.regions.center.type).toBe('split')
    expect(manager.moveItemToAdjacentGroup('home', 'previous')).toBe(true)
    const merged = firstGroup(manager.regions.center)!
    expect(merged.items).toContain(home)
    expect(manager.floatItem('a')).toBe(true)
    expect(merged.items).toEqual([home])
    view.dispose()
  })

  it('transfers pre-created single and group windows across host changes', () => {
    const manager = new DockWorkbenchManager()
    const first = new RenderWindow({ title: 'First' })
    const second = new RenderWindow({ title: 'Second' })
    manager.openTool({ itemId: 'tool', title: 'Tool', region: 'left', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox() })
    const tool = manager.getTool('tool')!.window
    manager.beginDrag(tool, { x: 20, y: 20 })
    manager.endDrag({ x: 900, y: 700 })
    expect(firstGroup(manager.regions.left)?.items).toContain(tool)
    expect(manager.floatItem('tool')).toBe(true)
    expect(manager.floatGroup(firstGroup(manager.regions.center)!)).toBe(true)
    const floating = manager.floatingGroups[0]!
    manager.setWindowHost(first)
    expect(first.getOwnedWindows()).toEqual([tool, floating.window])
    manager.setWindowHost(second)
    expect(first.getOwnedWindows()).toHaveLength(0)
    expect(second.getOwnedWindows()).toEqual([tool, floating.window])
    manager.setWindowHost(undefined)
    expect(second.getOwnedWindows()).toHaveLength(0)
    expect(manager.dockItemToGroup('b', floating.group, 'right')).toBe(true)
    const editor = manager.getDocument('b')!.window
    manager.beginDrag(editor, { x: 900, y: 700 })
    manager.endDrag({ x: 900, y: 700 })
    expect(manager.floatingWindows).toHaveLength(2)
    manager.setWindowHost(first)
    manager.beginDrag(editor, { x: 900, y: 700 })
    manager.endDrag({ x: 900, y: 700 })
    expect(first.getOwnedWindows()).toContain(editor)
    expect(manager.dockFloatingGroup(floating.id)).toBe(true)
    manager.dispose()
  })

  it('floats a tool into the configured host and docks it back to its previous region', () => {
    const manager = new DockWorkbenchManager()
    const host = new RenderWindow({ title: 'Host' })
    manager.setWindowHost(host)
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })

    expect(manager.floatItem('solution', { x: 10, y: 20, width: 300, height: 200 })).toBe(true)
    const tool = manager.getTool('solution')!

    expect(tool.placement).toEqual({ mode: 'floating' })
    expect(manager.floatingWindows).toContain(tool.window)
    expect(tool.window.ownerWindow).toBe(host)

    expect(manager.dockItem('solution')).toBe(true)
    expect(tool.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(manager.floatingWindows).toEqual([])
    expect(tool.window.ownerWindow).not.toBe(host)
  })

  it('keeps floated item content in the window hit-test path', () => {
    const owner = new PipelineOwner()
    const manager = new DockWorkbenchManager()
    const host = new RenderWindow({ title: 'Host' })
    const content = new TestWorkbenchBox()
    const workbench = new RenderDockWorkbench({ manager })
    host.setChildren([workbench])
    manager.setWindowHost(host)
    manager.openDocument({ itemId: 'orders', title: 'Orders', content })
    host.attach(owner)
    host.layout({ minWidth: 0, maxWidth: 800, minHeight: 0, maxHeight: 600 })

    expect(manager.floatItem('orders', { x: 120, y: 80, width: 420, height: 300 })).toBe(true)
    const floating = manager.getDocument('orders')!.window
    floating.attach(owner)
    floating.layout({ minWidth: 0, maxWidth: 800, minHeight: 0, maxHeight: 600 })
    const point = { x: content.globalOffset.x + 12, y: content.globalOffset.y + 12 }
    const result = new HitTestResult()

    expect(floating.hitTestPath(point, result)).toBe(true)
    expect(result.path.map(entry => entry.target)).toContain(content)
  })

  it('updates duplicate item metadata without replacing the original content', () => {
    const manager = new DockWorkbenchManager()
    const original = new TestWorkbenchBox()
    const replacement = new TestWorkbenchBox()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: original })
    const first = manager.getDocument('chart')!

    manager.openDocument({
      itemId: 'chart',
      title: 'Chart Updated',
      content: replacement,
      dirty: true,
      tooltip: 'Updated tooltip',
    })
    const second = manager.getDocument('chart')!

    expect(second).toBe(first)
    expect(second.title).toBe('Chart Updated')
    expect(second.dirty).toBe(true)
    expect(second.tooltip).toBe('Updated tooltip')
    expect(second.content).toBe(original)
    expect(second.content).not.toBe(replacement)
    expect(original.disposed).toBe(false)
    expect(replacement.disposed).toBe(false)
  })

  it('keeps document and tool docking constraints separate by default', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })

    expect(manager.dockItem('chart', 'left')).toBe(false)
    expect(manager.getDocument('chart')?.placement).toMatchObject({ mode: 'docked', region: 'center' })
    expect(firstGroup(manager.regions.center)?.items).toContain(manager.getDocument('chart')!.window)

    expect(manager.dockItem('solution', 'center')).toBe(false)
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(firstGroup(manager.regions.left)?.items).toContain(manager.getTool('solution')!.window)
  })

  it('allows mixed docking only when a tool explicitly opts in', () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({
      itemId: 'inspector',
      title: 'Inspector',
      region: 'right',
      mixedDockingAllowed: true,
      content: new TestWorkbenchBox(),
    })

    expect(manager.dockItem('inspector', 'center')).toBe(true)

    const tool = manager.getTool('inspector')!
    expect(tool.placement).toMatchObject({ mode: 'docked', region: 'center' })
    expect(firstGroup(manager.regions.center)?.items).toContain(tool.window)
    expect(manager.regions.right).toBeNull()
  })

  it('auto-hides a tool and pins it back to its tool region', () => {
    const manager = new DockWorkbenchManager()
    manager.setRegionLayout({ leftWidth: 320 })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })

    expect(manager.autoHideItem('solution')).toBe(true)

    const solution = manager.getTool('solution')!
    expect(solution.placement).toEqual({ mode: 'autoHide', region: 'left' })
    expect(manager.autoHideItems.map(item => item.itemId)).toEqual(['solution'])
    expect(manager.activeAutoHideItemId).toBeNull()
    expect(firstGroup(manager.regions.left)?.items).toEqual([manager.getTool('toolbox')!.window])

    expect(manager.showAutoHideItem('solution')).toBe(true)
    expect(manager.dockAutoHideItem('solution')).toBe(true)

    expect(solution.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(manager.autoHideItems).toEqual([])
    expect(manager.regionLayout.leftWidth).toBe(320)
    expect(tabGroups(manager.regions.left)).toHaveLength(1)
    expect(firstGroup(manager.regions.left)?.items).toEqual([
      manager.getTool('toolbox')!.window,
      solution.window,
    ])
  })

  it('switches between multiple auto-hide tools across tool regions', () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'output', title: 'Output', region: 'bottom', content: new TestWorkbenchBox() })

    expect(manager.autoHideItem('solution')).toBe(true)
    expect(manager.autoHideItem('properties')).toBe(true)
    expect(manager.autoHideItem('output')).toBe(true)
    expect(manager.autoHideItems.map(item => `${item.itemId}:${item.region}`)).toEqual([
      'solution:left',
      'properties:right',
      'output:bottom',
    ])

    expect(manager.showAutoHideItem('solution')).toBe(true)
    expect(manager.activeItemId).toBe('solution')
    expect(manager.showAutoHideItem('properties')).toBe(true)
    expect(manager.activeItemId).toBe('properties')
    expect(manager.hideAutoHideItem('solution')).toBe(false)
    expect(manager.hideAutoHideItem('properties')).toBe(true)
    expect(manager.activeAutoHideItemId).toBeNull()

    expect(manager.dockAutoHideItem('output')).toBe(true)
    expect(manager.getTool('output')?.placement).toMatchObject({ mode: 'docked', region: 'bottom' })
    expect(manager.autoHideItems.map(item => item.itemId)).toEqual(['solution', 'properties'])
  })

  it('auto-hides a tool group and pins the group back as a docked group', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    const beforeEvents: DockWorkbenchBeforeEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      return undefined
    })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    const leftGroup = firstGroup(manager.regions.left)!

    expect(manager.autoHideGroup(leftGroup)).toBe(true)

    expect(manager.regions.left).toBeNull()
    expect(manager.autoHideGroups).toHaveLength(1)
    const autoHideGroup = manager.autoHideGroups[0]!
    expect(autoHideGroup.itemIds).toEqual(['solution', 'toolbox'])
    expect(manager.autoHideItems.map(item => `${item.itemId}:${item.groupId}`)).toEqual([
      `solution:${autoHideGroup.id}`,
      `toolbox:${autoHideGroup.id}`,
    ])
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'autoHide', region: 'left' })
    expect(beforeEvents.find(event => event.type === 'before-group-auto-hide')).toMatchObject({
      groupId: leftGroup.id,
      itemIds: ['solution', 'toolbox'],
      region: 'left',
      previousRegion: 'left',
    })
    expect(events.find(event => event.type === 'group-auto-hidden')).toMatchObject({
      groupId: leftGroup.id,
      itemIds: ['solution', 'toolbox'],
      region: 'left',
      previousRegion: 'left',
    })

    expect(manager.showAutoHideItem('toolbox')).toBe(true)
    expect(manager.activeAutoHideGroup?.id).toBe(autoHideGroup.id)
    expect(manager.dockAutoHideGroup(autoHideGroup.id, 'right')).toBe(true)

    expect(manager.autoHideGroups).toEqual([])
    expect(manager.autoHideItems).toEqual([])
    expect(manager.activeAutoHideItemId).toBeNull()
    expect(tabGroups(manager.regions.right).map(group => group.items.map(window => window.title))).toEqual([
      ['Properties'],
      ['Solution', 'Toolbox'],
    ])
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
    expect(manager.getTool('toolbox')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
  })

  it('lets before events cancel group auto-hide as a single operation', () => {
    const manager = new DockWorkbenchManager()
    const beforeEvents: DockWorkbenchBeforeEvent[] = []
    manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      if (event.type === 'before-group-auto-hide') return false
      return undefined
    })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!

    expect(manager.autoHideGroup(group)).toBe(false)

    expect(manager.autoHideGroups).toEqual([])
    expect(manager.autoHideItems).toEqual([])
    expect(firstGroup(manager.regions.left)).toBe(group)
    expect(group.items.map(window => window.title)).toEqual(['Solution', 'Toolbox'])
    expect(beforeEvents).toHaveLength(1)
    expect(beforeEvents[0]).toMatchObject({
      type: 'before-group-auto-hide',
      groupId: group.id,
      itemIds: ['solution', 'toolbox'],
      region: 'left',
    })
  })

  it('shrinks auto-hide group state when closing one auto-hidden group item', async () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    expect(manager.autoHideGroup(firstGroup(manager.regions.left)!)).toBe(true)
    const groupId = manager.autoHideGroups[0]!.id

    expect(await manager.closeItem('solution')).toBe(true)

    expect(manager.autoHideGroups).toHaveLength(1)
    expect(manager.autoHideGroups[0]).toMatchObject({ id: groupId, itemIds: ['toolbox'] })
    expect(manager.autoHideItems.map(item => item.itemId)).toEqual(['toolbox'])

    expect(await manager.closeItem('toolbox')).toBe(true)

    expect(manager.autoHideGroups).toEqual([])
    expect(manager.autoHideItems).toEqual([])
  })

  it('cleans up auto-hide state when closing an auto-hidden tool', async () => {
    const manager = new DockWorkbenchManager()
    const content = new TestWorkbenchBox()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content })
    expect(manager.autoHideItem('solution')).toBe(true)
    expect(manager.showAutoHideItem('solution')).toBe(true)

    expect(await manager.closeItem('solution')).toBe(true)

    expect(manager.hasItem('solution')).toBe(false)
    expect(manager.autoHideItems).toEqual([])
    expect(manager.activeAutoHideItemId).toBeNull()
    expect(content.disposed).toBe(true)
  })

  it('rejects auto-hide for documents and tools that opt out', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({
      itemId: 'locked',
      title: 'Locked',
      region: 'right',
      autoHideAllowed: false,
      content: new TestWorkbenchBox(),
    })

    expect(manager.autoHideItem('chart')).toBe(false)
    expect(manager.autoHideItem('locked')).toBe(false)
    expect(manager.autoHideItems).toEqual([])
    expect(manager.getDocument('chart')?.placement).toMatchObject({ mode: 'docked', region: 'center' })
    expect(manager.getTool('locked')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
  })

  it('splits a target region group when docking beside an existing item', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox() })
    const targetGroup = firstGroup(manager.regions.center)!

    expect(manager.dockItemToGroup('b', targetGroup, 'right')).toBe(true)

    expect(manager.regions.center.type).toBe('split')
    expect(manager.getDocument('b')?.placement).toMatchObject({ mode: 'docked', region: 'center' })
    expect(firstGroup(manager.regions.center)?.items).toContain(manager.getDocument('a')!.window)
  })

  it('splits a tool region into multiple dock groups and prunes an empty group on close', async () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'explorer', title: 'Explorer', region: 'left', content: new TestWorkbenchBox() })
    const leftGroup = firstGroup(manager.regions.left)!

    expect(manager.dockItemToGroup('toolbox', leftGroup, 'right')).toBe(true)

    expect(manager.regions.left?.type).toBe('split')
    expect(tabGroups(manager.regions.left)).toHaveLength(2)
    expect(manager.getTool('toolbox')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(tabGroups(manager.regions.left).some(group => group.items.includes(manager.getTool('solution')!.window))).toBe(true)
    expect(tabGroups(manager.regions.left).some(group => group.items.includes(manager.getTool('toolbox')!.window))).toBe(true)

    expect(await manager.closeItem('toolbox')).toBe(true)

    expect(tabGroups(manager.regions.left)).toHaveLength(1)
    expect(firstGroup(manager.regions.left)?.items.map(window => window.title)).toEqual(['Solution', 'Explorer'])
  })

  it('keeps activation in a tool region when the active split group is pruned', async () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const leftGroup = firstGroup(manager.regions.left)!
    expect(manager.dockItemToGroup('toolbox', leftGroup, 'right')).toBe(true)
    manager.activateItem('toolbox')

    expect(await manager.closeItem('toolbox')).toBe(true)

    expect(tabGroups(manager.regions.left)).toHaveLength(1)
    expect(manager.activeItemId).toBe('solution')
  })

  it('moves an item to an adjacent group in the same region', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'c', title: 'C', content: new TestWorkbenchBox() })
    const centerGroup = firstGroup(manager.regions.center)!
    expect(manager.dockItemToGroup('b', centerGroup, 'right')).toBe(true)
    const groups = tabGroups(manager.regions.center)
    expect(groups).toHaveLength(2)

    expect(manager.canMoveItemToAdjacentGroup('a', 'next')).toBe(true)
    expect(manager.moveItemToAdjacentGroup('a', 'next')).toBe(true)

    expect(groups[0]?.items.map(window => window.title)).toEqual(['C'])
    expect(groups[1]?.items.map(window => window.title)).toEqual(['B', 'A'])
    expect(manager.getDocument('a')?.placement).toMatchObject({ mode: 'docked', region: 'center', groupId: groups[1]!.id })
    expect(events.find(event => event.type === 'item-docked' && event.itemId === 'a')).toMatchObject({
      region: 'center',
      previousRegion: 'center',
    })
  })

  it('does not move an item when there is no adjacent group', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })

    expect(manager.canMoveItemToAdjacentGroup('a', 'next')).toBe(false)
    expect(manager.moveItemToAdjacentGroup('a', 'next')).toBe(false)
    expect(firstGroup(manager.regions.center)?.items.map(window => window.title)).toEqual(['A'])
  })

  it('lets before events cancel adjacent group moves', () => {
    const manager = new DockWorkbenchManager()
    const beforeEvents: DockWorkbenchBeforeEvent[] = []
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox() })
    const centerGroup = firstGroup(manager.regions.center)!
    expect(manager.dockItemToGroup('b', centerGroup, 'right')).toBe(true)
    manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      if (event.type === 'before-item-dock') return false
      return undefined
    })

    expect(manager.moveItemToAdjacentGroup('a', 'next')).toBe(false)
    expect(tabGroups(manager.regions.center)[0]?.items.map(window => window.title)).toEqual(['A'])
    expect(beforeEvents.find(event => event.type === 'before-item-dock')).toMatchObject({
      itemId: 'a',
      region: 'center',
      previousRegion: 'center',
    })
  })

  it('uses region-aware drag targets and rejects invalid document tool-region drops', () => {
    const manager = new DockWorkbenchManager()
    manager.setWindowHost(new RenderWindow({ title: 'Host' }))
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const document = manager.getDocument('chart')!
    const leftGroup = firstGroup(manager.regions.left)!
    manager.setDropResolver(() => ({
      region: 'left',
      group: leftGroup,
      zone: 'center',
      rect: { x: 0, y: 0, width: 100, height: 100 },
    }))

    manager.beginDrag(document.window, { x: 10, y: 10 })

    expect(manager.dropTarget).toBeNull()
    manager.endDrag({ x: 20, y: 20 })
    expect(document.placement).toEqual({ mode: 'floating' })
    expect(manager.floatingWindows).toContain(document.window)
    expect(firstGroup(manager.regions.left)?.items).not.toContain(document.window)
  })

  it('notifies listeners when a guarded drag drop is rejected', () => {
    const manager = new DockWorkbenchManager()
    const notify = vi.fn()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.subscribeBeforeEvent(event => {
      if (event.type === 'before-item-dock' && event.region === 'right') return false
      return undefined
    })
    const centerGroup = firstGroup(manager.regions.center)!
    manager.setDropResolver(() => ({
      scope: 'workbench',
      region: 'right',
      group: centerGroup,
      zone: 'right',
      rect: { x: 0, y: 0, width: 300, height: 200 },
    }))
    manager.subscribe(notify)

    manager.beginDrag(manager.getTool('solution')!.window, { x: 20, y: 20 })
    notify.mockClear()
    manager.endDrag({ x: 280, y: 80 })

    expect(notify).toHaveBeenCalledTimes(1)
    expect(manager.isDragging).toBe(false)
    expect(manager.dropTarget).toBeNull()
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
  })

  it('notifies listeners when drag fallback floating is rejected', () => {
    const manager = new DockWorkbenchManager()
    manager.setWindowHost(new RenderWindow({ title: 'Host' }))
    const notify = vi.fn()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({
      itemId: 'solution',
      title: 'Solution',
      region: 'left',
      floatable: false,
      content: new TestWorkbenchBox(),
    })
    manager.subscribe(notify)

    manager.beginDrag(manager.getTool('solution')!.window, { x: 20, y: 20 })
    notify.mockClear()
    manager.endDrag({ x: 600, y: 80 })

    expect(notify).toHaveBeenCalledTimes(1)
    expect(manager.isDragging).toBe(false)
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(manager.floatingWindows).toEqual([])
  })

  it('docks a dragged floating tool back to a workbench region target', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const tool = manager.getTool('solution')!
    expect(manager.floatItem('solution', { x: 10, y: 10 })).toBe(true)
    const centerGroup = firstGroup(manager.regions.center)!
    manager.setDropResolver(() => ({
      scope: 'workbench',
      region: 'right',
      group: centerGroup,
      zone: 'right',
      rect: { x: 0, y: 0, width: 300, height: 200 },
    }))

    manager.beginDrag(tool.window, { x: 20, y: 20 })
    manager.endDrag({ x: 280, y: 80 })

    expect(tool.placement).toMatchObject({ mode: 'docked', region: 'right' })
    expect(manager.floatingWindows).toEqual([])
    expect(firstGroup(manager.regions.right)?.items).toContain(tool.window)
    expect(events.find(event => event.type === 'item-docked' && event.itemId === 'solution')).toMatchObject({
      source: 'drag',
    })
  })

  it('floats a whole tab group into a floating tab host', () => {
    const host = new RenderWindow({ title: 'Host' })
    const manager = new DockWorkbenchManager()
    manager.setWindowHost(host)
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!

    expect(manager.floatGroup(group, { x: 30, y: 40, width: 360, height: 240 })).toBe(true)

    const floatingGroup = manager.floatingGroups[0]!
    expect(manager.regions.left).toBeNull()
    expect(floatingGroup.group.items.map(window => window.title)).toEqual(['Solution', 'Toolbox'])
    expect(floatingGroup.window.ownerWindow).toBe(host)
    expect(manager.floatingWindows).toContain(floatingGroup.window)
    expect(manager.getTool('solution')?.placement).toEqual({ mode: 'floating' })
    expect(manager.getTool('toolbox')?.placement).toEqual({ mode: 'floating' })
    expect(manager.dockFloatingGroup(floatingGroup.id)).toBe(true)
    expect(firstGroup(manager.regions.left)?.items.map(window => window.title)).toEqual(['Solution', 'Toolbox'])
    expect(manager.floatingGroups).toHaveLength(0)
  })

  it('docks one item out of a floating group and keeps the remaining group floating', () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!
    expect(manager.floatGroup(group)).toBe(true)

    expect(manager.dockItem('toolbox', 'right')).toBe(true)

    expect(manager.floatingGroups).toHaveLength(1)
    expect(manager.floatingGroups[0]!.group.items).toEqual([manager.getTool('solution')!.window])
    expect(firstGroup(manager.regions.right)?.items).toContain(manager.getTool('toolbox')!.window)
    expect(manager.getTool('toolbox')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
  })

  it('splits a floating tab group without docking it back to the workbench', () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!
    expect(manager.floatGroup(group)).toBe(true)
    const floatingGroup = manager.floatingGroups[0]!

    expect(manager.dockItemToGroup('toolbox', floatingGroup.group, 'right')).toBe(true)

    expect(manager.floatingGroups).toHaveLength(1)
    expect(manager.floatingGroups[0]!.root.type).toBe('split')
    expect(tabGroups(manager.floatingGroups[0]!.root).map(group => group.items.map(window => window.title))).toEqual([
      ['Solution'],
      ['Toolbox'],
    ])
    expect(manager.getTool('solution')?.placement).toEqual({ mode: 'floating' })
    expect(manager.getTool('toolbox')?.placement).toEqual({ mode: 'floating' })
    expect(manager.regions.left).toBeNull()
  })

  it('prunes an empty pane inside a split floating group when an item closes', async () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!
    expect(manager.floatGroup(group)).toBe(true)
    const floatingGroup = manager.floatingGroups[0]!
    expect(manager.dockItemToGroup('toolbox', floatingGroup.group, 'right')).toBe(true)

    expect(await manager.closeItem('toolbox')).toBe(true)

    const remainingFloatingGroup = manager.floatingGroups[0]!
    expect(remainingFloatingGroup.root.type).toBe('tabs')
    expect(remainingFloatingGroup.group).toBe(remainingFloatingGroup.root)
    expect(remainingFloatingGroup.window.title).toBe('Solution')
    expect(remainingFloatingGroup.group.items).toEqual([manager.getTool('solution')!.window])
    expect(manager.getTool('solution')?.placement).toEqual({ mode: 'floating' })
    expect(manager.hasItem('toolbox')).toBe(false)
  })

  it('removes a floating group host when its last item closes', async () => {
    const host = new RenderWindow({ title: 'Host' })
    const manager = new DockWorkbenchManager()
    manager.setWindowHost(host)
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!
    expect(manager.floatGroup(group)).toBe(true)
    const floatingHost = manager.floatingGroups[0]!.window
    expect(floatingHost.ownerWindow).toBe(host)

    expect(await manager.closeItem('solution')).toBe(true)

    expect(manager.floatingGroups).toEqual([])
    expect(manager.floatingWindows).not.toContain(floatingHost)
    expect(floatingHost.ownerWindow).not.toBe(host)
    expect(floatingHost.disposed).toBe(true)
  })

  it('splits a floating tab group from an internal pane guide drag', () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!
    expect(manager.floatGroup(group)).toBe(true)
    const runtime = [...(manager as any)._floatingGroups.values()][0]
    runtime.view.layout({ minWidth: 0, maxWidth: 420, minHeight: 0, maxHeight: 260 })
    const groupView = [...runtime.view._groupViews.values()][0]
    const rightHit = runtime.view._groupGuideHits(groupView)
      .find((hit: any) => hit.zone === 'right')
    const point = {
      x: rightHit.guideRect.x + rightHit.guideRect.width / 2,
      y: rightHit.guideRect.y + rightHit.guideRect.height / 2,
    }

    manager.beginDrag(manager.getTool('toolbox')!.window, point)
    expect(manager.dropTarget).toMatchObject({ scope: 'group', zone: 'right' })
    manager.endDrag(point)

    const floatingGroup = manager.floatingGroups[0]!
    expect(floatingGroup.root.type).toBe('split')
    expect(tabGroups(floatingGroup.root).map(group => group.items.map(window => window.title))).toEqual([
      ['Solution'],
      ['Toolbox'],
    ])
    expect(manager.getTool('toolbox')?.placement).toEqual({ mode: 'floating' })
  })

  it('docks a split floating group back while preserving its split tree', () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!
    expect(manager.floatGroup(group)).toBe(true)
    const floatingGroup = manager.floatingGroups[0]!
    expect(manager.dockItemToGroup('toolbox', floatingGroup.group, 'right')).toBe(true)

    expect(manager.dockFloatingGroup(floatingGroup.id, 'right')).toBe(true)

    expect(manager.floatingGroups).toEqual([])
    expect(manager.regions.right?.type).toBe('split')
    expect(tabGroups(manager.regions.right).map(group => group.items.map(window => window.title))).toEqual([
      ['Solution'],
      ['Toolbox'],
    ])
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
    expect(manager.getTool('toolbox')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
  })

  it('docks an entire floating group back to a workbench region', () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!
    expect(manager.floatGroup(group)).toBe(true)
    const floatingGroup = manager.floatingGroups[0]!

    expect(manager.dockFloatingGroup(floatingGroup.id, 'right')).toBe(true)

    expect(manager.floatingGroups).toEqual([])
    expect(manager.regions.left).toBeNull()
    expect(firstGroup(manager.regions.right)?.items.map(window => window.title)).toEqual(['Solution', 'Toolbox'])
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
    expect(manager.getTool('toolbox')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
  })

  it('merges a floating tool group into an existing compatible tool region group', () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    const leftGroup = firstGroup(manager.regions.left)!
    expect(manager.floatGroup(leftGroup)).toBe(true)
    const floatingGroup = manager.floatingGroups[0]!

    expect(manager.dockFloatingGroup(floatingGroup.id, 'right')).toBe(true)

    expect(tabGroups(manager.regions.right)).toHaveLength(1)
    expect(firstGroup(manager.regions.right)?.items.map(window => window.title)).toEqual([
      'Properties',
      'Solution',
      'Toolbox',
    ])
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
    expect(manager.getTool('toolbox')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
  })

  it('docks a floating document group into a document-area split zone', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'c', title: 'C', content: new TestWorkbenchBox() })
    const centerGroup = firstGroup(manager.regions.center)!
    manager.dockItemToGroup('b', centerGroup, 'right')
    const floatingCandidate = tabGroups(manager.regions.center).find(group => group.items.includes(manager.getDocument('b')!.window))!
    expect(manager.floatGroup(floatingCandidate)).toBe(true)
    const floatingGroup = manager.floatingGroups[0]!
    const remainingCenter = firstGroup(manager.regions.center)!

    expect(manager.dockFloatingGroup(floatingGroup.id, {
      scope: 'document-area',
      region: 'center',
      group: remainingCenter,
      zone: 'right',
      rect: { x: 0, y: 0, width: 900, height: 540 },
    })).toBe(true)

    expect(manager.floatingGroups).toEqual([])
    expect(manager.regions.center.type).toBe('split')
    const groups = tabGroups(manager.regions.center)
    expect(groups).toHaveLength(2)
    expect(groups[0]!.items.map(window => window.title)).toEqual(['A', 'C'])
    expect(groups[1]!.items.map(window => window.title)).toEqual(['B'])
    expect(manager.getDocument('b')?.placement).toMatchObject({ mode: 'docked', region: 'center' })
  })

  it('drags a floating tool group into a tool pane split zone', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    const leftGroup = firstGroup(manager.regions.left)!
    const rightGroup = firstGroup(manager.regions.right)!
    expect(manager.floatGroup(leftGroup)).toBe(true)
    const floatingGroup = manager.floatingGroups[0]!
    manager.setDropResolver(() => ({
      scope: 'group',
      region: 'right',
      group: rightGroup,
      zone: 'bottom',
      rect: { x: 640, y: 0, width: 260, height: 540 },
    }))

    manager.beginFloatingGroupDrag(floatingGroup.window, { x: 40, y: 40 })
    manager.endDrag({ x: 720, y: 360 })

    expect(manager.floatingGroups).toEqual([])
    expect(manager.regions.right?.type).toBe('split')
    const groups = tabGroups(manager.regions.right)
    expect(groups).toHaveLength(2)
    expect(groups[0]!.items.map(window => window.title)).toEqual(['Properties'])
    expect(groups[1]!.items.map(window => window.title)).toEqual(['Solution', 'Toolbox'])
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
  })

  it('drags a floating group host back to a workbench region target', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!
    expect(manager.floatGroup(group)).toBe(true)
    const floatingGroup = manager.floatingGroups[0]!
    const centerGroup = firstGroup(manager.regions.center)!
    manager.setDropResolver(() => ({
      scope: 'workbench',
      region: 'left',
      group: centerGroup,
      zone: 'left',
      rect: { x: 0, y: 0, width: 900, height: 540 },
    }))

    manager.beginFloatingGroupDrag(floatingGroup.window, { x: 40, y: 40 })
    manager.endDrag({ x: 48, y: 240 })

    expect(manager.floatingGroups).toEqual([])
    expect(firstGroup(manager.regions.left)?.items.map(window => window.title)).toEqual(['Solution', 'Toolbox'])
  })

  it('restores floating group host geometry when group drag is cancelled', () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    expect(manager.floatGroup(firstGroup(manager.regions.left)!, { x: 25, y: 35, width: 410, height: 250 })).toBe(true)
    const floatingGroup = manager.floatingGroups[0]!
    expect(manager.floatingWindows).toContain(floatingGroup.window)
    manager.beginFloatingGroupDrag(floatingGroup.window, { x: 40, y: 40 })
    expect(manager.isDragging).toBe(true)
    floatingGroup.window.windowX = 200
    floatingGroup.window.windowY = 220
    floatingGroup.window.windowWidth = 500
    floatingGroup.window.windowHeight = 360

    expect(manager.cancelActiveDrag()).toBe(true)

    expect(floatingGroup.window.windowX).toBe(25)
    expect(floatingGroup.window.windowY).toBe(35)
    expect(floatingGroup.window.windowWidth).toBe(410)
    expect(floatingGroup.window.windowHeight).toBe(250)
  })

  it('cancels active drag from Escape without floating the docked item', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    const record = manager.getDocument('chart')!
    manager.beginDrag(record.window, { x: 20, y: 20 })
    const event = {
      key: 'Escape',
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent

    expect(workbench.handleUnhandledKeyDownFromDescendant({} as any, event)).toBe(true)

    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(manager.isDragging).toBe(false)
    expect(record.placement).toMatchObject({ mode: 'docked', region: 'center' })
    expect(manager.floatingWindows).toEqual([])
  })

  it('hides an active auto-hide overlay from Escape', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    expect(manager.autoHideItem('solution')).toBe(true)
    expect(manager.showAutoHideItem('solution')).toBe(true)
    const event = {
      key: 'Escape',
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent

    expect(workbench.handleUnhandledKeyDownFromDescendant({} as any, event)).toBe(true)

    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(manager.activeAutoHideItemId).toBeNull()
    expect(events.find(event => event.type === 'auto-hide-hidden')).toMatchObject({ source: 'keyboard' })
  })

  it('switches and pins an auto-hide group from keyboard shortcuts', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    expect(manager.autoHideGroup(firstGroup(manager.regions.left)!)).toBe(true)
    expect(manager.showAutoHideItem('solution')).toBe(true)
    const nextEvent = {
      key: 'PageDown',
      ctrlKey: true,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent

    expect(workbench.handleUnhandledKeyDownFromDescendant({} as any, nextEvent)).toBe(true)

    expect(nextEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(manager.activeAutoHideItemId).toBe('toolbox')

    const previousEvent = {
      key: 'PageUp',
      ctrlKey: true,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent
    expect(workbench.handleUnhandledKeyDownFromDescendant({} as any, previousEvent)).toBe(true)
    expect(manager.activeAutoHideItemId).toBe('solution')

    const pinEvent = {
      key: 'P',
      ctrlKey: true,
      shiftKey: true,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent
    expect(workbench.handleUnhandledKeyDownFromDescendant({} as any, pinEvent)).toBe(true)

    expect(pinEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(manager.autoHideGroups).toEqual([])
    expect(manager.autoHideItems).toEqual([])
    expect(tabGroups(manager.regions.left).map(group => group.items.map(window => window.title))).toEqual([
      ['Solution', 'Toolbox'],
    ])
    expect(events.find(event => event.type === 'group-docked')).toMatchObject({ source: 'keyboard' })
  })

  it('moves the active tool between workbench regions from keyboard shortcuts', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    const beforeEvents: DockWorkbenchBeforeEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      return undefined
    })
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    const event = {
      key: 'ArrowRight',
      ctrlKey: true,
      altKey: true,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent

    expect(workbench.handleUnhandledKeyDownFromDescendant({} as any, event)).toBe(true)

    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
    expect(beforeEvents.find(candidate => candidate.type === 'before-item-dock')).toMatchObject({
      source: 'keyboard',
      itemId: 'solution',
      region: 'right',
      previousRegion: 'left',
    })
    expect(events.find(candidate => candidate.type === 'item-docked' && candidate.itemId === 'solution')).toMatchObject({
      source: 'keyboard',
      region: 'right',
      previousRegion: 'left',
    })
  })

  it('does not keyboard-dock documents into tool regions', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    const event = {
      key: 'ArrowRight',
      ctrlKey: true,
      altKey: true,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent

    expect(workbench.handleUnhandledKeyDownFromDescendant({} as any, event)).toBe(false)

    expect(event.preventDefault).not.toHaveBeenCalled()
    expect(manager.getDocument('chart')?.placement).toMatchObject({ mode: 'docked', region: 'center' })
  })

  it('lets before events cancel keyboard tool docking', () => {
    const manager = new DockWorkbenchManager()
    const beforeEvents: DockWorkbenchBeforeEvent[] = []
    manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      if (event.type === 'before-item-dock' && event.region === 'right') return false
      return undefined
    })
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    const event = {
      key: 'ArrowRight',
      ctrlKey: true,
      altKey: true,
      preventDefault: vi.fn(),
    } as unknown as KeyboardEvent

    expect(workbench.handleUnhandledKeyDownFromDescendant({} as any, event)).toBe(false)

    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(manager.regions.right).toBeNull()
    expect(beforeEvents.find(candidate => candidate.type === 'before-item-dock')).toMatchObject({
      source: 'keyboard',
      itemId: 'solution',
      region: 'right',
    })
  })

  it('restores a floating rect when an active drag is cancelled', () => {
    const manager = new DockWorkbenchManager()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.floatItem('solution', { x: 40, y: 50, width: 330, height: 240 })
    const tool = manager.getTool('solution')!
    manager.beginDrag(tool.window, { x: 60, y: 70 })
    tool.window.windowX = 180
    tool.window.windowY = 190
    tool.window.windowWidth = 420
    tool.window.windowHeight = 320

    expect(manager.cancelActiveDrag()).toBe(true)

    expect(tool.window.windowX).toBe(40)
    expect(tool.window.windowY).toBe(50)
    expect(tool.window.windowWidth).toBe(330)
    expect(tool.window.windowHeight).toBe(240)
  })

  it('closes all closable items in a group and keeps protected items', async () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox(), closable: false })
    manager.openDocument({ itemId: 'c', title: 'C', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.center)!

    expect(await manager.closeGroup(group)).toBe(true)

    expect(manager.hasItem('a')).toBe(false)
    expect(manager.hasItem('b')).toBe(true)
    expect(manager.hasItem('c')).toBe(false)
    expect(firstGroup(manager.regions.center)?.items).toContain(manager.getDocument('b')!.window)
  })

  it('reports false when closing a group with no closable items', async () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox(), closable: false })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox(), closable: false })
    const group = firstGroup(manager.regions.center)!

    expect(await manager.closeGroup(group)).toBe(false)

    expect(manager.hasItem('a')).toBe(true)
    expect(manager.hasItem('b')).toBe(true)
    expect(firstGroup(manager.regions.center)?.items.map(window => window.title)).toEqual(['A', 'B'])
  })

  it('stops batched closes when a close guard rejects', async () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({
      itemId: 'b',
      title: 'B',
      content: new TestWorkbenchBox(),
      beforeClose: () => false,
    })
    manager.openDocument({ itemId: 'c', title: 'C', content: new TestWorkbenchBox() })

    expect(await manager.closeItems(['a', 'b', 'c'])).toBe(false)

    expect(manager.hasItem('a')).toBe(false)
    expect(manager.hasItem('b')).toBe(true)
    expect(manager.hasItem('c')).toBe(true)
  })

  it('honors close guards before removing an item', async () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    const content = new TestWorkbenchBox()
    manager.openDocument({
      itemId: 'chart',
      title: 'Chart',
      content,
      beforeClose: () => false,
    })

    expect(await manager.runWithCommandSourceAsync('menu', () => manager.closeItem('chart'))).toBe(false)

    expect(manager.hasItem('chart')).toBe(true)
    expect(content.disposed).toBe(false)
    expect(firstGroup(manager.regions.center)?.items).toContain(manager.getDocument('chart')!.window)
    expect(events.at(-1)).toMatchObject({
      type: 'item-close-rejected',
      source: 'menu',
      itemId: 'chart',
      closeRejectReason: 'before-close',
      previousRegion: 'center',
    })
    expect(events.some(event => event.type === 'item-closed' && event.itemId === 'chart')).toBe(false)
  })

  it('emits a close rejection event for non-closable items', async () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'locked', title: 'Locked', content: new TestWorkbenchBox(), closable: false })

    expect(await manager.closeItem('locked')).toBe(false)

    expect(manager.hasItem('locked')).toBe(true)
    expect(events.at(-1)).toMatchObject({
      type: 'item-close-rejected',
      source: 'api',
      itemId: 'locked',
      closeRejectReason: 'not-closable',
      previousRegion: 'center',
    })
  })

  it('keeps content alive across dock, float, auto-hide, and pin transitions', async () => {
    const manager = new DockWorkbenchManager()
    const content = new LifecycleWorkbenchBox()
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content })

    expect(content.attached).toBe(true)
    expect(manager.floatItem('solution', { x: 20, y: 30 })).toBe(true)
    expect(content.disposed).toBe(false)
    expect(manager.dockItem('solution', 'right')).toBe(true)
    expect(content.disposed).toBe(false)
    expect(manager.autoHideItem('solution')).toBe(true)
    expect(content.disposed).toBe(false)
    expect(manager.showAutoHideItem('solution')).toBe(true)
    expect(manager.dockAutoHideItem('solution')).toBe(true)
    expect(content.disposed).toBe(false)
    expect(content.detached).toBe(false)

    expect(await manager.closeItem('solution')).toBe(true)

    expect(content.detached).toBe(true)
    expect(content.disposed).toBe(true)
  })

  it('switches active lifecycle between docked, floating, and auto-hide items', () => {
    const manager = new DockWorkbenchManager()
    const document = new LifecycleWorkbenchBox()
    const solution = new LifecycleWorkbenchBox()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: document })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: solution })

    expect(document.activated).toBe(1)
    expect(document.deactivated).toBe(1)
    expect(solution.activated).toBe(1)
    expect(manager.activateItem('chart')).toBe(true)
    expect(document.activated).toBe(2)
    expect(solution.deactivated).toBe(1)

    expect(manager.floatItem('solution', { x: 40, y: 50 })).toBe(true)
    expect(document.deactivated).toBe(2)
    expect(solution.activated).toBe(2)
    expect(solution.disposed).toBe(false)

    expect(manager.activateItem('chart')).toBe(true)
    expect(solution.deactivated).toBe(2)
    expect(document.activated).toBe(3)

    expect(manager.dockItem('solution', 'left')).toBe(true)
    expect(document.deactivated).toBe(3)
    expect(solution.activated).toBe(3)
    expect(manager.autoHideItem('solution')).toBe(true)
    expect(solution.deactivated).toBe(3)
    expect(manager.activeItemId).toBe('chart')

    expect(manager.showAutoHideItem('solution')).toBe(true)
    expect(document.deactivated).toBe(4)
    expect(solution.activated).toBe(4)
    expect(manager.activateItem('chart')).toBe(true)
    expect(solution.deactivated).toBe(4)
    expect(document.activated).toBe(5)
    expect(manager.activeAutoHideItemId).toBeNull()
  })

  it('remembers and restores the last focused child for each item', () => {
    const manager = new DockWorkbenchManager()
    const chart = new FocusableWorkbenchBox()
    const orders = new FocusableWorkbenchBox()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: chart })
    manager.openDocument({ itemId: 'orders', title: 'Orders', content: orders })
    FocusManager.instance.register(chart)
    FocusManager.instance.register(orders)
    expect(manager.activateItem('chart')).toBe(true)
    FocusManager.instance.setFocus(chart)

    expect(manager.activateItem('orders')).toBe(true)

    expect(FocusManager.instance.current).toBeNull()
    expect(chart.isFocused).toBe(false)

    FocusManager.instance.setFocus(orders)
    expect(manager.activateItem('chart')).toBe(true)

    expect(FocusManager.instance.current).toBe(chart)
    expect(chart.isFocused).toBe(true)
    expect(orders.isFocused).toBe(false)
  })

  it('does not restore an item focus target after it unregisters', () => {
    const manager = new DockWorkbenchManager()
    const chart = new FocusableWorkbenchBox()
    const orders = new FocusableWorkbenchBox()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: chart })
    manager.openDocument({ itemId: 'orders', title: 'Orders', content: orders })
    FocusManager.instance.register(chart)
    FocusManager.instance.register(orders)
    expect(manager.activateItem('chart')).toBe(true)
    FocusManager.instance.setFocus(chart)
    expect(manager.activateItem('orders')).toBe(true)
    FocusManager.instance.unregister(chart)

    expect(manager.activateItem('chart')).toBe(true)

    expect(FocusManager.instance.current).toBeNull()
    expect(chart.isFocused).toBe(false)
  })

  it('emits structured workbench events for runtime state changes', async () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    const unsubscribe = manager.subscribeEvent(event => events.push(event))

    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    manager.autoHideGroup(firstGroup(manager.regions.left)!)
    const autoHideGroup = manager.autoHideGroups[0]!
    manager.dockAutoHideGroup(autoHideGroup.id, 'left')
    manager.updateItem('solution', { title: 'Solution Updated' })
    manager.floatItem('solution', { x: 10, y: 20 })
    manager.dockItem('solution', 'right')
    manager.autoHideItem('solution')
    manager.showAutoHideItem('solution')
    manager.hideAutoHideItem('solution')
    manager.dockAutoHideItem('solution')
    manager.setRegionLayout({ rightWidth: 330 })
    await manager.closeItem('solution')
    unsubscribe()
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })

    const eventTypes = events.map(event => event.type)
    expect(eventTypes).toContain('item-opened')
    expect(eventTypes).toContain('item-updated')
    expect(eventTypes).toContain('item-floated')
    expect(eventTypes).toContain('item-docked')
    expect(eventTypes).toContain('item-auto-hidden')
    expect(eventTypes).toContain('group-auto-hidden')
    expect(eventTypes).toContain('auto-hide-shown')
    expect(eventTypes).toContain('auto-hide-hidden')
    expect(eventTypes).toContain('region-layout-changed')
    expect(eventTypes).toContain('item-closed')
    expect(eventTypes.filter(type => type === 'item-opened')).toHaveLength(3)
    expect(events.find(event => event.type === 'item-floated' && event.itemId === 'solution')).toMatchObject({
      source: 'api',
      previousRegion: 'left',
      placement: { mode: 'floating' },
    })
    expect(events.find(event => event.type === 'item-docked' && event.itemId === 'solution' && event.region === 'right')).toBeDefined()
    expect(events.find(event => event.type === 'region-layout-changed')?.regionLayout).toMatchObject({ rightWidth: 330 })
    expect(events.at(-1)).toMatchObject({ type: 'item-closed', itemId: 'solution' })
  })

  it('annotates before and after events with command source', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    const beforeEvents: DockWorkbenchBeforeEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      return undefined
    })
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })

    manager.runWithCommandSource('menu', () => manager.floatItem('solution'))
    manager.runWithCommandSource('keyboard', () => manager.dockItem('solution', 'right'))

    expect(beforeEvents.find(event => event.type === 'before-item-float')).toMatchObject({ source: 'menu' })
    expect(events.find(event => event.type === 'item-floated' && event.itemId === 'solution')).toMatchObject({ source: 'menu' })
    expect(beforeEvents.find(event => event.type === 'before-item-dock')).toMatchObject({ source: 'keyboard' })
    expect(events.find(event => event.type === 'item-docked' && event.itemId === 'solution')).toMatchObject({ source: 'keyboard' })
  })

  it('emits group float and dock events with group item ids', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!

    expect(manager.floatGroup(group)).toBe(true)
    const floatingGroup = manager.floatingGroups[0]!
    expect(manager.dockFloatingGroup(floatingGroup.id, 'right')).toBe(true)

    expect(events.find(event => event.type === 'group-floated')).toMatchObject({
      itemIds: ['solution', 'toolbox'],
      previousRegion: 'left',
    })
    expect(events.find(event => event.type === 'group-docked')).toMatchObject({
      itemIds: ['solution', 'toolbox'],
      region: 'right',
    })
  })

  it('cancels item dock, float, and auto-hide through before events', () => {
    const manager = new DockWorkbenchManager()
    const beforeEvents: DockWorkbenchBeforeEvent[] = []
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const unsubscribe = manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      if (event.type === 'before-item-float') return false
      return undefined
    })

    expect(manager.floatItem('solution')).toBe(false)
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(manager.floatingWindows).toEqual([])

    unsubscribe()
    const unsubscribeDock = manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      if (event.type === 'before-item-dock' && event.region === 'right') return false
      return undefined
    })
    expect(manager.dockItem('solution', 'right')).toBe(false)
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(manager.regions.right).toBeNull()

    unsubscribeDock()
    manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      if (event.type === 'before-item-auto-hide') return false
      return undefined
    })
    expect(manager.autoHideItem('solution')).toBe(false)
    expect(manager.autoHideItems).toEqual([])
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(beforeEvents.map(event => event.type)).toEqual([
      'before-item-float',
      'before-item-dock',
      'before-item-auto-hide',
    ])
  })

  it('cancels group float, group dock, and region layout changes through before events', () => {
    const manager = new DockWorkbenchManager()
    const beforeEvents: DockWorkbenchBeforeEvent[] = []
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const group = firstGroup(manager.regions.left)!
    const unsubscribeFloat = manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      if (event.type === 'before-group-float') return false
      return undefined
    })

    expect(manager.floatGroup(group)).toBe(false)
    expect(manager.floatingGroups).toEqual([])
    expect(firstGroup(manager.regions.left)).toBe(group)

    unsubscribeFloat()
    expect(manager.floatGroup(group)).toBe(true)
    const floatingGroup = manager.floatingGroups[0]!
    const unsubscribeDock = manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      if (event.type === 'before-group-dock') return false
      return undefined
    })

    expect(manager.dockFloatingGroup(floatingGroup.id, 'right')).toBe(false)
    expect(manager.floatingGroups).toHaveLength(1)
    expect(manager.regions.right).toBeNull()

    unsubscribeDock()
    const beforeCount = beforeEvents.length
    const unsubscribeLayout = manager.subscribeBeforeEvent(event => {
      beforeEvents.push(event)
      if (event.type === 'before-region-layout-change') return false
      return undefined
    })
    manager.setRegionLayout({ leftWidth: 360 })
    expect(manager.regionLayout.leftWidth).not.toBe(360)

    unsubscribeLayout()
    manager.setRegionLayout({ leftWidth: 360 })
    expect(manager.regionLayout.leftWidth).toBe(360)
    expect(beforeEvents.slice(beforeCount).map(event => event.type)).toEqual([
      'before-region-layout-change',
    ])
    expect(beforeEvents.find(event => event.type === 'before-group-float')).toMatchObject({
      groupId: group.id,
      itemIds: ['solution', 'toolbox'],
      previousRegion: 'left',
    })
    expect(beforeEvents.find(event => event.type === 'before-group-dock')).toMatchObject({
      groupId: floatingGroup.id,
      itemIds: ['solution', 'toolbox'],
      region: 'right',
    })
  })
})

describe('RenderDockWorkbench', () => {
  it('lays out static workbench regions without mutating item ownership', () => {
    const owner = new PipelineOwner()
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'output', title: 'Output', region: 'bottom', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.attach(owner)

    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })

    expect(workbench.size).toEqual({ width: 900, height: 540 })
    expect(manager.getDocument('chart')?.placement).toMatchObject({ mode: 'docked', region: 'center' })
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(manager.getTool('properties')?.placement).toMatchObject({ mode: 'docked', region: 'right' })
    expect(manager.getTool('output')?.placement).toMatchObject({ mode: 'docked', region: 'bottom' })
  })

  it('keeps item ownership stable when runtime region layout changes', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })

    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    manager.setRegionLayout({ leftWidth: 360, rightWidth: 240, bottomHeight: 160 })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })

    expect(manager.regionLayout.leftWidth).toBe(360)
    expect(manager.getDocument('chart')?.placement).toMatchObject({ mode: 'docked', region: 'center' })
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(firstGroup(manager.regions.center)?.items).toContain(manager.getDocument('chart')!.window)
    expect(firstGroup(manager.regions.left)?.items).toContain(manager.getTool('solution')!.window)
  })

  it('maps configured tool region sizes to stable rendered pixel sizes', () => {
    const manager = new DockWorkbenchManager()
    manager.setRegionLayout({ leftWidth: 320, rightWidth: 260, bottomHeight: 210 })
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'output', title: 'Output', region: 'bottom', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })

    workbench.layout({ minWidth: 0, maxWidth: 1200, minHeight: 0, maxHeight: 760 })
    const leftView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.left))
    const rightView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.right))
    const bottomView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.bottom))

    expect(leftView.size.width).toBe(320)
    expect(rightView.size.width).toBe(260)
    expect(bottomView.size.height).toBe(210)

    manager.activateItem('chart')
    workbench.layout({ minWidth: 0, maxWidth: 1200, minHeight: 0, maxHeight: 760 })

    expect(leftView.size.width).toBe(320)
    expect(rightView.size.width).toBe(260)
    expect(bottomView.size.height).toBe(210)
  })

  it('preserves the left tool region when right tools are activated in a tight workbench', () => {
    const manager = new DockWorkbenchManager()
    manager.setRegionLayout({ leftWidth: 320, rightWidth: 320, bottomHeight: 180 })
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'resources', title: 'Resources', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.activateItem('resources')
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 862, minHeight: 0, maxHeight: 540 })
    const leftView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.left))
    const rightView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.right))

    expect(leftView.size.width).toBe(320)
    expect(rightView.size.width).toBe(312)

    manager.activateItem('chart')
    workbench.layout({ minWidth: 0, maxWidth: 862, minHeight: 0, maxHeight: 540 })

    expect(leftView.size.width).toBe(320)
    expect(rightView.size.width).toBe(312)
  })

  it('keeps docked tool widths based on the content area when auto-hide rails are visible', () => {
    const manager = new DockWorkbenchManager()
    manager.setRegionLayout({ leftWidth: 320, rightWidth: 320, bottomHeight: 180 })
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'resources', title: 'Resources', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'runtime', title: 'Runtime', region: 'right', content: new TestWorkbenchBox() })
    manager.autoHideItem('runtime')
    manager.activateItem('chart')
    const workbench = new RenderDockWorkbench({ manager })

    workbench.layout({ minWidth: 0, maxWidth: 1440, minHeight: 0, maxHeight: 720 })
    const leftView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.left))
    const rightView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.right))

    expect(leftView.size.width).toBe(320)
    expect(rightView.size.width).toBe(320)

    manager.activateItem('properties')
    workbench.layout({ minWidth: 0, maxWidth: 1440, minHeight: 0, maxHeight: 720 })

    expect(leftView.size.width).toBe(320)
    expect(rightView.size.width).toBe(320)
  })

  it('keeps tool region sizes stable when activating a document after first layout', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'customer', title: '客户总览', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution Explorer', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'output', title: 'Output', region: 'bottom', content: new TestWorkbenchBox() })
    manager.activateItem('toolbox')
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 1200, minHeight: 0, maxHeight: 760 })
    const leftView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.left))
    const initialLeftWidth = leftView.size.width

    manager.activateItem('customer')
    workbench.layout({ minWidth: 0, maxWidth: 1200, minHeight: 0, maxHeight: 760 })

    expect(leftView.size.width).toBe(initialLeftWidth)
  })

  it('resizes workbench regions through splitter drag events', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'output', title: 'Output', region: 'bottom', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const leftSplitter = (workbench as any)._splitViews.get('workbench-left-split')
    const startX = leftSplitter.globalOffset.x + leftSplitter.second.offset.x - 1

    leftSplitter.onPointerDown({ pointerId: 1, type: 'down', position: { x: startX, y: 60 } })
    leftSplitter.onPointerMove({ pointerId: 1, type: 'move', position: { x: startX + 60, y: 60 } })
    leftSplitter.onPointerUp({ pointerId: 1, type: 'up', position: { x: startX + 60, y: 60 } })

    expect(manager.regionLayout.leftWidth).toBeGreaterThan(240)
    expect(events.find(event => event.type === 'region-layout-changed')).toMatchObject({
      source: 'drag',
    })
  })

  it('clamps workbench splitter sizes so the center region remains usable', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'output', title: 'Output', region: 'bottom', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })

    const rightSplitter = (workbench as any)._splitViews.get('workbench-right-split')
    const rightStartX = rightSplitter.globalOffset.x + rightSplitter.second.offset.x - 1
    rightSplitter.onPointerDown({ pointerId: 1, type: 'down', position: { x: rightStartX, y: 60 } })
    rightSplitter.onPointerMove({ pointerId: 1, type: 'move', position: { x: rightStartX - 1000, y: 60 } })
    rightSplitter.onPointerUp({ pointerId: 1, type: 'up', position: { x: rightStartX - 1000, y: 60 } })

    expect(manager.regionLayout.rightWidth).toBeLessThanOrEqual(900 - 240 - 220)

    const bottomSplitter = (workbench as any)._splitViews.get('workbench-bottom-split')
    const bottomStartY = bottomSplitter.globalOffset.y + bottomSplitter.second.offset.y - 1
    bottomSplitter.onPointerDown({ pointerId: 1, type: 'down', position: { x: 200, y: bottomStartY } })
    bottomSplitter.onPointerMove({ pointerId: 1, type: 'move', position: { x: 200, y: bottomStartY - 1000 } })
    bottomSplitter.onPointerUp({ pointerId: 1, type: 'up', position: { x: 200, y: bottomStartY - 1000 } })

    expect(manager.regionLayout.bottomHeight).toBeLessThanOrEqual(540 - 160)
  })

  it('clips active tab content to its workbench region bounds', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'output', title: 'Output', region: 'bottom', content: new TestWorkbenchBox() })
    manager.setRegionLayout({ bottomHeight: 240 })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 420 })
    const painted = createPaintContext()

    workbench.paint(painted.context, { x: 0, y: 0 })

    expect(painted.clip).toHaveBeenCalled()
  })

  it('activates auto-hide overlay from an edge tab click', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })

    expect(manager.autoHideItem('solution')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    workbench.paint(createPaintContext().context, { x: 0, y: 0 })
    const rect = (workbench as any)._autoHideTabRects.get('solution')

    workbench.onPointerDown({ pointerId: 1, type: 'down', position: { x: rect.x + 4, y: rect.y + 4 } })
    expect((workbench as any)._autoHidePressedItemId).toBe('solution')
    workbench.onPointerUp({ pointerId: 1, type: 'up', position: { x: rect.x + 4, y: rect.y + 4 } })

    expect(manager.activeAutoHideItemId).toBe('solution')
    expect((workbench as any)._autoHidePressedItemId).toBeNull()
    expect((workbench as any)._autoHideOverlayView).not.toBeNull()
    expect(events.find(event => event.type === 'auto-hide-shown')).toMatchObject({ source: 'button' })
  })

  it('opens auto-hide overlay after hovering an edge tab delay', () => {
    vi.useFakeTimers()
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideItem('solution')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    workbench.paint(createPaintContext().context, { x: 0, y: 0 })
    const rect = (workbench as any)._autoHideTabRects.get('solution')

    workbench.onPointerMove({ pointerId: 1, type: 'move', position: { x: rect.x + 4, y: rect.y + 4 } })
    expect((workbench as any)._autoHideHoveredItemId).toBe('solution')
    expect((workbench as any)._autoHidePendingItemId).toBe('solution')
    vi.advanceTimersByTime(259)
    expect(manager.activeAutoHideItemId).toBeNull()

    vi.advanceTimersByTime(1)

    expect(manager.activeAutoHideItemId).toBe('solution')
    expect((workbench as any)._autoHideHoveredItemId).toBe('solution')
    expect((workbench as any)._autoHidePendingItemId).toBeNull()
    expect(events.find(event => event.type === 'auto-hide-shown')).toMatchObject({ source: 'hover' })
  })

  it('cancels pending hover open when pointer leaves the auto-hide tab', () => {
    vi.useFakeTimers()
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideItem('solution')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    workbench.paint(createPaintContext().context, { x: 0, y: 0 })
    const rect = (workbench as any)._autoHideTabRects.get('solution')

    workbench.onPointerMove({ pointerId: 1, type: 'move', position: { x: rect.x + 4, y: rect.y + 4 } })
    workbench.onPointerMove({ pointerId: 1, type: 'move', position: { x: 720, y: 120 } })
    expect((workbench as any)._autoHideHoveredItemId).toBeNull()
    expect((workbench as any)._autoHidePendingItemId).toBeNull()
    vi.advanceTimersByTime(260)

    expect(manager.activeAutoHideItemId).toBeNull()
  })

  it('hides an expanded auto-hide overlay when clicking outside it', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideItem('solution')).toBe(true)
    expect(manager.showAutoHideItem('solution')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const stopDown = vi.fn()
    const stopUp = vi.fn()

    workbench.onPointerDown({ pointerId: 1, type: 'down', position: { x: 700, y: 120 }, stopPropagation: stopDown })
    workbench.onPointerUp({ pointerId: 1, type: 'up', position: { x: 700, y: 120 }, stopPropagation: stopUp })

    expect(manager.activeAutoHideItemId).toBeNull()
    expect((workbench as any)._autoHideOverlayView).toBeNull()
    expect(events.find(event => event.type === 'auto-hide-hidden')).toMatchObject({ source: 'button' })
    expect(stopDown).toHaveBeenCalledTimes(1)
    expect(stopUp).toHaveBeenCalledTimes(1)
  })

  it('pins the active auto-hide item from the overlay pin button', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideItem('solution')).toBe(true)
    expect(manager.showAutoHideItem('solution')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const paintOffset = { x: 20, y: 30 }
    workbench.paint(createPaintContext().context, paintOffset)
    const pin = (workbench as any)._autoHidePinButtonRect
    const overlay = (workbench as any)._autoHideOverlayRect()
    const overlayView = (workbench as any)._autoHideOverlayView
    const style = deriveDockWorkbenchStyle(ImGuiDarkTheme)
    expect(pin).toMatchObject({
      x: paintOffset.x + overlay.x + overlay.width - style.pinButtonSize - 5,
      y: paintOffset.y + overlay.y + Math.max(2, Math.round((overlayView.tabs.size.height - style.pinButtonSize) / 2)),
    })
    expect(overlayView.headerActionWidth).toBe(style.headerActionWidth)

    workbench.onPointerDown({ pointerId: 1, type: 'down', position: { x: pin.x + 4, y: pin.y + 4 } })
    workbench.onPointerUp({ pointerId: 1, type: 'up', position: { x: pin.x + 4, y: pin.y + 4 } })

    expect(manager.autoHideItems).toEqual([])
    expect(manager.activeAutoHideItemId).toBeNull()
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'left' })
    expect(firstGroup(manager.regions.left)?.items).toContain(manager.getTool('solution')!.window)
  })

  it('paints pin buttons without a background until hovered', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideItem('solution')).toBe(true)
    expect(manager.showAutoHideItem('solution')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const dockWorkbenchView = workbench as any
    const defaultPaint = createPaintContext()

    dockWorkbenchView._paintAutoHideOverlayPin(defaultPaint.context, { x: 0, y: 0 })
    expect(defaultPaint.ctx.roundRect).not.toHaveBeenCalled()

    const pin = dockWorkbenchView._autoHidePinButtonRect as Rect
    workbench.onPointerMove({ pointerId: 1, type: 'move', position: { x: pin.x + 2, y: pin.y + 2 } })
    const hoverPaint = createPaintContext()
    dockWorkbenchView._paintAutoHideOverlayPin(hoverPaint.context, { x: 0, y: 0 })

    expect(hoverPaint.ctx.roundRect).toHaveBeenCalled()
  })

  it('requests paint when pressing the auto-hide overlay pin button', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.attach(owner)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideItem('solution')).toBe(true)
    expect(manager.showAutoHideItem('solution')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    workbench.paint(createPaintContext().context, { x: 0, y: 0 })
    const pin = (workbench as any)._autoHidePinButtonRect as Rect
    owner.clearPaintRequests()
    onNeedPaint.mockClear()

    workbench.onPointerDown({ pointerId: 1, type: 'down', position: { x: pin.x + 2, y: pin.y + 2 } })

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    workbench.dispose()
  })

  it('paints docked pane pin buttons without a default background', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const leftView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.left))
    const defaultPaint = createPaintContext()

    leftView._paintPinButton(defaultPaint.context, { x: 0, y: 0 })

    expect(defaultPaint.ctx.roundRect).not.toHaveBeenCalled()
  })

  it.each(['left', 'right', 'bottom'] as const)('keeps the %s tool open while hovering inside its embedded window', region => {
    vi.useFakeTimers()
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'document', title: 'Document', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'problems', title: 'Problems', region, content: new TestWorkbenchBox() })
    manager.autoHideItem('problems')
    const workbench = new RenderDockWorkbench({ manager })
    const canvas = document.createElement('canvas')
    const dispatcher = new EventDispatcher(canvas)
    dispatcher.addRoot(workbench)
    const render = () => {
      workbench.layout({ minWidth: 900, maxWidth: 900, minHeight: 540, maxHeight: 540 })
      workbench.paint(createPaintContext().context, { x: 0, y: 0 })
    }
    const send = (type: 'move' | 'down' | 'up', position: Offset) =>
      canvas.dispatchEvent(new MouseEvent('mouse' + type, { clientX: position.x, clientY: position.y, buttons: type === 'down' ? 1 : 0 }))
    try {
      render()
      const rect = workbench['_autoHideTabRects'].get('problems')!
      const tab = { x: rect.x + 4, y: rect.y + 4 }
      send('move', tab)
      send('down', tab)
      send('up', tab)
      render()
      vi.advanceTimersByTime(600)
      expect(manager.activeAutoHideItemId).toBe('problems')
      const origin = manager.getTool('problems')!.window.globalOffset
      const body = { x: origin.x + 20, y: origin.y + 12 }
      send('move', body)
      vi.advanceTimersByTime(600)
      expect(manager.activeAutoHideItemId).toBe('problems')
      const outside = { x: 450, y: 80 }
      send('move', outside)
      vi.advanceTimersByTime(300)
      send('move', body)
      vi.advanceTimersByTime(600)
      expect(manager.activeAutoHideItemId).toBe('problems')
      send('move', outside)
      vi.advanceTimersByTime(420)
      expect(manager.activeAutoHideItemId).toBeNull()
    } finally {
      dispatcher.dispose()
      workbench.dispose()
    }
  })

  it('dismisses auto-hide overlay after pointer leaves unless it returns to overlay', () => {
    vi.useFakeTimers()
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideItem('solution')).toBe(true)
    expect(manager.showAutoHideItem('solution')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })

    workbench.onPointerMove({ pointerId: 1, type: 'move', position: { x: 720, y: 120 } })
    vi.advanceTimersByTime(300)
    workbench.onPointerMove({ pointerId: 1, type: 'move', position: { x: 48, y: 120 } })
    vi.advanceTimersByTime(420)
    expect(manager.activeAutoHideItemId).toBe('solution')

    workbench.onPointerMove({ pointerId: 1, type: 'move', position: { x: 720, y: 120 } })
    vi.advanceTimersByTime(420)

    expect(manager.activeAutoHideItemId).toBeNull()
  })

  it('clears pending auto-hide dismiss when the pointer sequence is cancelled', () => {
    vi.useFakeTimers()
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideItem('solution')).toBe(true)
    expect(manager.showAutoHideItem('solution')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const stopCancel = vi.fn()

    workbench.onPointerMove({ pointerId: 1, type: 'move', position: { x: 720, y: 120 } })
    workbench.onPointerCancel({ pointerId: 1, type: 'cancel', position: { x: 720, y: 120 }, stopPropagation: stopCancel })
    vi.advanceTimersByTime(420)

    expect(manager.activeAutoHideItemId).toBe('solution')
    // Hover scheduled dismissal, but no pointer-down was owned by this overlay.
    expect(stopCancel).not.toHaveBeenCalled()
  })

  it('does not consume pointer move and cancel inside auto-hide overlay content', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideItem('solution')).toBe(true)
    expect(manager.showAutoHideItem('solution')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const overlay = (workbench as any)._autoHideOverlayRect() as Rect
    const point = { x: overlay.x + 60, y: overlay.y + 80 }
    const stopMove = vi.fn()
    const stopCancel = vi.fn()

    workbench.onPointerMoveCapture({ pointerId: 1, type: 'move', position: point, stopPropagation: stopMove })
    workbench.onPointerCancelCapture({ pointerId: 1, type: 'cancel', position: point, stopPropagation: stopCancel })

    expect(stopMove).not.toHaveBeenCalled()
    expect(stopCancel).not.toHaveBeenCalled()
    expect(manager.activeAutoHideItemId).toBe('solution')
  })

  it('expands an auto-hide group as a multi-tab overlay', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideGroup(firstGroup(manager.regions.left)!)).toBe(true)
    expect(manager.showAutoHideItem('toolbox')).toBe(true)

    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })

    const overlayGroup = (workbench as any)._autoHideOverlayGroup
    expect(overlayGroup.items.map((window: RenderWindow) => window.title)).toEqual(['Solution', 'Toolbox'])
    expect(overlayGroup.activeItem.title).toBe('Toolbox')
  })

  it('pins the active auto-hide group from the overlay pin button', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideGroup(firstGroup(manager.regions.left)!)).toBe(true)
    expect(manager.showAutoHideItem('toolbox')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    workbench.paint(createPaintContext().context, { x: 0, y: 0 })
    const pin = (workbench as any)._autoHidePinButtonRect

    workbench.onPointerDown({ pointerId: 1, type: 'down', position: { x: pin.x + 4, y: pin.y + 4 } })
    workbench.onPointerUp({ pointerId: 1, type: 'up', position: { x: pin.x + 4, y: pin.y + 4 } })

    expect(manager.autoHideGroups).toEqual([])
    expect(manager.autoHideItems).toEqual([])
    expect(tabGroups(manager.regions.left).map(group => group.items.map(window => window.title))).toEqual([
      ['Solution', 'Toolbox'],
    ])
    expect(events.find(event => event.type === 'group-docked')).toMatchObject({ source: 'button' })
  })

  it('shows tool tabs as an icon strip and auto-hides a docked tool group from the pane pin button', () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', icon: 'folder', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', icon: 'toolbox', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', icon: 'settings', region: 'right', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 520, minHeight: 0, maxHeight: 320 })
    const rightView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.right))

    expect(rightView.tabs.overflowMode).toBe('icon-strip')
    rightView.paint(createPaintContext().context, { x: rightView.globalOffset.x, y: rightView.globalOffset.y })
    const pin = rightView._pinButtonRect as Rect
    expect(pin).toBeTruthy()

    const position = { x: pin.x + 4, y: pin.y + 4 }
    rightView.onPointerDown({ pointerId: 1, type: 'down', button: 2, position })
    rightView.onPointerUp({ pointerId: 1, type: 'up', button: 2, position })
    expect(manager.autoHideItems).toHaveLength(0)
    expect(manager.regions.right).not.toBeNull()

    rightView.onPointerDown({ pointerId: 1, type: 'down', position: { x: pin.x + 4, y: pin.y + 4 } })
    rightView.onPointerUp({ pointerId: 1, type: 'up', position: { x: pin.x + 4, y: pin.y + 4 } })

    expect(manager.regions.right).toBeNull()
    expect(manager.autoHideGroups).toHaveLength(1)
    expect(manager.autoHideGroups[0]?.itemIds).toEqual(['solution', 'toolbox', 'properties'])
    expect(manager.autoHideItems.map(item => `${item.itemId}:${item.region}`)).toEqual([
      'solution:right',
      'toolbox:right',
      'properties:right',
    ])
    expect(events.find(event => event.type === 'group-auto-hidden')).toMatchObject({
      source: 'button',
      region: 'right',
    })
  })

  it('switches compact docked tool tabs without closing them', async () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({
      itemId: 'solution',
      title: 'Solution Explorer',
      icon: 'folder',
      region: 'left',
      content: new TestWorkbenchBox(),
    })
    manager.openTool({
      itemId: 'toolbox',
      title: 'Toolbox',
      icon: 'toolbox',
      region: 'left',
      content: new TestWorkbenchBox(),
    })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const leftGroup = firstGroup(manager.regions.left)!
    const leftView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === leftGroup)
    const layout = (leftView.tabs as any)._visibleTabLayout(deriveTabsStyle(ImGuiDarkTheme)) as {
      rects: Array<{ x: number; w: number; compact?: boolean } | undefined>
    }
    const solutionRect = layout.rects[0]!
    expect(solutionRect.compact).toBe(true)
    const position = {
      x: leftView.tabs.globalOffset.x + solutionRect.x + solutionRect.w / 2,
      y: leftView.tabs.globalOffset.y + 10,
    }

    leftView.tabs.onPointerMove({ pointerId: 1, type: 'move', position })
    leftView.tabs.onPointerDown({ pointerId: 1, type: 'down', position })
    leftView.tabs.onPointerUp({ pointerId: 1, type: 'up', position })
    await Promise.resolve()
    await Promise.resolve()

    expect(manager.activeItem?.itemId).toBe('solution')
    expect(manager.hasItem('solution')).toBe(true)
    expect(manager.hasItem('toolbox')).toBe(true)
    expect(leftGroup.items).toHaveLength(2)
  })

  it('paints auto-hide tabs for left, right, and bottom regions', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'output', title: 'Output', region: 'bottom', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    manager.autoHideItem('solution')
    manager.autoHideItem('properties')
    manager.autoHideItem('output')
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })

    const painted = createPaintContext()
    workbench.paint(painted.context, { x: 0, y: 0 })

    const tabRects = (workbench as any)._autoHideTabRects as Map<string, Rect>
    const style = deriveDockWorkbenchStyle(ImGuiDarkTheme)
    const tabGap = Math.max(2, Math.round(ImGuiDarkTheme.itemSpacing / 2))
    const workbenchView = workbench as any
    expect(tabRects.get('solution')).toMatchObject({
      x: 0,
      y: tabGap,
      width: style.autoHideRailSize,
      height: workbenchView._autoHideSideTabMetrics(painted.context, 'Solution', false).height,
    })
    expect(tabRects.get('properties')).toMatchObject({
      x: 900 - style.autoHideRailSize,
      y: tabGap,
      width: style.autoHideRailSize,
      height: workbenchView._autoHideSideTabMetrics(painted.context, 'Properties', false).height,
    })
    expect(tabRects.get('output')).toMatchObject({ y: 540 - style.autoHideRailSize, height: style.autoHideRailSize })
    expect(workbenchView._rootRender.offset).toEqual({ x: style.autoHideRailSize, y: 0 })
    expect(workbenchView._rootRender.size).toMatchObject({
      width: 900 - style.autoHideRailSize * 2,
      height: 540 - style.autoHideRailSize,
    })
    expect(painted.ctx.rotate).toHaveBeenCalledWith(-Math.PI / 2)
    expect(painted.ctx.rotate).toHaveBeenCalledWith(Math.PI / 2)
  })

  it('sizes bottom auto-hide tabs from measured Chinese text and keeps the label inside', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'activity', title: '活动记录', region: 'bottom', icon: 'toolbox', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    manager.autoHideItem('activity')
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })

    const painted = createPaintContext()
    vi.mocked(painted.ctx.measureText).mockImplementation((value: string) => ({
      width: [...value].reduce((width, char) => width + (/[\u3400-\u9fff]/.test(char) ? 16 : 8), 0),
    }) as TextMetrics)
    workbench.paint(painted.context, { x: 0, y: 0 })

    const rect = (workbench as any)._autoHideTabRects.get('activity') as Rect
    const style = deriveDockWorkbenchStyle(ImGuiDarkTheme)
    const labelX = rect.x + style.autoHideBottomTextInset + style.autoHideBottomIconSize + style.autoHideBottomIconGap
    expect(rect.width).toBeGreaterThanOrEqual(labelX - rect.x + painted.ctx.measureText('活动记录').width + style.autoHideBottomTextInset)
    expect(painted.ctx.fillText).toHaveBeenCalledWith('活动记录', labelX, rect.y + rect.height / 2)
  })

  it('paints auto-hide rails from the active paint theme', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'output', title: 'Output', region: 'bottom', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout(
      { minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 },
      false,
      { theme: ImGuiLightTheme },
    )
    manager.autoHideItem('output')
    workbench.layout(
      { minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 },
      false,
      { theme: ImGuiLightTheme },
    )
    const fillRect = vi.spyOn(DrawList.prototype, 'fillRect')
    const painted = createPaintContext()
    const style = deriveDockWorkbenchStyle(ImGuiDarkTheme)

    workbench.paint(painted.context, { x: 0, y: 0 })

    expect(fillRect).toHaveBeenCalledWith(
      0,
      540 - style.autoHideRailSize,
      900,
      style.autoHideRailSize,
      style.autoHideRailBg,
      0,
    )
  })

  it('restores canvas paint state after children before painting auto-hide chrome', () => {
    const theme = createTheme(ImGuiLightTheme, {
      surfaceCanvas: rgba(0, 0, 0),
      surfaceNav: rgba(0, 0, 0),
      surfaceDataHeader: rgba(0, 0, 0),
    })
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'output', title: 'Output', region: 'bottom', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout(
      { minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 },
      false,
      { theme },
    )
    manager.autoHideItem('output')
    workbench.layout(
      { minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 },
      false,
      { theme },
    )
    const painted = createPaintContext()
    painted.context.setTheme(theme)
    vi.spyOn(workbench as any, 'paintContentChildren').mockImplementation((...args: unknown[]) => {
      const context = args[0] as PaintContext
      context.ctx.fillStyle = colorToCSS(ImGuiLightTheme.surfaceCanvas)
    })
    const fills: Array<{ x: number; y: number; width: number; height: number; fillStyle: string }> = []
    vi.mocked(painted.ctx.fillRect).mockImplementation((x, y, width, height) => {
      fills.push({ x, y, width, height, fillStyle: String(painted.ctx.fillStyle) })
    })

    workbench.paint(painted.context, { x: 0, y: 0 })

    const style = deriveDockWorkbenchStyle(theme)
    expect(fills.find(fill =>
      fill.x === 0 &&
      fill.y === 540 - style.autoHideRailSize &&
      fill.width === 900 &&
      fill.height === style.autoHideRailSize
    )?.fillStyle).toBe(colorToCSS(style.autoHideRailBg))
  })

  it('expands vertical auto-hide tabs for measured titles and keeps labels clear of icons', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'region', title: '区域', region: 'left', icon: 'folder', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'customer', title: '区域客户列表', region: 'right', icon: 'settings', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    manager.autoHideItem('region')
    manager.autoHideItem('customer')
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })

    const painted = createPaintContext()
    workbench.paint(painted.context, { x: 0, y: 0 })

    const view = workbench as any
    const tabRects = view._autoHideTabRects as Map<string, Rect>
    const shortRect = tabRects.get('region')!
    const longRect = tabRects.get('customer')!
    const metrics = view._autoHideSideTabMetrics(painted.context, '区域客户列表', true)
    const style = deriveDockWorkbenchStyle(ImGuiDarkTheme)
    const measuredLabelWidth = painted.ctx.measureText(metrics.label).width

    expect(longRect.height).toBeGreaterThan(shortRect.height)
    expect(longRect.height).toBe(metrics.height)
    expect(metrics.labelCenterY - measuredLabelWidth / 2)
      .toBeGreaterThanOrEqual(metrics.padding + style.autoHideSideIconSize + 4)
  })

  it('resolves dock guide hits for center group splits and workbench tool regions', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'orders', title: 'Orders', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const centerView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.center))
    const groupRightHit = (workbench as any)._groupGuideHits(centerView)
      .find((hit: any) => hit.zone === 'right')

    manager.beginDrag(manager.getDocument('chart')!.window, {
      x: groupRightHit.guideRect.x + groupRightHit.guideRect.width / 2,
      y: groupRightHit.guideRect.y + groupRightHit.guideRect.height / 2,
    })

    expect(manager.dropTarget).toMatchObject({ scope: 'group', region: 'center', zone: 'right' })

    const leftWorkbenchHit = (workbench as any)._workbenchGuideHits()
      .find((hit: any) => hit.region === 'left')
    manager.updateDrag({
      x: leftWorkbenchHit.guideRect.x + leftWorkbenchHit.guideRect.width / 2,
      y: leftWorkbenchHit.guideRect.y + leftWorkbenchHit.guideRect.height / 2,
    })

    expect(manager.dropTarget).toBeNull()
  })

  it('resolves document-area guide hits separately from pane and workbench guides', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'c', title: 'C', content: new TestWorkbenchBox() })
    const targetGroup = firstGroup(manager.regions.center)!
    manager.dockItemToGroup('b', targetGroup, 'right')
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const documentAreaHits = (workbench as any)._documentAreaGuideHits()
    const documentAreaRight = documentAreaHits.find((hit: any) => hit.zone === 'right')

    expect(documentAreaRight).toMatchObject({
      scope: 'document-area',
      region: 'center',
      zone: 'right',
    })
    expect(documentAreaRight.previewRect.width).toBe(900 - 5 - Math.round(895 * 0.68))
    expect(documentAreaRight.previewRect.height).toBeGreaterThan(400)

    manager.beginDrag(manager.getDocument('c')!.window, {
      x: documentAreaRight.guideRect.x + documentAreaRight.guideRect.width / 2,
      y: documentAreaRight.guideRect.y + documentAreaRight.guideRect.height / 2,
    })

    expect(manager.dropTarget).toMatchObject({ scope: 'document-area', region: 'center', zone: 'right' })
    manager.endDrag({ x: documentAreaRight.guideRect.x + documentAreaRight.guideRect.width / 2,
      y: documentAreaRight.guideRect.y + documentAreaRight.guideRect.height / 2 })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const moved = [...(workbench as any)._groupViews.values()].find(view => view.tabs.activeKey === 'c')
    expect({ ...moved.globalOffset, ...moved.size }).toEqual(documentAreaRight.previewRect)
    expect(manager.regions.center).toMatchObject({ type: 'split', first: { type: 'split' }, second: { type: 'tabs' } })
  })

  it('does not allow ordinary tools to target the document-area guide cluster', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const documentAreaCenter = (workbench as any)._documentAreaGuideHits()
      .find((hit: any) => hit.zone === 'center')

    manager.beginDrag(manager.getTool('solution')!.window, {
      x: documentAreaCenter.guideRect.x + documentAreaCenter.guideRect.width / 2,
      y: documentAreaCenter.guideRect.y + documentAreaCenter.guideRect.height / 2,
    })

    expect(manager.dropTarget).toBeNull()
  })

  it('paints one cluster for coincident groups, highlights the actual target and keeps outer guides separate', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const centerView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.center))
    const groupCenter = (workbench as any)._groupGuideHits(centerView)
      .find((hit: any) => hit.zone === 'center')
    const documentAreaCenter = (workbench as any)._documentAreaGuideHits()
      .find((hit: any) => hit.zone === 'center')
    const workbenchLeft = (workbench as any)._workbenchGuideHits()
      .find((hit: any) => hit.region === 'left')

    expect(groupCenter.guideRect.width).toBeLessThan(documentAreaCenter.guideRect.width)
    expect(documentAreaCenter.guideRect.width).toBeLessThan(workbenchLeft.guideRect.width)

    manager.beginDrag(manager.getDocument('chart')!.window, {
      x: documentAreaCenter.guideRect.x + documentAreaCenter.guideRect.width / 2,
      y: documentAreaCenter.guideRect.y + documentAreaCenter.guideRect.height / 2,
    })
    const sync = vi.spyOn(workbench as any, '_syncRenderTree')
    manager.updateDrag({ x: documentAreaCenter.guideRect.x + documentAreaCenter.guideRect.width / 2,
      y: documentAreaCenter.guideRect.y + documentAreaCenter.guideRect.height / 2 })
    expect(sync).not.toHaveBeenCalled()
    const drawList = createDrawListSpy()
    const dockWorkbenchView = workbench as any
    dockWorkbenchView._paintDockGuides(drawList, {
      x: documentAreaCenter.guideRect.x + documentAreaCenter.guideRect.width / 2,
      y: documentAreaCenter.guideRect.y + documentAreaCenter.guideRect.height / 2,
    }, manager.dropTarget)

    const backdrops = drawList.fillAndStrokeRect.mock.calls.filter(call => call[2] > 70 && call[3] > 70)
    expect(backdrops).toHaveLength(1)
    expect(dockWorkbenchView._documentAreaGuideHits(centerView)).toEqual([])
    expect(drawList.fillAndStrokeRect.mock.calls.filter(c => c[4] === ImGuiDarkTheme.accentPrimary)).toHaveLength(1)
    manager.cancelDrag()
    manager.beginDrag(manager.getTool('solution')!.window, { x: 110, y: 160 })
    drawList.fillAndStrokeRect.mockClear()
    dockWorkbenchView._paintDockGuides(drawList, { x: 110, y: 160 }, manager.dropTarget)
    expect(drawList.fillAndStrokeRect.mock.calls.every(c => c[2] < 200 && c[3] < 200)).toBe(true)
    const edgeButtons = drawList.fillAndStrokeRect.mock.calls.filter(c => c[2] === workbenchLeft.guideRect.width)
    expect(edgeButtons).toHaveLength(3)
    manager.cancelDrag()
  })

  it('paints active panes with a stable border width', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'properties', title: 'Properties', region: 'right', content: new TestWorkbenchBox() })
    manager.activateItem('chart')
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const views = [...(workbench as any)._groupViews.values()]
    const activeView = views.find((view: any) => view.group === firstGroup(manager.regions.center))
    const inactiveView = views.find((view: any) => view.group === firstGroup(manager.regions.left))
    const activePaint = createPaintContext()
    const inactivePaint = createPaintContext()

    expect(activeView._isActivePane()).toBe(true)
    expect(inactiveView._isActivePane()).toBe(false)
    activeView.paint(activePaint.context, { x: 0, y: 0 })
    inactiveView.paint(inactivePaint.context, { x: 0, y: 0 })

    expect(activePaint.ctx.strokeRect).toHaveBeenCalled()
    expect(inactivePaint.ctx.strokeRect).toHaveBeenCalled()
    expect(activePaint.strokeLineWidths).not.toContain(2)
    expect(inactivePaint.strokeLineWidths).not.toContain(2)
  })

  it('sizes workbench edge previews from runtime tool region layout', () => {
    const manager = new DockWorkbenchManager()
    manager.setRegionLayout({ leftWidth: 320, rightWidth: 260, bottomHeight: 210 })
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 1000, minHeight: 0, maxHeight: 600 })

    const hits = (workbench as any)._workbenchGuideHits()
    const left = hits.find((hit: any) => hit.region === 'left')
    const right = hits.find((hit: any) => hit.region === 'right')
    const bottom = hits.find((hit: any) => hit.region === 'bottom')

    expect(left.previewRect).toMatchObject({ x: 0, y: 0, width: 320, height: 600 })
    expect(right.previewRect).toMatchObject({ x: 740, y: 0, width: 260, height: 600 })
    expect(bottom.previewRect).toMatchObject({ x: 0, y: 390, width: 1000, height: 210 })
  })

  it('does not resolve dock guides over auto-hide tabs or overlays', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    manager.autoHideItem('solution')
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    workbench.paint(createPaintContext().context, { x: 0, y: 0 })
    const tabRect = (workbench as any)._autoHideTabRects.get('solution')

    manager.beginDrag(manager.getTool('toolbox')!.window, {
      x: tabRect.x + tabRect.width / 2,
      y: tabRect.y + tabRect.height / 2,
    })

    expect(manager.dropTarget).toBeNull()

    manager.showAutoHideItem('solution')
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const overlay = (workbench as any)._autoHideOverlayView
    manager.updateDrag({
      x: overlay.globalOffset.x + 40,
      y: overlay.globalOffset.y + 60,
    })

    expect(manager.dropTarget).toBeNull()
  })

  it('enables docked tool group context menu commands that match the current placement', () => {
    const manager = new DockWorkbenchManager()
    manager.setWindowHost(new RenderWindow({ title: 'Host' }))
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const leftView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.left))
    const items = (leftView as any)._tabContextMenuItems('solution')
    const item = (key: string) => items.find((entry: any) => entry.key === key)

    expect(item('auto-hide')?.disabled).toBe(false)
    expect(item('auto-hide-group')?.disabled).toBe(false)
    expect(item('pin')?.disabled).toBe(true)
    expect(item('pin-group')?.disabled).toBe(true)
    expect(item('float')?.disabled).toBe(false)
    expect(item('float-group')?.disabled).toBe(false)
    expect(item('new-vertical-group')?.disabled).toBe(false)
    expect(item('move-left')?.disabled).toBe(true)
    expect(item('move-right')?.disabled).toBe(false)
  })

  it('disables already-floating group context menu commands that only apply to docked groups', () => {
    const manager = new DockWorkbenchManager()
    manager.setWindowHost(new RenderWindow({ title: 'Host' }))
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    expect(manager.floatGroup(firstGroup(manager.regions.left)!)).toBe(true)
    const runtime = [...(manager as any)._floatingGroups.values()][0]
    runtime.view.layout({ minWidth: 0, maxWidth: 460, minHeight: 0, maxHeight: 300 })
    const floatingView = [...runtime.view._groupViews.values()][0]
    const items = (floatingView as any)._tabContextMenuItems('solution')
    const item = (key: string) => items.find((entry: any) => entry.key === key)

    expect(item('auto-hide')?.disabled).toBe(true)
    expect(item('auto-hide-group')?.disabled).toBe(true)
    expect(item('pin')?.disabled).toBe(true)
    expect(item('float')?.disabled).toBe(false)
    expect(item('float-group')?.disabled).toBe(true)
    expect(item('new-vertical-group')?.disabled).toBe(false)
    expect(item('move-right')?.disabled).toBe(false)
  })

  it('limits auto-hide overlay context menu commands to pin and close operations', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    expect(manager.autoHideGroup(firstGroup(manager.regions.left)!)).toBe(true)
    expect(manager.showAutoHideItem('solution')).toBe(true)
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const overlayView = (workbench as any)._autoHideOverlayView
    const items = overlayView._tabContextMenuItems('solution')
    const item = (key: string) => items.find((entry: any) => entry.key === key)

    expect(item('auto-hide')?.disabled).toBe(true)
    expect(item('auto-hide-group')?.disabled).toBe(true)
    expect(item('pin')?.disabled).toBe(false)
    expect(item('pin-group')?.disabled).toBe(false)
    expect(item('float')?.disabled).toBe(true)
    expect(item('float-group')?.disabled).toBe(true)
    expect(item('new-vertical-group')?.disabled).toBe(true)
    expect(item('move-right')?.disabled).toBe(true)
    expect(item('close')?.disabled).toBe(false)
  })

  it('handles context menu group split actions', async () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const centerView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.center))

    await (centerView as any)._handleTabContextMenuAction('b', 'new-vertical-group', { x: 100, y: 100 })

    expect(manager.regions.center.type).toBe('split')
    expect(manager.getDocument('b')?.placement).toMatchObject({ mode: 'docked', region: 'center' })
    expect(events.find(event => event.type === 'item-docked' && event.itemId === 'b')).toMatchObject({
      source: 'menu',
    })
  })

  it('closes other tabs only within the current context menu group', async () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'orders', title: 'Orders', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'toolbox', title: 'Toolbox', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const leftView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.left))

    await (leftView as any)._handleTabContextMenuAction('solution', 'close-others', { x: 100, y: 100 })

    expect(manager.hasItem('solution')).toBe(true)
    expect(manager.hasItem('toolbox')).toBe(false)
    expect(manager.hasItem('chart')).toBe(true)
    expect(manager.hasItem('orders')).toBe(true)
  })

  it('handles context menu adjacent group move actions', async () => {
    const manager = new DockWorkbenchManager()
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'c', title: 'C', content: new TestWorkbenchBox() })
    const centerGroup = firstGroup(manager.regions.center)!
    expect(manager.dockItemToGroup('b', centerGroup, 'right')).toBe(true)
    const groups = tabGroups(manager.regions.center)
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const firstView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === groups[0])

    await (firstView as any)._handleTabContextMenuAction('a', 'move-next-group', { x: 100, y: 100 })

    expect(groups[0]?.items.map(window => window.title)).toEqual(['C'])
    expect(groups[1]?.items.map(window => window.title)).toEqual(['B', 'A'])
    expect(events.find(event => event.type === 'item-docked' && event.itemId === 'a')).toMatchObject({
      source: 'menu',
      region: 'center',
      previousRegion: 'center',
    })
  })

  it('handles context menu tool region move actions', async () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content: new TestWorkbenchBox() })
    manager.openTool({ itemId: 'solution', title: 'Solution', region: 'left', content: new TestWorkbenchBox() })
    const workbench = new RenderDockWorkbench({ manager })
    workbench.layout({ minWidth: 0, maxWidth: 900, minHeight: 0, maxHeight: 540 })
    const leftView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.left))

    await (leftView as any)._handleTabContextMenuAction('solution', 'move-right', { x: 100, y: 100 })

    expect(manager.regions.left).toBeNull()
    expect(firstGroup(manager.regions.right)?.items).toContain(manager.getTool('solution')!.window)
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'right' })

    const rightView = [...(workbench as any)._groupViews.values()]
      .find((view: any) => view.group === firstGroup(manager.regions.right))
    await (rightView as any)._handleTabContextMenuAction('solution', 'move-bottom', { x: 100, y: 100 })

    expect(manager.regions.right).toBeNull()
    expect(firstGroup(manager.regions.bottom)?.items).toContain(manager.getTool('solution')!.window)
    expect(manager.getTool('solution')?.placement).toMatchObject({ mode: 'docked', region: 'bottom' })
  })

  it('disposes manager-owned item content when the workbench owns the manager', () => {
    const manager = new DockWorkbenchManager()
    const content = new LifecycleWorkbenchBox()
    manager.openDocument({ itemId: 'chart', title: 'Chart', content })
    const workbench = new RenderDockWorkbench({
      manager,
      disposeManagerOnDispose: true,
    })

    expect(content.attached).toBe(true)

    workbench.dispose()

    expect(content.detached).toBe(true)
    expect(content.disposed).toBe(true)
    expect(manager.items).toEqual([])
  })
})


describe('document activation guard', () => {
  it('cancels API activation and selection without changing the selected document', () => {
    const manager = new DockWorkbenchManager()
    manager.openDocument({ itemId: 'a', title: 'A', content: new TestWorkbenchBox() })
    manager.openDocument({ itemId: 'b', title: 'B', content: new TestWorkbenchBox() })
    const events: DockWorkbenchEvent[] = []
    manager.subscribeEvent(event => events.push(event))
    const unsubscribe = manager.subscribeBeforeEvent(event => event.type !== 'before-item-activate')
    expect(manager.activateItem('a')).toBe(false)
    expect(manager.selectDockedItemTab('a')).toBe(false)
    expect(events).toEqual([])
    const center = manager.regions.center
    expect(center?.type === 'tabs' && center.activeItem?.title).toBe('B')
    unsubscribe()
    expect(manager.activateItem('a')).toBe(true)
    manager.dispose()
  })
})


describe('auto-hide outside-click ownership', () => {
  for (const ending of ['up', 'cancel'] as const) {
    it(`does not intercept ${ending} when the overlay appeared after a descendant pressed`, () => {
      const manager = new DockWorkbenchManager()
      manager.openDocument({ itemId: 'order', title: 'Order', content: new TestWorkbenchBox() })
      manager.openTool({ itemId: 'validation', title: 'Validation', region: 'bottom', content: new TestWorkbenchBox() })
      const workbench = new RenderDockWorkbench({ manager })
      manager.autoHideItem('validation')
      workbench.layout({ minWidth: 900, maxWidth: 900, minHeight: 540, maxHeight: 540 })
      const position = { x: 700, y: 20 }
      const stopDown = vi.fn()
      workbench.onPointerDownCapture({ pointerId: 1, type: 'down', position, stopPropagation: stopDown })
      expect(stopDown).not.toHaveBeenCalled()
      manager.showAutoHideItem('validation')
      workbench.layout({ minWidth: 900, maxWidth: 900, minHeight: 540, maxHeight: 540 })
      const stopEnd = vi.fn()
      const event = { pointerId: 1, type: ending, position, stopPropagation: stopEnd }
      if (ending === 'up') workbench.onPointerUpCapture(event)
      else workbench.onPointerCancelCapture(event)
      expect(stopEnd).not.toHaveBeenCalled()
      expect(manager.activeAutoHideItemId).toBe('validation')
      workbench.dispose(); manager.dispose()
    })
  }
})


it('only consumes the matching terminal event for an outside-dismiss press', () => {
  const manager = new DockWorkbenchManager()
  manager.openDocument({ itemId: 'order', title: 'Order', content: new TestWorkbenchBox() })
  manager.openTool({ itemId: 'validation', title: 'Validation', region: 'bottom', content: new TestWorkbenchBox() })
  const workbench = new RenderDockWorkbench({ manager })
  manager.autoHideItem('validation'); manager.showAutoHideItem('validation')
  workbench.layout({ minWidth: 900, maxWidth: 900, minHeight: 540, maxHeight: 540 })
  const position = { x: 700, y: 20 }
  workbench.onPointerDownCapture({ pointerId: 1, type: 'down', position })
  const otherStop = vi.fn()
  workbench.onPointerUpCapture({ pointerId: 2, type: 'up', position, stopPropagation: otherStop })
  expect(otherStop).not.toHaveBeenCalled()
  expect(manager.activeAutoHideItemId).toBe('validation')
  const ownedStop = vi.fn()
  workbench.onPointerCancelCapture({ pointerId: 1, type: 'cancel', position, stopPropagation: ownedStop })
  expect(ownedStop).toHaveBeenCalledOnce()
  expect(manager.activeAutoHideItemId).toBe('validation')
  workbench.dispose(); manager.dispose()
})


it('does not reuse an outside-dismiss press for a new pointer sequence', () => {
  const manager = new DockWorkbenchManager()
  manager.openDocument({ itemId: 'order', title: 'Order', content: new TestWorkbenchBox() })
  manager.openTool({ itemId: 'validation', title: 'Validation', region: 'bottom', content: new TestWorkbenchBox() })
  const workbench = new RenderDockWorkbench({ manager })
  manager.autoHideItem('validation'); manager.showAutoHideItem('validation')
  workbench.layout({ minWidth: 900, maxWidth: 900, minHeight: 540, maxHeight: 540 })
  const position = { x: 700, y: 20 }
  workbench.onPointerDownCapture({ pointerId: 1, type: 'down', position })
  manager.hideAutoHideItem()
  workbench.onPointerDownCapture({ pointerId: 1, type: 'down', position })
  manager.showAutoHideItem('validation')
  const stopUp = vi.fn()
  workbench.onPointerUpCapture({ pointerId: 1, type: 'up', position, stopPropagation: stopUp })
  expect(stopUp).not.toHaveBeenCalled()
  workbench.dispose(); manager.dispose()
})

it('keeps nested document commands separate from built-in tab actions', () => {
  const manager = new DockWorkbenchManager()
  const view = new RenderDockWorkbench({ manager })
  const execute = vi.fn()
  manager.openDocument({
    itemId: 'draft', title: 'Draft', content: new TestWorkbenchBox(),
    tabCommands: () => ({ items: [{ key: 'file', label: 'File', items: [{ key: 'close', label: 'Archive' }] }], execute }),
  })
  view.layout({ minWidth: 640, maxWidth: 640, minHeight: 400, maxHeight: 400 })
  const pane = (view as any)._groupViews.values().next().value
  pane._showTabContextMenu('draft', { x: 20, y: 20 })
  const popup = pane._tabContextMenu
  const archive = popup._items[0].items[0]
  expect(archive.key).not.toBe('close')
  expect(popup._items.some((entry: any) => entry.key === 'close')).toBe(true)
  popup._onSelect(archive.key)
  expect(execute).toHaveBeenCalledWith('close')
  expect(manager.hasItem('draft')).toBe(true)
  view.dispose()
  manager.dispose()
})
