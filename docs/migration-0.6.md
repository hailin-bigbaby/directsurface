# DirectSurface 0.6 migration guide

## Input sizing and feedback

Use layout `height` in place of `fieldHeight` when a fixed height is necessary. Omit it to follow the theme. The parent can constrain the final height. For a multiline editor, the character count occupies space inside that height.

Move the editor's `helperText` to a wrapping `RenderFormField`. Use `status` and `message` on the field for validation. With inline feedback, a validation message temporarily replaces the hint. Allow the wrapper to grow vertically.

```ts
import { RenderFormField, RenderTextBox } from 'directsurface'

const editor = new RenderTextBox({ placeholder: 'Project name' })
editor.height = 32
const field = new RenderFormField({
  child: editor,
  helperText: 'Use a short, unique name.',
  validationDisplay: 'inline',
})
field.status = 'error'
field.message = 'This name is taken.'
```

Remove imports of `supportsValueEditorHelperText` and `ValueEditorHelperTextCapability`. Code that accepts multiple editor types can put the hint on their common field wrapper.

## Themes

The existing ImGui theme names remain available with updated colors and metrics. Check layouts that depend on fixed text widths, popup positions or row heights. Use `SlateLightTheme`, `PorcelainLightTheme` or `ObsidianDarkTheme` for presets.

```ts
import { createSeedTheme, withThemeDensity } from 'directsurface'

const theme = createSeedTheme({ mode: 'light', accentHue: 248, neutralTone: 'slate' })
const compact = withThemeDensity(theme, 'compact')
```

Pass the result to the app host's `setTheme` method. Density options are `compact`, `standard` and `comfortable`.

## 中文迁移要点

- 删除编辑器上的 `fieldHeight`。固定高度使用 `height`，默认高度跟随主题。多行输入框的字数统计占用控件内部空间。
- 将 `helperText` 移至外层 `RenderFormField`。校验使用 `status` 和 `message`，行内错误会暂时替代提示。给外层留出自动增高的空间。
- 删除对 `supportsValueEditorHelperText` 和 `ValueEditorHelperTextCapability` 的依赖。
- 旧主题名称仍可使用。默认配色和尺寸已更新，建议复查固定宽度的文本、菜单定位和行高。使用上面的示例独立切换界面密度。
