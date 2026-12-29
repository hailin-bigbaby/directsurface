function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

/** Each pause source owns only its own hold. Zero remaining time means due, not persistent. */
export class NotificationTimer {
  private remaining = Infinity
  private started = 0
  private timer?: ReturnType<typeof globalThis.setTimeout>
  private readonly holds = new Set<string>()

  constructor(private readonly expire: () => void) {}

  restart(duration: number): void {
    this.stop()
    this.remaining = duration > 0 ? duration : Infinity
    this.start()
  }

  isPausedBy(source: string): boolean { return this.holds.has(source) }

  pause(source: string, paused: boolean): void {
    if (paused) {
      this.holds.add(source)
      if (this.timer !== undefined) {
        this.remaining = Math.max(0, this.remaining - (now() - this.started))
        this.stop()
      }
    } else if (this.holds.delete(source)) {
      this.start()
    }
  }

  stop(): void {
    if (this.timer !== undefined) globalThis.clearTimeout(this.timer)
    this.timer = undefined
  }

  private start(): void {
    if (this.timer !== undefined || this.remaining === Infinity || this.holds.size) return
    this.started = now()
    this.timer = globalThis.setTimeout(() => {
      this.timer = undefined
      this.remaining = 0
      this.expire()
    }, this.remaining)
  }
}
