import { reportFrameworkInternalError } from './internal_error_reporter'
import {
  APP_CONTEXT_PROVIDER,
  AppContextRegistry,
  createAppContextKey,
  isAppContextProvider,
  type AppContextLookupKey,
} from './app_context'
import { runCleanupSteps, type Disposable, type DisposeFn } from './disposable'
import type { RenderObject } from './render_object'

export type CommandTrigger = 'api' | 'click' | 'keyboard' | 'menu'
export type CommandPredicate = (context: CommandExecutionContext) => boolean
export type CommandReasonResolver = (context: CommandExecutionContext) => string | undefined
export type CommandExecutor<TResult = unknown> = (context: CommandExecutionContext) => TResult | Promise<TResult>

export interface CommandExecutionContext {
  appContext: AppContextRegistry
  commandManager: CommandManager
  source?: RenderObject
  trigger: CommandTrigger
  event?: unknown
  signal?: AbortSignal
}

export interface AppCommand<TResult = unknown> {
  id: string
  title: string
  description?: string
  icon?: string
  shortcut?: string | readonly string[]
  permission?: string | readonly string[]
  visible?: CommandPredicate
  enabled?: CommandPredicate
  canExecute?: CommandPredicate
  checked?: CommandPredicate
  disabledReason?: CommandReasonResolver
  execute: CommandExecutor<TResult>
}

export interface CommandState {
  id: string
  title: string
  description?: string
  icon?: string
  visible: boolean
  enabled: boolean
  checked: boolean
  executing: boolean
  reason?: string
  command?: AppCommand
}

export interface CommandExecuteOptions {
  source?: RenderObject
  trigger?: CommandTrigger
  event?: unknown
  signal?: AbortSignal
  /** Recheck the originating binding/target after asynchronous guards. */
  canContinue?: () => boolean
}

export interface CommandEvaluateOptions {
  source?: RenderObject
  trigger?: CommandTrigger
  event?: unknown
}

export interface CommandInspectOptions extends CommandEvaluateOptions {}

export interface CommandScopeDiagnostic {
  id: number
  label: string
  ownCommandIds: string[]
  activeCommandIds: string[]
  isSourceScope: boolean
  isOwnerScope: boolean
}

export interface CommandInspection {
  commandId: string
  exists: boolean
  state: CommandState
  command?: AppCommand
  sourceScopeId: number
  sourceScopeLabel: string
  ownerScopeId?: number
  ownerScopeLabel?: string
  scopeChain: CommandScopeDiagnostic[]
  permissions: string[]
  shortcuts: string[]
  overridesParent: boolean
}

export interface PermissionService {
  has(permission: string, context: CommandExecutionContext): boolean
}

export interface CommandInterceptor {
  beforeExecute?(command: AppCommand, context: CommandExecutionContext): boolean | void | Promise<boolean | void>
  afterExecute?(command: AppCommand, context: CommandExecutionContext, result: unknown): void | Promise<void>
  onError?(command: AppCommand, context: CommandExecutionContext, error: unknown): void | Promise<void>
}

export const commandManagerContextKey = createAppContextKey<CommandManager>('ds-ui.command-manager')

export const allowAllPermissionService: PermissionService = {
  has: () => true,
}

export const COMMAND_SCOPE_PROVIDER: unique symbol = Symbol('ds-ui.command-scope-provider')

export interface CommandScopeProvider {
  [COMMAND_SCOPE_PROVIDER](): CommandScope
}

export function isCommandScopeProvider(value: unknown): value is CommandScopeProvider {
  return Boolean(
    value &&
    typeof value === 'object' &&
    typeof (value as Partial<CommandScopeProvider>)[COMMAND_SCOPE_PROVIDER] === 'function',
  )
}

let nextCommandScopeId = 1

export class CommandScope implements Disposable {
  readonly debugId = nextCommandScopeId++
  debugLabel?: string

  private readonly _commands = new Map<string, AppCommand>()
  private readonly _disposers = new Map<string, DisposeFn>()
  private _disposed = false

  constructor(readonly parent?: CommandScope, debugLabel?: string) {
    this.debugLabel = debugLabel
  }

  get disposed(): boolean {
    return this._disposed
  }

  register(command: AppCommand): DisposeFn {
    this._assertActive()
    this.unregister(command.id)
    this._commands.set(command.id, command)
    const dispose = (): void => {
      if (this._disposed) return
      if (this._commands.get(command.id) === command) this.unregister(command.id)
    }
    this._disposers.set(command.id, dispose)
    return dispose
  }

  unregister(commandId: string): boolean {
    this._assertActive()
    this._disposers.delete(commandId)
    return this._commands.delete(commandId)
  }

  get(commandId: string): AppCommand | undefined {
    return this._commands.get(commandId) ?? this.parent?.get(commandId)
  }

  getOwn(commandId: string): AppCommand | undefined {
    return this._commands.get(commandId)
  }

  hasOwn(commandId: string): boolean {
    return this._commands.has(commandId)
  }

  ids(): IterableIterator<string> {
    return this._commands.keys()
  }

  ownCommands(): AppCommand[] {
    return [...this._commands.values()]
  }

  commands(): AppCommand[] {
    const entries = this.parent ? this.parent.commands() : []
    const byId = new Map(entries.map(command => [command.id, command]))
    for (const command of this._commands.values()) byId.set(command.id, command)
    return [...byId.values()]
  }

  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this._commands.clear()
    this._disposers.clear()
  }

  private _assertActive(): void {
    if (this._disposed) throw new Error('Command scope has been disposed.')
  }
}

// Track only keys consulted while deciding whether to execute a command.
// A change to an unrelated entry (e.g. a notification counter) is harmless.
class CommandSnapshot extends AppContextRegistry {
  reads?: Set<AppContextLookupKey>

  override get<T>(key: AppContextLookupKey<T>): T | undefined {
    this.reads?.add(key)
    return super.get(key as never) as T | undefined
  }

  override getOwn<T>(key: AppContextLookupKey<T>): T | undefined {
    this.reads?.add(key)
    return super.getOwn(key as never) as T | undefined
  }

  override has(key: AppContextLookupKey): boolean {
    this.reads?.add(key)
    return super.has(key)
  }

  override hasOwn(key: AppContextLookupKey): boolean {
    this.reads?.add(key)
    return super.hasOwn(key)
  }
}

export class CommandManager implements Disposable {
  readonly rootScope: CommandScope

  private _permissionService: PermissionService
  private readonly _listeners = new Set<() => void>()
  private readonly _interceptors = new Set<CommandInterceptor>()
  private readonly _executing = new Map<AppCommand, symbol>()
  private _version = 0
  private _disposed = false

  constructor(options: { rootScope?: CommandScope; permissionService?: PermissionService } = {}) {
    this.rootScope = options.rootScope ?? new CommandScope()
    this._permissionService = options.permissionService ?? allowAllPermissionService
  }

  get version(): number {
    return this._version
  }

  get permissionService(): PermissionService {
    return this._permissionService
  }

  setPermissionService(service: PermissionService): void {
    this._assertActive()
    if (this._permissionService === service) return
    this._permissionService = service
    this.invalidate()
  }

  register(command: AppCommand): DisposeFn {
    this._assertActive()
    const dispose = this.rootScope.register(command)
    this.invalidate()
    return () => {
      dispose()
      this._safeInvalidate()
    }
  }

  addInterceptor(interceptor: CommandInterceptor): DisposeFn {
    this._assertActive()
    this._interceptors.add(interceptor)
    return () => this._interceptors.delete(interceptor)
  }

  evaluate(commandId: string, options: CommandEvaluateOptions = {}): CommandState {
    this._assertActive()
    const scope = this.resolveScope(options.source)
    const command = scope?.get(commandId)
    if (!command) {
      return {
        id: commandId,
        title: commandId,
        visible: false,
        enabled: false,
        checked: false,
        executing: false,
        reason: '命令不存在',
      }
    }
    const context = this.createExecutionContext({
      source: options.source,
      trigger: options.trigger ?? 'api',
      event: options.event,
    })
    try {
      return this._evaluateCommand(command, context)
    } finally {
      context.appContext.dispose()
    }
  }

  inspect(commandId: string, options: CommandInspectOptions = {}): CommandInspection {
    this._assertActive()
    const sourceScope = this.resolveScope(options.source)
    const ownerScope = this._findOwningScope(sourceScope, commandId)
    const command = ownerScope?.getOwn(commandId)
    const state = this.evaluate(commandId, options)
    return {
      commandId,
      exists: Boolean(command),
      state,
      command,
      sourceScopeId: sourceScope.debugId,
      sourceScopeLabel: this._scopeLabel(sourceScope),
      ownerScopeId: ownerScope?.debugId,
      ownerScopeLabel: ownerScope ? this._scopeLabel(ownerScope) : undefined,
      scopeChain: this._buildScopeDiagnostics(sourceScope, ownerScope),
      permissions: command ? normalizeCommandStringList(command.permission) : [],
      shortcuts: command ? normalizeCommandStringList(command.shortcut) : [],
      overridesParent: Boolean(ownerScope && this._findOwningScope(ownerScope.parent, commandId)),
    }
  }

  inspectAll(options: CommandInspectOptions = {}): CommandInspection[] {
    this._assertActive()
    const sourceScope = this.resolveScope(options.source)
    return sourceScope.commands().map(command => this.inspect(command.id, options))
  }

  /** Event dispatch cannot await the result. The API entry below still rejects. */
  executeFromUI(commandId: string, options: CommandExecuteOptions): void {
    void this._execute(commandId, options, true).catch(error => {
      reportFrameworkInternalError('command.' + commandId, error)
    })
  }

  execute<TResult = unknown>(
    commandId: string,
    options: CommandExecuteOptions = {},
  ): Promise<TResult | undefined> {
    return this._execute<TResult>(commandId, options, false)
  }

  private async _execute<TResult>(
    commandId: string,
    options: CommandExecuteOptions,
    fromUI: boolean,
  ): Promise<TResult | undefined> {
    this._assertActive()
    const scope = this.resolveScope(options.source)
    const command = scope?.get(commandId)
    if (!command) return undefined
    const context = this.createExecutionContext({
      source: options.source,
      trigger: options.trigger ?? 'api',
      event: options.event,
      signal: options.signal,
    })
    const executionId = Symbol(commandId)
    const guarded = options.signal !== undefined || options.canContinue !== undefined
    const source = options.source
    const snapshot = context.appContext
    const tracked = !guarded && snapshot instanceof CommandSnapshot ? snapshot : undefined
    const sourceIsCurrent = source && (guarded || source.owner)
      ? this._captureSourceValidity(source, tracked)
      : () => true
    let acquired = false
    const isCurrent = () => !this._disposed && !scope.disposed && scope.get(commandId) === command
      && (!acquired || this._executing.get(command) === executionId)
      && !options.signal?.aborted && sourceIsCurrent() && (options.canContinue?.() ?? true)
    let failed = false
    try {
      if (!isCurrent()) return undefined
      const state = this._evaluateCommand(command, context)
      if (!state.visible || !state.enabled || !isCurrent() || this._executing.has(command)) return undefined
      this._executing.set(command, executionId)
      acquired = true
      this.invalidate()
      if (!isCurrent()) return undefined
      const shouldContinue = await this._runBeforeExecute(command, context, isCurrent)
      if (!shouldContinue || !isCurrent()) return undefined
      // Recheck and execute against the same target. Never authorize a new
      // context and then pass the old one to the executor.
      const currentState = this._evaluateCommand(command, context, executionId)
      if (!currentState.visible || !currentState.enabled || !isCurrent()) return undefined
      if (snapshot instanceof CommandSnapshot) snapshot.reads = undefined
      const result = await command.execute(context) as TResult
      await this._runAfterExecute(command, context, result)
      return result
    } catch (error) {
      failed = true
      const reported = await this._runExecuteError(command, context, error)
      if (fromUI && reported) return undefined
      throw error
    } finally {
      if (this._executing.get(command) === executionId) this._executing.delete(command)
      try {
        if (acquired) this._safeInvalidate()
      } catch (error) {
        if (!failed) throw error
      } finally {
        context.appContext.dispose()
      }
    }
  }

  createExecutionContext(options: Required<Pick<CommandExecuteOptions, 'trigger'>> & {
    source?: RenderObject
    event?: unknown
    signal?: AbortSignal
  }): CommandExecutionContext {
    return {
      appContext: this.createAppContextSnapshot(options.source),
      commandManager: this,
      source: options.source,
      trigger: options.trigger,
      event: options.event,
      ...(options.signal ? { signal: options.signal } : {}),
    }
  }

  resolveScope(source?: RenderObject): CommandScope {
    let current = source
    while (current) {
      if (isCommandScopeProvider(current)) return current[COMMAND_SCOPE_PROVIDER]()
      current = current.parent
    }
    return this.rootScope
  }

  createAppContextSnapshot(source?: RenderObject): AppContextRegistry {
    const snapshot = new CommandSnapshot()
    const seen = new Set<AppContextLookupKey>()
    let current = source
    while (current) {
      if (isAppContextProvider(current)) this._copyContextOwnValues(snapshot, current[APP_CONTEXT_PROVIDER](), seen)
      current = current.parent
    }
    const rootContext = source?.owner?.appContext
    let currentContext: AppContextRegistry | undefined = rootContext
    while (currentContext) {
      this._copyContextOwnValues(snapshot, currentContext, seen)
      currentContext = currentContext.parent
    }
    return snapshot
  }

  subscribe(listener: () => void): DisposeFn {
    this._assertActive()
    this._listeners.add(listener)
    return () => this._listeners.delete(listener)
  }

  invalidate(): void {
    this._assertActive()
    this._version++
    runCleanupSteps([...this._listeners].map(listener => () => listener()))
  }

  dispose(): void {
    if (this._disposed) return
    this._disposed = true
    this._listeners.clear()
    this._interceptors.clear()
    this._executing.clear()
    this.rootScope.dispose()
  }

  private _evaluateCommand(command: AppCommand, context: CommandExecutionContext, executionId?: symbol): CommandState {
    const executing = this._executing.has(command)
    const baseState: CommandState = {
      id: command.id,
      title: command.title,
      description: command.description,
      icon: command.icon,
      visible: true,
      enabled: true,
      checked: false,
      executing,
      command,
    }
    if (command.visible && !command.visible(context)) return { ...baseState, visible: false, enabled: false }
    if (!this._hasPermission(command, context)) {
      return { ...baseState, enabled: false, reason: '权限不足' }
    }
    if (executing && this._executing.get(command) !== executionId) return { ...baseState, enabled: false, reason: '正在执行' }
    if (command.enabled && !command.enabled(context)) {
      return { ...baseState, enabled: false, reason: this._resolveDisabledReason(command, context) }
    }
    if (command.canExecute && !command.canExecute(context)) {
      return { ...baseState, enabled: false, reason: this._resolveDisabledReason(command, context) }
    }
    if (command.checked) return { ...baseState, checked: command.checked(context) }
    return baseState
  }

  private _hasPermission(command: AppCommand, context: CommandExecutionContext): boolean {
    if (!command.permission) return true
    const permissions = Array.isArray(command.permission) ? command.permission : [command.permission]
    return permissions.every(permission => this._permissionService.has(permission, context))
  }

  private _resolveDisabledReason(command: AppCommand, context: CommandExecutionContext): string | undefined {
    return command.disabledReason?.(context) ?? '当前状态不可用'
  }

  private async _runBeforeExecute(command: AppCommand, context: CommandExecutionContext, isCurrent: () => boolean): Promise<boolean> {
    for (const interceptor of [...this._interceptors]) {
      if (!isCurrent()) return false
      const result = await interceptor.beforeExecute?.(command, context)
      if (result === false || !isCurrent()) return false
    }
    return true
  }

  private async _runAfterExecute(
    command: AppCommand,
    context: CommandExecutionContext,
    result: unknown,
  ): Promise<void> {
    for (const interceptor of [...this._interceptors]) {
      await interceptor.afterExecute?.(command, context, result)
    }
  }

  private async _runExecuteError(
    command: AppCommand,
    context: CommandExecutionContext,
    error: unknown,
  ): Promise<boolean> {
    let reported = false
    for (const interceptor of [...this._interceptors]) {
      if (!interceptor.onError) continue
      await interceptor.onError(command, context, error)
      reported = true
    }
    return reported
  }

  private _copyContextOwnValues(
    target: AppContextRegistry,
    source: AppContextRegistry,
    seen: Set<AppContextLookupKey>,
  ): void {
    for (const key of source.keys()) {
      if (seen.has(key)) continue
      seen.add(key)
      target.set(key as never, source.getOwn(key as never))
    }
  }

  private _captureSourceValidity(source: RenderObject, snapshot?: CommandSnapshot): () => boolean {
    const owner = source.owner
    const root = owner?.appContext
    const ancestry: Array<{ node: RenderObject; parent?: RenderObject; registry?: AppContextRegistry }> = []
    const revisions = new Map<AppContextRegistry, number>()
    const remember = (registry?: AppContextRegistry) => {
      for (let current = registry; current; current = current.parent) revisions.set(current, current.revision)
    }
    for (let node: RenderObject | undefined = source; node; node = node.parent) {
      const registry = isAppContextProvider(node) ? node[APP_CONTEXT_PROVIDER]() : undefined
      ancestry.push({ node, parent: node.parent, registry })
      if (registry && snapshot) revisions.set(registry, registry.revision)
      else remember(registry)
    }
    remember(root)
    if (snapshot) snapshot.reads = new Set([commandManagerContextKey])

    return () => {
      if (!owner || source.owner !== owner || owner.appContext !== root) return false
      for (const { node, parent, registry } of ancestry) {
        if (node.parent !== parent || !node.visible) return false
        if (registry && (!isAppContextProvider(node) || node[APP_CONTEXT_PROVIDER]() !== registry)) return false
      }
      let changed = false
      for (const [registry, revision] of revisions) {
        if (registry.disposed) return false
        if (registry.revision !== revision) changed = true
      }
      if (!changed) return true
      // Explicit guards require the whole context to stay stable. Otherwise
      // compare only dependencies of the command, in render lookup order.
      if (!snapshot?.reads) return false
      const contexts = [...revisions.keys()]
      for (const key of snapshot.reads) {
        const current = contexts.find(registry => registry.hasOwn(key))
        if (snapshot.hasOwn(key) !== !!current ||
          !Object.is(snapshot.getOwn(key as never), current?.getOwn(key as never))) return false
      }
      return true
    }
  }

  private _assertActive(): void {
    if (this._disposed) throw new Error('Command manager has been disposed.')
  }

  private _safeInvalidate(): void {
    if (this._disposed) return
    this.invalidate()
  }

  get disposed(): boolean {
    return this._disposed
  }

  private _findOwningScope(scope: CommandScope | undefined, commandId: string): CommandScope | undefined {
    let current = scope
    while (current) {
      if (current.hasOwn(commandId)) return current
      current = current.parent
    }
    return undefined
  }

  private _buildScopeDiagnostics(sourceScope: CommandScope, ownerScope?: CommandScope): CommandScopeDiagnostic[] {
    const diagnostics: CommandScopeDiagnostic[] = []
    let current: CommandScope | undefined = sourceScope
    while (current) {
      diagnostics.push({
        id: current.debugId,
        label: this._scopeLabel(current),
        ownCommandIds: [...current.ids()],
        activeCommandIds: current.commands().map(command => command.id),
        isSourceScope: current === sourceScope,
        isOwnerScope: current === ownerScope,
      })
      current = current.parent
    }
    return diagnostics
  }

  private _scopeLabel(scope: CommandScope): string {
    if (scope === this.rootScope) return scope.debugLabel ?? 'root'
    return scope.debugLabel ?? `scope-${scope.debugId}`
  }
}

function normalizeCommandStringList(value?: string | readonly string[]): string[] {
  if (!value) return []
  if (typeof value === 'string') return [value]
  return [...value]
}
