import { isImeCompositionKey } from './keyboard_event'
import { FocusManager } from './focus_manager'
import type { RenderObject } from './render_object'

export type KeyboardBindingHandler = (event: KeyboardEvent) => boolean | void

export interface KeyboardBindingOptions {
  source?: () => RenderObject | undefined
}

interface KeyboardBinding {
  handler: KeyboardBindingHandler
  options?: KeyboardBindingOptions
  priority: number
  order: number
}

export class KeyboardBindingController {
  private static _instance: KeyboardBindingController | null = null

  static get instance(): KeyboardBindingController {
    if (!KeyboardBindingController._instance) {
      KeyboardBindingController._instance = new KeyboardBindingController()
    }
    return KeyboardBindingController._instance
  }

  static disposeInstance(): void {
    KeyboardBindingController._instance?.dispose()
  }

  private readonly _unroute: () => void
  private readonly _bindings: KeyboardBinding[] = []
  private _nextOrder = 0

  private constructor() {
    this._unroute = FocusManager.instance.bindKeyboardShortcuts((event, root, current) => this.handleKeyDown(event, root, current))
  }

  addBinding(handler: KeyboardBindingHandler, priority = 0, options?: KeyboardBindingOptions): () => void {
    const binding: KeyboardBinding = {
      handler,
      options,
      priority,
      order: this._nextOrder++,
    }
    this._bindings.push(binding)
    return () => this.removeBinding(handler)
  }

  removeBinding(handler: KeyboardBindingHandler): void {
    for (let i = this._bindings.length - 1; i >= 0; i--) {
      if (this._bindings[i]?.handler === handler) this._bindings.splice(i, 1)
    }
  }

  dispose(): void {
    this._bindings.length = 0
    this._unroute()
    KeyboardBindingController._instance = null
  }

  handleKeyDown(event: KeyboardEvent, root?: RenderObject, isCurrent?: () => boolean): boolean {
    if (isImeCompositionKey(event)) return false
    const bindings = [...this._bindings].sort((a, b) => {
      if (a.priority !== b.priority) return b.priority - a.priority
      return b.order - a.order
    })

    for (const binding of bindings) {
      const source = binding.options?.source?.()
      if (source && !FocusManager.instance.isInActiveWindow(source,root)) continue
      if (!FocusManager.instance.allowsKeyboardBindingSource(source)) continue
      const consumed = binding.handler(event)
      if (consumed || event.defaultPrevented || isCurrent?.() === false) {
        // A consumed shortcut must not reach another capture listener on window.
        // It may have just opened a modal which would otherwise receive the same Enter.
        event.stopImmediatePropagation()
        return true
      }
    }
    return false
  }
}
