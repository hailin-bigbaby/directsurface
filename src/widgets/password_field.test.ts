// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { RenderPasswordField } from './password_field'

const constraints = {
  minWidth: 0,
  maxWidth: 220,
  minHeight: 0,
  maxHeight: 40,
}

afterEach(() => {
  FocusManager.disposeInstance()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('RenderPasswordField', () => {
  it('keeps icon gestures separate from clear and secure reveal and cancels stale clicks', () => {
    const before = vi.fn()
    const after = vi.fn()
    const field = new RenderPasswordField({ value: 'secret', clearable: true,
      prefixIcon: { name: 'lock', size: 16, gap: 7, onClick: before },
      suffixIcon: { name: 'search', onClick: after } })
    field.layout(constraints, false, { theme: ImGuiDarkTheme })
    const rects = (field as any)._inlineLayout()
    expect(rects.valueRect.x).toBe(rects.prefixIconRect.x + 16 + 7)
    expect(rects.clearRect.x + rects.clearRect.w).toBeLessThan(rects.suffixIconRect.x)
    expect(rects.suffixIconRect.x + rects.suffixIconRect.w).toBeLessThan(rects.trailingRect.x)
    const click = (key: string, cancel = false) => {
      const r = rects[key]
      const position = { x: r.x + r.w / 2, y: r.y + r.h / 2 }
      field.onPointerDown({ pointerId: 1, position, type: 'down' })
      if (cancel) field.onPointerCancel({ pointerId: 1, position, type: 'cancel' })
      field.onPointerUp({ pointerId: 1, position, type: 'up' })
    }
    click('prefixIconRect', true)
    click('prefixIconRect')
    click('suffixIconRect')
    expect(before).toHaveBeenCalledOnce()
    expect(after).toHaveBeenCalledOnce()
    expect(field.revealed).toBe(false)
    click('trailingRect')
    expect(field.revealed).toBe(true)
    click('clearRect')
    expect(field.value).toBe('')
    field.disabled = true
    click('prefixIconRect')
    expect(before).toHaveBeenCalledOnce()
    field.dispose()
  })

  it('drops optional icons before the reveal action in narrow fields', () => {
    const field = new RenderPasswordField({ value: 'secret', prefixIcon: 'lock', suffixIcon: 'search' })
    field.layout({ ...constraints, maxWidth: 50 }, false, { theme: ImGuiDarkTheme })
    const layout = (field as any)._inlineLayout()
    expect(layout.trailingRect).not.toBeNull()
    expect(layout.prefixIconRect).toBeNull()
    expect(layout.suffixIconRect).toBeNull()
    field.dispose()
  })

  it('starts masked and syncs the trailing eye icon', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const field = new RenderPasswordField({
      value: 'secret',
    })

    expect(field.password).toBe(true)
    expect(field.revealed).toBe(false)
    expect(field.trailingIcon).toBe('eye')

    field.showPassword()
    expect(field.password).toBe(false)
    expect(field.trailingIcon).toBe('eye-off')

    field.hidePassword()
    expect(field.password).toBe(true)
    expect(field.trailingIcon).toBe('eye')

    field.dispose()
  })

  it('toggles reveal from the trailing icon hit target', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const onRevealChange = vi.fn()
    const field = new RenderPasswordField({
      value: 'secret',
      onRevealChange,
    })
    field.layout(constraints, false, { theme: ImGuiDarkTheme })

    const trailingRect = (field as any)._inlineLayout().trailingRect as {
      x: number
      y: number
      w: number
      h: number
    }
    const point = {
      x: trailingRect.x + trailingRect.w / 2,
      y: trailingRect.y + trailingRect.h / 2,
    }

    field.onPointerDown({ pointerId: 1, position: point, type: 'down' })
    field.onPointerUp({ pointerId: 1, position: point, type: 'up' })

    expect(field.revealed).toBe(true)
    expect(field.password).toBe(false)
    expect(field.trailingIcon).toBe('eye-off')
    expect(onRevealChange).toHaveBeenCalledWith(true)

    field.dispose()
  })
})
