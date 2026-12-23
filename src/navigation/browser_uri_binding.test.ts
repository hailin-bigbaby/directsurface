// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { BrowserUriBinding, createQueryUriAddress, type UriNavigationContext, type UriNavigationResult, type UriProjection } from './browser_uri_binding'
import { createUriResolver, defineUriRoute } from './uri'

const resolver = createUriResolver({ routes: [defineUriRoute({
  name: 'doc', pattern: '/docs/:id', decode: ({ path }) => path.id!, encode: (id: string) => ({ path: { id } }),
})] })
type Location = { name: 'doc'; params: string }
const location = (id: string): Location => ({ name: 'doc', params: id })
const bindings: BrowserUriBinding<Location>[] = []
afterEach(() => { for (const b of bindings.splice(0)) b.dispose(); window.history.replaceState(null, '', '/') })
function fixture(initial: string | null = null) {
  window.history.replaceState({ external: 'kept' }, '', '/?audit=1' + (initial === null ? '' : '&dock=' + encodeURIComponent(initial)) + '#anchor')
  let current: UriProjection<Location> = { kind: 'location', location: location('A') }
  let listener: ((origin?: symbol) => void) | undefined
  const request = vi.fn(async (target: Location, context: UriNavigationContext): Promise<UriNavigationResult<Location>> => {
    current = { kind: 'location', location: target }
    listener?.(context.id)
    return { status: 'committed', location: target }
  })
  const b = new BrowserUriBinding({ resolver, address: createQueryUriAddress({ key: 'dock', window }), host: {
    readCurrent: () => current, request,
    subscribeCommitted(callback) { listener = callback; return () => { listener = undefined } },
  } })
  bindings.push(b)
  return { b, request, set(value: UriProjection<Location>, origin?: symbol) { current = value; listener?.(origin) }, uri: () => new URL(window.location.href).searchParams.get('dock') }
}
const tick = () => new Promise<void>(resolve => queueMicrotask(resolve))
describe('optional browser URI binding', () => {
  it('restores once, preserves unrelated address/state and synchronizes direct navigation', async () => {
    const f = fixture('/docs/B')
    await f.b.start(); await f.b.start()
    expect(f.request).toHaveBeenCalledTimes(1)
    expect(f.uri()).toBe('/docs/B')
    expect(window.history.state).toEqual({ external: 'kept' })
    expect(window.location.hash).toBe('#anchor')
    expect(new URL(window.location.href).searchParams.get('audit')).toBe('1')
    f.set({ kind: 'retain' }); await tick(); expect(f.uri()).toBe('/docs/B')
    f.set({ kind: 'location', location: location('C') }); await tick(); expect(f.uri()).toBe('/docs/C')
    f.set({ kind: 'clear' }); await tick(); expect(f.uri()).toBeNull()
    f.b.dispose(); f.set({ kind: 'location', location: location('D') }); await tick(); expect(f.uri()).toBeNull()
  })
  it('keeps committed state while waiting, cancelled or failed, and ignores late results', async () => {
    const f = fixture(); await f.b.start()
    let finish!: (result: UriNavigationResult<Location>) => void
    let context!: UriNavigationContext
    f.request.mockImplementationOnce((_target, ctx) => { context = ctx; return new Promise(resolve => { finish = resolve }) })
    const pending = f.b.navigate('/docs/B')
    expect(f.uri()).toBe('/docs/A')
    expect(context.isCurrent()).toBe(true)
    await f.b.navigate('/docs/C')
    expect(context.signal.aborted).toBe(true)
    finish({ status: 'committed', location: location('B') })
    expect((await pending).status).toBe('cancelled')
    expect(f.uri()).toBe('/docs/C')
    f.request.mockResolvedValueOnce({ status: 'cancelled' })
    expect((await f.b.navigate('/docs/D')).status).toBe('cancelled')
    expect(f.uri()).toBe('/docs/C')
    f.request.mockRejectedValueOnce(new Error('factory failed'))
    expect((await f.b.navigate('/docs/E')).status).toBe('failed')
    expect(f.uri()).toBe('/docs/C')
  })
  it('independent committed navigation and disposal invalidate pending requests', async () => {
    const f = fixture(); await f.b.start()
    let finish!: (value: UriNavigationResult<Location>) => void
    f.request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const pending = f.b.navigate('/docs/B')
    f.set({ kind: 'location', location: location('user') }); await tick()
    finish({ status: 'committed', location: location('B') })
    expect((await pending).status).toBe('cancelled')
    expect(f.uri()).toBe('/docs/user')
    f.b.dispose()
    expect((await f.b.navigate('/docs/D')).status).toBe('cancelled')
  })
  it('merges equivalent pending targets and settles cancellation even if the host never finishes', async () => {
    const f = fixture(); await f.b.start()
    let context!: UriNavigationContext
    f.request.mockImplementationOnce((_target, ctx) => { context = ctx; return new Promise(() => {}) })
    const first = f.b.navigate('/docs/B')
    const second = f.b.navigate('/docs/B/')
    expect(second).toBe(first)
    expect(f.request).toHaveBeenCalledTimes(1)
    f.b.dispose()
    expect(context.signal.aborted).toBe(true)
    expect((await first).status).toBe('cancelled')
    expect(f.uri()).toBe('/docs/A')
  })
  it('keeps the newest navigation started synchronously from an abort callback', async () => {
    const f = fixture(); await f.b.start()
    let contextB!: UriNavigationContext
    let contextD!: UriNavigationContext
    let navigationD!: Promise<UriNavigationResult<Location>>
    f.request.mockImplementation((target, context) => {
      if (target.params === 'B') {
        contextB = context
        context.signal.addEventListener('abort', () => { navigationD = f.b.navigate('/docs/D') })
      } else if (target.params === 'D') contextD = context
      return new Promise(() => {})
    })
    const navigationB = f.b.navigate('/docs/B')
    const navigationC = f.b.navigate('/docs/C')
    expect(contextB.signal.aborted).toBe(true)
    expect(contextD.isCurrent()).toBe(true)
    expect(f.request.mock.calls.map(([target]) => target.params)).toEqual(['B', 'D'])
    expect((await navigationB).status).toBe('cancelled')
    expect((await navigationC).status).toBe('cancelled')
    // The reentrant task must still be indexed for both deduplication and disposal.
    expect(f.b.navigate('/docs/D/')).toBe(navigationD)
    f.b.dispose()
    expect(contextD.signal.aborted).toBe(true)
    expect((await navigationD).status).toBe('cancelled')
  })
  it('does not merge a synchronous return navigation into an already cancelled task', async () => {
    const f = fixture(); await f.b.start()
    let navigationA!: Promise<UriNavigationResult<Location>>
    f.request.mockImplementation((target) => {
      if (target.params === 'B') navigationA = f.b.navigate('/docs/A')
      return new Promise(() => {})
    })
    const oldA = f.b.navigate('/docs/A')
    const navigationB = f.b.navigate('/docs/B')
    expect(navigationA).not.toBe(oldA)
    expect(f.request.mock.calls.map(([target]) => target.params)).toEqual(['A', 'B', 'A'])
    expect(f.b.navigate('/docs/A/')).toBe(navigationA)
    expect((await oldA).status).toBe('cancelled')
    expect((await navigationB).status).toBe('cancelled')
    f.b.dispose()
    expect((await navigationA).status).toBe('cancelled')
  })
  it('merges navigation to the current target from inside the synchronous host callback', async () => {
    const f = fixture(); await f.b.start()
    let reentered!: Promise<UriNavigationResult<Location>>
    f.request.mockImplementationOnce(() => {
      reentered = f.b.navigate('/docs/B/')
      return new Promise(() => {})
    })
    const navigation = f.b.navigate('/docs/B')
    expect(reentered).toBe(navigation)
    expect(f.request).toHaveBeenCalledTimes(1)
    f.b.dispose()
    expect((await navigation).status).toBe('cancelled')
  })
  it.each(['committed', 'cancelled'] as const)('ignores delayed request notifications after the previous task was %s', async outcome => {
    const f = fixture(); await f.b.start()
    let contextB!: UriNavigationContext
    let contextC!: UriNavigationContext
    let finishC!: (value: UriNavigationResult<Location>) => void
    f.request.mockImplementationOnce(async (_target, context) => {
      contextB = context
      return outcome === 'committed' ? { status: 'committed', location: location('B') } : { status: 'cancelled' }
    })
    await f.b.navigate('/docs/B')
    f.request.mockImplementationOnce((_target, context) => {
      contextC = context
      return new Promise(resolve => { finishC = resolve })
    })
    const navigationC = f.b.navigate('/docs/C')
    f.set({ kind: 'location', location: location(outcome === 'committed' ? 'B' : 'A') }, contextB.id)
    await tick()
    expect(contextC.isCurrent()).toBe(true)
    expect(contextC.signal.aborted).toBe(false)
    f.set({ kind: 'location', location: location('C') }, contextC.id)
    finishC({ status: 'committed', location: location('C') })
    expect((await navigationC).status).toBe('committed')
    expect(f.uri()).toBe('/docs/C')
    // Untagged independent user commits must still cancel a waiting request.
    f.request.mockImplementationOnce(() => new Promise(() => {}))
    const navigationD = f.b.navigate('/docs/D')
    f.set({ kind: 'location', location: location('user') })
    expect((await navigationD).status).toBe('cancelled')
    await tick()
    expect(f.uri()).toBe('/docs/user')
  })
  it.each(['cancelled', 'failed', 'throw'] as const)('preserves a queued committed location when a newer navigation is %s', async outcome => {
    const f = fixture(); await f.b.start()
    let finish!: (result: UriNavigationResult<Location>) => void
    let reject!: (error: unknown) => void
    f.request.mockImplementationOnce(() => new Promise((resolve, rejectPromise) => { finish = resolve; reject = rejectPromise }))
    f.set({ kind: 'location', location: location('C') })
    const navigationB = f.b.navigate('/docs/B')
    await tick() // The projection cannot be discarded merely because B is pending.
    if (outcome === 'throw') reject(new Error('load failed'))
    else finish(outcome === 'cancelled' ? { status: 'cancelled' } : { status: 'failed', error: new Error('load failed') })
    expect((await navigationB).status).toBe(outcome === 'cancelled' ? 'cancelled' : 'failed')
    expect(f.uri()).toBe('/docs/C')
  })
  it('preserves a queued clear projection when a newer navigation is cancelled', async () => {
    const f = fixture(); await f.b.start()
    let finish!: (result: UriNavigationResult<Location>) => void
    f.request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    f.set({ kind: 'clear' })
    const navigationB = f.b.navigate('/docs/B')
    await tick()
    finish({ status: 'cancelled' })
    await navigationB
    expect(f.uri()).toBeNull()
  })
  it('flushes the latest commit when a pending navigation is replaced by an invalid URI', async () => {
    const f = fixture(); await f.b.start()
    f.request.mockImplementationOnce(() => new Promise(() => {}))
    f.set({ kind: 'location', location: location('C') })
    const navigationB = f.b.navigate('/docs/B')
    await tick()
    expect((await f.b.navigate('/unknown')).status).toBe('failed')
    expect((await navigationB).status).toBe('cancelled')
    expect(f.uri()).toBe('/docs/C')
  })
  it.each(['/unknown', '/docs/%ZZ', '/docs/A'])('preserves %s until the first successful commit', async initial => {
    const f = fixture(initial)
    if (initial === '/docs/A') f.request.mockResolvedValueOnce({ status: 'cancelled' })
    expect((await f.b.start()).status).toBe(initial === '/docs/A' ? 'cancelled' : 'failed')
    f.request.mockResolvedValueOnce({ status: 'cancelled' })
    expect((await f.b.navigate('/docs/B')).status).toBe('cancelled')
    expect(f.uri()).toBe(initial)
    f.request.mockRejectedValueOnce(new Error('offline'))
    expect((await f.b.navigate('/docs/B')).status).toBe('failed')
    expect(f.uri()).toBe(initial)
    expect((await f.b.navigate('/docs/C')).status).toBe('committed')
    expect(f.uri()).toBe('/docs/C')
  })
  it('rolls back to a committed clear instead of treating it as uninitialized', async () => {
    const f = fixture('/docs/A')
    await f.b.start()
    f.set({ kind: 'clear' })
    await tick()
    window.history.replaceState(null, '', '/?dock=/docs/B')
    f.request.mockResolvedValueOnce({ status: 'cancelled' })
    await f.b.navigate('/docs/B')
    expect(f.uri()).toBeNull()
  })

  it('reports duplicate startup fields without throwing or overwriting the address', async () => {
    const f = fixture()
    window.history.replaceState(null, '', '/?dock=%2Fdocs%2FA&dock=%2Fdocs%2FB')
    expect((await f.b.start()).status).toBe('failed')
    expect(new URL(window.location.href).searchParams.getAll('dock')).toHaveLength(2)
    expect(f.request).not.toHaveBeenCalled()
  })
  it.each(['navigate', 'project', 'clear'] as const)('repairs duplicate fields on %s only after a commit', async action => {
    const f = fixture()
    window.history.replaceState({ external: 'kept' }, '', '/?audit=1&dock=/docs/A&dock=/docs/B#anchor')
    const initial = window.location.href
    expect((await f.b.start()).status).toBe('failed')
    f.request.mockResolvedValueOnce({ status: 'cancelled' })
    expect((await f.b.navigate('/docs/C')).status).toBe('cancelled')
    f.set({ kind: 'retain' })
    await tick()
    expect(window.location.href).toBe(initial)

    if (action === 'navigate') {
      expect((await f.b.navigate('/docs/D')).status).toBe('committed')
    } else {
      f.set(action === 'clear' ? { kind: 'clear' } : { kind: 'location', location: location('D') })
      await tick()
    }
    const url = new URL(window.location.href)
    expect(url.searchParams.getAll('dock')).toEqual(action === 'clear' ? [] : ['/docs/D'])
    expect(url.searchParams.get('audit')).toBe('1')
    expect(url.hash).toBe('#anchor')
    expect(window.history.state).toEqual({ external: 'kept' })
    f.set({ kind: 'location', location: location('E') })
    await tick()
    expect(f.uri()).toBe('/docs/E')
  })

  it('never overwrites an address on an unrelated read failure', async () => {
    const address = createQueryUriAddress({ key: 'dock', window })
    const replace = vi.spyOn(address, 'replace')
    const error = new Error('unavailable')
    vi.spyOn(address, 'read').mockImplementation(() => { throw error })
    const binding = new BrowserUriBinding<Location>({
      resolver, address, host: {
        readCurrent: () => ({ kind: 'retain' }),
        subscribeCommitted: () => () => {},
        request: async target => ({ status: 'committed', location: target }),
      },
    })
    bindings.push(binding)
    expect(await binding.start()).toEqual({ status: 'failed', error })
    expect(await binding.navigate('/docs/B')).toEqual({ status: 'failed', error })
    expect(replace).not.toHaveBeenCalled()
  })

  it('preserves invalid startup URI, rejects duplicate ownership, and releases the field', async () => {
    const f = fixture('/unknown')
    expect((await f.b.start()).status).toBe('failed')
    expect(f.uri()).toBe('/unknown')
    expect(f.request).not.toHaveBeenCalled()
    const address = createQueryUriAddress({ key: 'dock', window })
    expect(() => address.acquire()).toThrow('already owned')
    f.b.dispose()
    const release = address.acquire()
    address.replace('/docs/X'); release(); release()
    expect(() => address.replace('/docs/Y')).toThrow('not acquired')
  })
})
