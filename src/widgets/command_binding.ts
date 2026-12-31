import { isIconName, type IconName } from './icon'
import { APP_CONTEXT_PROVIDER, isAppContextProvider, observeContext, type AppContextRegistry, type AppContextLookupKey } from '../core/app_context'
import { commandManagerContextKey, type CommandManager } from '../core/command'
import type { DisposeFn } from '../core/disposable'
import type { RenderObject } from '../core/render_object'

/** An omitted icon follows the command. Null explicitly suppresses it. */
export function resolveCommandIcon(override: IconName | null | undefined, commandIcon?: string): IconName | undefined {
  const icon = override === undefined ? commandIcon : override ?? undefined
  return isIconName(icon) ? icon : undefined
}

/** Bind to the effective manager, including changes to a nearer context override. */
export class CommandBinding {
  private readonly _observers: DisposeFn[] = []
  private _manager?: CommandManager
  private _unsubscribe?: DisposeFn

  constructor(
    private readonly _source: RenderObject,
    private readonly _explicitManager: CommandManager | undefined,
    private readonly _invalidate: (rebound: boolean) => void,
  ) {}

  resolve(): CommandManager | undefined {
    return this._explicitManager ?? this._source.getAppContext(commandManagerContextKey)
  }

  attach(): void {
    this.detach()
    this._watchContext()
    this.sync()
  }

  private _watchContext(): void {
    const owner = this._source.owner
    if (!owner) return
    const targets = new Set<object>([owner])
    for (let node: RenderObject | undefined = this._source; node; node = node.parent) {
      if (isAppContextProvider(node)) {
        targets.add(node)
        if (!this._explicitManager) targets.add(node[APP_CONTEXT_PROVIDER]())
      }
    }
    if (!this._explicitManager) {
      for (let root: AppContextRegistry | undefined = owner.appContext; root; root = root.parent) targets.add(root)
    }
    const changed = (key?: AppContextLookupKey) => {
      if (!this._source.owner) return
      if (key === undefined) {
        this.attach()
        this._invalidate(true)
      } else if (key === commandManagerContextKey && this.sync()) {
        this._invalidate(true)
      }
    }
    for (const target of targets) this._observers.push(observeContext(target, changed))
  }

  sync(): boolean {
    const manager = this.resolve()
    if (manager === this._manager) return false
    this._unsubscribe?.()
    this._manager = manager
    this._unsubscribe = manager?.subscribe(() => {
      if (manager === this._manager) this._invalidate(false)
    })
    return true
  }

  detach(): void {
    for (const off of this._observers) off()
    this._observers.length = 0
    this._unsubscribe?.()
    this._unsubscribe = undefined
    this._manager = undefined
  }
}
