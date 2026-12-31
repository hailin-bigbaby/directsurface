// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RenderButton } from './button'
import { CommandManager, commandManagerContextKey, type AppCommand } from '../core/command'
import { AppContextRegistry } from '../core/app_context'
import { PipelineOwner } from '../core/render_object'
import { FocusManager } from '../core/focus_manager'
import { PopupManager } from '../core/popup_manager'
import { createTheme, lerpColor, rgba } from '../theme/theme'
import { GraphiteDarkTheme, SilverLightTheme } from '../theme/modern_theme'
import {
  contrastRatio, deriveButtonStyle, deriveToolbarButtonStyle, deriveToolbarStyle,
  resolveBgColor, resolveTextColor, type ButtonVariant,
} from '../theme/component_styles'
import { RenderCommandToolbar } from './command_toolbar'
import { RenderCommandButton } from './command_button'
import { RenderToolbar } from './toolbar'

const constraints = { minWidth: 0, maxWidth: 440, minHeight: 0, maxHeight: 60 }
const variants: ButtonVariant[] = ['default', 'primary', 'success', 'warning', 'danger', 'text', 'link']

afterEach(() => {
  PopupManager.disposeInstance()
  FocusManager.disposeInstance()
  vi.restoreAllMocks()
})

describe('Button and command appearance', () => {
  for (const [name, theme] of [
    ['silver', SilverLightTheme], ['graphite', GraphiteDarkTheme],
    ['custom', createTheme(SilverLightTheme, {
      accentSuccess: rgba(25, 206, 127), accentSuccessHover: rgba(1, 61, 24),
      accentWarning: rgba(110, 62, 4), accentWarningHover: rgba(255, 219, 12),
      contrastMode: 'high',
    })],
  ] as const) {
    it('derives legible state colors without changing measurements in ' + name, () => {
      const base = deriveButtonStyle(theme)
      const strip = deriveToolbarStyle(theme)
      for (const variant of ['success', 'warning'] as const) {
        const style = deriveButtonStyle(theme, variant)
        expect(style.normalBg).toEqual(variant === 'success' ? theme.accentSuccess : theme.accentWarning)
        expect(style).toMatchObject({ fontSize: base.fontSize, paddingH: base.paddingH, paddingV: base.paddingV })
        for (const bg of [style.normalBg, style.hoveredBg, style.pressedBg]) {
          expect(contrastRatio(style.text, bg, theme.surfacePanel)).toBeGreaterThanOrEqual(4.5)
        }
      }
      for (const variant of variants.slice(1)) {
        const style = deriveToolbarButtonStyle(theme, variant)
        expect(deriveToolbarButtonStyle(theme, variant)).toBe(style)
        for (const state of ['normal', 'hovered', 'pressed'] as const) {
          expect(contrastRatio(resolveTextColor(style.itemText, state),
            resolveBgColor(style.itemBg, state), strip.backgroundColor)).toBeGreaterThanOrEqual(4.5)
        }
        expect(resolveTextColor(style.itemText, 'disabled')).toEqual(strip.itemText.disabledText)
        expect(style.itemSpacing).toBe(strip.itemSpacing)
      }
    })
  }

  it('preserves framework hit rectangles and overflow decisions for all variants', () => {
    const bar = new RenderToolbar()
    for (const width of [140, 660]) {
      const geometry = (styled: boolean) => {
        bar.setGroups([{ id: 'tools', slot: 'leading', items: variants.map((variant, i) => ({
          kind: 'button', label: 'Action', id: String(i), icon: 'save', variant: styled ? variant : undefined,
        })) }])
        bar.layout({ ...constraints, maxWidth: width }, false, { theme: SilverLightTheme })
        return [bar.debugState(), variants.map((_, i) => bar.itemRect(String(i)))]
      }
      expect(geometry(true)).toEqual(geometry(false))
    }
    bar.dispose()
  })

  it('resolves inherited, overridden and suppressed icons through registry changes', () => {
    const a = new CommandManager()
    const b = new CommandManager()
    a.register({ id: 'save', title: 'Save', icon: 'save', execute() {} })
    b.register({ id: 'save', title: 'Save', icon: 'document', execute() {} })
    const registry = new AppContextRegistry(undefined, [[commandManagerContextKey, a]])
    const owner = new PipelineOwner({ appContext: registry })
    const buttons = ([undefined, 'check', null] as const).map(icon => new RenderCommandButton({ commandId: 'save', icon }))
    for (const button of buttons) { button.attach(owner); button.layout(constraints) }
    expect(buttons.map(b => b.icon)).toEqual(['save', 'check', undefined])
    expect(buttons[0]!.size.width).toBeGreaterThan(buttons[2]!.size.width)
    registry.set(commandManagerContextKey, b)
    expect(buttons.map(b => b.icon)).toEqual(['document', 'check', undefined])
    b.register({ id: 'save', title: 'Save', icon: 'not-in-the-catalog', execute() {} })
    for (const button of buttons) button.layout(constraints)
    expect(buttons.map(b => b.icon)).toEqual([undefined, 'check', undefined])
    expect(buttons[0]!.size.width).toBe(buttons[2]!.size.width)
    for (const button of buttons) button.dispose()
  })

  it('updates appearance in place and falls back to text without an icon', () => {
    const manager = new CommandManager()
    const execute = vi.fn()
    manager.register({ id: 'save', title: 'Save', icon: 'save', execute })
    const bar = new RenderCommandToolbar({ commandManager: manager, groups: [{
      id: 'main', slot: 'leading', items: [
        { kind: 'command', commandId: 'save', variant: 'primary' },
        { kind: 'command', commandId: 'save', id: 'override', icon: 'check', variant: 'success' },
        { kind: 'command', commandId: 'save', id: 'plain', icon: null, showLabel: false },
      ],
    }] })
    bar.attach(new PipelineOwner())
    bar.layout(constraints)
    const items = bar.groups[0]!.items
    expect(items).toMatchObject([
      { icon: 'save', variant: 'primary' }, { icon: 'check', variant: 'success' }, { icon: undefined, label: 'Save' },
    ])
    expect(bar.itemRect('plain')!.width).toBeGreaterThan(deriveToolbarStyle(SilverLightTheme).iconSize)
    bar.setCommandGroups([{ id: 'main', slot: 'leading', items: [
      { kind: 'command', commandId: 'save', variant: 'warning' },
      { kind: 'command', commandId: 'save', id: 'override', icon: 'check' },
      { kind: 'command', commandId: 'save', id: 'plain', icon: null, showLabel: false },
    ] }])
    bar.layout(constraints)
    expect(bar.groups[0]!.items[0]).toBe(items[0])
    expect(items[0]).toMatchObject({ variant: 'warning' })
    expect(items[1]).toMatchObject({ variant: undefined })
    bar.dispose()
  })
})

describe('Command identity, focus and compatibility', () => {
  function controls() {
    const manager = new CommandManager()
    const execute = vi.fn()
    const replace = vi.fn()
    const save: AppCommand = { id: 'save', icon: 'save', title: 'Save', execute }
    manager.register(save)
    manager.register({ id: 'remove', icon: 'trash', title: 'Remove', execute: replace })
    const bar = new RenderCommandToolbar({ commandManager: manager, groups: [{
      id: 'tools', slot: 'leading', items: [{ id: 'slot', kind: 'command', commandId: 'save', showLabel: false }],
    }] })
    const button = new RenderCommandButton({ commandManager: manager, commandId: 'save' })
    for (const c of [bar, button]) {
      c.attach(new PipelineOwner())
      c.layout(constraints)
    }
    return { bar, button, execute, replace, manager, save, dispose() { bar.dispose(); button.dispose(); manager.dispose() } }
  }
  const down = { pointerId: 1, type: 'down' as const, position: { x: 12, y: 12 } }
  const up = { ...down, type: 'up' as const }

  for (const kind of ['bar', 'button'] as const) {
    it.each(['replace', 'disable', 'hide', 'invalidate'])('%s during a press on ' + kind, async change => {
      const t = controls()
      const control = t[kind]
      try {
        control.onPointerDown(down)
        if (change === 'replace') t.manager.register({ ...t.save, execute: t.replace })
        if (change === 'invalidate') t.manager.invalidate()
        if (change === 'hide' || change === 'disable') {
          t.save[change === 'hide' ? 'visible' : 'enabled'] = () => false
          t.manager.invalidate()
          t.save[change === 'hide' ? 'visible' : 'enabled'] = () => true
          t.manager.invalidate()
        }
        control.layout(constraints)
        control.onPointerUp(up)
        await Promise.resolve()
        expect(t.replace).not.toHaveBeenCalled()
        expect(t.execute).toHaveBeenCalledTimes(change === 'invalidate' ? 1 : 0)
      } finally { t.dispose() }
    })
  }

  it('cancels a reused slot even if its rectangle and explicit icon are unchanged', async () => {
    const t = controls()
    try {
      t.bar.onPointerDown(down)
      t.bar.setCommandGroups([{ id: 'tools', slot: 'leading', items: [
        { kind: 'command', id: 'slot', commandId: 'remove', label: 'Save', icon: 'save', showLabel: false },
      ] }])
      t.bar.layout(constraints)
      t.bar.onPointerUp(up)
      await Promise.resolve()
      expect(t.replace).not.toHaveBeenCalled()
      t.bar.onPointerDown(down)
      t.bar.onPointerUp(up)
      await Promise.resolve()
      expect(t.replace).toHaveBeenCalledOnce()
    } finally { t.dispose() }
  })

  it.each([true, false])('preserves keyboard focus without stealing it back (move=%s)', async move => {
    const t = controls()
    let finish!: () => void
    const pending = new Promise<void>(resolve => { finish = resolve })
    try {
      t.execute.mockReturnValue(pending)
      t.button.requestFocus()
      const width = t.button.size.width
      t.button.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))
      await Promise.resolve()
      expect(t.button.loading).toBe(true)
      expect(t.button.isFocused).toBe(true)
      t.button.layout(constraints)
      expect(t.button.size.width).toBe(width)
      t.button.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', repeat: true }))
      t.button.onPointerDown(down)
      t.button.onPointerUp(up)
      if (move) t.bar.requestFocus()
      finish()
      await vi.waitFor(() => expect(t.button.loading).toBe(false))
      expect(t.execute).toHaveBeenCalledOnce()
      expect(t.execute.mock.calls[0]![0].trigger).toBe('keyboard')
      expect(FocusManager.instance.current).toBe(move ? t.bar : t.button)
    } finally { finish(); t.dispose() }
  })

  it('reports keyboard execution from the toolbar', async () => {
    const t = controls()
    try {
      t.bar.requestFocus()
      t.bar.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))
      await Promise.resolve()
      expect(t.execute.mock.calls[0]![0].trigger).toBe('keyboard')
    } finally { t.dispose() }
  })

  it('allows a subclass to declare a readonly icon field', () => {
    class SaveButton extends RenderButton {
      override readonly icon = 'save' as const
    }
    const button = new SaveButton({ label: 'I' })
    expect(button.icon).toBe('save')
    button.dispose()
  })

  it('avoids unsafe intermediate colors while retaining ordinary transitions', () => {
    const theme = createTheme(SilverLightTheme, {
      accentSuccess: rgba(0, 190, 0), accentSuccessHover: rgba(255, 0, 0),
    })
    const style = deriveButtonStyle(theme, 'success')
    expect(contrastRatio(style.text, lerpColor(style.normalBg, style.hoveredBg, .5))).toBeLessThan(4.5)
    expect(style.animateBackground).toBe(false)
    expect(deriveButtonStyle(SilverLightTheme, 'success').animateBackground).toBe(true)
    for (const bg of [style.normalBg, style.hoveredBg, style.pressedBg])
      expect(contrastRatio(style.text, bg)).toBeGreaterThanOrEqual(4.5)
  })
})

it('keeps Enter on the busy toolbar command without disabling arrow navigation', async () => {
  const manager = new CommandManager()
  const remove = vi.fn()
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  manager.register({ id: 'remove', title: 'Remove', execute: remove })
  manager.register({ id: 'save', title: 'Save', execute: () => pending })
  const bar = new RenderCommandToolbar({ commandManager: manager, groups: [{
    id: 'a', slot: 'leading', items: [
      { kind: 'command', commandId: 'remove' }, { kind: 'command', commandId: 'save' },
    ],
  }] })
  const press = (key: string) => bar.onKeyDown(new KeyboardEvent('keydown', { key }))
  try {
    bar.attach(new PipelineOwner())
    bar.layout(constraints)
    bar.requestFocus()
    press('End')
    press('Enter')
    await Promise.resolve()
    press('Enter')
    await Promise.resolve()
    expect(remove).not.toHaveBeenCalled()
    press('ArrowLeft')
    press('Enter')
    await Promise.resolve()
    expect(remove).toHaveBeenCalledOnce()
  } finally { finish(); bar.dispose(); manager.dispose() }
})
