// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { PipelineOwner, type BoxConstraints, type LayoutContext, type Offset, type RenderObject } from '../core/render_object'
import { AppContextRegistry, createAppContextKey } from '../core/app_context'
import type { PaintContext } from '../rendering/paint_context'
import { RenderBox } from '../layout/render_box'
import { FocusManager, type Focusable } from '../core/focus_manager'
import { PopupManager } from '../core/popup_manager'
import { deriveTabsStyle } from '../theme/component_styles'
import { ImGuiDarkTheme } from '../theme/default_theme'
import {
  TabbedDocumentManager,
  RenderTabbedWorkspace,
  type TabbedDocumentContext,
  type TabbedDocumentContextAware,
  type TabbedDocumentLifecycle,
} from './tabbed_workspace'
import { MenuPopup, type ContextMenuEntry, type ContextMenuItem } from './menu_popup'
import { RenderPage } from './page'

class TestDocumentBox extends RenderBox {
  disposed = false

  constructor(
    private readonly desiredWidth = 240,
    private readonly desiredHeight = 180,
  ) {
    super()
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}

  performLayout(_constraints: BoxConstraints, _context: LayoutContext): void {
    this.size = { width: this.desiredWidth, height: this.desiredHeight }
  }

  performPaint(_context: PaintContext, _offset: Offset): void {}

  dispose(): void {
    this.disposed = true
    super.dispose()
  }
}

class LifecycleDocumentBox extends TestDocumentBox implements TabbedDocumentLifecycle {
  activationCount = 0
  deactivationCount = 0
  allowClose = true

  beforeDocumentClose(): boolean {
    return this.allowClose
  }

  onDocumentActivated(): void {
    this.activationCount += 1
  }

  onDocumentDeactivated(): void {
    this.deactivationCount += 1
  }
}

class ContextAwareDocumentBox extends TestDocumentBox implements TabbedDocumentContextAware {
  context?: TabbedDocumentContext
  detached = false

  attachDocumentContext(context: TabbedDocumentContext): void {
    this.context = context
    this.detached = false
  }

  detachDocumentContext(): void {
    this.context = undefined
    this.detached = true
  }
}

class LifecycleContextDocumentBox extends ContextAwareDocumentBox implements TabbedDocumentLifecycle {
  deactivatedActiveStates: boolean[] = []

  onDocumentDeactivated(): void {
    this.deactivatedActiveStates.push(this.context?.isActive ?? false)
  }
}

class FocusableDocumentBox extends TestDocumentBox implements Focusable {
  private _focused = false

  constructor() {
    super()
    FocusManager.instance.register(this)
  }

  get isFocused(): boolean {
    return this._focused
  }

  focusIn(): void {
    this._focused = true
  }

  focusOut(): void {
    this._focused = false
  }

  override dispose(): void {
    FocusManager.instance.unregister(this)
    super.dispose()
  }
}

afterEach(() => {
  PopupManager.instance.dispose()
  FocusManager.instance.dispose()
  vi.restoreAllMocks()
})

describe('TabbedDocumentManager', () => {
  it('preserves unspecified live metadata when reopening a document', () => {
    const manager = new TabbedDocumentManager()
    const page = { tabId: 'a', title: 'A', content: new TestDocumentBox() }
    manager.openDocument({ ...page, dirty: true, closable: false, tooltip: 'tip' })
    manager.openDocument({ ...page, title: 'Updated' })
    expect(manager.getDocument('a')).toMatchObject({ title: 'Updated', dirty: true, closable: false, tooltip: 'tip' })
    manager.openDocument({ ...page, dirty: false })
    expect(manager.getDocument('a')!.dirty).toBe(false)
    manager.dispose()
  })

  it('deduplicates by tabId, activates the existing tab, and leaves replacement content ownership to the caller', () => {
    const manager = new TabbedDocumentManager()
    const firstContent = new TestDocumentBox()
    const replacementContent = new TestDocumentBox()

    manager.openDocument({
      tabId: 'orders',
      title: '订单录入',
      content: firstContent,
    })
    manager.openDocument({
      tabId: 'orders',
      title: '订单录入*',
      dirty: true,
      content: replacementContent,
    })

    expect(manager.documents).toHaveLength(1)
    expect(manager.activeTabId).toBe('orders')
    expect(manager.documents[0]?.content).toBe(firstContent)
    expect(manager.documents[0]?.title).toBe('订单录入*')
    expect(manager.documents[0]?.dirty).toBe(true)
    expect(replacementContent.disposed).toBe(false)
  })

  it('provides an owned document app context and disposes it with the document host', async () => {
    const manager = new TabbedDocumentManager()
    const key = createAppContextKey<string>('encounter-id')
    const content = new ContextAwareDocumentBox()

    manager.openDocument({
      tabId: 'orders',
      title: 'Orders',
      content,
      contextValues: [[key, 'enc-1']],
    })

    const record = manager.getDocument('orders')!
    expect(record.content).toBe(content)
    expect(record.contentHost).not.toBe(content)
    expect(content.context?.appContext.get(key)).toBe('enc-1')
    expect(content.getAppContext(key)).toBe('enc-1')

    await expect(manager.closeDocument('orders')).resolves.toBe(true)

    expect(content.disposed).toBe(true)
    expect(record.appContext.disposed).toBe(true)
  })

  it('does not dispose an external document app context unless explicitly requested', async () => {
    const manager = new TabbedDocumentManager()
    const key = createAppContextKey<string>('customer-id')
    const external = new AppContextRegistry(undefined, [[key, 'customer-1']])
    const content = new ContextAwareDocumentBox()

    manager.openDocument({
      tabId: 'chart',
      title: 'Chart',
      content,
      context: external,
    })

    expect(content.context?.appContext).toBe(external)
    expect(content.getAppContext(key)).toBe('customer-1')

    await expect(manager.closeDocument('chart')).resolves.toBe(true)

    expect(content.disposed).toBe(true)
    expect(external.disposed).toBe(false)
    external.dispose()
  })

  it('disposes an external document app context when explicitly requested', async () => {
    const manager = new TabbedDocumentManager()
    const key = createAppContextKey<string>('customer-id')
    const external = new AppContextRegistry(undefined, [[key, 'customer-2']])
    const content = new ContextAwareDocumentBox()

    manager.openDocument({
      tabId: 'chart',
      title: 'Chart',
      content,
      context: external,
      disposeContextOnClose: true,
    })

    expect(content.context?.appContext).toBe(external)
    expect(content.getAppContext(key)).toBe('customer-2')

    await expect(manager.closeDocument('chart')).resolves.toBe(true)

    expect(content.disposed).toBe(true)
    expect(external.disposed).toBe(true)
  })

  it('cancels close when beforeClose returns false', async () => {
    const manager = new TabbedDocumentManager()
    const content = new TestDocumentBox()

    manager.openDocument({
      tabId: 'project',
      title: '项目文档',
      content,
      beforeClose: () => false,
    })

    await expect(manager.closeDocument('project')).resolves.toBe(false)
    expect(manager.documents).toHaveLength(1)
    expect(content.disposed).toBe(false)
  })

  it('honors closable=false through direct, active and context close APIs', async () => {
    const manager = new TabbedDocumentManager()
    const content = new ContextAwareDocumentBox()
    const beforeClose = vi.fn(() => true)
    manager.openDocument({ tabId: 'fixed', title: 'Fixed', content, closable: false, beforeClose })
    await expect(manager.closeDocument('fixed')).resolves.toBe(false)
    await expect(manager.closeActiveDocument()).resolves.toBe(false)
    await expect(content.context!.requestClose()).resolves.toBe(false)
    expect(beforeClose).not.toHaveBeenCalled()
    expect(content.disposed).toBe(false)
    expect(manager.activeTabId).toBe('fixed')
    manager.updateDocument('fixed', { closable: true })
    await expect(manager.closeDocument('fixed')).resolves.toBe(true)
    expect(beforeClose).toHaveBeenCalledOnce()
    expect(content.disposed).toBe(true)
    manager.dispose()
  })

  it('rechecks closable after an asynchronous close guard', async () => {
    const manager = new TabbedDocumentManager()
    const content = new TestDocumentBox()
    let release!: (allowed: boolean) => void
    const beforeClose = vi.fn(() => new Promise<boolean>(resolve => { release = resolve }))
    manager.openDocument({ tabId: 'document', title: 'Document', content, beforeClose })
    const pending = manager.closeDocument('document')
    manager.updateDocument('document', { closable: false })
    release(true)
    await expect(pending).resolves.toBe(false)
    expect(content.disposed).toBe(false)
    expect(manager.hasDocument('document')).toBe(true)
    manager.updateDocument('document', { closable: true })
    beforeClose.mockResolvedValue(true)
    await expect(manager.closeDocument('document')).resolves.toBe(true)
    manager.dispose()
  })

  it('activates the left tab when closing the active document and disposes content', async () => {
    const manager = new TabbedDocumentManager()
    const first = new TestDocumentBox()
    const second = new TestDocumentBox()
    const third = new TestDocumentBox()

    manager.openDocument({ tabId: 'a', title: 'A', content: first })
    manager.openDocument({ tabId: 'b', title: 'B', content: second })
    manager.openDocument({ tabId: 'c', title: 'C', content: third })

    await expect(manager.closeDocument('c')).resolves.toBe(true)
    expect(manager.documents.map(document => document.tabId)).toEqual(['a', 'b'])
    expect(manager.activeTabId).toBe('b')
    expect(third.disposed).toBe(true)
  })

  it('moves documents within the current strip order', () => {
    const manager = new TabbedDocumentManager()
    manager.openDocument({ tabId: 'a', title: 'A', content: new TestDocumentBox() })
    manager.openDocument({ tabId: 'b', title: 'B', content: new TestDocumentBox() })
    manager.openDocument({ tabId: 'c', title: 'C', content: new TestDocumentBox() })

    expect(manager.moveDocument('c', 0)).toBe(true)
    expect(manager.documents.map(document => document.tabId)).toEqual(['c', 'a', 'b'])
  })

  it('drives activation and deactivation from lifecycle-aware content', () => {
    const manager = new TabbedDocumentManager()
    const first = new LifecycleDocumentBox()
    const second = new LifecycleDocumentBox()

    manager.openDocument({ tabId: 'a', title: 'A', content: first })
    manager.openDocument({ tabId: 'b', title: 'B', content: second })

    expect(first.activationCount).toBe(1)
    expect(first.deactivationCount).toBe(1)
    expect(second.activationCount).toBe(1)
    expect(second.deactivationCount).toBe(0)

    expect(manager.activateDocument('a')).toBe(true)
    expect(first.activationCount).toBe(2)
    expect(second.deactivationCount).toBe(1)
  })

  it('falls back to content lifecycle beforeDocumentClose when no explicit beforeClose exists', async () => {
    const manager = new TabbedDocumentManager()
    const document = new LifecycleDocumentBox()

    manager.openDocument({ tabId: 'orders', title: '订单录入', content: document })
    document.allowClose = false

    await expect(manager.closeDocument('orders')).resolves.toBe(false)
    expect(manager.documents).toHaveLength(1)
    expect(document.disposed).toBe(false)

    document.allowClose = true
    await expect(manager.closeDocument('orders')).resolves.toBe(true)
    expect(manager.documents).toHaveLength(0)
    expect(document.disposed).toBe(true)
  })

  it('closes the correct document even if order changes while beforeClose is pending', async () => {
    let resolveClose: ((value: boolean) => void) | undefined
    const manager = new TabbedDocumentManager()
    const first = new TestDocumentBox()
    const second = new TestDocumentBox()
    const third = new TestDocumentBox()

    manager.openDocument({ tabId: 'a', title: 'A', content: first })
    manager.openDocument({
      tabId: 'b',
      title: 'B',
      content: second,
      beforeClose: () => new Promise<boolean>(resolve => {
        resolveClose = resolve
      }),
    })
    manager.openDocument({ tabId: 'c', title: 'C', content: third })

    const closing = manager.closeDocument('b')
    expect(manager.moveDocument('c', 0)).toBe(true)

    resolveClose?.(true)
    await expect(closing).resolves.toBe(true)
    expect(manager.documents.map(document => document.tabId)).toEqual(['c', 'a'])
    expect(second.disposed).toBe(true)
    expect(first.disposed).toBe(false)
    expect(third.disposed).toBe(false)
  })

  it.each(['replace', 'dispose-and-reopen'] as const)('does not close a new same-id document after %s', async replacement => {
    const manager = new TabbedDocumentManager()
    const oldContent = new TestDocumentBox()
    const newContent = new TestDocumentBox()
    let resolveOld!: (allowed: boolean) => void
    let resolveNew!: (allowed: boolean) => void
    const oldGuard = vi.fn(() => new Promise<boolean>(resolve => { resolveOld = resolve }))
    const newGuard = vi.fn(() => new Promise<boolean>(resolve => { resolveNew = resolve }))
    manager.openDocument({ tabId: 'same', title: 'Old', content: oldContent, beforeClose: oldGuard })
    const oldClosing = manager.closeDocument('same')
    await expect(manager.closeDocument('same')).resolves.toBe(false)
    const definition = { tabId: 'same', title: 'New', content: newContent, beforeClose: newGuard }
    if (replacement === 'replace') manager.setDocuments([definition])
    else { manager.dispose(); manager.openDocument(definition) }
    const newClosing = manager.closeDocument('same')
    expect(newGuard).toHaveBeenCalledOnce()
    resolveOld(true)
    await expect(oldClosing).resolves.toBe(false)
    expect(oldContent.disposed).toBe(true)
    expect(newContent.disposed).toBe(false)
    expect(manager.activeDocument?.content).toBe(newContent)
    await expect(manager.closeDocument('same')).resolves.toBe(false)
    expect(newGuard).toHaveBeenCalledOnce()
    resolveNew(true)
    await expect(newClosing).resolves.toBe(true)
    expect(newContent.disposed).toBe(true)
    expect(manager.hasDocument('same')).toBe(false)
    manager.dispose()
  })

  it('attaches document context to content and lets business update document state', async () => {
    const manager = new TabbedDocumentManager()
    const document = new ContextAwareDocumentBox()

    manager.openDocument({ tabId: 'orders', title: '订单录入', content: document })

    expect(document.context?.tabId).toBe('orders')
    expect(document.context?.isActive).toBe(true)
    expect(document.context?.setDirty(true)).toBe(true)
    expect(document.context?.setTooltip('业务侧提示')).toBe(true)
    expect(manager.getDocument('orders')?.dirty).toBe(true)
    expect(manager.getDocument('orders')?.tooltip).toBe('业务侧提示')

    await document.context?.requestClose()
    expect(document.detached).toBe(true)
  })

  it('reports context.isActive as false inside deactivation callbacks', () => {
    const manager = new TabbedDocumentManager()
    const first = new LifecycleContextDocumentBox()
    const second = new TestDocumentBox()

    manager.openDocument({ tabId: 'a', title: 'A', content: first })
    manager.openDocument({ tabId: 'b', title: 'B', content: second })

    expect(first.deactivatedActiveStates).toEqual([false])
  })

  it('uses RenderPage lifecycle callbacks for activation, deactivation, and close guards', async () => {
    const manager = new TabbedDocumentManager()
    let activated = 0
    let deactivated = 0
    let allowClose = false
    const page = new RenderPage({
      child: new TestDocumentBox(),
      onActivated: () => { activated += 1 },
      onDeactivated: () => { deactivated += 1 },
      beforeClose: async () => allowClose,
    })

    manager.openDocument({ tabId: 'page', title: 'Page', content: page })
    manager.openDocument({ tabId: 'other', title: 'Other', content: new TestDocumentBox() })

    expect(activated).toBe(1)
    expect(deactivated).toBe(1)
    await expect(manager.closeDocument('page')).resolves.toBe(false)
    expect(manager.hasDocument('page')).toBe(true)

    allowClose = true
    await expect(manager.closeDocument('page')).resolves.toBe(true)
    expect(manager.hasDocument('page')).toBe(false)
  })

  it('lets RenderPage update document state and request its own close through context', async () => {
    const manager = new TabbedDocumentManager()
    const page = new RenderPage({ child: new TestDocumentBox() })

    manager.openDocument({ tabId: 'page', title: 'Page', content: page })

    expect(page.documentContext?.tabId).toBe('page')
    expect(page.setDirty(true)).toBe(true)
    expect(page.setTitle('Updated Page')).toBe(true)
    expect(manager.getDocument('page')?.dirty).toBe(true)
    expect(manager.getDocument('page')?.title).toBe('Updated Page')

    await expect(page.requestClose()).resolves.toBe(true)
    expect(page.documentContext).toBeUndefined()
    expect(manager.hasDocument('page')).toBe(false)
  })
})

describe('RenderTabbedWorkspace', () => {
  it('syncs tab strip state from the manager and only exposes the active document content', () => {
    const manager = new TabbedDocumentManager()
    const first = new TestDocumentBox()
    const second = new TestDocumentBox()
    const workspace = new RenderTabbedWorkspace({ manager })

    manager.openDocument({
      tabId: 'overview',
      title: '项目概览',
      dirty: true,
      content: first,
    })
    manager.openDocument({
      tabId: 'lab',
      title: '检验结果',
      icon: 'search',
      content: second,
    })

    const contentChildren: RenderObject[] = []
    workspace.visitContentChildren(child => contentChildren.push(child))

    expect(workspace.tabs.tabs).toEqual([
      { key: 'overview', label: '项目概览', closable: true, dirty: true, tooltip: undefined, icon: undefined },
      { key: 'lab', label: '检验结果', closable: true, dirty: false, tooltip: undefined, icon: 'search' },
    ])
    expect(workspace.tabs.activeKey).toBe('lab')
    expect(contentChildren).toEqual([workspace.tabs, manager.getDocument('lab')?.contentHost])
    expect(manager.getDocument('lab')?.content).toBe(second)
  })

  it('routes tab reorder requests back into the manager', () => {
    const manager = new TabbedDocumentManager()
    const workspace = new RenderTabbedWorkspace({ manager })
    manager.openDocument({ tabId: 'a', title: 'A', content: new TestDocumentBox() })
    manager.openDocument({ tabId: 'b', title: 'B', content: new TestDocumentBox() })
    manager.openDocument({ tabId: 'c', title: 'C', content: new TestDocumentBox() })

    workspace.tabs.onTabReorder?.('c', 0)

    expect(manager.documents.map(document => document.tabId)).toEqual(['c', 'a', 'b'])
  })

  it('opens a tab-specific context menu with browser-style close actions', () => {
    const manager = new TabbedDocumentManager()
    const workspace = new RenderTabbedWorkspace({ manager })
    manager.openDocument({ tabId: 'pinned', title: 'Pinned', content: new TestDocumentBox(), closable: false })
    manager.openDocument({ tabId: 'orders', title: 'Orders', content: new TestDocumentBox() })
    manager.openDocument({ tabId: 'labs', title: 'Labs', content: new TestDocumentBox() })

    expect(workspace.tabs.onTabContextMenu?.('pinned', { x: 20, y: 10 })).toBe(true)
    expect(PopupManager.instance.current).toBeInstanceOf(MenuPopup)

    const entries = (workspace as any)._tabContextMenuItems('pinned') as ContextMenuEntry[]
    const items = entries
      .filter((item: ContextMenuItem | { separator: true }): item is ContextMenuItem => !('separator' in item))

    expect(items.map(item => item.key)).toEqual(['close', 'close-others', 'close-right', 'close-all'])
    expect(items.find(item => item.key === 'close')?.disabled).toBe(true)
    expect(items.find(item => item.key === 'close-others')?.disabled).toBe(false)
    expect(items.find(item => item.key === 'close-right')?.disabled).toBe(false)
    expect(items.find(item => item.key === 'close-all')?.disabled).toBe(false)
  })

  it('closes other, right-side, and all closable tabs from the tab context menu actions', async () => {
    const rightManager = new TabbedDocumentManager()
    const rightWorkspace = new RenderTabbedWorkspace({ manager: rightManager })
    rightManager.openDocument({ tabId: 'pinned', title: 'Pinned', content: new TestDocumentBox(), closable: false })
    rightManager.openDocument({ tabId: 'a', title: 'A', content: new TestDocumentBox() })
    rightManager.openDocument({ tabId: 'b', title: 'B', content: new TestDocumentBox() })
    rightManager.openDocument({ tabId: 'c', title: 'C', content: new TestDocumentBox() })

    await (rightWorkspace as any)._handleTabContextMenuAction('a', 'close-right')
    expect(rightManager.documents.map(document => document.tabId)).toEqual(['pinned', 'a'])

    const otherManager = new TabbedDocumentManager()
    const otherWorkspace = new RenderTabbedWorkspace({ manager: otherManager })
    otherManager.openDocument({ tabId: 'pinned', title: 'Pinned', content: new TestDocumentBox(), closable: false })
    otherManager.openDocument({ tabId: 'a', title: 'A', content: new TestDocumentBox() })
    otherManager.openDocument({ tabId: 'b', title: 'B', content: new TestDocumentBox() })

    await (otherWorkspace as any)._handleTabContextMenuAction('a', 'close-others')
    expect(otherManager.documents.map(document => document.tabId)).toEqual(['pinned', 'a'])

    const allManager = new TabbedDocumentManager()
    const allWorkspace = new RenderTabbedWorkspace({ manager: allManager })
    allManager.openDocument({ tabId: 'pinned', title: 'Pinned', content: new TestDocumentBox(), closable: false })
    allManager.openDocument({ tabId: 'a', title: 'A', content: new TestDocumentBox() })
    allManager.openDocument({ tabId: 'b', title: 'B', content: new TestDocumentBox() })

    await (allWorkspace as any)._handleTabContextMenuAction('a', 'close-all')
    expect(allManager.documents.map(document => document.tabId)).toEqual(['pinned'])
  })

  it('retires a context menu when the same tab id is assigned to a different document', () => {
    const manager = new TabbedDocumentManager()
    const workspace = new RenderTabbedWorkspace({ manager })
    manager.openDocument({ tabId: 'a', title: 'Original', content: new TestDocumentBox() })
    workspace.tabs.onTabContextMenu?.('a', { x: 20, y: 10 })
    expect(PopupManager.instance.current).toBeInstanceOf(MenuPopup)
    manager.setDocuments([{ tabId: 'a', title: 'Replacement', content: new TestDocumentBox() }])
    expect(PopupManager.instance.current).toBeNull()
    workspace.dispose()
    manager.dispose()
  })

  it('skips a later document reopened under the same key while a batch close is awaiting confirmation', async () => {
    const manager = new TabbedDocumentManager()
    const workspace = new RenderTabbedWorkspace({ manager })
    let allow!: (allowed: boolean) => void
    const pending = new Promise<boolean>(resolve => { allow = resolve })
    manager.openDocument({ tabId: 'a', title: 'A', content: new TestDocumentBox() })
    manager.openDocument({ tabId: 'b', title: 'B', content: new TestDocumentBox(), beforeClose: () => pending })
    manager.openDocument({ tabId: 'c', title: 'C', content: new TestDocumentBox() })
    const closing = (workspace as any)._handleTabContextMenuAction('a', 'close-right')
    await manager.closeDocument('c')
    const replacement = new TestDocumentBox()
    manager.openDocument({ tabId: 'c', title: 'New C', content: replacement })
    allow(true)
    await closing
    expect(manager.documents.map(document => document.tabId)).toEqual(['a', 'c'])
    expect(replacement.disposed).toBe(false)
    workspace.dispose()
    manager.dispose()
  })

  it('stops batch tab context menu closes when a close guard rejects', async () => {
    const manager = new TabbedDocumentManager()
    const workspace = new RenderTabbedWorkspace({ manager })
    manager.openDocument({ tabId: 'target', title: 'Target', content: new TestDocumentBox() })
    manager.openDocument({ tabId: 'first', title: 'First', content: new TestDocumentBox() })
    manager.openDocument({
      tabId: 'guarded',
      title: 'Guarded',
      content: new TestDocumentBox(),
      beforeClose: () => false,
    })
    manager.openDocument({ tabId: 'after', title: 'After', content: new TestDocumentBox() })

    await (workspace as any)._handleTabContextMenuAction('target', 'close-others')

    expect(manager.documents.map(document => document.tabId)).toEqual(['target', 'guarded', 'after'])
  })

  it('moves the tab underline when an existing document is re-activated through the manager', () => {
    const manager = new TabbedDocumentManager()
    const workspace = new RenderTabbedWorkspace({ manager })

    manager.openDocument({ tabId: 'a', title: '项目文档', content: new TestDocumentBox() })
    manager.openDocument({ tabId: 'b', title: '项目记录', content: new TestDocumentBox() })
    workspace.layout({
      minWidth: 0,
      maxWidth: 600,
      minHeight: 0,
      maxHeight: 320,
    })

    expect(workspace.tabs.activeKey).toBe('b')
    manager.activateDocument('a')

    expect(workspace.tabs.activeKey).toBe('a')
    expect((workspace.tabs as any)._underlineToW).toBeGreaterThan(0)
    expect((workspace.tabs as any)._underlineTo).toBe(deriveTabsStyle(ImGuiDarkTheme).stripStartInset)
  })

  it('cycles documents and closes the active one from workspace shortcuts', async () => {
    const manager = new TabbedDocumentManager()
    const first = new TestDocumentBox()
    const second = new TestDocumentBox()
    const third = new TestDocumentBox()
    const workspace = new RenderTabbedWorkspace({ manager })
    manager.openDocument({ tabId: 'a', title: 'A', content: first })
    manager.openDocument({ tabId: 'b', title: 'B', content: second })
    manager.openDocument({ tabId: 'c', title: 'C', content: third })

    expect(workspace.handleUnhandledKeyDownFromDescendant(
      {} as any,
      { key: 'Tab', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, preventDefault: vi.fn() } as unknown as KeyboardEvent,
    )).toBe(true)
    expect(manager.activeTabId).toBe('a')
    expect(workspace.handleUnhandledKeyDownFromDescendant(
      {} as any,
      { key: 'Tab', ctrlKey: true, metaKey: false, altKey: false, shiftKey: true, preventDefault: vi.fn() } as unknown as KeyboardEvent,
    )).toBe(true)
    expect(manager.activeTabId).toBe('c')
    expect(workspace.handleUnhandledKeyDownFromDescendant(
      {} as any,
      { key: 'w', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, preventDefault: vi.fn() } as unknown as KeyboardEvent,
    )).toBe(true)
    await Promise.resolve()
    expect(manager.documents.map(document => document.tabId)).toEqual(['a', 'b'])
  })

  it('clears focus when switching away from a focused document content', () => {
    const manager = new TabbedDocumentManager()
    const first = new FocusableDocumentBox()
    const second = new TestDocumentBox()
    const workspace = new RenderTabbedWorkspace({ manager })
    manager.openDocument({ tabId: 'a', title: 'A', content: first })
    manager.openDocument({ tabId: 'b', title: 'B', content: second })

    manager.activateDocument('a')
    FocusManager.instance.setFocus(first)
    expect(FocusManager.instance.current).toBe(first)

    manager.activateDocument('b')

    expect(FocusManager.instance.current).toBe(null)
    workspace.dispose()
  })

  it('does not dispose manager-owned content when the workspace itself is disposed', () => {
    const manager = new TabbedDocumentManager()
    const activeContent = new TestDocumentBox()
    const workspace = new RenderTabbedWorkspace({ manager })
    manager.openDocument({ tabId: 'orders', title: '订单录入', content: activeContent })

    workspace.dispose()

    expect(activeContent.disposed).toBe(false)
    expect(manager.documents[0]?.content).toBe(activeContent)
  })

  it('lays out RenderPage document content and does not repeat onLoaded when switching tabs', () => {
    const owner = new PipelineOwner()
    const manager = new TabbedDocumentManager()
    const loaded: string[] = []
    const first = new RenderPage({
      child: new TestDocumentBox(),
      onLoaded: () => loaded.push('first'),
    })
    const second = new RenderPage({
      child: new TestDocumentBox(),
      onLoaded: () => loaded.push('second'),
    })
    const workspace = new RenderTabbedWorkspace({ manager })
    workspace.attach(owner)
    manager.openDocument({ tabId: 'first', title: 'First', content: first })
    workspace.layout({
      minWidth: 0,
      maxWidth: 500,
      minHeight: 0,
      maxHeight: 260,
    })
    manager.openDocument({ tabId: 'second', title: 'Second', content: second })
    workspace.layout({
      minWidth: 0,
      maxWidth: 500,
      minHeight: 0,
      maxHeight: 260,
    })
    manager.activateDocument('first')
    workspace.layout({
      minWidth: 0,
      maxWidth: 500,
      minHeight: 0,
      maxHeight: 260,
    })

    expect(first.size.width).toBe(500)
    expect(first.size.height).toBe(260 - workspace.tabs.size.height)
    expect(loaded).toEqual(['first', 'second'])
  })
})
