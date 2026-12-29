import { planNotifications } from './notification_policy'
import { NotificationTimer } from './notification_timer'

export type NotificationType = 'info' | 'success' | 'warning' | 'error'

export type NotificationCloseReason =
  | 'timeout'
  | 'dismiss'
  | 'action'
  | 'programmatic'
  | 'overflow'
  | 'replaced'
  | 'dispose'

export interface NotificationAction {
  label: string
  onInvoke: () => void | Promise<void>
  closeOnInvoke?: boolean
}

export interface NotificationOptions {
  type: NotificationType
  title: string
  message?: string
  key?: string
  duration?: number
  dismissible?: boolean
  action?: NotificationAction
  secondaryAction?: NotificationAction
  onClose?: (reason: NotificationCloseReason) => void
  onActionError?: (error: unknown) => void
}

export interface NotificationPatch {
  type?: NotificationType
  title?: string
  message?: string | null
  duration?: number
  dismissible?: boolean
  restartDuration?: boolean
}

export interface NotificationHandle {
  readonly id: number
  readonly closed: boolean
  update(patch: NotificationPatch): boolean
  close(): boolean
}

export type NotificationLifecycleState = 'opening' | 'visible' | 'closing' | 'removed'

export type NotificationSource = 'legacy' | 'notify'

export interface NotificationStoreEntry {
  readonly id: number
  readonly generation: number
  readonly source: NotificationSource
  type: NotificationType
  title: string
  message: string
  readonly key?: string
  duration: number
  dismissible: boolean
  readonly action?: NotificationAction
  readonly secondaryAction?: NotificationAction
  count: number
  readonly onClose?: (reason: NotificationCloseReason) => void
  readonly onActionError?: (error: unknown) => void
  state: NotificationLifecycleState
  closeReason?: NotificationCloseReason
  pendingAction: 'primary' | 'secondary' | null
  readonly countdown: NotificationTimer
  readonly exitDuration: number
  removalTimer?: ReturnType<typeof globalThis.setTimeout>
  closeDispatched: boolean
}

const DEFAULT_DURATIONS: Record<NotificationType, number> = {
  success: 5000,
  info: 6000,
  warning: 8000,
  error: 0,
}

let nextNotificationId = 1
let nextGeneration = 1


function assertNotificationType(type: NotificationType): void {
  if (type !== 'info' && type !== 'success' && type !== 'warning' && type !== 'error') {
    throw new Error('Notification type must be info, success, warning, or error.')
  }
}

function assertFiniteDuration(duration: number | undefined): void {
  if (duration !== undefined && !Number.isFinite(duration)) {
    throw new Error('Notification duration must be a finite number.')
  }
}

function assertNonBlank(value: string, name: string): void {
  if (!value.trim()) throw new Error(`Notification ${name} must not be blank.`)
}

export class NotificationStore {
  private readonly _entries: NotificationStoreEntry[] = []
  private readonly _byId = new Map<number, NotificationStoreEntry>()
  private readonly _byKey = new Map<string, NotificationStoreEntry>()
  private readonly _callbacks: Array<() => void> = []
  private readonly _onChange: () => void
  private readonly _exitDuration: () => number
  private readonly _measureCapacity: boolean
  private _transactionDepth = 0
  private _changed = false
  private _dispatching = false
  private _disposed = false
  private readonly _visibilityHandler = (): void => this._syncDocumentVisibility()

  constructor(options: { onChange: () => void; exitDuration: () => number; measureCapacity?: boolean }) {
    this._measureCapacity = options.measureCapacity ?? false
    this._onChange = options.onChange
    this._exitDuration = options.exitDuration
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._visibilityHandler)
    }
  }

  get entries(): readonly NotificationStoreEntry[] {
    return this._entries
  }

  get newestFirst(): readonly NotificationStoreEntry[] {
    return [...this._entries].reverse()
  }

  get hasItems(): boolean {
    return this._entries.length > 0
  }

  get disposed(): boolean {
    return this._disposed
  }

  showLegacy(type: NotificationType, title: string, message: string, duration: number): number {
    this._assertActive()
    const entry = this._create({ type, title, message, duration, dismissible: false }, 'legacy')
    return entry.id
  }

  notify(options: NotificationOptions): NotificationHandle {
    this._assertActive()
    this._validateOptions(options)
    let entry!: NotificationStoreEntry
    this._transaction(() => {
      if (options.key) {
        const existing = this._byKey.get(options.key)
        if (existing) this._finish(existing, existing.closeReason ?? 'replaced')
      }
      entry = this._create(options, 'notify')
    })
    return this._handle(entry)
  }

  update(target: number | string, patch: NotificationPatch): boolean {
    this._assertActive()
    this._validatePatch(patch)
    const entry = this._resolve(target)
    if (!entry || entry.state === 'closing' || entry.state === 'removed') return false
    this._transaction(() => {
      if (patch.type !== undefined) entry.type = patch.type
      if (patch.title !== undefined) entry.title = patch.title
      if (patch.message !== undefined) entry.message = patch.message ?? ''
      if (patch.duration !== undefined) entry.duration = patch.duration
      if (patch.dismissible !== undefined) entry.dismissible = patch.dismissible
      if (patch.restartDuration) {
        entry.countdown.restart(entry.duration)
      }
      this._markChanged()
    })
    return true
  }

  close(target: number | string, reason: NotificationCloseReason = 'programmatic'): boolean {
    const entry = this._resolve(target)
    if (!entry || entry.state === 'closing' || entry.state === 'removed') return false
    this._transaction(() => this._beginClose(entry, reason))
    return true
  }

  closeAll(reason: NotificationCloseReason = 'programmatic'): void {
    this._transaction(() => {
      for (const entry of [...this._entries]) {
        this._finish(entry, entry.closeReason ?? reason)
      }
    })
  }

  markVisible(id: number): void {
    const entry = this._byId.get(id)
    if (!entry || entry.state !== 'opening') return
    entry.state = 'visible'
    this._markChangedOutsideTransaction()
  }

  reconcileCapacity(capacity: number): void {
    this.selectVisible(capacity, () => true)
  }

  /** Select by priority, then recency. Paint the survivors in chronological stack order. */
  selectVisible(capacity: number, fits: (entry: NotificationStoreEntry) => boolean): NotificationStoreEntry[] {
    const newest = this.newestFirst
    const { visible, waiting } = planNotifications(newest, capacity, fits)
    this._transaction(() => {
      for (const entry of [...this._entries]) {
        if (visible.has(entry) || waiting.has(entry)) {
          this.setPaused(entry.id, 'capacity', waiting.has(entry))
        } else {
          this._finish(entry, entry.closeReason ?? 'overflow')
        }
      }
    })
    return newest.filter(entry => visible.has(entry) && entry.state !== 'removed')
  }

  setPaused(id: number, source: string, paused: boolean): void {
    const entry = this._byId.get(id)
    if (!entry || entry.state === 'closing' || entry.state === 'removed') return
    entry.countdown.pause(source, paused)
  }

  invokeAction(id: number, secondary = false): boolean {
    const entry = this._byId.get(id)
    if (!entry?.action || entry.pendingAction || entry.state === 'closing' || entry.state === 'removed') return false
    const action = secondary ? entry.secondaryAction : entry.action
    if (!action) return false
    this.setPaused(id, 'action', true)
    entry.pendingAction = secondary ? 'secondary' : 'primary'
    this._markChangedOutsideTransaction()
    let result: void | Promise<void>
    try {
      result = action.onInvoke()
    } catch (error) {
      this._finishActionFailure(entry, error)
      return true
    }
    if (result && typeof (result as Promise<void>).then === 'function') {
      Promise.resolve(result).then(
        () => this._finishActionSuccess(entry, action),
        error => this._finishActionFailure(entry, error),
      )
    } else {
      this._finishActionSuccess(entry, action)
    }
    return true
  }

  dispose(): void {
    if (this._disposed) return
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._visibilityHandler)
    }
    this._transaction(() => {
      for (const entry of [...this._entries]) {
        this._finish(entry, entry.closeReason ?? 'dispose')
      }
      this._disposed = true
    })
  }

  private _create(options: NotificationOptions, source: NotificationSource): NotificationStoreEntry {
    const duration = options.duration ?? (options.action ? 0 : DEFAULT_DURATIONS[options.type])
    // Only coalesce transient messages without independent lifecycle callbacks.
    if (duration > 0 && !options.key && !options.action && !options.onClose && !options.onActionError) {
      const match = this._entries.find(e => e.state !== 'closing' && !e.key && !e.action && !e.onClose &&
        !e.onActionError && e.source === source && e.duration === duration &&
        e.dismissible === (options.dismissible ?? true) && e.type === options.type &&
        e.title === options.title && e.message === (options.message ?? ''))
      if (match) {
        this._entries.splice(this._entries.indexOf(match), 1)
        this._entries.push(match)
        match.count++
        match.countdown.restart(duration)
        this._markChangedOutsideTransaction()
        return match
      }
    }
    const entry: NotificationStoreEntry = {
      count: 1,
      secondaryAction: options.secondaryAction,
      id: nextNotificationId++,
      generation: nextGeneration++,
      source,
      type: options.type,
      title: options.title,
      message: options.message ?? '',
      key: options.key,
      duration,
      dismissible: options.dismissible ?? true,
      action: options.action,
      onClose: options.onClose,
      onActionError: options.onActionError,
      state: 'opening',
      pendingAction: null,
      countdown: new NotificationTimer(() => this.close(entry.id, 'timeout')),
      exitDuration: Math.max(0, this._exitDuration()),
      closeDispatched: false,
    }
    if (typeof document !== 'undefined' && document.hidden) entry.countdown.pause('document', true)
    this._transaction(() => {
      this._entries.push(entry)
      this._byId.set(entry.id, entry)
      if (entry.key) this._byKey.set(entry.key, entry)
      this._markChanged()
      if (!this._measureCapacity && this._entries.length > 3) this.reconcileCapacity(3)
      if (this._byId.has(entry.id)) entry.countdown.restart(duration)
    })
    return entry
  }

  private _handle(entry: NotificationStoreEntry): NotificationHandle {
    return {
      id: entry.id,
      get closed() { return entry.state === 'removed' },
      update: patch => this._updateGeneration(entry, patch),
      close: () => this._closeGeneration(entry),
    }
  }

  private _updateGeneration(entry: NotificationStoreEntry, patch: NotificationPatch): boolean {
    if (this._byId.get(entry.id) !== entry) return false
    return this.update(entry.id, patch)
  }

  private _closeGeneration(entry: NotificationStoreEntry): boolean {
    if (this._byId.get(entry.id) !== entry) return false
    return this.close(entry.id)
  }

  private _beginClose(entry: NotificationStoreEntry, reason: NotificationCloseReason): void {
    if (entry.state === 'closing' || entry.state === 'removed') return
    entry.state = 'closing'
    entry.closeReason = reason
    entry.countdown.stop()
    entry.removalTimer = globalThis.setTimeout(() => {
      entry.removalTimer = undefined
      this._transaction(() => this._finish(entry, entry.closeReason ?? reason))
    }, entry.exitDuration + 20)
    this._markChanged()
  }

  private _finish(entry: NotificationStoreEntry, reason: NotificationCloseReason): void {
    if (entry.state === 'removed') return
    entry.countdown.stop()
    if (entry.removalTimer !== undefined) {
      globalThis.clearTimeout(entry.removalTimer)
      entry.removalTimer = undefined
    }
    const index = this._entries.indexOf(entry)
    if (index >= 0) this._entries.splice(index, 1)
    this._byId.delete(entry.id)
    if (entry.key && this._byKey.get(entry.key) === entry) this._byKey.delete(entry.key)
    entry.closeReason ??= reason
    entry.state = 'removed'
    entry.pendingAction = null
    this._markChanged()
    if (entry.onClose && !entry.closeDispatched) {
      entry.closeDispatched = true
      this._callbacks.push(() => entry.onClose!(entry.closeReason!))
    }
  }

  private _finishActionSuccess(entry: NotificationStoreEntry, action: NotificationAction): void {
    if (this._byId.get(entry.id) !== entry || entry.state === 'closing' || entry.state === 'removed') return
    entry.pendingAction = null
    if (action.closeOnInvoke !== false) this.close(entry.id, 'action')
    else {
      this.setPaused(entry.id, 'action', false)
      this._markChangedOutsideTransaction()
    }
  }

  private _finishActionFailure(entry: NotificationStoreEntry, error: unknown): void {
    if (this._byId.get(entry.id) === entry && entry.state !== 'closing' && entry.state !== 'removed') {
      entry.pendingAction = null
      this.setPaused(entry.id, 'action', false)
      this._markChangedOutsideTransaction()
    }
    this._callbacks.push(() => {
      if (entry.onActionError) entry.onActionError(error)
      else console.error('Notification action failed.', error)
    })
    this._flushCallbacks()
  }

  private _resolve(target: number | string): NotificationStoreEntry | undefined {
    return typeof target === 'number' ? this._byId.get(target) : this._byKey.get(target)
  }

  private _syncDocumentVisibility(): void {
    const hidden = typeof document !== 'undefined' && document.hidden
    for (const entry of [...this._entries]) this.setPaused(entry.id, 'document', hidden)
  }

  private _validateOptions(options: NotificationOptions): void {
    assertNotificationType(options.type)
    assertNonBlank(options.title, 'title')
    assertFiniteDuration(options.duration)
    if (options.key !== undefined) assertNonBlank(options.key, 'key')
    if (options.secondaryAction) {
      if (!options.action) throw new Error('A secondary notification action requires a primary action.')
      assertNonBlank(options.secondaryAction.label, 'secondary action label')
    }
    if (options.action) assertNonBlank(options.action.label, 'action label')
  }

  private _validatePatch(patch: NotificationPatch): void {
    if (patch.type !== undefined) assertNotificationType(patch.type)
    if (patch.title !== undefined) assertNonBlank(patch.title, 'title')
    assertFiniteDuration(patch.duration)
  }

  private _assertActive(): void {
    if (this._disposed) throw new Error('NotificationManager is unavailable after dispose().')
  }

  private _transaction(action: () => void): void {
    this._transactionDepth += 1
    try {
      action()
    } finally {
      this._transactionDepth -= 1
      if (this._transactionDepth === 0) {
        if (this._changed) {
          this._changed = false
          this._onChange()
        }
        this._flushCallbacks()
      }
    }
  }

  private _markChanged(): void {
    this._changed = true
  }

  private _markChangedOutsideTransaction(): void {
    this._transaction(() => this._markChanged())
  }

  private _flushCallbacks(): void {
    if (this._transactionDepth > 0 || this._dispatching) return
    this._dispatching = true
    try {
      while (this._callbacks.length > 0) {
        const callback = this._callbacks.shift()!
        try {
          callback()
        } catch (error) {
          console.error('Notification callback failed.', error)
        }
      }
    } finally {
      this._dispatching = false
    }
  }
}
