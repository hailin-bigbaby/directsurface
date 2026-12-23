import type { Rect, Size } from '../core/render_object'

/** Both rectangles use the caller's units. Clipping remains the painter's responsibility. */
export function fitImageRect(
  box: Rect,
  source: Size,
  fit: 'contain' | 'cover' | 'stretch' | 'none' = 'contain',
  anchor: 'center' | 'top-left' = 'center',
): Rect {
  if (fit === 'stretch' || source.width <= 0 || source.height <= 0) return { ...box }
  const scale = fit === 'none' ? 1
    : (fit === 'cover' ? Math.max : Math.min)(box.width / source.width, box.height / source.height)
  const width = source.width * scale
  const height = source.height * scale
  return {
    x: anchor === 'center' ? box.x + (box.width - width) / 2 : box.x,
    y: anchor === 'center' ? box.y + (box.height - height) / 2 : box.y,
    width, height,
  }
}
