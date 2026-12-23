import { expect, it, vi } from 'vitest'
import { invokeWithSignal, waitWithAbort } from './abortable'

it('skips cancelled operations but consumes late rejection of tasks already running', async () => {
  const controller = new AbortController()
  const marker = Symbol('cancelled')
  const read = vi.fn()
  controller.abort('closed')
  await expect(invokeWithSignal(read, controller.signal, marker)).rejects.toBe(marker)
  expect(read).not.toHaveBeenCalled()
  await expect(waitWithAbort(Promise.reject(new Error('late')), controller.signal)).rejects.toBe('closed')
})

it('removes the abort listener on each terminal path and honors the first outcome', async () => {
  const controller = new AbortController()
  const remove = vi.spyOn(controller.signal, 'removeEventListener')
  await expect(waitWithAbort(Promise.resolve(4), controller.signal)).resolves.toBe(4)
  await expect(waitWithAbort(Promise.reject('failed'), controller.signal)).rejects.toBe('failed')
  let reject!: (reason: unknown) => void
  const task = new Promise<never>((_, fail) => { reject = fail })
  const wait = waitWithAbort(task, controller.signal)
  controller.abort('stop')
  reject(new Error('late'))
  await expect(wait).rejects.toBe('stop')
  expect(remove).toHaveBeenCalledTimes(3)
})
