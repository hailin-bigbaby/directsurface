import type { TextRange } from './plain_text_document'
import type { CodeEditorSemanticToken } from './code_editor'

export function findTextRange(source: string, text: string): TextRange {
  const lines = source.split(/\r?\n/)
  for (let line = 0; line < lines.length; line += 1) {
    const column = (lines[line] ?? '').indexOf(text)
    if (column >= 0) return { start: { line, column }, end: { line, column: column + text.length } }
  }
  return firstNonEmptyRange(source)
}

export function firstNonEmptyRange(source: string): TextRange {
  const lines = source.split(/\r?\n/)
  for (let line = 0; line < lines.length; line += 1) {
    const value = lines[line] ?? ''
    const column = value.search(/\S/)
    if (column >= 0) return { start: { line, column }, end: { line, column: Math.min(value.length, column + 1) } }
  }
  return { start: { line: 0, column: 0 }, end: { line: 0, column: 0 } }
}

export function textForRange(source: string, range: TextRange): string {
  const line = source.split(/\r?\n/)[range.start.line] ?? ''
  return line.slice(range.start.column, range.end.column)
}

export function token(line: number, startColumn: number, endColumn: number, type: string): CodeEditorSemanticToken {
  return { range: { start: { line, column: startColumn }, end: { line, column: endColumn } }, type }
}

export function readStringEnd(line: string, start: number): number {
  const quote = line[start]
  let index = start + 1
  while (index < line.length) {
    if (line[index] === '\\') {
      index += 2
      continue
    }
    if (line[index] === quote) return index + 1
    index += 1
  }
  return line.length
}

export function readWhile(line: string, start: number, pattern: RegExp): number {
  let index = start
  while (index < line.length && pattern.test(line[index]!)) index += 1
  return index
}
