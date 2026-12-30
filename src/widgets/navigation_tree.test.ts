// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { InputComposer } from '../core/input_composer'
import { PopupManager } from '../core/popup_manager'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { RenderNavigationMenu, type NavigationMenuNode } from './navigation_menu'

const nodes: NavigationMenuNode[] = [
  { key: 'work', title: 'Workspace', icon: 'person', children: [
    { key: 'reports', title: 'Reports', children: [
      { key: 'sales', title: 'Sales', children: [
        { key: 'daily', title: 'Daily report' }, { key: 'monthly', title: 'Monthly report' },
      ] },
    ] },
    { key: 'tools', title: 'Tools', children: [{ key: 'edit', title: 'Editor' }] },
  ] },
  { key: 'blocked', title: 'Disabled', disabled: true, children: [{ key: 'no', title: 'Hidden' }] },
  { key: 'help', title: 'Help' },
]

const keys = (menu: RenderNavigationMenu) => menu.visibleEntries.map(e => e.kind === 'group' ? e.group.key : e.item.key)
const layout = (menu: RenderNavigationMenu) =>
  menu.layout({ minWidth: 0, maxWidth: 400, minHeight: 250, maxHeight: 250 }, false, { theme: ImGuiDarkTheme })
const press = (key: string) => new KeyboardEvent('keydown', { key, cancelable: true })

afterEach(() => {
  PopupManager.disposeInstance()
  InputComposer.disposeInstance()
  FocusManager.disposeInstance()
  vi.restoreAllMocks()
})

describe('Navigation tree', () => {
  it('keeps the selected path stable until release, even with layout between down and up', () => {
    const events: string[] = []
    const menu = new RenderNavigationMenu({ title: 'Nav', nodes, selectedKey: 'daily',
      onSelectionChange: item => events.push('select ' + item.key),
      onItemActivate: item => events.push('activate ' + item.key) })
    const arrange = () => menu.layout({ minWidth: 0, maxWidth: 400, minHeight: 500, maxHeight: 500 })
    arrange()
    const target = menu.itemsControl.debugContainers().find(c => c.itemKey === 'item:help')!
    const position = { x: target.globalOffset.x + 12, y: target.globalOffset.y + 12 }
    menu.itemsControl.onPointerDown({ type: 'down', pointerId: 1, position })
    arrange()
    expect(menu.selectedKey).toBe('daily')
    expect(keys(menu)).toContain('daily')
    menu.itemsControl.onPointerUp({ type: 'up', pointerId: 1, position })
    expect(events).toEqual(['select help', 'activate help'])
    expect(menu.selectedKey).toBe('help')
    menu.dispose()
  })

  it.each(['cancel', 'swap', 'other pointer'])('ignores a stale release after %s', reason => {
    const onItemActivate = vi.fn()
    const menu = new RenderNavigationMenu({ title: 'Nav', nodes, onItemActivate })
    layout(menu)
    const row = menu.itemsControl.debugContainers().at(-1)!
    const position = { x: row.globalOffset.x + 12, y: row.globalOffset.y + 12 }
    menu.itemsControl.onPointerDown({ type: 'down', pointerId: 5, position })
    if (reason === 'swap') menu.nodes = nodes
    if (reason === 'cancel') menu.itemsControl.onPointerCancel({ type: 'cancel', pointerId: 5, position })
    menu.itemsControl.onPointerUp({ type: 'up', pointerId: reason === 'other pointer' ? 6 : 5, position })
    expect(onItemActivate).not.toHaveBeenCalled()
    expect(menu.selectedKey).toBeNull()
    menu.dispose()
  })

  it.each(['remove', 'replace', 'redirect', 'disable', 'dispose'])('rechecks keyboard targets after selection callbacks that %s', action => {
    const onItemActivate = vi.fn()
    const menu = new RenderNavigationMenu({ title: 'Nav', nodes, selectedKey: 'daily', onItemActivate })
    layout(menu)
    menu.onSelectionChange = () => {
      if (action === 'remove') menu.nodes = []
      if (action === 'replace') menu.nodes = nodes
      if (action === 'redirect') menu.selectedKey = 'help'
      if (action === 'disable') menu.disabled = true
      if (action === 'dispose') menu.dispose()
    }
    menu.itemsControl.focusIn()
    menu.itemsControl.onKeyDown(press('ArrowDown'))
    menu.itemsControl.onKeyDown(press('Enter'))
    expect(onItemActivate).not.toHaveBeenCalled()
    if (action !== 'dispose') menu.dispose()
  })

  it('uses Space to expand and activate once, ignoring autorepeat', () => {
    const onItemActivate = vi.fn()
    const menu = new RenderNavigationMenu({ title: 'Nav', nodes, onItemActivate })
    layout(menu)
    menu.itemsControl.focusIn()
    menu.itemsControl.onKeyDown(press(' '))
    expect(keys(menu)).toContain('reports')
    menu.itemsControl.onKeyDown(press('End'))
    menu.itemsControl.onKeyDown(press(' '))
    menu.itemsControl.onKeyDown(new KeyboardEvent('keydown', { key: ' ', repeat: true }))
    expect(menu.selectedKey).toBe('help')
    expect(onItemActivate).toHaveBeenCalledOnce()
    menu.dispose()
  })

  it('reveals selected ancestors and keeps user expansion independent of search and automatic expansion', () => {
    const onExpandChange = vi.fn()
    const menu = new RenderNavigationMenu({ title: 'Nav', nodes, accordion: true, selectedKey: 'daily', onExpandChange })
    expect(keys(menu)).toEqual(['work', 'reports', 'sales', 'daily', 'monthly', 'tools', 'blocked', 'help'])
    menu.toggleGroup('tools')
    expect(onExpandChange.mock.calls).toEqual([['reports', false], ['tools', true]])
    expect(menu.selectedItem).toBeNull()
    expect(menu.selectedGlobalItem?.key).toBe('daily')
    menu.searchValue = 'DAILY'
    expect(keys(menu)).toEqual(['work', 'reports', 'sales', 'daily'])
    menu.searchValue = ''
    expect(keys(menu)).toContain('edit')
    expect(keys(menu)).not.toContain('daily')
    menu.selectedKey = 'monthly'
    expect(menu.selectedItem?.key).toBe('monthly')
    expect(keys(menu)).not.toContain('edit')
    menu.dispose()
  })

  it('keeps manual selection hidden when auto expansion is off and rejects invalid replacements atomically', () => {
    const menu = new RenderNavigationMenu({ title: 'Nav', nodes, selectedKey: 'daily', autoExpandSelected: false })
    expect(keys(menu)).toEqual(['work', 'blocked', 'help'])
    expect(() => { menu.nodes = [...nodes, nodes[0]!] }).toThrow(/unique/)
    const children: NavigationMenuNode[] = []
    children.push({ key: 'loop', title: 'Loop', children })
    expect(() => { menu.nodes = children }).toThrow(/unique/)
    expect(menu.selectedGlobalItem?.key).toBe('daily')
    menu.nodes = [nodes[2]!]
    expect(menu.selectedKey).toBeNull()
    menu.dispose()
  })

  it('uses left/right for branch navigation and skips disabled siblings', () => {
    const onItemActivate = vi.fn()
    const menu = new RenderNavigationMenu({ nodes, title: 'Admin', onItemActivate })
    layout(menu)
    menu.itemsControl.focusIn()
    const send = (key: string) => menu.itemsControl.onKeyDown(press(key))
    send('ArrowRight')
    send('ArrowRight')
    expect(menu.itemsControl.debugState().focusedKey).toBe('group:reports')
    send('ArrowLeft')
    send('ArrowLeft')
    expect(keys(menu)).not.toContain('reports')
    send('ArrowDown')
    send('Enter')
    expect(onItemActivate).toHaveBeenCalledWith(expect.objectContaining({ key: 'help' }))
    menu.dispose()
  })

  it('notifies once per changed selection and once per activation', () => {
    const onSelectionChange = vi.fn()
    const onItemActivate = vi.fn()
    const menu = new RenderNavigationMenu({ title: 'Nav', nodes, onSelectionChange, onItemActivate })
    const help = menu.visibleEntries.at(-1)!
    menu.itemsControl.onActivate!(help, 2)
    menu.itemsControl.onActivate!(help, 2)
    expect(onSelectionChange).toHaveBeenCalledOnce()
    expect(onItemActivate).toHaveBeenCalledTimes(2)
    menu.selectedKey = 'daily'
    expect(onSelectionChange).toHaveBeenCalledOnce()
    menu.dispose()
  })

  it('allows Space through nested rail popups and discards the leaf if selection removes it', () => {
    const onItemActivate = vi.fn()
    const menu = new RenderNavigationMenu({ title: 'Nav', nodes, collapsed: true, onItemActivate })
    const popups = PopupManager.instance
    popups.setContextProvider(() => ({ theme: ImGuiDarkTheme, viewport: { width: 640, height: 400, dpr: 1 } }))
    layout(menu)
    menu.itemsControl.onActivate!(menu.visibleEntries[0]!, 0)
    menu.onSelectionChange = () => { menu.nodes = [] }
    for (const key of ['ArrowDown', ' ', 'ArrowDown', ' ', 'ArrowDown', ' ']) popups.handleKeyDown(press(key))
    expect(menu.nodes).toHaveLength(0)
    expect(popups.hasOpen).toBe(false)
    expect(onItemActivate).not.toHaveBeenCalled()
    menu.dispose()
  })

  it('closes one submenu per Escape and discards overlays when data changes', () => {
    const menu = new RenderNavigationMenu({ title: 'Nav', nodes, collapsed: true, collapsedWidth: 64 })
    const popups = PopupManager.instance
    popups.setContextProvider(() => ({ theme: ImGuiDarkTheme, viewport: { width: 480, height: 360, dpr: 1 } }))
    layout(menu)
    expect(menu.currentWidth).toBe(64)
    menu.itemsControl.onActivate!(menu.visibleEntries[0]!, 0)
    for (const key of ['ArrowDown', 'ArrowRight', 'ArrowDown', 'ArrowRight']) popups.handleKeyDown(press(key))
    expect(popups.stack.length).toBe(3)
    popups.handleKeyDown(press('Escape'))
    expect(popups.stack.length).toBe(2)
    menu.nodes = [nodes[2]!]
    expect(popups.hasOpen).toBe(false)
    menu.dispose()
  })

  it.each([true, false])('respects autoScrollSelected=%s on initial layout and updated selection', autoScrollSelected => {
    const items = Array.from({ length: 100 }, (_, i) => ({ key: 'leaf' + i, title: 'Item ' + i }))
    const menu = new RenderNavigationMenu({ title: 'Nav', nodes: items, selectedKey: 'leaf99',
      expandedWidth: 285, autoScrollSelected })
    layout(menu)
    expect(menu.currentWidth).toBe(285)
    expect(menu.itemsControl.scrollY > 0).toBe(autoScrollSelected)
    menu.selectedKey = 'leaf0'
    layout(menu)
    expect(menu.itemsControl.scrollY).toBe(0)
    menu.dispose()
  })
})
