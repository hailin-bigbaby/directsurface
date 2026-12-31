// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { InputComposer } from '../core/input_composer'
import { PopupManager } from '../core/popup_manager'
import type { RenderObject } from '../core/render_object'
import { TextMeasurer } from '../core/text_measurer'
import { RenderStackPanel } from '../layout/render_flex'
import { DrawList } from '../rendering/draw_list'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { resolveThemeElevation } from '../theme/theme'
import { RenderBadge } from './badge'
import { RenderText } from './basic'
import { RenderIcon } from './icon'
import type { RenderItemsControl } from './items_control'
import {
  RenderNavigationMenu,
  type NavigationMenuEntry,
  type NavigationMenuGroup,
  type NavigationMenuItem,
} from './navigation_menu'

const groups: NavigationMenuGroup[] = [
  {
    key: 'basic',
    title: '基础',
    children: [
      { key: 'controls', title: '基础控件', icon: 'window' },
      { key: 'forms', title: '表单录入', icon: 'copy' },
    ],
  },
  {
    key: 'data',
    title: '数据',
    children: [
      { key: 'grid', title: 'DataGrid', icon: 'search', opened: true },
      { key: 'tree', title: '树形结构', icon: 'search' },
    ],
  },
]

afterEach(() => {
  FocusManager.disposeInstance()
  InputComposer.disposeInstance()
  PopupManager.disposeInstance()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function entryLabel(entry: NavigationMenuEntry): string {
  return entry.kind === 'group' ? entry.group.title : entry.item.key
}

function containsRenderType<T>(root: unknown, ctor: new (...args: any[]) => T): boolean {
  if (root instanceof ctor) return true
  if (!root || typeof (root as any).visitChildren !== 'function') return false
  let found = false
  ;(root as RenderObject).visitChildren(child => {
    if (!found && containsRenderType(child, ctor)) found = true
  })
  return found
}

function containsRenderObject(root: unknown, target: RenderObject): boolean {
  if (root === target) return true
  if (!root || typeof (root as any).visitChildren !== 'function') return false
  let found = false
  ;(root as RenderObject).visitChildren(child => {
    if (!found && containsRenderObject(child, target)) found = true
  })
  return found
}

function containsRenderObjectNamed(root: unknown, name: string): boolean {
  if (!root || typeof (root as any).visitChildren !== 'function') return false
  if ((root as object).constructor.name === name) return true
  let found = false
  ;(root as RenderObject).visitChildren(child => {
    if (!found && containsRenderObjectNamed(child, name)) found = true
  })
  return found
}

function collectContentChildren(root: RenderObject | undefined): RenderObject[] {
  const children: RenderObject[] = []
  root?.visitContentChildren(child => children.push(child))
  return children
}

describe('RenderNavigationMenu', () => {
  it('skips distant rows only while painting and includes them after scrolling', () => {
    const menu = new RenderNavigationMenu({
      title: 'Navigation',
      groups: [{ key: 'group', title: 'Group', children: Array.from({ length: 40 }, (_, i) =>
        ({ key: String(i), title: String(i) })) }],
    })
    menu.layout({ minWidth: 248, maxWidth: 248, minHeight: 160, maxHeight: 160 }, false, { theme: ImGuiDarkTheme })
    const list = menu.itemsControl
    const calls = list.debugContainers().map(row => vi.spyOn(row, 'paint').mockImplementation(() => {}))
    const context = new PaintContext({
      getTransform: () => ({ a: 2, d: 2, b: 0, c: 0, e: 0, f: 0 }),
    } as unknown as CanvasRenderingContext2D, ImGuiDarkTheme)
    const paint = () => (list as any).paintContentChildren(context, { x: 18, y: 30 })
    paint()
    expect(calls[0]).toHaveBeenCalledOnce()
    expect(calls[calls.length - 1]).not.toHaveBeenCalled()
    list.scrollY = 10000
    paint()
    expect(calls[0]).toHaveBeenCalledOnce()
    expect(calls[calls.length - 1]).toHaveBeenCalledOnce()
  })

  it('uses the active theme elevation color for its outer shadow', () => {
    const shadowBehind = vi.spyOn(DrawList.prototype, 'shadowBehind').mockImplementation(() => {})
    vi.spyOn(DrawList.prototype, 'fillRect').mockImplementation(() => {})
    vi.spyOn(DrawList.prototype, 'fillAndStrokeRect').mockImplementation(() => {})
    vi.spyOn(DrawList.prototype, 'strokeRect').mockImplementation(() => {})
    vi.spyOn(DrawList.prototype, 'line').mockImplementation(() => {})
    vi.spyOn(DrawList.prototype, 'fillText').mockImplementation(() => {})
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
    })
    menu.size = { width: 240, height: 400 }
    vi.spyOn(menu as any, 'paintContentChildren').mockImplementation(() => {})
    vi.spyOn(menu as any, 'paintAdornerChildren').mockImplementation(() => {})
    const context = new PaintContext({
      save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(), clip: vi.fn(),
    } as unknown as CanvasRenderingContext2D, ImGuiDarkTheme)

    menu.performPaint(context, { x: 0, y: 0 })
    expect(context.ctx.roundRect).toHaveBeenCalledWith(1, 1, 238, 398, 5)

    expect(shadowBehind).toHaveBeenCalledWith(
      0,
      0,
      240,
      400,
      14,
      resolveThemeElevation(ImGuiDarkTheme).cardShadowColor,
      6,
      3,
      0,
    )
    menu.dispose()
  })

  it('flattens grouped navigation items and tracks selected item', () => {
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      selectedKey: 'controls',
    })

    expect(menu.visibleEntries.map(entryLabel)).toEqual([
      '基础',
      'controls',
      'forms',
      '数据',
      'grid',
      'tree',
    ])
    expect(menu.selectedItem).toMatchObject({ key: 'controls' })
  })

  it('filters groups through the built-in search box', () => {
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
    })

    menu.searchValue = 'grid'

    expect(menu.visibleEntries.map(entryLabel)).toEqual([
      '数据',
      'grid',
    ])
    expect(menu.searchBox.value).toBe('grid')
  })

  it('collapses and expands groups while preserving the scrollable list container', () => {
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
    })

    expect(menu.itemsControl.scrollMode).toBe('auto')

    menu.toggleGroup('basic')

    expect(menu.isGroupCollapsed('basic')).toBe(true)
    expect(menu.visibleEntries.map(entryLabel)).toEqual([
      '基础',
      '数据',
      'grid',
      'tree',
    ])

    menu.toggleGroup('basic')

    expect(menu.isGroupCollapsed('basic')).toBe(false)
    expect(menu.visibleEntries.map(entryLabel)).toEqual([
      '基础',
      'controls',
      'forms',
      '数据',
      'grid',
      'tree',
    ])
  })

  it('toggles groups from activation without invoking item activation', () => {
    const onItemActivate = vi.fn()
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      onItemActivate,
    })
    const basicGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'basic'
    )

    expect(basicGroup).toBeDefined()
    menu.itemsControl.onActivate?.(basicGroup!, 0)

    expect(menu.isGroupCollapsed('basic')).toBe(true)
    expect(onItemActivate).not.toHaveBeenCalled()
  })

  it('places the group collapse arrow on the right edge of the group row', () => {
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
    })

    menu.layout({ minWidth: 0, maxWidth: 248, minHeight: 0, maxHeight: 360 }, false, { theme: ImGuiDarkTheme })

    const groupContainer = menu.itemsControl
      .debugContainers()
      .find(container => container.item.kind === 'group' && container.item.group.key === 'basic')
    const row = groupContainer?.child as RenderStackPanel | undefined
    const text = row?.children.find(child => child instanceof RenderText)
    const icon = row?.children.find(child => child instanceof RenderIcon)

    expect(row).toBeInstanceOf(RenderStackPanel)
    expect(text).toBeInstanceOf(RenderText)
    expect(icon).toBeInstanceOf(RenderIcon)
    expect(icon!.offset.x).toBeGreaterThan(text!.offset.x + text!.size.width)
    expect(icon!.offset.x + icon!.size.width).toBeCloseTo(row!.size.width, 0)
  })

  it('keeps the selected item highlighted while pressing a group row', () => {
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      selectedKey: 'grid',
    })

    menu.layout({ minWidth: 0, maxWidth: 248, minHeight: 0, maxHeight: 360 }, false, { theme: ImGuiDarkTheme })

    const groupContainer = menu.itemsControl
      .debugContainers()
      .find(container => container.item.kind === 'group' && container.item.group.key === 'basic')!
    const gridContainer = menu.itemsControl
      .debugContainers()
      .find(container => container.item.kind === 'item' && container.item.item.key === 'grid')!
    const point = {
      x: groupContainer.globalOffset.x + 8,
      y: groupContainer.globalOffset.y + 8,
    }

    menu.itemsControl.onPointerDown({ pointerId: 1, type: 'down', position: point })

    expect(menu.selectedKey).toBe('grid')
    expect(menu.itemsControl.selectedItem).toMatchObject({ kind: 'item', item: { key: 'grid' } })
    expect(gridContainer.selected).toBe(true)
    expect(groupContainer.selected).toBe(false)

    menu.itemsControl.onPointerUp({ pointerId: 1, type: 'up', position: point })

    expect(menu.isGroupCollapsed('basic')).toBe(true)
    expect(menu.selectedKey).toBe('grid')
  })

  it('shows matching children while searching collapsed groups', () => {
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups: [
        {
          ...groups[0]!,
          collapsed: true,
        },
        groups[1]!,
      ],
    })

    expect(menu.isGroupCollapsed('basic')).toBe(true)

    menu.searchValue = 'forms'

    expect(menu.visibleEntries.map(entryLabel)).toEqual([
      '基础',
      'forms',
    ])
  })

  it('collapses the whole navigation menu into grouped rail entries', () => {
    const onCollapsedChange = vi.fn()
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      selectedKey: 'grid',
      onCollapsedChange,
    })

    menu.collapsed = true

    expect(menu.collapsed).toBe(true)
    expect(menu.collapseButton.icon).toBe('chevron-right')
    expect(onCollapsedChange).toHaveBeenCalledWith(true)
    expect(menu.visibleEntries.every(entry => entry.kind === 'group')).toBe(true)
    expect(menu.visibleEntries.map(entryLabel)).toEqual(['基础', '数据'])
    expect(menu.itemsControl.scrollMode).toBe('auto')
    expect(menu.itemsControl.itemShowAccent).toBe(false)
    expect(containsRenderObject(menu, menu.searchBox)).toBe(false)
  })

  it('collapses immediately when animation frames are unavailable', () => {
    vi.stubGlobal('requestAnimationFrame', undefined)
    vi.stubGlobal('cancelAnimationFrame', undefined)
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
    })

    menu.collapsed = true

    expect(menu.currentWidth).toBe(RenderNavigationMenu.collapsedWidth)
  })

  it('raises item activation from the inner list', () => {
    const onItemActivate = vi.fn()
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      onItemActivate,
    })
    const gridEntry = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'item' }> =>
      entry.kind === 'item' && entry.item.key === 'grid'
    )

    expect(gridEntry).toBeDefined()
    menu.itemsControl.onActivate?.(gridEntry!, 4)

    expect(onItemActivate).toHaveBeenCalledWith(expect.objectContaining({ key: 'grid' }))
    expect(menu.selectedItem).toMatchObject({ key: 'grid' })
  })

  it('propagates initial disabled state and blocks inner callbacks', () => {
    const onItemActivate = vi.fn()
    const onCollapsedChange = vi.fn()
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      disabled: true,
      onItemActivate,
      onCollapsedChange,
    })
    const gridEntry = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'item' }> =>
      entry.kind === 'item' && entry.item.key === 'grid'
    )

    expect(menu.disabled).toBe(true)
    expect(menu.searchBox.disabled).toBe(true)
    expect(menu.collapseButton.disabled).toBe(true)
    expect(menu.itemsControl.disabled).toBe(true)

    menu.itemsControl.onSelectionChange?.({ item: gridEntry!, index: 4 })
    menu.itemsControl.onActivate?.(gridEntry!, 4)
    expect(menu.collapseButton.onKeyDown({ key: 'Enter', preventDefault: vi.fn() } as unknown as KeyboardEvent)).toBe(false)

    expect(onItemActivate).not.toHaveBeenCalled()
    expect(onCollapsedChange).not.toHaveBeenCalled()
    expect(menu.selectedItem).toBeNull()
    expect(menu.collapsed).toBe(false)

    menu.disabled = false
    expect(menu.searchBox.disabled).toBe(false)
    expect(menu.collapseButton.disabled).toBe(false)
    expect(menu.itemsControl.disabled).toBe(false)

    menu.itemsControl.onActivate?.(gridEntry!, 4)

    expect(onItemActivate).toHaveBeenCalledWith(expect.objectContaining({ key: 'grid' }))
    expect(menu.selectedItem).toMatchObject({ key: 'grid' })
  })

  it('does not activate from selection change alone', () => {
    const onItemActivate = vi.fn()
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      onItemActivate,
    })
    const gridEntry = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'item' }> =>
      entry.kind === 'item' && entry.item.key === 'grid'
    )

    expect(gridEntry).toBeDefined()
    menu.itemsControl.onSelectionChange?.({ item: gridEntry!, index: 4 })

    expect(onItemActivate).not.toHaveBeenCalled()
    expect(menu.selectedItem).toMatchObject({ key: 'grid' })
  })

  it('returns null for selectedItem when the selected entry is filtered out', () => {
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      selectedKey: 'controls',
    })

    menu.searchValue = 'grid'

    expect(menu.selectedKey).toBe('controls')
    expect(menu.selectedItem).toBeNull()
    expect(menu.selectedGlobalItem).toMatchObject({ key: 'controls' })
  })

  it('renders an inactive opened marker as a subtle right-aligned dot, not a badge', () => {
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      selectedKey: 'controls',
    })
    const gridContainer = menu.itemsControl
      .debugContainers()
      .find(container => container.item.kind === 'item' && container.item.item.key === 'grid')
    const text = collectContentChildren(gridContainer?.child)
      .find(child => child instanceof RenderText) as RenderText | undefined

    expect(gridContainer?.selected).toBe(false)
    expect(containsRenderType(gridContainer?.child, RenderBadge)).toBe(false)
    expect(containsRenderObjectNamed(gridContainer?.child, 'RenderNavigationOpenedDot')).toBe(true)
    expect(text?.role).toBe('default')
    expect(text?.weight).toBe('normal')
  })

  it('keeps the opened marker aligned to the navigation trailing status column', () => {
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      selectedKey: 'grid',
    })

    menu.layout({ minWidth: 0, maxWidth: 248, minHeight: 0, maxHeight: 360 }, false, { theme: ImGuiDarkTheme })

    const gridContainer = menu.itemsControl
      .debugContainers()
      .find(container => container.item.kind === 'item' && container.item.item.key === 'grid')
    const children = collectContentChildren(gridContainer?.child)
    const openedDot = children.find(child => child.constructor.name === 'RenderNavigationOpenedDot')

    expect(gridContainer?.selected).toBe(true)
    expect(gridContainer?.size.height).toBe(30)
    expect(openedDot).toBeDefined()
    expect(openedDot!.offset.x + openedDot!.size.width / 2).toBeCloseTo(gridContainer!.child!.size.width - 6.5)
    expect(openedDot!.offset.x + openedDot!.size.width).toBeLessThan(gridContainer!.child!.size.width)
  })

  it('centers collapsed group labels without drawing child opened markers', () => {
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      selectedKey: 'controls',
      collapsed: true,
    })

    menu.layout({ minWidth: 0, maxWidth: 56, minHeight: 0, maxHeight: 360 }, false, { theme: ImGuiDarkTheme })

    const dataContainer = menu.itemsControl
      .debugContainers()
      .find(container => container.item.kind === 'group' && container.item.group.key === 'data')
    const children = collectContentChildren(dataContainer?.child)
    const label = children.find(child => child instanceof RenderText)
    const badge = children.find(child => child instanceof RenderBadge)
    const openedDot = children.find(child => child.constructor.name === 'RenderNavigationOpenedDot')

    expect(dataContainer?.size.height).toBe(32)
    expect(label).toBeDefined()
    expect(badge).toBeUndefined()
    expect(openedDot).toBeUndefined()
    expect(label!.offset.x + label!.size.width / 2).toBeCloseTo(dataContainer!.child!.size.width / 2)
  })

  it('opens the collapsed group popup from a rail group activation', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      selectedKey: 'grid',
      collapsed: true,
    })
    const dataGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'data'
    )

    expect(dataGroup).toBeDefined()
    menu.itemsControl.onActivate?.(dataGroup!, 1)

    expect(typeof (PopupManager.instance.current as any).debugItemsControl).toBe('function')
  })

  it('closes collapsed group popup and prevents reopening when disabled dynamically', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      collapsed: true,
    })
    const dataGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'data'
    )

    menu.itemsControl.onActivate?.(dataGroup!, 1)
    expect(PopupManager.instance.current).not.toBeNull()

    menu.disabled = true

    expect(menu.searchBox.disabled).toBe(true)
    expect(menu.collapseButton.disabled).toBe(true)
    expect(menu.itemsControl.disabled).toBe(true)
    expect(PopupManager.instance.current).toBeNull()

    menu.itemsControl.onActivate?.(dataGroup!, 1)
    expect(PopupManager.instance.current).toBeNull()
  })

  it('restores collapsed rail selection after disabling a non-selected group popup', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      selectedKey: 'grid',
      collapsed: true,
    })
    const basicGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'basic'
    )

    menu.itemsControl.onActivate?.(basicGroup!, 0)
    expect(menu.itemsControl.selectedItem).toMatchObject({ kind: 'group', group: { key: 'basic' } })

    menu.disabled = true

    expect(PopupManager.instance.current).toBeNull()
    expect(menu.itemsControl.selectedItem).toMatchObject({ kind: 'group', group: { key: 'data' } })
  })

  it('keeps the collapsed rail group highlighted while its popup is open', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      selectedKey: 'grid',
      collapsed: true,
    })
    const dataGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'data'
    )

    menu.itemsControl.onActivate?.(dataGroup!, 1)

    const dataContainer = menu.itemsControl
      .debugContainers()
      .find(container => container.item.kind === 'group' && container.item.group.key === 'data')
    const basicContainer = menu.itemsControl
      .debugContainers()
      .find(container => container.item.kind === 'group' && container.item.group.key === 'basic')
    expect(dataContainer?.selected).toBe(true)
    expect(basicContainer?.selected).toBe(false)
  })

  it('switches collapsed group popup when pointer moves across rail groups', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      collapsed: true,
    })

    menu.layout({ minWidth: 0, maxWidth: 56, minHeight: 0, maxHeight: 360 }, false, { theme: ImGuiDarkTheme })

    const basicGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'basic'
    )
    const dataContainer = menu.itemsControl
      .debugContainers()
      .find(container => container.item.kind === 'group' && container.item.group.key === 'data')!

    menu.itemsControl.onActivate?.(basicGroup!, 0)
    PopupManager.instance.handlePointerMove({
      pointerId: 1,
      type: 'move',
      position: {
        x: dataContainer.globalOffset.x + 8,
        y: dataContainer.globalOffset.y + 8,
      },
    })

    const popupItemsControl = (PopupManager.instance.current as any).debugItemsControl() as RenderItemsControl<NavigationMenuItem>
    const items = popupItemsControl.items
    expect(items.map(item => item.key)).toEqual(['grid', 'tree'])
    expect(dataContainer.selected).toBe(true)
  })

  it('uses navigation item rows with opened markers inside the collapsed group popup', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      collapsed: true,
    })
    const dataGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'data'
    )

    menu.itemsControl.onActivate?.(dataGroup!, 1)

    const popupItemsControl = (PopupManager.instance.current as any).debugItemsControl() as RenderItemsControl<NavigationMenuItem>
    const items = popupItemsControl.items
    expect(items.find(item => item.key === 'grid')).toMatchObject({
      key: 'grid',
      title: 'DataGrid',
      opened: true,
    })

    popupItemsControl.layout({ minWidth: 0, maxWidth: 196, minHeight: 0, maxHeight: 320 }, false, { theme: ImGuiDarkTheme })
    const gridContainer = popupItemsControl
      .debugContainers()
      .find(container => container.item.key === 'grid')

    expect(containsRenderObjectNamed(gridContainer?.child, 'RenderNavigationOpenedDot')).toBe(true)
  })

  it('sizes collapsed group popup width from item label content', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups: [
        {
          key: 'short',
          title: '短',
          icon: 'window',
          children: [
            { key: 'short-item', title: '短项', icon: 'window' },
          ],
        },
        {
          key: 'long',
          title: '长',
          icon: 'window',
          children: [
            { key: 'long-item', title: 'Extremely long navigation destination label', icon: 'window' },
          ],
        },
      ],
      collapsed: true,
    })
    const shortGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'short'
    )
    const longGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'long'
    )

    menu.itemsControl.onActivate?.(shortGroup!, 0)
    const shortWidth = (PopupManager.instance.current as any)._layout(PopupManager.instance.context).width

    menu.itemsControl.onActivate?.(longGroup!, 1)
    const longWidth = (PopupManager.instance.current as any)._layout(PopupManager.instance.context).width

    expect(longWidth).toBeGreaterThan(shortWidth)
    expect(longWidth).toBeLessThanOrEqual(320)
  })

  it('reserves vertical scrollbar width when sizing collapsed group popup labels', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const label = 'Medium length popup label'
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups: [
        {
          key: 'single',
          title: '单',
          icon: 'window',
          children: [
            { key: 'single-item', title: label, icon: 'window' },
          ],
        },
        {
          key: 'scrolling',
          title: '多',
          icon: 'window',
          children: Array.from({ length: 11 }, (_, index) => ({
            key: `scrolling-item-${index}`,
            title: label,
            icon: 'window' as const,
          })),
        },
      ],
      collapsed: true,
    })
    const singleGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'single'
    )
    const scrollingGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'scrolling'
    )

    menu.itemsControl.onActivate?.(singleGroup!, 0)
    const singleWidth = (PopupManager.instance.current as any)._layout(PopupManager.instance.context).width

    menu.itemsControl.onActivate?.(scrollingGroup!, 1)
    const scrollingWidth = (PopupManager.instance.current as any)._layout(PopupManager.instance.context).width

    expect(scrollingWidth).toBe(singleWidth + ImGuiDarkTheme.scrollbarSize)
  })

  it('updates hover state for rows inside the collapsed group popup', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const requestPaint = vi.fn()
    PopupManager.instance.setPaintInvalidator(requestPaint)
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      collapsed: true,
    })

    menu.layout({ minWidth: 0, maxWidth: 56, minHeight: 0, maxHeight: 360 }, false, { theme: ImGuiDarkTheme })

    const dataGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'data'
    )
    const dataContainer = menu.itemsControl
      .debugContainers()
      .find(container => container.item.kind === 'group' && container.item.group.key === 'data')!

    menu.itemsControl.onActivate?.(dataGroup!, 1)
    PopupManager.instance.handlePointerMove({
      pointerId: 1,
      type: 'move',
      position: {
        x: dataContainer.globalOffset.x + dataContainer.size.width + 22,
        y: dataContainer.globalOffset.y + 20,
      },
    })

    const popupItemsControl = (PopupManager.instance.current as any).debugItemsControl() as RenderItemsControl<NavigationMenuItem>
    expect(popupItemsControl.debugState().hoveredKey).toBe('grid')
    expect(
      popupItemsControl.debugContainers().find(container => container.item.key === 'grid')?.hovered,
    ).toBe(true)
    expect(requestPaint).toHaveBeenCalled()
  })

  it('disposes the collapsed group popup item list when the popup closes', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      collapsed: true,
    })
    const dataGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'data'
    )

    menu.itemsControl.onActivate?.(dataGroup!, 1)

    const popup = PopupManager.instance.current!
    const popupItemsControl = (popup as any).debugItemsControl() as RenderItemsControl<NavigationMenuItem>
    expect(FocusManager.instance.scopeStack[0]!.focusables).toContain(popupItemsControl)

    popup.close()

    expect(FocusManager.instance.scopeStack[0]!.focusables).not.toContain(popupItemsControl)
  })

  it('closes the collapsed group popup when the navigation expands', () => {
    PopupManager.instance.setContextProvider(() => ({
      theme: ImGuiDarkTheme,
      viewport: { width: 800, height: 600, dpr: 1 },
    }))
    const menu = new RenderNavigationMenu({
      title: 'DirectSurface UI',
      groups,
      selectedKey: 'grid',
      collapsed: true,
    })
    const dataGroup = menu.visibleEntries.find((entry): entry is Extract<NavigationMenuEntry, { kind: 'group' }> =>
      entry.kind === 'group' && entry.group.key === 'data'
    )

    menu.itemsControl.onActivate?.(dataGroup!, 1)
    expect(PopupManager.instance.current).not.toBeNull()

    menu.collapsed = false

    expect(PopupManager.instance.current).toBeNull()
    expect(menu.itemsControl.selectedItem).toMatchObject({ kind: 'item', item: { key: 'grid' } })
  })
})

it('preserves the expanded navigation accent policy after a collapse cycle', () => {
  const menu = new RenderNavigationMenu({ title: 'Navigation', groups })
  const initial = menu.itemsControl.itemShowAccent
  menu.collapsed = true
  expect(menu.itemsControl.itemShowAccent).toBe(false)
  menu.collapsed = false
  expect(menu.itemsControl.itemShowAccent).toBe(initial)
  menu.dispose()
})
