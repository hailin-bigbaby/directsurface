import { runCleanupSteps } from '../core/disposable'
import { browserFilePicker, type FilePickerBridge, type FilePickerOptions } from './file_picker'
export interface SaveFileOptions { owner?: FilePickerOptions['owner']; name: string; type?: string; signal?: AbortSignal }
export type SaveFileResult = { status: 'cancelled' } | { status: 'saved' | 'download-started'; name: string; size: number; sha256?: string }
export interface ApplicationFilePort extends FilePickerBridge {
  readonly pickerAvailable: boolean
  saveBytes(bytes: Uint8Array, options: SaveFileOptions): Promise<SaveFileResult>
  readDataUrl(file: File): Promise<string>
}
/** For one-shot reads only. Uploads keep ownership until their task completes. */
export async function withPickedFile<T>(
  picker: FilePickerBridge,
  options: Omit<FilePickerOptions, 'multiple'>,
  read: (file: File) => Promise<T>,
): Promise<T | undefined> {
  const files = await picker.pickFiles(options)
  try {
    options.signal?.throwIfAborted()
    if (!files[0]) return undefined
    const result = await read(files[0])
    options.signal?.throwIfAborted()
    return result
  } finally {
    runCleanupSteps(files.map(file => () => (file as File & { close?(): void }).close?.()))
  }
}

export function downloadBlob(blob: Blob, filename: string): boolean {
  if (typeof document === 'undefined' || !document.body || typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function' || typeof URL.revokeObjectURL !== 'function') return false
  const anchor = document.createElement('a')
  const url = URL.createObjectURL(blob)
  try {
    anchor.href = url
    anchor.download = filename
    anchor.style.display = 'none'
    document.body.appendChild(anchor)
    anchor.click()
    return true
  } finally {
    globalThis.setTimeout(() => URL.revokeObjectURL(url), 0)
    anchor.remove()
  }
}

export class BrowserApplicationFiles implements ApplicationFilePort {
  get pickerAvailable(): boolean { return typeof document!=='undefined'&&!!document.body }
  pickFiles(options?: FilePickerOptions): Promise<File[]> { return browserFilePicker.pickFiles(options) }
  async saveBytes(bytes: Uint8Array, options: SaveFileOptions): Promise<SaveFileResult> {
    if(options.signal?.aborted)throw options.signal.reason
    if (options.owner?.disposed) throw new Error('Save owner is closed')
    if(typeof document==='undefined'||!document.body)throw new Error('File download requires a browser document')
    const blob=new Blob([bytes.slice().buffer],{type:options.type??'application/octet-stream'})
    if (!downloadBlob(blob, options.name)) throw new Error('File download requires browser URL support')
    return {status:'download-started',name:options.name,size:bytes.byteLength}
  }
  readDataUrl(file: File): Promise<string> {
    return new Promise((resolve,reject)=>{
      const reader=new FileReader()
      reader.onload=()=>typeof reader.result==='string'?resolve(reader.result):reject(new Error('Image source could not be read as a base64 data URI.'))
      reader.onerror=()=>reject(new Error('Image source could not be read as a base64 data URI.'))
      reader.readAsDataURL(file)
    })
  }
}
