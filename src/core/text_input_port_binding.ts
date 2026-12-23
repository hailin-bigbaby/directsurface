import type { TextInputPort } from './text_input_port'
import { WebTextInputPort } from './web_text_input_port'
import { FocusManager } from './focus_manager'
import { createAppContextKey } from './app_context'
import type { RenderObject } from './render_object'

export const textInputPortContextKey = createAppContextKey<TextInputPort>('ds-ui.text-input')

export function availableTextInputPort(source?: RenderObject): TextInputPort | undefined {
  return source?.getAppContext(textInputPortContextKey) ??
    (typeof document === 'undefined' ? undefined : WebTextInputPort.instance)
}

export function resolveDefaultTextInputPort(source?: RenderObject): TextInputPort {
  const port = availableTextInputPort(source)
  if (!port) throw new Error('The host must bind a text input port before editing outside a browser.')
  return port
}

export function isTextInputComposing(source: RenderObject): boolean {
  return !!availableTextInputPort(source)?.composing && FocusManager.instance.isInActiveWindow(source)
}
