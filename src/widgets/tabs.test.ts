import { afterEach, describe, expect, it, vi } from 'vitest'
import { PipelineOwner, type BoxConstraints } from '../core/render_object'
import { PopupManager } from '../core/popup_manager'
import { TextMeasurer } from '../core/text_measurer'
import { PaintContext } from '../rendering/paint_context'
import { deriveTabsStyle } from '../theme/component_styles'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { colorToCSS } from '../theme/theme'
import { MenuPopup } from './menu_popup'
import { RenderTabs } from './tabs'
import { DrawList } from '../rendering/draw_list'
import { SilverLightTheme, GraphiteDarkTheme } from '../theme/modern_theme'

const constraints: BoxConstraints = {
  minWidth: 0,
  maxWidth: 200,
  minHeight: 0,
  maxHeight: 40,
}

function createPaintContext(): PaintContext {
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
    rect: vi.fn(),
    clip: vi.fn(),
  } as unknown as CanvasRenderingContext2D
  return new PaintContext(ctx)
}

function createTabs(): RenderTabs {
  return new RenderTabs({
    tabs: [
      { key: 'a', label: 'A' },
      { key: 'b', label: 'B' },
    ],
    activeKey: 'a',
  })
}

function createRecordingPaintContext(): {
  context: PaintContext
  fillStyles: string[]
  roundRects: unknown[][]
} {
  let fillStyle = ''
  const fillStyles: string[] = []
  const roundRects: unknown[][] = []
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn(() => fillStyles.push(fillStyle)),
    strokeRect: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn((...args: unknown[]) => roundRects.push(args)),
    fill: vi.fn(() => fillStyles.push(fillStyle)),
    stroke: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 10 })),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    set fillStyle(value: string) { fillStyle = value },
    get fillStyle() { return fillStyle },
    set strokeStyle(_value: string) {},
    get strokeStyle() { return '' },
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D
  return {
    context: new PaintContext(ctx, ImGuiDarkTheme),
    fillStyles,
    roundRects,
  }
}

function createGeometryRecordingPaintContext(): {
  context: PaintContext
  fillRects: unknown[][]
} {
  const fillRects: unknown[][] = []
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    fillRect: vi.fn((...args: unknown[]) => fillRects.push(args)),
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
    rect: vi.fn(),
    clip: vi.fn(),
    set fillStyle(_value: string) {},
    get fillStyle() { return '' },
    set strokeStyle(_value: string) {},
    get strokeStyle() { return '' },
    lineWidth: 1,
    font: '',
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'middle' as CanvasTextBaseline,
  } as unknown as CanvasRenderingContext2D
  return {
    context: new PaintContext(ctx, ImGuiDarkTheme),
    fillRects,
  }
}

afterEach(() => {
  PopupManager.instance.dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('RenderTabs runtime invalidation', () => {
  it('reuses natural widths until a label, decoration or font generation changes', () => {
    const tabs = createTabs()
    const measure = vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    tabs.layout(constraints, false, { theme: SilverLightTheme })
    const first = tabs.tabRect('a')!.width
    measure.mockClear()
    tabs.tabRect('a')
    tabs.tabRect('b')
    expect(measure).not.toHaveBeenCalled()
    tabs.tabs[0]!.label = 'Longer'
    const wider = tabs.tabRect('a')!.width
    expect(wider).toBeGreaterThan(first)
    tabs.tabs[0]!.closable = true
    expect(tabs.tabRect('a')!.width).toBeGreaterThan(wider)
    measure.mockClear()
    TextMeasurer.clearCache()
    tabs.tabRect('a')
    expect(measure).toHaveBeenCalled()
    tabs.dispose()
  })

  it('coalesces rapid tab changes and limits animation damage to the indicator band', () => {
    const time = vi.spyOn(performance, 'now').mockReturnValue(100)
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const tabs = createTabs()
    tabs.layout(constraints)
    const invalidation = vi.spyOn(tabs, 'markNeedsPaint')
    tabs.activeKey = 'b'
    const animation = (tabs as any)._underlineAnim
    expect(animation.isAnimating).toBe(true)
    const rect = invalidation.mock.calls.find(([area]) => area)?.[0]
    expect(rect!.height).toBeLessThan(tabs.size.height)
    time.mockReturnValue(130)
    tabs.activeKey = 'a'
    expect(animation.isAnimating).toBe(false)
    expect(animation.value).toBe(1)
    time.mockReturnValue(650)
    tabs.activeKey = 'b'
    expect(animation.isAnimating).toBe(true)
    tabs.dispose()
  })

  it.each([SilverLightTheme, GraphiteDarkTheme])('only accents the active dock group and interpolates the underline', theme => {
    const tabs = createTabs()
    const context = new PaintContext(createPaintContext().ctx, theme)
    tabs.layout(constraints, false, { theme })
    const fills = vi.spyOn(DrawList.prototype, 'fillRect')
    const paint = () => {
      fills.mockClear()
      tabs.performPaint(context, { x: 0, y: 0 })
      return fills.mock.calls.find(call => call[4] === deriveTabsStyle(theme).indicatorBg)?.[0]
    }
    tabs.paneActive = false
    expect(paint()).toBeUndefined()
    tabs.paneActive = true
    const start = paint()!
    tabs.activeKey = 'b'
    const anim = (tabs as any)._underlineAnim
    vi.spyOn(anim, 'isAnimating', 'get').mockReturnValue(true)
    vi.spyOn(anim, 'value', 'get').mockReturnValue(0.5)
    const halfway = paint()!
    expect(halfway).toBeGreaterThan(start)
    expect(halfway).toBeLessThan(tabs.tabRect('b')!.x)
    tabs.dispose()
  })

  it.each([1, 2, 3])('keeps its border flush with the background at DPR %s', dpr => {
    const tabs = new RenderTabs({ tabs: [], activeKey: '' })
    tabs.size = { width: 100, height: 32 }
    const context = createPaintContext()
    context.ctx.getTransform = () => ({ a: dpr, d: dpr, e: 0, f: 0 }) as DOMMatrix

    tabs.performPaint(context, { x: 8, y: 8 })

    const [x, y, width, height] = vi.mocked(context.ctx.strokeRect).mock.calls.at(-1)!
    expect({ left: x - 0.5, top: y - 0.5, right: x + width + 0.5, bottom: y + height + 0.5 })
      .toEqual({ left: 8, top: 8, right: 108, bottom: 40 })
    tabs.dispose()
  })

  it('exposes the resolved global tab rectangle for Canvas interaction tests', () => {
    const tabs = createTabs()
    tabs.layout(constraints)

    expect(tabs.tabRect('a')).toMatchObject({ x: 0, y: 0, height: tabs.size.height })
    expect(tabs.tabRect('b')!.x).toBeGreaterThan(tabs.tabRect('a')!.x)
    expect(tabs.tabRect('missing')).toBeUndefined()
    tabs.dispose()
  })

  it('schedules paint through PipelineOwner when activeKey changes after attach', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const tabs = createTabs()
    tabs.attach(owner)
    tabs.layout(constraints)
    tabs.paint(createPaintContext(), { x: 0, y: 0 })

    tabs.activeKey = 'b'

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(tabs.needsPaint).toBe(true)
    tabs.dispose()
  })

  it('schedules hover paints through PipelineOwner without an onRepaint callback', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const tabs = createTabs()
    tabs.attach(owner)
    tabs.layout(constraints)
    tabs.paint(createPaintContext(), { x: 0, y: 0 })

    tabs.onPointerMove({ pointerId: 1, position: { x: 10, y: 10 }, type: 'move' })

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    expect(tabs.needsPaint).toBe(true)
    tabs.dispose()
  })

  it('schedules underline animation paints through PipelineOwner on animation ticks', () => {
    let nextFrameId = 1
    const frames = new Map<number, FrameRequestCallback>()
    vi.stubGlobal('requestAnimationFrame', vi.fn((callback: FrameRequestCallback) => {
      const frameId = nextFrameId++
      frames.set(frameId, callback)
      return frameId
    }))
    vi.stubGlobal('cancelAnimationFrame', vi.fn((frameId: number) => {
      frames.delete(frameId)
    }))

    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const tabs = createTabs()
    tabs.attach(owner)
    tabs.layout(constraints)
    tabs.paint(createPaintContext(), { x: 0, y: 0 })

    tabs.onPointerDown({ pointerId: 1, position: { x: 40, y: 10 }, type: 'down' })

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    tabs.paint(createPaintContext(), { x: 0, y: 0 })
    owner.clearPaintRequests()
    onNeedPaint.mockClear()

    const firstFrame = frames.entries().next().value as [number, FrameRequestCallback] | undefined
    expect(firstFrame).toBeDefined()
    frames.delete(firstFrame![0])
    firstFrame![1](16)

    expect(onNeedPaint).toHaveBeenCalledTimes(1)
    tabs.dispose()
  })

  it('marks dirty when not attached', () => {
    const tabs = createTabs()

    tabs.activeKey = 'b'

    expect(tabs.needsPaint).toBe(true)
    tabs.dispose()
  })

  it('updates underline geometry when active tab changes externally', () => {
    const tabs = createTabs()
    const style = deriveTabsStyle(ImGuiDarkTheme)

    tabs.layout(constraints)
    expect((tabs as any)._tabRects(style)[0].x).toBe(style.stripStartInset)
    expect((tabs as any)._underlineTo).toBe(style.stripStartInset)
    expect((tabs as any)._underlineToW).toBeGreaterThan(0)

    tabs.activeKey = 'b'

    expect((tabs as any)._underlineTo).toBeGreaterThan(0)
    expect((tabs as any)._underlineToW).toBeGreaterThan(0)
  })

  it('does not reset underline animation or request paint when layout geometry is unchanged', () => {
    const onNeedPaint = vi.fn()
    const owner = new PipelineOwner({ onNeedPaint })
    const tabs = createTabs()

    tabs.attach(owner)
    tabs.layout(constraints)
    tabs.paint(createPaintContext(), { x: 0, y: 0 })
    owner.clearPaintRequests()
    onNeedPaint.mockClear()

    tabs.markNeedsLayout()
    owner.flushLayout()

    expect(onNeedPaint).not.toHaveBeenCalled()
    tabs.dispose()
  })

  it('paints active tabs as part of the workspace surface', () => {
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
      ],
      activeKey: 'b',
    })
    tabs.layout(constraints, false, { theme: ImGuiDarkTheme })
    const style = deriveTabsStyle(ImGuiDarkTheme)
    tabs.onPointerMove({ pointerId: 1, position: { x: style.stripStartInset + 1, y: 10 }, type: 'move' })
    const painted = createRecordingPaintContext()

    tabs.paint(painted.context, { x: 0, y: 0 })

    const stripStyle = colorToCSS(style.barBg)
    const hoverStyle = colorToCSS(style.tabBg.hoveredBg!)
    const activeStyle = colorToCSS(style.activeTabBg)
    const stripIndex = painted.fillStyles.indexOf(stripStyle)
    const hoverIndex = painted.fillStyles.indexOf(hoverStyle)
    const activeIndex = painted.fillStyles.indexOf(activeStyle)

    expect(stripIndex).toBeGreaterThanOrEqual(0)
    expect(hoverIndex).toBeGreaterThan(stripIndex)
    expect(activeIndex).toBeGreaterThan(hoverIndex)
    expect(style.tabRadius).toBe(Math.min(6, ImGuiDarkTheme.frameRounding))
    expect(style.indicatorHeight).toBe(2)
    expect(style.activeTabBg).toEqual(ImGuiDarkTheme.surfaceContent)
  })

  it('targets the label actually drawn under a local theme for hover, activation and context menu', () => {
    const onTabClose = vi.fn()
    const onTabContextMenu = vi.fn()
    const tabs = new RenderTabs({
      tabs: ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'].map(key => ({
        key, label: key, tooltip: key, closable: true,
      })),
      activeKey: 'echo', onTabClose, onTabContextMenu,
    })
    const theme = { ...ImGuiDarkTheme, fontSize: 11 }
    tabs.attach(new PipelineOwner({}, ImGuiDarkTheme))
    tabs.offset = { x: 32, y: 6 }
    tabs.layout({ ...constraints, maxWidth: 700 }, false, { theme })
    const paint = createPaintContext().setTheme(theme)
    tabs.paint(paint, tabs.globalOffset)
    const [, x, y] = vi.mocked(paint.ctx.fillText).mock.calls.find(([text]) => text === 'foxtrot')!
    const position = { x: x + 2, y }
    tabs.measure({ ...constraints, maxWidth: 100 }, { theme: ImGuiLightTheme })
    tabs.onPointerMove({ pointerId: 1, position, type: 'move' })
    expect(tabs.tooltip).toBe('foxtrot')
    tabs.onPointerDown({ pointerId: 1, position, type: 'down' })
    tabs.onPointerUp({ pointerId: 1, position, type: 'up' })
    expect(tabs.activeKey).toBe('foxtrot')
    expect(onTabClose).not.toHaveBeenCalled()
    tabs.onContextMenu(position)
    expect(onTabContextMenu).toHaveBeenCalledWith('foxtrot', position)
    tabs.dispose()
  })

  it('keeps local label positions but uses the current colors on an independent paint', () => {
    const owner = new PipelineOwner({}, ImGuiLightTheme)
    const tabs = new RenderTabs({
      tabs: ['Alpha', 'Beta', 'Gamma'].map(key => ({ key, label: key })),
      activeKey: 'Alpha',
    })
    tabs.attach(owner)
    const local = { ...ImGuiDarkTheme, fontSize: 11 }
    tabs.layout({ ...constraints, maxWidth: 420 }, false, { theme: local })
    const painted = createRecordingPaintContext()
    const text = vi.mocked(painted.context.ctx.fillText)
    tabs.paint(painted.context.setTheme(local), { x: 0, y: 0 })
    const original = [...text.mock.calls]
    expect(original).toHaveLength(3)
    text.mockClear()
    painted.fillStyles.length = 0
    tabs.markNeedsPaint()
    owner.paintWithRequestTracking(() => tabs.paint(painted.context.setTheme(owner.theme), tabs.globalOffset))
    expect(text.mock.calls).toEqual(original)
    expect(painted.fillStyles).toContain(colorToCSS(deriveTabsStyle(ImGuiLightTheme).barBg))
    tabs.dispose()
  })

  it('lists exactly the hidden labels in the local overflow menu', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation((_label, fontSize) => fontSize * 4)
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme, viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const tabs = new RenderTabs({
      tabs: ['A', 'B', 'C', 'D'].map(key => ({ key, label: key })),
      activeKey: 'A',
    })
    const theme = { ...ImGuiDarkTheme, fontSize: 20 }
    tabs.attach(new PipelineOwner({}, ImGuiDarkTheme))
    tabs.layout({ ...constraints, maxWidth: 250 }, false, { theme })
    const paint = createPaintContext().setTheme(theme)
    tabs.paint(paint, { x: 0, y: 0 })
    const shown = vi.mocked(paint.ctx.fillText).mock.calls.map(([text]) => text)
    expect(shown.sort()).toEqual(['A', 'B'])
    tabs.onPointerDown({ pointerId: 1, position: { x: 240, y: 10 }, type: 'down' })
    const menu = PopupManager.instance.current as MenuPopup
    menu.paint(createPaintContext())
    expect(menu.debugPaintedItems().map(item => item.key)).toEqual(['tab:C', 'tab:D'])
    tabs.layout({ ...constraints, maxWidth: 700 }, false, { theme })
    expect(PopupManager.instance.current).toBeNull()
    tabs.dispose()
  })

  it('only exposes close hit targets for active or hovered tabs', () => {
    const onTabClose = vi.fn()
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'Alpha', closable: true },
        { key: 'b', label: 'Beta', closable: true },
      ],
      activeKey: 'a',
      onTabClose,
    })
    tabs.layout({ minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    const style = deriveTabsStyle(ImGuiDarkTheme)
    const layout = (tabs as any)._visibleTabLayout(style) as {
      rects: Array<{ x: number; w: number }>
    }
    const inactiveRect = layout.rects[1]!
    const closeX = inactiveRect.x + inactiveRect.w - style.closeButtonSize + 1

    expect((tabs as any)._hitAtX(closeX, layout).close).toBe('')

    tabs.onPointerMove({ pointerId: 1, position: { x: closeX, y: 10 }, type: 'move' })

    expect((tabs as any)._hoveredClose).toBe('b')
    expect((tabs as any)._hitAtX(closeX, layout).close).toBe('b')
  })

  it('does not close inactive tabs from the close slot before hover exposes it', () => {
    const onTabClose = vi.fn()
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'Alpha', closable: true },
        { key: 'b', label: 'Beta', closable: true },
      ],
      activeKey: 'a',
      onTabClose,
    })
    tabs.layout({ minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    const style = deriveTabsStyle(ImGuiDarkTheme)
    const layout = (tabs as any)._visibleTabLayout(style) as {
      rects: Array<{ x: number; w: number }>
    }
    const inactiveRect = layout.rects[1]!
    const closeX = inactiveRect.x + inactiveRect.w - style.closeButtonSize + 1

    tabs.onPointerDown({ pointerId: 1, position: { x: closeX, y: 10 }, type: 'down' })
    expect(onTabClose).not.toHaveBeenCalled()

    tabs.onPointerUp({ pointerId: 1, position: { x: closeX, y: 10 }, type: 'up' })
    tabs.onPointerMove({ pointerId: 1, position: { x: closeX, y: 10 }, type: 'move' })
    tabs.onPointerDown({ pointerId: 2, position: { x: closeX, y: 10 }, type: 'down' })

    expect(onTabClose).toHaveBeenCalledWith('b')
  })

  it('moves overflowing tabs into a menu while keeping the active tab visible', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 12)
    const onTabChange = vi.fn()
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'Alpha Page' },
        { key: 'b', label: 'Beta Page' },
        { key: 'c', label: 'Gamma Page' },
        { key: 'd', label: 'Delta Page' },
        { key: 'e', label: 'Epsilon Page' },
      ],
      activeKey: 'e',
      onTabChange,
    })
    tabs.layout({ minWidth: 0, maxWidth: 260, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    const style = deriveTabsStyle(ImGuiDarkTheme)
    const layout = (tabs as any)._visibleTabLayout(style) as {
      rects: Array<unknown | undefined>
      overflowRect: { x: number; w: number } | null
      overflowTabs: Array<{ key: string }>
    }

    expect(layout.overflowRect).not.toBeNull()
    expect(layout.rects[4]).toBeDefined()
    expect(layout.overflowTabs.map(tab => tab.key)).toContain('a')

    vi.stubGlobal('window', {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    tabs.onPointerDown({
      pointerId: 1,
      position: { x: layout.overflowRect!.x + layout.overflowRect!.w / 2, y: 10 },
      type: 'down',
    })

    const popup = PopupManager.instance.current as any
    expect(popup).toBeInstanceOf(MenuPopup)
    const popupState = popup.debugState(PopupManager.instance.context)
    PopupManager.instance.handlePointerDown({
      pointerId: 1,
      position: { x: popupState.pos.x + 8, y: popupState.pos.y + popupState.itemHeight / 2 },
      type: 'down',
    })

    expect(onTabChange).toHaveBeenCalledWith(layout.overflowTabs[0]!.key)
  })

  it.each(['icon-strip', 'menu'] as const)('fits the active tab and retains the original tooltip in %s mode', mode => {
    const measure = vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 9)
    const label = 'Properties and preferences'
    const tabs = new RenderTabs({ tabs: [{ key: 'p', label, icon: 'settings', closable: true }],
      activeKey: 'p', overflowMode: mode })
    const style = deriveTabsStyle(ImGuiDarkTheme)
    tabs.layout({ ...constraints, maxWidth: 150 }, false, { theme: ImGuiDarkTheme })
    const layout = tabs['_visibleTabLayout'](style)
    const rect = layout.rects[0]!
    expect(rect.fittedLabel).toMatch(/\.\.\.$/)
    expect(tabs['_hitAtX'](rect.x + 3, layout).tooltip).toBe(label)
    measure.mockClear()
    tabs['_visibleTabLayout'](style)
    expect(measure).not.toHaveBeenCalled()
    tabs.tabs[0]!.tooltip = 'Custom'
    expect(tabs['_hitAtX'](rect.x + 3, layout).tooltip).toBe('Custom')
    tabs.layout({ ...constraints, maxWidth: 440 }, false, { theme: ImGuiDarkTheme })
    expect(tabs['_visibleTabLayout'](style).rects[0]?.fittedLabel).toBeUndefined()
    tabs.dispose()
  })

  it('uses a compact icon strip instead of an overflow menu when requested', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 12)
    const onTabChange = vi.fn()
    const onTabClose = vi.fn()
    const tabs = new RenderTabs({
      tabs: [
        { key: 'solution', label: 'Solution Explorer', icon: 'folder', closable: true },
        { key: 'toolbox', label: 'Toolbox', icon: 'toolbox', closable: true },
        { key: 'properties', label: 'Properties', icon: 'settings', closable: true },
        { key: 'output', label: 'Output', icon: 'document', closable: true },
      ],
      activeKey: 'solution',
      overflowMode: 'icon-strip',
      onTabChange,
      onTabClose,
    })
    tabs.layout({ minWidth: 0, maxWidth: 96, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    const layout = (tabs as any)._visibleTabLayout(deriveTabsStyle(ImGuiDarkTheme)) as {
      rects: Array<{ x: number; w: number; compact?: boolean } | undefined>
      overflowRect: { x: number; w: number } | null
      overflowTabs: Array<{ key: string }>
    }

    expect(layout.overflowRect).toBeNull()
    expect(layout.overflowTabs).toEqual([])
    expect(layout.rects).toHaveLength(4)
    expect(layout.rects.every(rect => rect?.compact === true)).toBe(true)

    const target = layout.rects[2]!
    const position = { x: target.x + target.w / 2, y: 10 }
    tabs.onPointerMove({ pointerId: 1, position, type: 'move' })
    tabs.onPointerDown({
      pointerId: 1,
      position,
      type: 'down',
    })
    tabs.onPointerUp({ pointerId: 1, position, type: 'up' })

    expect(onTabChange).toHaveBeenCalledWith('properties')
    expect(onTabClose).not.toHaveBeenCalled()
    expect(PopupManager.instance.current).toBeNull()
  })

  it('keeps the active icon-strip tab readable when space allows', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 10)
    const tabs = new RenderTabs({
      tabs: [
        { key: 'solution', label: 'Solution', icon: 'folder' },
        { key: 'toolbox', label: 'Toolbox', icon: 'toolbox' },
        { key: 'properties', label: 'Properties', icon: 'settings' },
      ],
      activeKey: 'solution',
      overflowMode: 'icon-strip',
    })
    const style = deriveTabsStyle(ImGuiDarkTheme)
    tabs.layout({ minWidth: 0, maxWidth: 150, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })

    let layout = (tabs as any)._visibleTabLayout(style) as {
      rects: Array<{ compact?: boolean } | undefined>
    }
    expect(layout.rects[0]?.compact).toBeUndefined()
    expect(layout.rects[1]?.compact).toBe(true)
    expect(layout.rects[2]?.compact).toBe(true)

    tabs.activeKey = 'toolbox'
    layout = (tabs as any)._visibleTabLayout(style) as {
      rects: Array<{ compact?: boolean } | undefined>
    }
    expect(layout.rects[0]?.compact).toBe(true)
    expect(layout.rects[1]?.compact).toBeUndefined()
    expect(layout.rects[2]?.compact).toBe(true)
  })

  it('dismisses the overflow menu when disabled', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 12)
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'Alpha Page' },
        { key: 'b', label: 'Beta Page' },
        { key: 'c', label: 'Gamma Page' },
        { key: 'd', label: 'Delta Page' },
        { key: 'e', label: 'Epsilon Page' },
      ],
      activeKey: 'e',
    })
    tabs.layout({ minWidth: 0, maxWidth: 260, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    const layout = (tabs as any)._visibleTabLayout(deriveTabsStyle(ImGuiDarkTheme)) as {
      overflowRect: { x: number; w: number } | null
    }
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))

    tabs.onPointerDown({
      pointerId: 1,
      position: { x: layout.overflowRect!.x + layout.overflowRect!.w / 2, y: 10 },
      type: 'down',
    })
    expect(PopupManager.instance.current).toBeInstanceOf(MenuPopup)

    tabs.disabled = true

    expect(PopupManager.instance.current).toBeNull()
    expect((tabs as any)._overflowPopup).toBeNull()
    tabs.dispose()
  })

  it('clears focus and pointer state and ignores input when disabled dynamically', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const onTabChange = vi.fn()
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
      ],
      activeKey: 'a',
      onTabChange,
    })
    tabs.layout(constraints)

    tabs.focusIn()
    tabs.onPointerMove({ pointerId: 1, position: { x: 40, y: 10 }, type: 'move' })
    tabs.onPointerDown({
      pointerId: 1,
      position: { x: 10, y: 10 },
      type: 'down',
      setPointerCapture: vi.fn(),
      releasePointerCapture: vi.fn(),
    })

    expect(tabs.isFocused).toBe(true)
    expect((tabs as any)._hoveredTab).toBe('b')
    expect((tabs as any)._pressedTab).toBe('a')

    tabs.disabled = true

    expect(tabs.isFocused).toBe(false)
    expect((tabs as any)._hoveredTab).toBe('')
    expect((tabs as any)._hoveredClose).toBe('')
    expect((tabs as any)._hoveredOverflow).toBe(false)
    expect((tabs as any)._pressedTab).toBe('')

    tabs.onPointerMove({ pointerId: 1, position: { x: 40, y: 10 }, type: 'move' })
    tabs.onPointerUp({ pointerId: 1, position: { x: 40, y: 10 }, type: 'up' })

    const right = { key: 'ArrowRight', preventDefault: vi.fn() } as unknown as KeyboardEvent

    expect(tabs.onKeyDown(right)).toBe(false)
    expect((tabs as any)._hoveredTab).toBe('')
    expect(tabs.activeKey).toBe('a')
    expect(onTabChange).not.toHaveBeenCalled()

    tabs.dispose()
  })

  it('does not close a clipped tab when its close button is not visible', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 14)
    const onTabClose = vi.fn()
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'Alpha Page', closable: true },
        { key: 'b', label: 'Beta Page', closable: true },
      ],
      activeKey: 'b',
      onTabClose,
    })
    tabs.layout({ minWidth: 0, maxWidth: 45, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    const style = deriveTabsStyle(ImGuiDarkTheme)
    const layout = (tabs as any)._visibleTabLayout(style) as {
      rects: Array<{ x: number; w: number } | undefined>
    }
    const activeRect = layout.rects[1]!

    expect(activeRect.w).toBeLessThan(style.closeButtonSize)

    tabs.onPointerDown({
      pointerId: 1,
      position: { x: activeRect.x + Math.max(0, activeRect.w - 1), y: 10 },
      type: 'down',
    })

    expect(onTabClose).not.toHaveBeenCalled()
  })

  it('recomputes layout from the owner theme after a theme change', () => {
    const onNeedLayout = vi.fn()
    const owner = new PipelineOwner({ onNeedLayout }, ImGuiDarkTheme)
    const tabs = createTabs()
    tabs.attach(owner)
    tabs.layout(constraints)
    const beforeHeight = tabs.size.height
    onNeedLayout.mockClear()

    owner.setTheme({
      ...ImGuiLightTheme,
      fontSize: ImGuiLightTheme.fontSize + 2,
      panelHeaderHeight: ImGuiLightTheme.panelHeaderHeight + 4,
    })
    tabs.markNeedsLayout()

    expect(onNeedLayout).toHaveBeenCalledTimes(1)
    expect(tabs.needsLayout).toBe(true)
    owner.flushLayout()
    expect(tabs.size.height).toBeGreaterThan(beforeHeight)
    tabs.dispose()
  })

  it('switches active tabs from keyboard arrows', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const tabs = createTabs()
    const right = { key: 'ArrowRight', preventDefault: vi.fn() } as unknown as KeyboardEvent
    tabs.focusIn()

    expect(tabs.onKeyDown(right)).toBe(true)
    expect(tabs.activeKey).toBe('b')
  })

  it('activates tabs on pointer down and does not roll back on cancel', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const onTabChange = vi.fn()
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
      ],
      activeKey: 'a',
      onTabChange,
    })
    tabs.layout(constraints)

    tabs.onPointerDown({
      pointerId: 1,
      position: { x: 40, y: 10 },
      type: 'down',
      setPointerCapture: vi.fn(),
    })

    expect(tabs.activeKey).toBe('b')
    expect(onTabChange).toHaveBeenCalledWith('b')

    tabs.onPointerCancel({
      pointerId: 1,
      position: { x: 40, y: 10 },
      type: 'cancel',
      releasePointerCapture: vi.fn(),
    })

    expect(tabs.activeKey).toBe('b')
    expect(onTabChange).toHaveBeenCalledTimes(1)
    tabs.dispose()
  })

  it('routes context menu requests for tab headers and declines empty strip space', () => {
    const onTabContextMenu = vi.fn()
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
      ],
      activeKey: 'a',
      onTabContextMenu,
    })
    tabs.layout(constraints)

    expect(tabs.onContextMenu({ x: 40, y: 10 })).toBe(true)
    expect(onTabContextMenu).toHaveBeenCalledWith('b', { x: 40, y: 10 })

    onTabContextMenu.mockClear()
    expect(tabs.onContextMenu({ x: 190, y: 10 })).toBe(false)
    expect(onTabContextMenu).not.toHaveBeenCalled()
    tabs.dispose()
  })

  it('lets tab context menu callbacks decline handling', () => {
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
      ],
      activeKey: 'a',
      onTabContextMenu: () => false,
    })
    tabs.layout(constraints)

    expect(tabs.onContextMenu({ x: 40, y: 10 })).toBe(false)
    tabs.dispose()
  })

  it('does not consume tab context menu requests without a handler', () => {
    const tabs = createTabs()
    tabs.layout(constraints)

    expect(tabs.onContextMenu({ x: 40, y: 10 })).toBe(false)
    expect((tabs as any)._hoveredTab).toBe('')
    tabs.dispose()
  })

  it.each([
    ['a', 'c', 3],
    ['c', 'b', 2],
    ['b', 'b', -1],
  ] as const)('uses full indices across a hidden tab when dragging %s to %s', (source, target, index) => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(label => label.length > 1 ? 400 : 30)
    const reorder = vi.fn()
    const tabs = new RenderTabs({
      tabs: ['a', 'hidden', 'b', 'c'].map(key => ({ key, label: key })),
      activeKey: source, onTabReorder: reorder,
    })
    tabs.layout(constraints)
    expect(tabs.tabRect('hidden')).toBeUndefined()
    const point = (key: string, ratio: number) => {
      const rect = tabs.tabRect(key)!
      return { x: rect.x + rect.width * ratio, y: 10 }
    }
    const position = point(target, source === 'a' ? 0.8 : 0.2)
    tabs.onPointerDown({ pointerId: 1, position: point(source, 0.5), type: 'down' })
    tabs.onPointerMove({ pointerId: 1, position, type: 'move' })
    tabs.onPointerUp({ pointerId: 1, position, type: 'up' })
    if (index < 0) expect(reorder).not.toHaveBeenCalled()
    else expect(reorder).toHaveBeenCalledWith(source, index)
    tabs.dispose()
  })

  it('fires tab reorder callbacks when dragging a tab to a new index', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const onTabReorder = vi.fn()
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
        { key: 'c', label: 'C' },
      ],
      activeKey: 'a',
      onTabReorder,
    })

    tabs.layout(constraints)
    tabs.onPointerDown({
      pointerId: 1,
      position: { x: 40, y: 10 },
      type: 'down',
      setPointerCapture: vi.fn(),
    })
    tabs.onPointerMove({
      pointerId: 1,
      position: { x: 5, y: 10 },
      type: 'move',
    })
    tabs.onPointerUp({
      pointerId: 1,
      position: { x: 5, y: 10 },
      type: 'up',
      releasePointerCapture: vi.fn(),
    })

    expect(onTabReorder).toHaveBeenCalledWith('b', 0)
  })

  it('does not let mouse zero finish a touch zero tab drag', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const onTabReorder = vi.fn()
    const releasePointerCapture = vi.fn()
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
        { key: 'c', label: 'C' },
      ],
      activeKey: 'a',
      onTabReorder,
    })
    tabs.layout(constraints)

    tabs.onPointerDown({
      pointerId: 0,
      pointerType: 'touch',
      position: { x: 40, y: 10 },
      type: 'down',
      setPointerCapture: vi.fn(),
      releasePointerCapture,
    })
    tabs.onPointerMove({
      pointerId: 0,
      pointerType: 'mouse',
      position: { x: 5, y: 10 },
      type: 'move',
    })
    tabs.onPointerUp({
      pointerId: 0,
      pointerType: 'mouse',
      position: { x: 5, y: 10 },
      type: 'up',
    })

    expect(onTabReorder).not.toHaveBeenCalled()
    expect((tabs as any)._dragPointerKey).toBe('touch:0')

    tabs.onPointerMove({
      pointerId: 0,
      pointerType: 'touch',
      position: { x: 5, y: 10 },
      type: 'move',
    })
    tabs.onPointerUp({
      pointerId: 0,
      pointerType: 'touch',
      position: { x: 5, y: 10 },
      type: 'up',
    })

    expect(onTabReorder).toHaveBeenCalledWith('b', 0)
    expect(releasePointerCapture).toHaveBeenCalledOnce()
    tabs.dispose()
  })

  it('paints an insertion marker while dragging a tab within the header strip', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
        { key: 'c', label: 'C' },
      ],
      activeKey: 'a',
    })
    tabs.layout(constraints)
    tabs.onPointerDown({
      pointerId: 1,
      position: { x: 40, y: 10 },
      type: 'down',
      setPointerCapture: vi.fn(),
    })
    tabs.onPointerMove({ pointerId: 1, position: { x: 5, y: 10 }, type: 'move' })
    const painted = createGeometryRecordingPaintContext()

    tabs.paint(painted.context, { x: 0, y: 0 })

    expect(painted.fillRects.some(args => args[2] === 2)).toBe(true)
    tabs.dispose()
  })

  it('releases captured pointer and cancels drag when disabled during a tab drag', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const releasePointerCapture = vi.fn()
    const onTabDragCancel = vi.fn()
    const tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
      ],
      activeKey: 'a',
      onTabDragCancel,
    })
    tabs.layout(constraints)

    tabs.onPointerDown({
      pointerId: 1,
      position: { x: 40, y: 10 },
      type: 'down',
      setPointerCapture: vi.fn(),
      releasePointerCapture,
    })
    tabs.onPointerMove({ pointerId: 1, position: { x: 5, y: 10 }, type: 'move' })
    tabs.disabled = true

    expect(releasePointerCapture).toHaveBeenCalledTimes(1)
    expect(onTabDragCancel).toHaveBeenCalledWith('b', { x: 5, y: 10 })
    expect((tabs as any)._dragPointerKey).toBeUndefined()
    expect((tabs as any)._pressedTab).toBe('')
    tabs.dispose()
  })

  it('releases captured pointer when disposed during a tab drag', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const releasePointerCapture = vi.fn()
    const tabs = createTabs()
    tabs.layout(constraints)

    tabs.onPointerDown({
      pointerId: 1,
      position: { x: 40, y: 10 },
      type: 'down',
      setPointerCapture: vi.fn(),
      releasePointerCapture,
    })
    tabs.dispose()

    expect(releasePointerCapture).toHaveBeenCalledTimes(1)
  })

  it('does not emit an obsolete drag position after drag start re-enters move', () => {
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1))
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const positions: number[] = []
    let nested = false
    let tabs!: RenderTabs
    tabs = new RenderTabs({
      tabs: [
        { key: 'a', label: 'A' },
        { key: 'b', label: 'B' },
      ],
      activeKey: 'a',
      onTabDragStart: () => {
        if (nested) return
        nested = true
        tabs.onPointerMove({
          pointerId: 1,
          position: { x: 10, y: 10 },
          type: 'move',
        })
      },
      onTabDragMove: (_key, position) => positions.push(position.x),
    })
    tabs.layout(constraints)
    tabs.onPointerDown({
      pointerId: 1,
      position: { x: 40, y: 10 },
      type: 'down',
      setPointerCapture: vi.fn(),
    })

    tabs.onPointerMove({
      pointerId: 1,
      position: { x: 5, y: 10 },
      type: 'move',
    })

    expect(positions).toEqual([10])
    tabs.dispose()
  })
})

it('hands a click to the active document and preserves default tab focus for non-participants', () => {
  const handoff = vi.fn((key: string) => key === 'editor')
  const tabs = new RenderTabs({ tabs: [{ key: 'editor', label: 'Editor' }], activeKey: 'editor', onTabPointerFocus: handoff })
  const focus = vi.spyOn(tabs, 'requestFocus').mockReturnValue(true)
  tabs.attach(new PipelineOwner({}, ImGuiDarkTheme))
  tabs.layout(constraints, false, { theme: ImGuiDarkTheme })
  const position = { x: 20, y: 10 }
  const click = () => {
    tabs.onPointerDown({ pointerId: 1, position, type: 'down' })
    tabs.onPointerUp({ pointerId: 1, position, type: 'up' })
  }
  click()
  expect(handoff).toHaveBeenCalledWith('editor')
  expect(focus).not.toHaveBeenCalled()
  handoff.mockReturnValue(false)
  click()
  expect(focus).toHaveBeenCalledOnce()
  tabs.dispose()
})

it('fits all tabs including close and dirty markers at the measured intrinsic width', () => {
  const tabs = new RenderTabs({ activeKey: 'a', tabs: [
    { key: 'a', label: '城市笔记.md', closable: true },
    { key: 'b', label: 'Other.md', closable: true, icon: 'document' },
  ] })
  const owner = new PipelineOwner()
  tabs.attach(owner)
  try {
    const clean = tabs.naturalWidth(owner.layoutContext)
    tabs.tabs[1]!.dirty = true
    const dirty = tabs.naturalWidth(owner.layoutContext)
    expect(dirty).toBeGreaterThan(clean)
    tabs.layout({ ...constraints, maxWidth: dirty })
    const last = tabs.tabRect('b')!
    expect(Math.ceil(last.x + last.width)).toBe(dirty)
    tabs.layout({ ...constraints, maxWidth: 90 })
    expect(tabs.naturalWidth(owner.layoutContext)).toBe(dirty)
    expect(tabs.tabRect('a')).toBeDefined()
  } finally { tabs.dispose() }
})
