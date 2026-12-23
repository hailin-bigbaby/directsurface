import { describe, expect, it, vi } from 'vitest'
import {
  ValueEditorEventEmitter,
  createValueEditorAdapter,
  supportsValueEditorCancel,
  supportsValueEditorClear,
  supportsValueEditorCommit,
  supportsValueEditorReadonly,
  supportsValueEditorStatus,
  type ValueEditorValueChange,
} from './value_editor'
import type { FormFieldStatus } from './form_field_shell'

describe('ValueEditorEventEmitter', () => {
  it('publishes typed user changes to multiple listeners', () => {
    type Reason = 'input' | 'selection'
    interface Detail {
      source: 'keyboard' | 'popup'
    }
    const events = new ValueEditorEventEmitter<string, Reason, Detail>()
    const first = vi.fn()
    const second = vi.fn()
    events.subscribeValueChange(first)
    events.subscribeValueChange(second)

    events.emitValueChange({
      previousValue: '无线鼠标',
      value: '无线鼠标套装',
      reason: 'selection',
      detail: { source: 'popup' },
    })

    const expected: ValueEditorValueChange<string, Reason, Detail> = {
      previousValue: '无线鼠标',
      value: '无线鼠标套装',
      reason: 'selection',
      detail: { source: 'popup' },
    }
    expect(first).toHaveBeenCalledWith(expected)
    expect(second).toHaveBeenCalledWith(expected)
  })

  it('does not require an adapter to reconstruct the previous value', () => {
    const events = new ValueEditorEventEmitter<number, 'step', { direction: 1 | -1 }>()
    const listener = vi.fn()
    events.subscribeValueChange(listener)

    events.emitValueChange({
      value: 2,
      reason: 'step',
      detail: { direction: 1 },
    })

    expect(listener).toHaveBeenCalledWith({
      previousValue: undefined,
      value: 2,
      reason: 'step',
      detail: { direction: 1 },
    })
  })

  it('preserves an explicit non-user reconciliation marker', () => {
    const events = new ValueEditorEventEmitter<string, 'reconcile'>()
    const listener = vi.fn()
    events.subscribeValueChange(listener)

    events.emitValueChange({
      value: 'A',
      reason: 'reconcile',
      userInitiated: false,
    })

    expect(listener).toHaveBeenCalledWith({
      previousValue: undefined,
      value: 'A',
      reason: 'reconcile',
      detail: undefined,
      userInitiated: false,
    })
  })

  it('publishes blur independently from value changes', () => {
    const events = new ValueEditorEventEmitter<string>()
    const first = vi.fn()
    const second = vi.fn()
    const valueListener = vi.fn()
    events.subscribeBlur(first)
    events.subscribeBlur(second)
    events.subscribeValueChange(valueListener)

    events.emitBlur()

    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
    expect(valueListener).not.toHaveBeenCalled()
  })

  it('notifies later listeners when an earlier listener throws', () => {
    const events = new ValueEditorEventEmitter<string>()
    const failure = new Error('listener failed')
    const valueListener = vi.fn()
    const blurListener = vi.fn()
    events.subscribeValueChange(() => { throw failure })
    events.subscribeValueChange(valueListener)
    events.subscribeBlur(() => { throw failure })
    events.subscribeBlur(blurListener)

    expect(() => events.emitValueChange({
      value: 'next',
      reason: 'input',
    })).toThrow(failure)
    expect(valueListener).toHaveBeenCalledTimes(1)

    expect(() => events.emitBlur()).toThrow(failure)
    expect(blurListener).toHaveBeenCalledTimes(1)
  })

  it('returns idempotent unsubscribe callbacks and snapshots listeners while emitting', () => {
    const events = new ValueEditorEventEmitter<string>()
    const late = vi.fn()
    const second = vi.fn()
    const unsubscribeSecond = events.subscribeValueChange(second)
    const first = vi.fn(() => {
      unsubscribeSecond()
      events.subscribeValueChange(late)
    })
    events.subscribeValueChange(first)

    events.emitValueChange({ value: 'first', reason: 'input' })

    expect(second).toHaveBeenCalledTimes(1)
    expect(first).toHaveBeenCalledTimes(1)
    expect(late).not.toHaveBeenCalled()

    unsubscribeSecond()
    events.emitValueChange({ value: 'second', reason: 'input' })

    expect(second).toHaveBeenCalledTimes(1)
    expect(first).toHaveBeenCalledTimes(2)
    expect(late).toHaveBeenCalledTimes(1)
  })

  it('clears listeners on dispose and rejects new subscriptions', () => {
    const events = new ValueEditorEventEmitter<string>()
    const valueListener = vi.fn()
    const blurListener = vi.fn()
    events.subscribeValueChange(valueListener)
    events.subscribeBlur(blurListener)

    events.dispose()
    events.dispose()
    events.emitValueChange({ value: 'ignored', reason: 'input' })
    events.emitBlur()

    expect(events.disposed).toBe(true)
    expect(valueListener).not.toHaveBeenCalled()
    expect(blurListener).not.toHaveBeenCalled()
    expect(() => events.subscribeValueChange(() => {}))
      .toThrow('Value editor event emitter has been disposed.')
    expect(() => events.subscribeBlur(() => {}))
      .toThrow('Value editor event emitter has been disposed.')
  })
})

describe('createValueEditorAdapter', () => {
  it('adapts differently named value state and keeps model writes silent', () => {
    let checked = false
    let disabled = false
    let focused = false
    const requestFocus = vi.fn(() => { focused = true })
    const blur = vi.fn(() => { focused = false })
    const adapter = createValueEditorAdapter<boolean, 'toggle', { pointer: boolean }>({
      value: {
        get: () => checked,
        set: value => { checked = value },
      },
      disabled: {
        get: () => disabled,
        set: value => { disabled = value },
      },
      getIsFocused: () => focused,
      requestFocus,
      blur,
    })
    const listener = vi.fn()
    adapter.editor.subscribeValueChange(listener)

    adapter.editor.setValue(true)

    expect(adapter.editor.getValue()).toBe(true)
    expect(listener).not.toHaveBeenCalled()

    adapter.emitValueChange({
      previousValue: false,
      value: true,
      reason: 'toggle',
      detail: { pointer: true },
    })

    expect(listener).toHaveBeenCalledWith({
      previousValue: false,
      value: true,
      reason: 'toggle',
      detail: { pointer: true },
    })
  })

  it('forwards focus, blur, disabled state, and actual blur notifications', () => {
    let value = ''
    let disabled = false
    let focused = false
    const adapter = createValueEditorAdapter({
      value: {
        get: () => value,
        set: next => { value = next },
      },
      disabled: {
        get: () => disabled,
        set: next => { disabled = next },
      },
      getIsFocused: () => focused,
      requestFocus: () => { focused = true },
      blur: () => { focused = false },
    })
    const blurListener = vi.fn()
    adapter.editor.subscribeBlur(blurListener)

    adapter.editor.requestFocus()
    expect(adapter.editor.isFocused).toBe(true)

    adapter.editor.disabled = true
    expect(adapter.editor.disabled).toBe(true)

    adapter.editor.blur()
    expect(adapter.editor.isFocused).toBe(false)
    expect(blurListener).not.toHaveBeenCalled()

    adapter.emitBlur()
    expect(blurListener).toHaveBeenCalledTimes(1)
  })

  it('exposes and forwards only the optional capabilities supplied by an editor', () => {
    let value = '12'
    let disabled = false
    let readonly = false
    let status: FormFieldStatus = 'default'
    const commitEdit = vi.fn(() => true)
    const cancelEdit = vi.fn()
    const clear = vi.fn(() => { value = '' })
    const adapter = createValueEditorAdapter({
      value: {
        get: () => value,
        set: next => { value = next },
      },
      disabled: {
        get: () => disabled,
        set: next => { disabled = next },
      },
      getIsFocused: () => false,
      requestFocus: () => {},
      blur: () => {},
      readonly: {
        get: () => readonly,
        set: next => { readonly = next },
      },
      status: {
        get: () => status,
        set: next => { status = next },
      },
      commitEdit,
      cancelEdit,
      clear,
    })
    const { editor } = adapter

    expect(supportsValueEditorReadonly(editor)).toBe(true)
    expect(supportsValueEditorStatus(editor)).toBe(true)
    expect(editor).not.toHaveProperty('helperText')
    expect(supportsValueEditorCommit(editor)).toBe(true)
    expect(supportsValueEditorCancel(editor)).toBe(true)
    expect(supportsValueEditorClear(editor)).toBe(true)

    if (supportsValueEditorReadonly(editor)) editor.readonly = true
    if (supportsValueEditorStatus(editor)) editor.status = 'error'
    expect(readonly).toBe(true)
    expect(status).toBe('error')

    if (supportsValueEditorCommit(editor)) expect(editor.commitEdit()).toBe(true)
    if (supportsValueEditorCancel(editor)) editor.cancelEdit()
    if (supportsValueEditorClear(editor)) editor.clear()
    expect(commitEdit).toHaveBeenCalledTimes(1)
    expect(cancelEdit).toHaveBeenCalledTimes(1)
    expect(clear).toHaveBeenCalledTimes(1)
    expect(value).toBe('')
  })

  it('does not invent optional capabilities or a common edit session', () => {
    let value = ''
    let disabled = false
    const adapter = createValueEditorAdapter({
      value: {
        get: () => value,
        set: next => { value = next },
      },
      disabled: {
        get: () => disabled,
        set: next => { disabled = next },
      },
      getIsFocused: () => false,
      requestFocus: () => {},
      blur: () => {},
    })
    const { editor } = adapter

    expect(supportsValueEditorReadonly(editor)).toBe(false)
    expect(supportsValueEditorStatus(editor)).toBe(false)
    expect(supportsValueEditorCommit(editor)).toBe(false)
    expect(supportsValueEditorCancel(editor)).toBe(false)
    expect(supportsValueEditorClear(editor)).toBe(false)
    expect('beginEdit' in editor).toBe(false)
    expect('editSession' in editor).toBe(false)
  })

  it('disposes subscriptions without disposing the adapted control state', () => {
    let value = 'before'
    let disabled = false
    const adapter = createValueEditorAdapter({
      value: {
        get: () => value,
        set: next => { value = next },
      },
      disabled: {
        get: () => disabled,
        set: next => { disabled = next },
      },
      getIsFocused: () => false,
      requestFocus: () => {},
      blur: () => {},
    })
    const listener = vi.fn()
    adapter.editor.subscribeValueChange(listener)

    adapter.dispose()
    adapter.dispose()
    adapter.emitValueChange({ value: 'ignored', reason: 'input' })
    value = 'outside'

    expect(adapter.disposed).toBe(true)
    expect(value).toBe('outside')
    expect(listener).not.toHaveBeenCalled()
    expect(() => adapter.editor.getValue())
      .toThrow('Value editor adapter has been disposed.')
    expect(() => adapter.editor.setValue('after'))
      .toThrow('Value editor adapter has been disposed.')
    expect(() => adapter.editor.subscribeBlur(() => {}))
      .toThrow('Value editor adapter has been disposed.')
  })
})
