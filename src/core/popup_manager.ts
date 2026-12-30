import { reportFrameworkInternalError } from './internal_error_reporter'
import { WheelScroll, type WheelTarget } from '../gestures/wheel_scroll'
import { RenderObject, type Offset, type Rect } from '../core/render_object'
import type { AnimationClock } from '../animation/animation_clock'
import { AnimationController } from '../animation/animation_controller'
import { Curves } from '../animation/curves'
import { isPrimaryPointerButton, type PointerEvent, type WheelPointerEvent } from '../gestures/hit_test'
import {
  pointerKey,
  type PointerKey,
  type PointerType,
} from '../gestures/pointer_identity'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { resolveThemeMotion, type ResolvedTheme } from '../theme/theme'
import type { PaintContext } from '../rendering/paint_context'
import { FocusManager, FocusScope, FocusScopeType, type Focusable } from './focus_manager'
import { OverlayInvalidator, type OverlayPaintInvalidator } from './overlay_invalidator'

export interface PopupViewport {
  x?: number
  y?: number
  width: number
  height: number
  dpr: number
}

export interface PopupContext {
  animationClock?: AnimationClock
  /** @internal Pause timers while the host is hidden. */
  hostHidden?: boolean
  occludingWindows?: readonly Rect[]
  theme: ResolvedTheme
  viewport: PopupViewport
  setCursor?: (cursor: string) => void
}

/** Read-only pointer observation; never participates in input routing or capture. */
export interface PopupPointerObservation {
  readonly pointerId: number
  readonly pointerType: PointerType
  readonly position: Readonly<Offset>
  readonly phase: 'move' | 'leave'
}

export interface Popup {
  /** @internal A global blocker paints in every window using that window's viewport. */
  readonly paintInAllWindows?: boolean
  /** Opt into PopupManager's choreographed micro-entrance fade & glide when opened. */
  readonly enablePopupEntranceMotion?: boolean
  /** @internal Stable overlay bounds including shadow. Omit for full invalidation. */
  entrancePaintBounds?(context: PopupContext): Rect | undefined
  /** @internal Release host subscriptions when removed, without invoking close again. */
  onPopupUnregistered?(): void
  cancelWheelScroll?(): void
  observePointer?(observation: PopupPointerObservation, context: PopupContext): void
  hitTest(point: Offset, context: PopupContext): boolean
  close(): void
  cursorAt?(position: Offset): string | undefined
  ownsCursor?(): boolean
  syncCursor?(context: PopupContext): boolean
  onPointerDown?(event: PointerEvent, context: PopupContext): void
  onPointerMove?(event: PointerEvent, context: PopupContext): void
  onPointerUp?(event: PointerEvent, context: PopupContext): void
  onPointerCancel?(event: PointerEvent, context: PopupContext): void
  onWheel?(event: WheelPointerEvent, context: PopupContext): boolean | void
  onOutsidePointerDown?(event: PointerEvent, context: PopupContext): boolean | void
  onEscape?(event: KeyboardEvent): boolean | void
  onKeyDown?(event: KeyboardEvent): boolean | void
  focusRoots?(context: PopupContext): readonly RenderObject[]
}

export interface PopupOpenOptions {
  anchorMode?: PopupAnchorMode
  anchorRoot?: RenderObject
  animateEntrance?: boolean
  closeExisting?: boolean
  closeOnTransient?: boolean
  interactionMode?: PopupInteractionMode
  interactive?: boolean
  owner?: object
  parent?: Popup
  persistent?: boolean
}

export type PopupPaintInvalidator = OverlayPaintInvalidator
export type PopupAnchorMode = 'stable' | 'dynamic'
export type PopupInteractionMode = 'passive' | 'nonmodal' | 'popup'
export type PopupContextProvider = (
  anchorRoot?: RenderObject,
  anchorMode?: PopupAnchorMode,
  popup?: Popup,
) => PopupContext

interface PopupStackEntry {
  anchorMode: PopupAnchorMode
  anchorRoot?: RenderObject
  popup: Popup
  closeOnTransient: boolean
  entranceAnim?: AnimationController
  interactionMode: PopupInteractionMode
  owner?: object
  parent?: Popup
  persistent: boolean
}

interface PopupHit {
  context: PopupContext
  entry: PopupStackEntry
  popup: Popup
}

const PENDING_POINTER_SEQUENCE_OWNER = Symbol('pending-pointer-sequence-owner')
const INVALIDATED_POPUP_HIT = Symbol('invalidated-popup-hit')

type PointerSequenceOwner =
  | PopupStackEntry
  | null
  | typeof PENDING_POINTER_SEQUENCE_OWNER

type PopupHitResult = PopupHit | null | typeof INVALIDATED_POPUP_HIT

const DEFAULT_POPUP_CONTEXT: PopupContext = {
  theme: ImGuiDarkTheme,
  viewport: { width: 9999, height: 9999, dpr: 1 },
  setCursor: () => {},
}

const MAX_ANCHORED_CLOSE_PASSES = 100

function prefersReducedMotion(): boolean {
  try {
    return typeof globalThis.matchMedia === 'function' &&
      globalThis.matchMedia('(prefers-reduced-motion: reduce)')?.matches === true
  } catch {
    return false
  }
}

export function resolvePopupEntranceDuration(theme: ResolvedTheme): number {
  if (theme.contrastMode === 'high') return 0
  if (prefersReducedMotion()) return 0
  const fastDuration = resolveThemeMotion(theme).fastDuration
  if (!Number.isFinite(fastDuration) || fastDuration <= 0) return 0
  return Math.min(100, Math.max(60, Math.round(fastDuration * 0.86)))
}

export function popupViewportRect(contextOrViewport: PopupContext | PopupViewport): Rect {
  const viewport = 'viewport' in contextOrViewport
    ? contextOrViewport.viewport
    : contextOrViewport
  return {
    x: viewport.x ?? 0,
    y: viewport.y ?? 0,
    width: viewport.width,
    height: viewport.height,
  }
}

export function isPointInsidePopupViewport(point: Offset, context: PopupContext): boolean {
  const viewport = popupViewportRect(context)
  return point.x >= viewport.x &&
    point.x <= viewport.x + viewport.width &&
    point.y >= viewport.y &&
    point.y <= viewport.y + viewport.height
}

export function clampRectToPopupViewport(
  rect: Rect,
  contextOrViewport: PopupContext | PopupViewport,
  inset = 0,
): Rect {
  const viewport = popupViewportRect(contextOrViewport)
  const minX = viewport.x + inset
  const minY = viewport.y + inset
  const maxX = Math.max(minX, viewport.x + viewport.width - inset - rect.width)
  const maxY = Math.max(minY, viewport.y + viewport.height - inset - rect.height)
  return {
    ...rect,
    x: Math.min(maxX, Math.max(minX, rect.x)),
    y: Math.min(maxY, Math.max(minY, rect.y)),
  }
}

export function clampXToPopupViewport(
  x: number,
  width: number,
  contextOrViewport: PopupContext | PopupViewport,
  inset = 0,
): number {
  const viewport = popupViewportRect(contextOrViewport)
  const minX = viewport.x + inset
  const maxX = Math.max(minX, viewport.x + viewport.width - inset - width)
  return Math.min(maxX, Math.max(minX, x))
}

export function clampYToPopupViewport(
  y: number,
  height: number,
  contextOrViewport: PopupContext | PopupViewport,
  inset = 0,
): number {
  const viewport = popupViewportRect(contextOrViewport)
  const minY = viewport.y + inset
  const maxY = Math.max(minY, viewport.y + viewport.height - inset - height)
  return Math.min(maxY, Math.max(minY, y))
}

export class PopupManager {
  private static _instance: PopupManager | null = null

  static get instance(): PopupManager {
    if (!PopupManager._instance) PopupManager._instance = new PopupManager()
    return PopupManager._instance
  }

  static disposeInstance(): void {
    PopupManager._instance?.dispose()
  }

  private readonly cursorInvalidators = new Set<() => void>()

  /** @internal Stack changes may expose another target without a pointer event or repaint. */
  onCursorInvalidated(callback: () => void): () => void {
    this.cursorInvalidators.add(callback)
    return () => { this.cursorInvalidators.delete(callback) }
  }

  private _stack: PopupStackEntry[] = []
  private _popupScope: FocusScope | null = null
  private _previousFocus: Focusable | null = null
  private _contextProvider?: PopupContextProvider
  private _anchorRootProvider?: () => RenderObject | null | undefined
  private _contextPopup?: Popup
  private _contextAnchorMode: PopupAnchorMode = 'stable'
  private _contextAnchorRoot?: RenderObject
  private readonly _pointerCaptures = new Map<PointerKey, PopupStackEntry>()
  private readonly _pointerSequenceOwners = new Map<PointerKey, PointerSequenceOwner>()
  private readonly _pointerSequenceGenerations = new Map<PointerKey, number>()
  private readonly _pointerHoverOwners = new Map<PointerKey, PopupStackEntry>()
  private readonly _terminatingPointers = new Set<PointerKey>()
  private readonly _observingPointers = new Set<PointerKey>()
  private _nextPointerSequenceGeneration = 0
  private _disposing = false
  private _disposed = false

  private constructor() {}

  setPaintInvalidator(invalidator?: PopupPaintInvalidator): void {
    OverlayInvalidator.instance.setPaintInvalidator(invalidator)
  }

  setContextProvider(provider?: PopupContextProvider): void {
    this._contextProvider = provider
  }

  setAnchorRootProvider(provider?: () => RenderObject | null | undefined): void {
    this._anchorRootProvider = provider
  }

  get context(): PopupContext {
    return this._context(this._contextPopup ?? this.current ?? undefined)
  }

  contextFor(popup: Popup): PopupContext {
    return this._context(popup)
  }

  withContextFor<T>(
    popup: Popup,
    action: () => T,
    anchorRoot: RenderObject | undefined = this._entry(popup)?.anchorRoot,
    anchorMode: PopupAnchorMode = this._entry(popup)?.anchorMode ?? 'stable',
  ): T {
    const previousPopup = this._contextPopup
    const previousAnchorMode = this._contextAnchorMode
    const previousAnchorRoot = this._contextAnchorRoot
    this._contextPopup = popup
    this._contextAnchorMode = anchorMode
    this._contextAnchorRoot = anchorRoot
    try {
      return action()
    } finally {
      this._contextPopup = previousPopup
      this._contextAnchorMode = previousAnchorMode
      this._contextAnchorRoot = previousAnchorRoot
    }
  }

  /** @internal A main-tree repaint may also affect anchored overlays. */
  requestDependentPaint(): void {
    if (!this._stack.length) return
    if (this._stack.length === 1 && this._stack[0]!.popup.entrancePaintBounds) {
      this.requestEntrancePaint(this._stack[0]!.popup, false)
    } else {
      this.requestPaint()
    }
  }

  /** @internal Only opt-in overlays with known stable geometry can use bounded damage. */
  requestEntrancePaint(popup: Popup, motionOnly: boolean, fallback?: () => void): void {
    const bounds = popup.entrancePaintBounds?.(this._context(popup))
    if (!bounds) return this.requestPaint(fallback)
    // Cover the entire snapped glide (up to 3.5 DIP) including the previous frame.
    OverlayInvalidator.instance.requestPaint(fallback, {
      x: bounds.x - 4, y: bounds.y - 4, width: bounds.width + 8, height: bounds.height + 8, motionOnly,
    })
  }

  requestPaint(fallback?: () => void): void {
    OverlayInvalidator.instance.requestPaint(fallback)
  }

  syncCurrentCursor(): void {
    if (this._disposed) return
    const popup = this.current
    if (
      !popup ||
      popup.ownsCursor?.() !== true ||
      typeof popup.syncCursor !== 'function'
    ) return
    const context = this._context(popup)
    this.withContextFor(
      popup,
      () => popup.syncCursor!(context),
    )
  }

  open(popup: Popup, options: PopupOpenOptions = {}): void {
    this._cancelWheel()
    if (this._disposed) return
    if (options.interactionMode !== undefined && options.interactive !== undefined) {
      throw new Error('Popup interactionMode and legacy interactive cannot be used together.')
    }
    const wasAlreadyOpen = this._entry(popup) !== undefined
    const hoverPointerKeys = [...this._pointerHoverOwners.entries()]
      .filter(([, entry]) => entry.popup === popup)
      .map(([key]) => key)
    this._removeBeforeReopen(popup)
    if (options.closeExisting) this._closeEntries(this._transientEntriesToClose())
    const parent = this._normalizeParent(options.parent)
    const parentEntry = parent ? this._entry(parent) : undefined
    const interactionMode = options.interactionMode ??
      (options.interactive === undefined ? 'popup' : options.interactive ? 'popup' : 'passive')
    const anchorMode = options.anchorMode ?? parentEntry?.anchorMode ?? 'stable'
    const contextAnchorRoot = this._contextPopup && anchorMode === 'stable'
      ? this._contextAnchorRoot
      : undefined
    const anchorRoot = options.anchorRoot ??
      parentEntry?.anchorRoot ??
      contextAnchorRoot ??
      (anchorMode === 'stable' ? this._anchorRootProvider?.() ?? undefined : undefined)
    let entranceAnim: AnimationController | undefined
    const shouldAnimate =
      (options.animateEntrance ?? !wasAlreadyOpen) &&
      popup.enablePopupEntranceMotion === true &&
      OverlayInvalidator.instance.hasPaintInvalidator
    if (shouldAnimate) {
      const popupCtx = this._contextProvider?.(anchorRoot, anchorMode, popup) ?? DEFAULT_POPUP_CONTEXT
      const duration = resolvePopupEntranceDuration(popupCtx.theme)
      if (duration > 0 && (popupCtx.animationClock || typeof globalThis.requestAnimationFrame === 'function')) {
        entranceAnim = new AnimationController({
          clock: popupCtx.animationClock,
          initialValue: 0,
          duration,
          curve: Curves.easeOutCubic,
        })
        entranceAnim.addListener(() => this.requestEntrancePaint(popup, true))
      }
    }
    const entry: PopupStackEntry = {
      anchorMode,
      anchorRoot,
      popup,
      closeOnTransient: options.closeOnTransient ?? interactionMode !== 'nonmodal',
      entranceAnim,
      interactionMode,
      owner: options.owner,
      parent,
      persistent: options.persistent ?? false,
    }
    this._insertEntry(entry)
    for (const key of hoverPointerKeys) this._pointerHoverOwners.set(key, entry)
    this._syncPopupScope()
    entranceAnim?.forward()
  }

  /** Change input policy without rebinding the popup to the currently active window. */
  updateInteractionMode(popup: Popup, mode: PopupInteractionMode, options: { closeOnTransient?: boolean } = {}): boolean {
    const entry = this._entry(popup)
    if (!entry || (entry.interactionMode === mode &&
      (options.closeOnTransient === undefined || options.closeOnTransient === entry.closeOnTransient))) return false
    entry.interactionMode = mode
    if (options.closeOnTransient !== undefined) entry.closeOnTransient = options.closeOnTransient
    this._syncPopupScope()
    this.requestPaint()
    return true
  }

  closeAll(): void {
    this._closeEntries([...this._stack])
  }

  closeTransient(root?: RenderObject): void {
    const entries = this._transientEntriesToClose()
    this._closeEntries(root ? entries.filter(entry => entry.anchorRoot === root) : entries)
  }

  handlePointerDown(event: PointerEvent): boolean {
    this._cancelWheel()
    const key = pointerKey(event)
    if (this._terminatingPointers.has(key)) {
      this._beginBlockedPointerSequence(key)
      return true
    }
    if (!isPrimaryPointerButton(event)) return this.blocksWindowInput
    if (this._stack.length === 0) return false
    const generation = ++this._nextPointerSequenceGeneration
    this._pointerCaptures.delete(key)
    this._pointerSequenceOwners.set(key, PENDING_POINTER_SEQUENCE_OWNER)
    this._pointerSequenceGenerations.set(key, generation)
    try {
      this._syncPopupFocusables()
      if (!this._isPointerSequenceCurrent(key, generation)) return true
      const hit = this._findTopmostHit(event.position)
      if (!this._isPointerSequenceCurrent(key, generation)) return true
      if (hit === INVALIDATED_POPUP_HIT) {
        this._pointerSequenceOwners.set(key, null)
        return true
      }
      if (hit) {
        this._pointerSequenceOwners.set(key, hit.entry)
        const liveIndex = this._stack.indexOf(hit.entry)
        if (liveIndex < 0) {
          this._pointerSequenceOwners.set(key, null)
          return true
        }
        const nonmodal = hit.entry.interactionMode === 'nonmodal'
        if (!nonmodal) this._closeInteractiveAbove(liveIndex, event)
        if (
          !this._isPointerSequenceCurrent(key, generation) ||
          !this._stack.includes(hit.entry) ||
          this._pointerSequenceOwners.get(key) !== hit.entry ||
          (!nonmodal && this._currentEntry() !== hit.entry)
        ) {
          if (this._isPointerSequenceCurrent(key, generation)) {
            this._pointerCaptures.delete(key)
            this._pointerSequenceOwners.set(key, null)
          }
          return true
        }
        const context = this._context(hit.popup)
        this.withContextFor(hit.popup, () => {
          hit.popup.onPointerDown?.(
            this._pointerEventForPopup(event, hit.entry, generation),
            context,
          )
        })
        return true
      }

      const popup = this._currentEntry()?.popup
      if (!popup) {
        this._clearPointerSequenceIfCurrent(key, generation)
        return false
      }
      const context = this._context(popup)
      if (!isPointInsidePopupViewport(event.position, context)) {
        this._clearPointerSequenceIfCurrent(key, generation)
        return false
      }
      this._pointerSequenceOwners.set(key, null)
      const consumed = this._handleOutsidePointerDown(event)
      if (!this._isPointerSequenceCurrent(key, generation)) return consumed
      if (!consumed) this._clearPointerSequenceIfCurrent(key, generation)
      return consumed
    } catch (error) {
      this._clearPointerSequenceIfCurrent(key, generation)
      throw error
    }
  }

  /** Observe coverage without focus changes, hit testing, pointer capture or consumption. */
  observePointer(event: PointerEvent): void {
    const key = pointerKey(event)
    if (this._disposed || this._observingPointers.has(key)) return
    this._observingPointers.add(key)
    try {
      for (const entry of [...this._stack]) {
        if (!entry.popup.observePointer || !this._stack.includes(entry)) continue
        const blocked = entry.interactionMode !== 'popup' && this._isBlockedByModalScope(entry)
        try {
          const context = this._context(entry.popup)
          if (!this._stack.includes(entry)) continue
          this.withContextFor(entry.popup, () => entry.popup.observePointer!({
            pointerId: event.pointerId,
            pointerType: event.pointerType ?? 'mouse',
            position: { ...event.position },
            phase: blocked || event.type === 'cancel' ? 'leave' : 'move',
          }, context))
        } catch (error) {
          this._reportPopupCallbackError('pointer observation', error)
        }
      }
    } finally {
      this._observingPointers.delete(key)
    }
  }

  handlePointerMove(event: PointerEvent, beforeHoverDispatch?: () => boolean): boolean {
    this.observePointer(event)
    const key = pointerKey(event)
    const generation = this._pointerSequenceGenerations.get(key)
    if (this._terminatingPointers.has(key)) return true
    if (this._hasPendingSequenceOwner(key)) return true
    if (this._hasClosedSequenceOwner(key)) return true
    const sequenceOwnerEntry =
      this._capturedEntry(key) ??
      this._sequenceOwnerEntry(key)
    if (sequenceOwnerEntry) {
      const sequenceOwner = sequenceOwnerEntry.popup
      const context = this._context(sequenceOwner)
      const ownedCursorBeforeMove = sequenceOwner.ownsCursor?.() === true
      this.withContextFor(sequenceOwner, () => {
        sequenceOwner.onPointerMove?.(
          this._pointerEventForPopup(event, sequenceOwnerEntry, generation),
          context,
        )
      })
      if (
        !ownedCursorBeforeMove &&
        sequenceOwner.ownsCursor?.() !== true
      ) {
        context.setCursor?.('default')
      }
      return true
    }
    let hit = this._findTopmostHit(event.position)
    if (hit === INVALIDATED_POPUP_HIT) return true
    let popupEntry = hit?.entry ?? this._currentEntry()
    if (beforeHoverDispatch && popupEntry && isPointInsidePopupViewport(event.position, hit?.context ?? this._context(popupEntry.popup))) {
      if (!beforeHoverDispatch() || this._pointerSequenceGenerations.get(key) !== generation) return true
      // Main pointerleave handlers can change the popup stack or its geometry.
      hit = this._findTopmostHit(event.position)
      if (hit === INVALIDATED_POPUP_HIT) return true
      popupEntry = hit?.entry ?? this._currentEntry()
    }
    const previousHoverOwner = this._pointerHoverOwners.get(key)
    if (previousHoverOwner && previousHoverOwner !== popupEntry) {
      this._pointerHoverOwners.delete(key)
      if (this._stack.includes(previousHoverOwner)) {
        this._dispatchPointerMove(previousHoverOwner, event, generation)
      }
    }
    if (!popupEntry) return false
    if (!this._stack.includes(popupEntry)) return false
    const context = hit?.context ?? this._context(popupEntry.popup)
    if (!isPointInsidePopupViewport(event.position, context)) return false
    this._dispatchPointerMove(popupEntry, event, generation, context)
    if (hit && this._stack.includes(popupEntry) && popupEntry.popup.onPointerMove) {
      this._pointerHoverOwners.set(key, popupEntry)
    } else {
      this._pointerHoverOwners.delete(key)
    }
    return true
  }

  handlePointerUp(event: PointerEvent): void {
    const key = pointerKey(event)
    const generation = this._pointerSequenceGenerations.get(key)
    if (this._terminatingPointers.has(key)) return
    if (this._hasPendingSequenceOwner(key)) {
      if (generation !== undefined) this._clearPointerSequenceIfCurrent(key, generation)
      return
    }
    if (this._hasClosedSequenceOwner(key)) {
      this._pointerCaptures.delete(key)
      this._pointerSequenceOwners.delete(key)
      this._pointerSequenceGenerations.delete(key)
      return
    }
    const sequenceOwnerEntry =
      this._capturedEntry(key) ??
      this._sequenceOwnerEntry(key)
    if (sequenceOwnerEntry) {
      const sequenceOwner = sequenceOwnerEntry.popup
      const context = this._context(sequenceOwner)
      this._terminatingPointers.add(key)
      try {
        this.withContextFor(sequenceOwner, () => {
          sequenceOwner.onPointerUp?.(
            this._pointerEventForPopup(event, sequenceOwnerEntry, generation),
            context,
          )
        })
      } finally {
        this._clearTerminalPointerSequenceIfCurrent(key, generation)
        this._terminatingPointers.delete(key)
      }
      return
    }
    const hit = this._findTopmostHit(event.position)
    if (hit === INVALIDATED_POPUP_HIT) {
      if (generation !== undefined) this._clearPointerSequenceIfCurrent(key, generation)
      return
    }
    const popup = hit?.popup ?? this._currentEntry()?.popup
    if (!popup) return
    const context = hit?.context ?? this._context(popup)
    if (!isPointInsidePopupViewport(event.position, context)) return
    const popupEntry = hit?.entry ?? this._entry(popup)
    if (!popupEntry) return
    this._terminatingPointers.add(key)
    try {
      this.withContextFor(popup, () => {
        popup.onPointerUp?.(
          this._pointerEventForPopup(event, popupEntry, generation),
          context,
        )
      })
    } finally {
      this._clearTerminalPointerSequenceIfCurrent(key, generation)
      this._terminatingPointers.delete(key)
    }
  }

  handlePointerCancel(event: PointerEvent): boolean {
    this.observePointer({ ...event, type: 'cancel' })
    const key = pointerKey(event)
    const generation = this._pointerSequenceGenerations.get(key)
    if (this._terminatingPointers.has(key)) return true
    if (this._hasPendingSequenceOwner(key)) {
      if (generation !== undefined) this._clearPointerSequenceIfCurrent(key, generation)
      return true
    }
    if (this._hasClosedSequenceOwner(key)) {
      this._pointerCaptures.delete(key)
      this._pointerSequenceOwners.delete(key)
      this._pointerSequenceGenerations.delete(key)
      return true
    }
    const hoverOwner = this._pointerHoverOwners.get(key)
    this._pointerHoverOwners.delete(key)
    const popupEntry =
      this._capturedEntry(key) ??
      this._sequenceOwnerEntry(key) ??
      (hoverOwner && this._stack.includes(hoverOwner) ? hoverOwner : null) ??
      this._currentEntry()
    if (!popupEntry) return false
    const popup = popupEntry.popup
    this._terminatingPointers.add(key)
    try {
      const context = this._context(popup)
      this.withContextFor(popup, () => {
        popup.onPointerCancel?.(
          this._pointerEventForPopup(event, popupEntry, generation),
          context,
        )
      })
    } finally {
      this._clearTerminalPointerSequenceIfCurrent(key, generation)
      this._terminatingPointers.delete(key)
    }
    return true
  }

  /** @internal Reuse the routed owner without another hit test or a second host write. */
  pointerCursor(event: PointerEvent): string | undefined {
    const key = pointerKey(event)
    const entry = this._capturedEntry(key) ?? this._sequenceOwnerEntry(key) ?? this._pointerHoverOwners.get(key)
    if (!entry) return undefined
    try {
      return this.readCursor(entry.popup, event.position)
    } catch (error) {
      reportFrameworkInternalError('cursor.popup', error)
      return 'default'
    }
  }

  /** Legacy owners write to a context. Capture their answer without writing the host twice. */
  private readCursor(popup: Popup, point: Offset, context?: PopupContext): string | undefined {
    const current = popup.cursorAt?.(point)
    if (current !== undefined || !popup.ownsCursor?.() || !popup.syncCursor) return current
    let value: string | undefined
    popup.syncCursor({ ...(context ?? this._context(popup)), setCursor: cursor => { value = cursor } })
    return value
  }

  /** @internal Read only the frontmost eligible popup in this window. */
  cursorAt(position: Offset): string | undefined {
    if (!this.hasOverlays) return undefined
    const hit = this._findTopmostHit(position)
    if (!hit) {
      const current = this._currentEntry()
      if (current && isPointInsidePopupViewport(position, this._context(current.popup))) return 'default'
      return this.blocksWindowInput ? 'default' : undefined
    }
    if (hit === INVALIDATED_POPUP_HIT) return 'default'
    return this.withContextFor(hit.popup, () => this.readCursor(hit.popup, position, hit.context) ?? 'default', hit.entry.anchorRoot)
  }

  isInteractiveAt(position: Offset): boolean {
    const hit = this._findTopmostHit(position)
    return hit !== null
  }

  private readonly _wheel = new WheelScroll()
  private _wheelPopup?: Popup
  private _childWheelGeneration = 0

  private _useWheelPopup(popup?: Popup): void {
    if (this._wheelPopup === popup) return
    this._cancelWheel()
    this._wheelPopup = popup
  }

  private _cancelWheel(): void {
    const popup = this._wheelPopup
    this._wheelPopup = undefined
    this._wheel.cancel()
    popup?.cancelWheelScroll?.()
  }

  /** Detached popup lists share gesture state and borrow the window clock. */
  scrollChild(popup: Popup, child: WheelTarget, event: WheelPointerEvent, context: PopupContext): boolean {
    if (!this._stack.some(entry => entry.popup === popup)) return this._wheel.route(child, event)
    this._useWheelPopup(popup)
    this._childWheelGeneration++
    const consumed = this._wheel.route(child, event, {
      animationClock: context.animationClock, theme: context.theme, hostHidden: context.hostHidden,
      isCurrent: () => this._wheelPopup === popup,
      invalidate: () => this.requestPaint(),
    })
    if (!consumed) this._wheel.cancel()
    return consumed
  }

  private _dispatchWheel(popup: Popup, event: WheelPointerEvent, context: PopupContext): boolean {
    this._useWheelPopup(popup)
    const generation = this._childWheelGeneration
    const consumed = this.withContextFor(popup, () => popup.onWheel!(event, context) !== false)
    // The pointer may have moved from the list to another part of this popup.
    if (generation === this._childWheelGeneration) this._wheel.cancel()
    return consumed
  }

  handleWheel(event: WheelPointerEvent): boolean {
    // A sequence owner from before loading must not receive the wheel first.
    if (this.blocksWindowInput) return true
    const key = pointerKey(event)
    if (this._terminatingPointers.has(key)) return true
    if (this._hasPendingSequenceOwner(key)) return true
    if (this._hasClosedSequenceOwner(key)) return true
    const sequenceOwnerEntry = this._sequenceOwnerEntry(key)
    const sequenceOwner = sequenceOwnerEntry?.popup
    if (sequenceOwner && typeof sequenceOwner.onWheel === 'function') {
      if (this._dispatchWheel(sequenceOwner, event, this._context(sequenceOwner))) return true
    }
    const hit = this._findTopmostHit(event.position)
    if (hit === INVALIDATED_POPUP_HIT) return true
    if (!hit || hit.popup === sequenceOwner || typeof hit.popup.onWheel !== 'function') {
      if (this._wheelPopup) this._cancelWheel()
      return false
    }
    return this._dispatchWheel(hit.popup, event, hit.context)
  }

  handleKeyDown(event: KeyboardEvent): boolean {
    this._cancelWheel()
    this._syncPopupFocusables()
    const popup = this.current
    if (!popup) return false
    if (event.key === 'Escape') return this.handleEscape(event)
    return this.withContextFor(popup, () => popup.onKeyDown?.(event) === true)
  }

  handleEscape(event: KeyboardEvent): boolean {
    const popup = this.current
    if (!popup) return false
    const result = this.withContextFor(popup, () => popup.onEscape?.(event))
    if (result === true) return true
    if (result === false) return false
    return this.closeTop()
  }

  dismiss(popup: Popup): void {
    const subtree = this._subtreeEntries(popup)
    if (subtree.length === 0) return
    this._removeEntries(subtree)
    for (const entry of [...subtree].reverse()) {
      if (entry.popup === popup) continue
      this._closePopupEntry(entry)
    }
    this._syncPopupScope()
  }

  closeOwnedBy(owner: object): boolean {
    return this.closeOwnedByAny(new Set([owner]))
  }

  /** @internal Closes one stack snapshot for a set of render-tree owners. */
  closeOwnedByAny(owners: ReadonlySet<object>): boolean {
    const roots = this._ownedRootsAny(owners)
    return this._closeRoots(roots)
  }

  bringToFront(popup: Popup): void {
    const root = this._rootEntry(popup)
    if (!root) return
    const subtree = this._subtreeEntries(root.popup)
    if (subtree.length === 0) return
    this._removeEntries(subtree, false)
    this._stack.push(...subtree)
    this._syncPopupScope()
  }

  closeTop(): boolean {
    const popup = this.current
    return popup ? this._closeRoots([popup]) : false
  }

  get current(): Popup | null {
    for (let i = this._stack.length - 1; i >= 0; i--) {
      const entry = this._stack[i]!
      if (entry.interactionMode === 'popup') return entry.popup
    }
    return null
  }

  get top(): Popup | null { return this._stack[this._stack.length - 1]?.popup ?? null }
  get hasOpen(): boolean { return this._stack.some(entry => entry.interactionMode === 'popup') }
  /** @internal Save the opener before blur dismisses a transient popup. */
  get focusRestoreTarget(): Focusable | null { return this._previousFocus }

  get blocksWindowInput(): boolean {
    return this._stack.some(entry => entry.popup.paintInAllWindows && entry.interactionMode === 'popup')
  }

  /** @internal */
  get blockedFocus(): Focusable | null {
    return this.blocksWindowInput ? this._previousFocus : null
  }

  /** @internal */
  set blockedFocus(next: Focusable | null) {
    if (this.blocksWindowInput) this._previousFocus = next
  }

  get hasOverlays(): boolean { return this._stack.length > 0 }
  get stack(): readonly Popup[] { return this._stack.map(entry => entry.popup) }

  hasOverlaysForRoot(root: RenderObject): boolean {
    return this._stack.some(entry => entry.popup.paintInAllWindows ||
      (entry.anchorRoot ?? this._anchorRootProvider?.()) === root)
  }

  paintLayer(context: PaintContext, layer: string, windowRoot?: RenderObject): void {
    for (const entry of [...this._stack]) {
      const shared = entry.popup.paintInAllWindows
      if (windowRoot && !shared && (entry.anchorRoot ?? this._anchorRootProvider?.()) !== windowRoot) continue
      const popup = entry.popup as Popup & { overlayLayer?: string; paint?(context: PaintContext): void }
      if ((popup.overlayLayer || 'overlay') !== layer || !popup.paint) continue
      const paint = () => this.withContextFor(popup, () => popup.paint!(context), shared ? windowRoot : entry.anchorRoot)
      const anim = entry.entranceAnim
      const t = anim ? anim.value : 1
      const ctx = (context as { ctx?: CanvasRenderingContext2D }).ctx
      const canTransform =
        t < 0.999 &&
        ctx !== undefined &&
        typeof ctx.save === 'function' &&
        typeof ctx.restore === 'function' &&
        typeof ctx.translate === 'function'
      if (canTransform) {
        const popupCtx = this._context(popup)
        if (resolvePopupEntranceDuration(popupCtx.theme) <= 0) {
          anim?.resetValue(1)
          paint()
          continue
        }
        const dpr = Math.max(1, popupCtx.viewport.dpr || 1)
        const alpha = 0.86 + 0.14 * t
        const rawSlide = -(1 - t) * (entry.parent ? 3 : 3.5)
        const snappedSlide = Math.round(rawSlide * dpr) / dpr
        const prevAlpha = typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1
        ctx.save()
        try {
          ctx.globalAlpha = Math.max(0, Math.min(1, prevAlpha * alpha))
          if (entry.parent) {
            ctx.translate(snappedSlide, 0)
          } else {
            ctx.translate(0, snappedSlide)
          }
          paint()
        } finally {
          ctx.restore()
        }
      } else {
        paint()
      }
    }
  }

  dispose(): void {
    if (this._disposed || this._disposing) return
    this._disposing = true
    let firstError: unknown
    const attempt = (callback: () => void): void => {
      try {
        callback()
      } catch (error) {
        firstError ??= error
      }
    }

    attempt(() => {
      OverlayInvalidator.instance.suppressPaint(() => {
        let passes = 0
        while (this._stack.length > 0 || this._popupScope) {
          if (passes >= MAX_ANCHORED_CLOSE_PASSES) {
            this._reportPopupCallbackError(
              'dispose',
              new Error('PopupManager stopped a reentrant popup disposal chain.'),
            )
            break
          }
          if (this._stack.length > 0) {
            try {
              this._drainPopupsForDispose()
            } catch (error) {
              firstError ??= error
            }
          }
          if (this._popupScope) {
            try {
              this._releasePopupScope()
            } catch (error) {
              firstError ??= error
            }
          }
          passes++
        }
      })
    })
    this._disposed = true
    for (const entry of this._stack) {
      entry.entranceAnim?.dispose()
      entry.entranceAnim = undefined
    }
    this.cursorInvalidators.clear()
    this._stack = []
    this._pointerCaptures.clear()
    this._pointerSequenceOwners.clear()
    this._pointerSequenceGenerations.clear()
    this._pointerHoverOwners.clear()
    this._terminatingPointers.clear()
    attempt(() => this._releasePopupScope())
    this._contextProvider = undefined
    this._anchorRootProvider = undefined
    attempt(() => OverlayInvalidator.instance.setPaintInvalidator(undefined))
    this._disposing = false
    if (PopupManager._instance === this) PopupManager._instance = null

    if (firstError !== undefined) throw firstError
  }

  private _drainPopupsForDispose(): void {
    let passes = 0
    while (this._stack.length > 0) {
      const entries = [...this._stack]
      this._removeEntries(entries)
      if (passes >= MAX_ANCHORED_CLOSE_PASSES) {
        this._reportPopupCallbackError(
          'dispose',
          new Error('PopupManager stopped a reentrant popup disposal chain.'),
        )
        return
      }
      for (const entry of [...entries].reverse()) {
        this._closePopupEntry(entry)
      }
      passes++
    }
  }

  private _context(popup?: Popup): PopupContext {
    const entry = popup ? this._entry(popup) : undefined
    const usesExecutionContext = popup === this._contextPopup
    const anchorRoot = usesExecutionContext
      ? this._contextAnchorRoot
      : entry?.anchorRoot
    const anchorMode = usesExecutionContext
      ? this._contextAnchorMode
      : entry?.anchorMode ?? 'stable'
    const root = anchorRoot
    return this._contextProvider?.(root, anchorMode, popup) ?? DEFAULT_POPUP_CONTEXT
  }

  private _normalizeParent(parent?: Popup): Popup | undefined {
    if (!parent) return undefined
    return this._entry(parent) ? parent : undefined
  }

  private _removeEntries(entries: PopupStackEntry[], releasePointerCaptures = true): void {
    const removedEntries = new Set(entries)
    this._stack = this._stack.filter(entry => !removedEntries.has(entry))
    if (!releasePointerCaptures) return
    for (const [key, entry] of this._pointerCaptures) {
      if (removedEntries.has(entry)) this._pointerCaptures.delete(key)
    }
    for (const [key, entry] of this._pointerSequenceOwners) {
      if (
        entry !== null &&
        entry !== PENDING_POINTER_SEQUENCE_OWNER &&
        removedEntries.has(entry)
      ) {
        this._pointerSequenceOwners.set(key, null)
      }
    }
    for (const [key, entry] of this._pointerHoverOwners) {
      if (removedEntries.has(entry)) this._pointerHoverOwners.delete(key)
    }
    for (const entry of entries) {
      entry.entranceAnim?.dispose()
      entry.entranceAnim = undefined
      if (this._wheelPopup === entry.popup) this._cancelWheel()
      try { entry.popup.onPopupUnregistered?.() }
      catch (error) { this._reportPopupCallbackError('unregister', error) }
    }
  }

  private _dispatchPointerMove(
    entry: PopupStackEntry,
    event: PointerEvent,
    generation: number | undefined,
    context: PopupContext = this._context(entry.popup),
  ): void {
    const popup = entry.popup
    const ownedCursorBeforeMove = popup.ownsCursor?.() === true
    this.withContextFor(popup, () => {
      popup.onPointerMove?.(
        this._pointerEventForPopup(event, entry, generation),
        context,
      )
    })
    if (!ownedCursorBeforeMove && popup.ownsCursor?.() !== true) {
      context.setCursor?.('default')
    }
  }

  private _capturedEntry(key: PointerKey): PopupStackEntry | null {
    const entry = this._pointerCaptures.get(key)
    if (!entry) return null
    if (this._stack.includes(entry)) return entry
    this._pointerCaptures.delete(key)
    return null
  }

  private _sequenceOwnerEntry(key: PointerKey): PopupStackEntry | null {
    const entry = this._pointerSequenceOwners.get(key)
    if (
      entry === undefined ||
      entry === null ||
      entry === PENDING_POINTER_SEQUENCE_OWNER
    ) {
      return null
    }
    if (this._stack.includes(entry)) return entry
    this._pointerSequenceOwners.set(key, null)
    return null
  }

  private _currentEntry(): PopupStackEntry | null {
    for (let i = this._stack.length - 1; i >= 0; i--) {
      const entry = this._stack[i]!
      if (entry.interactionMode === 'popup') return entry
    }
    return null
  }

  private _hasClosedSequenceOwner(key: PointerKey): boolean {
    return this._pointerSequenceOwners.has(key) &&
      this._pointerSequenceOwners.get(key) === null
  }

  private _hasPendingSequenceOwner(key: PointerKey): boolean {
    return this._pointerSequenceOwners.get(key) === PENDING_POINTER_SEQUENCE_OWNER
  }

  private _isPointerSequenceCurrent(key: PointerKey, generation: number): boolean {
    return this._pointerSequenceGenerations.get(key) === generation
  }

  private _clearPointerSequenceIfCurrent(key: PointerKey, generation: number): void {
    if (!this._isPointerSequenceCurrent(key, generation)) return
    this._pointerCaptures.delete(key)
    this._pointerSequenceOwners.delete(key)
    this._pointerSequenceGenerations.delete(key)
  }

  private _beginBlockedPointerSequence(key: PointerKey): void {
    const generation = ++this._nextPointerSequenceGeneration
    this._pointerCaptures.delete(key)
    this._pointerSequenceOwners.set(key, null)
    this._pointerSequenceGenerations.set(key, generation)
  }

  private _clearTerminalPointerSequenceIfCurrent(
    key: PointerKey,
    generation: number | undefined,
  ): void {
    if (generation !== undefined) {
      this._clearPointerSequenceIfCurrent(key, generation)
      return
    }
    if (this._pointerSequenceGenerations.has(key)) return
    this._pointerCaptures.delete(key)
    this._pointerSequenceOwners.delete(key)
  }

  get activeAnchorRoot(): RenderObject | null {
    const popup = this.current
    return popup ? this._entry(popup)?.anchorRoot ?? null : null
  }

  closeAnchoredTo(root: RenderObject): boolean {
    let closed = false
    let passes = 0
    const closedPopups = new Set<Popup>()
    while (true) {
      const entries = this._stack.filter(entry => entry.anchorRoot === root)
      if (entries.length === 0) return closed
      const entryPopups = new Set(entries.map(entry => entry.popup))
      const roots = entries
        .filter(entry => !entry.parent || !entryPopups.has(entry.parent))
        .map(entry => entry.popup)
      const closingEntries = this._entriesForRoots(roots)
      if (closingEntries.length === 0) return closed
      if (passes >= MAX_ANCHORED_CLOSE_PASSES) {
        this._removeEntries(closingEntries)
        this._syncPopupScope()
        this._reportPopupCallbackError(
          'anchored close',
          new Error('PopupManager stopped a reentrant anchored popup close chain.'),
        )
        return true
      }
      this._removeEntries(closingEntries)
      try {
        for (const entry of [...closingEntries].reverse()) {
          if (closedPopups.has(entry.popup)) continue
          closedPopups.add(entry.popup)
          this._closePopupEntry(entry)
        }
      } finally {
        this._syncPopupScope()
      }
      closed = true
      passes++
    }
  }

  private _pointerEventForPopup(
    event: PointerEvent,
    entry: PopupStackEntry,
    generation?: number,
  ): PointerEvent {
    const key = pointerKey(event)
    const isCurrentSequence = (): boolean =>
      generation !== undefined &&
      this._pointerSequenceGenerations.get(key) === generation
    return {
      ...event,
      setPointerCapture: () => {
        if (
          isCurrentSequence() &&
          !this._terminatingPointers.has(key) &&
          this._stack.includes(entry) &&
          this._pointerSequenceOwners.get(key) === entry
        ) {
          this._pointerCaptures.set(key, entry)
        }
      },
      releasePointerCapture: () => {
        if (isCurrentSequence() && this._pointerCaptures.get(key) === entry) {
          this._pointerCaptures.delete(key)
        }
      },
      hasPointerCapture: () =>
        isCurrentSequence() &&
        this._pointerCaptures.get(key) === entry,
    }
  }

  private _insertEntry(entry: PopupStackEntry): void {
    if (entry.persistent) {
      this._stack.push(entry)
      return
    }
    const persistentIndex = this._stack.findIndex(item => item.persistent)
    if (persistentIndex < 0) {
      this._stack.push(entry)
      return
    }
    this._stack.splice(persistentIndex, 0, entry)
  }

  private _entry(popup: Popup): PopupStackEntry | undefined {
    return this._stack.find(item => item.popup === popup)
  }

  private _rootEntry(popup: Popup): PopupStackEntry | undefined {
    let entry = this._entry(popup)
    while (entry?.parent) {
      const parent = this._entry(entry.parent)
      if (!parent) break
      entry = parent
    }
    return entry
  }

  private _isDescendantOf(entry: PopupStackEntry, ancestor: Popup): boolean {
    let current = entry.parent
    while (current) {
      if (current === ancestor) return true
      current = this._entry(current)?.parent
    }
    return false
  }

  private _subtreeEntries(root: Popup): PopupStackEntry[] {
    return this._stack.filter(entry => entry.popup === root || this._isDescendantOf(entry, root))
  }

  private _interactiveTip(entries: PopupStackEntry[]): PopupStackEntry | undefined {
    for (let i = entries.length - 1; i >= 0; i--) {
      const entry = entries[i]!
      if (entry.interactionMode === 'popup') return entry
    }
    return undefined
  }

  private _ownedRootsAny(owners: ReadonlySet<object>): Popup[] {
    if (owners.size === 0) return []
    const roots: Popup[] = []
    const seen = new Set<Popup>()
    for (const entry of this._stack) {
      if (!entry.owner || !owners.has(entry.owner)) continue
      let root = entry
      while (root.parent) {
        const parent = this._entry(root.parent)
        if (!parent || !parent.owner || !owners.has(parent.owner)) break
        root = parent
      }
      if (seen.has(root.popup)) continue
      seen.add(root.popup)
      roots.push(root.popup)
    }
    return roots
  }

  private _closeRoots(roots: Popup[]): boolean {
    if (roots.length === 0) return false
    const entries = this._entriesForRoots(roots)
    this._closeEntries(entries)
    return true
  }

  private _entriesForRoots(roots: Popup[]): PopupStackEntry[] {
    const popups = new Set<Popup>()
    for (const root of roots) {
      for (const entry of this._subtreeEntries(root)) popups.add(entry.popup)
    }
    return this._stack.filter(entry => popups.has(entry.popup))
  }

  private _transientEntriesToClose(): PopupStackEntry[] {
    return this._stack.filter(entry =>
      !entry.persistent && entry.closeOnTransient,
    )
  }

  private _closeEntries(entries: PopupStackEntry[]): void {
    if (entries.length === 0) return
    this._removeEntries(entries)
    try {
      for (const entry of [...entries].reverse()) this._closePopupEntry(entry)
    } finally {
      this._syncPopupScope()
    }
  }

  private _removeBeforeReopen(popup: Popup): void {
    const subtree = this._subtreeEntries(popup)
    if (subtree.length === 0) return
    this._removeEntries(subtree)
    for (const entry of [...subtree].reverse()) {
      if (entry.popup === popup) continue
      this._closePopupEntry(entry)
    }
  }

  private _isBlockedByModalScope(entry: PopupStackEntry): boolean {
    if (!FocusManager.instance.hasModalScope) return false
    if (entry.interactionMode !== 'nonmodal') return true
    // A field inside a modal may own candidates without moving its input focus.
    return !(entry.owner instanceof RenderObject && FocusManager.instance.allowsKeyboardBindingSource(entry.owner))
  }

  private _findTopmostHit(point: Offset): PopupHitResult {
    const stackSnapshot = [...this._stack]
    for (let i = stackSnapshot.length - 1; i >= 0; i--) {
      const entry = stackSnapshot[i]!
      if (entry.interactionMode === 'passive') continue
      if (entry.interactionMode === 'nonmodal' && this._isBlockedByModalScope(entry)) continue
      const context = this._context(entry.popup)
      if (!this._isStackSnapshotCurrent(stackSnapshot)) return INVALIDATED_POPUP_HIT
      const hit = this.withContextFor(
        entry.popup,
        () => entry.popup.hitTest(point, context),
        entry.anchorRoot,
      )
      if (!this._isStackSnapshotCurrent(stackSnapshot)) return INVALIDATED_POPUP_HIT
      if (hit) return { context, entry, popup: entry.popup }
    }
    return null
  }

  private _isStackSnapshotCurrent(snapshot: readonly PopupStackEntry[]): boolean {
    return snapshot.length === this._stack.length &&
      snapshot.every((entry, index) => this._stack[index] === entry)
  }

  private _closeInteractiveAbove(index: number, event: PointerEvent): void {
    const roots: Popup[] = []
    const seen = new Set<Popup>()
    for (let i = this._stack.length - 1; i > index; i--) {
      const entry = this._stack[i]!
      if (entry.interactionMode !== 'popup') continue
      let root = entry
      while (root.parent) {
        const parent = this._entry(root.parent)
        if (!parent || this._stack.indexOf(parent) <= index) break
        root = parent
      }
      if (seen.has(root.popup)) continue
      seen.add(root.popup)
      roots.push(root.popup)
    }
    for (const root of roots) this._closeSubtreeForOutside(root, event)
  }

  private _handleOutsidePointerDown(event: PointerEvent): boolean {
    const popup = this._currentEntry()?.popup
    if (!popup) return false
    const root = this._rootEntry(popup)?.popup ?? popup
    return this._closeSubtreeForOutside(root, event)
  }

  private _closeSubtreeForOutside(root: Popup, event: PointerEvent): boolean {
    const subtree = this._subtreeEntries(root)
    if (subtree.length === 0) return false
    const tip = this._interactiveTip(subtree)
    const tipContext = tip ? this._context(tip.popup) : undefined
    const reverse = [...subtree].reverse()
    this._removeEntries(subtree)

    const aboveTip: PopupStackEntry[] = []
    const belowTip: PopupStackEntry[] = []
    let pastTip = tip === undefined
    for (const entry of reverse) {
      if (tip && entry.popup === tip.popup) {
        pastTip = true
        continue
      }
      if (!pastTip) aboveTip.push(entry)
      else belowTip.push(entry)
    }

    let consumed = false
    try {
      for (const entry of aboveTip) this._closePopupEntry(entry)
      consumed = tip && tipContext
        ? this._closeForOutsidePointerDown(tip, event, tipContext)
        : false
      for (const entry of belowTip) this._closePopupEntry(entry)
    } finally {
      this._syncPopupScope()
    }
    return consumed
  }

  private _closeForOutsidePointerDown(
    entry: PopupStackEntry,
    event: PointerEvent,
    context: PopupContext,
  ): boolean {
    let result: boolean | void = undefined
    try {
      result = this.withContextFor(
        entry.popup,
        () => entry.popup.onOutsidePointerDown?.(event, context),
        entry.anchorRoot,
        entry.anchorMode,
      )
    } catch (error) {
      this._reportPopupCallbackError('outside pointer down', error)
    }
    if (result === true) return true
    this._closePopupEntry(entry)
    return false
  }

  private _closePopupEntry(entry: PopupStackEntry): void {
    try {
      this.withContextFor(
        entry.popup,
        () => entry.popup.close(),
        entry.anchorRoot,
        entry.anchorMode,
      )
    } catch (error) {
      this._reportPopupCallbackError('close', error)
    }
  }

  private _reportPopupCallbackError(role: string, error: unknown): void {
    console.error(`PopupManager popup ${role} callback failed.`, error)
  }

  private _syncPopupScope(): void {
    for (const invalidate of this.cursorInvalidators) invalidate()
    if (this.hasOpen) {
      const first = !this._popupScope
      if (!this._popupScope) {
        this._popupScope = new FocusScope(FocusScopeType.Popup, event => this.handleKeyDown(event))
        this._previousFocus = FocusManager.instance.pushScope(this._popupScope)
      }
      // Install the barrier before blur or cancellation calls back into the app.
      const scope = this._popupScope
      const blocked = this.blocksWindowInput
      const changed = scope.blocksBackgroundFocus !== blocked
      scope.blocksBackgroundFocus = blocked
      if (changed && blocked) FocusManager.instance.input.enterBlock()
      if (changed && !blocked) FocusManager.instance.input.invalidate('unblock')
      if (this._popupScope !== scope) return
      if (first) FocusManager.instance.clearFocus()
      this._syncPopupFocusables()
    } else {
      this._releasePopupScope()
    }
  }

  private _syncPopupFocusables(): void {
    if (!this._popupScope) return
    const roots = this._popupScope.blocksBackgroundFocus ? [] : this._popupFocusRoots()
    this._popupScope.setFocusRoots(roots)
    this._popupScope.setFocusables(FocusManager.instance.focusablesWithinRoots(roots))
  }

  private _popupFocusRoots(): RenderObject[] {
    const roots: RenderObject[] = []
    for (const entry of this._stack) {
      if (entry.interactionMode !== 'popup') continue
      const context = this._context(entry.popup)
      const popupRoots = this.withContextFor(
        entry.popup,
        () => entry.popup.focusRoots?.(context) ?? [],
        entry.anchorRoot,
      )
      for (const root of popupRoots) roots.push(root)
    }
    return roots
  }

  private _releasePopupScope(): void {
    if (!this._popupScope) return
    const popupScope = this._popupScope
    if (popupScope.blocksBackgroundFocus) FocusManager.instance.input.invalidate('unblock')
    const previousFocus = this._previousFocus
    this._popupScope = null
    this._previousFocus = null
    FocusManager.instance.popScope(previousFocus, popupScope)
  }
}
