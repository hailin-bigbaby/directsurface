/** A registration owns its slot even if two hosts provide the same object. */
export class HostBinding<T> {
  private readonly entries: { value: T }[] = []

  constructor(private readonly changed?: () => void) {}

  get current(): T | undefined { return this.entries.at(-1)?.value }

  bind(value: T): () => void {
    const entry = { value }
    this.entries.push(entry)
    this.changed?.()
    return () => {
      const index = this.entries.indexOf(entry)
      if (index < 0) return
      this.entries.splice(index, 1)
      if (index === this.entries.length) this.changed?.()
    }
  }

  clear(): void {
    this.entries.length = 0
    this.changed?.()
  }
}
