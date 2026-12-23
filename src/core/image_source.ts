import type { Size } from './render_object'

/** Prefix recognition only. Payload validation belongs to the decoder. */
export function isImageBase64DataUri(value: string): boolean {
  return /^data:image\/[a-zA-Z0-9.+-]+;base64,/.test(value)
}

/** A pending image or video must not fall back to its CSS display dimensions. */
export function intrinsicImageSize(source: CanvasImageSource | null): Size | null {
  if (!source) return null
  const size = 'naturalWidth' in source ? { width: source.naturalWidth, height: source.naturalHeight }
    : 'videoWidth' in source ? { width: source.videoWidth, height: source.videoHeight }
    : 'displayWidth' in source ? { width: source.displayWidth, height: source.displayHeight }
    : { width: Number(source.width), height: Number(source.height) }
  return Number.isFinite(size.width) && size.width > 0 && Number.isFinite(size.height) && size.height > 0 ? size : null
}
