import { expect, it } from 'vitest'
import { consumePromiseRejection, isAsyncFunction, isPromiseLike } from './promise_utils'

it('recognizes callable and object thenables without invoking them', () => {
  const then = () => { throw Error('unexpected invocation') }
  expect(isPromiseLike({ then })).toBe(true)
  expect(isPromiseLike(Object.assign(() => {}, { then }))).toBe(true)
  expect(isPromiseLike(Promise.resolve())).toBe(true)
  for (const v of [null, undefined, 1, true, {}, { then: 1 }, () => {}]) expect(isPromiseLike(v)).toBe(false)
  expect(isAsyncFunction(async () => 1)).toBe(true)
  expect(isAsyncFunction(() => Promise.resolve())).toBe(false)
  consumePromiseRejection(Promise.reject(new Error('rejected synchronous transaction')))
})
