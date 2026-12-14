// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { InputComposer } from '../core/input_composer'
import { PopupManager } from '../core/popup_manager'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { TextMeasurer } from '../core/text_measurer'
import { deriveTextInputStyle } from '../theme/component_styles'
import { RenderTextArea } from './text_area'

const constraints = { minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 120 }
function inputElement(): HTMLTextAreaElement {
  const input = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement | null
  if (!input) throw new Error('Input composer not created')
  return input
}
function pasteEvent(text: string): ClipboardEvent {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } })
  return event
}
afterEach(() => {
  PopupManager.disposeInstance()
  FocusManager.disposeInstance()
  InputComposer.disposeInstance()
  vi.restoreAllMocks()
})
function createTextRecordingPaintContext(theme = ImGuiDarkTheme) {
  const fillText = vi.fn()
  const rect = vi.fn()
  const ctx = {
    save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(),
    rect, clip: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    fillText, measureText: (text: string) => ({ width: text.length * 8 }),
    moveTo: vi.fn(), lineTo: vi.fn(),
  } as unknown as CanvasRenderingContext2D
  return { context: new PaintContext(ctx, theme), fillText, rect }
}

describe('TextArea input preservation', () => {
  it.each([
    ['😀', 0, ''], ['😀', 1, ''], ['😀', 2, '😀'],
    ['A😀B', 2, 'A'], ['😀AB', 3, '😀A'], ['AB😀', 3, 'AB'],
  ] as const)('does not split a surrogate pair when limiting %s to %s', (value, maxLength, expected) => {
    const area = new RenderTextArea({ value, maxLength })
    expect(area.value).toBe(expected)
    area.maxLength = null
    area.value = value
    area.maxLength = maxLength
    expect(area.value).toBe(expected)
    area.value = value
    expect(area.value).toBe(expected)
    area.dispose()
  })

  it.each([
    ['ABCDE', 5, 2, 2, 'x', 'ABCDE', 2],
    ['ABCDE', 6, 2, 2, 'XYZ', 'ABXCDE', 3],
    ['ABCDE', 5, 1, 3, 'xyz', 'AxyDE', 3],
    ['AB\nCD\nEF', 8, 1, 5, 'XYZLONG', 'AXYZL\nEF', 5],
    ['AB', 3, 1, 1, '😀', 'AB', 1],
    ['AB', 4, 1, 1, '😀Z', 'A😀B', 3],
    ['A😀B', 4, 2, 3, 'XYZ', 'AXYB', 3],
    ['AAAA', 4, 1, 1, 'A', 'AAAA', 1],
    ['', 0, 0, 0, 'X', '', 0],
  ] as const)('preserves nonselected content when pasting into %s', (value, maxLength, start, end, paste, expected, caret) => {
    const onChange = vi.fn()
    const listener = vi.fn()
    const area = new RenderTextArea({ value, maxLength, onChange })
    area.subscribeValueChange(listener)
    ;(area as any)._cursor = (area as any)._posFromFlat(start)
    ;(area as any)._selection.setNormalizedRange(start, end)
    area.focusIn()
    const ta = inputElement()
    ta.dispatchEvent(pasteEvent(paste))
    expect(area.value).toBe(expected)
    expect((area as any)._selection.start).toBe(caret)
    expect((area as any)._selection.end).toBe(caret)
    expect(onChange).toHaveBeenCalledTimes(expected === value ? 0 : 1)
    expect(listener).toHaveBeenCalledTimes(expected === value ? 0 : 1)
    area.dispose()
  })

  it.each(['input', 'composition'] as const)('preserves following lines on over-limit native %s', source => {
    const area = new RenderTextArea({ value: 'AB\nCDE', maxLength: 7 })
    ;(area as any)._cursor = { line: 0, col: 1 }
    ;(area as any)._selection.collapse(1)
    area.focusIn()
    const ta = inputElement()
    if (source === 'composition') ta.dispatchEvent(new CompositionEvent('compositionstart'))
    ta.value = 'AXYZB'
    ta.setSelectionRange(4, 4)
    ta.dispatchEvent(source === 'input' ? new Event('input') : new CompositionEvent('compositionend', { data: 'XYZ' }))
    expect(area.value).toBe('AXB\nCDE')
    expect(ta.value).toBe('AXB')
    expect(ta.selectionStart).toBe(2)
    expect((area as any)._selection.start).toBe(2)
    area.dispose()
  })

  it('rejects an overflowing newline and allows replacement without losing the suffix', () => {
    const onChange = vi.fn()
    const area = new RenderTextArea({ value: 'ABCDE', maxLength: 5, onChange })
    ;(area as any)._cursor = { line: 0, col: 2 }
    ;(area as any)._selection.collapse(2)
    area.focusIn()
    const ta = inputElement()
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    expect(area.value).toBe('ABCDE')
    expect(ta.selectionStart).toBe(2)
    expect(onChange).not.toHaveBeenCalled()
    ;(area as any)._selection.setNormalizedRange(2, 3)
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    expect(area.value).toBe('AB\nDE')
    expect(ta.value).toBe('DE')
    expect(ta.selectionStart).toBe(0)
    expect(onChange).toHaveBeenCalledOnce()
    area.dispose()
  })

  it('repaints a changed placeholder without changing value, layout, or focus', () => {
    const onChange = vi.fn()
    const area = new RenderTextArea({ placeholder: '旧提示', onChange })
    area.layout(constraints)
    area.focusIn()
    const repaint = vi.spyOn(area, 'markNeedsPaint')
    const relayout = vi.spyOn(area, 'markNeedsLayout')
    area.placeholder = '新提示'
    expect(repaint).toHaveBeenCalledOnce()
    expect(relayout).not.toHaveBeenCalled()
    expect(area.isFocused).toBe(true)
    expect(area.value).toBe('')
    expect(onChange).not.toHaveBeenCalled()
    const painted = createTextRecordingPaintContext()
    area.performPaint(painted.context, { x: 0, y: 0 })
    expect(painted.fillText.mock.calls.map(call => call[0])).toContain('新提示')
    expect(painted.fillText.mock.calls.map(call => call[0])).not.toContain('旧提示')
    repaint.mockClear()
    area.placeholder = '新提示'
    expect(repaint).not.toHaveBeenCalled()
    area.dispose()
  })
})

describe('TextArea optional count', () => {
  it('keeps count opt-in and reserves a single stable footer row', () => {
    const area = new RenderTextArea({ value: 'abc', maxLength: 100 })
    const unbounded = { ...constraints, maxHeight: Infinity }
    const style = deriveTextInputStyle(ImGuiDarkTheme)
    area.layout(unbounded)
    const originalHeight = area.size.height
    const painted = createTextRecordingPaintContext()
    area.performPaint(painted.context, { x: 0, y: 0 })
    expect(area.showCount).toBe(false)
    expect(painted.fillText.mock.calls.some(call => call[0] === '3 / 100')).toBe(false)

    area.showCount = true
    expect(area.needsLayout).toBe(true)
    area.layout(unbounded)
    expect(area.size.height).toBe(originalHeight + style.helperGap + style.helperLineHeight)
    area.helperText = '请填写说明'
    area.layout(unbounded)
    expect(area.size.height).toBe(originalHeight + style.helperGap + style.helperLineHeight)
    area.value = 'abcdefghij'
    expect(area.needsLayout).toBe(false)
    painted.fillText.mockClear()
    area.performPaint(painted.context, { x: 0, y: 0 })
    expect(painted.fillText.mock.calls.map(call => call[0])).toContain('10 / 100')
    expect(painted.fillText.mock.calls.map(call => call[0])).toContain('请填写说明')

    area.showCount = false
    area.helperText = ''
    area.layout(unbounded)
    expect(area.size.height).toBe(originalHeight)
    area.dispose()
  })

  it('counts UTF-16 units including newlines and follows runtime length limits', () => {
    const area = new RenderTextArea({ value: '中\n😀', showCount: true })
    area.layout(constraints)
    const painted = createTextRecordingPaintContext()
    const countText = () => {
      painted.fillText.mockClear()
      area.performPaint(painted.context, { x: 0, y: 0 })
      return painted.fillText.mock.calls[0]?.[0]
    }
    expect(countText()).toBe('4')
    area.maxLength = 2
    expect(area.value).toBe('中\n')
    expect(countText()).toBe('2 / 2')
    area.maxLength = 0
    expect(countText()).toBe('0 / 0')
    area.maxLength = null
    expect(countText()).toBe('0')
    area.dispose()
  })

  it.each([ImGuiLightTheme, ImGuiDarkTheme])('keeps error text and count in separate clipped footer regions', theme => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({ value: 'abc', showCount: true, maxLength: 100, status: 'error', helperText: '这是一段很长的错误说明，请修正后再提交' })
    const style = deriveTextInputStyle(theme)
    area.layout({ ...constraints, maxWidth: 220 }, false, { theme })
    expect(area.size.height).toBe(120)
    const painted = createTextRecordingPaintContext(theme)
    area.performPaint(painted.context, { x: 10, y: 20 })
    const helperClip = painted.rect.mock.calls[0]!
    const countClip = painted.rect.mock.calls[1]!
    expect(helperClip[0] + helperClip[2]).toBeLessThanOrEqual(countClip[0])
    expect(countClip[0] + countClip[2]).toBeLessThanOrEqual(230)
    expect(helperClip[1]).toBe(countClip[1])
    expect(countClip[1] + countClip[3]).toBeLessThanOrEqual(140)
    expect(painted.fillText.mock.calls.map(call => call[0])).toContain('3 / 100')
    expect(painted.fillText.mock.calls.map(call => call[0])).toContain(area.helperText)
    expect(countClip[3]).toBeCloseTo(style.helperLineHeight, 0)

    area.layout({ ...constraints, maxWidth: 20 }, false, { theme })
    painted.rect.mockClear()
    painted.fillText.mockClear()
    area.performPaint(painted.context, { x: 0, y: 0 })
    const narrowCountClip = painted.rect.mock.calls[0]!
    expect(narrowCountClip[0]).toBeGreaterThanOrEqual(0)
    expect(narrowCountClip[0] + narrowCountClip[2]).toBeLessThanOrEqual(20)
    expect(painted.fillText.mock.calls.map(call => call[0])).not.toContain(area.helperText)
    area.dispose()
  })

  it('updates count after paste and IME commit without counting composition preview', () => {
    const area = new RenderTextArea({ showCount: true, maxLength: 5 })
    area.layout(constraints)
    area.focusIn()
    const painted = createTextRecordingPaintContext()
    const countText = () => {
      painted.fillText.mockClear()
      area.performPaint(painted.context, { x: 0, y: 0 })
      return painted.fillText.mock.calls[0]?.[0]
    }
    const ta = inputElement()
    ta.dispatchEvent(new CompositionEvent('compositionstart'))
    ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: 'zhong' }))
    expect(countText()).toBe('0 / 5')
    ta.value = '中'
    ta.setSelectionRange(1, 1)
    ta.dispatchEvent(new CompositionEvent('compositionend', { data: '中' }))
    expect(countText()).toBe('1 / 5')
    ta.dispatchEvent(pasteEvent('\nabcdef'))
    expect(area.value).toBe('中\nabc')
    expect(countText()).toBe('5 / 5')
    area.value = ''
    expect(countText()).toBe('0 / 5')
    area.dispose()
  })
})

  it('blocks composer input after readonly is enabled dynamically', () => {
    const onChange = vi.fn()
    const area = new RenderTextArea({
      value: 'open',
      onChange,
    })

    area.focusIn()
    area.readonly = true
    const ta = inputElement()
    ta.value = 'changed'
    ta.dispatchEvent(new Event('input'))

    expect(area.value).toBe('open')
    expect(ta.value).toBe('open')
    expect(onChange).not.toHaveBeenCalled()

    area.dispose()
  })

  it.each(['initial','toggle','empty paste'])('preserves selected text and sends no change for %s', mode => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const onChange = vi.fn()
    const area = new RenderTextArea({value:'alpha beta',readonly:mode==='initial',onChange})
    try {
      area.layout(constraints)
      const padding = deriveTextInputStyle(ImGuiDarkTheme).padding
      area.onDoubleClick({x:padding+4,y:padding+4})
      if (mode==='toggle') area.readonly=true
      const input=inputElement()
      expect(input.readOnly).toBe(mode!=='empty paste')
      const event = mode==='empty paste' ? pasteEvent('') : new KeyboardEvent('keydown',{key:'x',bubbles:true,cancelable:true})
      input.dispatchEvent(event)
      expect(area.value).toBe('alpha beta')
      expect(input.value.slice(input.selectionStart,input.selectionEnd)).toBe('alpha')
      expect(onChange).not.toHaveBeenCalled()
      if (mode==='empty paste') expect(event.defaultPrevented).toBe(true)
      area.readonly=false
      expect(input.readOnly).toBe(false)
    } finally {area.dispose()}
  })


  it('replaces the current selected range when typing text', () => {
    const onChange = vi.fn()
    const area = new RenderTextArea({
      value: 'hello\nworld',
      onChange,
    })

    area.layout(constraints)
    area.focusIn()
    ;(area as any)._selection.setNormalizedRange(1, 8)
    ;(area as any)._cursor = { line: 1, col: 2 }

    ;(area as any)._syncToComposer()
    inputElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'X', bubbles: true, cancelable: true }))
    const ta = inputElement()
    expect(area.value).toBe('hello\nworld')
    expect(onChange).not.toHaveBeenCalled()

    ta.value = 'hXrld'
    ta.setSelectionRange(2, 2)
    ta.dispatchEvent(new Event('input'))

    expect(area.value).toBe('hXrld')
    expect((area as any)._selection.hasRange).toBe(false)
    expect((area as any)._cursor).toEqual({ line: 0, col: 2 })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('hXrld')

    area.dispose()
  })

  it('replaces the current selected range when pressing enter', () => {
    const onChange = vi.fn()
    const area = new RenderTextArea({
      value: 'hello\nworld',
      onChange,
    })

    area.layout(constraints)
    area.focusIn()
    ;(area as any)._selection.setNormalizedRange(1, 8)
    ;(area as any)._cursor = { line: 1, col: 2 }

    inputElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))

    expect(area.value).toBe('h\nrld')
    expect((area as any)._selection.hasRange).toBe(false)
    expect((area as any)._cursor).toEqual({ line: 1, col: 0 })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('h\nrld')

    area.dispose()
  })

  it('preserves the selected range until the IME commits a replacement', () => {
    const onChange = vi.fn()
    const area = new RenderTextArea({
      value: 'hello\nworld',
      onChange,
    })

    area.layout(constraints)
    area.focusIn()
    ;(area as any)._selection.setNormalizedRange(1, 8)
    ;(area as any)._cursor = { line: 1, col: 2 }

    ;(area as any)._syncToComposer()
    const ta = inputElement()
    ta.dispatchEvent(new CompositionEvent('compositionstart'))
    ta.dispatchEvent(new CompositionEvent('compositionupdate',{data:'ni'}))
    expect(area.value).toBe('hello\nworld')
    expect(onChange).not.toHaveBeenCalled()
    ta.dispatchEvent(new CompositionEvent('compositionend',{data:''}))
    expect(ta.value.slice(ta.selectionStart,ta.selectionEnd)).toBe('ello\nwo')
    expect(onChange).not.toHaveBeenCalled()
    ta.dispatchEvent(new CompositionEvent('compositionstart'))

    ta.value = 'h你rld'
    ta.setSelectionRange(2, 2)
    ta.dispatchEvent(new CompositionEvent('compositionend', { data: '你' }))

    expect(area.value).toBe('h你rld')
    expect((area as any)._selection.hasRange).toBe(false)
    expect((area as any)._cursor).toEqual({ line: 0, col: 2 })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onChange).toHaveBeenCalledWith('h你rld')

    area.dispose()
  })
describe('TextArea navigation and focus', () => {
  it('repaints the last transient caret bounds on blur', () => {
    const field = new RenderTextArea({ value: 'abc' })
    const repaint = vi.spyOn(field, 'markNeedsTransientPaint')
    field.focusIn()
    const bounds = repaint.mock.calls.at(-1)?.[0]
    expect(bounds).toBeDefined()
    repaint.mockClear()
    field.focusOut()
    expect(repaint).toHaveBeenCalledWith(bounds)
    field.dispose()
  })

  it('keeps the horizontal caret goal across short lines and extends a selection upwards', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({ value: 'abcd\nx\nwxyz' })
    area.layout(constraints)
    ;(area as any)._cursor = { line: 0, col: 3 }
    ;(area as any)._selection.collapse(3)
    area.focusIn()
    const ta = inputElement()
    const down = () => ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
    expect(down()).toBe(false)
    expect([ta.value, ta.selectionStart]).toEqual(['x', 1])
    down()
    expect([ta.value, ta.selectionStart]).toEqual(['wxyz', 3])
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, cancelable: true }))
    expect(ta.value.slice(ta.selectionStart, ta.selectionEnd)).toBe('\nwxy')
    area.dispose()
  })

  it('moves from one wrapped line start to the next and back', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({ value: 'a'.repeat(80) })
    area.layout(constraints)
    area.focusIn()
    const ta = inputElement()
    const columns = Math.floor((area as any)._innerW / 8)
    for (const expected of [columns, columns * 2, columns, 0]) {
      const key = expected > ta.selectionStart ? 'ArrowDown' : 'ArrowUp'
      ta.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }))
      expect(ta.selectionStart).toBe(expected)
    }
    area.dispose()
  })
})

describe('RenderTextArea editing commands', () => {
  function press(key: string, modifiers: KeyboardEventInit = {}) {
    const event = new KeyboardEvent('keydown', { key, cancelable: true, ...modifiers })
    inputElement().dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
  }

  it('crosses line breaks and merges lines from both sides, preserving the caret on undo', () => {
    const area = new RenderTextArea({ value: 'abc\ndef' })
    area.layout(constraints)
    area.focusIn()
    const ta = inputElement()
    press('End')
    press('ArrowRight')
    expect([ta.value, ta.selectionStart]).toEqual(['def', 0])
    press('Backspace')
    expect([area.value, ta.selectionStart]).toEqual(['abcdef', 3])
    press('z', { ctrlKey: true })
    expect([ta.value, ta.selectionStart]).toEqual(['def', 0])
    press('ArrowLeft')
    expect([ta.value, ta.selectionStart]).toEqual(['abc', 3])
    press('Delete')
    expect(area.value).toBe('abcdef')
    press('z', { metaKey: true })
    expect([ta.value, ta.selectionStart]).toEqual(['abc', 3])
    press('z', { metaKey: true, shiftKey: true })
    expect(area.value).toBe('abcdef')
    area.dispose()
  })

  it('restores a backwards selection after multiline paste and discards redo on new edits', () => {
    const area = new RenderTextArea({ value: 'abc\ndef' })
    area.layout(constraints)
    area.focusIn()
    const ta = inputElement()
    press('ArrowDown')
    press('ArrowUp', { shiftKey: true })
    press('ArrowRight', { shiftKey: true })
    expect([ta.selectionStart, ta.selectionEnd, ta.selectionDirection]).toEqual([1, 4, 'backward'])
    ta.dispatchEvent(pasteEvent('x\ny'))
    expect(area.value).toBe('ax\nydef')
    press('z', { ctrlKey: true })
    expect([ta.selectionStart, ta.selectionEnd, ta.selectionDirection]).toEqual([1, 4, 'backward'])
    press('ArrowRight', { shiftKey: true })
    press('Delete')
    press('y', { ctrlKey: true })
    expect(area.value).toBe('abdef')
    area.value = 'reset'
    press('z', { ctrlKey: true })
    expect(area.value).toBe('reset')
    area.dispose()
  })

  it('does not split combining marks or emoji on move and delete', () => {
    const area = new RenderTextArea({ value: 'e\u0301👩‍💻!' })
    area.focusIn()
    press('ArrowRight')
    expect(inputElement().selectionStart).toBe(2)
    press('Delete')
    expect(area.value).toBe('e\u0301!')
    press('Backspace')
    expect(area.value).toBe('!')
    area.dispose()
  })

  it('reflows edited text on paste and undo without remeasuring untouched lines', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({ value: 'abc\nuntouched' })
    area.layout(constraints)
    area.focusIn()
    const wrap = vi.spyOn(area as any, '_wrapLine')
    inputElement().dispatchEvent(pasteEvent('a'.repeat(80)))
    expect((area as any)._getVLines().length).toBeGreaterThan(2)
    press('z', { ctrlKey: true })
    expect((area as any)._getVLines().map((row: { text: string }) => row.text)).toEqual(['abc', 'untouched'])
    expect(wrap.mock.calls.map(([line]) => line)).toEqual([0, 0])
    area.dispose()
  })

  it('uses visual line boundaries for Home and End and document boundaries with Control', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({ value: 'a'.repeat(80) })
    area.layout(constraints)
    area.focusIn()
    const columns = Math.floor((area as any)._innerW / 8)
    press('ArrowDown')
    press('End')
    expect(inputElement().selectionStart).toBe(2 * columns)
    press('Home')
    expect(inputElement().selectionStart).toBe(columns)
    press('End', { ctrlKey: true })
    expect(inputElement().selectionStart).toBe(80)
    press('Home', { ctrlKey: true })
    expect(inputElement().selectionStart).toBe(0)
    area.dispose()
  })
})
