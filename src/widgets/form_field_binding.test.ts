import { describe, expect, it, vi } from 'vitest'
import { FormSession } from '../core/form_session'
import type { DisposeFn } from '../core/disposable'
import {
  FormBindingBag,
  bindFormField,
  type FormFieldIssuePresenter,
} from './form_field_binding'
import {
  ValueEditorEventEmitter,
  type ValueEditor,
  type ValueEditorValueChangeListener,
} from './value_editor'

class TestEditor<TValue, TDetail = unknown> implements
  ValueEditor<TValue, 'input', TDetail> {
  disabled = false
  readonly = false
  status: 'default' | 'success' | 'warning' | 'error' = 'default'
  isFocused = false
  commitResult: boolean | void = true
  pendingValue: TValue | undefined
  setValueCalls = 0
  commitCalls = 0
  cancelCalls = 0

  private _value: TValue
  private readonly _events = new ValueEditorEventEmitter<
    TValue,
    'input',
    TDetail
  >()

  constructor(
    value: TValue,
    private readonly _normalize: (value: TValue) => TValue = value => value,
  ) {
    this._value = this._normalize(value)
  }

  getValue(): TValue {
    return this._value
  }

  setValue(value: TValue): void {
    this.setValueCalls++
    this._value = this._normalize(value)
  }

  subscribeValueChange(
    listener: ValueEditorValueChangeListener<TValue, 'input', TDetail>,
  ): DisposeFn {
    return this._events.subscribeValueChange(listener)
  }

  subscribeBlur(listener: () => void): DisposeFn {
    return this._events.subscribeBlur(listener)
  }

  requestFocus(): void {
    if (!this.disabled) this.isFocused = true
  }

  blur(): void {
    if (!this.isFocused) return
    this.isFocused = false
    this._events.emitBlur()
  }

  commitEdit(): boolean | void {
    this.commitCalls++
    if (this.commitResult === false) return false
    if (this.pendingValue !== undefined) {
      const value = this.pendingValue
      this.pendingValue = undefined
      this.userChange(value)
    }
    return this.commitResult
  }

  cancelEdit(): void {
    this.cancelCalls++
    this.pendingValue = undefined
  }

  userChange(
    value: TValue,
    detail?: TDetail,
    userInitiated?: boolean,
  ): void {
    const previousValue = this._value
    this._value = this._normalize(value)
    this._events.emitValueChange({
      value: this._value,
      previousValue,
      reason: 'input',
      detail,
      userInitiated,
    })
  }

  userBlur(): void {
    this._events.emitBlur()
  }

  dispose(): void {
    this._events.dispose()
  }
}

class ThrowingBlurSubscriptionEditor<TValue> extends TestEditor<TValue> {
  valueChangeDisposeCalls = 0

  override subscribeValueChange(
    listener: ValueEditorValueChangeListener<TValue, 'input', unknown>,
  ): DisposeFn {
    const dispose = super.subscribeValueChange(listener)
    return () => {
      this.valueChangeDisposeCalls++
      dispose()
    }
  }

  override subscribeBlur(_listener: () => void): DisposeFn {
    throw new Error('blur subscription failed')
  }
}

describe('FormBindingBag', () => {
  it('rolls back completed registrations when a later subscription fails', async () => {
    const form = new FormSession({ name: 'initial' })
    const editor = new ThrowingBlurSubscriptionEditor('initial')

    expect(() => bindFormField(form, 'name', editor, {
      validateOn: [],
      rules: [() => 'leaked rule'],
    })).toThrow('blur subscription failed')

    expect(editor.valueChangeDisposeCalls).toBe(1)
    const result = await form.validateField('name')
    expect(result.valid).toBe(true)
    expect(form.errors.firstError('name')).toBeUndefined()

    form.dispose()
    editor.dispose()
  })

  it('keeps explicit model and editor values synchronized without feedback loops', () => {
    const form = new FormSession({ name: 'initial' })
    const editor = new TestEditor('stale')
    const bag = new FormBindingBag(form)

    bag.bindField('name', editor, { validateOn: [] })

    expect(editor.getValue()).toBe('initial')
    expect(editor.setValueCalls).toBe(1)

    editor.userChange('typed')

    expect(form.getValue('name')).toBe('typed')
    expect(form.isFieldDirty('name')).toBe(true)
    expect(form.isFieldTouched('name')).toBe(true)
    expect(editor.setValueCalls).toBe(2)

    form.setValue('name', 'controlled')

    expect(editor.getValue()).toBe('controlled')
    expect(editor.setValueCalls).toBe(3)

    bag.dispose()
    editor.userChange('after-dispose')

    expect(form.getValue('name')).toBe('controlled')
    expect(editor.getValue()).toBe('after-dispose')

    editor.dispose()
    form.dispose()
  })

  it('projects blur validation and restores the presenter baseline', async () => {
    const form = new FormSession({ name: '张三' })
    const editor = new TestEditor('张三')
    const presenter: FormFieldIssuePresenter = {
      status: 'warning',
      message: '业务提示',
    }
    const bag = new FormBindingBag(form)
    bag.bindField('name', editor, {
      presenter,
      validateOn: ['blur'],
      triggers: ['blur', 'submit'],
      rules: [value => value.trim() ? undefined : '姓名不能为空'],
    })

    editor.userChange('')
    expect(presenter).toEqual({
      status: 'warning',
      message: '业务提示',
    })

    editor.userBlur()
    await vi.waitFor(() => {
      expect(presenter).toEqual({
        status: 'error',
        message: '姓名不能为空',
      })
    })

    editor.userChange('李四')
    editor.userBlur()
    await vi.waitFor(() => {
      expect(presenter).toEqual({
        status: 'warning',
        message: '业务提示',
      })
    })

    bag.dispose()
    form.dispose()
    editor.dispose()
  })

  it('flushes pending editor input before the submit snapshot', async () => {
    const form = new FormSession({ quantity: 1 })
    const editor = new TestEditor(1)
    const bag = new FormBindingBag(form)
    bag.bindField('quantity', editor, { validateOn: [] })
    editor.pendingValue = 2.5

    const submit = vi.fn((draft: Readonly<{ quantity: number }>) => draft.quantity)
    const result = await form.runSubmit(submit)

    expect(result).toEqual({ status: 'submitted', value: 2.5 })
    expect(submit).toHaveBeenCalledWith(
      { quantity: 2.5 },
      expect.any(AbortSignal),
    )
    expect(editor.commitCalls).toBe(1)
    expect(form.getValue('quantity')).toBe(2.5)

    bag.dispose()
    form.dispose()
    editor.dispose()
  })

  it('does not commit another field while validating one field', async () => {
    const form = new FormSession({ first: 'a', second: 'b' })
    const first = new TestEditor('a')
    const second = new TestEditor('b')
    const bag = new FormBindingBag(form)
    bag.bindField('first', first, { validateOn: [] })
    bag.bindField('second', second, { validateOn: [] })
    first.pendingValue = 'first pending'
    second.pendingValue = 'second pending'
    second.commitResult = false

    const result = await form.validateField('first', 'blur')

    expect(result.valid).toBe(true)
    expect(first.commitCalls).toBe(1)
    expect(first.pendingValue).toBeUndefined()
    expect(form.getValue('first')).toBe('first pending')
    expect(second.commitCalls).toBe(0)
    expect(second.pendingValue).toBe('second pending')
    expect(form.getValue('second')).toBe('b')
    expect(form.errors.firstError('second')).toBeUndefined()

    bag.dispose()
    form.dispose()
    first.dispose()
    second.dispose()
  })

  it('turns an uncommittable pending value into a field issue and focuses it', async () => {
    const form = new FormSession({ quantity: 1 })
    const editor = new TestEditor(1)
    editor.commitResult = false
    editor.pendingValue = 2
    const bag = new FormBindingBag(form)
    bag.bindField('quantity', editor, {
      validateOn: [],
      pendingCommitMessage: '数量输入不完整',
    })
    const submit = vi.fn()

    const result = await form.runSubmit(submit)

    expect(result).toEqual({ status: 'invalid' })
    expect(submit).not.toHaveBeenCalled()
    expect(editor.isFocused).toBe(true)
    expect(form.errors.firstError('quantity')?.message).toBe('数量输入不完整')

    form.resetField('quantity')

    expect(editor.cancelCalls).toBe(1)
    expect(editor.pendingValue).toBeUndefined()
    expect(form.errors.firstError('quantity')).toBeUndefined()

    bag.dispose()
    form.dispose()
    editor.dispose()
  })

  it('clears a pending issue when an external model value replaces the editor value', async () => {
    const form = new FormSession({ quantity: 1 })
    const editor = new TestEditor(1)
    editor.commitResult = false
    editor.pendingValue = 2
    const bag = new FormBindingBag(form)
    bag.bindField('quantity', editor, { validateOn: [] })

    await form.validateField('quantity')
    expect(form.errors.firstError('quantity')?.code).toBe('pending-editor-value')

    form.setValue('quantity', 3)

    expect(editor.getValue()).toBe(3)
    expect(form.errors.firstError('quantity')).toBeUndefined()

    bag.dispose()
    form.dispose()
    editor.dispose()
  })

  it('clears a pending issue even when cancelling the editor throws', async () => {
    const form = new FormSession({ quantity: 1 })
    const editor = new TestEditor(1)
    editor.commitResult = false
    editor.pendingValue = 2
    const bag = new FormBindingBag(form)
    bag.bindField('quantity', editor, { validateOn: [] })

    await form.validateField('quantity')
    expect(form.errors.firstError('quantity')?.code).toBe('pending-editor-value')

    const cancelError = new Error('cancel failed')
    editor.cancelEdit = vi.fn(() => {
      throw cancelError
    })

    expect(() => form.resetField('quantity')).toThrow(cancelError)
    expect(form.errors.firstError('quantity')).toBeUndefined()
    expect(form.getValue('quantity')).toBe(1)

    bag.dispose()
    form.dispose()
    editor.dispose()
  })

  it('cancels only the pending editor owned by resetField', () => {
    const form = new FormSession({ first: 'a', second: 'b' })
    const first = new TestEditor('a')
    const second = new TestEditor('b')
    const bag = new FormBindingBag(form)
    bag.bindField('first', first, { validateOn: [] })
    bag.bindField('second', second, { validateOn: [] })
    first.pendingValue = 'first pending'
    second.pendingValue = 'second pending'

    form.resetField('first')

    expect(first.cancelCalls).toBe(1)
    expect(first.pendingValue).toBeUndefined()
    expect(second.cancelCalls).toBe(0)
    expect(second.pendingValue).toBe('second pending')

    form.acceptChanges()

    expect(first.cancelCalls).toBe(2)
    expect(second.cancelCalls).toBe(1)
    expect(second.pendingValue).toBeUndefined()

    bag.dispose()
    form.dispose()
    first.dispose()
    second.dispose()
  })

  it('maps one editor event to a flat multi-field update', () => {
    interface ItemRow {
      code: string
      name: string
      price: number
    }
    interface Draft {
      itemCode: string
      itemName: string
      price: number
    }
    const form = new FormSession<Draft>({
      itemCode: '',
      itemName: '',
      price: 0,
    })
    const editor = new TestEditor<string, ItemRow | null>('')
    const bag = new FormBindingBag(form)
    bag.bindField('itemCode', editor, {
      validateOn: [],
      mapChangeToValues: change => ({
        itemCode: change.value,
        itemName: change.detail?.name ?? '',
        price: change.detail?.price ?? 0,
      }),
    })
    const row: ItemRow = {
      code: 'SKU001',
      name: '无线鼠标',
      price: 18.5,
    }

    editor.userChange(row.code, row)

    expect(form.snapshot()).toEqual({
      itemCode: 'SKU001',
      itemName: '无线鼠标',
      price: 18.5,
    })

    bag.dispose()
    form.dispose()
    editor.dispose()
  })

  it('writes reconciliation changes without marking a field touched', () => {
    const form = new FormSession({ codes: ['A', 'B'] })
    const editor = new TestEditor<string[]>([])
    const bag = new FormBindingBag(form)
    bag.bindField('codes', editor, { validateOn: [] })

    editor.userChange(['A'], undefined, false)

    expect(form.getValue('codes')).toEqual(['A'])
    expect(form.isFieldDirty('codes')).toBe(true)
    expect(form.isFieldTouched('codes')).toBe(false)

    bag.dispose()
    form.dispose()
    editor.dispose()
  })

  it('writes an editor-normalized external value back once and stays silent', () => {
    const form = new FormSession({ quantity: 20 })
    const editor = new TestEditor(0, value => Math.max(0, Math.min(10, value)))
    const listener = vi.fn()
    editor.subscribeValueChange(listener)

    const dispose = bindFormField(form, 'quantity', editor, {
      validateOn: [],
    })

    expect(editor.getValue()).toBe(10)
    expect(form.getValue('quantity')).toBe(10)
    expect(listener).not.toHaveBeenCalled()
    expect(editor.setValueCalls).toBe(1)

    dispose()
    form.dispose()
    editor.dispose()
  })

  it('treats shallow record copies as the same normalized field value', () => {
    interface DateRange {
      start: string | null
      end: string | null
    }
    const initial: DateRange = {
      start: '2026-07-01',
      end: '2026-07-26',
    }
    const form = new FormSession({ range: initial })
    const editor = new TestEditor<DateRange>(
      { start: null, end: null },
      value => ({ ...value }),
    )
    const bag = new FormBindingBag(form)

    bag.bindField('range', editor, { validateOn: [] })

    expect(editor.getValue()).toEqual(initial)
    expect(form.getValue('range')).toBe(initial)
    expect(form.isDirty).toBe(false)
    expect(editor.setValueCalls).toBe(1)

    bag.dispose()
    form.dispose()
    editor.dispose()
  })

  it.each(['clear', 'dispose', 'override'])('restores standalone editor status on %s', action => {
    const form = new FormSession({ code: '' })
    const editor = new TestEditor('')
    editor.status = 'success'
    const unbind = bindFormField(form, 'code', editor, { validateOn: [] })
    form.setExternalIssues('server', [{ field: 'code', message: '编码已存在' }])
    expect(editor.status).toBe('error')
    expect(form.errors.firstError('code')?.message).toBe('编码已存在')
    expect(editor).not.toHaveProperty('helperText')
    if (action === 'clear') {
      form.clearExternalIssues('server')
      expect(editor.status).toBe('success')
    }
    if (action === 'override') editor.status = 'warning'
    unbind()
    expect(editor.status).toBe(action === 'override' ? 'warning' : 'success')
    form.dispose()
    editor.dispose()
  })
})
