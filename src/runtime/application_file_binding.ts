import { createAppContextKey } from '../core/app_context'
import type { RenderObject } from '../core/render_object'
import { BrowserApplicationFiles, type ApplicationFilePort } from './application_files'
export const applicationFilesContextKey = createAppContextKey<ApplicationFilePort>('ds-ui.application-files')
const browser = new BrowserApplicationFiles()

export function applicationFiles(source?: RenderObject): ApplicationFilePort {
  return source?.getAppContext(applicationFilesContextKey) ?? browser
}
