export interface TextEditSnapshot {
  readonly value: string
  readonly selectionStart: number
  readonly selectionEnd: number
  readonly cursorPos: number
  readonly atWrapEnd?: boolean
}

interface Edit {
  before: TextEditSnapshot
  after: TextEditSnapshot
}

export function historyCommand(event: KeyboardEvent): 'undo' | 'redo' | undefined {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return
  const key = event.key.toLowerCase()
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo'
  if (key === 'y' && !event.shiftKey) return 'redo'
}

// Short form fields use bounded snapshots. Large documents have a separate editor.
const MAX_EDITS = 100
const MAX_CODE_UNITS = 2_000_000
const TYPING_INTERVAL_MS = 1000

export class TextEditHistory {
  private edits: Edit[] = []
  private index = 0
  private units = 0
  private mergeUntil = 0

  get length(): number { return this.index }

  clear(): void {
    this.edits = []
    this.index = this.units = this.mergeUntil = 0
  }

  breakGroup(): void { this.mergeUntil = 0 }

  record(before: TextEditSnapshot, after: TextEditSnapshot, typing = false): void {
    if (before.value === after.value) return
    for (const edit of this.edits.splice(this.index)) {
      this.units -= edit.before.value.length + edit.after.value.length
    }
    const previous = this.edits[this.index - 1]
    const now = Date.now()
    const insertion = typing && before.selectionStart === before.selectionEnd &&
      after.selectionStart === after.selectionEnd && after.cursorPos === before.cursorPos + 1 &&
      after.value.length === before.value.length + 1
    if (insertion && previous && now < this.mergeUntil &&
        previous.after.cursorPos === before.cursorPos && previous.after.value === before.value) {
      this.units += after.value.length - previous.after.value.length
      previous.after = after
    } else {
      this.edits.push({ before, after })
      this.units += before.value.length + after.value.length
    }
    this.mergeUntil = insertion ? now + TYPING_INTERVAL_MS : 0
    while (this.edits.length > MAX_EDITS || this.units > MAX_CODE_UNITS) {
      const removed = this.edits.shift()!
      this.units -= removed.before.value.length + removed.after.value.length
    }
    this.index = this.edits.length
  }

  move(command: 'undo' | 'redo'): TextEditSnapshot | undefined {
    this.breakGroup()
    if (command === 'undo') return this.index ? this.edits[--this.index]!.before : undefined
    return this.index < this.edits.length ? this.edits[this.index++]!.after : undefined
  }
}
