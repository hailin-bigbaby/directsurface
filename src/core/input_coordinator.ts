import { runCleanupSteps, type DisposeFn } from './disposable'

type Transition = 'window' | 'scope' | 'session' | 'block' | 'unblock'
type Decision = 'stale-key' | 'background-pointer' | 'inactive-key' | 'gain' | 'loss'
export interface TraceEntry {
  readonly revision: number
  readonly action: Transition | Decision
  readonly windowId?: number
}

/** One per FocusManager. Ownership lives in the host and its focus scopes.
 * Only changes relevant to keyboard defaults invalidate an in-flight key.
 * Pointer motion, rendering and layout deliberately leave this stamp alone. */
export class InputCoordinator {
  private revision = 0
  private readonly cancellers = new Set<DisposeFn>()
  private trace?: TraceEntry[]

  invalidate(action: Transition): void {
    this.revision++
    this.record(action)
  }

  keyboardGuard(scope: { readonly focusRevision: number }): () => boolean {
    const revision = this.revision
    const focus = scope.focusRevision
    return () => this.revision === revision && scope.focusRevision === focus
  }

  onBlock(cancel: DisposeFn): DisposeFn {
    this.cancellers.add(cancel)
    return () => { this.cancellers.delete(cancel) }
  }

  enterBlock(): void {
    this.invalidate('block')
    runCleanupSteps([...this.cancellers])
  }

  // Opt-in, bounded and deliberately free of keys, text and widget references.
  setTracing(enabled: boolean): void { this.trace = enabled ? [] : undefined }
  get history(): readonly TraceEntry[] { return this.trace?.slice() ?? [] }

  record(action: TraceEntry['action'], windowId?: number): void {
    if (!this.trace) return
    if (this.trace.length >= 128) this.trace.shift()
    this.trace.push({ revision: this.revision, action, windowId })
  }
}
