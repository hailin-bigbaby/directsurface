import { describe, expect, it, vi } from 'vitest'
import {
  AppContextRegistry,
  createAppContextKey,
} from './app_context'

describe('AppContextRegistry', () => {
  it('finishes reverse-order cleanup and propagates the first failure', () => {
    const context = new AppContextRegistry()
    const calls: string[] = []
    context.set('first', 1, { dispose: () => { calls.push('first') } })
    context.set('last', 2, { dispose: () => {
      expect(context.get('first')).toBe(1)
      calls.push('last')
      throw Error('cleanup')
    } })
    const revision = context.revision
    expect(() => context.dispose()).toThrow('cleanup')
    expect([...context.keys()]).toEqual([])
    expect(context.revision).toBe(revision + 1)
    context.dispose()
    expect(calls).toEqual(['last', 'first'])
  })

  it('stores typed values and falls back to parent registries', () => {
    const userKey = createAppContextKey<{ id: string }>('user')
    const root = new AppContextRegistry()
    root.set(userKey, { id: 'root' })
    root.set('theme', 'light')

    const child = root.derive()
    expect(child.get(userKey)).toEqual({ id: 'root' })
    expect(child.get('theme')).toBe('light')

    child.set(userKey, { id: 'child' })
    expect(child.get(userKey)).toEqual({ id: 'child' })
    expect(root.get(userKey)).toEqual({ id: 'root' })
  })

  it('keeps derived registries isolated from parent writes', () => {
    const key = createAppContextKey<number>('count')
    const root = new AppContextRegistry()
    const child = root.derive()

    child.set(key, 2)
    root.set(key, 1)

    expect(child.get(key)).toBe(2)
    expect(root.get(key)).toBe(1)
  })

  it('disposes only entries that explicitly opt into disposal', () => {
    const ownedKey = createAppContextKey<{ dispose(): void }>('owned')
    const sharedKey = createAppContextKey<{ dispose(): void }>('shared')
    const ownedDispose = vi.fn()
    const sharedDispose = vi.fn()
    const context = new AppContextRegistry()

    context.setDisposable(ownedKey, { dispose: ownedDispose })
    context.set(sharedKey, { dispose: sharedDispose })
    context.dispose()

    expect(ownedDispose).toHaveBeenCalledTimes(1)
    expect(sharedDispose).not.toHaveBeenCalled()
    expect(context.disposed).toBe(true)
    expect(() => context.set('next', true)).toThrow('disposed')
  })

  it('increments revision when own entries change', () => {
    const context = new AppContextRegistry()
    const initial = context.revision

    context.set('status', 'draft')
    expect(context.revision).toBe(initial + 1)

    context.set('status', 'signed')
    expect(context.revision).toBe(initial + 2)

    context.delete('status')
    expect(context.revision).toBe(initial + 3)

    context.clear()
    expect(context.revision).toBe(initial + 3)
  })

})
