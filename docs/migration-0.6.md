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

## Code editor

**Breaking change.** `RenderCodeEditor.applyTextEdits(edits)` now returns `boolean` instead of `void`. Existing callers can ignore the result. Subclasses that override the method must update their signature and return the actual result. A rejected edit, an empty batch or a transaction without changes returns `false`.

```ts
import { RenderCodeEditor, type CodeEditorTextEdit } from 'directsurface'

class ProjectEditor extends RenderCodeEditor {
  override applyTextEdits(edits: CodeEditorTextEdit[]): boolean {
    return super.applyTextEdits(edits)
  }
}
```

- **Diagnostics.** A failed language service no longer creates an error at the start of the document. Check `diagnosticAnalysis.state` or subscribe to `onDiagnosticAnalysisChange` before treating an empty diagnostics list as a clean result. Inspect `sources` for failures. A partial failure can still include valid diagnostics.
- **Smart Enter.** With `acceptSuggestionOnEnter: 'smart'`, filtering to a different candidate clears the previous confirmation. Select the replacement before pressing Enter to accept it. Otherwise a multiline editor inserts a newline. The default multiline policy remains `'on'`.
- **Read-only transitions.** Switching to read-only invalidates pending format and rename requests. Discarded results return `false` and `[]`, respectively.

See the [CodeEditor guide](components/visualization/code-editor.md) for single-line submission and completion details.

## Themes

The existing ImGui theme names remain available with updated colors and metrics. Check layouts that depend on fixed text widths, popup positions or row heights. Use `SlateLightTheme`, `PorcelainLightTheme` or `ObsidianDarkTheme` for presets.

```ts
import { createSeedTheme, withThemeDensity } from 'directsurface'

const theme = createSeedTheme({ mode: 'light', accentHue: 248, neutralTone: 'slate' })
const compact = withThemeDensity(theme, 'compact')
```

Pass the result to the app host's `setTheme` method. Density options are `compact`, `standard` and `comfortable`.

## 中文迁移要点

- `RenderCodeEditor.applyTextEdits()` 的返回类型从 `void` 改为 `boolean`。旧调用方可以忽略结果，覆写此方法的子类需要按上方示例返回实际写入结果。
- 语言服务失败时检查 `diagnosticAnalysis.state` 和 `sources`。诊断列表为空也可能表示正在分析或服务失败。部分失败时仍会显示成功来源的问题。
- 多行编辑器的智能回车模式下，过滤后如果当前候选改变，需要重新选择才会确认，否则回车换行。默认模式仍为 `'on'`。
- 切换为只读会作废待返回的格式化与重命名请求，分别返回 `false` 和空数组。
- 删除编辑器上的 `fieldHeight`。固定高度使用 `height`，默认高度跟随主题。多行输入框的字数统计占用控件内部空间。
- 将 `helperText` 移至外层 `RenderFormField`。校验使用 `status` 和 `message`，行内错误会暂时替代提示。给外层留出自动增高的空间。
- 删除对 `supportsValueEditorHelperText` 和 `ValueEditorHelperTextCapability` 的依赖。
- 旧主题名称仍可使用。默认配色和尺寸已更新，建议复查固定宽度的文本、菜单定位和行高。使用上面的示例独立切换界面密度。
