import { afterEach, describe, expect, it, vi } from 'vitest'
import { TextMeasurer } from '../core/text_measurer'
import { DefaultFontFamily } from '../theme/default_theme'
import { observeFontChanges } from '../core/font_changes'
import { DirectSurfaceFontFamily, loadDirectSurfaceFonts } from './font_loader'

describe('loadDirectSurfaceFonts', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('keeps the font loader API without requesting bundled fonts', async () => {
    const load = vi.fn(() => Promise.resolve([] as FontFace[]))
    const clearCache = vi.spyOn(TextMeasurer, 'clearCache')
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: {
        load,
        ready: Promise.resolve(),
      },
    })

    await loadDirectSurfaceFonts()

    expect(DirectSurfaceFontFamily).toBe(DefaultFontFamily)
    expect(load).not.toHaveBeenCalled()
    expect(clearCache).toHaveBeenCalled()
  })
})

it('invalidates once per font set and stops observing after the last host detaches', () => {
  const fonts = new EventTarget() as FontFaceSet
  const a = vi.fn(), b = vi.fn()
  const first = observeFontChanges(fonts, a)
  const last = observeFontChanges(fonts, b)
  const revision = TextMeasurer.revision
  fonts.dispatchEvent(new Event('loadingdone'))
  expect(TextMeasurer.revision).toBe(revision + 1)
  first()
  fonts.dispatchEvent(new Event('loadingerror'))
  last()
  fonts.dispatchEvent(new Event('loadingdone'))
  expect(a).toHaveBeenCalledOnce()
  expect(b).toHaveBeenCalledTimes(2)
  expect(TextMeasurer.revision).toBe(revision + 2)
})
