// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { EventDispatcher } from '../gestures/recognizers'
import { RenderCard } from './card'
import { RenderButton } from './button'
import { RenderText } from './basic'

afterEach(() => FocusManager.disposeInstance())

describe('Card activation', () => {
  it('leaves static cards passive and clears focus when disabled', () => {
    const card = new RenderCard({ title: 'Info' })
    expect(card.onPointerDown).toBeUndefined()
    expect(card.onPointerActivate).toBeUndefined()
    const press = vi.fn()
    card.onClick = press
    FocusManager.instance.setFocus(card)
    expect(card.isFocused).toBe(true)
    for (const key of [' ', 'Enter']) card.onKeyDown(new KeyboardEvent('keydown', { key }))
    card.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter', repeat: true }))
    expect(press).toHaveBeenCalledTimes(2)
    card.disabled = true
    expect(card.isFocused).toBe(false)
    expect(card.onKeyDown(new KeyboardEvent('keydown', { key: 'Enter' }))).toBe(false)
    card.disabled = false
    card.clickable = false
    expect(card.onPointerActivate).toBeUndefined()
    card.dispose()
  })

  it('activates on ordinary text but leaves nested actions and drags alone', () => {
    const click = vi.fn()
    const settings = vi.fn()
    const child = new RenderText('Details')
    const hover = vi.fn()
    child.addPointerEventListener('pointerenter', hover)
    const button = new RenderButton({ label: 'Settings', onClick: settings })
    const card = new RenderCard({ title: 'Title', child, actions: button, onClick: click })
    const canvas = document.createElement('canvas')
    document.body.appendChild(canvas)
    const dispatcher = new EventDispatcher(canvas)
    dispatcher.addRoot(card)
    const mouse = (type: string, x: number, y: number) =>
      canvas.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }))
    try {
      card.layout({ minWidth: 280, maxWidth: 280, minHeight: 130, maxHeight: 130 })
      for (const target of [child, button]) {
        const { x, y } = target.globalOffset
        mouse('mousemove', x + 6, y + 6)
        mouse('mousedown', x + 6, y + 6)
        mouse('mouseup', x + 6, y + 6)
      }
      mouse('mousedown', 10, 10)
      mouse('mousemove', 100, 10)
      mouse('mouseup', 100, 10)
      expect(hover).toHaveBeenCalled()
      expect(settings).toHaveBeenCalledOnce()
      expect(click).toHaveBeenCalledOnce()
    } finally { dispatcher.dispose(); card.dispose(); canvas.remove() }
  })
})
