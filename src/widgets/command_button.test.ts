import { describe, expect, it, vi } from 'vitest'
import { AppContextRegistry } from '../core/app_context'
import { CommandManager, commandManagerContextKey } from '../core/command'
import { PipelineOwner, type BoxConstraints } from '../core/render_object'
import { ImGuiLightTheme } from '../theme/default_theme'
import { RenderCommandScope } from '../layout/render_command_scope'
import { RenderCommandButton } from './command_button'

const constraints: BoxConstraints = {
  minWidth: 0,
  maxWidth: 160,
  minHeight: 0,
  maxHeight: 40,
}

describe('RenderCommandButton', () => {
  it.each(['replace', 'reattach'])('cancels a pending press on manager %s', async mode => {
    vi.stubGlobal('requestAnimationFrame', () => 1)
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
    const a = new CommandManager()
    const b = new CommandManager()
    const execute = vi.fn()
    const context = new AppContextRegistry(undefined, [[commandManagerContextKey, a]])
    const button = new RenderCommandButton({ commandId: 'save' })
    try {
      for (const manager of [a, b]) manager.register({ id: 'save', title: 'Save', execute })
      button.attach(new PipelineOwner({ appContext: context }))
      button.layout(constraints)
      const position = { x: 4, y: 4 }
      button.onPointerDown({ pointerId: 1, type: 'down', position })
      if (mode === 'reattach') button.detach()
      context.set(commandManagerContextKey, b)
      if (mode === 'reattach') button.attach(new PipelineOwner({ appContext: context }))
      button.onPointerUp({ pointerId: 1, type: 'up', position })
      await Promise.resolve()
      expect(execute).not.toHaveBeenCalled()
      button.onPointerDown({ pointerId: 2, type: 'down', position })
      button.onPointerUp({ pointerId: 2, type: 'up', position })
      await Promise.resolve()
      expect(execute).toHaveBeenCalledOnce()
    } finally {
      button.dispose()
      context.dispose()
      a.dispose()
      b.dispose()
      vi.unstubAllGlobals()
    }
  })

  it('re-evaluates an explicitly bound command when the page context is replaced', () => {
    const a = new AppContextRegistry(undefined, { menu: 'edit' })
    const b = new AppContextRegistry(undefined, { menu: 'read' })
    const owner = new PipelineOwner({ appContext: a })
    const manager = new CommandManager({
      permissionService: { has: (_, ctx) => ctx.appContext.get('menu') === 'edit' },
    })
    manager.register({ id: 'save', title: 'Save', permission: 'write', execute: vi.fn() })
    const button = new RenderCommandButton({ commandId: 'save', commandManager: manager })
    button.attach(owner)
    expect(button.disabled).toBe(false)
    owner.setAppContext(b)
    expect(button.disabled).toBe(true)
    button.dispose()
    manager.dispose()
    a.dispose()
    b.dispose()
  })

  it('tracks a same-version context override, its removal, and the parent fallback', () => {
    const a = new CommandManager()
    const b = new CommandManager()
    const root = new AppContextRegistry(undefined, [[commandManagerContextKey, a]])
    const context = root.derive()
    let enabled = false
    a.register({ id: 'save', title: 'A', execute: vi.fn() })
    b.register({ id: 'save', title: 'B', enabled: () => enabled, execute: vi.fn() })
    const button = new RenderCommandButton({ commandId: 'save' })
    button.attach(new PipelineOwner({ appContext: context }))
    expect(button.label).toBe('A')
    context.set(commandManagerContextKey, b)
    expect(button.label).toBe('B')
    expect(button.disabled).toBe(true)
    enabled = true
    a.invalidate()
    expect(button.disabled).toBe(true)
    b.invalidate()
    expect(button.disabled).toBe(false)
    context.delete(commandManagerContextKey)
    expect(button.label).toBe('A')
    root.clear()
    expect(button.commandState).toBeUndefined()
    expect(button.disabled).toBe(true)
    button.dispose()
    context.set(commandManagerContextKey, b)
    expect(button.disabled).toBe(true)
    context.dispose()
    root.dispose()
    a.dispose()
    b.dispose()
  })

  it('binds label disabled state and execution to a scoped command', async () => {
    const manager = new CommandManager()
    const appContext = new AppContextRegistry(undefined, [[commandManagerContextKey, manager]])
    const owner = new PipelineOwner({ appContext }, ImGuiLightTheme)
    const execute = vi.fn()
    let dirty = false
    const button = new RenderCommandButton({ commandId: 'save' })
    const scope = new RenderCommandScope({
      commandManager: manager,
      commands: [{
        id: 'save',
        title: '保存文档',
        canExecute: () => dirty,
        disabledReason: () => '没有未保存内容',
        execute,
      }],
      child: button,
    })

    scope.attach(owner)
    scope.layout(constraints, false, { theme: ImGuiLightTheme, pass: 'layout' })

    expect(button.label).toBe('保存文档')
    expect(button.disabled).toBe(true)
    expect(button.tooltip).toBe('没有未保存内容')

    dirty = true
    manager.invalidate()
    scope.layout(constraints, false, { theme: ImGuiLightTheme, pass: 'layout' })

    expect(button.disabled).toBe(false)
    await button.executeCommand('click')

    expect(execute).toHaveBeenCalledTimes(1)

    scope.dispose()
    manager.dispose()
    appContext.dispose()
  })

  it('keeps missing commands inert', async () => {
    const manager = new CommandManager()
    const button = new RenderCommandButton({ commandId: 'missing', commandManager: manager })

    button.layout(constraints, false, { theme: ImGuiLightTheme, pass: 'layout' })
    await button.executeCommand('click')

    expect(button.disabled).toBe(true)
    expect(button.commandState?.reason).toBe('命令不存在')

    button.dispose()
    manager.dispose()
  })

  it('collapses when the bound command is not visible', () => {
    const manager = new CommandManager()
    let commandVisible = false
    manager.register({
      id: 'audit',
      title: '审核',
      visible: () => commandVisible,
      execute: vi.fn(),
    })
    const button = new RenderCommandButton({ commandId: 'audit', commandManager: manager })

    button.layout(constraints, false, { theme: ImGuiLightTheme, pass: 'layout' })

    expect(button.visible).toBe(false)
    expect(button.size).toEqual({ width: 0, height: 0 })

    commandVisible = true
    manager.invalidate()
    button.refreshCommandState(true)
    button.layout(constraints, false, { theme: ImGuiLightTheme, pass: 'layout' })

    expect(button.visible).toBe(true)
    expect(button.size.width).toBeGreaterThan(0)

    button.dispose()
    manager.dispose()
  })
})

it('reports click failures once while explicit button execution still rejects', async () => {
  const manager = new CommandManager()
  const onError = vi.fn()
  const failure = new Error('button execution failed')
  manager.addInterceptor({ onError })
  manager.rootScope.register({ id: 'failed', title: 'Fail', execute: async () => { throw failure } })
  const button = new RenderCommandButton({ commandId: 'failed', commandManager: manager })
  try {
    button.onClick?.()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(onError).toHaveBeenCalledOnce()
    await expect(button.executeCommand()).rejects.toBe(failure)
    expect(onError).toHaveBeenCalledTimes(2)
  } finally {
    button.dispose()
    manager.dispose()
  }
})
