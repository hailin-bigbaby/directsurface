import { afterEach, describe, expect, it, vi } from 'vitest'
import { FocusManager, type Focusable } from '../core/focus_manager'
import { KeyboardBindingController } from '../core/keyboard_binding_controller'
import { PopupManager } from '../core/popup_manager'
import { TextMeasurer } from '../core/text_measurer'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { deriveContextMenuStyle, resolveBgColor, resolveTextColor } from '../theme/component_styles'
import { colorToCSS } from '../theme/theme'
import { ContextMenuManager } from './context_menu'
import type { MenuPopup } from './menu_popup'

function focusable(): Focusable {
  let focused = false
  return {
    focusIn: vi.fn(() => { focused = true }),
    focusOut: vi.fn(() => { focused = false }),
    get isFocused() { return focused },
  }
}

function setPopupTestContext(theme = ImGuiDarkTheme, viewport = { width: 1920, height: 1080, dpr: 1 }): void {
  PopupManager.instance.setContextProvider(() => ({ theme, viewport }))
}

function paintContextMenu(menu: ContextMenuManager, theme = ImGuiDarkTheme): { fillStyles: string[]; textStyles: string[] } {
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
    closePath: vi.fn(),
    set fillStyle(value: unknown) { fillStyle = value },
    get fillStyle() { return fillStyle as string },
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D
  menu.paint(new PaintContext(ctx, theme), { x: 0, y: 0 })
  return { fillStyles, textStyles }
}

function paintPopup(popup: { paint(context: PaintContext, offset?: { x: number; y: number }): void }, theme = ImGuiDarkTheme) {
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 10 })),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    set fillStyle(_value: unknown) {},
    get fillStyle() { return '' },
    set strokeStyle(_value: unknown) {},
    get strokeStyle() { return '' },
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D
  popup.paint(new PaintContext(ctx, theme), { x: 0, y: 0 })
  return ctx
}

afterEach(() => {
  KeyboardBindingController.disposeInstance()
  PopupManager.instance.dispose()
  FocusManager.disposeInstance()
  vi.restoreAllMocks()
})

describe('ContextMenuManager lifecycle', () => {
  it('exposes detached real-paint targets and clears them on lifecycle changes', () => {
    const menu = new ContextMenuManager()
    setPopupTestContext(ImGuiDarkTheme, { width: 400, height: 300, dpr: 1 })
    menu.show([
      { key: 'open', label: 'Open' },
      { separator: true },
      { key: 'copy', label: 'Copy', disabled: true },
    ], { x: 20, y: 30 })

    expect(menu.debugState().visible).toBe(true)
    expect(menu.debugState().visibleItems).toEqual([])
    paintContextMenu(menu)
    const targets = menu.debugState().visibleItems
    expect(targets).toHaveLength(2)
    expect(targets).toEqual([
      expect.objectContaining({ key: 'open', path: ['open'], disabled: false, hasSubmenu: false }),
      expect.objectContaining({ key: 'copy', path: ['copy'], disabled: true, hasSubmenu: false }),
    ])
    const copy = targets[1]!
    ;(copy.path as string[])[0] = 'mutated'
    copy.rect.x = -1
    expect(menu.debugState().visibleItems[1]).toEqual(expect.objectContaining({
      path: ['copy'],
      rect: expect.objectContaining({ x: 22 }),
    }))

    setPopupTestContext(ImGuiLightTheme, { width: 400, height: 300, dpr: 1 })
    expect(menu.debugState().visibleItems).toEqual([])
    menu.hide()
    expect(menu.debugState().visible).toBe(false)
    expect(menu.debugState().visibleItems).toEqual([])
  })

  it('includes painted submenu targets with stable key paths', () => {
    const menu = new ContextMenuManager()
    setPopupTestContext(ImGuiDarkTheme, { width: 400, height: 300, dpr: 1 })
    menu.show([{
      key: 'open-recent',
      label: 'Open Recent',
      items: [{ key: 'project-a', label: 'Project A' }],
    }], { x: 20, y: 30 })
    paintContextMenu(menu)
    const root = (menu as any)._rootPopup
    const rootRect = root.itemRect('open-recent')
    root.onPointerMove({
      pointerId: 0,
      position: { x: rootRect.x + 8, y: rootRect.y + rootRect.height / 2 },
      type: 'move',
    }, PopupManager.instance.context)

    expect(menu.debugState().visibleItems).toEqual([
      expect.objectContaining({ key: 'open-recent', path: ['open-recent'], hasSubmenu: true }),
    ])
    const child = PopupManager.instance.current as unknown as { paint(context: PaintContext, offset?: { x: number; y: number }): void }
    paintPopup(child)
    expect(menu.debugState().visibleItems).toEqual([
      expect.objectContaining({ key: 'open-recent', path: ['open-recent'] }),
      expect.objectContaining({ key: 'project-a', path: ['open-recent', 'project-a'] }),
    ])

    menu.hide()
  })

  it('unbinds keyboard routing and clears PopupManager on dispose', () => {
    const menu = new ContextMenuManager()

    menu.show([{ key: 'copy', label: 'Copy' }], { x: 10, y: 10 })

    expect(menu.visible).toBe(true)
    expect(PopupManager.instance.current).toBe((menu as any)._rootPopup)

    menu.dispose()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))

    expect(menu.visible).toBe(false)
    expect(PopupManager.instance.current).toBe(null)
  })

  it('does not stack keyboard bindings when shown repeatedly', () => {
    const menu = new ContextMenuManager()
    const onSelect = vi.fn()

    menu.show([{ key: 'copy', label: 'Copy' }], { x: 10, y: 10 })
    menu.show([{ key: 'paste', label: 'Paste' }], { x: 20, y: 20 }, onSelect)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))

    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(onSelect).toHaveBeenCalledWith('paste')
    expect(menu.visible).toBe(false)
  })

  it.each(['right', 'left'] as const)('keeps the %s submenu open while crossing both panel edges', side => {
    setPopupTestContext(ImGuiLightTheme, { width: 640, height: 320, dpr: 2 })
    const manager = PopupManager.instance
    const menu = new ContextMenuManager()
    const direction = side === 'right' ? 1 : -1
    menu.show([
      { key: 'theme', label: 'Theme', items: [{ key: 'light', label: 'Light' }] },
      { key: 'other', label: 'Other' },
    ], { x: direction === 1 ? 16 : 420, y: 20 })

    const root = manager.current as MenuPopup
    const row = root.itemRect('theme')!
    const y = row.y + row.height / 2
    const edge = direction === 1 ? row.x + row.width : row.x
    const move = (x: number, top = y) =>
      manager.handlePointerMove({ type: 'move', pointerId: 0, position: { x, y: top } })
    move(edge - direction * 10)
    const child = manager.current as MenuPopup
    expect(child).not.toBe(root)
    for (const dx of [0, 0.5, 1, 1.5, 2, 3, 6]) {
      move(edge + direction * dx)
      expect(manager.current).toBe(child)
      expect(root.hoveredKey).toBe('theme')
    }
    expect(child.hoveredKey).toBe('light')
    move(edge + direction)
    move(edge - direction * 10)
    expect(manager.current).toBe(child)
    move(row.x + 10, y + row.height)
    expect(manager.current).toBe(root)
    expect(root.hoveredKey).toBe('other')
    menu.dispose()
  })

  it('opens submenu branches and closes the root after selecting a submenu leaf', () => {
    const menu = new ContextMenuManager()
    const onSelect = vi.fn()

    menu.show([
      {
        key: 'open-recent',
        label: 'Open Recent',
        items: [{ key: 'project-a', label: 'Project A' }],
      },
    ], { x: 10, y: 10 }, onSelect)

    const root = (menu as any)._rootPopup
    const rootRect = root.itemRect('open-recent')
    root.onPointerMove(
      { pointerId: 0, position: { x: rootRect.x + 12, y: rootRect.y + rootRect.height / 2 }, type: 'move' },
      PopupManager.instance.context,
    )

    expect(PopupManager.instance.stack).toHaveLength(2)

    const child = PopupManager.instance.current
    expect(child).not.toBe(root)

    const childRect = (child as any).itemRect('project-a')
    ;(child as any).onPointerDown(
      { pointerId: 0, position: { x: childRect.x + 12, y: childRect.y + childRect.height / 2 }, type: 'down' },
      PopupManager.instance.context,
    )

    expect(onSelect).toHaveBeenCalledWith('project-a')
    expect(menu.visible).toBe(false)
    expect(PopupManager.instance.hasOverlays).toBe(false)
  })

  it('navigates submenu branches with keyboard arrows and closes through Escape', () => {
    const menu = new ContextMenuManager()

    menu.show([
      {
        key: 'open-recent',
        label: 'Open Recent',
        items: [{ key: 'project-a', label: 'Project A' }],
      },
      { key: 'copy', label: 'Copy' },
    ], { x: 10, y: 10 })

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))

    expect(PopupManager.instance.stack).toHaveLength(2)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))
    expect(PopupManager.instance.stack).toHaveLength(1)
    expect(menu.visible).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(menu.visible).toBe(false)
    expect(PopupManager.instance.current).toBe(null)
  })

  it('closes on Tab without consuming focus movement', () => {
    const menu = new ContextMenuManager()

    menu.show([{ key: 'copy', label: 'Copy' }], { x: 10, y: 10 })

    const handled = PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', {
      key: 'Tab',
      cancelable: true,
    }))

    expect(handled).toBe(false)
    expect(menu.visible).toBe(false)
    expect(PopupManager.instance.current).toBe(null)
  })

  it('restores previous focus when hidden', () => {
    const previous = focusable()
    FocusManager.instance.register(previous)
    FocusManager.instance.setFocus(previous)
    const menu = new ContextMenuManager()

    menu.show([{ key: 'copy', label: 'Copy' }], { x: 10, y: 10 })

    expect(FocusManager.instance.current).toBe(null)

    menu.hide()

    expect(FocusManager.instance.current).toBe(previous)
    expect(previous.isFocused).toBe(true)
  })

  it('has safe canvas defaults before updateCanvas and positions menu after', () => {
    const menu = new ContextMenuManager()
    setPopupTestContext()

    expect(menu.menuWidth).toBe(200)
    expect(menu.itemHeight).toBeGreaterThan(0)

    menu.show([{ key: 'copy', label: 'Copy' }], { x: 100, y: 100 })
    expect(menu.visible).toBe(true)
    expect(menu.menuWidth).toBe(200)

    menu.dispose()
  })

  it('reclamps visible menu geometry when popup context changes', () => {
    const menu = new ContextMenuManager()
    setPopupTestContext(ImGuiDarkTheme)
    menu.show([
      { key: 'copy', label: 'Copy' },
      { separator: true },
      { key: 'paste', label: 'Paste' },
    ], { x: 1910, y: 1070 })
    const before = menu.debugState()

    setPopupTestContext({
      ...ImGuiLightTheme,
      fontSize: ImGuiLightTheme.fontSize + 4,
      controlHeight: ImGuiLightTheme.controlHeight + 4,
      framePadding: ImGuiLightTheme.framePadding + 2,
      itemSpacing: ImGuiLightTheme.itemSpacing + 2,
    })
    menu.show([
      { key: 'copy', label: 'Copy' },
      { separator: true },
      { key: 'paste', label: 'Paste' },
    ], { x: 1910, y: 1070 })
    const after = menu.debugState()

    expect(after.itemHeight).toBeGreaterThan(before.itemHeight)
    expect(after.separatorHeight).toBeGreaterThan(before.separatorHeight)
    expect(after.totalHeight).toBeGreaterThan(before.totalHeight)
    expect(after.pos.y).toBeLessThanOrEqual(before.pos.y)
    expect(after.pos.x + after.menuWidth).toBeLessThanOrEqual(1916)
    expect(after.pos.y + after.totalHeight).toBeLessThanOrEqual(1076)
  })

  it('uses token-derived item background and text colors when hovered or disabled', () => {
    const menu = new ContextMenuManager()
    const style = deriveContextMenuStyle(ImGuiLightTheme)
    setPopupTestContext(ImGuiLightTheme)
    menu.show([
      { key: 'delete', label: 'Delete', danger: true, shortcut: 'Del' },
      { key: 'copy', label: 'Copy', disabled: true },
    ], { x: 10, y: 10 })
    ;((menu as any)._rootPopup as any)._hoveredKey = 'delete'

    const painted = paintContextMenu(menu, ImGuiLightTheme)

    expect(painted.fillStyles).toContain(colorToCSS(resolveBgColor(style.itemBg, 'hovered')))
    expect(painted.textStyles).toContain(colorToCSS(resolveTextColor(style.dangerItemText, 'hovered')))
    expect(painted.textStyles).toContain(colorToCSS(resolveTextColor(style.shortcutText, 'hovered')))
    expect(painted.textStyles).toContain(colorToCSS(resolveTextColor(style.itemText, 'disabled')))

    menu.dispose()
  })

  it('uses popup context theme for popup paint instead of the caller paint context theme', () => {
    const menu = new ContextMenuManager()
    const style = deriveContextMenuStyle(ImGuiLightTheme)
    setPopupTestContext(ImGuiLightTheme)
    menu.show([
      { key: 'copy', label: 'Copy' },
    ], { x: 10, y: 10 })
    ;((menu as any)._rootPopup as any)._hoveredKey = 'copy'

    const painted = paintContextMenu(menu, ImGuiDarkTheme)

    expect(painted.fillStyles).toContain(colorToCSS(resolveBgColor(style.itemBg, 'hovered')))

    menu.dispose()
  })

  it('sizes each submenu for its longest checked label and opens to the left near the right edge', () => {
    setPopupTestContext(ImGuiDarkTheme, { width: 650, height: 400, dpr: 1 })
    const menu = new ContextMenuManager()
    const label = '检验报告单领取凭证(上一版)'
    const s = deriveContextMenuStyle(ImGuiDarkTheme)
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation((text, size) => text.length * size)
    menu.show([{ key: 'labels', label: '标签与凭证', items: [
      { key: 'a', label: '试管条码', checked: true }, { key: 'b', label, checked: false },
    ] }], { x: 445, y: 40 })
    const root = menu['_rootPopup']!
    const rect = root.itemRect('labels')!
    root.onPointerMove({ type: 'move', pointerId: 0, position: { x: rect.x + 5, y: rect.y + 5 } })
    const child = root['_child']!
    const { pos, menuWidth } = child.debugState()
    expect(menu.menuWidth).toBe(s.menuWidth)
    expect(menuWidth).toBeGreaterThanOrEqual(label.length * s.fontSize + 4 * s.padding + s.fontSize + 2 + s.iconGap)
    expect(pos.x + menuWidth).toBeLessThanOrEqual(root.debugState().pos.x)
    expect(child.itemRect('b')!.width).toBe(menuWidth - 4)
    expect(vi.mocked(paintPopup(child).fillText).mock.calls.map(([text]) => text)).toContain(label)
    menu.dispose()
  })

  it('uses ellipsis only while the window is too narrow, without changing the selected key', () => {
    const menu = new ContextMenuManager()
    const select = vi.fn()
    const label = '检验报告 · 末行与复核同页'
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 16)
    setPopupTestContext(ImGuiDarkTheme, { width: 144, height: 140, dpr: 1 })
    menu.show([{ key: 'review', label, checked: false }], { x: 10, y: 15 }, select)
    expect(menu.menuWidth).toBe(136)
    const root = menu['_rootPopup']!
    expect(vi.mocked(paintPopup(root).fillText).mock.calls[0]![0]).toMatch(/^检.*\.\.\.$/)
    setPopupTestContext()
    expect(vi.mocked(paintPopup(root).fillText).mock.calls[0]![0]).toBe(label)
    root.onKeyDown({ key: 'Enter', preventDefault() {} } as KeyboardEvent)
    expect(select).toHaveBeenCalledWith('review')
    menu.dispose()
  })

  it('paints built-in icon names as glyphs and reserves space for shortcuts', () => {
    const menu = new ContextMenuManager()
    const textCalls: string[] = []
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn((text: string) => textCalls.push(text)),
      measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
      set fillStyle(_value: unknown) {},
      get fillStyle() { return '' },
      set strokeStyle(_value: unknown) {},
      get strokeStyle() { return '' },
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D

    setPopupTestContext(ImGuiLightTheme)
    menu.show([
      {
        key: 'save',
        label: '保存当前文档并提交审核',
        icon: 'document',
        shortcut: 'Ctrl+Shift+S',
      },
    ], { x: 10, y: 10 })

    menu.paint(new PaintContext(ctx, ImGuiLightTheme))

    expect(textCalls).toContain('保存当前文档并提交审核')
    expect(textCalls).toContain('Ctrl+Shift+S')
    expect(textCalls).not.toContain('document')
    expect(menu.menuWidth).toBeGreaterThan(deriveContextMenuStyle(ImGuiLightTheme).menuWidth)
    expect(ctx.clip).toHaveBeenCalled()

    menu.dispose()
  })

  it('draws submenu indicators from the popup paint path', () => {
    const menu = new ContextMenuManager()
    const lineTo = vi.fn()
    let fillStyle: unknown = ''
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText: vi.fn(),
      measureText: vi.fn(() => ({ width: 10 })),
      moveTo: vi.fn(),
      lineTo,
      closePath: vi.fn(),
      set fillStyle(value: unknown) { fillStyle = value },
      get fillStyle() { return fillStyle as string },
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D

    setPopupTestContext(ImGuiLightTheme)
    menu.show([
      { key: 'layout', label: 'Layout', items: [{ key: 'grid', label: 'Grid' }] },
    ], { x: 10, y: 10 })

    menu.paint(new PaintContext(ctx, ImGuiLightTheme))

    expect(lineTo).toHaveBeenCalled()
  })
})
