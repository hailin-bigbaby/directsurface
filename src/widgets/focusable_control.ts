import type { Offset } from '../core/render_object'
import { FocusManager, FocusRegistration, type Focusable } from '../core/focus_manager'
import { runCleanupSteps } from '../core/disposable'
import { InteractiveStateController } from '../core/interactive_state_controller'
import { RenderBox, type RenderBoxOptions } from '../layout/render_box'
import { DrawList } from '../rendering/draw_list'
import type { Color } from '../theme/theme'

export interface ControlInteractionSnapshot {
  hovered: boolean
  pressed: boolean
  focused: boolean
  disabled: boolean
}

export abstract class FocusableControl extends RenderBox implements Focusable {
  static override debugTypeName = 'FocusableControl'
  protected readonly _interaction: InteractiveStateController
  private readonly _focusRegistration = new FocusRegistration(this)

  protected constructor(opts?: RenderBoxOptions & { disabled?: boolean }) {
    super(opts)
    this._interaction = new InteractiveStateController({ disabled: opts?.disabled ?? false })
    this._syncFocusRegistration()
  }

  get isFocused(): boolean {
    return this._interaction.isFocused
  }

  get isFocusVisible(): boolean {
    return this.isFocused && FocusManager.keyboardFocusVisible
  }

  override cursorAt(_position: Offset): string | undefined {
    return this.isDisabled ? this.inactiveCursor() : this.cursor
  }

  protected get isDisabled(): boolean {
    return this._interaction.isDisabled
  }

  focusIn(): void {
    if (this._interaction.isDisabled) return
    if (!this._interaction.focus()) return
    runCleanupSteps([
      () => this.onFocusChanged(true),
      () => this.markNeedsPaint(),
    ])
  }

  focusOut(): void {
    if (!this._interaction.blur()) return
    runCleanupSteps([
      () => this.onFocusChanged(false),
      () => this.markNeedsPaint(),
    ])
  }

  requestFocus(): boolean {
    if (this._interaction.isDisabled) return false
    if (typeof window === 'undefined') return false
    FocusManager.instance.setFocus(this)
    return this.isFocused
  }

  blur(): void {
    if (typeof window === 'undefined') {
      this.focusOut()
      return
    }
    FocusManager.instance.clearFocusOf(this)
  }

  protected setDisabledState(disabled: boolean): boolean {
    const previous: ControlInteractionSnapshot = {
      hovered: this._interaction.isHovered,
      pressed: this._interaction.isPressed,
      focused: this._interaction.isFocused,
      disabled: this._interaction.isDisabled,
    }
    if (previous.disabled === disabled) return false

    runCleanupSteps([
      () => {
        if (disabled && previous.focused) this.focusOut()
      },
      () => {
        if (disabled) this._interaction.disable()
        else this._interaction.enable()
      },
      () => this._syncFocusRegistration(),
      () => this.owner?.invalidateCursor(this),
      () => this.onDisabledStateChanged(disabled, previous),
      () => this.markNeedsPaint(),
    ])
    return true
  }

  protected onFocusChanged(_focused: boolean): void {}

  protected onDisabledStateChanged(_disabled: boolean, _previous: ControlInteractionSnapshot): void {}

  protected override onVisibilityChanged(visible: boolean): void {
    runCleanupSteps([
      () => {
        if (!visible && this.isFocused) this.focusOut()
      },
      () => this._syncFocusRegistration(),
    ])
  }

  private _syncFocusRegistration(): void {
    this._focusRegistration.sync(!this._interaction.isDisabled && this.visible)
  }

  override dispose(): void {
    runCleanupSteps([
      () => {
        if (this.isFocused) this.focusOut()
      },
      () => this._focusRegistration.release(),
      () => super.dispose(),
    ])
  }
}

export function paintFocusRing(
  dl: DrawList,
  color: Color,
  x: number,
  y: number,
  width: number,
  height: number,
  borderRadius: number,
): void {
  if (!FocusManager.keyboardFocusVisible || width <= 2 || height <= 2) return
  dl.focusHalo(x, y, width, height, color, borderRadius, {
    ringWidth: 1.5,
    haloWidth: 3.5,
    haloAlpha: Math.min(0.24, Math.max(0.14, color.a * 0.2)),
    inset: 0.5,
  })
}
