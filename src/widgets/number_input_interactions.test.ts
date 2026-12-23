import { afterEach, describe, expect, it, vi } from 'vitest'
import { PipelineOwner, type BoxConstraints } from '../core/render_object'
import { InputComposer } from '../core/input_composer'
import { FocusManager } from '../core/focus_manager'
import { FormSession } from '../core/form_session'
import { TextMeasurer } from '../core/text_measurer'
import { GestureArenaManager, type GestureArenaMember } from '../gestures/gesture_arena'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../theme/default_theme'
import { colorToCSS } from '../theme/theme'
import { deriveNumberStepperStyle, deriveTextInputStyle, resolveBgColor } from '../theme/component_styles'
import { PaintContext } from '../rendering/paint_context'
import { bindFormField } from './form_field_binding'
import { RenderNumberInput } from './number_input'

const constraints: BoxConstraints = {
  minWidth: 0,
  maxWidth: 180,
  minHeight: 0,
  maxHeight: 40,
}

function paintNumberInputStyles(
  input: RenderNumberInput,
  theme = ImGuiDarkTheme,
): { fillStyles: string[]; strokeStyles: string[]; roundedStrokes: string[]; fillRects: Array<[number, number, number, number]> } {
  const fillStyles: string[] = []
  const strokeStyles: string[] = []
  const roundedStrokes: string[] = []
  let roundedPath = false
  const fillRects: Array<[number, number, number, number]> = []
  let fillStyle = ''
  let strokeStyle = ''
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(() => { roundedPath = false }),
    roundRect: vi.fn(() => { roundedPath = true }),
    rect: vi.fn(),
    clip: vi.fn(),
    fill: vi.fn(() => {
      if (fillStyle) fillStyles.push(fillStyle)
    }),
    fillRect: vi.fn((x: number, y: number, w: number, h: number) => {
      fillRects.push([x, y, w, h])
      if (fillStyle) fillStyles.push(fillStyle)
    }),
    stroke: vi.fn(() => {
      if (strokeStyle) strokeStyles.push(strokeStyle)
      if (roundedPath) roundedStrokes.push(strokeStyle)
    }),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 10 })),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    set fillStyle(value: string) { fillStyle = value },
    get fillStyle() { return fillStyle },
    set strokeStyle(value: string) { strokeStyle = value },
    get strokeStyle() { return strokeStyle },
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D
  input.performPaint(new PaintContext(ctx, theme), { x: 0, y: 0 })
  return { fillStyles, strokeStyles, roundedStrokes, fillRects }
}

function createTextRecordingContext(theme = ImGuiDarkTheme): { context: PaintContext; fillText: ReturnType<typeof vi.fn> } {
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
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText,
    measureText: vi.fn(text => ({ width: String(text).length * 8 }) as TextMetrics),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    closePath: vi.fn(),
    set fillStyle(_value: string) {},
    get fillStyle() { return '' },
    set strokeStyle(_value: string) {},
    get strokeStyle() { return '' },
    lineWidth: 1,
    font: '',
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'middle' as CanvasTextBaseline,
  } as unknown as CanvasRenderingContext2D
  return { context: new PaintContext(ctx, theme), fillText }
}

function inputElement(): HTMLTextAreaElement {
  const ta = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement | null
  if (!ta) throw new Error('InputComposer textarea was not created')
  return ta
}

afterEach(() => {
  FocusManager.instance.dispose()
  InputComposer.instance.dispose()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('RenderNumberInput input lifecycle', () => {
  it('normalizes initial and assigned values with min max and decimals', () => {
    const input = new RenderNumberInput({
      value: 12.34,
      min: 0,
      max: 10,
      decimals: 1,
    })

    expect(input.value).toBe(10)

    input.max = 20
    input.value = 12.34
    expect(input.value).toBe(12.3)

    input.value = -5
    expect(input.value).toBe(0)

    input.dispose()
  })

  it('commits parsed input with min/max and decimal constraints', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const onChange = vi.fn()
    const input = new RenderNumberInput({
      value: 1,
      min: 0,
      max: 10,
      decimals: 1,
      onChange,
    })

    input.focusIn()
    const ta = inputElement()
    ta.value = '12.34'
    ta.dispatchEvent(new Event('input'))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))

    expect(input.value).toBe(10)
    expect(onChange).toHaveBeenCalledWith(10)
    expect(input.isFocused).toBe(false)

    input.dispose()
  })

  it.each([
    ['Infinity', 0], ['-Infinity', 0], ['1e309', 0], ['-1e309', 0], ['1e308', 2],
  ] as const)('keeps non-finite submission %s as a correctable draft', (text, decimals) => {
    const onChange = vi.fn()
    const listener = vi.fn()
    const input = new RenderNumberInput({ value: 3, decimals, onChange })
    input.subscribeValueChange(listener)
    input.focusIn()
    const ta = inputElement()
    ta.value = text
    ta.dispatchEvent(new Event('input'))
    expect(input.commitEdit()).toBe(false)
    expect(input.commitEdit()).toBe(false)
    expect(input.value).toBe(3)
    expect(ta.value).toBe(text)
    expect(input.isFocused).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()
    ta.value = '1e2'
    ta.dispatchEvent(new Event('input'))
    expect(input.commitEdit()).toBe(true)
    expect(input.value).toBe(100)
    expect(onChange).toHaveBeenCalledOnce()
    input.dispose()
  })

  it('blocks a non-finite form submission even when finite bounds could clamp it', async () => {
    const input = new RenderNumberInput({ value: 3, min: 0, max: 10 })
    const form = new FormSession({ count: 3 })
    const unbind = bindFormField(form, 'count', input, { validateOn: [] })
    const submit = vi.fn()
    input.requestFocus()
    inputElement().value = '1e309'
    inputElement().dispatchEvent(new Event('input'))
    expect((await form.runSubmit(submit)).status).toBe('invalid')
    expect(submit).not.toHaveBeenCalled()
    expect(form.getValue('count')).toBe(3)
    expect(inputElement().value).toBe('1e309')
    unbind()
    form.dispose()
    input.dispose()
  })

  it('commits typed input on blur', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const onChange = vi.fn()
    const input = new RenderNumberInput({
      value: 1,
      decimals: 0,
      onChange,
    })

    input.focusIn()
    const ta = inputElement()
    ta.value = '7'
    ta.dispatchEvent(new Event('input'))
    input.focusOut()

    expect(input.value).toBe(7)
    expect(onChange).toHaveBeenCalledWith(7)
    expect(input.isFocused).toBe(false)

    input.dispose()
  })

  it('publishes committed user values to multiple subscribers while keeping setValue silent', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const onChange = vi.fn()
    const first = vi.fn()
    const second = vi.fn()
    const input = new RenderNumberInput({
      value: 1,
      decimals: 0,
      onChange,
    })
    input.subscribeValueChange(first)
    input.subscribeValueChange(second)

    input.setValue(2)

    expect(input.getValue()).toBe(2)
    expect(onChange).not.toHaveBeenCalled()
    expect(first).not.toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled()

    input.focusIn()
    const ta = inputElement()
    ta.value = '7'
    ta.dispatchEvent(new Event('input'))

    input.setValue(2)
    expect(input.commitEdit()).toBe(true)

    expect(input.value).toBe(7)
    expect(onChange).toHaveBeenCalledOnce()
    expect(first).toHaveBeenCalledWith({
      value: 7,
      previousValue: 2,
      reason: 'commit',
      detail: undefined,
    })
    expect(second).toHaveBeenCalledWith({
      value: 7,
      previousValue: 2,
      reason: 'commit',
      detail: undefined,
    })

    input.dispose()
  })

  it('cancels stale pending text before applying a different external value', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const onChange = vi.fn()
    const listener = vi.fn()
    const input = new RenderNumberInput({ value: 1, onChange })
    input.subscribeValueChange(listener)

    input.focusIn()
    const ta = inputElement()
    ta.value = '9'
    ta.dispatchEvent(new Event('input'))

    input.setValue(3)
    input.focusOut()

    expect(input.value).toBe(3)
    expect(onChange).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()

    input.focusIn()
    ta.value = '-'
    ta.dispatchEvent(new Event('input'))

    expect(input.commitEdit()).toBe(false)
    expect(input.commitEdit()).toBe(false)
    expect(input.value).toBe(3)
    expect(input.isFocused).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    expect(listener).not.toHaveBeenCalled()

    input.dispose()
  })

  it('keeps invalid pending text across consecutive form submissions', async () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const input = new RenderNumberInput({ value: 3 })
    const form = new FormSession({ quantity: 3 })
    const disposeBinding = bindFormField(form, 'quantity', input)
    const submit = vi.fn((draft: Readonly<{ quantity: number }>) => draft.quantity)

    input.requestFocus()
    const ta = inputElement()
    ta.value = '-'
    ta.dispatchEvent(new Event('input'))

    expect(await form.runSubmit(submit)).toEqual({ status: 'invalid' })
    expect(await form.runSubmit(submit)).toEqual({ status: 'invalid' })
    expect(submit).not.toHaveBeenCalled()
    expect(form.getValue('quantity')).toBe(3)
    expect(form.errors.getFieldIssues('quantity')).toEqual([
      expect.objectContaining({ code: 'pending-editor-value' }),
    ])
    expect(input.isFocused).toBe(true)

    ta.value = '4'
    ta.dispatchEvent(new Event('input'))

    expect(await form.runSubmit(submit)).toEqual({
      status: 'submitted',
      value: 4,
    })
    expect(submit).toHaveBeenCalledWith(
      expect.objectContaining({ quantity: 4 }),
      expect.any(AbortSignal),
    )
    expect(form.getValue('quantity')).toBe(4)

    disposeBinding()
    form.dispose()
    input.dispose()
  })

  it('suspends an invalid draft on blur and restores it for correction', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const onChange = vi.fn()
    const onBlur = vi.fn()
    const input = new RenderNumberInput({ value: 3, onChange })
    input.subscribeBlur(onBlur)

    input.requestFocus()
    const ta = inputElement()
    ta.value = '-'
    ta.dispatchEvent(new Event('input'))

    input.blur()

    expect(input.isFocused).toBe(false)
    expect(InputComposer.instance.hasSession).toBe(false)
    expect(input.value).toBe(3)
    expect(input.commitEdit()).toBe(false)
    expect(input.commitEdit()).toBe(false)
    expect(onChange).not.toHaveBeenCalled()
    expect(onBlur).toHaveBeenCalledOnce()

    input.requestFocus()

    expect(input.isFocused).toBe(true)
    expect(InputComposer.instance.hasSession).toBe(true)
    expect(InputComposer.instance.value).toBe('-')

    ta.value = '4'
    ta.dispatchEvent(new Event('input'))

    expect(input.commitEdit()).toBe(true)
    expect(input.value).toBe(4)
    expect(onChange).toHaveBeenCalledWith(4)

    input.dispose()
  })

  it('publishes blur once to every subscriber', () => {
    const first = vi.fn()
    const second = vi.fn()
    const input = new RenderNumberInput({ value: 1 })
    input.subscribeBlur(first)
    input.subscribeBlur(second)

    input.requestFocus()
    expect(input.isFocused).toBe(true)

    input.blur()
    input.blur()

    expect(first).toHaveBeenCalledOnce()
    expect(second).toHaveBeenCalledOnce()

    input.dispose()
  })

  it('finishes the edit session and publishes blur when a commit callback throws', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const error = new Error('number commit failed')
    const valueListener = vi.fn()
    const blurListener = vi.fn()
    const input = new RenderNumberInput({
      value: 1,
      decimals: 0,
      onChange: () => { throw error },
    })
    input.subscribeValueChange(valueListener)
    input.subscribeBlur(blurListener)

    input.requestFocus()
    const ta = inputElement()
    ta.value = '7'
    ta.dispatchEvent(new Event('input'))

    expect(() => input.blur()).toThrow(error)
    expect(input.value).toBe(7)
    expect(input.isFocused).toBe(false)
    expect(InputComposer.instance.hasSession).toBe(false)
    expect(valueListener).toHaveBeenCalledOnce()
    expect(blurListener).toHaveBeenCalledOnce()

    input.blur()
    expect(blurListener).toHaveBeenCalledOnce()
    input.dispose()
  })

  it('does not let old endEdit close a newer number input session', () => {
    vi.useFakeTimers()
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const first = new RenderNumberInput({ value: 1 })
    const second = new RenderNumberInput({ value: 2 })

    first.focusIn()
    second.focusIn()
    first.focusOut()

    expect(InputComposer.instance.hasSession).toBe(true)
    expect(InputComposer.instance.value).toBe('2')

    first.dispose()
    second.dispose()
  })

  it('positions the shared composer in logical pixels for number edits', () => {
    vi.stubGlobal('devicePixelRatio', 2)
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const input = new RenderNumberInput({
      value: 12,
    })
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')
    const style = deriveTextInputStyle(ImGuiDarkTheme)

    input.offset = { x: 20, y: 30 }
    input.layout(constraints)
    input.focusIn()

    expect(updatePosition).toHaveBeenLastCalledWith(
      20 + (input as any)._fieldWidth - input.btnWidth - style.padding,
      30 + style.padding + 5,
    )

    input.dispose()
  })

  it('keeps numeric text right-aligned when editing starts', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const input = new RenderNumberInput({ value: 12 })
    input.offset = { x: 0, y: 0 }
    input.layout(constraints)

    const idlePaint = createTextRecordingContext()
    input.performPaint(idlePaint.context, { x: 0, y: 0 })
    const idleValue = idlePaint.fillText.mock.calls.find(call => call[0] === '12')

    input.focusIn()
    const editingPaint = createTextRecordingContext()
    input.performPaint(editingPaint.context, { x: 0, y: 0 })
    const editingValue = editingPaint.fillText.mock.calls.find(call => call[0] === '12')

    expect(editingValue?.[1] + 16).toBe(idleValue?.[1])

    input.dispose()
  })

  it('keeps IME composition text inside the right-aligned editing area', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')
    const input = new RenderNumberInput({ value: 12 })
    input.offset = { x: 0, y: 0 }
    input.layout(constraints)
    input.focusIn()

    const ta = inputElement()
    ta.dispatchEvent(new CompositionEvent('compositionstart'))
    ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: '中' }))

    const painted = createTextRecordingContext()
    input.performPaint(painted.context, { x: 0, y: 0 })
    const valueCall = painted.fillText.mock.calls.find(call => call[0] === '12')
    const right = (input as any)._fieldWidth - (input as any)._stepperWidth() -
      deriveTextInputStyle(ImGuiDarkTheme).padding

    expect(valueCall).toBeDefined()
    expect(valueCall![1] + 24).toBe(right)
    expect(updatePosition).toHaveBeenLastCalledWith(
      right,
      deriveTextInputStyle(ImGuiDarkTheme).padding + 5,
    )

    input.dispose()
  })

  it('keeps value-area pointer down editing side effects before drag acceptance', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const arena = new GestureArenaManager()
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()
    const input = new RenderNumberInput({
      value: 123,
    })

    input.offset = { x: 0, y: 0 }
    input.layout(constraints)
    input.onPointerDown({
      pointerId: 1,
      position: { x: input.btnWidth + 8, y: 10 },
      type: 'down',
      setPointerCapture,
      releasePointerCapture,
      joinGestureArena: member => arena.add(1, member),
    })
    arena.close(1)
    input.onPointerMove({ pointerId: 1, position: { x: input.btnWidth + 9, y: 11 }, type: 'move' })

    expect(input.isFocused).toBe(true)
    expect(InputComposer.instance.hasSession).toBe(true)
    expect(setPointerCapture).not.toHaveBeenCalled()

    input.onPointerUp({ pointerId: 1, position: { x: input.btnWidth + 9, y: 11 }, type: 'up' })

    expect(input.isFocused).toBe(true)
    expect(releasePointerCapture).not.toHaveBeenCalled()

    input.dispose()
  })

  it('selects only the fractional digits on double click', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const input = new RenderNumberInput({ value: 10, decimals: 2 })
    const style = deriveTextInputStyle(ImGuiDarkTheme)

    input.offset = { x: 0, y: 0 }
    input.layout(constraints)
    input.focusIn()
    const textOrigin = (input as any)._textOriginX('10.00')
    input.onDoubleClick({ x: textOrigin + 8 * 3 + 4, y: style.height / 2 })

    expect(InputComposer.instance.selectionStart).toBe(3)
    expect(InputComposer.instance.selectionEnd).toBe(5)
    expect((input as any)._textInput.selStart).toBe(3)
    expect((input as any)._textInput.selEnd).toBe(5)

    input.dispose()
  })

  it('accepts value-area horizontal selection drag after slop and releases on up', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const arena = new GestureArenaManager()
    const competitor: GestureArenaMember = {
      acceptGesture: vi.fn(),
      rejectGesture: vi.fn(),
    }
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()
    const input = new RenderNumberInput({
      value: 12345,
    })

    input.offset = { x: 0, y: 0 }
    input.layout(constraints)
    input.onPointerDown({
      pointerId: 1,
      position: { x: input.btnWidth + 8, y: 10 },
      type: 'down',
      setPointerCapture,
      releasePointerCapture,
      joinGestureArena: member => arena.add(1, member),
    })
    arena.add(1, competitor)
    arena.close(1)
    input.onPointerMove({ pointerId: 1, position: { x: input.btnWidth + 48, y: 11 }, type: 'move' })

    expect(setPointerCapture).toHaveBeenCalledTimes(1)
    expect(competitor.rejectGesture).toHaveBeenCalledWith(1)
    expect((input as any)._dragging).toBe(true)

    input.onPointerUp({ pointerId: 1, position: { x: input.btnWidth + 48, y: 11 }, type: 'up' })
    input.onPointerMove({ pointerId: 1, position: { x: input.btnWidth + 80, y: 11 }, type: 'move' })

    expect(releasePointerCapture).toHaveBeenCalledTimes(1)
    expect((input as any)._dragging).toBe(false)

    input.dispose()
  })

  it('rejects value-area vertical drag intent without capturing or ending editing', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const arena = new GestureArenaManager()
    const setPointerCapture = vi.fn()
    const releasePointerCapture = vi.fn()
    const input = new RenderNumberInput({
      value: 123,
    })

    input.offset = { x: 0, y: 0 }
    input.layout(constraints)
    input.onPointerDown({
      pointerId: 1,
      position: { x: input.btnWidth + 8, y: 10 },
      type: 'down',
      setPointerCapture,
      releasePointerCapture,
      joinGestureArena: member => arena.add(1, member),
    })
    arena.close(1)
    input.onPointerMove({ pointerId: 1, position: { x: input.btnWidth + 9, y: 30 }, type: 'move' })
    input.onPointerUp({ pointerId: 1, position: { x: input.btnWidth + 9, y: 30 }, type: 'up' })

    expect(input.isFocused).toBe(true)
    expect(setPointerCapture).not.toHaveBeenCalled()
    expect(releasePointerCapture).not.toHaveBeenCalled()
    expect((input as any)._dragging).toBe(false)

    input.dispose()
  })

  it('re-derives layout metrics from the pipeline theme context', () => {
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    const input = new RenderNumberInput({
      value: 1,
    })

    input.attach(owner)
    input.layout(constraints)

    const nextTheme = { ...ImGuiLightTheme, fontSize: ImGuiLightTheme.fontSize + 2, controlHeight: ImGuiLightTheme.controlHeight + 4 }
    owner.setTheme(nextTheme)
    input.markNeedsLayout()
    owner.flushLayout()

    expect(input.btnWidth).toBe(deriveNumberStepperStyle(nextTheme).width)
    expect(input.size.height).toBe(deriveTextInputStyle(nextTheme).height)

    input.dispose()
  })

  it('uses token-derived focused field and pressed button colors from the paint context', () => {
    const input = new RenderNumberInput({
      value: 1,
    })
    const inputStyle = deriveTextInputStyle(ImGuiLightTheme)
    const stepperStyle = deriveNumberStepperStyle(ImGuiLightTheme)
    input.size = { width: 160, height: inputStyle.height }
    ;(input as any)._focused = true
    ;(input as any)._pressedBtn = 'down'

    const painted = paintNumberInputStyles(input, ImGuiLightTheme)

    expect(painted.fillStyles[0]).toBe(colorToCSS(resolveBgColor(inputStyle.inputBg, 'focused')))
    expect(painted.strokeStyles[0]).toBe(colorToCSS(resolveBgColor(inputStyle.inputBorder, 'focused')))
    expect(painted.fillStyles[1]).toBe(colorToCSS(resolveBgColor(stepperStyle.background, 'normal')))
    expect(painted.fillStyles[2]).toBe(colorToCSS(resolveBgColor(stepperStyle.background, 'pressed')))

    input.dispose()
  })

  it('keeps stepper button fills inside the input border', () => {
    const input = new RenderNumberInput({
      value: 1,
    })
    const inputStyle = deriveTextInputStyle(ImGuiLightTheme)
    input.size = { width: 160, height: inputStyle.height }

    const painted = paintNumberInputStyles(input, ImGuiLightTheme)

    expect(painted.fillRects).toContainEqual([
      160 - input.btnWidth,
      1,
      input.btnWidth - 1,
      inputStyle.height / 2 - 1,
    ])
    expect(painted.fillRects).toContainEqual([
      160 - input.btnWidth,
      inputStyle.height / 2,
      input.btnWidth - 1,
      inputStyle.height / 2 - 1,
    ])

    input.dispose()
  })

  it('clamps the stepper inside an extremely narrow input', () => {
    const input = new RenderNumberInput({ value: 1 })
    input.layout({ minWidth: 0, maxWidth: 12, minHeight: 0, maxHeight: 40 })

    const painted = paintNumberInputStyles(input)

    expect((input as any)._stepperWidth()).toBe(10)
    expect(painted.fillRects).not.toHaveLength(0)
    for (const [x, , width] of painted.fillRects) {
      expect(x).toBeGreaterThanOrEqual(0)
      expect(x + width).toBeLessThanOrEqual(12)
    }
    expect((input as any)._btnAt({ x: 11, y: 4 })).toBe('up')

    input.dispose()
  })

  it('paints the input border once around the clipped stepper buttons', () => {
    const input = new RenderNumberInput({
      value: 1,
    })
    const inputStyle = deriveTextInputStyle(ImGuiLightTheme)
    input.size = { width: 160, height: inputStyle.height }

    const painted = paintNumberInputStyles(input, ImGuiLightTheme)
    const expectedBorder = colorToCSS(resolveBgColor(inputStyle.inputBorder, 'normal'))

    expect(painted.strokeStyles[0]).toBe(expectedBorder)
    expect(painted.roundedStrokes.filter(style => style === expectedBorder)).toHaveLength(1)

    input.dispose()
  })

  it('prevents disabled number inputs from stepping', () => {
    const onChange = vi.fn()
    const input = new RenderNumberInput({
      value: 1,
      disabled: true,
      onChange,
    })
    const style = deriveTextInputStyle(ImGuiDarkTheme)

    input.layout(constraints)
    input.onPointerDown({ pointerId: 1, position: { x: input.size.width - input.btnWidth / 2, y: style.height / 2 }, type: 'down' })
    input.onWheel({ pointerId: 1, position: { x: 20, y: 10 }, type: 'wheel', deltaX: 0, deltaY: -1 })

    expect(input.size.height).toBe(style.height)
    expect(input.value).toBe(1)
    expect(onChange).not.toHaveBeenCalled()

    input.dispose()
  })

  it('keeps readonly number inputs from editing or stepping', () => {
    const onChange = vi.fn()
    const input = new RenderNumberInput({
      value: 1,
      readonly: true,
      onChange,
    })

    input.layout(constraints)
    input.focusIn()
    input.onPointerDown({ pointerId: 1, position: { x: 175, y: 10 }, type: 'down' })
    input.onWheel({ pointerId: 1, position: { x: 80, y: 10 }, type: 'wheel', deltaX: 0, deltaY: -1 })

    expect(input.isFocused).toBe(false)
    expect(input.value).toBe(1)
    expect(onChange).not.toHaveBeenCalled()
    expect(FocusManager.instance.scopeStack[0]?.focusables.includes(input)).toBe(false)

    input.readonly = false
    input.focusIn()

    expect(input.isFocused).toBe(true)

    input.dispose()
  })

  it('ignores horizontal wheel input', () => {
    const onChange = vi.fn()
    const input = new RenderNumberInput({ value: 1, onChange })
    input.layout(constraints)

    input.onWheel({
      pointerId: 1,
      position: { x: 80, y: 10 },
      type: 'wheel',
      deltaX: 1,
      deltaY: 0,
    })

    expect(input.value).toBe(1)
    expect(onChange).not.toHaveBeenCalled()
    input.dispose()
  })

  it('allows hover wheel stepping only when explicitly enabled', () => {
    const onChange = vi.fn()
    const input = new RenderNumberInput({ value: 1, step: 0.5, decimals: 1, max: 2, wheelMode: 'hover', onChange })
    input.layout(constraints)
    const event = { pointerId: 1, position: { x: 20, y: 10 }, type: 'wheel' as const, deltaX: 0, deltaY: -1 }

    expect(input.wheelMode).toBe('hover')
    expect(input.onWheel(event)).toBeUndefined()
    expect(input.value).toBe(1.5)
    input.onWheel(event)
    input.onWheel(event)
    expect(input.value).toBe(2)
    expect(onChange).toHaveBeenCalledWith(1.5)
    expect(input.isFocused).toBe(false)
    input.dispose()
  })

  it('defaults to parent scrolling without changing the value until focused, and again after blur', () => {
    const onChange = vi.fn()
    const input = new RenderNumberInput({ value: 3, onChange })
    input.layout(constraints)
    const event = { pointerId: 1, position: { x: 20, y: 10 }, type: 'wheel' as const, deltaX: 0, deltaY: -1 }

    expect(input.wheelMode).toBe('focus')
    expect(input.onWheel(event)).toBe(false)
    expect(input.onWheel({ ...event, deltaY: 1 })).toBe(false)
    expect(input.value).toBe(3)
    expect(onChange).not.toHaveBeenCalled()
    input.focusIn()
    expect(input.onWheel(event)).toBeUndefined()
    expect(input.value).toBe(4)
    expect(InputComposer.instance.value).toBe('4')
    input.onWheel({ ...event, position: { x: 500, y: 500 } })
    expect(input.value).toBe(4)
    input.focusOut()
    onChange.mockClear()
    expect(input.onWheel(event)).toBe(false)
    expect(input.value).toBe(4)
    expect(onChange).not.toHaveBeenCalled()
    input.dispose()
  })

  it('changes wheel modes at runtime without disabling keyboard or button stepping', () => {
    const onChange = vi.fn()
    const input = new RenderNumberInput({ value: 1, wheelMode: 'none', onChange })
    input.layout(constraints)
    input.focusIn()
    const event = { pointerId: 1, position: { x: 20, y: 10 }, type: 'wheel' as const, deltaX: 0, deltaY: -1 }

    expect(input.onWheel(event)).toBe(false)
    expect(input.value).toBe(1)
    expect(onChange).not.toHaveBeenCalled()
    inputElement().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }))
    expect(input.value).toBe(2)
    const position = { x: input.size.width - input.btnWidth / 2, y: 5 }
    input.onPointerDown({ pointerId: 1, position, type: 'down' })
    input.onPointerUp({ pointerId: 1, position, type: 'up' })
    expect(input.value).toBe(3)
    input.wheelMode = 'hover'
    input.onWheel({ ...event, deltaY: 1 })
    expect(input.value).toBe(2)
    input.wheelMode = 'none'
    expect(input.onWheel(event)).toBe(false)
    expect(input.value).toBe(2)
    input.dispose()
  })

  it('clears editing and pointer state when disabled dynamically', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const input = new RenderNumberInput({ value: 12 })
    input.offset = { x: 0, y: 0 }
    input.layout(constraints)
    input.focusIn()
    input.onPointerMove({ pointerId: 1, position: { x: input.size.width - input.btnWidth / 2, y: input.size.height / 2 }, type: 'move' })
    ;(input as any)._pressedBtn = 'down'
    ;(input as any)._dragging = true

    expect(input.isFocused).toBe(true)
    expect((input as any)._editing).toBe(true)
    expect((input as any)._hovered).toBe(true)
    expect((input as any)._hoveredBtn).toBe('down')

    input.disabled = true

    expect(input.isFocused).toBe(false)
    expect((input as any)._editing).toBe(false)
    expect((input as any)._hovered).toBe(false)
    expect((input as any)._hoveredBtn).toBeNull()
    expect((input as any)._pressedBtn).toBeNull()
    expect((input as any)._dragging).toBe(false)
    expect(FocusManager.instance.scopeStack[0]?.focusables.includes(input)).toBe(false)

    input.onPointerMove({ pointerId: 1, position: { x: input.size.width - input.btnWidth / 2, y: input.size.height / 2 }, type: 'move' })

    expect((input as any)._hovered).toBe(false)
    expect((input as any)._hoveredBtn).toBeNull()

    input.dispose()
  })

  it('rejects pending value-area gestures when disabled dynamically', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const arena = new GestureArenaManager()
    const input = new RenderNumberInput({ value: 12 })
    input.offset = { x: 0, y: 0 }
    input.layout(constraints)
    input.focusIn()

    input.onPointerDown({
      pointerId: 1,
      position: { x: input.btnWidth + 8, y: input.size.height / 2 },
      type: 'down',
      joinGestureArena: member => arena.add(1, member),
    })

    expect((input as any)._pendingGesture.isPending).toBe(true)
    expect(arena.has(1)).toBe(true)

    input.disabled = true

    expect((input as any)._pendingGesture.isPending).toBe(false)
    expect(arena.has(1)).toBe(false)
    expect((input as any)._dragging).toBe(false)

    input.dispose()
  })

  it('cancels editing and pointer state when readonly is enabled dynamically', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const input = new RenderNumberInput({ value: 12 })
    input.offset = { x: 0, y: 0 }
    input.layout(constraints)
    input.focusIn()
    input.onPointerMove({ pointerId: 1, position: { x: input.size.width - input.btnWidth / 2, y: input.size.height / 2 }, type: 'move' })
    ;(input as any)._pressedBtn = 'down'
    ;(input as any)._dragging = true

    input.readonly = true

    expect(input.isFocused).toBe(false)
    expect((input as any)._editing).toBe(false)
    expect((input as any)._hovered).toBe(false)
    expect((input as any)._hoveredBtn).toBeNull()
    expect((input as any)._pressedBtn).toBeNull()
    expect((input as any)._dragging).toBe(false)
    expect(FocusManager.instance.scopeStack[0]?.focusables.includes(input)).toBe(false)

    input.onPointerMove({ pointerId: 1, position: { x: input.size.width - input.btnWidth / 2, y: input.size.height / 2 }, type: 'move' })

    expect((input as any)._hovered).toBe(false)
    expect((input as any)._hoveredBtn).toBeNull()

    input.dispose()
  })

  it('renders prefix and suffix around the numeric value area', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const input = new RenderNumberInput({
      value: 12,
      prefixText: '$',
      suffixText: 'kg',
    })
    input.size = { width: 180, height: deriveTextInputStyle(ImGuiDarkTheme).height }

    const painted = createTextRecordingContext()
    input.performPaint(painted.context, { x: 0, y: 0 })

    expect(painted.fillText.mock.calls.some(call => call[0] === '$')).toBe(true)
    expect(painted.fillText.mock.calls.some(call => call[0] === 'kg')).toBe(true)

    input.dispose()
  })

  it('renders IME text between prefix and suffix while editing', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const input = new RenderNumberInput({ value: 1, decimals: 0 })
    input.size = { width: 160, height: deriveTextInputStyle(ImGuiDarkTheme).height }
    input.focusIn()
    ;(input as any)._editText = 'abcdef'
    ;(input as any)._textInput.setSelection(2, 2, { cursorPos: 2, syncComposer: true })

    const ta = inputElement()
    ta.dispatchEvent(new CompositionEvent('compositionstart'))
    ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: '中' }))

    const painted = createTextRecordingContext()
    input.performPaint(painted.context, { x: 0, y: 0 })

    expect(painted.fillText.mock.calls.some(call => call[0] === 'ab')).toBe(true)
    expect(painted.fillText.mock.calls.some(call => call[0] === '中')).toBe(true)
    expect(painted.fillText.mock.calls.some(call => call[0] === 'cdef')).toBe(true)

    input.dispose()
  })

  it('updates visible text immediately when stepping with buttons during editing', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const input = new RenderNumberInput({ value: 1 })
    input.offset = { x: 0, y: 0 }
    input.layout(constraints)
    input.focusIn()

    const stepperX = input.size.width - input.btnWidth / 2
    input.onPointerDown({ pointerId: 1, position: { x: stepperX, y: input.size.height / 4 }, type: 'down' })

    expect(input.value).toBe(2)
    expect((input as any)._editText).toBe('2')
    expect(InputComposer.instance.value).toBe('2')

    input.onPointerUp({ pointerId: 1, position: { x: stepperX, y: input.size.height / 4 }, type: 'up' })
    input.onPointerDown({ pointerId: 1, position: { x: stepperX, y: input.size.height * 3 / 4 }, type: 'down' })

    expect(input.value).toBe(1)
    expect((input as any)._editText).toBe('1')

    input.dispose()
  })

  it.each(['button', 'keyboard', 'wheel'] as const)('steps from the pending draft through %s with one notification', trigger => {
    const onChange = vi.fn()
    const listener = vi.fn()
    const input = new RenderNumberInput({ value: 1, step: 0.5, decimals: 1, max: 13, onChange })
    input.subscribeValueChange(listener)
    input.layout(constraints)
    input.focusIn()
    const ta = inputElement()
    ta.value = '12.4'
    ta.setSelectionRange(4, 4)
    ta.dispatchEvent(new Event('input'))
    if (trigger === 'wheel') input.onWheel({ pointerId: 1, type: 'wheel', position: { x: 20, y: 10 }, deltaX: 0, deltaY: -1 })
    else if (trigger === 'keyboard') ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', cancelable: true }))
    else input.onPointerDown({ pointerId: 1, type: 'down', position: { x: input.size.width - input.btnWidth / 2, y: 5 } })
    expect(input.value).toBe(12.9)
    expect(ta.value).toBe('12.9')
    expect(input.isFocused).toBe(true)
    expect(onChange).toHaveBeenCalledOnce()
    expect(listener).toHaveBeenCalledOnce()
    expect(listener).toHaveBeenCalledWith(expect.objectContaining({ previousValue: 1, value: 12.9, reason: 'step' }))
    input.onWheel({ pointerId: 1, type: 'wheel', position: { x: 20, y: 10 }, deltaX: 0, deltaY: -1 })
    expect(input.value).toBe(13)
    input.dispose()
  })

  it.each(['', '-', '.', 'invalid', 'Infinity'])('preserves invalid draft %s through every step trigger', draft => {
    const onChange = vi.fn()
    const input = new RenderNumberInput({ value: 3, onChange })
    input.layout(constraints)
    input.focusIn()
    const ta = inputElement()
    ta.value = draft
    ta.dispatchEvent(new Event('input'))
    input.onWheel({ pointerId: 1, type: 'wheel', position: { x: 20, y: 10 }, deltaX: 0, deltaY: 1 })
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }))
    input.onPointerDown({ pointerId: 1, type: 'down', position: { x: input.size.width - input.btnWidth / 2, y: 5 } })
    expect(input.value).toBe(3)
    expect(ta.value).toBe(draft)
    expect(input.isFocused).toBe(true)
    expect(onChange).not.toHaveBeenCalled()
    input.dispose()
  })

  it('does not step over an active IME composition', () => {
    const onChange = vi.fn()
    const input = new RenderNumberInput({ value: 3, onChange })
    input.layout(constraints)
    input.focusIn()
    const ta = inputElement()
    ta.dispatchEvent(new CompositionEvent('compositionstart'))
    ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: '中' }))
    input.onWheel({ pointerId: 1, type: 'wheel', position: { x: 20, y: 10 }, deltaX: 0, deltaY: -1 })
    const arrow = new KeyboardEvent('keydown', { key: 'ArrowUp', isComposing: true, cancelable: true })
    ta.dispatchEvent(arrow)
    input.onPointerDown({ pointerId: 1, type: 'down', position: { x: input.size.width - input.btnWidth / 2, y: 5 } })
    expect(input.value).toBe(3)
    expect(onChange).not.toHaveBeenCalled()
    expect(arrow.defaultPrevented).toBe(false)
    expect((input as any)._textInput.composing).toBe(true)
    input.dispose()
  })

  it('treats pointer leave as hover cleanup without aborting active editing state', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const input = new RenderNumberInput({ value: 1 })
    input.offset = { x: 0, y: 0 }
    input.layout(constraints)
    input.focusIn()
    ;(input as any)._hovered = true
    ;(input as any)._hoveredBtn = 'up'

    input.onPointerLeave({ pointerId: 1, position: { x: 200, y: 10 }, type: 'move' })

    expect((input as any)._hovered).toBe(false)
    expect((input as any)._hoveredBtn).toBeNull()
    expect(input.isFocused).toBe(true)

    input.onPointerCancel({ pointerId: 1, position: { x: 200, y: 10 }, type: 'cancel' })

    expect((input as any)._dragging).toBe(false)
    input.dispose()
  })
})

describe('RenderNumberInput layout', () => {
  it('reserves and clips the trailing label inside its reported width', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 8)
    const input = new RenderNumberInput({ value: 3.14, decimals: 2, label: '浮点' })
    const style = deriveTextInputStyle(ImGuiLightTheme)
    input.layout(constraints, false, { theme: ImGuiLightTheme })

    const expectedFieldWidth = constraints.maxWidth - 16 - style.itemSpacing
    expect((input as any)._fieldWidth).toBe(expectedFieldWidth)

    const painted = createTextRecordingContext(ImGuiLightTheme)
    input.performPaint(painted.context, { x: 0, y: 0 })
    const labelCall = painted.fillText.mock.calls.find(call => call[0] === '浮点')
    expect(labelCall?.[1]).toBe(expectedFieldWidth + style.itemSpacing)
    expect((input as any)._hitField({ x: constraints.maxWidth - 1, y: style.height / 2 })).toBe(false)

    input.dispose()
  })
})

describe('strict optional numeric values',()=>{
  it('keeps mixed and empty separate from zero without publishing untouched focus',()=>{
    const changed=vi.fn(),input=new RenderNumberInput({value:7,valueState:'mixed',allowEmpty:true,commitMode:'strict',onValueStateChange:changed})
    expect(input.getNullableValue()).toBeUndefined();input.focusIn();input.focusOut();expect(input.valueState).toBe('mixed');expect(changed).not.toHaveBeenCalled()
    input.setDraftText('');expect(input.commitEdit()).toBe(true);expect(input.getNullableValue()).toBeNull();expect(changed).toHaveBeenLastCalledWith('empty',undefined)
    input.setDraftText('0');expect(input.commitEdit()).toBe(true);expect(input.getNullableValue()).toBe(0);expect(input.valueState).toBe('value');input.dispose()
  })
  it.each(['12mm','1e','0x10','Infinity','1e309','1e-999','11','-1','1.25'])('rejects complete invalid integer/range input %s without clamping or changing committed state',raw=>{
    const changed=vi.fn(),input=new RenderNumberInput({value:3,integer:true,min:0,max:10,commitMode:'strict',onValueStateChange:changed})
    input.setDraftText(raw);expect(input.validateEdit()).toBe(false);expect(input.commitEdit()).toBe(false);expect(input.value).toBe(3);expect(input.draftText).toBe(raw);expect(changed).not.toHaveBeenCalled();input.dispose()
  })
  it('preserves decimal values and supports a complete custom font-size parser',()=>{
    const input=new RenderNumberInput({value:1,commitMode:'strict'});input.setDraftText('0.3333333333333333');expect(input.commitEdit()).toBe(true);expect(input.value).toBe(.3333333333333333)
    input.parseText=s=>s==='小四'?12:undefined;input.setDraftText('小四');expect(input.commitEdit()).toBe(true);expect(input.value).toBe(12);input.dispose()
  })
  it('strict disable cancels a pending draft and external value/state updates stay silent',()=>{
    const onChange=vi.fn(),state=vi.fn(),input=new RenderNumberInput({value:2,commitMode:'strict',allowEmpty:true,onChange,onValueStateChange:state})
    input.setDraftText('5');input.disabled=true;expect(input.value).toBe(2);expect(input.isEditing).toBe(false);expect(onChange).not.toHaveBeenCalled();input.setNullableValue(null);input.setNullableValue(undefined);input.setValue(0);expect(input.getNullableValue()).toBe(0);expect(state).not.toHaveBeenCalled();input.dispose()
  })
})

it('strict stepping preserves decimal precision and establishes an explicit value from mixed state',()=>{
 const input=new RenderNumberInput({value:.3333333333333333,step:.1,commitMode:'strict'});input.focusIn();inputElement().dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp'}));expect(input.value).toBe(.4333333333333333);input.dispose()
 const mixed=new RenderNumberInput({value:19,valueState:'mixed',min:10,max:20,commitMode:'strict'});mixed.focusIn();inputElement().dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp'}));expect(mixed.getNullableValue()).toBe(10);mixed.dispose()
})
it('explicit deletion of a mixed placeholder clears it, and stepping a blank optional draft starts a value',()=>{
 const input=new RenderNumberInput({value:8,valueState:'mixed',allowEmpty:true,commitMode:'strict'});input.focusIn();inputElement().dispatchEvent(new KeyboardEvent('keydown',{key:'Backspace'}));expect(input.commitEdit()).toBe(true);expect(input.getNullableValue()).toBeNull()
 input.focusIn();inputElement().dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp'}));expect(input.getNullableValue()).toBe(1);input.dispose()
})
