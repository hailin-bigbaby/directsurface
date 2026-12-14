import { expect, it, vi } from 'vitest'
import { TextEditSession } from './text_edit_session'
import { TextInputController } from './text_input_controller'
import { FakeTextInputPort } from './testing/fake_text_input_port'

it.each(['commit', 'cancel'] as const)('forwards composition %s without losing explicit empty commit text', outcome => {
  const port = new FakeTextInputPort(), controller = new TextInputController({ port })
  const onCompositionEnd = vi.fn(), onCompositionCancel = vi.fn()
  const session = new TextEditSession({ controller, isActive: () => true, invalidate: vi.fn() })
  try {
    session.start({ initialValue: 'A', secure: true, onCompositionEnd, onCompositionCancel })
    const handle = port.activeSessionHandles[0]!, revision = port.getState(handle).revision
    expect(port.getRequest(handle).secure).toBe(true)
    expect(port.dispatch({ type: 'composition-start', sessionId: handle.sessionId, revision,
      selection: { start: 1, end: 1 }, replacementRange: { start: 1, end: 1 } })).toBe(true)
    if (outcome === 'commit') {
      expect(port.dispatch({ type: 'composition-commit', sessionId: handle.sessionId, revision,
        text: 'A', committedText: '', selection: { start: 1, end: 1 } })).toBe(true)
      expect(onCompositionEnd).toHaveBeenCalledWith('A', expect.any(Object), '')
      expect(onCompositionCancel).not.toHaveBeenCalled()
    } else {
      expect(port.dispatch({ type: 'composition-cancel', sessionId: handle.sessionId, revision,
        selection: { start: 1, end: 1 } })).toBe(true)
      expect(onCompositionCancel).toHaveBeenCalledOnce()
      expect(onCompositionEnd).not.toHaveBeenCalled()
    }
    session.end()
    expect(port.dispatch({ type: 'composition-cancel', sessionId: handle.sessionId, revision,
      selection: { start: 1, end: 1 } })).toBe(false)
  } finally { controller.dispose() }
})

it('ignores deferred callbacks after a field regains focus with a new session', () => {
  let frame!: FrameRequestCallback
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { frame = cb; return 1 })
  const controller = new TextInputController({ port: new FakeTextInputPort() })
  const invalidate = vi.fn()
  const task = vi.fn()
  const session = new TextEditSession({ controller, isActive: () => true, invalidate })
  session.start({ initialValue: 'first' })
  session.defer(task)
  session.end()
  session.start({ initialValue: 'second' })
  frame(0)
  expect(task).not.toHaveBeenCalled()
  expect(invalidate).not.toHaveBeenCalled()
  controller.dispose()
  vi.unstubAllGlobals()
})
