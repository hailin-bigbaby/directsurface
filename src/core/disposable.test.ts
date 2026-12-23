import { afterEach, describe, expect, it, vi } from 'vitest'
import { DisposableBag, runCleanupSteps } from './disposable'

describe('DisposableBag', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('disposes registered callbacks once in reverse order', () => {
    const bag = new DisposableBag()
    const calls: string[] = []

    bag.add(() => calls.push('first'))
    const disposeSecond = bag.add(() => calls.push('second'))

    disposeSecond()
    bag.dispose()
    bag.dispose()

    expect(calls).toEqual(['second', 'first'])
    expect(bag.disposed).toBe(true)
  })

  it('finishes reverse disposal before rethrowing the first failure', () => {
    const bag = new DisposableBag()
    const calls: string[] = []
    const firstError = new Error('last registered disposer failed')

    bag.add(() => calls.push('first'))
    bag.add(() => {
      calls.push('second')
      throw new Error('second disposer failed')
    })
    bag.add(() => {
      calls.push('third')
      throw firstError
    })

    expect(() => bag.dispose()).toThrow(firstError)
    expect(calls).toEqual(['third', 'second', 'first'])
    expect(bag.disposed).toBe(true)

    expect(() => bag.dispose()).not.toThrow()
  })

  it('removes event listeners', () => {
    const target = document.createElement('div')
    const addSpy = vi.spyOn(target, 'addEventListener')
    const removeSpy = vi.spyOn(target, 'removeEventListener')
    const listener = vi.fn()
    const bag = new DisposableBag()

    bag.listen(target, 'click', listener)
    bag.dispose()

    expect(addSpy).toHaveBeenCalledWith('click', listener, undefined)
    expect(removeSpy).toHaveBeenCalledWith('click', listener, undefined)
  })

  it('clears timers and animation frames', () => {
    vi.useFakeTimers()
    const cancelFrame = vi.fn()
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 42))
    vi.stubGlobal('cancelAnimationFrame', cancelFrame)
    const bag = new DisposableBag()

    bag.setTimeout(vi.fn(), 10)
    bag.setInterval(vi.fn(), 10)
    bag.requestAnimationFrame(vi.fn())

    expect(vi.getTimerCount()).toBe(2)

    bag.dispose()

    expect(vi.getTimerCount()).toBe(0)
    expect(cancelFrame).toHaveBeenCalledWith(42)
  })

  it('finishes every cleanup step before rethrowing the first failure', () => {
    const firstError = new Error('first cleanup failed')
    const calls: string[] = []

    expect(() => runCleanupSteps([
      () => {
        calls.push('first')
        throw firstError
      },
      () => {
        calls.push('second')
        throw new Error('second cleanup failed')
      },
      () => {
        calls.push('third')
      },
    ])).toThrow(firstError)

    expect(calls).toEqual(['first', 'second', 'third'])
  })
})

it('detaches without running and allows cancellation during reverse cleanup', () => {
  const bag = new DisposableBag()
  const calls: string[] = []
  const detach = bag.register(() => calls.push('detached'))
  const release = bag.add(() => calls.push('released'))
  release()
  release()
  bag.add(() => { calls.push('last'); detach(); bag.dispose() })
  bag.dispose()
  bag.register(() => calls.push('late'))()
  expect(calls).toEqual(['released', 'last', 'late'])
})
