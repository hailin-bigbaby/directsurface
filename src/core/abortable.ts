/** Stop waiting, without assuming that the producer can be stopped.
 * Always observe the original promise, even when cancellation already won. */
export function waitWithAbort<T>(task: Promise<T>, signal?: AbortSignal, reason?: unknown): Promise<T> {
  if (!signal) return task
  return new Promise<T>((resolve, reject) => {
    let settled = false
    const finish = (complete: () => void) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      complete()
    }
    const abort = () => finish(() => reject(reason ?? signal.reason))
    task.then(
      value => finish(() => resolve(value)),
      error => finish(() => reject(error)),
    )
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })
  })
}

export function invokeWithSignal<T>(
  operation: () => T | Promise<T>,
  signal: AbortSignal,
  reason: unknown,
): Promise<T> {
  if (signal.aborted) return Promise.reject(reason)
  try {
    return waitWithAbort(Promise.resolve(operation()), signal, reason)
  } catch (error) {
    return Promise.reject(error)
  }
}
