import { expect, it } from 'vitest'
import { intrinsicImageSize, isImageBase64DataUri } from '../core/image_source'
import { fitImageRect } from './image_geometry'

it('prefers decoded sizes over display attributes, including an undecoded image', () => {
  const img = { width: 40, height: 20, naturalWidth: 80, naturalHeight: 40 }
  expect(intrinsicImageSize(img as HTMLImageElement)).toEqual({ width: 80, height: 40 })
  expect(intrinsicImageSize({ ...img, naturalWidth: 0 } as HTMLImageElement)).toBeNull()
  expect(intrinsicImageSize({ width: 1, height: 1, videoWidth: 8, videoHeight: 7 } as HTMLVideoElement))
    .toEqual({ width: 8, height: 7 })
  expect(intrinsicImageSize({ displayWidth: 12, displayHeight: 9 } as VideoFrame)).toEqual({ width: 12, height: 9 })
})

it('fits in target units without clipping cover or moving a top-left anchor', () => {
  const rect = { x: 2, y: 4, width: 40, height: 40 }
  const image = { width: 20, height: 10 }
  expect(fitImageRect(rect, image)).toEqual({ ...rect, y: 14, height: 20 })
  expect(fitImageRect(rect, image, 'cover')).toEqual({ ...rect, x: -18, width: 80 })
  expect(fitImageRect(rect, image, 'none')).toEqual({ x: 12, y: 19, ...image })
  expect(fitImageRect(rect, image, 'none', 'top-left')).toEqual({ x: 2, y: 4, ...image })
  expect(fitImageRect(rect, image, 'stretch')).toEqual(rect)
})

it('recognizes a base64 image prefix without claiming to validate the payload', () => {
  expect(isImageBase64DataUri('data:image/svg+xml;base64,')).toBe(true)
  expect(isImageBase64DataUri('data:image/png;base64,!!!')).toBe(true)
  expect(isImageBase64DataUri('data:text/plain;base64,QQ==')).toBe(false)
  expect(isImageBase64DataUri('path/logo.png')).toBe(false)
})
