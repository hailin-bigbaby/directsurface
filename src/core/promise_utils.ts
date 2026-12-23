export function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
  if (
    (typeof value !== 'object' || value === null)
    && typeof value !== 'function'
  ) {
    return false
  }
  return typeof (value as { then?: unknown }).then === 'function'
}

export function isAsyncFunction(value: Function): boolean {
  return value.constructor?.name === 'AsyncFunction'
}

/** Only for a returned promise that a synchronous API has already rejected as invalid. */
export function consumePromiseRejection(value: PromiseLike<unknown>): void {
  Promise.resolve(value).catch(() => {})
}
