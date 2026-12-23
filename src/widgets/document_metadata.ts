import type { AppContextRegistry } from '../core/app_context'
import type { TabbedDocumentContext, TabbedDocumentPatch, TabbedDocumentRecord } from './tabbed_workspace'
import type { RenderWindow } from './window'

type DocumentMetadata = Pick<TabbedDocumentRecord, keyof TabbedDocumentPatch> & { window?: RenderWindow }

// Reopening a document patches its metadata. Omitted fields retain the live
// document's state, while explicit undefined clears the tooltip or icon.
export function patchDocumentMetadata(record: DocumentMetadata, patch: TabbedDocumentPatch): boolean {
  const title = Object.hasOwn(patch, 'title') ? patch.title ?? record.title : record.title
  const closable = Object.hasOwn(patch, 'closable') ? patch.closable ?? record.closable : record.closable
  const dirty = Object.hasOwn(patch, 'dirty') ? patch.dirty ?? record.dirty : record.dirty
  const tooltip = Object.hasOwn(patch, 'tooltip') ? patch.tooltip : record.tooltip
  const icon = Object.hasOwn(patch, 'icon') ? patch.icon : record.icon
  if (title === record.title && closable === record.closable && dirty === record.dirty &&
    tooltip === record.tooltip && icon === record.icon) return false

  record.title = title
  record.closable = closable
  record.dirty = dirty
  record.tooltip = tooltip
  record.icon = icon
  if (record.window) {
    record.window.title = title
    record.window.setShowCloseButton(closable)
  }
  return true
}

export function createTabContext(manager: {
  readonly activeTabId: string | null
  activateDocument(id: string): boolean
  closeDocument(id: string): Promise<boolean>
  updateDocument(id: string, patch: TabbedDocumentPatch): boolean
}, tabId: string, appContext: AppContextRegistry): TabbedDocumentContext {
  return createDocumentContext(tabId, appContext, {
    isActive: () => manager.activeTabId === tabId,
    activate: () => manager.activateDocument(tabId),
    close: () => manager.closeDocument(tabId),
    update: patch => manager.updateDocument(tabId, patch),
  })
}

export function createDocumentContext(
  tabId: string,
  appContext: AppContextRegistry,
  actions: {
    isActive: () => boolean
    activate: () => boolean
    close: () => Promise<boolean>
    update: (patch: TabbedDocumentPatch) => boolean
  },
): TabbedDocumentContext {
  return {
    get tabId() { return tabId },
    get appContext() { return appContext },
    get isActive() { return actions.isActive() },
    activateSelf: actions.activate,
    requestClose: actions.close,
    update: actions.update,
    setTitle: title => actions.update({ title }),
    setDirty: dirty => actions.update({ dirty }),
    setTooltip: tooltip => actions.update({ tooltip }),
    setIcon: icon => actions.update({ icon }),
  }
}
