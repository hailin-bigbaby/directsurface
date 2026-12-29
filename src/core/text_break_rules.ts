// Text-only boundary rules shared by styled layout clients. Pass visible graphemes,
// never formatting delimiters. Explicit line breaks are handled by the caller.
const opening = new Set('（《【〔〈「『“‘([{〖［｛')
const closing = new Set('，。！？；：、）》】〕〉」』”’％%!?;:,.)]}〗］｝…℃°‰')
const word = (s: string) => /^[A-Za-z0-9_]$/.test(s)
const digit = (s: string) => /^[0-9]$/.test(s)
const separator = (s: string) => /^[.,:/~～-]$/.test(s)
const unit = (s: string) => /^[元手跳年月日时分秒米克吨度页个次件人%％℃°‰]$/.test(s)

export function isClosingPunctuation(s: string): boolean { return closing.has(s) }

export function canBreakText(before: string, left: string, right: string, after: string): boolean {
  if (!left || !right) return true
  if (opening.has(left) || isClosingPunctuation(right)) return false
  if (/^[+−-]$/.test(left) && digit(right)) return false
  if (word(left) && word(right)) return false
  if (digit(left) && separator(right) && digit(after)) return false
  if (digit(before) && separator(left) && digit(right)) return false
  if (digit(left) && (unit(right) || (right === ' ' && unit(after)))) return false
  if (digit(before) && left === ' ' && unit(right)) return false
  if (left === '—' && right === '—') return false
  return true
}
