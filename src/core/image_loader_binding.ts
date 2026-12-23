import { createAppContextKey } from './app_context'
import type { RenderObject } from './render_object'
import type { ImageLoader } from './image_loader'
import { WebImageLoader } from './web_image_loader'
let browserLoader: ImageLoader | undefined
export const imageLoaderContextKey = createAppContextKey<ImageLoader>('ds-ui.image-loader')

export function resolveImageLoader(source?: RenderObject): ImageLoader {
  return source?.getAppContext(imageLoaderContextKey) ?? (browserLoader ??= new WebImageLoader())
}
