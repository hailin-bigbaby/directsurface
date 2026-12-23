import { TextMeasurer } from './text_measurer'

type FontWatcher = { listeners: Set<() => void>; invalidate: () => void }
const watchers = new WeakMap<FontFaceSet, FontWatcher>()

/** Share a single cache invalidation across runtimes using the same document. */
export function observeFontChanges(fonts: FontFaceSet | undefined, onChange: () => void): () => void {
  if (!fonts?.addEventListener) return () => {}
  let watcher = watchers.get(fonts)
  if (!watcher) {
    const listeners = new Set<() => void>()
    const invalidate = () => {
      TextMeasurer.clearCache()
      for (const listener of listeners) listener()
    }
    watcher = { listeners, invalidate }
    watchers.set(fonts, watcher)
    fonts.addEventListener('loadingdone', invalidate)
    fonts.addEventListener('loadingerror', invalidate)
  }
  const current = watcher
  const listener = () => onChange()
  current.listeners.add(listener)
  return () => {
    if (!current.listeners.delete(listener) || current.listeners.size) return
    fonts.removeEventListener('loadingdone', current.invalidate)
    fonts.removeEventListener('loadingerror', current.invalidate)
    watchers.delete(fonts)
  }
}

export function invalidateFonts(fonts: FontFaceSet): void {
  const watcher = watchers.get(fonts)
  if (watcher) watcher.invalidate()
  else TextMeasurer.clearCache()
}
