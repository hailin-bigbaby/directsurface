import { afterEach, describe, expect, it, vi } from 'vitest'
import { InputComposer } from '../core/input_composer'
import { resolveSingleLineEditableTextLayout } from '../core/single_line_text_input'
import { TextInputController } from '../core/text_input_controller'
import { rgba } from '../theme/theme'
import { PaintContext } from './paint_context'
import { DrawList } from './draw_list'
import {
  paintSingleLineEditableText,
  resolveSingleLineTextOriginX,
} from './single_line_text_renderer'

function inputElement(): HTMLTextAreaElement {
  const ta = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement | null
  if (!ta) throw new Error('InputComposer textarea was not created')
  return ta
}

function createContext() {
  const fillRect = vi.fn()
  const fillText = vi.fn()
  const lineTo = vi.fn()
  const moveTo = vi.fn()
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect,
    strokeRect: vi.fn(),
    fillText,
    measureText: vi.fn(text => ({ width: String(text).length * 8 }) as TextMetrics),
    moveTo,
    lineTo,
    closePath: vi.fn(),
    arc: vi.fn(),
    set fillStyle(_value: string) {},
    get fillStyle() { return '' },
    set strokeStyle(_value: string) {},
    get strokeStyle() { return '' },
    lineWidth: 1,
    font: '',
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'middle' as CanvasTextBaseline,
  } as unknown as CanvasRenderingContext2D
  return { ctx, fillRect, fillText, moveTo, lineTo }
}

afterEach(() => {
  InputComposer.instance.dispose()
  vi.restoreAllMocks()
})

describe('paintSingleLineEditableText', () => {
  it('uses one measurement for alignment, the caret and a trailing unit', () => {
    const { ctx, fillText } = createContext()
    const controller = new TextInputController()
    controller.beginSession({}, '128')
    controller.setSelection(3, 3, { cursorPos: 3 })
    const measureText = vi.fn((s: string) => s.length * 8)
    const color = rgba(0, 0, 0)
    try {
      const end = paintSingleLineEditableText({
        dl: new DrawList(new PaintContext(ctx)), controller, displayText: '128', measureText,
        textX: { contentX: 10, contentWidth: 100, align: 'right' },
        fontSize: 14, fontFamily: 'Arial', textY: 18, lineTop: 6, lineBottom: 24,
        selectionBg: color, textColor: color, caretColor: color,
        compositionTextColor: color, compositionUnderlineColor: color,
      })
      expect(measureText).toHaveBeenCalledTimes(1)
      expect(fillText).toHaveBeenCalledWith('128', 86, 18)
      expect(end).toBe(110)
    } finally { controller.dispose() }
  })

  it('resolves aligned origins without shifting overflowing text', () => {
    expect(resolveSingleLineTextOriginX({ contentX: 10, contentWidth: 100, textWidth: 20, align: 'right' })).toBe(90)
    expect(resolveSingleLineTextOriginX({ contentX: 10, contentWidth: 100, textWidth: 20, align: 'center' })).toBe(50)
    expect(resolveSingleLineTextOriginX({ contentX: 10, contentWidth: 100, textWidth: 120, align: 'right' })).toBe(10)
  })

  it('splits text into prefix, composition, and suffix when IME updates in the middle', () => {
    const controller = new TextInputController()
    controller.beginSession({}, 'abcdef')
    controller.setSelection(2, 2, { cursorPos: 2, syncComposer: true })

    const ta = inputElement()
    ta.dispatchEvent(new CompositionEvent('compositionstart'))
    ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: '中' }))

    expect(resolveSingleLineEditableTextLayout({
      controller,
      displayText: 'abcdef',
      measureText: text => text.length * 8,
    }).totalWidth).toBe(56)

    const { ctx, fillText, moveTo, lineTo } = createContext()
    const dl = new DrawList(new PaintContext(ctx))

    paintSingleLineEditableText({
      dl,
      controller,
      displayText: 'abcdef',
      measureText: text => text.length * 8,
      fontSize: 14,
      fontFamily: 'sans-serif',
      textX: 10,
      textY: 20,
      lineTop: 6,
      lineBottom: 24,
      textColor: rgba(255, 255, 255),
      selectionBg: rgba(80, 120, 255, 0.35),
      caretColor: rgba(255, 255, 255),
      compositionTextColor: rgba(255, 255, 255, 0.6),
      compositionUnderlineColor: rgba(255, 255, 255),
    })

    expect(fillText.mock.calls.map(call => [call[0], call[1], call[2]])).toEqual([
      ['ab', 10, 20],
      ['中', 26, 20],
      ['cdef', 34, 20],
    ])
    expect(moveTo).toHaveBeenCalledWith(26, 25)
    expect(lineTo).toHaveBeenCalledWith(34, 25)
    expect(moveTo).toHaveBeenCalledWith(34, 6)
    expect(lineTo).toHaveBeenCalledWith(34, 24)

    controller.dispose()
  })

  it('replaces selected text with the active IME composition', () => {
    const controller = new TextInputController()
    controller.beginSession({}, '2')
    controller.setSelection(0, 1, { cursorPos: 1, syncComposer: true })

    const ta = inputElement()
    ta.dispatchEvent(new CompositionEvent('compositionstart'))
    ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: '中' }))

    expect(resolveSingleLineEditableTextLayout({
      controller,
      displayText: '2',
      measureText: text => text.length * 8,
    })).toMatchObject({
      prefix: '',
      compositionText: '中',
      suffix: '',
      totalWidth: 8,
      caretOffset: 8,
    })

    const { ctx, fillRect, fillText, moveTo, lineTo } = createContext()
    const dl = new DrawList(new PaintContext(ctx))

    paintSingleLineEditableText({
      dl,
      controller,
      displayText: '2',
      measureText: text => text.length * 8,
      fontSize: 14,
      fontFamily: 'sans-serif',
      textX: 10,
      textY: 20,
      lineTop: 6,
      lineBottom: 24,
      textColor: rgba(255, 255, 255),
      selectionBg: rgba(80, 120, 255, 0.35),
      caretColor: rgba(255, 255, 255),
      compositionTextColor: rgba(255, 255, 255, 0.6),
      compositionUnderlineColor: rgba(255, 255, 255),
    })

    expect(fillText.mock.calls.map(call => [call[0], call[1], call[2]])).toEqual([
      ['中', 10, 20],
    ])
    expect(fillRect).not.toHaveBeenCalled()
    expect(moveTo).toHaveBeenCalledWith(18, 6)
    expect(lineTo).toHaveBeenCalledWith(18, 24)

    controller.dispose()
  })
})

it('does not draw a reversed caret in a very short editor', () => {
  const controller = new TextInputController()
  const { ctx, lineTo } = createContext()
  const color = rgba(255, 255, 255)
  paintSingleLineEditableText({
    dl: new DrawList(new PaintContext(ctx)), controller, displayText: 'a', measureText: () => 8,
    fontSize: 14, fontFamily: 'sans-serif', textX: 0, textY: 3, lineTop: 4, lineBottom: 2,
    textColor: color, selectionBg: color, caretColor: color,
    compositionTextColor: color, compositionUnderlineColor: color,
  })
  expect(lineTo).not.toHaveBeenCalled()
  controller.dispose()
})
