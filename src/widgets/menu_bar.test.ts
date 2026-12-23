import { afterEach, describe, expect, it, vi } from 'vitest'
import { PipelineOwner, type BoxConstraints } from '../core/render_object'
import { PaintContext } from '../rendering/paint_context'
import { TextMeasurer } from '../core/text_measurer'
import { PopupManager } from '../core/popup_manager'
import { EventDispatcher } from '../gestures/recognizers'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { deriveContextMenuStyle, deriveMenuBarStyle, resolveBgColor, resolveTextColor } from '../theme/component_styles'
import { colorToCSS } from '../theme/theme'
import { RenderMenuBar } from './menu_bar'
import { MenuPopup } from './menu_popup'
import { RenderWindow } from './window'

const constraints: BoxConstraints = {
  minWidth: 0,
  maxWidth: 400,
  minHeight: 0,
  maxHeight: 40,
}

function createPaintContext(theme = ImGuiDarkTheme): PaintContext {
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
  } as unknown as CanvasRenderingContext2D
  return new PaintContext(ctx, theme)
}

function paintDropdown(dropdown: { paint: (context: PaintContext) => void }, theme = ImGuiDarkTheme): { fillStyles: string[]; textStyles: string[] } {
  const fillStyles: string[] = []
  const textStyles: string[] = []
  let fillStyle: unknown = ''
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(() => {
      if (typeof fillStyle === 'string' && fillStyle) fillStyles.push(fillStyle)
    }),
    stroke: vi.fn(),
    fillRect: vi.fn(() => {
      if (typeof fillStyle === 'string' && fillStyle) fillStyles.push(fillStyle)
    }),
    strokeRect: vi.fn(),
    fillText: vi.fn(() => {
      if (typeof fillStyle === 'string' && fillStyle) textStyles.push(fillStyle)
    }),
    measureText: vi.fn(() => ({ width: 10 })),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    set fillStyle(value: unknown) { fillStyle = value },
    get fillStyle() { return fillStyle as string },
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D
  dropdown.paint(new PaintContext(ctx, theme))
  return { fillStyles, textStyles }
}

function setPopupTestContext(theme = ImGuiDarkTheme, viewport = { width: 800, height: 600, dpr: 1 }): void {
  PopupManager.instance.setContextProvider(() => ({ theme, viewport }))
}

describe('RenderMenuBar', () => {
  afterEach(() => {
    PopupManager.disposeInstance()
    vi.restoreAllMocks()
  })

  it('keeps disabled menu labels separate from their enabled neighbour under a local theme', () => {
    setPopupTestContext()
    const menu = new RenderMenuBar({
      items: ['文件', '编辑', '结构', '布局', '视图', '开发'].map(label => ({
        label, key: label, disabled: label === '开发', items: [{ key: 'one', label: 'One' }],
      })),
    })
    const theme = { ...ImGuiDarkTheme, fontSize: 11, controlHeight: 22 }
    menu.attach(new PipelineOwner({}, ImGuiDarkTheme))
    menu.offset = { x: 47, y: 22 }
    menu.layout(constraints, false, { theme })
    const context = createPaintContext(theme)
    menu.paint(context, menu.globalOffset)
    const calls = vi.mocked(context.ctx.fillText).mock.calls
    const [, x, y] = calls.find(([label]) => label === '开发')!
    menu.onPointerDown({ pointerId: 1, type: 'down', position: { x: x - 10, y } })
    expect(PopupManager.instance.hasOverlays).toBe(false)
    const [, viewX] = calls.find(([label]) => label === '视图')!
    menu.onPointerDown({ pointerId: 1, type: 'down', position: { x: viewX, y } })
    expect(PopupManager.instance.current).toBeInstanceOf(MenuPopup)
    menu.dispose()
  })

  it('uses measured label width for top-level item hit testing', () => {
    const menu = new RenderMenuBar({
      items: [
        { key: 'display', label: '显示文本', items: [] },
        { key: 'style', label: '行样式', items: [] },
      ],
    })
    const style = deriveMenuBarStyle(ImGuiDarkTheme)
    const measureWidth = vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(label => {
      if (label === '显示文本') return 96
      if (label === '行样式') return 72
      return 40
    })

    menu.layout(constraints, false, { theme: ImGuiDarkTheme })

    expect((menu as any)._keyAt({ x: 90, y: style.height / 2 })).toBe('display')
    expect(measureWidth).toHaveBeenCalledWith('显示文本', style.fontSize, style.fontFamily)
  })

  it('closes an open dropdown during dispose', () => {
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [{ key: 'open', label: 'Open' }],
        },
      ],
    })

    menu.layout(constraints)
    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })

    expect(PopupManager.instance.hasOverlays).toBe(true)

    menu.dispose()

    expect(PopupManager.instance.hasOverlays).toBe(false)
  })

  it('opens below the menu bar when a tabbed window is laid out larger than its floating size', () => {
    setPopupTestContext()
    const window = new RenderWindow({ title: 'Page', width: 420, height: 300 })
    window.setPresentation('tabbed')
    const menu = new RenderMenuBar({
      items: [{
        key: 'view',
        label: 'View',
        items: Array.from({ length: 11 }, (_, i) => ({ key: String(i), label: String(i) })),
      }],
    })
    window.addChild(menu)
    window.layout({ minWidth: 0, maxWidth: 800, minHeight: 0, maxHeight: 600 })
    menu.offset = { x: 450, y: 175 }

    ;(menu as any)._openDropdown('view')
    const { pos } = (menu as any)._rootPopup.debugState()
    expect(pos.x).toBe(menu.globalOffset.x)
    expect(pos.y).toBe(menu.globalOffset.y + menu.size.height + 2)
    window.dispose()
  })

  it('derives dropdown bounds from the owning window without explicit canvas sync', () => {
    const window = new RenderWindow({
      title: 'Window',
      x: 100,
      y: 50,
      width: 220,
      height: 140,
    })
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'alpha',
          label: 'Alpha',
          items: [{ key: 'open', label: 'Open' }],
        },
        {
          key: 'beta',
          label: 'Beta',
          items: [{ key: 'save', label: 'Save' }],
        },
        {
          key: 'gamma',
          label: 'Gamma',
          items: [{ key: 'close', label: 'Close' }],
        },
        {
          key: 'tools',
          label: 'Tools',
          items: [{ key: 'inspect', label: 'Inspect' }],
        },
      ],
    })

    window.addChild(menu)
    window.layout({ minWidth: 0, maxWidth: 220, minHeight: 0, maxHeight: 140 })

    ;(menu as any)._openDropdown('tools')
    const dropdown = (menu as any)._rootPopup
    const bounds = {
      left: window.globalOffset.x + 4,
      right: window.globalOffset.x + window.windowWidth - 4,
      bottom: window.globalOffset.y + window.windowHeight - 4,
    }

    expect(dropdown).not.toBeNull()
    const state = dropdown.debugState()
    expect(state.pos.x).toBeGreaterThanOrEqual(bounds.left)
    expect(state.pos.x + state.menuWidth).toBeLessThanOrEqual(bounds.right)
    expect(state.pos.y + state.totalHeight).toBeLessThanOrEqual(bounds.bottom)

    window.dispose()
  })

  it('uses context-menu tokens for dropdown hover, danger text, and shortcuts from the paint context', () => {
    const owner = new PipelineOwner({}, ImGuiLightTheme)
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [
            {
              key: 'recent',
              label: 'Recent',
              items: [{ key: 'recent-a', label: 'A' }],
            },
            { key: 'delete', label: 'Delete', danger: true, shortcut: 'Del' },
            { key: 'copy', label: 'Copy', disabled: true },
          ],
        },
      ],
    })
    const style = deriveContextMenuStyle(ImGuiLightTheme)

    setPopupTestContext(ImGuiLightTheme)
    menu.attach(owner)
    menu.layout(constraints)
    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })
    const dropdown = (menu as any)._rootPopup
    ;(dropdown as any)._hoveredKey = 'delete'

    const painted = paintDropdown(dropdown, ImGuiLightTheme)

    expect(painted.fillStyles).toContain(colorToCSS(resolveBgColor(style.itemBg, 'hovered')))
    expect(painted.textStyles).toContain(colorToCSS(resolveTextColor(style.dangerItemText, 'hovered')))
    expect(painted.textStyles).toContain(colorToCSS(resolveTextColor(style.shortcutText, 'hovered')))
    expect(painted.textStyles).toContain(colorToCSS(resolveTextColor(style.itemText, 'disabled')))

    menu.dispose()
  })

  it('opens submenu popups as popup-manager children from the root dropdown branch', () => {
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [
            {
              key: 'recent',
              label: 'Recent',
              items: [{ key: 'project-a', label: 'Project A' }],
            },
          ],
        },
      ],
    })

    menu.layout(constraints)
    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })

    const rootPopup = (menu as any)._rootPopup
    const rootRect = rootPopup.itemRect('recent')
    rootPopup.onPointerMove(
      { pointerId: 0, position: { x: rootRect.x + 12, y: rootRect.y + rootRect.height / 2 }, type: 'move' },
      PopupManager.instance.context,
    )

    expect(PopupManager.instance.stack).toHaveLength(3)
    expect(PopupManager.instance.current).not.toBe(rootPopup)

    menu.dispose()
  })

  it('keeps the parent branch highlighted when leaving into an open submenu', () => {
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [
            {
              key: 'recent',
              label: 'Recent',
              items: [{ key: 'project-a', label: 'Project A' }],
            },
          ],
        },
      ],
    })

    menu.layout(constraints)
    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })

    const rootPopup = (menu as any)._rootPopup as MenuPopup
    const parentRect = rootPopup.itemRect('recent')!
    rootPopup.onPointerMove(
      { pointerId: 0, position: { x: parentRect.x + 12, y: parentRect.y + parentRect.height / 2 }, type: 'move' },
      PopupManager.instance.context,
    )

    expect(PopupManager.instance.current).not.toBe(rootPopup)

    ;(rootPopup as any)._handleSurfaceHoverExit({
      pointerId: 0,
      position: { x: parentRect.x + parentRect.width + 20, y: parentRect.y + 10 },
      type: 'move',
    })

    expect(rootPopup.debugState().hoveredKey).toBe('recent')
    expect(rootPopup.debugState().childParentKey).toBe('recent')
    expect(PopupManager.instance.stack).toHaveLength(3)

    menu.dispose()
  })

  it('treats popup cancel as a real submenu branch abort', () => {
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [
            {
              key: 'recent',
              label: 'Recent',
              items: [{ key: 'project-a', label: 'Project A' }],
            },
          ],
        },
      ],
    })

    menu.layout(constraints)
    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })

    const rootPopup = (menu as any)._rootPopup as MenuPopup
    const parentRect = rootPopup.itemRect('recent')!
    rootPopup.onPointerMove(
      { pointerId: 0, position: { x: parentRect.x + 12, y: parentRect.y + parentRect.height / 2 }, type: 'move' },
      PopupManager.instance.context,
    )

    expect(PopupManager.instance.stack).toHaveLength(3)

    ;(rootPopup as any)._handleSurfaceSequenceCancel({
      pointerId: 0,
      position: { x: parentRect.x + 12, y: parentRect.y + 10 },
      type: 'cancel',
    })

    expect(rootPopup.debugState().hoveredKey).toBe('')
    expect(rootPopup.debugState().childParentKey).toBe('')
    expect(PopupManager.instance.stack).toHaveLength(2)
    expect(PopupManager.instance.current).toBe(rootPopup)

    menu.dispose()
  })

  it('toggles the same top-level menu closed through the event dispatcher path', () => {
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200, toJSON: () => ({}),
    } as DOMRect)
    const dispatcher = new EventDispatcher(canvas)
    const window = new RenderWindow({
      title: 'Window',
      x: 0,
      y: 0,
      width: 300,
      height: 200,
    })
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [{ key: 'open', label: 'Open' }],
        },
      ],
    })
    window.addChild(menu)
    window.attach(owner)
    window.layout({ minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 200 })
    dispatcher.addRoot(window)
    const point = {
      x: menu.globalOffset.x + 10,
      y: menu.globalOffset.y + 10,
    }

    canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: point.x, clientY: point.y }))
    expect(PopupManager.instance.hasOverlays).toBe(true)

    canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: point.x, clientY: point.y }))
    expect(PopupManager.instance.hasOverlays).toBe(false)

    dispatcher.dispose()
    window.dispose()
  })

  it('closes when clicking the empty menubar area while a dropdown is open', () => {
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200, toJSON: () => ({}),
    } as DOMRect)
    const dispatcher = new EventDispatcher(canvas)
    const window = new RenderWindow({
      title: 'Window',
      x: 0,
      y: 0,
      width: 300,
      height: 200,
    })
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [{ key: 'open', label: 'Open' }],
        },
      ],
    })
    window.addChild(menu)
    window.attach(owner)
    window.layout({ minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 200 })
    dispatcher.addRoot(window)

    const menuPoint = {
      x: menu.globalOffset.x + 10,
      y: menu.globalOffset.y + 10,
    }
    canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: menuPoint.x, clientY: menuPoint.y }))
    expect(PopupManager.instance.hasOverlays).toBe(true)

    canvas.dispatchEvent(new MouseEvent('mousedown', {
      clientX: menu.globalOffset.x + menu.size.width - 10,
      clientY: menu.globalOffset.y + 10,
    }))
    expect(PopupManager.instance.hasOverlays).toBe(false)

    dispatcher.dispose()
    window.dispose()
  })

  it('closes after selecting a leaf item through the event dispatcher path', () => {
    const canvas = document.createElement('canvas')
    vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
      x: 0, y: 0, left: 0, top: 0, right: 300, bottom: 200, width: 300, height: 200, toJSON: () => ({}),
    } as DOMRect)
    const dispatcher = new EventDispatcher(canvas)
    const onSelect = vi.fn()
    const window = new RenderWindow({
      title: 'Window',
      x: 0,
      y: 0,
      width: 300,
      height: 200,
    })
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [{ key: 'open', label: 'Open' }],
        },
      ],
      onSelect,
    })
    window.addChild(menu)
    window.attach(owner)
    window.layout({ minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 200 })
    dispatcher.addRoot(window)

    const menuPoint = {
      x: menu.globalOffset.x + 10,
      y: menu.globalOffset.y + 10,
    }
    canvas.dispatchEvent(new MouseEvent('mousedown', { clientX: menuPoint.x, clientY: menuPoint.y }))
    expect(PopupManager.instance.hasOverlays).toBe(true)

    const rootPopup = (menu as any)._rootPopup
    const itemRect = rootPopup.itemRect('open')
    canvas.dispatchEvent(new MouseEvent('mousedown', {
      clientX: itemRect.x + 12,
      clientY: itemRect.y + itemRect.height / 2,
    }))

    expect(onSelect).toHaveBeenCalledWith('file', 'open')
    expect(PopupManager.instance.hasOverlays).toBe(false)

    dispatcher.dispose()
    window.dispose()
  })

  it('still closes the dropdown when the menu select callback throws', () => {
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [{ key: 'open', label: 'Open' }],
        },
      ],
      onSelect: () => {
        throw new Error('selection failed')
      },
    })

    menu.layout(constraints)
    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })

    const rootPopup = (menu as any)._rootPopup
    const itemRect = rootPopup.itemRect('open')

    expect(() => {
      rootPopup.onPointerDown(
        { pointerId: 0, position: { x: itemRect.x + 12, y: itemRect.y + itemRect.height / 2 }, type: 'down' },
        PopupManager.instance.context,
      )
    }).toThrow('selection failed')
    expect(PopupManager.instance.hasOverlays).toBe(false)

    menu.dispose()
  })

  it('navigates dropdown submenu branches from the keyboard and selects leaves on Enter', () => {
    const onSelect = vi.fn()
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [
            {
              key: 'recent',
              label: 'Recent',
              items: [{ key: 'project-a', label: 'Project A' }],
            },
          ],
        },
      ],
      onSelect,
    })

    menu.layout(constraints)
    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))

    expect(PopupManager.instance.stack).toHaveLength(3)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))

    expect(onSelect).toHaveBeenCalledWith('file', 'project-a')
    expect(PopupManager.instance.hasOverlays).toBe(false)

    menu.dispose()
  })

  it('closes the full dropdown branch from popup Escape and Tab routes', () => {
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [{ key: 'open', label: 'Open' }],
        },
      ],
    })

    menu.layout(constraints)
    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })

    expect(PopupManager.instance.hasOverlays).toBe(true)
    expect(PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    }))).toBe(true)
    expect(PopupManager.instance.hasOverlays).toBe(false)
    expect((menu as any)._openKey).toBe('')
    expect((menu as any)._popupProxy).toBe(null)

    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })

    expect(PopupManager.instance.hasOverlays).toBe(true)
    expect(PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', {
      key: 'Tab',
      cancelable: true,
    }))).toBe(false)
    expect(PopupManager.instance.hasOverlays).toBe(false)
    expect((menu as any)._openKey).toBe('')
    expect((menu as any)._popupProxy).toBe(null)

    menu.dispose()
  })

  it('closes the menu bar dropdown after clicking a leaf item', () => {
    const onSelect = vi.fn()
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [{ key: 'open', label: 'Open' }],
        },
      ],
      onSelect,
    })

    menu.layout(constraints)
    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })

    const rootPopup = (menu as any)._rootPopup
    const itemRect = rootPopup.itemRect('open')
    rootPopup.onPointerDown(
      { pointerId: 0, position: { x: itemRect.x + 12, y: itemRect.y + itemRect.height / 2 }, type: 'down' },
      PopupManager.instance.context,
    )

    expect(onSelect).toHaveBeenCalledWith('file', 'open')
    expect(PopupManager.instance.hasOverlays).toBe(false)

    menu.dispose()
  })

  it('closes the full menu branch after clicking a submenu leaf item', () => {
    const onSelect = vi.fn()
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [
            {
              key: 'recent',
              label: 'Recent',
              items: [{ key: 'project-a', label: 'Project A' }],
            },
          ],
        },
      ],
      onSelect,
    })

    menu.layout(constraints)
    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })

    const rootPopup = (menu as any)._rootPopup
    const parentRect = rootPopup.itemRect('recent')
    rootPopup.onPointerMove(
      { pointerId: 0, position: { x: parentRect.x + 12, y: parentRect.y + parentRect.height / 2 }, type: 'move' },
      PopupManager.instance.context,
    )

    const childPopup = PopupManager.instance.current as MenuPopup | null
    expect(childPopup).not.toBeNull()
    const childRect = childPopup!.itemRect('project-a')!
    childPopup!.onPointerDown?.(
      { pointerId: 0, position: { x: childRect.x + 12, y: childRect.y + childRect.height / 2 }, type: 'down' },
      PopupManager.instance.context,
    )

    expect(onSelect).toHaveBeenCalledWith('file', 'project-a')
    expect(PopupManager.instance.hasOverlays).toBe(false)

    menu.dispose()
  })

  it('re-derives layout metrics from the layout context theme', () => {
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    const menu = new RenderMenuBar({
      items: [
        {
          key: 'file',
          label: 'File',
          items: [{ key: 'open', label: 'Open' }],
        },
      ],
    })

    menu.attach(owner)
    menu.layout(constraints)
    const nextTheme = { ...ImGuiLightTheme, fontSize: ImGuiLightTheme.fontSize + 2, framePadding: ImGuiLightTheme.framePadding + 1 }
    owner.setTheme(nextTheme)
    menu.markNeedsLayout()
    owner.flushLayout()

    expect(menu.size.height).toBe(deriveMenuBarStyle(nextTheme).height)
    menu.paint(createPaintContext(nextTheme), { x: 0, y: 0 })

    menu.dispose()
  })

  it('opens the first menu from keyboard focus and switches branches with arrows', () => {
    const menu = new RenderMenuBar({
      items: [
        { key: 'file', label: 'File', items: [{ key: 'open', label: 'Open' }] },
        { key: 'edit', label: 'Edit', items: [{ key: 'copy', label: 'Copy' }] },
      ],
    })

    menu.layout(constraints)
    menu.focusIn()

    expect(menu.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true)
    expect((menu as any)._openKey).toBe('file')
    expect(menu.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }))).toBe(true)
    expect((menu as any)._openKey).toBe('edit')

    menu.dispose()
  })

  it('closes dropdown and ignores input when disabled dynamically', () => {
    setPopupTestContext()
    const menu = new RenderMenuBar({
      items: [
        { key: 'file', label: 'File', items: [{ key: 'open', label: 'Open' }] },
        { key: 'edit', label: 'Edit', items: [{ key: 'copy', label: 'Copy' }] },
      ],
    })

    menu.layout(constraints, false, { theme: ImGuiDarkTheme })
    const editRect = (menu as any)._itemRects().find((item: { key: string }) => item.key === 'edit')

    menu.focusIn()
    expect(menu.isFocused).toBe(true)

    menu.onPointerMove({
      pointerId: 1,
      position: { x: editRect.x + editRect.w / 2, y: menu.globalOffset.y + menu.size.height / 2 },
      type: 'move',
    })
    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })
    menu.onPointerMove({
      pointerId: 1,
      position: { x: editRect.x + editRect.w / 2, y: menu.globalOffset.y + menu.size.height / 2 },
      type: 'move',
    })

    expect((menu as any)._hoveredKey).toBe('edit')
    expect((menu as any)._keyboardKey).toBe('edit')
    expect((menu as any)._openKey).toBe('file')
    expect(PopupManager.instance.hasOverlays).toBe(true)

    menu.disabled = true

    expect(menu.isFocused).toBe(false)
    expect((menu as any)._hoveredKey).toBe('')
    expect((menu as any)._keyboardKey).toBe('')
    expect((menu as any)._openKey).toBe('')
    expect(PopupManager.instance.hasOverlays).toBe(false)

    menu.onPointerMove({
      pointerId: 1,
      position: { x: editRect.x + editRect.w / 2, y: menu.globalOffset.y + menu.size.height / 2 },
      type: 'move',
    })
    menu.onPointerDown({
      pointerId: 1,
      position: { x: editRect.x + editRect.w / 2, y: menu.globalOffset.y + menu.size.height / 2 },
      type: 'down',
    })

    expect(menu.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(false)
    expect((menu as any)._hoveredKey).toBe('')
    expect((menu as any)._openKey).toBe('')

    menu.dispose()
  })

  it('skips disabled top-level menus for pointer and keyboard entry', () => {
    const menu = new RenderMenuBar({
      items: [
        { key: 'file', label: 'File', disabled: true, items: [{ key: 'open', label: 'Open' }] },
        { key: 'edit', label: 'Edit', items: [{ key: 'copy', label: 'Copy' }] },
      ],
    })

    menu.layout(constraints, false, { theme: ImGuiDarkTheme })
    const fileRect = (menu as any)._itemRects().find((item: { key: string }) => item.key === 'file')

    menu.onPointerMove({
      pointerId: 1,
      position: { x: fileRect.x + fileRect.w / 2, y: menu.globalOffset.y + menu.size.height / 2 },
      type: 'move',
    })
    expect((menu as any)._hoveredKey).toBe('')

    menu.onPointerDown({
      pointerId: 1,
      position: { x: fileRect.x + fileRect.w / 2, y: menu.globalOffset.y + menu.size.height / 2 },
      type: 'down',
    })

    expect(PopupManager.instance.hasOverlays).toBe(false)
    expect((menu as any)._openKey).toBe('')

    menu.focusIn()

    expect((menu as any)._keyboardKey).toBe('edit')
    expect(menu.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true)
    expect((menu as any)._openKey).toBe('edit')

    menu.dispose()
  })

  it('does not switch an open branch through disabled top-level menus', () => {
    const menu = new RenderMenuBar({
      items: [
        { key: 'file', label: 'File', items: [{ key: 'open', label: 'Open' }] },
        { key: 'admin', label: 'Admin', disabled: true, items: [{ key: 'users', label: 'Users' }] },
        { key: 'edit', label: 'Edit', items: [{ key: 'copy', label: 'Copy' }] },
      ],
    })

    menu.layout(constraints, false, { theme: ImGuiDarkTheme })
    const adminRect = (menu as any)._itemRects().find((item: { key: string }) => item.key === 'admin')

    menu.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })
    expect((menu as any)._openKey).toBe('file')

    PopupManager.instance.handlePointerMove({
      pointerId: 1,
      position: { x: adminRect.x + adminRect.w / 2, y: menu.globalOffset.y + menu.size.height / 2 },
      type: 'move',
    })

    expect((menu as any)._openKey).toBe('file')
    expect(PopupManager.instance.hasOverlays).toBe(true)

    expect(menu.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }))).toBe(true)
    expect((menu as any)._openKey).toBe('edit')

    PopupManager.instance.handlePointerDown({
      pointerId: 1,
      position: { x: adminRect.x + adminRect.w / 2, y: menu.globalOffset.y + menu.size.height / 2 },
      type: 'down',
    })

    expect(PopupManager.instance.hasOverlays).toBe(false)
    expect((menu as any)._openKey).toBe('')

    menu.dispose()
  })

  it('moves End to the last enabled menu when trailing menus are disabled', () => {
    const menu = new RenderMenuBar({
      items: [
        { key: 'file', label: 'File', items: [{ key: 'open', label: 'Open' }] },
        { key: 'edit', label: 'Edit', items: [{ key: 'copy', label: 'Copy' }] },
        { key: 'admin', label: 'Admin', disabled: true, items: [{ key: 'users', label: 'Users' }] },
      ],
    })

    menu.layout(constraints, false, { theme: ImGuiDarkTheme })
    menu.focusIn()

    expect(menu.onKeyDown(new KeyboardEvent('keydown', { key: 'End' }))).toBe(true)
    expect((menu as any)._keyboardKey).toBe('edit')
    expect(menu.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(true)
    expect((menu as any)._openKey).toBe('edit')

    menu.dispose()
  })
})
