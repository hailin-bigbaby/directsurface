import { invalidateFonts } from '../core/font_changes'
import { FontResources } from '../core/font_resources'
import { applicationFontSource as installed, setApplicationFontSource } from '../theme/application_fonts'
import { DefaultFontFamily } from '../theme/default_theme'

export const DirectSurfaceFontFamily = DefaultFontFamily
export const sourceHanWebPath = 'third-party/source-han-sans/2.005R/SourceHanSansCN-VF.ttf.woff2'
const integrity = 'sha256-+XHjv/RvdrSeHVUQVWwil8YY7EtJGilaTnQc3Tgld5k='
let pending: Promise<void> | undefined

/** Reports application registration, not the face selected for every glyph. */
export function isSourceHanReady(): boolean {
  return installed?.status === 'ready'
}

export interface DirectSurfaceFontOptions {
  /** Relative to the deployed application. */
  sourceHan: boolean
  baseURL?: string
  timeoutMs?: number
}

async function webBytes(baseURL?: string): Promise<ArrayBuffer> {
  const url = new URL(sourceHanWebPath, baseURL ?? document.baseURI)
  let store: Cache | undefined
  try {
    if (globalThis.crypto?.subtle && globalThis.caches) {
      store = await caches.open('ds-ui-source-han-cn-2.005R')
      const cached = await store.match(url)
      if (cached) {
        const bytes = await cached.arrayBuffer()
        const digest = await crypto.subtle.digest('SHA-256', bytes)
        if ('sha256-' + btoa(String.fromCharCode(...new Uint8Array(digest))) === integrity) return bytes
        await store.delete(url)
      }
    }
  } catch {
    // Storage can be unavailable in sandboxed frames and private browsing.
    store = undefined
  }
  const response = await fetch(url, { integrity, cache: 'force-cache' })
  if (!response.ok) throw Error('Source Han Sans CN HTTP ' + response.status)
  if (store) void store.put(url, response.clone()).catch(() => {})
  return response.arrayBuffer()
}

/** No arguments preserves the existing system-only API for SDK consumers. */
export async function loadDirectSurfaceFonts(options?: DirectSurfaceFontOptions): Promise<void> {
  if (!options?.sourceHan) {
    if (options && installed) {
      const previous = installed
      setApplicationFontSource()
      pending = undefined
      previous.dispose()
    }
    if (typeof document !== 'undefined' && document.fonts) {
      await document.fonts.ready
      invalidateFonts(document.fonts)
    }
    return
  }
  const owner = installed ?? new FontResources(() => {})
  if (!installed) setApplicationFontSource(owner)
  if (owner.status === 'ready') return
  if (!pending) {
    pending = owner.load({
      version: 'SourceHanSansCN-2-005R',
      weight: '250 900',
      webBytes: () => webBytes(options.baseURL),
    }).then(ok => {
      if (owner !== installed) return
      pending = undefined
      if (!ok) console.warn('Source Han Sans CN unavailable, using fallback families')
    })
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([pending, new Promise<void>(resolve => {
      timer = setTimeout(resolve, options.timeoutMs ?? 1500)
    })])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
