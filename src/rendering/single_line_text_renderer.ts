import type { TextInputController } from '../core/text_input_controller'
import { resolveSingleLineEditableTextLayout } from '../core/single_line_text_input'
import type { Color } from '../theme/theme'
import { DrawList } from './draw_list'

export interface SingleLineTextRendererOptions {
  dl: DrawList
  controller: TextInputController
  displayText: string
  measureText: (text: string) => number
  fontSize: number
  fontFamily: string
  textX: number | { contentX: number; contentWidth: number; align: 'left' | 'center' | 'right' }
  textY: number
  lineTop: number
  lineBottom: number
  textColor: Color
  selectionBg: Color
  caretColor: Color
  compositionTextColor: Color
  compositionUnderlineColor: Color
  placeholder?: string
  placeholderColor?: Color
  showSelection?: boolean
  showCaret?: boolean
}

export function resolveSingleLineTextOriginX(opts: {
  contentX: number
  contentWidth: number
  textWidth: number
  align: 'left' | 'center' | 'right'
}): number {
  const available = Math.max(0, opts.contentWidth)
  if (opts.textWidth >= available) return opts.contentX
  if (opts.align === 'right') return opts.contentX + available - opts.textWidth
  if (opts.align === 'center') return opts.contentX + (available - opts.textWidth) / 2
  return opts.contentX
}

/** Returns the trailing X for adjacent units without a second measurement. */
export function paintSingleLineEditableText(options: SingleLineTextRendererOptions): number {
  const {
    dl,
    controller,
    displayText,
    measureText,
    fontSize,
    fontFamily,
    textX: origin,
    textY,
    lineTop,
    lineBottom,
    textColor,
    selectionBg,
    caretColor,
    compositionTextColor,
    compositionUnderlineColor,
    placeholder,
    placeholderColor,
    showSelection = true,
    showCaret = true,
  } = options

  const hasLine = lineBottom > lineTop
  const layout = resolveSingleLineEditableTextLayout({
    controller,
    font: (showCaret && controller.cursorVisible) || controller.composing ||
      (showSelection && controller.selStart !== controller.selEnd) ? options : undefined,
    displayText,
    measureText,
  })

  const textX = typeof origin === 'number' ? origin
    : resolveSingleLineTextOriginX({ ...origin, textWidth: layout.totalWidth }) - controller.scrollX
  const endX = textX + layout.totalWidth

  if (hasLine && showSelection && !layout.compositionText && controller.selStart !== controller.selEnd) {
    const selStart = Math.min(controller.selStart, controller.selEnd)
    const selEnd = Math.max(controller.selStart, controller.selEnd)
    const boxes = layout.geometry?.selection(selStart,selEnd) ?? [{
      left: measureText(displayText.slice(0, selStart)), right: measureText(displayText.slice(0, selEnd)),
    }]
    for (const {left,right} of boxes)
      dl.fillRect(textX + left, lineTop - 1, Math.max(2, right - left), lineBottom - lineTop + 2, selectionBg, 0)
  }

  if (layout.compositionText) {
    const preview = layout.prefix + layout.compositionText + layout.suffix
    const ranges = layout.geometry?.selection(layout.prefix.length,layout.prefix.length + layout.compositionText.length)
    if (ranges?.length && hasLine) {
      // Preserve shaping on both edges of the preedit. Only change the paint clip.
      const piece = (left: number, right: number, color: Color) => {
        if (right <= left) return
        dl.pushClip(textX + left,lineTop - fontSize,right-left,lineBottom-lineTop+2*fontSize)
        try { dl.fillText(preview,textX,textY,color,fontSize,fontFamily,'left','middle') }
        finally { dl.popClip() }
      }
      let start = -fontSize
      for (const {left,right} of ranges) {
        piece(start,left,textColor)
        piece(left,right,compositionTextColor)
        dl.line(textX+left,lineBottom+1,textX+right,lineBottom+1,compositionUnderlineColor,1.5)
        start = right
      }
      piece(start,layout.totalWidth+fontSize,textColor)
      if (showCaret && controller.cursorVisible)
        dl.line(textX+layout.caretOffset,lineTop,textX+layout.caretOffset,lineBottom,caretColor,1.5)
      return endX
    }
    const prefixW = measureText(layout.prefix)
    const compW = measureText(layout.compositionText)

    if (layout.prefix) dl.fillText(layout.prefix, textX, textY, textColor, fontSize, fontFamily, 'left', 'middle')
    dl.fillText(layout.compositionText, textX + prefixW, textY, compositionTextColor, fontSize, fontFamily, 'left', 'middle')
    if (hasLine) dl.line(textX + prefixW, lineBottom + 1, textX + prefixW + compW, lineBottom + 1, compositionUnderlineColor, 1.5)
    if (layout.suffix) dl.fillText(layout.suffix, textX + prefixW + compW, textY, textColor, fontSize, fontFamily, 'left', 'middle')

    if (hasLine && showCaret && controller.cursorVisible) {
      const caretX = textX + layout.caretOffset
      dl.line(caretX, lineTop, caretX, lineBottom, caretColor, 1.5)
    }
    return endX
  }

  if (displayText.length > 0) {
    dl.fillText(displayText, textX, textY, textColor, fontSize, fontFamily, 'left', 'middle')
  } else if (placeholder && placeholderColor) {
    dl.fillText(placeholder, textX, textY, placeholderColor, fontSize, fontFamily, 'left', 'middle')
  }

  if (hasLine && showCaret && controller.cursorVisible) {
    const caretX = textX + layout.caretOffset
    dl.line(caretX, lineTop, caretX, lineBottom, caretColor, 1.5)
  }
  return endX
}
