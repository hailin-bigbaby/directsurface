import type { PointerEvent } from '../gestures/hit_test'
import { TooltipManager, TooltipService } from './tooltip'
import type { RenderBoxOptions } from '../layout/render_box'
import type { CommandManager, CommandState, CommandTrigger } from '../core/command'
import type { BoxConstraints, LayoutContext, PipelineOwner } from '../core/render_object'
import type { IconName } from './icon'
import { CommandBinding, resolveCommandIcon } from './command_binding'
import { RenderButton } from './button'
import type { ButtonVariant } from '../theme/component_styles'

export interface RenderCommandButtonOptions extends RenderBoxOptions {
  commandId: string
  commandManager?: CommandManager
  label?: string
  tooltip?: string
  variant?: ButtonVariant
  icon?: IconName | null
}

export class RenderCommandButton extends RenderButton {
  static override debugTypeName = 'RenderCommandButton'
  readonly commandId: string

  private readonly _binding: CommandBinding
  private readonly _explicitIcon?: IconName | null
  private readonly _explicitLabel?: string
  private readonly _explicitTooltip?: string
  private _lastVersion = -1
  private _lastState?: CommandState

  constructor(options: RenderCommandButtonOptions) {
    super({
      ...options,
      icon: resolveCommandIcon(options.icon),
      label: options.label ?? options.commandId,
      disabled: true,
    })
    this.commandId = options.commandId
    this._explicitIcon = options.icon
    this._binding = new CommandBinding(this, options.commandManager, rebound => {
      if (rebound) this.resetPointerInteraction()
      this._lastVersion = -1
      this.refreshCommandState(true)
      this.markNeedsLayout()
    })
    this._explicitLabel = options.label
    this._explicitTooltip = options.tooltip
    this.onClick = () => {
      this._dispatchCommand('click')
    }
  }

  get commandState(): CommandState | undefined {
    this.refreshCommandState()
    return this._lastState
  }

  override attach(owner: PipelineOwner): void {
    super.attach(owner)
    this._lastVersion = -1
    this._binding.attach()
    this.refreshCommandState(true)
  }

  override detach(): void {
    this.resetPointerInteraction()
    this._binding.detach()
    this._lastVersion = -1
    super.detach()
  }

  override performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    this.refreshCommandState()
    if (!this.visible) {
      this.size = { width: 0, height: 0 }
      return
    }
    super.performLayout(constraints, context)
  }

  protected override get keepFocusDuringLoading(): boolean {
    return this._lastState?.executing === true
  }

  override onPointerUp(event: PointerEvent): void {
    if (this._interaction.isPressed) this.refreshCommandState(true)
    super.onPointerUp(event)
  }

  override onKeyDown(event: KeyboardEvent): boolean {
    if (event.key !== 'Enter' && event.key !== ' ') return false
    if (!this.refreshCommandState()) return false
    event.preventDefault()
    if (!event.repeat) this._dispatchCommand('keyboard', event)
    return true
  }

  private _dispatchCommand(trigger: CommandTrigger, event?: unknown): void {
    const manager = this._binding.resolve()
    if (!manager) return
    this.refreshCommandState(true)
    manager.executeFromUI(this.commandId, { source: this, trigger, event })
  }

  async executeCommand(trigger: CommandTrigger = 'api', event?: unknown): Promise<unknown> {
    const manager = this._binding.resolve()
    if (!manager) return undefined
    this.refreshCommandState(true)
    return manager.execute(this.commandId, { source: this, trigger, event })
  }

  refreshCommandState(force = false): boolean {
    if (this.owner && this._binding.sync()) force = true
    const manager = this._binding.resolve()
    if (!manager) {
      this._lastVersion = -1
      this._lastState = undefined
      this.setLeadingIcon(resolveCommandIcon(this._explicitIcon))
      this.visible = true
      this.setDisabled(true)
      this.setLoading(false)
      return false
    }
    if (!force && this.owner && this._lastVersion === manager.version && this._lastState) return this._lastState.visible && this._lastState.enabled
    const state = manager.evaluate(this.commandId, { source: this })
    this._lastVersion = manager.version
    if (this._lastState?.command !== state.command && this._interaction.isPressed) this.resetPointerInteraction()
    this._lastState = state
    this.setLeadingIcon(resolveCommandIcon(this._explicitIcon, state.icon))
    const nextLabel = this._explicitLabel ?? state.title
    if (this.label !== nextLabel) this.label = nextLabel
    const tooltip = this._explicitTooltip ?? state.reason ?? state.description ?? ''
    if (tooltip !== this.tooltip) {
      this.tooltip = tooltip
      const service = TooltipService.currentOrNull
      if (service instanceof TooltipManager) service.updateForTarget(this, tooltip)
    }
    this.visible = state.visible
    this.setButtonState(!state.enabled, state.executing)
    return state.visible && state.enabled
  }
}
