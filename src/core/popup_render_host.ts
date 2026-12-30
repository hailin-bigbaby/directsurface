import { CursorController } from './mouse_cursor'
import { WheelScroll } from '../gestures/wheel_scroll'
import { dispatchPointerListeners, pointerWindowPath, pointerActivationEntry } from '../gestures/pointer_event_listeners'
import type { AnimationClock } from '../animation/animation_clock'
import { popupViewportRect, type PopupContext } from './popup_manager'
import type { Offset, Rect, RenderObject } from './render_object'
import { PipelineOwner } from './render_object'
import {
  HitTestResult,
  sameHitTestEntryIdentity,
  type HitTestEntry,
  type PointerEvent,
  type WheelPointerEvent,
} from '../gestures/hit_test'
import {
  PointerDispatchSessions,
  type PointerDispatchDebugSnapshot,
  type PointerDispatchSession,
  type PointerSequenceToken,
} from '../gestures/pointer_dispatch_session'
import { PointerPathDispatcher } from '../gestures/pointer_path_dispatcher'
import { ActivationSequencer } from '../gestures/activation_sequencer'
import {
  pointerKey,
  type PointerIdentitySource,
  type PointerKey,
  type PointerType,
} from '../gestures/pointer_identity'
import { OverlayInvalidator } from './overlay_invalidator'
import type { PaintContext } from '../rendering/paint_context'
import type { ResolvedTheme } from '../theme/theme'

// Routes low-level pointer events into a popup-owned render subtree that is not mounted under the main scene roots.
export class PopupRenderHost {
  private static readonly ACTIVATION_PRESS_SLOP = 6

  private _root: RenderObject | null
  private readonly _wheel = new WheelScroll()
  private readonly _owner: PipelineOwner
  private readonly _sessions = new PointerDispatchSessions()
  private readonly _pointerDispatcher = new PointerPathDispatcher(this._sessions)
  private readonly _activationSequencer = new ActivationSequencer()
  private readonly _terminatingPointers = new Set<PointerKey>()
  private readonly _hoverDispatchPointers = new Set<PointerKey>()
  private readonly _cursors: CursorController
  private _lifecycleEpoch = 0
  private _resetting = false
  private _disposed = false
  private _animationClock?: AnimationClock
  private _animationViewport?: Rect

  constructor(
    root?: RenderObject | null,
    setCursor?: (cursor: string) => void,
    requestPaint?: () => void,
  ) {
    this._cursors = new CursorController(value => setCursor?.(value), point => this._hitTest(point))
    const host = this
    const invalidate = requestPaint ?? (() => OverlayInvalidator.instance.requestPaint())
    this._owner = new PipelineOwner({
      get animationClock() { return host._animationClock },
      getAnimationViewport: () => host._animationViewport,
      onNeedLayout: () => {
        this._cursors.geometryChanged()
        invalidate()
      },
      onNeedPaint: invalidate,
      cursorController: this._cursors,
    })
    this._root = root ?? null
    this._root?.attach(this._owner)
  }

  cursorAt(position: Offset, path: HitTestResult): string | undefined {
    return this._cursors.preview(position, path)
  }

  get root(): RenderObject | null {
    return this._root
  }

  get hasActivePointerInteraction(): boolean {
    if (this._terminatingPointers.size > 0) return true
    return this._sessions.pointerIdentities().some(pointer =>
      this._sessions.hasActiveSequence(pointer) ||
      this._sessions.isTerminating(pointer) ||
      this._sessions.getCapture(pointer) !== undefined,
    )
  }

  setRoot(root: RenderObject | null): void {
    if (this._disposed) return
    if (this._root === root) return
    this.reset()
    this._root?.detach()
    this._root = root
    this._root?.attach(this._owner)
  }

  setTheme(theme: ResolvedTheme): void {
    this._owner.setTheme(theme)
  }

  setContext(context: PopupContext): void {
    if (this._disposed) return
    this._animationViewport = popupViewportRect(context)
    this.setTheme(context.theme)
    this._setAnimationClock(context.animationClock)
  }

  suspendAnimations(): void {
    this._setAnimationClock(undefined)
  }

  private _setAnimationClock(clock: AnimationClock | undefined): void {
    if (this._animationClock === clock) return
    this._wheel.cancel()
    this._animationClock = clock
    // Rebind animations in place: detaching would also close owned popups and reset input.
    this._root?.attach(this._owner)
  }

  handlePointerDown(event: PointerEvent): boolean {
    return this._cursors.dispatch(event, () => this._routeDown(event))
  }

  private _routeDown(event: PointerEvent): boolean {
    this._wheel.cancel()
    const key = pointerKey(event)
    if (this._terminatingPointers.has(key)) return true
    if (this._sessions.hasActiveSequence(event)) {
      const stalePosition = this._sessions.get(event)?.lastPosition ?? event.position
      this.handlePointerCancel({
        ...event,
        position: stalePosition,
        type: 'cancel',
        buttons: 0,
      })
    }
    this._sessions.rememberPointerEvent(event)
    this._sessions.beginActivationCandidate(
      event,
      event.position,
      event.clickCount,
    )
    const sequenceToken: PointerSequenceToken | undefined =
      this._sessions.sequenceToken(event)
    try {
      const captured = this._sessions.getCapture(event, sequenceToken)
      if (captured) {
        this._activationSequencer.cancel(event)
        this._sessions.setRoute(event, 'popup')
        this._pointerDispatcher.dispatchToCapturedTarget(captured, event)
        return true
      }

      const result = this._hitTest(event.position)
      this._cursors.hit(result)
      if (!this._sessions.isTokenCurrent(sequenceToken)) return true
      if (result.isEmpty) {
        this._activationSequencer.cancel(event)
        this._pointerDispatcher.clearPointerReferences(event)
        this._sessions.endSequence(event)
        return false
      }

      this._sessions.setRoute(event, 'popup')
      this._sessions.setActivePath(event, result)
      this._breakActivationSequenceForNewPress(event, result)
      this._pointerDispatcher.dispatchToPath(result, event)
      if (this._sessions.isTokenCurrent(sequenceToken)) {
        this._sessions.gestureArena.close(event)
      }
      return true
    } catch (error) {
      if (this._sessions.isTokenCurrent(sequenceToken)) {
        try {
          this._activationSequencer.cancel(event)
        } catch {
          // The original dispatch failure remains authoritative.
        }
        try {
          this._pointerDispatcher.clearPointerReferences(event)
        } catch {
          // Continue sequence cleanup even if auxiliary reference cleanup fails.
        }
        try {
          this._sessions.endSequence(event)
        } catch {
          // The original dispatch failure remains authoritative.
        }
      }
      throw error
    }
  }

  paint(context: PaintContext): void {
    this._cursors.afterLayout()
    this._owner.clearLayoutRequests()
    this._owner.paintWithRequestTracking(() => {
      this._root?.paint(context, this._root.offset)
      this._owner.replayTransientPaint(context)
    })
  }

  handlePointerMove(event: PointerEvent): boolean {
    return this._cursors.dispatch(event, () => this._routeMove(event))
  }

  private _routeMove(event: PointerEvent): boolean {
    const key = pointerKey(event)
    if (this._terminatingPointers.has(key) || this._sessions.isTerminating(event)) return true
    this._sessions.rememberPointerEvent(event)
    const captured = this._sessions.getCapture(event)
    if (captured) {
      this._sessions.setRoute(event, 'popup')
      this._pointerDispatcher.dispatchToCapturedTarget(captured, event)
      return true
    }

    const activePath = this._sessions.getActivePath(event)
    if (activePath && !activePath.isEmpty) {
      this._pointerDispatcher.dispatchToPath(activePath, event)
      return true
    }

    const result = this._hitTest(event.position)
    this._cursors.hit(result)
    const hoverChanged = this._syncHoveredTargets(event, event.position, result)
    if (result.isEmpty) return hoverChanged

    this._pointerDispatcher.dispatchToPath(result, event)
    return true
  }

  handlePointerUp(event: PointerEvent): boolean {
    return this._cursors.dispatch(event, () => this._routeUp(event))
  }

  private _routeUp(event: PointerEvent): boolean {
    const key = pointerKey(event)
    if (this._terminatingPointers.has(key) || this._sessions.isTerminating(event)) return true
    this._sessions.rememberPointerEvent(event)
    const termination = this._sessions.beginTermination(event, 'up')
    if (!termination) {
      let failure: unknown
      try {
        this._activationSequencer.cancel(event)
      } catch (error) {
        failure = error
      }
      try {
        this._pointerDispatcher.clearPointerReferences(event)
      } catch (error) {
        failure ??= error
      }
      try {
        this._sessions.endSequence(event)
      } catch (error) {
        failure ??= error
      }
      if (failure !== undefined) throw failure
      return false
    }

    const sequenceToken = this._sessions.sequenceToken(event)
    const activePath = termination.activePath
    const captured = termination.capturedTarget
    const lifecycleEpoch = this._lifecycleEpoch
    this._terminatingPointers.add(key)
    let failure: unknown
    let failed = false
    try {
      const releasePath = this._hitTest(event.position)
      this._cursors.rememberRelease(releasePath)
      if (
        lifecycleEpoch !== this._lifecycleEpoch ||
        !this._sessions.isTokenCurrent(sequenceToken, true)
      ) {
        this._activationSequencer.cancel(event)
      } else if (captured) {
        this._pointerDispatcher.dispatchToCapturedTarget(captured, event)
      } else if (activePath) {
        this._pointerDispatcher.dispatchToPath(activePath, event)
      }
      if (
        lifecycleEpoch === this._lifecycleEpoch &&
        this._sessions.isTokenCurrent(sequenceToken, true)
      ) {
        this._completePointerActivation(
          event,
          termination.session,
          activePath,
          releasePath,
        )
      } else {
        this._activationSequencer.cancel(event)
      }
    } catch (error) {
      this._activationSequencer.cancel(event)
      failure = error
      failed = true
    } finally {
      try {
        this._pointerDispatcher.clearPointerReferences(event)
      } catch (error) {
        if (!failed) {
          failure = error
          failed = true
        }
      }
      try {
        this._sessions.finishTermination(termination)
      } catch (error) {
        if (!failed) {
          failure = error
          failed = true
        }
      }
      this._terminatingPointers.delete(key)
    }
    if (failed) throw failure
    return true
  }

  handlePointerCancel(event: PointerEvent): boolean {
    return this._cursors.dispatch(event, () => this._routeCancel(event))
  }

  private _routeCancel(event: PointerEvent): boolean {
    const key = pointerKey(event)
    if (this._terminatingPointers.has(key) || this._sessions.isTerminating(event)) return true
    this._sessions.rememberPointerEvent(event)
    this._activationSequencer.cancel(event)
    const termination = this._sessions.beginTermination(event, 'cancel')
    const captured = termination?.capturedTarget
    const activePath = termination?.activePath
    const hadHovered =
      ((termination?.session ?? this._sessions.get(event))?.hoverTargets.length ?? 0) > 0
    const handled = !!captured || (!!activePath && !activePath.isEmpty) || hadHovered

    if (!termination) {
      let failure: unknown
      try {
        if (hadHovered) this._clearHoveredTargets(event, event.position)
      } catch (error) {
        failure = error
      }
      try {
        this._pointerDispatcher.clearPointerReferences(event)
      } catch (error) {
        failure ??= error
      }
      try {
        this._sessions.endSequence(event)
      } catch (error) {
        failure ??= error
      }
      if (failure !== undefined) throw failure
      return false
    }

    this._terminatingPointers.add(key)
    let failure: unknown
    let failed = false
    try {
      if (captured) {
        this._pointerDispatcher.dispatchToCapturedTarget(captured, event)
      } else if (activePath && !activePath.isEmpty) {
        this._pointerDispatcher.dispatchToPath(activePath, event)
      }
    } catch (error) {
      failure = error
      failed = true
    }
    try {
      this._clearHoveredTargets(event, event.position)
    } catch (error) {
      if (!failed) {
        failure = error
        failed = true
      }
    }
    try {
      this._pointerDispatcher.clearPointerReferences(event)
    } catch (error) {
      if (!failed) {
        failure = error
        failed = true
      }
    }
    try {
      this._sessions.finishTermination(termination)
    } catch (error) {
      if (!failed) {
        failure = error
        failed = true
      }
    }
    this._terminatingPointers.delete(key)
    if (failed) throw failure
    return true
  }

  handlePointerLeave(event: PointerEvent): boolean {
    if (event.pointerType !== 'touch' && !this.hasActivePointerInteraction) this._cursors.reset()
    const key = pointerKey(event)
    if (
      this._terminatingPointers.has(key) ||
      this._hoverDispatchPointers.has(key)
    ) {
      return true
    }
    this._sessions.rememberPointerEvent(event)
    const hadHovered = (this._sessions.get(event)?.hoverTargets.length ?? 0) > 0
    this._clearHoveredTargets(event, event.position)
    return hadHovered
  }

  cancelWheelScroll(): void { this._wheel.cancel() }

  handleWheel(event: WheelPointerEvent): boolean {
    const key = pointerKey(event)
    if (this._terminatingPointers.has(key) || this._sessions.isTerminating(event)) return true
    this._sessions.rememberPosition(event, event.position)
    this._sessions.preventActivation(event)
    this._activationSequencer.cancel(event)
    const result = pointerWindowPath(this._hitTest(event.position))
    const epoch = this._lifecycleEpoch
    const observed = dispatchPointerListeners(result, 'wheel', event, { isCurrent: () => this._lifecycleEpoch === epoch })
    if (observed.defaultPrevented || observed.invalidated) {
      this._wheel.cancel()
      return true
    }
    for (let i = result.path.length - 1; i >= 0; i--) {
      const target = result.path[i]!.target
      if (this._wheel.route(target, event)) return true
      if (this._lifecycleEpoch !== epoch) return true
    }
    this._wheel.cancel()
    return false
  }

  reset(): void {
    this._wheel.cancel()
    this._lifecycleEpoch += 1
    if (this._resetting) return
    this._resetting = true
    const pointerIdentities = this._sessions.pointerIdentities()
    let failure: unknown
    let failed = false
    try {
      for (const identity of pointerIdentities) {
        const key = pointerKey(identity)
        if (
          this._terminatingPointers.has(key) ||
          this._hoverDispatchPointers.has(key)
        ) {
          continue
        }
        const event: PointerEvent = {
          pointerId: identity.pointerId,
          pointerType: identity.pointerType,
          position: this._sessions.get(identity)?.lastPosition ?? { x: 0, y: 0 },
          type: 'cancel',
        }
        try {
          if (this._sessions.hasActiveSequence(identity)) this.handlePointerCancel(event)
          else this.handlePointerLeave({ ...event, type: 'move' })
        } catch (error) {
          if (!failed) {
            failure = error
            failed = true
          }
        }
      }
    } finally {
      try {
        this._sessions.clear()
      } catch (error) {
        if (!failed) {
          failure = error
          failed = true
        }
      }
      try {
        this._activationSequencer.reset()
      } catch (error) {
        if (!failed) {
          failure = error
          failed = true
        }
      }
      try {
        this._cursors.reset()
      } catch (error) {
        if (!failed) {
          failure = error
          failed = true
        }
      } finally {
        this._resetting = false
      }
    }
    if (failed) throw failure
  }

  getDebugSnapshot(
    pointerId = 0,
    pointerType: PointerType = 'mouse',
  ): PointerDispatchDebugSnapshot {
    return this._sessions.debugSnapshot(pointerId, pointerType)
  }

  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    try {
      this.reset()
    } finally {
      this._root?.detach()
      this._root = null
    }
  }

  private _hitTest(position: Offset): HitTestResult {
    const result = new HitTestResult()
    this._root?.hitTestPath(position, result)
    return result
  }

  private _breakActivationSequenceForNewPress(
    pointer: PointerIdentitySource,
    path: HitTestResult,
  ): void {
    const next = this._activationEntry(path)
    const previous = this._activationSequencer.getLastActivation(pointer)
    if (
      previous &&
      (
        !next ||
        previous.scope.kind !== 'popup' ||
        previous.scope.target !== this ||
        previous.hit.target !== next.target ||
        !Object.is(previous.hit.key, next.key)
      )
    ) {
      this._activationSequencer.cancel(pointer)
    }
  }

  private _completePointerActivation(
    event: PointerEvent,
    session: PointerDispatchSession | undefined,
    downPath: HitTestResult | undefined,
    releasePath: HitTestResult,
  ): void {
    const downEntry = downPath ? this._activationEntry(downPath) : undefined
    const releaseEntry = this._activationEntry(releasePath)
    const clickSlopSquared = PopupRenderHost.ACTIVATION_PRESS_SLOP *
      PopupRenderHost.ACTIVATION_PRESS_SLOP
    if (
      !session ||
      session.routeScope !== 'popup' ||
      session.activationPrevented ||
      !session.activationDownPosition ||
      session.activationMaxDistanceSquared > clickSlopSquared ||
      !downPath ||
      !downEntry ||
      !sameHitTestEntryIdentity(downEntry, releaseEntry)
    ) {
      this._activationSequencer.cancel(event)
      return
    }

    const pointerType = event.pointerType ?? 'mouse'
    const button = event.button ?? 0
    const result = this._activationSequencer.recordActivation({
      pointerId: event.pointerId,
      pointerType,
      button,
      scope: { kind: 'popup', target: this },
      hit: { target: downEntry.target as object, key: downEntry.key },
      position: event.position,
      timestamp: event.timeStamp ?? this._now(),
      nativeClickCountHint: session.activationNativeClickCountHint,
    })

    this._pointerDispatcher.dispatchActivationToPath(downPath, downEntry, {
      type: 'activate',
      pointerId: event.pointerId,
      pointerType,
      button,
      clickCount: result.clickCount,
      position: { ...event.position },
      downPosition: { ...session.activationDownPosition },
      timeStamp: event.timeStamp ?? this._now(),
      ctrlKey: event.ctrlKey,
      shiftKey: event.shiftKey,
      metaKey: event.metaKey,
      altKey: event.altKey,
    })
  }

  private _activationEntry(path: HitTestResult): HitTestEntry | undefined {
    return pointerActivationEntry(path)
  }

  private _now(): number {
    return typeof performance !== 'undefined' ? performance.now() : Date.now()
  }

  private _syncHoveredTargets(
    pointer: PointerIdentitySource,
    position: Offset,
    result: HitTestResult,
  ): boolean {
    const key = pointerKey(pointer)
    if (this._hoverDispatchPointers.has(key)) return false
    this._hoverDispatchPointers.add(key)
    try {
      return this._sessions.syncHoverEntries(
        pointer,
        pointerWindowPath(result).interactiveEntries(),
        position,
        (target, event) => this._pointerDispatcher.dispatchHover(target, event, 'pointerleave'),
        (target, event) => this._pointerDispatcher.dispatchHover(target, event, 'pointerenter'),
        this,
      )
    } finally {
      this._hoverDispatchPointers.delete(key)
    }
  }

  private _clearHoveredTargets(pointer: PointerIdentitySource, position: Offset): void {
    const key = pointerKey(pointer)
    if (this._hoverDispatchPointers.has(key)) return
    this._hoverDispatchPointers.add(key)
    try {
      this._sessions.clearHover(pointer, position, (target, event) => {
        this._pointerDispatcher.dispatchHover(target, event, 'pointerleave')
      })
    } finally {
      this._hoverDispatchPointers.delete(key)
    }
  }

}
