import { afterEach, describe, expect, it, vi } from 'vitest'
import { InputComposer } from './input_composer'
import { SingleLineTextInput } from './single_line_text_input'
import { TextInputController } from './text_input_controller'

afterEach(() => {
  InputComposer.instance.dispose()
  vi.restoreAllMocks()
})

describe('SingleLineTextInput', () => {
  it('measures the mask but selects only whole source characters during a drag', () => {
    const controller = new TextInputController()
    const helper = new SingleLineTextInput({
      controller,
      getDisplayText: () => '•••••',
      getSourceText: () => '👩‍💻',
      measureText: text => {
        expect(['', '•••••']).toContain(text)
        return text.length * 8
      },
      getViewportWidth: () => 80,
      getTextOrigin: () => ({ x: 10, y: 20 }),
    })
    helper.setSelectionFromLocal(10)
    helper.setSelectionFromLocal(30, { extend: true })
    expect([controller.selStart, controller.selEnd]).toEqual([0, 5])
    expect(helper.hitCharacterIndexFromGlobal(40)).toBe(0)
    controller.dispose()
  })

  it('selects the word under the global pointer position', () => {
    const controller = new TextInputController()
    const helper = new SingleLineTextInput({
      controller,
      getDisplayText: () => '10.00',
      measureText: text => text.length * 8,
      getViewportWidth: () => 80,
      getTextOrigin: () => ({ x: 10, y: 20 }),
    })

    expect(helper.selectWordFromGlobal(10 + 8 * 3 + 4)).toEqual({ start: 3, end: 5 })
    expect(controller.selStart).toBe(3)
    expect(controller.selEnd).toBe(5)
    expect(helper.selectWordFromGlobal(10 + 8 * 2 + 4)).toBeNull()

    controller.dispose()
  })

  it('maps global coordinates to selection, scrolling, and composer position', () => {
    const controller = new TextInputController()
    const helper = new SingleLineTextInput({
      controller,
      getDisplayText: () => 'abcdef',
      measureText: text => text.length * 8,
      getViewportWidth: () => 20,
      getTextOrigin: () => ({ x: 10, y: 20 }),
    })
    const updatePosition = vi.spyOn(InputComposer.instance, 'updatePosition')

    helper.setSelectionFromGlobal(10 + 17, { syncComposer: true })
    expect(controller.cursorPos).toBe(2)
    expect(controller.selStart).toBe(2)
    expect(controller.selEnd).toBe(2)

    controller.setSelection(4, 4, { cursorPos: 4 })
    helper.scrollToCursor()
    expect(controller.scrollX).toBe(14)

    helper.updateComposerPosition()
    expect(updatePosition).toHaveBeenLastCalledWith(10 + 32 - 14, 25)

    controller.dispose()
  })

  it('does not derive horizontal scroll from an unavailable viewport', () => {
    const controller = new TextInputController()
    const helper = new SingleLineTextInput({
      controller,
      getDisplayText: () => 'prefilled title',
      measureText: text => text.length * 8,
      getViewportWidth: () => 0,
      getTextOrigin: () => ({ x: 0, y: 0 }),
    })

    controller.setSelection(15, 15, { cursorPos: 15 })
    const result = helper.scrollToCursor()

    expect(controller.scrollX).toBe(0)
    expect(result).toEqual({
      scrollChanged: false,
      unrevealedLeft: 0,
      unrevealedRight: 120,
    })

    controller.dispose()
  })

  it('clamps stale horizontal scroll when the viewport expands', () => {
    const controller = new TextInputController()
    let viewportWidth = 20
    const helper = new SingleLineTextInput({
      controller,
      getDisplayText: () => 'abcdef',
      measureText: text => text.length * 8,
      getViewportWidth: () => viewportWidth,
      getTextOrigin: () => ({ x: 0, y: 0 }),
    })

    controller.setSelection(6, 6, { cursorPos: 6 })
    helper.scrollToCursor()
    expect(controller.scrollX).toBeGreaterThan(0)

    viewportWidth = 100
    helper.scrollToCursor()
    expect(controller.scrollX).toBe(0)

    controller.dispose()
  })

  it('reveals a cursor against an offset viewport when text scrolling can reach it', () => {
    const controller = new TextInputController()
    const helper = new SingleLineTextInput({
      controller,
      getDisplayText: () => 'abcdefgh',
      measureText: text => text.length * 8,
      getViewportWidth: () => 20,
      getViewportOffsetX: () => 20,
      getTextOrigin: () => ({ x: 10, y: 20 }),
    })

    controller.setSelection(8, 8, { cursorPos: 8 })
    const result = helper.scrollToCursor()

    expect(controller.scrollX).toBe(26)
    expect(result).toEqual({
      scrollChanged: true,
      unrevealedLeft: 0,
      unrevealedRight: 0,
    })

    controller.dispose()
  })

  it('reports viewport offset that cannot be resolved by non-negative text scrolling', () => {
    const controller = new TextInputController()
    const helper = new SingleLineTextInput({
      controller,
      getDisplayText: () => 'abc',
      measureText: text => text.length * 8,
      getViewportWidth: () => 20,
      getViewportOffsetX: () => 60,
      getTextOrigin: () => ({ x: 10, y: 20 }),
    })

    controller.setSelection(3, 3, { cursorPos: 3 })
    const result = helper.scrollToCursor()

    expect(controller.scrollX).toBe(0)
    expect(result).toEqual({
      scrollChanged: false,
      unrevealedLeft: 36,
      unrevealedRight: 0,
    })

    controller.dispose()
  })
})
