import { describe, expect, it, vi } from 'vitest'
import { PipelineOwner } from '../core/render_object'
import { RenderText } from '../widgets/basic'
import { CommandManager } from '../core/command'
import { RenderCommandScope } from './render_command_scope'

describe('RenderCommandScope', () => {
  it('detaches replaced content without disposing it', () => {
    const old = new RenderText('old')
    const next = new RenderText('next')
    const owner = new PipelineOwner()
    const scope = new RenderCommandScope({ child: old })
    scope.attach(owner)
    scope.setChild(next)
    expect(old.parent).toBeUndefined()
    expect(old.owner).toBeUndefined()
    expect(next.owner).toBe(owner)
    scope.setChild(old)
    expect(old.owner).toBe(owner)
    expect(next.owner).toBeUndefined()
    scope.dispose()
    next.dispose()
  })

  it('invalidates the command manager when commands are registered or disposed dynamically', () => {
    const manager = new CommandManager()
    const listener = vi.fn()
    manager.subscribe(listener)
    const scope = new RenderCommandScope({ commandManager: manager })

    const dispose = scope.register({
      id: 'save',
      title: '保存',
      execute: vi.fn(),
    })

    expect(listener).toHaveBeenCalledTimes(1)
    expect(manager.evaluate('save', { source: scope }).visible).toBe(true)

    dispose()

    expect(listener).toHaveBeenCalledTimes(2)
    expect(manager.evaluate('save', { source: scope }).visible).toBe(false)

    scope.dispose()
    manager.dispose()
  })

  it('passes debug labels to owned command scopes for diagnostics', () => {
    const manager = new CommandManager()
    const scope = new RenderCommandScope({
      commandManager: manager,
      debugLabel: 'record-page',
      commands: [{
        id: 'save',
        title: '保存',
        execute: vi.fn(),
      }],
    })

    const inspection = manager.inspect('save', { source: scope })

    expect(inspection.sourceScopeLabel).toBe('record-page')
    expect(inspection.ownerScopeLabel).toBe('record-page')

    scope.dispose()
    manager.dispose()
  })

  it('allows dynamic command disposers to run after scope and manager disposal', () => {
    const manager = new CommandManager()
    const scope = new RenderCommandScope({ commandManager: manager })
    const dispose = scope.register({
      id: 'save',
      title: '保存',
      execute: vi.fn(),
    })

    scope.dispose()
    manager.dispose()

    expect(() => dispose()).not.toThrow()
  })
})
