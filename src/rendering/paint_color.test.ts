import { expect, it } from 'vitest'
import { parseHexColor, parsePaintColor } from './paint_color'

it('accepts both spellings of the document page corner color', () => {
  for (const name of ['gray', 'grey', ' Grey ']) {
    expect(parsePaintColor(name)).toBe(0xff808080)
  }
})

it('keeps property input strict and preserves zero and fractional alpha', () => {
  expect(parseHexColor(' #11223300 ')).toEqual({r:17,g:34,b:51,a:0})
  expect(parseHexColor('#ABCDEF80')?.a).toBeCloseTo(128/255)
  expect(parseHexColor('#112233')?.a).toBe(1)
  for (const value of ['red', '#abc', '112233', 'rgba(0,0,0,1)']) expect(parseHexColor(value)).toBeUndefined()
})
