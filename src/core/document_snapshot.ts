/** Use only on owned data. Host handles and caller-owned objects must stay outside. */
export function freezeSnapshot<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const item of Object.values(value)) freezeSnapshot(item)
  return value
}

/** Only a successful write may advance a baseline. Editing the working copy is independent. */
export class DocumentSaveBaseline<T> {
  private generation = 0
  private issued = 0
  private confirmed = 0

  constructor(private saved: T) {}

  get value(): T { return this.saved }
  get version(): number { return this.generation }

  replace(value: T): void {
    this.generation++
    this.issued = this.confirmed = 0
    this.saved = value
  }

  capture(snapshot: T) {
    const generation = this.generation
    const request = ++this.issued
    return {
      isLatest: () => generation === this.generation && request === this.issued,
      accept: (verified: T = snapshot) => {
        if (generation !== this.generation || request <= this.confirmed) return false
        this.confirmed = request
        this.saved = verified
        return true
      },
    }
  }
}

/** Recheck both document identity and any mutable contents before committing a delayed action. */
export function captureDocumentGuard<T>(
  current: () => T,
  ready: () => boolean,
  serialize?: (value: T) => string,
) {
  const source = current()
  const snapshot = serialize?.(source)
  return {
    source,
    snapshot,
    stillValid: () => ready() && current() === source && (!serialize || serialize(source) === snapshot),
  }
}
