import type { RenderBox } from '../layout/render_box'
import { RenderStackPanel } from '../layout/render_flex'
import { RenderBorder } from './border'
import { RenderButton } from './button'
import type { CodeEditorDiagnostic } from './code_editor'

/** Shared shell only. Insertion, evaluation and confirmation belong to each editor. */
export function expressionEditorLayout(options: {
  tree: RenderBox
  treeWidth: number
  editor: RenderBox
  diagnostics: RenderBox
  preview: RenderBox
  hint?: RenderBox
  insert: () => void
  locate?: () => void
  actions: RenderButton[]
  cancel: () => void
}) {
  const root = new RenderStackPanel({ orientation: 'vertical', spacing: 10, crossAxisAlignment: 'stretch' })
  const area = new RenderStackPanel({ orientation: 'horizontal', spacing: 10, crossAxisAlignment: 'stretch' })
  const sidebar = new RenderStackPanel({ orientation: 'vertical', spacing: 8, crossAxisAlignment: 'stretch' })
  sidebar.addChild(options.tree, 1)
  function button(label: string, onClick: () => void) {
    const action = new RenderButton({ label, onClick })
    action.height = 30
    sidebar.addChild(action)
  }
  if (options.locate) button('定位字段', options.locate)
  button('插入', options.insert)
  const border = new RenderBorder({ background: 'panel', padding: 0, child: sidebar })
  border.width = options.treeWidth
  area.addChild(border)
  area.addChild(options.editor, 1)
  root.addChild(area, 1)
  for (const child of [options.diagnostics, options.preview]) {
    root.addChild(new RenderBorder({ background: 'muted', padding: 8, child }))
  }
  if (options.hint) root.addChild(options.hint)
  const actions = new RenderStackPanel({ orientation: 'horizontal', spacing: 8, mainAxisAlignment: 'end' })
  for (const action of options.actions) actions.addChild(action)
  actions.addChild(new RenderButton({ label: '取消', onClick: options.cancel }))
  actions.height = 34
  root.addChild(actions)
  return root
}

export function expressionDiagnosticSummary(diagnostics: readonly CodeEditorDiagnostic[], success: string): string {
  return diagnostics.length ? `${diagnostics.length} 个问题：${diagnostics[0]!.message}` : success
}
