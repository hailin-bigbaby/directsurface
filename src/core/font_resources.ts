import { createFontResolver } from './font_chain'
import { invalidateFonts } from './font_changes'
import { TextMeasurer } from './text_measurer'

export type FontResource = Readonly<{
  version: string
  weight?: string
  // Supplied by the application after checking its deployment manifest.
  webBytes?: () => Promise<ArrayBuffer>
}>
type Resolver = ReturnType<typeof createFontResolver>
type State = 'idle' | 'loading' | 'ready' | 'failed'
function fontSet() {
  return typeof document !== 'undefined' ? document.fonts : (globalThis as {fonts?: FontFaceSet}).fonts
}

/** One owner per application. Publish a new theme in onChange, never mutate a live theme. */
export class FontResources {
  private generation = 0
  private request = 0
  private face?: FontFace
  private state: State = 'idle'
  private resolver = createFontResolver(0, null)

  constructor(private readonly onChange: () => void) {}

  get status(): State { return this.state }
  get epoch(): number { return this.generation }
  get resolve(): Resolver { return this.resolver }

  private publish(state: State, alias: string | null, face?: FontFace) {
    const previous = this.face
    this.face = face
    this.state = state
    this.resolver = createFontResolver(++this.generation, alias)
    const fonts = fontSet()
    if (previous) fonts?.delete(previous)
    if (fonts && (face || previous)) invalidateFonts(fonts)
    else TextMeasurer.clearCache()
    this.onChange()
  }

  async load(resource: FontResource): Promise<boolean> {
    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(resource.version)) throw Error('Invalid font version')
    const token = ++this.request
    const alias = 'DSUI-' + resource.version
    this.state = 'loading'
    let face: FontFace | undefined
    try {
      if (!resource.webBytes) throw Error('Missing web font')
      const bytes = await resource.webBytes()
      if (token !== this.request) return false
      face = await new FontFace(alias, bytes, { weight: resource.weight ?? '100 900' }).load()
      if (token !== this.request) return false
      const fonts = fontSet()
      if (!fonts) throw Error('Missing font environment')
      fonts.add(face)
    } catch {
      if (token === this.request) this.publish('failed', null)
      return false
    }
    this.publish('ready', alias, face)
    return true
  }

  dispose(): void {
    this.request++
    this.publish('idle', null)
  }
}
