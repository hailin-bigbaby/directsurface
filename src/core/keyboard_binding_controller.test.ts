import { afterEach, describe, expect, it, vi } from 'vitest'
import { KeyboardBindingController } from './keyboard_binding_controller'
import { FocusManager, FocusScope, FocusScopeType } from './focus_manager'
import { RenderWindow } from '../widgets/window'

describe('KeyboardBindingController', () => {
  afterEach(() => {
    KeyboardBindingController.disposeInstance()
    FocusManager.disposeInstance()
    vi.restoreAllMocks()
  })

  it('routes key events by priority and stops after a consumed binding', () => {
    const calls: string[] = []

    KeyboardBindingController.instance.addBinding(() => {
      calls.push('low')
    }, 0)
    KeyboardBindingController.instance.addBinding(() => {
      calls.push('high')
      return true
    }, 10)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))

    expect(calls).toEqual(['high'])
  })

  it('honors a window listener cancelling Enter before a matching command', () => {
    const win = new RenderWindow({title:'Capture'})
    const command = vi.fn(()=>true)
    try {
      FocusManager.instance.setActiveRoot(win)
      KeyboardBindingController.instance.addBinding(command, 0, {source:()=>win})
      win.addKeyboardEventListener('keydown', event => event.preventDefault(), {capture:true, once:true})
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter', cancelable:true}))
      expect(command).not.toHaveBeenCalled()
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter', cancelable:true}))
      expect(command).toHaveBeenCalledOnce()
    } finally {win.dispose()}
  })

  it('uses newest binding first for equal priorities and supports removal', () => {
    const calls: string[] = []
    const first = vi.fn(() => { calls.push('first') })
    const second = vi.fn(() => { calls.push('second') })

    KeyboardBindingController.instance.addBinding(first, 1)
    const removeSecond = KeyboardBindingController.instance.addBinding(second, 1)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))

    expect(calls).toEqual(['second', 'first'])

    calls.length = 0
    removeSecond()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))

    expect(calls).toEqual(['first'])
  })

  it('detaches shortcuts on dispose without removing the shared focus route', () => {
    const manager = FocusManager.instance
    const route = vi.spyOn(manager, 'handleKeyDownEvent')
    const handler = vi.fn()
    KeyboardBindingController.instance.addBinding(handler)
    KeyboardBindingController.instance.dispose()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    expect(route).toHaveBeenCalledOnce()
    expect(handler).not.toHaveBeenCalled()
  })

  it('consumes registered shortcuts before a focused input mutates its value', () => {
    const input = document.createElement('textarea')
    document.body.appendChild(input)
    const inputKeyDown = vi.fn()
    input.addEventListener('keydown', inputKeyDown)
    KeyboardBindingController.instance.addBinding(event => {
      if (!event.metaKey || event.key !== 'Enter') return false
      event.preventDefault()
      return true
    })
    const event = new KeyboardEvent('keydown', {
      key: 'Enter',
      metaKey: true,
      bubbles: true,
      cancelable: true,
    })

    input.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(true)
    expect(inputKeyDown).not.toHaveBeenCalled()
    input.remove()
  })

  it('skips source-less global bindings while a modal focus scope is active', () => {
    const handler = vi.fn()
    KeyboardBindingController.instance.addBinding(handler)
    FocusManager.instance.pushScope(new FocusScope(FocusScopeType.Modal))

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 's', ctrlKey: true }))

    expect(handler).not.toHaveBeenCalled()
  })

  it('dispatches window shortcuts only within the active window and outside IME composition', () => {
    const active = new RenderWindow({title:'Active'}), other = new RenderWindow({title:'Other'})
    const first = vi.fn(), second = vi.fn()
    try {
      FocusManager.instance.setActiveRoot(active)
      KeyboardBindingController.instance.addBinding(first,0,{source:()=>active})
      KeyboardBindingController.instance.addBinding(second,0,{source:()=>other})
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',isComposing:true}))
      expect(first).not.toHaveBeenCalled()
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))
      expect(first).toHaveBeenCalledOnce()
      expect(second).not.toHaveBeenCalled()
    } finally {active.dispose();other.dispose()}
  })
})


it('does not deliver a consumed shortcut to a later window capture listener', () => {
  const later = vi.fn()
  KeyboardBindingController.instance.addBinding(event => {
    event.preventDefault()
    return true
  })
  window.addEventListener('keydown', later, { capture: true })
  try {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, cancelable: true }))
    expect(later).not.toHaveBeenCalled()
  } finally {
    window.removeEventListener('keydown', later, { capture: true })
    KeyboardBindingController.disposeInstance()
  }
})
