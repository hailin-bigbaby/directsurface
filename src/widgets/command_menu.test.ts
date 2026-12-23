import { describe, expect, it, vi } from 'vitest'
import {
  COMMAND_SCOPE_PROVIDER,
  CommandManager,
  CommandScope,
  type CommandScopeProvider,
} from '../core/command'
import { RenderObject, type BoxConstraints, type LayoutContext, type Offset } from '../core/render_object'
import type { PaintContext } from '../rendering/paint_context'
import {
  createCommandContextMenu,
  createCommandMenuBarItems,
  resolveCommandMenuEntries,
  type CommandMenuItem,
} from './command_menu'

class TestBox extends RenderObject {
  performLayout(_constraints: BoxConstraints, _context: LayoutContext): void {
    this.size = { width: 10, height: 10 }
  }

  performPaint(_context: PaintContext, _offset: Offset): void {}

  visitChildren(_visitor: (child: RenderObject) => void): void {}
}

class CommandScopeBox extends TestBox implements CommandScopeProvider {
  constructor(readonly scope: CommandScope) {
    super()
  }

  [COMMAND_SCOPE_PROVIDER](): CommandScope {
    return this.scope
  }
}

describe('command menu adapters', () => {
  it('resolves command states into context menu entries', () => {
    const manager = new CommandManager({
      permissionService: {
        has: permission => permission === 'record.save',
      },
    })
    manager.register({
      id: 'record.save',
      title: '保存',
      icon: 'document',
      shortcut: 'Ctrl+S',
      permission: 'record.save',
      execute: vi.fn(),
    })
    manager.register({
      id: 'record.audit',
      title: '审核',
      permission: 'record.audit',
      execute: vi.fn(),
    })
    manager.register({
      id: 'record.hidden',
      title: '隐藏',
      visible: () => false,
      execute: vi.fn(),
    })

    const entries = resolveCommandMenuEntries(manager, undefined, [
      { kind: 'command', commandId: 'record.save' },
      { kind: 'separator' },
      { kind: 'command', commandId: 'record.audit' },
      { kind: 'command', commandId: 'record.hidden' },
    ])

    expect(entries).toEqual([
      expect.objectContaining({
        label: '保存',
        icon: 'document',
        shortcut: 'Ctrl+S',
        disabled: false,
      }),
      { separator: true },
      expect.objectContaining({
        label: '审核',
        disabled: true,
      }),
    ])

    manager.dispose()
  })

  it('executes selected command menu entries through the current source scope', async () => {
    const manager = new CommandManager()
    const rootExecute = vi.fn()
    const localExecute = vi.fn()
    manager.register({ id: 'save', title: '全局保存', execute: rootExecute })
    const scope = new CommandScope(manager.rootScope)
    scope.register({ id: 'save', title: '页面保存', execute: localExecute })
    const source = new TestBox()
    source.parent = new CommandScopeBox(scope)

    const menu = createCommandContextMenu(manager, source, [
      { kind: 'command', commandId: 'save', key: 'save' },
    ])

    menu.onSelect('save')
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(rootExecute).not.toHaveBeenCalled()
    expect(localExecute).toHaveBeenCalledTimes(1)

    manager.dispose()
  })

  it('does not execute statically disabled menu entries through direct selection', async () => {
    const manager = new CommandManager()
    const execute = vi.fn()
    manager.register({ id: 'save', title: '保存', execute })
    const menu = createCommandContextMenu(manager, undefined, [
      { kind: 'command', commandId: 'save', key: 'save', disabled: true },
    ])

    expect(menu.entries[0]).toMatchObject({ key: 'save', disabled: true })

    menu.onSelect('save')
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(execute).not.toHaveBeenCalled()
    manager.dispose()
  })

  it('does not execute command-disabled menu entries through direct selection', async () => {
    const manager = new CommandManager()
    const execute = vi.fn()
    manager.register({
      id: 'save',
      title: '保存',
      canExecute: () => false,
      execute,
    })
    const menu = createCommandContextMenu(manager, undefined, [
      { kind: 'command', commandId: 'save', key: 'save' },
    ])

    expect(menu.entries[0]).toMatchObject({ key: 'save', disabled: true })

    menu.onSelect('save')
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(execute).not.toHaveBeenCalled()
    manager.dispose()
  })

  it('resolves identical item keys within their own menu and ignores disabled branches', async () => {
    const manager = new CommandManager()
    const calls: string[] = []
    const menus = ['first', 'second', 'disabled'].map(key => {
      manager.register({ id: key, title: key, execute: () => calls.push(key) })
      return {
        key, label: key, disabled: key === 'disabled',
        items: [{ kind: 'command' as const, key: 'save', commandId: key }],
      }
    })
    const bar = createCommandMenuBarItems(manager, undefined, menus)
    const context = createCommandContextMenu(manager, undefined, [{
      kind: 'submenu', key: 'blocked', label: 'Blocked', disabled: true, items: menus[2]!.items,
    }])
    bar.onSelect('first', 'save')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(calls).toEqual(['first'])
    bar.onSelect('second', 'save')
    await new Promise(resolve => setTimeout(resolve, 0))
    bar.onSelect('disabled', 'save')
    bar.onSelect('missing', 'save')
    context.onSelect('save')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(calls).toEqual(['first', 'second'])
    manager.dispose()
  })

  it('converts nested command menus for menu bars', async () => {
    const manager = new CommandManager()
    const execute = vi.fn()
    manager.register({
      id: 'record.submit',
      title: '提交',
      shortcut: 'Ctrl+Enter',
      execute,
    })
    const menus = createCommandMenuBarItems(manager, undefined, [{
      key: 'record',
      label: '文档',
      items: [
        {
          kind: 'submenu',
          key: 'workflow',
          label: '流程',
          items: [{ kind: 'command', commandId: 'record.submit', key: 'submit' }],
        },
      ],
    }])

    expect(menus.items).toEqual([{
      key: 'record',
      label: '文档',
      disabled: false,
      items: [
        expect.objectContaining({
          key: 'workflow',
          label: '流程',
          items: [expect.objectContaining({
            key: 'submit',
            label: '提交',
            shortcut: 'Ctrl+Enter',
          })],
        }),
      ],
    }])

    menus.onSelect('record', 'submit')
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(execute).toHaveBeenCalledTimes(1)
    manager.dispose()
  })

  it('trims separators around hidden command entries', () => {
    const manager = new CommandManager()
    const items: CommandMenuItem[] = [
      { kind: 'separator' },
      { kind: 'command', commandId: 'missing' },
      { kind: 'separator' },
      { kind: 'separator' },
    ]

    expect(resolveCommandMenuEntries(manager, undefined, items)).toEqual([])
    manager.dispose()
  })
})
