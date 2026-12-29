import { pointerKey, type PointerKey } from '../gestures/pointer_identity'
import type { Offset } from '../core/render_object'
import { popupViewportRect, PopupManager, type PopupContext, type PopupInteractionMode, type PopupPointerObservation } from '../core/popup_manager'
import { PopupSurfaceShell } from '../core/popup_shell'
import { TextMeasurer } from '../core/text_measurer'
import { resolveThemeMotion, themeValueSignature } from '../theme/theme'
import { deriveNotificationStyle } from '../theme/component_styles'
import { calculateNotificationLayout } from './notification_layout'
import {
  NotificationStore,
  type NotificationHandle,
  type NotificationOptions,
  type NotificationPatch,
  type NotificationType,
} from './notification_store'
import { measureNotificationToastPresentations, RenderNotificationSurface } from './notification_surface'

export type {
  NotificationAction,
  NotificationCloseReason,
  NotificationHandle,
  NotificationOptions,
  NotificationPatch,
  NotificationType,
} from './notification_store'

export class NotificationManager extends PopupSurfaceShell {
  override readonly enablePopupEntranceMotion = false
  readonly overlayLayer = 'tooltip'
  readonly maxVisible = 3
  private readonly _notificationSurface: RenderNotificationSurface
  private readonly _store: NotificationStore
  private _interactionMode: PopupInteractionMode = 'passive'
  private _disposed = false
  private _revision = 0
  private _surfaceKey = ''
  private readonly _hoverPointers = new Map<PointerKey, { position: Offset; id?: number }>()

  constructor() {
    const surface = new RenderNotificationSurface()
    super(surface)
    this._notificationSurface = surface
    this._store = new NotificationStore({
      measureCapacity: true,
      onChange: () => this._handleStoreChange(),
      exitDuration: () => resolveThemeMotion(this._context().theme).slowDuration,
    })
    this.setPopupSurfaceSync((_root, popupContext) => this._syncSurface(popupContext))
  }

  get cardWidth(): number { return this._style().cardWidth }
  get cardHeight(): number { return this._style().maxCardHeight }
  get cardSpacing(): number { return this._style().cardSpacing }
  get margin(): number { return this._style().margin }
  get hasItems(): boolean { return this._store.hasItems }

  /** @internal The notification stays anchored to its original window. */
  syncHostVisibility(): void {
    if (!this.hasItems) return
    const paused = this._context().hostHidden === true
    for (const entry of this._store.entries) this._store.setPaused(entry.id, 'host', paused)
  }

  show(type: NotificationType, title: string, message = '', duration = 3000): number {
    const id = this._store.showLegacy(type, title, message, duration)
    this.syncHostVisibility()
    this._reconcileCapacity()
    return id
  }

  notify(options: NotificationOptions): NotificationHandle {
    const handle = this._store.notify(options)
    this.syncHostVisibility()
    this._reconcileCapacity()
    return handle
  }

  update(idOrKey: number | string, patch: NotificationPatch): boolean {
    const updated = this._store.update(idOrKey, patch)
    if (updated) this._reconcileCapacity()
    return updated
  }

  close(): void
  close(idOrKey: number | string): boolean
  close(idOrKey?: number | string): void | boolean {
    if (idOrKey === undefined) {
      this._store.closeAll('programmatic')
      return
    }
    return this._store.close(idOrKey, 'programmatic')
  }

  override onEscape(event: KeyboardEvent): boolean {
    const current = this._store.newestFirst.find(entry => entry.dismissible && entry.state !== 'closing' && !entry.countdown.isPausedBy('capacity'))
    if (!current) return false
    event.preventDefault()
    return this._store.close(current.id, 'dismiss')
  }

  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this._store.dispose()
    this.disposePopupSurface()
  }

  observePointer(observation: PopupPointerObservation, context: PopupContext): void {
    if (this._disposed || !this.popupOpen) return
    const key = pointerKey(observation)
    if (observation.phase === 'leave' || observation.pointerType === 'touch') {
      const previous = this._hoverPointers.get(key)
      this._hoverPointers.delete(key)
      if (previous?.id !== undefined) this._store.setPaused(previous.id, `hover:${key}`, false)
      return
    }
    this._syncSurface(context)
    if (this._disposed || !this.popupOpen) return
    const pointer = this._hoverPointers.get(key) ?? { position: { ...observation.position } }
    pointer.position = { ...observation.position }
    this._hoverPointers.set(key, pointer)
    this._refreshObservedHover()
  }

  private _refreshObservedHover(): void {
    for (const [key, pointer] of this._hoverPointers) {
      const id = this._notificationSurface.notificationAt(pointer.position)
      if (id === pointer.id) continue
      if (pointer.id !== undefined) this._store.setPaused(pointer.id, `hover:${key}`, false)
      pointer.id = id
      if (id !== undefined) this._store.setPaused(id, `hover:${key}`, true)
    }
  }

  protected override onPopupClose(): void {
    for (const [key, pointer] of this._hoverPointers) {
      if (pointer.id !== undefined) this._store.setPaused(pointer.id, `hover:${key}`, false)
    }
    this._hoverPointers.clear()
    this._surfaceKey = ''
    super.onPopupClose()
  }

  private _handleStoreChange(): void {
    this._revision++
    this._notificationSurface.prune(this._store.entries)
    if (!this._store.hasItems) {
      if (this.popupOpen) super.close()
      return
    }
    if (!this._ensureOverlayMode()) this.requestPopupPaint()
  }

  private _ensureOverlayMode(): boolean {
    const mode: PopupInteractionMode = this._store.entries.some(entry => entry.action || entry.dismissible)
      ? 'nonmodal'
      : 'passive'
    if (!this.popupOpen) {
      this._interactionMode = mode
      this.openPopup({ interactionMode: mode })
      return true
    }
    if (this._interactionMode === mode) return false
    this._interactionMode = mode
    PopupManager.instance.updateInteractionMode(this, mode, { closeOnTransient: mode !== 'nonmodal' })
    return false
  }

  private _surfaceSignature(context: PopupContext): string {
    return JSON.stringify([this._revision, TextMeasurer.revision, themeValueSignature(context.theme), context.viewport])
  }

  private _context(): PopupContext {
    return this.popupOpen ? PopupManager.instance.contextFor(this) : PopupManager.instance.context
  }

  private _syncSurface(popupContext: PopupContext): void {
    if (this._surfaceKey === this._surfaceSignature(popupContext) && !this._notificationSurface.needsLayout) return
    const viewport = popupViewportRect(popupContext)
    const revision = this._revision
    const measured = this._measureReconciledLayout(popupContext)
    if (!this.hasItems || this._disposed) return
    const viewportOffset = { x: viewport.x, y: viewport.y }
    this._notificationSurface.offset = viewportOffset
    this._notificationSurface.sync(
      measured.presentations,
      measured.style,
      resolveThemeMotion(popupContext.theme),
      measured.layout.placements,
      viewportOffset,
      {
        close: id => { this._store.close(id, 'dismiss') },
        invokeAction: (id, secondary) => { this._store.invokeAction(id, secondary) },
        pause: (id, source, paused) => this._store.setPaused(id, source, paused),
        moved: () => this._refreshObservedHover(),
        markVisible: id => this._store.markVisible(id),
      },
      popupContext.animationClock,
    )
    this._notificationSurface.layout({
      minWidth: viewport.width,
      maxWidth: viewport.width,
      minHeight: viewport.height,
      maxHeight: viewport.height,
    }, false, { theme: popupContext.theme })
    this._refreshObservedHover()
    if (revision === this._revision) this._surfaceKey = this._surfaceSignature(popupContext)
  }

  private _reconcileCapacity(): void {
    this._measureReconciledLayout(this._context())
  }

  private _measureReconciledLayout(popupContext: PopupContext) {
    const style = this._style(popupContext.theme)
    const widthLayout = calculateNotificationLayout({
      viewport: popupContext.viewport,
      placement: style.placement, topInset: style.topInset,
      preferredCardWidth: style.cardWidth,
      itemHeights: [],
      spacing: style.cardSpacing,
      margin: style.margin,
      maxVisible: this.maxVisible,
    })
    const candidates = measureNotificationToastPresentations(
      this._store.newestFirst,
      style,
      popupContext.theme,
      widthLayout.cardWidth,
    )
    const byId = new Map(candidates.map(candidate => [candidate.entry.id, candidate]))
    let free = popupContext.viewport.height - 2 * style.margin - style.topInset
    const visible = this._store.selectVisible(this.maxVisible, entry => {
      const height = byId.get(entry.id)!.layout.cardHeight
      const minWidth = style.padding * 3 + style.iconBoxSize + style.accentWidth +
        (entry.dismissible ? style.controlSize + style.actionGap : 0) + style.fontSize * 2
      if (widthLayout.cardWidth < minWidth || height > free) return false
      free -= height + style.cardSpacing
      return true
    })
    const presentations = visible.map(entry => byId.get(entry.id)!)
    const layout = calculateNotificationLayout({
      viewport: popupContext.viewport,
      placement: style.placement, topInset: style.topInset,
      preferredCardWidth: style.cardWidth,
      itemHeights: presentations.map(presentation => presentation.layout.cardHeight),
      spacing: style.cardSpacing,
      margin: style.margin,
      maxVisible: this.maxVisible,
    })
    return { layout, presentations, style }
  }

  private _style(theme = this._context().theme) {
    return deriveNotificationStyle(theme)
  }
}
