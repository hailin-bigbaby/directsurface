export type DisposeFn = () => void

export interface Disposable {
  dispose(): void
}

export function runCleanupSteps(steps: Iterable<DisposeFn>): void {
  let failed = false
  let firstError: unknown

  for (const step of steps) {
    try {
      step()
    } catch (error) {
      if (failed) continue
      failed = true
      firstError = error
    }
  }

  if (failed) throw firstError
}

export function makeIdempotentDisposer(dispose: DisposeFn): DisposeFn {
  let pending: DisposeFn | undefined = dispose
  return () => {
    const callback = pending
    pending = undefined
    callback?.()
  }
}

export class DisposableBag implements Disposable {
  private readonly _disposers = new Set<DisposeFn>()
  private _disposed = false

  get disposed(): boolean {
    return this._disposed
  }

  /** add returns a function that executes cleanup. register returns a cancellation only. */
  add(dispose: DisposeFn): DisposeFn {
    return this._track(dispose).run
  }

  register(dispose: DisposeFn): DisposeFn {
    return this._track(dispose).detach
  }

  private _track(dispose: DisposeFn) {
    let pending: DisposeFn | undefined = dispose
    const detach = () => {
      pending = undefined
      this._disposers.delete(run)
    }
    const run = () => {
      const callback = pending
      detach()
      callback?.()
    }
    if (this._disposed) run()
    else this._disposers.add(run)
    return { run, detach }
  }

  addDisposable(disposable: Disposable): DisposeFn {
    return this.add(() => disposable.dispose())
  }

  listen<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    listener: (event: WindowEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): DisposeFn
  listen<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    listener: (event: HTMLElementEventMap[K]) => void,
    options?: boolean | AddEventListenerOptions,
  ): DisposeFn
  listen(
    target: EventTarget,
    type: string,
    listener: EventListener,
    options?: boolean | AddEventListenerOptions,
  ): DisposeFn {
    target.addEventListener(type, listener, options)
    return this.add(() => target.removeEventListener(type, listener, options))
  }

  setTimeout(callback: () => void, delay?: number): DisposeFn {
    if (this._disposed) return () => {}
    const timer = setTimeout(() => { cancel(); callback() }, delay)
    const cancel = this.add(() => clearTimeout(timer))
    return cancel
  }

  setInterval(callback: () => void, delay?: number): DisposeFn {
    const timer = setInterval(callback, delay)
    return this.add(() => clearInterval(timer))
  }

  requestAnimationFrame(callback: FrameRequestCallback): DisposeFn {
    if (this._disposed) return () => {}
    const frame = requestAnimationFrame(time => { cancel(); callback(time) })
    const cancel = this.add(() => cancelAnimationFrame(frame))
    return cancel
  }

  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    const disposers = [...this._disposers]
    this._disposers.clear()
    runCleanupSteps(disposers.reverse())
  }
}
