import { describe, expect, it, vi } from 'vitest'
import { DocumentNavigationController } from './document_navigation'

function create() {
  return new DocumentNavigationController({
    initialParams: { id: 'A', section: 'summary' },
    normalize: (value: unknown) => {
      const next = value as { id: string; section: string }
      if (!next || typeof next.id !== 'string' || !['summary', 'history'].includes(next.section)) throw new Error('Invalid parameters')
      return { id: next.id, section: next.section }
    },
    equals: (a, b) => a.id === b.id && a.section === b.section,
    sameDocument: (a, b) => a.id === b.id,
  })
}
const history = { id: 'A', section: 'history' }
const summary = { id: 'A', section: 'summary' }
describe('document navigation parameters', () => {
  it('reads initial state, replaces parameters once and skips equivalent updates', async () => {
    const c = create(), listener = vi.fn()
    c.reader.subscribe(listener)
    expect(listener).not.toHaveBeenCalled()
    expect(c.reader.getSnapshot()).toEqual({ params: summary, revision: 0 })
    expect((await c.requestUpdate(history)).status).toBe('committed')
    expect(c.reader.getSnapshot()).toEqual({ params: history, revision: 1 })
    expect((await c.requestUpdate(history)).status).toBe('unchanged')
    expect(listener).toHaveBeenCalledTimes(1)
  })
  it('copies and deeply freezes JSON without freezing caller objects or invoking accessors', async () => {
    const original = { nested: { values: [1, 2] } }
    const c = new DocumentNavigationController({ initialParams: original, normalize: value => value as typeof original, equals: () => false, sameDocument: () => true })
    expect(Object.isFrozen(original.nested)).toBe(false)
    original.nested.values.push(3)
    expect(c.reader.getSnapshot().params.nested.values).toEqual([1, 2])
    expect(() => (c.reader.getSnapshot().params.nested.values as number[]).push(4)).toThrow()
    const pending = c.requestUpdate(original)
    original.nested.values.push(5)
    await pending
    expect(c.reader.getSnapshot().params.nested.values).toEqual([1, 2, 3])
    const getter = vi.fn(() => 1), value: unknown[] = []
    Object.defineProperty(value, '0', { get: getter, enumerable: true, configurable: true })
    const prepared = c.prepare({ nested: { values: value as number[] } })
    expect(prepared.status).toBe('failed')
    expect(getter).not.toHaveBeenCalled()
    expect(c.prepare({ nested: { values: [NaN] } }).status).toBe('failed')
  })
  it('rejects identity changes, invalid input and failed activation without modifying state', async () => {
    const c = create(), listener = vi.fn()
    c.reader.subscribe(listener)
    expect((await c.requestUpdate({ id: 'B', section: 'history' })).status).toBe('cancelled')
    expect((await c.requestUpdate({ id: 'A', section: 'bad' })).status).toBe('failed')
    const prepared = c.prepare(history)
    expect(prepared.status).toBe('prepared')
    if (prepared.status === 'prepared') expect(prepared.commit(() => false)).toEqual({ status: 'cancelled', reason: 'activation-rejected' })
    expect(c.reader.getSnapshot().revision).toBe(0)
    expect(listener).not.toHaveBeenCalled()
  })
  it('invalidates older preparations on unchanged navigation without replacing the snapshot or notifying', () => {
    const c = create(), older = c.prepare(history), snapshot = c.reader.getSnapshot()
    const listener = vi.fn(), gate = vi.fn(() => true), staleGate = vi.fn(() => true)
    c.reader.subscribe(listener)
    const unchanged = c.prepare(summary)
    if (unchanged.status !== 'prepared' || older.status !== 'prepared') throw new Error('Expected preparations')
    expect(unchanged.commit(gate).status).toBe('unchanged')
    expect(gate).toHaveBeenCalledOnce()
    expect(older.commit(staleGate)).toEqual({ status: 'cancelled', reason: 'stale' })
    expect(staleGate).not.toHaveBeenCalled()
    expect(c.reader.getSnapshot()).toBe(snapshot)
    expect(c.reader.getSnapshot().revision).toBe(0)
    expect(listener).not.toHaveBeenCalled()
  })
  it('keeps fresh preparations usable after unchanged navigation and preserves single-use semantics', () => {
    const c = create(), unchanged = c.prepare(summary)
    if (unchanged.status !== 'prepared') throw new Error('Expected preparation')
    expect(unchanged.commit().status).toBe('unchanged')
    const fresh = c.prepare(history), stale = c.prepare(history)
    if (fresh.status !== 'prepared' || stale.status !== 'prepared') throw new Error('Expected preparations')
    expect(fresh.commit().status).toBe('committed')
    expect(fresh.commit()).toEqual({ status: 'cancelled', reason: 'consumed' })
    expect(stale.commit()).toEqual({ status: 'cancelled', reason: 'stale' })
  })
  it('does not invalidate an older preparation when a newer activation is rejected', () => {
    const c = create(), older = c.prepare(history), rejected = c.prepare(summary)
    if (older.status !== 'prepared' || rejected.status !== 'prepared') throw new Error('Expected preparations')
    expect(rejected.commit(() => false)).toEqual({ status: 'cancelled', reason: 'activation-rejected' })
    expect(older.commit().status).toBe('committed')
  })
  it('does not change state while waiting for confirmation and cancels late confirmations', async () => {
    const c = create()
    let finish!: (value: boolean) => void
    let signal!: AbortSignal
    const request = c.requestUpdate(history, { confirm: (_next, ctx) => { signal = ctx.signal; return new Promise(resolve => { finish = resolve }) } })
    await Promise.resolve()
    expect(c.reader.getSnapshot().revision).toBe(0)
    expect((await c.requestUpdate(summary)).status).toBe('unchanged')
    expect((await request).status).toBe('cancelled')
    expect(signal.aborted).toBe(true)
    finish(true)
    await Promise.resolve()
    expect(c.reader.getSnapshot().params).toEqual(summary)
    expect((await c.requestUpdate(history, { confirm: () => false })).status).toBe('cancelled')
    expect((await c.requestUpdate(history, { confirm: () => { throw new Error('failed') } })).status).toBe('failed')
  })
  it('supersedes a waiting update when the host activates an unchanged prepared target', async () => {
    const c = create(), listener = vi.fn()
    c.reader.subscribe(listener)
    let signal!: AbortSignal
    const waiting = c.requestUpdate(history, { confirm: (_next, ctx) => { signal = ctx.signal; return new Promise(() => {}) } })
    await Promise.resolve()
    const prepared = c.prepare(summary)
    if (prepared.status !== 'prepared') throw new Error('Expected preparation')
    expect(prepared.commit(() => true).status).toBe('unchanged')
    expect((await waiting).status).toBe('cancelled')
    expect(signal.aborted).toBe(true)
    expect(c.reader.getSnapshot().revision).toBe(0)
    expect(listener).not.toHaveBeenCalled()
  })
  it('preserves the newest request made from an abort listener', async () => {
    const c = create()
    let reentered!: ReturnType<typeof c.requestUpdate>
    const first = c.requestUpdate(history, { confirm: (_next, ctx) => {
      ctx.signal.addEventListener('abort', () => { reentered = c.requestUpdate(history) })
      return new Promise(() => {})
    } })
    await Promise.resolve()
    const second = c.requestUpdate(summary)
    expect((await first).status).toBe('cancelled')
    expect((await second).status).toBe('cancelled')
    expect((await reentered).status).toBe('committed')
    expect(c.reader.getSnapshot().params).toEqual(history)
  })
  it('queues requests from listeners and isolates listener errors without rolling back commits', async () => {
    const onError = vi.fn()
    const c = new DocumentNavigationController({ initialParams: { value: 0 }, normalize: v => v as { value: number }, equals: (a, b) => a.value === b.value, sameDocument: () => true, onError })
    const observed: number[] = []
    let nested!: ReturnType<typeof c.requestUpdate>
    c.reader.subscribe(() => {
      if (c.reader.getSnapshot().params.value === 1) {
        nested = c.requestUpdate({ value: 2 })
        const prepared = c.prepare({ value: 3 })
        if (prepared.status === 'prepared') expect(prepared.commit()).toEqual({ status: 'cancelled', reason: 'notification-in-progress' })
      }
      throw new Error('consumer failed')
    })
    const unsubscribe = c.reader.subscribe(() => observed.push(c.reader.getSnapshot().params.value))
    expect((await c.requestUpdate({ value: 1 })).status).toBe('committed')
    expect((await nested).status).toBe('committed')
    expect(observed).toEqual([1, 2])
    expect(onError).toHaveBeenCalledTimes(2)
    unsubscribe()
    await c.requestUpdate({ value: 4 })
    expect(observed).toEqual([1, 2])
  })
  it('keeps cancellation-listener updates behind the current committed notification', async () => {
    const c = create(), observed: string[] = []
    c.reader.subscribe(() => observed.push(c.reader.getSnapshot().params.section))
    let reentered!: ReturnType<typeof c.requestUpdate>
    const waiting = c.requestUpdate(history, { confirm: (_next, ctx) => {
      ctx.signal.addEventListener('abort', () => {
        const ticket = c.prepare(summary)
        if (ticket.status === 'prepared') expect(ticket.commit()).toEqual({ status: 'cancelled', reason: 'notification-in-progress' })
        reentered = c.requestUpdate(summary)
      })
      return new Promise(() => {})
    } })
    await Promise.resolve()
    const prepared = c.prepare(history)
    if (prepared.status !== 'prepared') throw new Error('Expected preparation')
    expect(prepared.commit().status).toBe('committed')
    expect((await waiting).status).toBe('cancelled')
    expect((await reentered).status).toBe('committed')
    expect(observed).toEqual(['history', 'summary'])
  })
  it('cancels never-ending updates on disposal, releases listeners and rejects stale tickets', async () => {
    const c = create(), listener = vi.fn()
    c.reader.subscribe(listener)
    const ticket = c.prepare(history)
    let signal!: AbortSignal
    const pending = c.requestUpdate(history, { confirm: (_next, ctx) => { signal = ctx.signal; return new Promise(() => {}) } })
    await Promise.resolve()
    c.dispose(); c.dispose()
    expect(signal.aborted).toBe(true)
    expect((await pending).status).toBe('cancelled')
    if (ticket.status === 'prepared') expect(ticket.commit().status).toBe('cancelled')
    expect((await c.requestUpdate(history)).status).toBe('cancelled')
    c.reader.subscribe(listener)
    expect(listener).not.toHaveBeenCalled()
  })
})
