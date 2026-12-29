// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { NotificationStore } from './notification_store'

function createStore() {
  return new NotificationStore({ onChange: vi.fn(), exitDuration: () => 100 })
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('NotificationStore', () => {
  it('promotes a duplicate before the next same-priority eviction', () => {
    const store = createStore()
    const send = (title: string) => store.notify({ type: 'success', title })
    const first = send('A')
    send('B')
    send('C')
    expect(send('A').id).toBe(first.id)
    send('D')
    expect(store.newestFirst.map(e => e.title)).toEqual(['D', 'A', 'C'])
    store.dispose()
  })

  it('keeps the pending secondary action through timeout and capacity loss, then resumes remaining time', async () => {
    vi.useFakeTimers()
    vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
    const store = createStore()
    let done!: () => void
    const item = store.notify({ type: 'error', title: 'Retry', duration: 500,
      action: { label: 'Retry', onInvoke: vi.fn() },
      secondaryAction: { label: 'Check', closeOnInvoke: false, onInvoke: () => new Promise<void>(resolve => { done = resolve }) },
    })
    vi.advanceTimersByTime(300)
    store.invokeAction(item.id, true)
    expect(store.entries[0]?.pendingAction).toBe('secondary')
    expect(store.invokeAction(item.id)).toBe(false)
    store.reconcileCapacity(0)
    vi.advanceTimersByTime(1000)
    expect(item.closed).toBe(false)
    done()
    await Promise.resolve()
    vi.advanceTimersByTime(1000)
    expect(item.closed).toBe(false)
    store.reconcileCapacity(1)
    vi.advanceTimersByTime(199)
    expect(store.entries[0]?.state).not.toBe('closing')
    vi.advanceTimersByTime(1)
    expect(store.entries[0]?.state).toBe('closing')
    store.dispose()
  })

  it('distinguishes an expired pause from a persistent notification', () => {
    vi.useFakeTimers()
    const now = vi.spyOn(performance, 'now').mockReturnValue(0)
    const store = createStore()
    const a = store.notify({ type: 'info', title: 'A', duration: 100 })
    const b = store.notify({ type: 'info', title: 'B', duration: 0 })
    now.mockReturnValue(120)
    for (const item of [a, b]) {
      store.setPaused(item.id, 'hover', true)
      store.setPaused(item.id, 'hover', false)
    }
    vi.advanceTimersByTime(125)
    expect(a.closed).toBe(true)
    expect(b.closed).toBe(false)
    store.dispose()
  })

  it('protects retry actions from ordinary messages at both capacity boundaries', () => {
    const store = createStore()
    const retry = store.notify({ type: 'error', title: 'Failed', action: { label: 'Retry', onInvoke: vi.fn() } })
    for (const title of ['A', 'B', 'C']) store.notify({ type: 'success', title })
    expect(store.entries.map(entry => entry.title)).toEqual(['Failed', 'B', 'C'])
    store.reconcileCapacity(1)
    expect(retry.closed).toBe(false)
    store.dispose()
  })

  it('coalesces transient duplicates and restarts the timeout without merging keyed or actionable entries', () => {
    vi.useFakeTimers()
    const store = createStore()
    const saved = { type: 'success', title: 'Saved', duration: 500 } as const
    const first = store.notify(saved)
    vi.advanceTimersByTime(400)
    expect(store.notify(saved).id).toBe(first.id)
    expect(store.entries[0]?.count).toBe(2)
    expect(store.notify({ ...saved, key: 'task' }).id).not.toBe(first.id)
    expect(store.notify({ ...saved, action: { label: 'Go', onInvoke: vi.fn() } }).id).not.toBe(first.id)
    vi.advanceTimersByTime(250)
    expect(first.closed).toBe(false)
    vi.advanceTimersByTime(400)
    expect(first.closed).toBe(true)
    store.dispose()
  })

  it('supports details without consuming the primary action', () => {
    const store = createStore()
    const retry = vi.fn()
    const details = vi.fn()
    const item = store.notify({ type: 'error', title: 'Failed', action: { label: 'Retry', onInvoke: retry },
      secondaryAction: { label: 'Details', onInvoke: details, closeOnInvoke: false } })
    expect(store.invokeAction(item.id, true)).toBe(true)
    expect(details).toHaveBeenCalledOnce()
    expect(retry).not.toHaveBeenCalled()
    expect(store.invokeAction(item.id)).toBe(true)
    expect(retry).toHaveBeenCalledOnce()
    store.dispose()
  })

  it('preserves separate coalescing sources when options change', () => {
    const store = createStore()
    store.showLegacy('info', 'Legacy', '', 0)
    const modern = store.notify({ type: 'info', title: 'Modern', duration: 0, dismissible: false })

    expect(store.entries.map(entry => entry.source)).toEqual(['legacy', 'notify'])
    modern.update({ dismissible: true })
    expect(store.entries[1]?.source).toBe('notify')
    store.dispose()
  })

  it('uses type defaults while preserving explicit duration', () => {
    vi.useFakeTimers()
    const store = createStore()
    const success = store.notify({ type: 'success', title: 'Saved' })
    const error = store.notify({ type: 'error', title: 'Failed' })
    const explicit = store.notify({ type: 'info', title: 'Info', duration: 100 })

    vi.advanceTimersByTime(100)
    expect(explicit.closed).toBe(false)
    vi.advanceTimersByTime(120)
    expect(explicit.closed).toBe(true)
    expect(success.closed).toBe(false)
    expect(error.closed).toBe(false)
    store.dispose()
  })

  it('replaces the oldest entry and completes callbacks after state commits', () => {
    const store = createStore()
    const reasons: string[] = []
    const first = store.notify({ type: 'info', title: '1', duration: 0, onClose: reason => reasons.push(reason) })
    store.notify({ type: 'info', title: '2', duration: 0 })
    store.notify({ type: 'info', title: '3', duration: 0 })
    store.notify({ type: 'info', title: '4', duration: 0 })

    expect(first.closed).toBe(true)
    expect(store.entries.map(entry => entry.title)).toEqual(['2', '3', '4'])
    expect(reasons).toEqual(['overflow'])
    store.dispose()
  })

  it('reconciles a measured visible capacity without redispatching overflow', () => {
    const store = createStore()
    const reasons: string[] = []
    const first = store.notify({
      type: 'info',
      title: '1',
      duration: 0,
      onClose: reason => reasons.push(reason),
    })
    const second = store.notify({ type: 'info', title: '2', duration: 0 })
    const third = store.notify({ type: 'info', title: '3', duration: 0 })

    store.reconcileCapacity(2)
    store.reconcileCapacity(2)

    expect(first.closed).toBe(true)
    expect(second.closed).toBe(false)
    expect(third.closed).toBe(false)
    expect(reasons).toEqual(['overflow'])
    expect(store.newestFirst.map(entry => entry.title)).toEqual(['3', '2'])
    store.dispose()
  })

  it('replaces explicit keys without allowing stale handles to mutate the replacement', () => {
    const store = createStore()
    const first = store.notify({ type: 'info', title: 'Old', key: 'save', duration: 0 })
    const second = store.notify({ type: 'success', title: 'New', key: 'save', duration: 0 })

    expect(first.closed).toBe(true)
    expect(first.update({ title: 'Stale' })).toBe(false)
    expect(first.close()).toBe(false)
    expect(second.closed).toBe(false)
    expect(store.entries.map(entry => entry.title)).toEqual(['New'])
    store.dispose()
  })

  it('pauses and resumes the remaining timeout', () => {
    vi.useFakeTimers()
    vi.spyOn(performance, 'now').mockImplementation(() => Date.now())
    const store = createStore()
    const handle = store.notify({ type: 'info', title: 'Pause', duration: 1000 })
    vi.advanceTimersByTime(400)
    store.setPaused(handle.id, 'hover', true)
    vi.advanceTimersByTime(1000)
    expect(handle.closed).toBe(false)
    store.setPaused(handle.id, 'hover', false)
    vi.advanceTimersByTime(599)
    expect(handle.closed).toBe(false)
    vi.advanceTimersByTime(121)
    expect(handle.closed).toBe(true)
    store.dispose()
  })

  it('runs one action at a time and reports asynchronous failure', async () => {
    const error = new Error('failed')
    let reject!: (error: unknown) => void
    const onInvoke = vi.fn(() => new Promise<void>((_resolve, rejectPromise) => { reject = rejectPromise }))
    const onActionError = vi.fn()
    const store = createStore()
    const handle = store.notify({
      type: 'error',
      title: 'Failed',
      action: { label: 'Retry', onInvoke },
      onActionError,
    })

    expect(store.invokeAction(handle.id)).toBe(true)
    expect(store.invokeAction(handle.id)).toBe(false)
    reject(error)
    await new Promise(resolve => globalThis.setTimeout(resolve, 0))

    expect(onActionError).toHaveBeenCalledWith(error)
    expect(handle.closed).toBe(false)
    store.dispose()
  })

  it('reports a pending action rejection after close without reviving its generation', async () => {
    vi.useFakeTimers()
    let reject!: (error: unknown) => void
    const onActionError = vi.fn()
    const store = createStore()
    const handle = store.notify({
      type: 'error',
      title: 'Failed',
      action: {
        label: 'Retry',
        onInvoke: () => new Promise<void>((_resolve, rejectPromise) => { reject = rejectPromise }),
      },
      onActionError,
    })

    expect(store.invokeAction(handle.id)).toBe(true)
    expect(handle.close()).toBe(true)
    reject(new Error('late failure'))
    await Promise.resolve()

    expect(onActionError).toHaveBeenCalledTimes(1)
    expect(store.entries[0]?.state).toBe('closing')
    vi.advanceTimersByTime(120)
    expect(handle.closed).toBe(true)
    expect(store.entries).toEqual([])
    store.dispose()
  })

  it('dispatches close callbacks after commit and allows safe reentrant notification', () => {
    const store = createStore()
    const observed: string[][] = []
    store.notify({
      type: 'info',
      title: 'First',
      duration: 0,
      onClose: () => {
        observed.push(store.entries.map(entry => entry.title))
        store.notify({ type: 'success', title: 'From callback', duration: 0 })
      },
    })

    store.notify({ type: 'info', title: 'Second', duration: 0 })
    store.reconcileCapacity(1)

    expect(observed).toEqual([['Second']])
    expect(store.entries.map(entry => entry.title)).toEqual(['Second', 'From callback'])
    store.dispose()
  })

  it('makes dispose irreversible and keeps close idempotent', () => {
    const store = createStore()
    const handle = store.notify({ type: 'info', title: 'Open', duration: 0 })
    store.dispose()
    store.dispose()

    expect(handle.closed).toBe(true)
    expect(handle.close()).toBe(false)
    expect(() => store.notify({ type: 'info', title: 'Again' })).toThrow('unavailable after dispose')
  })
})
