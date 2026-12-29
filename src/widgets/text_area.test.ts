import { afterEach, describe, expect, it, vi } from 'vitest'
import { PipelineOwner, type BoxConstraints } from '../core/render_object'
import { InputComposer } from '../core/input_composer'
import { FocusManager } from '../core/focus_manager'
import { TextMeasurer } from '../core/text_measurer'
import { GestureArenaManager, type GestureArenaMember } from '../gestures/gesture_arena'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { colorToCSS, createTheme } from '../theme/theme'
import { deriveTextInputStyle, resolveBgColor } from '../theme/component_styles'
import { PaintContext } from '../rendering/paint_context'
import { RenderTextArea } from './text_area'

const constraints: BoxConstraints = {
  minWidth: 0,
  maxWidth: 220,
  minHeight: 0,
  maxHeight: 120,
}

function paintTextAreaShell(
  area: RenderTextArea,
  theme = ImGuiDarkTheme,
): { fillStyles: string[]; strokeStyles: string[] } {
  const fillStyles: string[] = []
  const strokeStyles: string[] = []
  let fillStyle = ''
  let strokeStyle = ''
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(() => {
      if (fillStyle) fillStyles.push(fillStyle)
    }),
    stroke: vi.fn(() => {
      if (strokeStyle) strokeStyles.push(strokeStyle)
    }),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 10 })),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    set fillStyle(value: string) { fillStyle = value },
    get fillStyle() { return fillStyle },
    set strokeStyle(value: string) { strokeStyle = value },
    get strokeStyle() { return strokeStyle },
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D
  area.performPaint(new PaintContext(ctx, theme), { x: 0, y: 0 })
  return { fillStyles, strokeStyles }
}

function createTextRecordingPaintContext(theme = ImGuiDarkTheme): {
  context: PaintContext
  fillText: ReturnType<typeof vi.fn>
  lineTo: ReturnType<typeof vi.fn>
  rect: ReturnType<typeof vi.fn>
} {
  const fillText = vi.fn()
  const lineTo = vi.fn()
  const rect = vi.fn()
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    rect,
    clip: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText,
    measureText: vi.fn(text => ({ width: String(text).length * 8 }) as TextMetrics),
    moveTo: vi.fn(),
    lineTo,
    set fillStyle(_value: string) {},
    get fillStyle() { return '' },
    set strokeStyle(_value: string) {},
    get strokeStyle() { return '' },
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D
  return { context: new PaintContext(ctx, theme), fillText, lineTo, rect }
}

function inputElement(): HTMLTextAreaElement {
  const ta = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement | null
  if (!ta) throw new Error('InputComposer textarea was not created')
  return ta
}

function pasteEvent(text: string): ClipboardEvent {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => type === 'text/plain' || type === 'text' ? text : '',
    },
  })
  return event
}

afterEach(() => {
  FocusManager.instance.dispose()
  InputComposer.instance.dispose()
  vi.restoreAllMocks()
})

describe('RenderTextArea input lifecycle', () => {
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

  it('invalidates the latest painted caret after a focused area moves', () => {
    const field = new RenderTextArea({ value: 'abc' })
    field.layout(constraints)
    field.focusIn()
    field.offset = { x: 100, y: 50 }
    const painted = createTextRecordingPaintContext()
    field.performTransientPaint(painted.context, { x: 0, y: 0 })
    const x = painted.lineTo.mock.calls.at(-1)![0] + 100
    const repaint = vi.spyOn(field, 'markNeedsTransientPaint')
    field.focusOut()
    const dirty = repaint.mock.calls[0]![0]!
    expect(dirty.x).toBeLessThanOrEqual(x)
    expect(dirty.x + dirty.width).toBeGreaterThan(x)
    expect(dirty.y).toBeGreaterThanOrEqual(50)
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

  it('selects the word under the pointer on double click', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({ value: 'first\nalpha beta' })
    const style = deriveTextInputStyle(ImGuiDarkTheme)

    area.offset = { x: 0, y: 0 }
    area.layout(constraints)
    area.onDoubleClick({
      x: style.padding + 8 * 7 + 4,
      y: style.padding + (area as any)._lineHeight + 4,
    })

    expect(InputComposer.instance.value).toBe('alpha beta')
    expect(InputComposer.instance.selectionStart).toBe(6)
    expect(InputComposer.instance.selectionEnd).toBe(10)
    expect((area as any)._selection.start).toBe(12)
    expect((area as any)._selection.end).toBe(16)

    area.dispose()
  })

  it('does not select text when double clicking below the last text line', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({ value: 'alpha beta' })
    const style = deriveTextInputStyle(ImGuiDarkTheme)

    area.offset = { x: 0, y: 0 }
    area.layout(constraints)
    area.onDoubleClick({
      x: style.padding + 8 * 2,
      y: style.padding + (area as any)._lineHeight * 2 + 4,
    })

    expect(InputComposer.instance.hasSession).toBe(false)
    expect((area as any)._selection.start).toBe((area as any)._selection.end)

    area.dispose()
  })

  it('does not select clipped text through the top padding after scrolling', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({
      value: Array.from({ length: 10 }, (_, index) => `line ${index}`).join('\n'),
    })
    const style = deriveTextInputStyle(ImGuiDarkTheme)

    area.offset = { x: 0, y: 0 }
    area.layout(constraints)
    ;(area as any)._scrollY = (area as any)._lineHeight * 2
    area.onDoubleClick({
      x: style.padding + 8 * 2,
      y: style.padding - 1,
    })

    expect(InputComposer.instance.hasSession).toBe(false)
    expect((area as any)._selection.start).toBe((area as any)._selection.end)

    area.dispose()
  })

  it('does not let measure layout clamp the real scroll state', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 20 }, (_, index) => `line ${index}`).join('\n'),
    })
    const state = area as unknown as { _scrollY: number }

    area.layout({ minWidth: 0, maxWidth: 220, minHeight: 0, maxHeight: 80 }, false, { theme: ImGuiDarkTheme })
    state._scrollY = 60

    area.measure({ minWidth: 0, maxWidth: 220, minHeight: 0, maxHeight: 600 }, { theme: ImGuiDarkTheme })

    expect(state._scrollY).toBe(60)
  })

  it('defaults missing values to an empty string', () => {
    const area = new RenderTextArea({})

    expect(area.value).toBe('')

    area.dispose()
  })

  it('clamps document updates to maxLength', () => {
    const area = new RenderTextArea({
      value: 'old',
      maxLength: 5,
    })

    area.value = '123456789'

    expect(area.value).toBe('12345')

    area.dispose()
  })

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
    area.value = 'abcdefghij'
    expect(area.needsLayout).toBe(false)
    painted.fillText.mockClear()
    area.performPaint(painted.context, { x: 0, y: 0 })
    expect(painted.fillText.mock.calls.map(call => call[0])).toContain('10 / 100')

    area.showCount = false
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

  it.each([ImGuiLightTheme, ImGuiDarkTheme])('clips the count within the editor and hides it if a line cannot fit', theme => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({ value: 'abc', showCount: true, maxLength: 100, status: 'error' })
    const style = deriveTextInputStyle(theme)
    area.layout(constraints, false, { theme })
    expect(area.size.height).toBe(120)
    const painted = createTextRecordingPaintContext(theme)
    area.performPaint(painted.context, { x: 10, y: 20 })
    const countClip = painted.rect.mock.calls.find(rect => Math.abs(rect[3] - style.helperLineHeight) < 0.5)!
    expect(countClip[0] + countClip[2]).toBeLessThanOrEqual(230)
    expect(countClip[1] + countClip[3]).toBeLessThanOrEqual(140)
    expect(painted.fillText.mock.calls.map(call => call[0])).toContain('3 / 100')
    expect(countClip[3]).toBeCloseTo(style.helperLineHeight, 0)

    area.layout({ ...constraints, maxWidth: 20 }, false, { theme })
    painted.rect.mockClear()
    painted.fillText.mockClear()
    area.performPaint(painted.context, { x: 0, y: 0 })
    const narrowCountClip = painted.rect.mock.calls.find(rect => Math.abs(rect[3] - style.helperLineHeight) < 0.5)!
    expect(narrowCountClip[0]).toBeGreaterThanOrEqual(0)
    expect(narrowCountClip[0] + narrowCountClip[2]).toBeLessThanOrEqual(20)
    for (const height of [22, 120]) {
      area.height = height
      area.layout(constraints, false, { theme })
      painted.fillText.mockClear()
      area.performPaint(painted.context, { x: 0, y: 0 })
      expect(area.size.height).toBe(height)
      expect(area.showCount).toBe(true)
      expect(painted.fillText.mock.calls.some(call => call[0] === '3 / 100')).toBe(height === 120)
    }
    area.onPointerDown({ pointerId: 1, position: { x: 10, y: 118 }, type: 'down' })
    expect(area.isFocused).toBe(false)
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

  it('separates live changes from committed edits on blur', () => {
    const onChange = vi.fn()
    const onCommit = vi.fn()
    const area = new RenderTextArea({
      value: 'old',
      onChange,
      onCommit,
    })

    area.focusIn()
    const ta = inputElement()
    ta.value = 'new'
    ta.dispatchEvent(new Event('input'))

    expect(area.value).toBe('new')
    expect(onChange).toHaveBeenCalledWith('new')
    expect(onCommit).not.toHaveBeenCalled()

    area.focusOut()

    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenCalledWith('new')

    area.dispose()
  })

  it('implements silent value-editor writes and independent change and blur subscriptions', () => {
    const onChange = vi.fn()
    const onCommit = vi.fn()
    const firstChange = vi.fn()
    const secondChange = vi.fn()
    const blurListener = vi.fn()
    const area = new RenderTextArea({
      value: 'initial',
      onChange,
      onCommit,
    })
    area.subscribeValueChange(firstChange)
    area.subscribeValueChange(secondChange)
    area.subscribeBlur(blurListener)

    area.setValue('model')

    expect(area.getValue()).toBe('model')
    expect(onChange).not.toHaveBeenCalled()
    expect(firstChange).not.toHaveBeenCalled()

    area.requestFocus()
    const input = inputElement()
    input.value = 'typed'
    input.setSelectionRange(5, 5)
    input.dispatchEvent(new Event('input'))

    expect(FocusManager.instance.current).toBe(area)
    expect(onChange).toHaveBeenCalledWith('typed')
    expect(firstChange).toHaveBeenCalledWith({
      value: 'typed',
      previousValue: 'model',
      reason: 'input',
      detail: undefined,
    })
    expect(secondChange).toHaveBeenCalledTimes(1)

    area.blur()
    area.blur()

    expect(FocusManager.instance.current).toBeNull()
    expect(onCommit).toHaveBeenCalledTimes(1)
    expect(onCommit).toHaveBeenCalledWith('typed')
    expect(blurListener).toHaveBeenCalledTimes(1)

    area.dispose()
  })

  it('publishes the structured value event even when legacy onChange throws', () => {
    const failure = new Error('legacy failed')
    const listener = vi.fn()
    const area = new RenderTextArea({
      value: 'before',
      onChange: () => { throw failure },
    })
    area.subscribeValueChange(listener)
    area.value = 'after'

    expect(() => (area as any)._publishUserValueChange(
      'before',
      'input',
    )).toThrow(failure)

    expect(listener).toHaveBeenCalledWith({
      value: 'after',
      previousValue: 'before',
      reason: 'input',
      detail: undefined,
    })

    area.dispose()
  })

  it('finishes disabling and notifies every blur listener when one throws', () => {
    const failure = new Error('blur failed')
    const secondBlur = vi.fn()
    const area = new RenderTextArea({ value: 'draft' })
    area.subscribeBlur(() => { throw failure })
    area.subscribeBlur(secondBlur)
    area.focusIn()

    expect(() => { area.disabled = true }).toThrow(failure)
    expect(area.disabled).toBe(true)
    expect(area.isFocused).toBe(false)
    expect(secondBlur).toHaveBeenCalledOnce()

    area.disabled = false
    area.dispose()
  })

  it('handles multiline paste from clipboard data and keeps the composer line-sized', () => {
    const onChange = vi.fn()
    const area = new RenderTextArea({
      value: 'hello world',
      onChange,
    })

    ;(area as any)._cursor = { line: 0, col: 5 }
    ;(area as any)._selection.collapse(5)
    area.focusIn()
    const ta = inputElement()
    const paste = pasteEvent('line-1\nline-2\nline-3')
    ta.dispatchEvent(paste)

    expect(paste.defaultPrevented).toBe(true)
    expect(area.value).toBe('helloline-1\nline-2\nline-3 world')
    expect(onChange).toHaveBeenCalledWith('helloline-1\nline-2\nline-3 world')
    expect(ta.value).toBe('line-3 world')

    area.dispose()
  })

  it('renders the clear affordance and clears through its hit target', () => {
    const onChange = vi.fn()
    const area = new RenderTextArea({
      value: 'hello\nworld',
      clearable: true,
      onChange,
    })
    const painted = createTextRecordingPaintContext()

    area.layout(constraints)
    area.performPaint(painted.context, { x: 0, y: 0 })

    expect(painted.fillText.mock.calls.some(call => call[0] === '×')).toBe(false)
    expect(painted.lineTo).toHaveBeenCalled()

    const clearRect = (area as any)._clearButtonRect({ x: 0, y: 0 })
    area.onPointerDown({
      pointerId: 1,
      position: { x: clearRect.x + clearRect.w / 2, y: clearRect.y + clearRect.h / 2 },
      type: 'down',
    })

    expect(area.value).toBe('')
    expect(onChange).toHaveBeenCalledWith('')

    area.dispose()
  })

  it('syncs direct value assignment to the active composer line mode', () => {
    const area = new RenderTextArea({
      value: 'old',
    })

    area.focusIn()
    area.value = 'new'

    expect(area.value).toBe('new')
    expect(InputComposer.instance.value).toBe('new')

    area.dispose()
  })

  it('does not let old blur close another text area session', () => {
    const first = new RenderTextArea({ value: 'one' })
    const second = new RenderTextArea({ value: 'two' })

    first.focusIn()
    second.focusIn()
    first.focusOut()

    expect(InputComposer.instance.hasSession).toBe(true)
    expect(InputComposer.instance.value).toBe('two')

    first.dispose()
    second.dispose()
  })

  it('positions the shared composer at the clicked caret on later logical lines', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({
      value: 'first\nsecond',
    })
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')
    const style = deriveTextInputStyle(ImGuiDarkTheme)

    area.offset = { x: 20, y: 30 }
    area.layout(constraints)
    area.onPointerDown({
      pointerId: 1,
      position: {
        x: 20 + style.padding + 16,
        y: 30 + style.padding + style.lineHeight + style.lineHeight / 2,
      },
      type: 'down',
    })

    expect(updatePosition).toHaveBeenLastCalledWith(
      20 + style.padding + 16,
      30 + style.padding + style.lineHeight + 5,
    )

    area.dispose()
  })

  it('positions the shared composer by visual line when a logical line wraps', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({
      value: 'abcdefghijk',
    })
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')
    const style = deriveTextInputStyle(ImGuiDarkTheme)
    const wrapConstraints: BoxConstraints = {
      minWidth: 0,
      maxWidth: 80,
      minHeight: 0,
      maxHeight: 120,
    }

    area.offset = { x: 20, y: 30 }
    area.layout(wrapConstraints)
    ;(area as any)._cursor = { line: 0, col: 8 }
    area.focusIn()

    const visualLineIndex = (area as any)._cursorToVLine({ line: 0, col: 8 })
    const vline = (area as any)._getVLines()[visualLineIndex]
    const localCol = 8 - vline.startCol

    expect(updatePosition).toHaveBeenLastCalledWith(
      20 + style.padding + localCol * 8,
      30 + style.padding + visualLineIndex * style.lineHeight + 5,
    )

    area.dispose()
  })

  it('declines wheel scrolling while unfocused so ancestor scroll containers can handle it', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })

    area.layout(constraints)

    const consumed = area.onWheel({
      pointerId: 1,
      position: { x: 10, y: 10 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 1,
    })

    expect(consumed).toBe(false)
    expect((area as any)._scrollY).toBe(0)

    area.dispose()
  })

  it('keeps wheel scrolling inside the text area only when focused and scrollable', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })

    area.layout(constraints)
    area.focusIn()

    const consumed = area.onWheel({
      pointerId: 1,
      position: { x: 10, y: 10 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 1,
    })

    expect(consumed).toBe(true)
    expect((area as any)._scrollY).toBeGreaterThan(0)

    const scrolled = (area as any)._scrollY
    area.markNeedsLayout()
    area.layout(constraints)
    expect((area as any)._scrollY).toBe(scrolled)

    area.dispose()
  })

  it('contains focused wheel events at scroll boundaries when text overflows', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })

    area.layout(constraints)
    area.focusIn()

    const topConsumed = area.onWheel({
      pointerId: 1,
      position: { x: 10, y: 10 },
      type: 'wheel',
      deltaX: 0,
      deltaY: -1,
    })
    expect(topConsumed).toBe(true)
    expect((area as any)._scrollY).toBe(0)

    for (let i = 0; i < 40; i++) {
      area.onWheel({ pointerId: 1, position: { x: 10, y: 10 }, type: 'wheel', deltaX: 0, deltaY: 1 })
    }
    const bottom = (area as any)._scrollY
    const bottomConsumed = area.onWheel({
      pointerId: 1,
      position: { x: 10, y: 10 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 1,
    })

    expect(bottomConsumed).toBe(true)
    expect((area as any)._scrollY).toBe(bottom)

    area.dispose()
  })

  it('does not consume horizontal wheel input in a focused vertical text area', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })
    area.layout(constraints)
    area.focusIn()

    expect(area.onWheel({
      pointerId: 1,
      position: { x: 10, y: 10 },
      type: 'wheel',
      deltaX: 1,
      deltaY: 0,
    })).toBe(false)
    expect((area as any)._scrollY).toBe(0)
    area.dispose()
  })

  it('treats the scrollbar thumb as an exclusive drag handle', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()
    const joinGestureArena = vi.fn()

    area.layout(constraints)
    const inputStyle = (area as any)._inputStyle()
    const scrollbarStyle = (area as any)._scrollbarStyle()
    const x = area.size.width - scrollbarStyle.gutterSize / 2
    const y = inputStyle.padding + 2

    area.onPointerDown({
      pointerId: 1,
      position: { x, y },
      type: 'down',
      setPointerCapture,
      releasePointerCapture,
      joinGestureArena,
    })
    area.onPointerMove({ pointerId: 1, position: { x, y: y + 30 }, type: 'move' })
    const scrollAfterDrag = (area as any)._scrollY
    area.onPointerUp({ pointerId: 1, position: { x, y: y + 30 }, type: 'up' })
    area.onPointerMove({ pointerId: 1, position: { x, y: y + 60 }, type: 'move' })

    expect(joinGestureArena).not.toHaveBeenCalled()
    expect(setPointerCapture).toHaveBeenCalledTimes(1)
    expect(releasePointerCapture).toHaveBeenCalledTimes(1)
    expect(scrollAfterDrag).toBeGreaterThan(0)
    expect((area as any)._scrollY).toBe(scrollAfterDrag)

    area.dispose()
  })

  it('jumps from a scrollbar track click without capturing the pointer', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })
    const setPointerCapture = vi.fn()
    const joinGestureArena = vi.fn()

    area.layout(constraints)
    const geometry = (area as any)._scrollbarGeometry()
    const x = geometry.trackRect.x + geometry.trackRect.width / 2
    const y = Math.min(
      geometry.trackRect.y + geometry.trackRect.height - 1,
      geometry.thumbRect.y + geometry.thumbRect.height + 20,
    )

    area.onPointerDown({
      pointerId: 1,
      position: { x, y },
      type: 'down',
      setPointerCapture,
      joinGestureArena,
    })

    expect((area as any)._scrollY).toBeGreaterThan(0)
    expect((area as any)._sbDragging).toBe(false)
    expect(setPointerCapture).not.toHaveBeenCalled()
    expect(joinGestureArena).not.toHaveBeenCalled()
    area.dispose()
  })

  it('expands only the scrollbar visual on hover while preserving the text viewport width', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })

    area.layout(constraints)
    const innerWidth = (area as any)._innerW
    const normalGeometry = (area as any)._scrollbarGeometry()
    const point = {
      x: normalGeometry.trackRect.x + normalGeometry.trackRect.width / 2,
      y: normalGeometry.trackRect.y + normalGeometry.trackRect.height / 2,
    }

    area.onPointerMove({ pointerId: 1, position: point, type: 'move' })
    const hoveredGeometry = (area as any)._scrollbarGeometry()

    expect((area as any)._scrollbarController.state.hovered).toBe(true)
    expect(hoveredGeometry.thumbRect.width).toBeGreaterThan(normalGeometry.thumbRect.width)
    expect((area as any)._innerW).toBe(innerWidth)

    area.onPointerLeave({ pointerId: 1, position: { x: -1, y: -1 }, type: 'move' })
    expect((area as any)._scrollbarController.state.hovered).toBe(false)
    expect((area as any)._innerW).toBe(innerWidth)
    area.dispose()
  })

  it('clears scrollbar hover when a thumb drag ends outside the gutter', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })

    area.layout(constraints)
    const geometry = (area as any)._scrollbarGeometry()
    const thumbPoint = {
      x: geometry.trackRect.x + geometry.trackRect.width / 2,
      y: geometry.thumbRect.y + geometry.thumbRect.height / 2,
    }

    area.onPointerDown({ pointerId: 1, position: thumbPoint, type: 'down' })
    expect((area as any)._scrollbarController.state.dragging).toBe(true)

    area.onPointerUp({ pointerId: 1, position: { x: 10, y: 10 }, type: 'up' })

    expect((area as any)._scrollbarController.state.dragging).toBe(false)
    expect((area as any)._scrollbarController.state.hovered).toBe(false)
    area.dispose()
  })

  it('clears scrollbar thumb dragging on cancel', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()

    area.layout(constraints)
    const inputStyle = (area as any)._inputStyle()
    const scrollbarStyle = (area as any)._scrollbarStyle()
    const x = area.size.width - scrollbarStyle.gutterSize / 2
    const y = inputStyle.padding + 2

    area.onPointerDown({
      pointerId: 1,
      position: { x, y },
      type: 'down',
      setPointerCapture,
      releasePointerCapture,
    })
    area.onPointerMove({ pointerId: 1, position: { x, y: y + 30 }, type: 'move' })
    const scrollAfterDrag = (area as any)._scrollY
    area.onPointerCancel({ pointerId: 1, position: { x, y: y + 30 }, type: 'cancel' })
    area.onPointerMove({ pointerId: 1, position: { x, y: y + 60 }, type: 'move' })

    expect(setPointerCapture).toHaveBeenCalledTimes(1)
    expect(releasePointerCapture).toHaveBeenCalledTimes(1)
    expect(scrollAfterDrag).toBeGreaterThan(0)
    expect((area as any)._scrollY).toBe(scrollAfterDrag)

    area.dispose()
  })

  it('releases scrollbar thumb capture when disabled during a drag', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()

    area.layout(constraints)
    const inputStyle = (area as any)._inputStyle()
    const scrollbarStyle = (area as any)._scrollbarStyle()
    const x = area.size.width - scrollbarStyle.gutterSize / 2
    const y = inputStyle.padding + 2

    area.onPointerDown({
      pointerId: 1,
      position: { x, y },
      type: 'down',
      setPointerCapture,
      releasePointerCapture,
    })
    area.onPointerMove({ pointerId: 1, position: { x, y: y + 30 }, type: 'move' })
    expect((area as any)._sbDragging).toBe(true)

    area.disabled = true

    expect(setPointerCapture).toHaveBeenCalledTimes(1)
    expect(releasePointerCapture).toHaveBeenCalledTimes(1)
    expect((area as any)._sbDragging).toBe(false)
    expect((area as any)._dragging).toBe(false)

    area.dispose()
  })

  it('releases scrollbar thumb capture when disposed while unfocused', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()

    area.layout(constraints)
    const inputStyle = (area as any)._inputStyle()
    const scrollbarStyle = (area as any)._scrollbarStyle()
    const x = area.size.width - scrollbarStyle.gutterSize / 2
    const y = inputStyle.padding + 2

    area.onPointerDown({
      pointerId: 1,
      position: { x, y },
      type: 'down',
      setPointerCapture,
      releasePointerCapture,
    })

    expect(area.isFocused).toBe(false)
    expect((area as any)._sbDragging).toBe(true)

    area.dispose()

    expect(setPointerCapture).toHaveBeenCalledTimes(1)
    expect(releasePointerCapture).toHaveBeenCalledTimes(1)
    expect((area as any)._sbDragging).toBe(false)
  })

  it('registers text selection drag as pending without capturing before slop', () => {
    const area = new RenderTextArea({
      value: 'hello\nworld',
    })
    const arena = new GestureArenaManager()
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()

    area.layout(constraints)
    area.onPointerDown({
      pointerId: 1,
      position: { x: 10, y: 10 },
      type: 'down',
      setPointerCapture,
      releasePointerCapture,
      joinGestureArena: member => arena.add(1, member),
    })
    arena.close(1)
    area.onPointerMove({ pointerId: 1, position: { x: 11, y: 11 }, type: 'move' })

    expect(area.isFocused).toBe(true)
    expect(InputComposer.instance.hasSession).toBe(true)
    expect(setPointerCapture).not.toHaveBeenCalled()

    area.onPointerUp({ pointerId: 1, position: { x: 11, y: 11 }, type: 'up' })

    expect(area.isFocused).toBe(true)
    expect(releasePointerCapture).not.toHaveBeenCalled()

    area.dispose()
  })

  it('accepts text selection drag after slop and releases on up', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({
      value: 'hello\nworld',
    })
    const arena = new GestureArenaManager()
    const competitor: GestureArenaMember = {
      acceptGesture: vi.fn(),
      rejectGesture: vi.fn(),
    }
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()

    area.layout(constraints)
    area.onPointerDown({
      pointerId: 1,
      position: { x: 10, y: 10 },
      type: 'down',
      setPointerCapture,
      releasePointerCapture,
      joinGestureArena: member => arena.add(1, member),
    })
    arena.add(1, competitor)
    arena.close(1)
    area.onPointerMove({ pointerId: 1, position: { x: 50, y: 10 }, type: 'move' })

    expect(setPointerCapture).toHaveBeenCalledTimes(1)
    expect(competitor.rejectGesture).toHaveBeenCalledWith(1)
    expect((area as any)._dragging).toBe(true)

    area.onPointerUp({ pointerId: 1, position: { x: 50, y: 10 }, type: 'up' })
    area.onPointerMove({ pointerId: 1, position: { x: 90, y: 10 }, type: 'move' })

    expect(releasePointerCapture).toHaveBeenCalledTimes(1)
    expect((area as any)._dragging).toBe(false)

    area.dispose()
  })

  it('clears text selection drag on cancel without ending editing', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({
      value: 'hello\nworld',
    })
    const arena = new GestureArenaManager()
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()

    area.layout(constraints)
    area.onPointerDown({
      pointerId: 1,
      position: { x: 10, y: 10 },
      type: 'down',
      setPointerCapture,
      releasePointerCapture,
      joinGestureArena: member => arena.add(1, member),
    })
    arena.close(1)
    area.onPointerMove({ pointerId: 1, position: { x: 50, y: 10 }, type: 'move' })
    area.onPointerCancel({ pointerId: 1, position: { x: 50, y: 10 }, type: 'cancel' })

    expect(setPointerCapture).toHaveBeenCalledTimes(1)
    expect(releasePointerCapture).toHaveBeenCalledTimes(1)
    expect((area as any)._dragging).toBe(false)
    expect(area.isFocused).toBe(true)
    expect(InputComposer.instance.hasSession).toBe(true)

    area.dispose()
  })

  it('deletes the current selected range when pressing backspace', () => {
    const onChange = vi.fn()
    const area = new RenderTextArea({
      value: 'hello\nworld',
      onChange,
    })

    area.layout(constraints)
    area.focusIn()
    ;(area as any)._selection.setNormalizedRange(1, 8)
    ;(area as any)._cursor = { line: 1, col: 2 }

    inputElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }))

    expect(area.value).toBe('hrld')
    expect((area as any)._selection.hasRange).toBe(false)
    expect((area as any)._cursor).toEqual({ line: 0, col: 1 })
    expect(onChange).toHaveBeenCalledWith('hrld')

    area.dispose()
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
})

describe('RenderTextArea theme invalidation', () => {
  it('uses the local line height and excludes the visible count from pointer input', () => {
    const local = createTheme(ImGuiLightTheme, { controlHeight: 22, fontSize: 12, framePadding: 3 })
    const style = deriveTextInputStyle(local)
    const area = new RenderTextArea({ height: 48, value: '第一行\n第二行', showCount: true })
    area.attach(new PipelineOwner({}, ImGuiLightTheme))
    area.layout(constraints, false, { theme: local })
    area.measure({ ...constraints, maxWidth: 60 }, { theme: ImGuiLightTheme })
    const painted = createTextRecordingPaintContext(ImGuiLightTheme)
    area.performPaint(painted.context, { x: 0, y: 0 })
    const text = painted.fillText.mock.calls
    expect(text.some(call => call[0] === '7')).toBe(true)
    const first = text.find(call => call[0] === '第一行')!
    const second = text.find(call => call[0] === '第二行')!
    expect(second[2] - first[2]).toBe(Math.round(style.lineHeight))
    area.onPointerDown({ pointerId: 1, type: 'down', position: { x: 100, y: 41 } })
    expect(area.isFocused).toBe(false)
    area.dispose()
  })

  it('re-derives layout metrics from the pipeline theme context', () => {
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    const area = new RenderTextArea({
      value: 'hello\nworld',
    })

    area.attach(owner)
    area.layout(constraints)

    const nextTheme = { ...ImGuiLightTheme, fontSize: ImGuiLightTheme.fontSize + 2 }
    owner.setTheme(nextTheme)
    area.markNeedsLayout()
    owner.flushLayout()

    expect((area as any)._lineHeight).toBe(deriveTextInputStyle(nextTheme).lineHeight)

    area.dispose()
  })

  it('uses token-derived hovered shell colors from the paint context', () => {
    const area = new RenderTextArea({
      value: 'hello\nworld',
    })
    const style = deriveTextInputStyle(ImGuiLightTheme)
    area.size = { width: 220, height: 120 }
    ;(area as any)._hovered = true

    const painted = paintTextAreaShell(area, ImGuiLightTheme)

    expect(painted.fillStyles[0]).toBe(colorToCSS(resolveBgColor(style.inputBg, 'hovered')))
    expect(painted.strokeStyles[0]).toBe(colorToCSS(resolveBgColor(style.inputBorder, 'hovered')))

    area.dispose()
  })

  it('keeps disabled text areas unfocusable at natural height', () => {
    const area = new RenderTextArea({
      value: 'hello',
      disabled: true,
    })
    const style = deriveTextInputStyle(ImGuiDarkTheme)
    const expandedConstraints: BoxConstraints = {
      minWidth: 0,
      maxWidth: 220,
      minHeight: 0,
      maxHeight: Infinity,
    }

    area.layout(expandedConstraints)
    area.onPointerDown({ pointerId: 1, position: { x: 10, y: 10 }, type: 'down' })

    expect(area.size.height).toBe(style.fontSize * 6 + style.padding * 2)
    expect(area.isFocused).toBe(false)

    area.dispose()
  })

  it('keeps placeholder visible while focused when the value is empty', () => {
    const fillText = vi.fn()
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText,
      measureText: vi.fn(() => ({ width: 10 })),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      set fillStyle(_value: string) {},
      get fillStyle() { return '' },
      set strokeStyle(_value: string) {},
      get strokeStyle() { return '' },
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D
    const area = new RenderTextArea({
      value: '',
      placeholder: '请输入详细说明',
    })
    const style = deriveTextInputStyle(ImGuiDarkTheme)
    area.size = { width: 220, height: 120 }
    ;(area as any)._focused = true

    area.performPaint(new PaintContext(ctx, ImGuiDarkTheme), { x: 0, y: 0 })

    expect(fillText).toHaveBeenCalledWith(
      '请输入详细说明',
      style.padding,
      Math.round(style.padding + style.lineHeight / 2),
    )

    area.dispose()
  })

  it('hides the placeholder while IME composition text is being previewed', () => {
    const fillText = vi.fn()
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      rect: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillText,
      measureText: vi.fn(text => ({ width: String(text).length * 8 }) as TextMetrics),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      set fillStyle(_value: string) {},
      get fillStyle() { return '' },
      set strokeStyle(_value: string) {},
      get strokeStyle() { return '' },
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D
    const area = new RenderTextArea({
      value: '',
      placeholder: '请输入详细说明',
    })

    area.layout(constraints)
    area.focusIn()
    inputElement().dispatchEvent(new CompositionEvent('compositionstart'))
    inputElement().dispatchEvent(new CompositionEvent('compositionupdate', { data: 'zhong' }))

    area.performPaint(new PaintContext(ctx, ImGuiDarkTheme), { x: 0, y: 0 })

    expect(fillText.mock.calls.some(call => call[0] === '请输入详细说明')).toBe(false)
    expect(fillText.mock.calls.some(call => call[0] === 'zhong')).toBe(true)

    area.dispose()
  })

  it('wraps IME composition preview before compositionend', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({
      value: 'abc',
    })
    const narrowConstraints: BoxConstraints = {
      minWidth: 0,
      maxWidth: 50,
      minHeight: 0,
      maxHeight: 120,
    }

    area.layout(narrowConstraints)
    ;(area as any)._cursor = { line: 0, col: 3 }
    area.focusIn()
    inputElement().dispatchEvent(new CompositionEvent('compositionstart'))
    inputElement().dispatchEvent(new CompositionEvent('compositionupdate', { data: 'defg' }))

    const visualLines = (area as any)._getVLines()

    expect(visualLines.length).toBeGreaterThan(1)
    expect(visualLines.map((line: { text: string }) => line.text).join('')).toBe('abcdefg')

    area.dispose()
  })

  it('preserves textarea scroll position after blur', () => {
    const area = new RenderTextArea({
      value: Array.from({ length: 24 }, (_, index) => `line ${index}`).join('\n'),
    })

    area.layout(constraints)
    area.focusIn()
    area.onWheel({
      pointerId: 1,
      position: { x: 10, y: 10 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 1,
    })
    const scrolledY = (area as any)._scrollY

    area.focusOut()

    expect(scrolledY).toBeGreaterThan(0)
    expect((area as any)._scrollY).toBe(scrolledY)

    area.dispose()
  })

  it('treats pointer leave as hover cleanup without aborting focused editing', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({ value: 'hello' })
    area.offset = { x: 0, y: 0 }
    area.layout(constraints)
    area.focusIn()
    ;(area as any)._hovered = true

    area.onPointerLeave({ pointerId: 1, position: { x: 260, y: 10 }, type: 'move' })

    expect((area as any)._hovered).toBe(false)
    expect(area.isFocused).toBe(true)

    area.onPointerCancel({ pointerId: 1, position: { x: 260, y: 10 }, type: 'cancel' })

    expect((area as any)._dragging).toBe(false)
    expect((area as any)._sbDragging).toBe(false)
    area.dispose()
  })
})


describe('RenderTextArea without a UI host', () => {
  it('constructs and disposes without creating a browser focus manager', () => {
    FocusManager.disposeInstance()
    vi.stubGlobal('window', undefined)
    try {
      const area = new RenderTextArea({ value: 'first\nsecond' })
      expect(area.isFocused).toBe(false)
      area.requestFocus()
      area.blur()
      area.disabled = true
      area.disabled = false
      area.dispose()
      expect(area.isFocused).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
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

  it('hits the same grapheme on either side of a soft wrap', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const area = new RenderTextArea({ value: '👩‍💻e\u0301' })
    area.layout({ ...constraints, maxWidth: 60 })
    const input = area as any
    expect(input._getVLines().map((row: { text: string }) => row.text)).toEqual(['👩‍💻', 'e\u0301'])
    expect(input._hitPos(30, 1)).toEqual({ line: 0, col: 5, atWrapEnd: true })
    expect(input._hitPos(12, input._lineHeight + 1)).toEqual({ line: 0, col: 7 })
    expect(input._hitCharacterPos(12, input._lineHeight + 1)).toEqual({ line: 0, col: 5 })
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
