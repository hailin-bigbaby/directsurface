import { createAppContextKey } from '../core/app_context'

export type NavigationJson = null | boolean | number | string | readonly NavigationJson[] | { readonly [key: string]: NavigationJson }
export type NavigationReadonly<T> = T extends readonly (infer U)[] ? readonly NavigationReadonly<U>[] : T extends object ? { readonly [K in keyof T]: NavigationReadonly<T[K]> } : T
export interface DocumentNavigationSnapshot<P> {
  readonly params: NavigationReadonly<P>
  readonly revision: number
}
export interface DocumentNavigationReader<P> {
  getSnapshot(): DocumentNavigationSnapshot<P>
  /** Does not immediately invoke the listener. */
  subscribe(listener: () => void): () => void
}
export type DocumentNavigationResult<P> =
  | { status: 'committed' | 'unchanged'; snapshot: DocumentNavigationSnapshot<P> }
  | { status: 'cancelled'; reason: string }
  | { status: 'failed'; error: unknown }
export interface DocumentNavigationUpdateContext {
  readonly signal: AbortSignal
  isCurrent(): boolean
}
export interface DocumentNavigationUpdateOptions<P> {
  /** Optional application confirmation; no parameter changes have committed yet. */
  confirm?: (next: NavigationReadonly<P>, context: DocumentNavigationUpdateContext) => boolean | Promise<boolean>
  /** Synchronous host activation gate, after confirmation and before commit. */
  beforeCommit?: () => boolean
}
export type DocumentNavigationPreparation<P> =
  | { status: 'prepared'; params: NavigationReadonly<P>; commit(beforeCommit?: () => boolean): DocumentNavigationResult<P> }
  | { status: 'failed'; error: unknown }
  | { status: 'cancelled'; reason: string }

export const documentNavigationContextKey = createAppContextKey<DocumentNavigationReader<unknown>>('document-navigation')

interface UpdateTask<P> {
  controller: AbortController
  promise: Promise<DocumentNavigationResult<P>>
  complete(result: DocumentNavigationResult<P>): void
}

/** Copies only plain JSON data. Never freezes the caller's objects. */
function snapshotCopy<T>(value: T, ancestors = new Set<object>()): NavigationReadonly<T> {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value as NavigationReadonly<T>
  if (typeof value === 'number' && Number.isFinite(value)) return value as NavigationReadonly<T>
  if (typeof value !== 'object' || value === null || ancestors.has(value)) throw new TypeError('Navigation parameters must be acyclic JSON data')
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) throw new TypeError('Navigation parameters must be plain JSON data')
  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      if (Reflect.ownKeys(value).length !== value.length + 1) throw new TypeError('Navigation arrays must be dense and cannot have extra properties')
      const copy: unknown[] = []
      for (let index = 0; index < value.length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
        if (!descriptor || !('value' in descriptor) || !descriptor.enumerable) throw new TypeError('Navigation arrays cannot contain accessors or holes')
        copy.push(snapshotCopy(descriptor.value, ancestors))
      }
      return Object.freeze(copy) as NavigationReadonly<T>
    }
    if (Reflect.ownKeys(value).length !== Object.keys(value).length) throw new TypeError('Navigation parameters must have enumerable string keys')
    const copy: Record<string, unknown> = {}
    for (const key of Object.keys(value)) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)!
      if (!('value' in descriptor)) throw new TypeError('Navigation parameters cannot contain accessors')
      Object.defineProperty(copy, key, { value: snapshotCopy(descriptor.value, ancestors), enumerable: true })
    }
    return Object.freeze(copy) as NavigationReadonly<T>
  } finally { ancestors.delete(value) }
}

export class DocumentNavigationController<P> {
  private snapshot: DocumentNavigationSnapshot<P>
  private readonly listeners = new Set<() => void>()
  private pending?: UpdateTask<P>
  private disposed = false
  private notifying = false
  private intent = 0
  readonly reader: DocumentNavigationReader<P>

  constructor(private readonly options: {
    initialParams: P
    normalize(params: unknown): P
    equals(a: NavigationReadonly<P>, b: NavigationReadonly<P>): boolean
    sameDocument(initial: NavigationReadonly<P>, next: NavigationReadonly<P>): boolean
    onError?: (error: unknown) => void
  }) {
    this.snapshot = Object.freeze({ params: snapshotCopy(options.normalize(snapshotCopy(options.initialParams))), revision: 0 })
    this.reader = Object.freeze({
      getSnapshot: () => this.snapshot,
      subscribe: (listener: () => void) => {
        if (this.disposed) return () => {}
        this.listeners.add(listener)
        return () => { this.listeners.delete(listener) }
      },
    })
    this.initial = this.snapshot.params
  }
  private readonly initial: NavigationReadonly<P>

  /** Owner-only synchronous preparation. Pages should receive reader + an update callback. */
  prepare(params: P): DocumentNavigationPreparation<P> {
    const prepared = this.prepareValue(params)
    if (prepared.status !== 'prepared') return prepared
    const revision = this.snapshot.revision, intent = this.intent
    let used = false
    return { status: 'prepared', params: prepared.params, commit: beforeCommit => {
      if (used) return { status: 'cancelled', reason: 'consumed' }
      used = true
      return this.commit(prepared.params, revision, intent, beforeCommit)
    } }
  }

  /** Latest request wins; queued until the current synchronous notification batch ends. */
  requestUpdate(params: P, options: DocumentNavigationUpdateOptions<P> = {}): Promise<DocumentNavigationResult<P>> {
    if (this.disposed) return Promise.resolve({ status: 'cancelled', reason: 'disposed' })
    options = { ...options }
    const intent = ++this.intent
    let resolve!: (result: DocumentNavigationResult<P>) => void
    const promise = new Promise<DocumentNavigationResult<P>>(finish => { resolve = finish })
    let settled = false
    const task: UpdateTask<P> = {
      controller: new AbortController(), promise,
      complete: result => {
        if (settled) return
        settled = true
        task.controller.signal.removeEventListener('abort', cancel)
        if (this.pending === task) this.pending = undefined
        resolve(result)
      },
    }
    const cancel = () => task.complete({ status: 'cancelled', reason: this.disposed ? 'disposed' : 'superseded' })
    task.controller.signal.addEventListener('abort', cancel, { once: true })
    const previous = this.pending
    this.pending = task
    previous?.controller.abort()
    // Copy at request time so callers cannot alter a queued update.
    const prepared = this.prepareValue(params)
    const revision = this.snapshot.revision
    const isCurrent = () => !this.disposed && this.pending === task && intent === this.intent
    queueMicrotask(() => {
      if (!isCurrent()) { task.complete({ status: 'cancelled', reason: 'superseded' }); return }
      if (prepared.status !== 'prepared') { task.complete(prepared); return }
      void (async () => {
        try {
          if (options.confirm && !await options.confirm(prepared.params, { signal: task.controller.signal, isCurrent })) {
            task.complete(isCurrent() ? { status: 'cancelled', reason: 'rejected' } : { status: 'cancelled', reason: 'superseded' })
            return
          }
          if (!isCurrent()) return
          task.complete(this.commit(prepared.params, revision, intent, options.beforeCommit, task))
        } catch (error) { if (isCurrent()) task.complete({ status: 'failed', error }) }
      })()
    })
    return promise
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const pending = this.pending
    this.pending = undefined
    this.listeners.clear()
    pending?.controller.abort()
  }

  private prepareValue(params: P): { status: 'prepared'; params: NavigationReadonly<P> } | { status: 'failed'; error: unknown } | { status: 'cancelled'; reason: string } {
    if (this.disposed) return { status: 'cancelled', reason: 'disposed' }
    try {
      const next = snapshotCopy(this.options.normalize(snapshotCopy(params)))
      if (!this.options.sameDocument(this.initial, next)) return { status: 'cancelled', reason: 'identity-change' }
      return { status: 'prepared', params: next }
    } catch (error) { return { status: 'failed', error } }
  }

  private commit(next: NavigationReadonly<P>, revision: number, intent: number, beforeCommit?: () => boolean, owner?: UpdateTask<P>): DocumentNavigationResult<P> {
    const current = () => !this.disposed && this.snapshot.revision === revision && this.intent === intent && (!owner || this.pending === owner)
    if (this.notifying) return { status: 'cancelled', reason: 'notification-in-progress' }
    if (!current()) return { status: 'cancelled', reason: 'stale' }
    try {
      const unchanged = this.options.equals(this.snapshot.params, next)
      if (beforeCommit) {
        const allowed = beforeCommit()
        if (allowed !== true) {
          if (allowed === false) return { status: 'cancelled', reason: 'activation-rejected' }
          throw new TypeError('beforeCommit must return a synchronous boolean')
        }
      }
      if (!current()) return { status: 'cancelled', reason: 'stale' }
      // Successful positioning is a new intent even when parameters stay equal.
      // Keep snapshot revision reserved for actual parameter changes.
      this.intent++
      if (!unchanged) this.snapshot = Object.freeze({ params: next, revision: revision + 1 })
      const result: DocumentNavigationResult<P> = { status: unchanged ? 'unchanged' : 'committed', snapshot: this.snapshot }
      this.notifying = true
      try {
        // Cancellation listeners are user code too: keep them inside the same
        // notification boundary so their updates cannot recursively commit.
        owner?.complete(result)
        if (this.pending && this.pending !== owner) { const pending = this.pending; this.pending = undefined; pending.controller.abort() }
        for (const listener of unchanged ? [] : [...this.listeners]) {
          if (this.disposed) break
          if (!this.listeners.has(listener)) continue
          try { listener() } catch (error) { try { this.options.onError?.(error) } catch { /* Diagnostic callbacks do not interrupt other consumers. */ } }
        }
      } finally { this.notifying = false }
      return result
    } catch (error) { return { status: 'failed', error } }
  }
}
