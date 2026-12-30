import type { FormFieldStatus } from './form_field_shell'
import type { RenderBoxOptions } from '../layout/render_box'
import { RenderTextBox, type TextBoxIcon } from './text_field'

export class RenderPasswordField extends RenderTextBox {
  static override debugTypeName = 'RenderPasswordField'
  private _revealed: boolean
  protected override get secureInputSession(): boolean { return true }
  onRevealChange?: (revealed: boolean) => void

  constructor(options: RenderBoxOptions & {
    value: string
    placeholder?: string
    onChange?: (value: string) => void
    onSubmit?: (value: string) => void
    onBlur?: (value: string) => void
    readonly?: boolean
    disabled?: boolean
    status?: FormFieldStatus
    prefixIcon?: TextBoxIcon
    suffixIcon?: TextBoxIcon
    prefixText?: string
    suffixText?: string
    clearable?: boolean
    maxLength?: number
    revealed?: boolean
    onRevealChange?: (revealed: boolean) => void
  }) {
    super({ ...options, password: !(options.revealed ?? false) })
    this._revealed = options.revealed ?? false
    this.onRevealChange = options.onRevealChange
    this.onTrailingIconClick = () => this.toggleReveal()
    this._syncRevealState()
  }

  get revealed(): boolean {
    return this._revealed
  }

  set revealed(revealed: boolean) {
    if (this._revealed === revealed) return
    this._revealed = revealed
    this._syncRevealState()
    this.onRevealChange?.(revealed)
  }

  showPassword(): void {
    this.revealed = true
  }

  hidePassword(): void {
    this.revealed = false
  }

  toggleReveal(): void {
    this.revealed = !this.revealed
  }

  private _syncRevealState(): void {
    this.password = !this._revealed
    this.trailingIcon = this._revealed ? 'eye-off' : 'eye'
  }
}
