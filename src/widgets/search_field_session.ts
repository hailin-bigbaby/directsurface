import { normalizeUtf16ScalarRange } from '../core/text_selection'
import { runCleanupSteps } from '../core/disposable'
import { isImeCompositionKey } from '../core/keyboard_event'
import { PopupManager, type Popup } from '../core/popup_manager'
import type { Offset } from '../core/render_object'
import type { SingleLineTextInput } from '../core/single_line_text_input'
import { TextEditSession } from '../core/text_edit_session'
import type { TextInputController } from '../core/text_input_controller'
import type { GestureArenaMember } from '../gestures/gesture_arena'
import type { PointerEvent } from '../gestures/hit_test'
import { PendingPointerGesture } from '../gestures/pending_pointer_gesture'
import type { PointerType } from '../gestures/pointer_identity'

interface SearchFieldDelegate {
  input: TextInputController
  line: SingleLineTextInput
  hit: (point: Offset) => boolean
  enabled: () => boolean
  disposed: () => boolean
  searchable: () => boolean
  popupVisible: () => boolean
  invalidateActivation: () => void
  transferFocusToPopup: boolean
  display: () => string
  selected: () => string
  apply: (query: string) => void
  keyDown: (event: KeyboardEvent) => boolean
  invalidate: () => void
  compositionStart?: () => void
  ignoreProcessKey: boolean
  close: () => void
  reset: () => void
  blur: () => void
}

/** The field owns its query and result model. This session owns the editor and drag lifetime. */
export class SearchFieldSession {
  readonly edit: TextEditSession
  focused = false
  hovered = false
  private readonly gesture = new PendingPointerGesture()
  private startPoint?: Offset
  private position?: Offset
  private dragging = false

  constructor(private readonly field: SearchFieldDelegate) {
    const { input, line } = field
    this.edit = new TextEditSession({
      controller: input,
      isActive: () => this.focused && !field.disposed() && input.hasSession,
      syncSelectionFromComposer: opts => input.syncSelectionFromComposer(opts),
      scrollToCursor: () => line.scrollToCursor(),
      updateComposerPosition: () => line.updateComposerPosition(),
      invalidate: field.invalidate,
    })
  }

  composing(event: KeyboardEvent): boolean {
    return isImeCompositionKey(event) || (this.field.ignoreProcessKey && event.key === 'Process') || this.field.input.composing
  }

  focusIn(): void {
    if (this.focused || !this.field.enabled() || this.field.disposed()) return
    this.focused = true
    this.start()
    this.field.invalidate()
  }

  focusOut(): void {
    if (!this.focused) return
    if (this.field.transferFocusToPopup && !this.field.searchable()) {
      const transfer = this.field.popupVisible()
      this.focused = false
      this.field.invalidate()
      if (!transfer) this.field.blur()
      return
    }
    this.end(true)
  }

  start(): void {
    const field = this.field
    if (!this.focused || !field.searchable() || !field.enabled() || field.disposed() || field.input.hasSession) return
    const text = field.display()
    this.edit.start({
      initialValue: text,
      initialSelection: { start: 0, end: text.length, syncComposer: true },
      refreshOnStart: true,
      onInput: (value, session) => {
        if (field.input.composing) return
        field.apply(value)
        session.refresh({ syncSelectionFromComposer: true, resetBlink: true })
      },
      onCompositionStart: field.compositionStart,
      onCompositionUpdate: (_, session) => session.refresh({ resetBlink: true }),
      onCompositionEnd: (value, session) => {
        field.apply(value)
        session.refresh({ syncSelectionFromComposer: true, resetBlink: true })
      },
      onKeyDown: (event, session) => {
        if (event.defaultPrevented || this.composing(event) || field.keyDown(event)) return
        session.defer(() => {}, { syncSelectionFromComposer: true, resetBlink: true })
      },
    })
  }

  syncCommittedInput(showingQuery: boolean): void {
    const input = this.field.input
    if (showingQuery || !this.focused || !input.hasSession || input.composing) return
    const label = this.field.selected()
    const previousText = input.composerValue
    if (previousText === label) return
    input.syncSelectionFromComposer()
    const selectedAll = input.selStart === 0 && input.selEnd === previousText.length
    const range = normalizeUtf16ScalarRange(label, {
      start: Math.min(input.selStart, label.length),
      end: selectedAll ? label.length : Math.min(input.selEnd, label.length),
    })
    const cursor = selectedAll || input.cursorPos >= range.end ? range.end : range.start
    input.setComposerValue(label)
    input.setSelection(range.start, range.end, { cursorPos: cursor, syncComposer: true })
    this.edit.refresh({ resetBlink: true })
  }

  resetPresentation(retireComposition = true): void {
    this.resetSelection()
    const { input } = this.field
    if (retireComposition && input.composing) {
      this.edit.end()
      input.setScrollX(0)
      this.start()
    } else if (this.focused && input.hasSession && !this.field.disposed()) {
      const text = this.field.selected()
      input.setComposerValue(text)
      input.setSelection(0, text.length, { syncComposer: true })
      input.setScrollX(0)
      this.edit.refresh()
    }
  }

  end(fromBlur = false): void {
    const wasFocused = this.focused || this.field.popupVisible()
    this.focused = false
    this.field.invalidateActivation()
    runCleanupSteps([
      () => this.edit.end(),
      () => this.resetSelection(),
      this.field.close,
      () => { if (fromBlur || this.field.transferFocusToPopup) this.field.reset() },
      this.field.invalidate,
      () => { if (wasFocused) this.field.blur() },
    ])
  }

  ignores(e: PointerEvent): boolean {
    return this.gesture.hasOwner && !this.gesture.owns(e)
  }

  begin(e: PointerEvent, member: GestureArenaMember, wasFocused: boolean): void {
    if (wasFocused) this.field.line.setSelectionFromGlobal(e.position.x, { syncComposer: true })
    this.startPoint = this.position = e.position
    if (e.joinGestureArena) this.gesture.begin(e, member)
    else {
      this.gesture.captureImmediately(e)
      this.dragging = true
    }
    this.edit.refresh({ resetBlink: true })
  }

  release(event: PointerEvent): void {
    if (!this.ignores(event)) this.resetSelection()
  }

  cancel(event: PointerEvent): void {
    if (this.ignores(event)) return
    this.field.invalidateActivation()
    this.resetSelection()
    this.hovered = false
    this.field.invalidate()
  }

  leave(): void {
    if (!this.hovered) return
    this.hovered = false
    this.field.invalidate()
  }

  move(event: PointerEvent): void {
    if (this.ignores(event)) return
    const point = event.position
    const hovered = this.field.enabled() && this.field.hit(point)
    if (hovered !== this.hovered) {
      this.hovered = hovered
      this.field.invalidate()
    }
    this.position = point
    if (this.gesture.isPending && this.startPoint) {
      const dx = Math.abs(point.x - this.startPoint.x)
      const dy = Math.abs(point.y - this.startPoint.y)
      if (Math.max(dx, dy) >= 5) this.gesture.resolve(dx >= dy ? 'accepted' : 'rejected')
    }
    if (this.dragging && this.focused && !this.field.disposed()) this.extend(point)
  }

  accept(id: number, type: PointerType): void {
    if (!this.gesture.accept(id, type)) return
    this.dragging = true
    if (this.position) this.extend(this.position)
  }

  reject(id: number, type: PointerType): void {
    if (this.gesture.reject(id, type)) this.clearDrag()
  }

  resetSelection(): void {
    this.gesture.resolveTerminal('rejected', () => this.clearDrag())
  }

  private clearDrag(): void {
    this.dragging = false
    this.position = this.startPoint = undefined
  }

  private extend(point: Offset): void {
    this.field.line.setSelectionFromGlobal(point.x, { extend: true, syncComposer: true })
    this.edit.refresh({ resetBlink: true })
  }
}

interface TreeFieldActions {
  searchable: boolean
  popup: Popup & { readonly visible: boolean; clearNavigation(): void; onKeyDown(event: KeyboardEvent): boolean }
  open: (search?: string, focusSearch?: boolean) => void
  reset: () => void
  canClear: () => boolean
  clear: () => void
}

export function handleTreeFieldKey(event: KeyboardEvent, field: TreeFieldActions): boolean {
  const { popup } = field
  if (field.searchable) {
    if (event.key === 'Tab') {
      popup.close()
      field.reset()
      return false
    }
    const navigation = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'Escape'].includes(event.key)
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || !navigation) {
      popup.clearNavigation()
      return false
    }
    const route = () => PopupManager.instance.withContextFor(popup, () => popup.onKeyDown(event))
    if (!popup.visible && ['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) {
      try {
        field.open()
        if (event.key !== 'Enter' && popup.visible) route()
      } finally {
        event.preventDefault()
      }
      return true
    }
    return popup.visible && route() === true
  }
  if (popup.visible) {
    if (event.key === 'Escape') {
      event.preventDefault()
      popup.close()
      return true
    }
    if (event.key === 'Tab') popup.close()
    return false
  }
  if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
    event.preventDefault()
    field.open('', false)
    return true
  }
  if ((event.key === 'Backspace' || event.key === 'Delete') && field.canClear()) {
    event.preventDefault()
    field.clear()
    return true
  }
  return false
}
