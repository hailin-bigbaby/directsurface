import { expect, it } from 'vitest'
import { canBreakText } from './text_break_rules'

it('rejects forbidden starts, ends and paired punctuation', () => {
  for (const mark of '，。！？；：、）》】」』”’%!?.,)]…') expect(canBreakText('', '甲', mark, '')).toBe(false)
  for (const mark of '（《【「『“‘([{') expect(canBreakText('', mark, '乙', '')).toBe(false)
  expect(canBreakText('', '—', '—', '')).toBe(false)
  expect(canBreakText('', '甲', '乙', '')).toBe(true)
})

it.each(['DOWN', 'V_tick', '15m', '0.60R', '2026-12-25', '12:30', '1/2', '3,264 元', '10%', '10℃'])(
  'avoids ordinary breaks inside %s', word => {
    for (let i = 1; i < word.length; i++)
      expect(canBreakText(word[i - 2] ?? '', word[i - 1]!, word[i]!, word[i + 1] ?? '')).toBe(false)
  })
