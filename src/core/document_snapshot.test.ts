import { expect, it } from 'vitest'
import { captureDocumentGuard, DocumentSaveBaseline } from './document_snapshot'

it('accepts only newer successful receipts from the same document', () => {
  const saves = new DocumentSaveBaseline('initial')
  const first = saves.capture('first')
  const second = saves.capture('second')
  expect(first.isLatest()).toBe(false)
  expect(first.accept()).toBe(true)
  expect(saves.value).toBe('first')
  expect(second.accept()).toBe(true)
  expect(first.accept()).toBe(false)
  expect(second.accept()).toBe(false)
  const late = saves.capture('old')
  saves.replace('replacement')
  expect(late.accept()).toBe(false)
  expect(saves.value).toBe('replacement')
})

it('checks the identity, mutable snapshot and closing conditions again at commit', () => {
  let document = { id: 1 }
  let ready = true
  const guard = captureDocumentGuard(() => document, () => ready, JSON.stringify)
  expect(guard.stillValid()).toBe(true)
  ready = false
  expect(guard.stillValid()).toBe(false)
  ready = true
  document.id++
  expect(guard.stillValid()).toBe(false)
  document = { id: 1 }
  expect(guard.stillValid()).toBe(false)
})
