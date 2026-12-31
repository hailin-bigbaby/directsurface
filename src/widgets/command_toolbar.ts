import type { CommandManager, CommandState } from '../core/command'
import type { ButtonVariant } from '../theme/component_styles'
import { CommandBinding, resolveCommandIcon } from './command_binding'
import type { BoxConstraints, LayoutContext, PipelineOwner } from '../core/render_object'
import type { IconName } from './icon'
import { RenderToolbar, type ToolbarGroup, type ToolbarItem, type ToolbarSlot } from './toolbar'

export interface CommandToolbarCommandItem {
  kind: 'command'
  commandId: string
  id?: string
  label?: string
  tooltip?: string
  showLabel?: boolean
  variant?: ButtonVariant
  icon?: IconName | null
}

export interface CommandToolbarSeparatorItem {
  kind: 'separator'
  id?: string
}

export type CommandToolbarItem = CommandToolbarCommandItem | CommandToolbarSeparatorItem

export interface CommandToolbarGroup {
  id: string
  slot: ToolbarSlot
  visible?: boolean
  items: CommandToolbarItem[]
}

export interface RenderCommandToolbarOptions {
  groups: CommandToolbarGroup[]
  commandManager?: CommandManager
}

export class RenderCommandToolbar extends RenderToolbar {
  static override debugTypeName = 'RenderCommandToolbar'
  private _commandGroups: CommandToolbarGroup[]
  private readonly _binding: CommandBinding
  private _lastVersion = -1
  private _states = new Map<string, CommandState>()

  constructor(options: RenderCommandToolbarOptions) {
    super()
    this._commandGroups = [...options.groups]
    this._binding = new CommandBinding(this, options.commandManager, rebound => {
      if (rebound) this.resetPointerInteraction()
      this._lastVersion = -1
      this._syncToolbarGroups()
    })
  }

  get commandGroups(): readonly CommandToolbarGroup[] {
    return this._commandGroups
  }

  setCommandGroups(groups: CommandToolbarGroup[]): void {
    this._commandGroups = [...groups]
    this._lastVersion = -1
    if (this.owner) this._syncToolbarGroups()
    this.markNeedsLayout()
  }

  override attach(owner: PipelineOwner): void {
    super.attach(owner)
    this._lastVersion = -1
    this._binding.attach()
  }

  override detach(): void {
    this.resetPointerInteraction()
    this._binding.detach()
    this._lastVersion = -1
    super.detach()
  }

  override performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    if (this.owner && this._binding.sync()) this._lastVersion = -1
    this._syncToolbarGroups()
    super.performLayout(constraints, context)
  }

  override dispose(): void {
    this._states.clear()
    this._binding.detach()
    super.dispose()
  }

  private _syncToolbarGroups(): void {
    const manager = this._binding.resolve()
    if (!manager) {
      this._states.clear()
      super.setGroups([])
      return
    }
    if (this.owner && this._lastVersion === manager.version) return
    this._lastVersion = manager.version
    const states = new Map<string, CommandState>()
    const next = this._resolveToolbarGroups(manager, states)
    const pressed = this.pressedItemId
    if (pressed && this._states.get(pressed)?.command !== states.get(pressed)?.command) this.cancelItemPress()
    this._states = states
    const sameGeometry = this.groups.length === next.length && next.every((group, index) => {
      const previous = this.groups[index]!
      return previous.id === group.id && previous.slot === group.slot && previous.visible === group.visible
        && previous.items.length === group.items.length && group.items.every((item, itemIndex) => {
          const old = previous.items[itemIndex]!
          return old.id === item.id && old.kind === item.kind && old.visible === item.visible
            && old.showLabel === item.showLabel
            && (old.kind === 'separator' || item.kind === 'separator'
              || (old.label === item.label && old.icon === item.icon))
        })
    })
    if (!sameGeometry) { super.setGroups(next); return }
    // Preserve item references shared by the measured layout and overflow menu.
    next.forEach((group, index) => group.items.forEach((item, itemIndex) => {
      Object.assign(this.groups[index]!.items[itemIndex]!, item)
    }))
    this.refreshItemStates()
  }

  protected override buttonIdentity(id: string): unknown {
    return this._states.get(id)?.command
  }

  protected override isItemExecuting(id: string): boolean {
    return this._states.get(id)?.executing === true
  }

  protected override get reportButtonSource(): boolean { return true }

  private _resolveToolbarGroups(manager: CommandManager, states: Map<string, CommandState>): ToolbarGroup[] {
    return this._commandGroups.map(group => ({
      id: group.id,
      slot: group.slot,
      visible: group.visible,
      items: group.items.flatMap<ToolbarItem>(item => {
        if (item.kind === 'separator') {
          return [{ id: item.id ?? `${group.id}:separator`, kind: 'separator' as const }]
        }
        const { commandId } = item
        const state = manager.evaluate(commandId, { source: this })
        if (!state.visible) return []
        const id = item.id ?? commandId
        const definition = state.command
        states.set(id, state)
        return [{
          id,
          kind: 'button' as const,
          label: item.label ?? state.title,
          icon: resolveCommandIcon(item.icon, state.icon),
          variant: item.variant,
          disabled: !state.enabled,
          tooltip: this._resolveTooltip(item, state),
          showLabel: item.showLabel,
          onClick: source => {
            if (this._binding.resolve() !== manager || manager.resolveScope(this).get(commandId) !== definition) return
            manager.executeFromUI(commandId, { source: this, trigger: source === 'keyboard' ? 'keyboard' : 'click' })
          },
        }]
      }),
    }))
  }

  private _resolveTooltip(item: CommandToolbarCommandItem, state: CommandState): string | undefined {
    return item.tooltip ?? state.reason ?? state.description
  }
}
