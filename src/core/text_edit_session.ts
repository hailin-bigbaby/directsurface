import type { TextInputController } from './text_input_controller'

export interface TextEditRefreshOptions {
  resetBlink?: boolean
  syncSelectionFromComposer?: boolean
  syncSelectionIgnoreComposing?: boolean
  syncComposer?: boolean
  scrollToCursor?: boolean
  updateComposerPosition?: boolean
  invalidate?: boolean
}

export interface TextEditSessionApi {
  readonly controller: TextInputController
  focusComposer(): void
  refresh(opts?: TextEditRefreshOptions): void
  defer(task: () => void, opts?: TextEditRefreshOptions): void
}

export interface TextEditSessionDelegate {
  controller: TextInputController
  isActive: () => boolean
  syncSelectionFromComposer?: (opts?: { ignoreComposing?: boolean }) => void
  syncComposer?: () => void
  scrollToCursor?: () => void
  updateComposerPosition?: () => void
  invalidate: () => void
}

export interface TextEditSessionStartOptions {
  initialValue: string
  secure?: boolean
  initialSelection?: {
    start: number
    end: number
    cursorPos?: number
    syncComposer?: boolean
  }
  focusComposer?: boolean
  syncComposerOnStart?: boolean
  readOnly?: boolean
  refreshOnStart?: boolean | TextEditRefreshOptions
  onInput?: (value: string, session: TextEditSessionApi) => void
  onCompositionStart?: (session: TextEditSessionApi) => void
  onCompositionUpdate?: (text: string, session: TextEditSessionApi) => void
  onCompositionEnd?: (value: string, session: TextEditSessionApi, committedText?: string) => void
  onCompositionCancel?: (session: TextEditSessionApi) => void
  onKeyDown?: (event: KeyboardEvent, session: TextEditSessionApi) => void
  onPaste?: (event: ClipboardEvent, session: TextEditSessionApi) => void
}

export class TextEditSession {
  private readonly _delegate: TextEditSessionDelegate
  private readonly _api: TextEditSessionApi
  private _pendingPosition?: string
  private _startGeneration = 0

  constructor(delegate: TextEditSessionDelegate) {
    this._delegate = delegate
    this._api = {
      controller: delegate.controller,
      focusComposer: () => this.focusComposer(),
      refresh: opts => this.refresh(opts),
      defer: (task, opts) => this.defer(task, opts),
    }
  }

  start(opts: TextEditSessionStartOptions): void {
    const controller = this._delegate.controller
    const generation = ++this._startGeneration
    controller.beginSession({
      onInput: value => opts.onInput?.(value, this._api),
      onCompositionStart: () => opts.onCompositionStart?.(this._api),
      onCompositionUpdate: text => opts.onCompositionUpdate?.(text, this._api),
      onCompositionEnd: (value, _, committedText) => opts.onCompositionEnd?.(value, this._api, committedText),
      onCompositionCancel: () => opts.onCompositionCancel?.(this._api),
      onKeyDown: event => opts.onKeyDown?.(event, this._api),
      onPaste: event => opts.onPaste?.(event, this._api),
    }, opts.initialValue, {
      focus: opts.focusComposer !== false,
      secure: opts.secure,
      readOnly: opts.readOnly,
    })

    // Synchronous focus changes may cancel this start or initialize another editor selection.
    if (!controller.hasSession || generation !== this._startGeneration) return
    if (opts.initialSelection) {
      controller.setSelection(opts.initialSelection.start, opts.initialSelection.end, {
        cursorPos: opts.initialSelection.cursorPos,
        syncComposer: opts.initialSelection.syncComposer,
      })
    }
    if (opts.syncComposerOnStart) this._delegate.syncComposer?.()
    if (opts.focusComposer) controller.focusComposer()
    if (opts.refreshOnStart) {
      this.refresh(opts.refreshOnStart === true ? undefined : opts.refreshOnStart)
    }
  }

  end(): void {
    this._delegate.controller.endSession()
  }

  focusComposer(): void {
    this._delegate.controller.focusComposer()
  }

  // Parents position their children after layout. Coalesce both passes of a form row.
  refreshLayout(hasParent: boolean, revealCursor = true): void {
    const { controller } = this._delegate
    if (!controller.hasSession || !this._delegate.isActive()) return
    if (revealCursor) this._delegate.scrollToCursor?.()
    if (!hasParent) {
      this._delegate.updateComposerPosition?.()
      return
    }
    const id = controller.sessionId
    if (this._pendingPosition === id) return
    this._pendingPosition = id
    queueMicrotask(() => {
      if (this._pendingPosition !== id) return
      this._pendingPosition = undefined
      if (controller.sessionId === id && controller.hasSession && this._delegate.isActive()) {
        this._delegate.updateComposerPosition?.()
      }
    })
  }

  refresh(opts: TextEditRefreshOptions = {}): void {
    const controller = this._delegate.controller
    if (opts.resetBlink) controller.resetBlink()
    if (opts.syncSelectionFromComposer) {
      this._delegate.syncSelectionFromComposer?.({
        ignoreComposing: opts.syncSelectionIgnoreComposing,
      })
    }
    if (opts.syncComposer) this._delegate.syncComposer?.()
    if (opts.scrollToCursor ?? true) this._delegate.scrollToCursor?.()
    if (opts.updateComposerPosition ?? true) this._delegate.updateComposerPosition?.()
    if (opts.invalidate ?? true) this._delegate.invalidate()
  }

  defer(task: () => void, opts?: TextEditRefreshOptions): void {
    const sessionId = this._delegate.controller.sessionId
    requestAnimationFrame(() => {
      if (!this._delegate.isActive() || sessionId !== this._delegate.controller.sessionId) return
      task()
      if (!this._delegate.isActive() || sessionId !== this._delegate.controller.sessionId) return
      this.refresh(opts)
    })
  }
}
