// FocusManager: 全局焦点管理器
// 统一管理可聚焦控件的焦点状态，支持 Tab/Shift+Tab 键盘导航
// 通过 FocusScope 支持普通焦点、模态陷阱、弹出层临时焦点
// keydown 事件通过 FocusScope 栈分发，替代全局优先级注册

import { InputCoordinator } from './input_coordinator'
import { DisposableBag, runCleanupSteps, type DisposeFn } from './disposable'
import { dispatchKeyboardEvent, isImeCompositionKey } from './keyboard_event'
import { RenderObject } from './render_object'
import { ClipboardController, isCopyShortcut, isCopyableSelection } from './clipboard'

export interface Focusable {
  /** @internal Set false when focus visuals never depend on input modality. */
  readonly repaintOnInputModalityChange?: boolean
  /** Composite editors can keep the pointer target stationary while taking focus. */
  readonly revealOnPointerFocus?: boolean
  focusIn(): void
  focusOut(): void
  readonly isFocused: boolean
  shouldIgnoreKeyDown?(event: KeyboardEvent): boolean
  onKeyDown?(event: KeyboardEvent): boolean | void
}

export type FocusInputModality = 'keyboard' | 'pointer'

export interface FocusTransitionRequest {
  from: Focusable | null
  to: Focusable | null
  reason: 'focus' | 'pointer' | 'blur' | 'forced'
  position?: { x: number; y: number }
}

export type FocusTransitionGuard = (request: FocusTransitionRequest) => boolean

const focusNavigationKeys = new Set([
  'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown', 'Enter', ' ', 'Escape',
])
const modifierKeys = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'])

export interface AuxiliaryFocusRootRegistration {
  updateOrder(order: number): void
  dispose(options?: { restoreFocus?: boolean }): void
}

function isFocusable(value: unknown): value is Focusable {
  const candidate = value as Partial<Focusable> | null
  return !!candidate &&
    typeof candidate.focusIn === 'function' &&
    typeof candidate.focusOut === 'function' &&
    typeof candidate.isFocused === 'boolean'
}

export enum FocusScopeType {
  Normal = 'normal',
  Modal = 'modal',
  Popup = 'popup',
}

export class FocusScope {
  readonly type: FocusScopeType
  /** @internal An application-wide blocker must also reject programmatic focus. */
  blocksBackgroundFocus = false
  private _focusables: Focusable[] = []
  private _focusRoots: RenderObject[] = []
  private _current: Focusable | null = null
  private _focusGeneration = 0
  /** @internal */
  get focusRevision(): number { return this._focusGeneration }
  private readonly _onKeyDown?: (event: KeyboardEvent) => boolean | void

  constructor(type: FocusScopeType, onKeyDown?: (event: KeyboardEvent) => boolean | void) {
    this.type = type
    this._onKeyDown = onKeyDown
  }

  add(focusable: Focusable): void {
    if (!this._focusables.includes(focusable)) {
      this._focusables.push(focusable)
    }
  }

  remove(focusable: Focusable): void {
    const idx = this._focusables.indexOf(focusable)
    if (idx >= 0) {
      if (this._current === focusable) {
        this._focusGeneration++
        this._current = null
      }
      this._focusables.splice(idx, 1)
    }
  }

  setFocusables(focusables: readonly Focusable[]): void {
    this._focusables = [...focusables]
    const current = this._current
    if (!current || this._focusables.includes(current)) return
    this._focusGeneration++
    this._current = null
    current.focusOut()
  }

  setFocusRoots(roots: readonly RenderObject[]): void {
    this._focusRoots = [...roots]
  }

  contains(focusable: Focusable): boolean {
    return this._focusables.includes(focusable)
  }

  setFocus(widget: Focusable): void {
    if (!this._focusables.includes(widget)) return
    if (this._current === widget && widget.isFocused) return
    const generation = ++this._focusGeneration
    if (this._current === widget) {
      try {
        widget.focusIn()
      } catch (error) {
        if (this._focusGeneration === generation && this._current === widget) {
          this._current = null
          this._focusGeneration++
        }
        throw error
      }
      return
    }
    const previous = this._current
    this._current = null
    let failed = false
    let firstError: unknown
    if (previous) {
      try {
        previous.focusOut()
      } catch (error) {
        failed = true
        firstError = error
      }
      if (
        this._focusGeneration !== generation ||
        this._current !== null ||
        !this._focusables.includes(widget)
      ) {
        if (failed) throw firstError
        return
      }
    }
    this._current = widget
    try {
      widget.focusIn()
    } catch (error) {
      if (
        this._focusGeneration === generation &&
        this._current === widget
      ) {
        this._current = null
        this._focusGeneration++
      }
      if (!failed) {
        failed = true
        firstError = error
      }
    }
    if (failed) throw firstError
  }

  clearFocus(): void {
    this._focusGeneration++
    const current = this._current
    if (!current) return
    this._current = null
    current.focusOut()
  }

  clearFocusOf(widget: Focusable): void {
    if (this._current !== widget) return
    this._focusGeneration++
    this._current = null
    widget.focusOut()
  }

  get current(): Focusable | null { return this._current }
  get focusables(): Focusable[] { return this._focusables }
  get focusRoots(): readonly RenderObject[] { return this._focusRoots }

  handleKeyDown(event: KeyboardEvent, isCurrent?: () => boolean): boolean {
    if (this._current && typeof this._current.onKeyDown === 'function') {
      const result = this._current.onKeyDown(event)
      if (result === true || event.defaultPrevented || isCurrent?.() === false) return true
    }
    if (this._current && isCopyShortcut(event) && isCopyableSelection(this._current)) {
      const text = this._current.getCopyText()
      if (text != null) {
        void ClipboardController.instance.writeText(text)
        return true
      }
    }
    if (this._onKeyDown) {
      const result = this._onKeyDown(event)
      if (result === true || event.defaultPrevented || isCurrent?.() === false) return true
    }
    return false
  }
}

/** Tracks the exact manager that registered a field, including across host disposal. */
export class FocusRegistration {
  private manager?: FocusManager

  constructor(private readonly widget: Focusable, private readonly canFocus?: () => boolean) {}

  get registered(): boolean { return !!this.manager }

  refresh(): void {
    if (FocusManager.available) this.sync(this.canFocus?.() ?? true)
  }

  sync(enabled: boolean): void {
    if (!enabled) return this.release()
    const manager = FocusManager.instance
    if (this.manager === manager) return
    this.release()
    manager.register(this.widget)
    this.manager = manager
  }

  release(): void {
    const manager = this.manager
    this.manager = undefined
    manager?.unregister(this.widget)
  }
}

export class FocusManager {
  /** @internal */
  readonly input = new InputCoordinator()

  /** @internal Avoid installing browser listeners during text port teardown. */
  static textSessionChanged(): void { FocusManager._instance?.input.invalidate('session') }

  static get available(): boolean { return typeof window !== 'undefined' }
  private static _instance: FocusManager | null = null

  static get instance(): FocusManager {
    if (!FocusManager._instance) FocusManager._instance = new FocusManager()
    return FocusManager._instance
  }

  /** @internal Clear a hidden subtree without initializing the browser focus service. */
  static clearFocusWithinIfInitialized(root: RenderObject): void {
    FocusManager._instance?.clearFocusWithin(root)
  }

  static disposeInstance(): void {
    FocusManager._instance?.dispose()
  }

  /** Read-only paint policy; does not create a manager while rendering detached controls. */
  static get keyboardFocusVisible(): boolean {
    return FocusManager._instance?._inputModality !== 'pointer'
  }

  private _defaultScope = new FocusScope(FocusScopeType.Normal)
  private _scopeStack: FocusScope[] = [this._defaultScope]
  private _disposables = new DisposableBag()
  private _keyHandler: (e: KeyboardEvent) => void
  private _rootResolver?: () => RenderObject[]
  private _canFocusInHost?: (target: RenderObject) => boolean
  private _activeRoot?: RenderObject
  private readonly _auxiliaryRoots = new Map<RenderObject, { order: number; scope: FocusScope; owner?: RenderObject }>()
  private _previousNonAuxiliaryFocus: Focusable | null = null
  private _inputModality: FocusInputModality = 'keyboard'
  private readonly _transitionGuards = new Set<{ root: RenderObject; guard: FocusTransitionGuard }>()
  private _checkingTransition = false

  registerTransitionGuard(root: RenderObject, guard: FocusTransitionGuard): DisposeFn {
    const entry = { root, guard }
    this._transitionGuards.add(entry)
    return () => { this._transitionGuards.delete(entry) }
  }

  prepareTransition(to: Focusable | null, reason: FocusTransitionRequest['reason'], position?: { x: number; y: number }): boolean {
    const from = this.current
    if (reason === 'focus' && from === to) return true
    if (this._checkingTransition) return false
    this._checkingTransition = true
    try {
      for (const { root, guard } of [...this._transitionGuards]) {
        if (!from || !this._isWithinRoot(from, root)) continue
        if (!guard({ from, to, reason, position }) && reason !== 'forced') return false
        if (this.current !== from) return false
      }
      return true
    } finally {
      this._checkingTransition = false
    }
  }

  private constructor() {
    this._keyHandler = (e: KeyboardEvent) => {
      this.handleKeyDownEvent(e)
    }
    if (typeof window === 'undefined') return
    this._disposables.listen(window, 'keydown', this._keyHandler, true)
    this._disposables.listen(window, 'keyup', event => this.handleKeyUpEvent(event), true)
    const pointerInput = () => this.notifyPointerInput()
    this._disposables.listen(window, 'pointerdown', pointerInput, true)
    this._disposables.listen(window, 'mousedown', pointerInput, true)
    this._disposables.listen(window, 'touchstart', pointerInput, true)
  }

  get inputModality(): FocusInputModality { return this._inputModality }

  /** Called before pointer routing, including interceptors and popup handlers. */
  notifyPointerInput(): void { this._setInputModality('pointer') }

  private _setInputModality(modality: FocusInputModality): void {
    if (this._inputModality === modality) return
    this._inputModality = modality
    const focused = new Set<RenderObject>()
    for (const scope of this._scopeStack) {
      for (const widget of scope.focusables) {
        if (widget.repaintOnInputModalityChange !== false && widget instanceof RenderObject && widget.isFocused) focused.add(widget)
      }
    }
    // Repaint even when focus stays on the same control. Popup scopes can retain
    // the underlying focused control, so invalidate all focused scope members.
    runCleanupSteps([...focused].map(widget => () => widget.markNeedsPaint()))
  }

  private get _activeScope(): FocusScope {
    return this._scopeStack[this._scopeStack.length - 1]!
  }

  private get _inputBlocked(): boolean {
    return this._scopeStack.some(scope => scope.blocksBackgroundFocus)
  }

  register(widget: Focusable): void {
    this._defaultScope.add(widget)
    for (let i = 1; i < this._scopeStack.length; i += 1) {
      const scope = this._scopeStack[i]!
      if (scope.focusRoots.length === 0) continue
      if (!(widget instanceof RenderObject)) continue
      if (this._isFocusableWithinRoots(widget, scope.focusRoots)) {
        scope.add(widget)
      }
    }
  }

  setRootResolver(resolver?: () => RenderObject[], canFocus?: (target: RenderObject) => boolean): void {
    this._rootResolver = resolver
    this._canFocusInHost = canFocus
  }

  setActiveRoot(root?: RenderObject | null): void {
    if (this._activeRoot === (root ?? undefined)) return
    this._activeRoot = root ?? undefined
    this.input.invalidate('window')
  }

  registerAuxiliaryRoot(root: RenderObject, options: { order: number; owner?: RenderObject }): AuxiliaryFocusRootRegistration {
    const modal = this._activeModalScope()
    const scope = modal && options.owner && this._isFocusableWithinRoots(options.owner, modal.focusRoots)
      ? modal : this._defaultScope
    const registration = { order: options.order, scope, owner: options.owner }
    this._auxiliaryRoots.set(root, registration)
    let disposed = false
    return {
      updateOrder: order => {
        if (disposed || !this._auxiliaryRoots.has(root)) return
        registration.order = order
      },
      dispose: (disposeOptions = {}) => {
        if (disposed) return
        disposed = true
        const current = scope.current
        const containedCurrent = current ? this._isWithinRoot(current, root) : false
        this._auxiliaryRoots.delete(root)
        if (containedCurrent) scope.clearFocus()
        if (scope !== this._defaultScope) {
          for (const widget of [...scope.focusables]) {
            if (this._isWithinRoot(widget, root)) scope.remove(widget)
          }
          return
        }
        if (!containedCurrent) return
        const restore = this._previousNonAuxiliaryFocus
        this._previousNonAuxiliaryFocus = null
        if (disposeOptions.restoreFocus === false) return
        if (this._activeScope !== this._defaultScope) return
        if (restore && this._defaultScope.contains(restore) && this._isFocusableActiveInScope(this._defaultScope, restore)) {
          this._setFocusInScope(this._defaultScope, restore)
        }
      },
    }
  }

  canFocusAuxiliaryRoot(root: RenderObject): boolean {
    return root.visible && this._withAuxiliaryRoots(this._activeScope, [])?.includes(root) === true
  }

  get activeRoot(): RenderObject | undefined {
    return this._activeRoot
  }

  isInActiveWindow(source: RenderObject, receivingRoot?: RenderObject): boolean {
    const windowOf = (node: RenderObject | undefined) => {
      while (node && !node.isKeyboardEventBoundary) node = node.parent
      return node
    }
    const focused = this.current
    const active = receivingRoot ?? (focused instanceof RenderObject ? windowOf(focused) : undefined) ?? this._activeRoot
    const owner = windowOf(source)
    if (active && owner) return active === owner
    // Detached popup trees can still share the receiving window's pipeline.
    return !source.owner || !active?.owner || source.owner === active.owner
  }

  unregister(widget: Focusable): void {
    for (const scope of this._scopeStack) {
      scope.remove(widget)
    }
    if (this._previousNonAuxiliaryFocus === widget) this._previousNonAuxiliaryFocus = null
    this._clearStaleAuxiliaryRestoreCandidate()
  }

  setFocus(widget: Focusable): void {
    for (let i = this._scopeStack.length - 1; i >= 0; i--) {
      const scope = this._scopeStack[i]!
      if (scope.contains(widget)) {
        if (!this._isFocusableActiveInScope(scope, widget)) return
        this._setFocusInScope(scope, widget)
        return
      }
      // Popup contents can reveal a registered control between layout/input passes.
      // Admit it into its owning scope synchronously, never into a lower scope.
      if (scope.type === FocusScopeType.Popup &&
          this._defaultScope.contains(widget) &&
          this._isFocusableWithinRoots(widget, scope.focusRoots)) {
        scope.add(widget)
        this._setFocusInScope(scope, widget)
        return
      }
      if (scope.type === FocusScopeType.Modal) {
        const roots = this._withAuxiliaryRoots(scope, scope.focusRoots) ?? []
        if (this._isFocusableWithinRoots(widget, roots)) {
          scope.add(widget)
          this._setFocusInScope(scope, widget)
        }
        return
      }
    }
  }

  clearFocus(): void {
    if (!this.prepareTransition(null, 'blur')) return
    for (const scope of this._scopeStack) {
      scope.clearFocus()
    }
    this._previousNonAuxiliaryFocus = null
  }

  clearFocusOf(widget: Focusable): void {
    for (const scope of this._scopeStack) {
      scope.clearFocusOf(widget)
    }
    if (this._previousNonAuxiliaryFocus === widget) this._previousNonAuxiliaryFocus = null
    this._clearStaleAuxiliaryRestoreCandidate()
  }

  /** Deactivate a document without erasing focus history in other scopes. */
  clearCurrentFocusWithin(root: RenderObject): void {
    const current = this.current
    if (current && this._isWithinRoot(current, root)) this.clearFocus()
  }

  clearFocusWithin(root: RenderObject): void {
    runCleanupSteps([
      () => { if (this.current && this._isWithinRoot(this.current, root)) this.prepareTransition(null, 'forced') },
      ...this._scopeStack.map(scope => () => {
        const current = scope.current
        if (current && this._isWithinRoot(current, root)) scope.clearFocus()
      }),
      () => {
        if (this._previousNonAuxiliaryFocus && this._isWithinRoot(this._previousNonAuxiliaryFocus, root)) this._previousNonAuxiliaryFocus = null
        this._clearStaleAuxiliaryRestoreCandidate()
      },
    ])
  }

  focusablesWithinRoots(roots: readonly RenderObject[]): Focusable[] {
    if (roots.length === 0) return []
    const activeNodes = this._activeNodesWithinRoots(roots)
    return this._defaultScope.focusables.filter(focusable =>
      focusable instanceof RenderObject && activeNodes.has(focusable),
    )
  }

  get current(): Focusable | null {
    for (let i = this._scopeStack.length - 1; i >= 0; i--) {
      const c = this._scopeStack[i]!.current
      if (c) return c
    }
    return null
  }

  pushScope(scope: FocusScope): Focusable | null {
    const prev = this._stableScopeRestoreCandidate()
    if (scope.type !== FocusScopeType.Popup) {
      this._activeScope.clearFocus()
    }
    this._scopeStack.push(scope)
    this.input.invalidate('scope')
    return prev
  }

  popScope(restore?: Focusable | null, expectedScope?: FocusScope): void {
    const scopeToPop = expectedScope ?? this._activeScope
    const initialIndex = this._scopeStack.lastIndexOf(scopeToPop)
    if (initialIndex <= 0) return
    let firstError: unknown
    try {
      scopeToPop.clearFocus()
    } catch (error) {
      firstError = error
    }
    const currentIndex = this._scopeStack.lastIndexOf(scopeToPop)
    if (currentIndex > 0) {
      this._scopeStack.splice(currentIndex, 1)
      this.input.invalidate('scope')
    }
    if (restore && this._activeScope.contains(restore)) {
      try {
        this._setFocusInScope(this._activeScope, restore)
      } catch (error) {
        firstError ??= error
      }
    }
    if (firstError !== undefined) throw firstError
  }

  get scopeStack(): ReadonlyArray<FocusScope> {
    return this._scopeStack
  }

  get hasModalScope(): boolean {
    return this._scopeStack.some(scope => scope.type === FocusScopeType.Modal)
  }

  allowsKeyboardBindingSource(source?: RenderObject): boolean {
    const modalScope = this._activeModalScope()
    if (!modalScope) return true
    if (!source) return false
    return modalScope.focusRoots.some(root => this._isWithinRoot(source, root))
  }

  pushTrap(widgets: Focusable[]): Focusable | null {
    const scope = new FocusScope(FocusScopeType.Modal)
    for (const w of widgets) scope.add(w)
    return this.pushScope(scope)
  }

  refreshScopeFocusRoots(scope: FocusScope, roots: readonly RenderObject[]): void {
    scope.setFocusRoots(roots)
    const focusables = this.focusablesWithinRoots(roots)
    for (const root of roots) {
      if (isFocusable(root) && !focusables.includes(root)) focusables.push(root)
    }
    scope.setFocusables(focusables)
  }

  popTrap(restore: Focusable | null): void {
    this.popScope(restore)
  }

  private readonly _routedKeyboardEvents = new WeakMap<KeyboardEvent, boolean>()
  private _shortcuts?: (e: KeyboardEvent, root?: RenderObject, isCurrent?: () => boolean) => boolean

  /** @internal Shared shortcut stage between routed listeners and focused-control defaults. */
  bindKeyboardShortcuts(handler: (e: KeyboardEvent, root?: RenderObject, isCurrent?: () => boolean) => boolean): DisposeFn {
    this._shortcuts = handler
    return () => { if (this._shortcuts === handler) this._shortcuts = undefined }
  }

  handleKeyDownEvent(e: KeyboardEvent, root?: RenderObject, dispatchControl = true): boolean {
    return this._routeKeyboardEvent(e, isCurrent =>
      this._shortcuts?.(e, root, isCurrent) || !isCurrent() ||
      (dispatchControl && this._handleDefaultKeyDown(e, isCurrent)))
  }

  handleKeyUpEvent(e: KeyboardEvent): boolean {
    return this._routeKeyboardEvent(e, () => false)
  }

  private _routeKeyboardEvent(e: KeyboardEvent, defaultAction: (isCurrent: () => boolean) => boolean): boolean {
    const previous = this._routedKeyboardEvents.get(e)
    if (previous !== undefined) return previous
    this._routedKeyboardEvents.set(e, false)
    if (this._inputBlocked) {
      e.preventDefault()
      e.stopImmediatePropagation()
      this._routedKeyboardEvents.set(e, true)
      return true
    }
    this._clearInactiveFocus()
    const scope = this._activeScope
    const isCurrent = this.input.keyboardGuard(scope)
    const focused = scope.current
    const target = focused instanceof RenderObject ? focused
      : scope === this._defaultScope ? this._activeRoot : scope.focusRoots[0]
    const boundary = target ? scope.focusRoots.find(root => this._isWithinRoot(target, root)) : undefined
    let handled = false
    try {
      const route = target ? dispatchKeyboardEvent(target, e, boundary) : undefined
      // Closing a window or moving focus during capture must not send the same key
      // to the newly focused control through legacy default actions.
      const invalidated = route?.invalidated || !isCurrent()
      handled = e.defaultPrevented || route?.defaultPrevented || invalidated || false
      if (!handled) handled = defaultAction(isCurrent)
      if (!isCurrent()) {
        this.input.record('stale-key')
        handled = true
      }
    } catch (error) {
      // DOM dispatch continues after a listener throws. An aborted framework
      // dispatch must not fall through to InputComposer and submit/edit anyway.
      handled = true
      throw error
    } finally {
      if (handled || e.defaultPrevented) {
        handled = true
        e.preventDefault()
        e.stopImmediatePropagation()
      }
      this._routedKeyboardEvents.set(e, handled)
    }
    return handled
  }

  private _handleDefaultKeyDown(e: KeyboardEvent, isCurrent: () => boolean): boolean {
    if (isImeCompositionKey(e)) return false
    if (this.current?.shouldIgnoreKeyDown?.(e) === true) return false
    if (!isCurrent()) return true
    if (e.key && e.key !== 'Process' && !modifierKeys.has(e.key) &&
      (focusNavigationKeys.has(e.key) || (!e.ctrlKey && !e.metaKey && !e.altKey))) {
      this._setInputModality('keyboard')
    }

    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const dir = e.shiftKey ? -1 : 1
      for (let i = this._scopeStack.length - 1; i >= 0; i--) {
        const scope = this._scopeStack[i]!
        if (scope.handleKeyDown(e, isCurrent) || !isCurrent()) {
          e.preventDefault()
          e.stopImmediatePropagation()
          return true
        }
        const pool = this._orderedFocusables(scope)
        if (pool.length > 0) {
          e.preventDefault()
          e.stopImmediatePropagation()
          this._moveFocusIn(scope, dir, pool)
          return true
        }
        if (scope.type === FocusScopeType.Modal) {
          e.preventDefault()
          e.stopImmediatePropagation()
          return true
        }
      }
      return false
    }

    for (let i = this._scopeStack.length - 1; i >= 0; i--) {
      const scope = this._scopeStack[i]!
      if (scope.handleKeyDown(e, isCurrent) || !isCurrent()) {
        e.preventDefault()
        e.stopImmediatePropagation()
        return true
      }
      if (scope.type === FocusScopeType.Modal) return false
    }
    const current = this.current
    if (current && this.dispatchUnhandledKeyDownFrom(current, e)) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return true
    }
    return false
  }

  dispatchUnhandledEnterFrom(widget: Focusable, event: KeyboardEvent): boolean {
    if (!(widget instanceof RenderObject)) return false
    let node: RenderObject | undefined = widget.parent
    while (node) {
      const handler = (node as RenderObject & {
        handleUnhandledEnterFromDescendant?: (target: Focusable, event: KeyboardEvent) => boolean | void
      }).handleUnhandledEnterFromDescendant
      if (typeof handler === 'function' && handler.call(node, widget, event) === true) return true
      if (node.isKeyboardEventBoundary) break
      node = node.parent
    }
    return false
  }

  dispatchUnhandledKeyDownFrom(widget: Focusable, event: KeyboardEvent): boolean {
    if (!(widget instanceof RenderObject)) return false
    let node: RenderObject | undefined = widget.parent
    while (node) {
      const handler = (node as RenderObject & {
        handleUnhandledKeyDownFromDescendant?: (target: Focusable, event: KeyboardEvent) => boolean | void
      }).handleUnhandledKeyDownFromDescendant
      if (typeof handler === 'function' && handler.call(node, widget, event) === true) return true
      if (node.isKeyboardEventBoundary) break
      node = node.parent
    }
    return false
  }

  private _moveFocusIn(scope: FocusScope, dir: 1 | -1, orderedPool?: Focusable[]): void {
    const pool = orderedPool ?? this._orderedFocusables(scope)
    if (pool.length === 0) return
    const idx = scope.current ? pool.indexOf(scope.current) : -1
    let next = idx + dir
    if (next < 0) next = pool.length - 1
    if (next >= pool.length) next = 0
    const target = pool[next]
    if (target) this._setFocusInScope(scope, target)
  }

  moveFocusFrom(
    widget: Focusable,
    dir: 1 | -1,
    options: { withinRoot?: RenderObject; wrap?: boolean } = {},
  ): boolean {
    const scope = this._scopeContaining(widget)
    if (!scope) return false
    let pool = this._orderedFocusables(scope)
    if (options.withinRoot) {
      pool = pool.filter(focusable => this._isWithinRoot(focusable, options.withinRoot!))
    }
    if (pool.length === 0) return false
    const idx = pool.indexOf(widget)
    if (idx < 0) return false
    let next = idx + dir
    if (options.wrap ?? true) {
      if (next < 0) next = pool.length - 1
      if (next >= pool.length) next = 0
    } else if (next < 0 || next >= pool.length) {
      return false
    }
    const target = pool[next]
    if (!target) return false
    this._setFocusInScope(scope, target)
    return true
  }

  private _orderedFocusables(scope: FocusScope): Focusable[] {
    const pool = scope.focusables
    const roots = this._rootsForScope(scope)
    if (!roots) {
      return pool.filter(focusable =>
        !(focusable instanceof RenderObject) || this._hasVisibleAncestors(focusable),
      )
    }

    const ordered: Focusable[] = []
    const remaining = new Set(pool)
    const visited = new Set<RenderObject>()

    const visit = (node: RenderObject): void => {
      if (visited.has(node) || !node.visible) return
      visited.add(node)
      if (remaining.has(node as unknown as Focusable)) {
        ordered.push(node as unknown as Focusable)
        remaining.delete(node as unknown as Focusable)
      }
      node.visitFocusChildren(child => visit(child))
    }

    for (const root of roots) visit(root)
    return ordered
  }

  private _rootsForScope(scope: FocusScope): readonly RenderObject[] | undefined {
    const resolvedRoots = this._rootResolver?.()
    let roots: readonly RenderObject[] | undefined = scope.focusRoots.length > 0 ? scope.focusRoots : resolvedRoots
    if (scope.focusRoots.length === 0 && scope === this._defaultScope && this._activeRoot) {
      if (!resolvedRoots || resolvedRoots.includes(this._activeRoot)) roots = [this._activeRoot]
    }
    return this._withAuxiliaryRoots(scope, roots)
  }

  private _setFocusInScope(scope: FocusScope, widget: Focusable): void {
    if (this._inputBlocked) return
    if (widget instanceof RenderObject && this._canFocusInHost && !this._canFocusInHost(widget)) return
    if (!this._isFocusableActiveInScope(scope, widget)) return
    if (!this.prepareTransition(widget, 'focus')) return
    if (scope === this._defaultScope && widget instanceof RenderObject) {
      const auxiliaryRoot = this._auxiliaryRootFor(widget)
      const current = scope.current
      if (auxiliaryRoot && current && (!(current instanceof RenderObject) || !this._auxiliaryRootFor(current))) {
        this._previousNonAuxiliaryFocus = current
      } else if (!auxiliaryRoot) {
        this._previousNonAuxiliaryFocus = null
      }
    }
    scope.setFocus(widget)
    const reveal = this._inputModality !== 'pointer' || widget.revealOnPointerFocus !== false
    if (reveal && scope.current === widget && widget instanceof RenderObject) {
      // Scroll containers own their reveal geometry; focus only requests visibility.
      let ancestor = widget.parent
      while (ancestor) {
        const viewport = ancestor as RenderObject & { revealDescendant?: (target: RenderObject) => boolean }
        viewport.revealDescendant?.(widget)
        ancestor = ancestor.parent
      }
    }
    if (scope === this._defaultScope && scope.current) {
      this._syncActiveRootFor(scope.current)
    }
  }

  private _syncActiveRootFor(widget: Focusable): void {
    if (!(widget instanceof RenderObject)) return
    const roots = this._rootResolver?.()
    if (!roots) return
    const root = roots.find(candidate => this._isWithinRoot(widget, candidate))
    if (root) this.setActiveRoot(root)
  }

  private _scopeContaining(widget: Focusable): FocusScope | null {
    for (let i = this._scopeStack.length - 1; i >= 0; i--) {
      const scope = this._scopeStack[i]!
      if (scope.contains(widget)) return scope
    }
    return null
  }

  private _stableScopeRestoreCandidate(): Focusable | null {
    const current = this._activeScope.current
    if (
      this._activeScope !== this._defaultScope ||
      !(current instanceof RenderObject) ||
      !this._auxiliaryRootFor(current)
    ) return current
    const previous = this._previousNonAuxiliaryFocus
    if (
      previous &&
      this._defaultScope.contains(previous) &&
      this._isFocusableActiveInScope(this._defaultScope, previous)
    ) return previous
    return current
  }

  private _activeModalScope(): FocusScope | null {
    for (let i = this._scopeStack.length - 1; i >= 0; i--) {
      const scope = this._scopeStack[i]!
      if (scope.type === FocusScopeType.Modal) return scope
    }
    return null
  }

  private _isFocusableWithinRoots(focusable: Focusable | RenderObject, roots: readonly RenderObject[]): boolean {
    if (roots.length === 0) return false
    if (!(focusable instanceof RenderObject)) return false
    return this._isRenderObjectActiveWithinRoots(focusable, roots)
  }

  private _isFocusableActiveInScope(scope: FocusScope, focusable: Focusable): boolean {
    if (!(focusable instanceof RenderObject)) return true
    const roots = this._activityRootsForScope(scope)
    if (!roots) return this._hasVisibleAncestors(focusable)
    return this._isRenderObjectActiveWithinRoots(focusable, roots)
  }

  private _activityRootsForScope(scope: FocusScope): readonly RenderObject[] | undefined {
    const roots = scope.focusRoots.length > 0 ? scope.focusRoots : this._rootResolver?.()
    return this._withAuxiliaryRoots(scope, roots)
  }

  private _withAuxiliaryRoots(scope: FocusScope, roots?: readonly RenderObject[]): readonly RenderObject[] | undefined {
    if (this._auxiliaryRoots.size === 0) return roots
    const auxiliary = [...this._auxiliaryRoots]
      .filter(([, entry]) => entry.scope === scope && (scope.type !== FocusScopeType.Modal ||
        (entry.owner && this._isFocusableWithinRoots(entry.owner, scope.focusRoots))))
      .sort((left, right) => right[1].order - left[1].order)
      .map(([root]) => root)
    return auxiliary.length ? [...(roots ?? []), ...auxiliary] : roots
  }

  private _auxiliaryRootFor(node: RenderObject): RenderObject | undefined {
    for (const root of this._auxiliaryRoots.keys()) {
      if (this._isWithinRoot(node, root)) return root
    }
    return undefined
  }

  private _isRenderObjectActiveWithinRoots(node: RenderObject, roots: readonly RenderObject[]): boolean {
    let current: RenderObject | undefined = node
    while (current) {
      if (!current.visible) return false
      if (roots.includes(current)) return true
      const parent: RenderObject | undefined = current.parent
      if (!parent || !parent.isFocusChildActive(current)) return false
      current = parent
    }
    return false
  }

  private _activeNodesWithinRoots(roots: readonly RenderObject[]): Set<RenderObject> {
    const active = new Set<RenderObject>()
    const visit = (node: RenderObject): void => {
      if (active.has(node) || !node.visible) return
      active.add(node)
      node.visitFocusChildren(child => visit(child))
    }
    for (const root of roots) visit(root)
    return active
  }

  private _hasVisibleAncestors(node: RenderObject): boolean {
    let current: RenderObject | undefined = node
    while (current) {
      if (!current.visible) return false
      current = current.parent
    }
    return true
  }

  private _clearInactiveFocus(): void {
    for (const scope of this._scopeStack) {
      const current = scope.current
      if (current && !this._isFocusableActiveInScope(scope, current)) scope.clearFocus()
    }
    this._clearStaleAuxiliaryRestoreCandidate()
  }

  private _clearStaleAuxiliaryRestoreCandidate(): void {
    const current = this._defaultScope.current
    if (
      !(current instanceof RenderObject) ||
      !this._auxiliaryRootFor(current)
    ) {
      this._previousNonAuxiliaryFocus = null
      return
    }
    const previous = this._previousNonAuxiliaryFocus
    if (
      previous &&
      (!this._defaultScope.contains(previous) || !this._isFocusableActiveInScope(this._defaultScope, previous))
    ) {
      this._previousNonAuxiliaryFocus = null
    }
  }

  private _isWithinRoot(focusable: Focusable | RenderObject, root: RenderObject): boolean {
    if (!(focusable instanceof RenderObject)) return false
    let node: RenderObject | undefined = focusable
    while (node) {
      if (node === root) return true
      node = node.parent
    }
    return false
  }

  dispose(): void {
    runCleanupSteps([
      () => { this.prepareTransition(null, 'forced') },
      () => this._transitionGuards.clear(),
      ...this._scopeStack.map(scope => () => scope.clearFocus()),
      () => {
        this._defaultScope = new FocusScope(FocusScopeType.Normal)
        this._scopeStack = [this._defaultScope]
        this._rootResolver = undefined
        this._canFocusInHost = undefined
        this.input.invalidate('scope')
        this._activeRoot = undefined
        this._auxiliaryRoots.clear()
        this._previousNonAuxiliaryFocus = null
      },
      () => this._disposables.dispose(),
      () => { FocusManager._instance = null },
    ])
  }
}
