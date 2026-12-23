import { cloneSignatureHelp } from './code_editor_signature_help_session'
import type { BoxConstraints, LayoutContext, Offset, RenderObject } from '../core/render_object'
import { TextMeasurer } from '../core/text_measurer'
import { DrawList } from '../rendering/draw_list'
import type { PaintContext } from '../rendering/paint_context'
import { resolveThemeTypography } from '../theme/theme'
import { RenderBox } from '../layout/render_box'
import type { CodeEditorSignatureHelp } from './code_editor'
import {
  layoutCodeEditorSignatureHelp,
  type CodeEditorSignatureHelpLayout,
} from './code_editor_signature_help_layout'

const SIGNATURE_LINE_HEIGHT = 20

export interface CodeEditorSignatureTooltipContentDebugState {
  lines: readonly string[]
  truncated: boolean
}

export class RenderCodeEditorSignatureTooltipContent extends RenderBox {
  private readonly _help: CodeEditorSignatureHelp
  private _layout: CodeEditorSignatureHelpLayout | null = null

  constructor(help: CodeEditorSignatureHelp) {
    super()
    this._help = cloneSignatureHelp(help)
  }

  debugState(): CodeEditorSignatureTooltipContentDebugState {
    return {
      lines: this._layout?.lines.map(line => line.text) ?? [],
      truncated: this._layout?.truncated ?? false,
    }
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    const typography = resolveThemeTypography(context.theme)
    this._layout = layoutCodeEditorSignatureHelp(
      this._help,
      { width: constraints.maxWidth, height: Math.min(240, constraints.maxHeight) },
      {
        fontFamily: context.theme.fontFamily,
        codeFontFamily: typography.monoFontFamily,
        lineHeight: SIGNATURE_LINE_HEIGHT,
        signatureFontSize: 13, bodyFontSize: 13,
      },
      {
        contentPadding: 0,
        edgeGap: 0,
        maxWidth: Number.POSITIVE_INFINITY,
      },
    )
    this.size = this._layout
      ? { width: this._layout.width, height: this._layout.height }
      : { width: 0, height: 0 }
  }

  performPaint(context: PaintContext, offset: Offset): void {
    if (!this._layout) return
    const dl = new DrawList(context)
    const theme = context.theme
    for (let index = 0; index < this._layout.lines.length; index += 1) {
      const line = this._layout.lines[index]!
      const color = line.kind === 'active-signature'
        ? theme.textPrimary
        : line.kind === 'parameter'
          ? theme.textAccent
          : theme.textSecondary
      if (line.kind === 'parameter') {
        const name = this._help.signatures[this._help.activeSignature]?.parameters[this._help.activeParameter]?.label
        const start = name ? line.text.lastIndexOf(name) : -1
        if (name && start >= 0) {
          const x = offset.x + TextMeasurer.measureWidth(line.text.slice(0, start), line.fontSize, line.fontFamily, line.fontWeight)
          const y = offset.y + (index + 1) * SIGNATURE_LINE_HEIGHT - 2
          dl.line(x, y, x + TextMeasurer.measureWidth(name, line.fontSize, line.fontFamily, line.fontWeight), y, color)
        }
      }
      dl.fillText(
        line.text,
        offset.x,
        offset.y + index * SIGNATURE_LINE_HEIGHT + SIGNATURE_LINE_HEIGHT / 2,
        color,
        line.fontSize,
        line.fontFamily,
        'left',
        'middle',
        line.fontWeight,
      )
    }
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}
}
