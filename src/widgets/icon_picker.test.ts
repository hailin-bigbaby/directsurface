// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { InputComposer } from '../core/input_composer'
import { PopupManager } from '../core/popup_manager'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { RenderIconPicker } from './icon_picker'

afterEach(() => {
  PopupManager.disposeInstance()
  FocusManager.disposeInstance()
  InputComposer.instance.dispose()
  vi.restoreAllMocks()
})

function setup() {
  const onChange = vi.fn()
  const picker = new RenderIconPicker({ value: 'search', onChange, columns: 5 })
  PopupManager.instance.setContextProvider(() => ({ theme: ImGuiDarkTheme, viewport: { width: 600, height: 480, dpr: 1 } }))
  picker.layout({ minWidth: 0, maxWidth: 250, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
  picker.open()
  const panel = picker['panel']
  const query = (value: string) => {
    panel.search.value = value
    panel.search.onChange!(value)
  }
  return { picker, onChange, panel, query }
}

describe('RenderIconPicker', () => {
  it('bounds opening and search focus damage, including after a previous query', () => {
    const invalidate = vi.fn()
    PopupManager.instance.setPaintInvalidator(invalidate)
    const { picker, query } = setup()
    for (let round = 0; round < 2; round++) {
      expect(invalidate).toHaveBeenCalled()
      for (const [damage] of invalidate.mock.calls) {
        expect(damage).toBeDefined()
        expect(damage.width).toBeLessThan(600)
        expect(damage.height).toBeLessThan(480)
      }
      query('person')
      picker.close()
      expect(invalidate).toHaveBeenLastCalledWith()
      invalidate.mockClear()
      if (!round) picker.open()
    }
    picker.dispose()
  })

  it('does not apply a previously handled Web arrow twice', () => {
    const { picker, panel } = setup()
    const event = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true })
    const start = panel.grid.active
    panel.search.onKeyDown!(event)
    document.getElementById('__ds_ui_input__')!.dispatchEvent(event)
    expect(panel.grid.active).toBe(start + 1)
    picker.dispose()
  })

  it('filters case-insensitively, keeps no-match confirmation inert and submits once', () => {
    const { picker, onChange, panel, query } = setup()
    query('not-a-real-icon-12345')
    panel.search.onSearch!('')
    expect(picker.isOpen).toBe(true)
    expect(picker.value).toBe('search')
    query('PeRsOn')
    expect(panel.grid.names).toContain('person')
    panel.search.onSearch!('person')
    expect(onChange.mock.calls).toEqual([['person']])
    expect(picker.isOpen).toBe(false)
    picker.value = 'search'
    expect(onChange).toHaveBeenCalledOnce()
    picker.dispose()
  })

  it('cancels keyboard changes, restores focus and supports clear', () => {
    const { picker, panel, onChange } = setup()
    panel.search.onKeyDown!(new KeyboardEvent('keydown', { key: 'ArrowRight' }))
    PopupManager.instance.handleKeyDown(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(picker.value).toBe('search')
    expect(FocusManager.instance.current).toBe(picker)
    expect(onChange).not.toHaveBeenCalled()
    picker.onKeyDown(new KeyboardEvent('keydown', { key: 'Delete' }))
    expect(onChange.mock.calls).toEqual([[null]])
    picker.dispose()
  })

  it('closes on readonly, disabled and disposal and ignores further input while locked', () => {
    const { picker, onChange } = setup()
    picker.readonly = true
    picker.open()
    expect(picker.isOpen).toBe(false)
    picker.readonly = false
    picker.open()
    picker.disabled = true
    expect(picker.isOpen).toBe(false)
    picker.onKeyDown(new KeyboardEvent('keydown', { key: 'Delete' }))
    expect(onChange).not.toHaveBeenCalled()
    picker.disabled = false
    picker.open()
    picker.dispose()
    expect(PopupManager.instance.hasOpen).toBe(false)
  })

  it('resolves the hovered name again after scrolling and cancels an old press', () => {
    const { picker, panel, onChange } = setup()
    panel.layout({ minWidth: 200, maxWidth: 200, minHeight: 210, maxHeight: 210 }, false, { theme: ImGuiDarkTheme })
    const grid = panel.grid
    const position = { x: grid.globalOffset.x + 10, y: grid.globalOffset.y + 10 }
    grid.onPointerMove({ type: 'move', pointerId: 1, position })
    expect(grid.hovered).toBe(0)
    grid.onPointerDown({ type: 'down', pointerId: 1, position })
    panel.viewer.scrollY = grid.cell
    expect(grid.hovered).toBe(grid.columns)
    grid.onPointerUp({ type: 'up', pointerId: 1, position })
    expect(onChange).not.toHaveBeenCalled()
    picker.dispose()
  })
})
