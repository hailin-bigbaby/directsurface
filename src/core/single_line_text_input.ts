import { hitTestGrapheme } from './grapheme'
import { editGeometry, type EditFont, type EditGeometry } from './edit_geometry'
import type { TextInputController } from './text_input_controller'
import { resolveWordSelectionRange, type TextSelectionRange } from './text_selection'

export interface SingleLineEditableTextLayout {
  prefix: string
  compositionText: string
  suffix: string
  totalWidth: number
  caretOffset: number
  geometry?: EditGeometry
}

export function resolveSingleLineEditableTextLayout(opts: {
  controller: TextInputController
  displayText: string
  font?: EditFont
  measureText: (text: string) => number
}): SingleLineEditableTextLayout {
  const { controller, displayText, measureText } = opts
  const compositionText = controller.composing ? controller.compositionText : ''
  const selected = controller.selStart !== controller.selEnd
  const start = selected ? Math.min(controller.selStart, controller.selEnd) : controller.cursorPos
  const end = selected ? Math.max(controller.selStart, controller.selEnd) : controller.cursorPos
  const prefix = compositionText ? displayText.slice(0, start) : displayText
  const suffix = compositionText ? displayText.slice(end) : ''
  const preview = compositionText ? prefix + compositionText + suffix : displayText
  const edge = compositionText ? prefix.length + compositionText.length : controller.cursorPos
  const totalWidth = measureText(preview)
  const geometry = editGeometry(controller, preview, opts.font, totalWidth,
    !!compositionText || edge < preview.length || selected)
  const caretOffset = geometry?.caret(edge) ??
    (edge === preview.length ? totalWidth : measureText(preview.slice(0, edge)))
  return { prefix, compositionText, suffix, totalWidth, geometry, caretOffset }
}

export interface SingleLineTextInputDelegate {
  controller: TextInputController
  getDisplayText: () => string
  getFont?: () => EditFont | undefined
  /** Original text for same-length masking, e.g. password fields. */
  getSourceText?: () => string
  measureText: (text: string) => number
  getViewportWidth: () => number
  getViewportOffsetX?: (textWidth: number) => number
  getTextOrigin: () => { x: number; y: number }
}

export interface SingleLineCursorRevealResult {
  scrollChanged: boolean
  unrevealedLeft: number
  unrevealedRight: number
}

export interface SingleLineSelectionOptions {
  extend?: boolean
  syncComposer?: boolean
}

export class SingleLineTextInput {
  private readonly _delegate: SingleLineTextInputDelegate

  constructor(delegate: SingleLineTextInputDelegate) {
    this._delegate = delegate
  }

  localXFromGlobal(globalX: number): number {
    const { x } = this._delegate.getTextOrigin()
    return globalX - x + this._delegate.controller.scrollX
  }

  private _hit(localX: number) {
    const display = this._delegate.getDisplayText()
    const text = this._delegate.getSourceText?.() ?? display
    if (text === display && this._delegate.getFont) {
      const line = editGeometry(this._delegate.controller, display, this._delegate.getFont(),
        this._delegate.measureText(display), true)
      if (line) return line.hit(localX)
    }
    return hitTestGrapheme(text, localX, end => this._delegate.measureText(display.slice(0, end)))
  }

  hitCharIndex(localX: number): number {
    return this._hit(localX).caret
  }

  hitCharIndexFromGlobal(globalX: number): number {
    return this.hitCharIndex(this.localXFromGlobal(globalX))
  }

  hitCharacterIndexFromGlobal(globalX: number): number | null {
    return this._hit(this.localXFromGlobal(globalX)).character
  }

  selectWordFromGlobal(
    globalX: number,
    opts: { syncComposer?: boolean; text?: string } = {},
  ): TextSelectionRange | null {
    const text = opts.text ?? this._delegate.getDisplayText()
    const characterIndex = this.hitCharacterIndexFromGlobal(globalX)
    if (characterIndex === null) return null
    const range = resolveWordSelectionRange(text, characterIndex)
    if (!range) return null
    this._delegate.controller.setSelection(range.start, range.end, {
      cursorPos: range.end,
      syncComposer: opts.syncComposer,
    })
    return range
  }

  setSelectionFromGlobal(globalX: number, opts: SingleLineSelectionOptions = {}): number {
    return this.setSelectionFromLocal(this.localXFromGlobal(globalX), opts)
  }

  setSelectionFromLocal(localX: number, opts: SingleLineSelectionOptions = {}): number {
    const charIdx = this.hitCharIndex(localX)
    if (opts.extend) {
      this._delegate.controller.extendSelection(charIdx, {
        cursorPos: charIdx,
        syncComposer: opts.syncComposer,
      })
    } else {
      this._delegate.controller.setSelection(charIdx, charIdx, {
        cursorPos: charIdx,
        syncComposer: opts.syncComposer,
      })
    }
    return charIdx
  }

  layout(): SingleLineEditableTextLayout {
    const d = this._delegate
    return resolveSingleLineEditableTextLayout({ controller: d.controller, font: d.getFont?.(), displayText: d.getDisplayText(), measureText: d.measureText })
  }

  scrollToCursor(layout = this.layout()): SingleLineCursorRevealResult {
    const controller = this._delegate.controller
    const cursorX = layout.caretOffset
    const rawViewportOffsetX = this._delegate.getViewportOffsetX?.(layout.totalWidth) ?? 0
    const viewportOffsetX = Number.isFinite(rawViewportOffsetX)
      ? Math.max(0, rawViewportOffsetX)
      : 0
    const innerW = this._delegate.getViewportWidth()
    if (!Number.isFinite(innerW) || innerW <= 0) {
      const cursorViewportX = cursorX - controller.scrollX
      return {
        scrollChanged: false,
        unrevealedLeft: Math.max(0, viewportOffsetX - cursorViewportX),
        unrevealedRight: Math.max(0, cursorViewportX - viewportOffsetX),
      }
    }
    const viewportRight = viewportOffsetX + innerW - 2

    const contentWidth = layout.totalWidth
    const maxScrollX = Math.max(0, contentWidth - innerW + 2)
    let scrollX = Math.min(controller.scrollX, maxScrollX)

    if (cursorX - scrollX > viewportRight) scrollX = cursorX - viewportRight
    if (cursorX - scrollX < viewportOffsetX) {
      scrollX = Math.max(0, cursorX - viewportOffsetX - 4)
    }

    const beforeScrollX = controller.scrollX
    controller.setScrollX(Math.min(scrollX, maxScrollX))
    const revealedCursorX = cursorX - controller.scrollX
    return {
      scrollChanged: controller.scrollX !== beforeScrollX,
      unrevealedLeft: Math.max(0, viewportOffsetX - revealedCursorX),
      unrevealedRight: Math.max(0, revealedCursorX - viewportRight),
    }
  }

  updateComposerPosition(): void {
    const controller = this._delegate.controller
    const charIndex = controller.selStart !== controller.selEnd
      ? controller.selStart
      : controller.cursorPos
    this.updateComposerPositionAt(charIndex)
  }

  updateComposerPositionAt(charIndex: number): void {
    const controller = this._delegate.controller
    const { x, y } = this._delegate.getTextOrigin()
    const displayText = this._delegate.getDisplayText()
    const layout = resolveSingleLineEditableTextLayout({
      controller,
      font: this._delegate.getFont?.(),
      displayText,
      measureText: this._delegate.measureText,
    })
    const cursorOffsetX = (
      layout.compositionText
        ? layout.caretOffset
        : layout.geometry?.caret(charIndex) ?? this._delegate.measureText(displayText.slice(0, charIndex))
    ) - controller.scrollX

    controller.updateComposerPosition(x + cursorOffsetX, y)
  }
}
