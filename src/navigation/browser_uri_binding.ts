import type { UriResult } from './uri'

export type UriProjection<L> = { kind: 'location'; location: L } | { kind: 'retain' } | { kind: 'clear' }
export type UriNavigationResult<L> =
  | { status: 'committed'; location: L }
  | { status: 'cancelled'; reason?: string }
  | { status: 'failed'; error: unknown }
export interface UriNavigationContext {
  readonly id: symbol
  readonly signal: AbortSignal
  isCurrent(): boolean
}
export interface UriNavigationHost<L> {
  request(location: L, context: UriNavigationContext): Promise<UriNavigationResult<L>>
  readCurrent(): UriProjection<L>
  /** Tagged commits are request echoes, even when delayed; omit origin for independent navigation. */
  subscribeCommitted(listener: (origin?: symbol) => void): () => void
}
export interface UriAddressPort {
  read(): string | null
  replace(uri: string | null): void
  /** Exclusively own this address field until the returned release function runs. */
  acquire(): () => void
}
export interface UriResolver<L> {
  resolve(uri: string): UriResult<L>
  build(location: L): UriResult<string>
}

interface UriNavigationTask<L> {
  readonly id: symbol
  readonly controller: AbortController
  readonly uri: string
  readonly promise: Promise<UriNavigationResult<L>>
}

/** Optional browser synchronization. Does not own documents or intercept History. */
export class BrowserUriBinding<L> {
  private started = false
  private disposed = false
  private unsubscribe?: () => void
  private release?: () => void
  private pending?: UriNavigationTask<L>
  private projectionDirty = false
  private queued = false
  // undefined = no committed address yet; null = an explicit clear.
  private lastUri: string | null | undefined
  private startup?: Promise<UriNavigationResult<L> | { status: 'idle' }>

  constructor(private readonly options: {
    resolver: UriResolver<L>
    address: UriAddressPort
    host: UriNavigationHost<L>
    onError?: (error: unknown) => void
  }) {}

  start(): Promise<UriNavigationResult<L> | { status: 'idle' }> {
    if (this.disposed) return Promise.resolve({ status: 'cancelled', reason: 'disposed' })
    if (this.startup) return this.startup
    this.release = this.options.address.acquire()
    this.started = true
    try {
      this.unsubscribe = this.options.host.subscribeCommitted(origin => {
        // Tagged notifications are request echoes (including delayed echoes).
        // Only untagged independent commits represent a new user intent.
        if (origin !== undefined) return
        this.cancelPending()
        this.scheduleProjection()
      })
      let uri: string | null
      try { uri = this.options.address.read() } catch (error) {
        this.startup = Promise.resolve({ status: 'failed', error })
        return this.startup
      }
      this.startup = uri === null
        ? Promise.resolve().then(() => { this.project(); return { status: 'idle' as const } })
        : this.dispatch(uri, true)
      return this.startup
    } catch (error) {
      this.dispose()
      throw error
    }
  }

  /** Explicit address-driven navigation; external pushState/replaceState is not observed. */
  navigate(uri: string): Promise<UriNavigationResult<L>> {
    if (!this.started || this.disposed) return Promise.resolve({ status: 'cancelled', reason: 'inactive' })
    return this.dispatch(uri, false)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.cancelPending()
    try { this.unsubscribe?.() } finally { this.release?.() }
    this.unsubscribe = undefined
    this.release = undefined
  }

  private cancelPending(): void {
    const pending = this.pending
    this.pending = undefined
    pending?.controller.abort()
  }

  private scheduleProjection(): void {
    this.projectionDirty = true
    if (this.queued || this.disposed) return
    this.queued = true
    queueMicrotask(() => {
      this.queued = false
      if (!this.disposed && !this.pending) this.project()
    })
  }

  private project(): void {
    if (this.disposed) return
    this.projectionDirty = false
    try {
      const projection = this.options.host.readCurrent()
      if (projection.kind === 'retain') return
      if (projection.kind === 'clear') this.write(null)
      else {
        const built = this.options.resolver.build(projection.location)
        if (built.status !== 'matched') throw built.error
        this.write(built.value)
      }
    } catch (error) { this.options.onError?.(error) }
  }

  private restoreCommitted(): void {
    // A committed notification may still be waiting behind an async navigation.
    // Read that projection instead of rolling back to an older address write.
    if (this.projectionDirty) this.project()
    else if (this.lastUri !== undefined) this.write(this.lastUri, 'rollback')
  }

  private write(uri: string | null, reason: 'commit' | 'rollback' = 'commit'): void {
    const { address } = this.options
    let current: string | null | undefined
    try {
      current = address.read()
    } catch (error) {
      // Only a committed projection can replace ambiguous query values.
      if (!(error instanceof DuplicateQueryFieldError)) throw error
      if (reason === 'rollback') return
    }
    if (current !== uri) address.replace(uri)
    this.lastUri = uri
  }

  private dispatch(uri: string, startup: boolean): Promise<UriNavigationResult<L>> {
    const parsed = this.options.resolver.resolve(uri)
    const built = parsed.status === 'matched' ? this.options.resolver.build(parsed.value) : parsed
    const key = built.status === 'matched' ? built.value : uri
    if (this.pending?.uri === key) return this.pending.promise

    let resolve!: (result: UriNavigationResult<L>) => void
    const promise = new Promise<UriNavigationResult<L>>(finish => { resolve = finish })
    const task: UriNavigationTask<L> = { id: Symbol('uri-navigation'), controller: new AbortController(), uri: key, promise }
    let settled = false
    const complete = (result: UriNavigationResult<L>) => {
      if (settled) return
      settled = true
      task.controller.signal.removeEventListener('abort', onAbort)
      if (this.pending === task) {
        this.pending = undefined
        if (this.projectionDirty) this.scheduleProjection()
      }
      resolve(result)
    }
    const onAbort = () => complete({ status: 'cancelled', reason: 'superseded' })
    task.controller.signal.addEventListener('abort', onAbort, { once: true })
    const previous = this.pending
    // Install both identity and shared promise before calling any user code,
    // including abort listeners and the host's synchronous request callback.
    this.pending = task
    previous?.controller.abort()
    if (this.disposed || this.pending !== task) {
      task.controller.abort()
      complete({ status: 'cancelled', reason: 'superseded' })
    } else {
      void this.request(uri, startup, task).then(complete, error => complete({ status: 'failed', error }))
    }
    return promise
  }

  private async request(uri: string, startup: boolean, task: UriNavigationTask<L>): Promise<UriNavigationResult<L>> {
    const parsed = this.options.resolver.resolve(uri)
    if (parsed.status !== 'matched') return { status: 'failed', error: parsed.error }
    const isCurrent = () => !this.disposed && this.pending === task
    let removeAbortListener: (() => void) | undefined
    try {
      const cancelled = new Promise<UriNavigationResult<L>>(resolve => {
        const onAbort = () => resolve({ status: 'cancelled', reason: 'superseded' })
        task.controller.signal.addEventListener('abort', onAbort, { once: true })
        removeAbortListener = () => task.controller.signal.removeEventListener('abort', onAbort)
      })
      const result = await Promise.race([cancelled, this.options.host.request(parsed.value, {
        id: task.id, signal: task.controller.signal, isCurrent,
      })])
      if (!isCurrent()) return { status: 'cancelled', reason: 'superseded' }
      if (result.status === 'committed') {
        const built = this.options.resolver.build(result.location)
        if (built.status !== 'matched') throw built.error
        this.projectionDirty = false
        this.write(built.value)
      } else if (!startup) this.restoreCommitted()
      return result
    } catch (error) {
      if (!isCurrent()) return { status: 'cancelled', reason: 'superseded' }
      if (!startup) {
        try { this.restoreCommitted() } catch (writeError) { this.options.onError?.(writeError) }
      }
      return { status: 'failed', error }
    } finally {
      removeAbortListener?.()
    }
  }
}

class DuplicateQueryFieldError extends Error {}

const addressOwners = new WeakMap<Window, Set<string>>()
/** No listeners, global History patches, or module-load access to window. */
export function createQueryUriAddress(options: { key: string; window?: Window }): UriAddressPort {
  if (!options.key) throw new Error('An address field name is required')
  const target = options.window ?? globalThis.window
  if (!target) throw new Error('A browser window is required')
  let acquired = false
  return {
    acquire() {
      const owners = addressOwners.get(target) ?? new Set<string>()
      if (owners.has(options.key)) throw new Error('URI address field already owned')
      owners.add(options.key)
      addressOwners.set(target, owners)
      acquired = true
      let released = false
      return () => {
        if (released) return
        released = true
        acquired = false
        owners.delete(options.key)
      }
    },
    read() {
      const values = new URL(target.location.href).searchParams.getAll(options.key)
      if (values.length > 1) throw new DuplicateQueryFieldError('Duplicate URI address field')
      return values[0] ?? null
    },
    replace(uri) {
      if (!acquired) throw new Error('URI address field is not acquired')
      const url = new URL(target.location.href)
      if (uri === null) url.searchParams.delete(options.key)
      else url.searchParams.set(options.key, uri)
      target.history.replaceState(target.history.state, '', url.href)
    },
  }
}
