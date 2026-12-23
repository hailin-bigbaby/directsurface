import type { RenderBoxOptions } from '../layout/render_box'
import type { FormFieldStatus } from './form_field_shell'
import { RenderTextBox } from './text_field'

export class RenderSearchBox extends RenderTextBox {
  static override debugTypeName = 'RenderSearchBox'
  onSearch?: (value: string) => void

  constructor(options: RenderBoxOptions & {
    value: string
    placeholder?: string
    onChange?: (value: string) => void
    onSearch?: (value: string) => void
    onKeyDown?: (event: KeyboardEvent) => boolean | void
    readonly?: boolean
    disabled?: boolean
    status?: FormFieldStatus
    clearable?: boolean
    maxLength?: number
  }) {
    super({
      ...options,
      placeholder: options.placeholder ?? '搜索...',
      onSubmit: () => this.search(),
      clearable: options.clearable ?? true,
      trailingIcon: 'search',
    })
    this.onSearch = options.onSearch
    this.onTrailingIconClick = () => this.search()
  }

  protected override shouldBlurOnSubmit(): boolean {
    return false
  }

  search(): void {
    this.onSearch?.(this.value)
  }
}
