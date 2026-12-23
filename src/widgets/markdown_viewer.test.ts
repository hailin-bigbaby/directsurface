// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClipboardController } from '../core/clipboard'
import { FocusManager } from '../core/focus_manager'
import { TextMeasurer } from '../core/text_measurer'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiLightTheme } from '../theme/default_theme'
import { colorToCSS, createTheme, rgba, type ResolvedTheme } from '../theme/theme'
import {
  RenderMarkdownViewer,
  normalizeMarkdownAnchor,
  collectMarkdownDocumentHeadings,
  createMarkdownHeadingSlug,
} from './markdown_viewer'
import { parseMarkdown } from './markdown_parser'

function createPaintContext(theme: ResolvedTheme = ImGuiLightTheme, fillStyles?: string[]): PaintContext {
  let fillStyle = ''
  let strokeStyle = ''
  let font = ''
  let textAlign: CanvasTextAlign = 'left'
  let textBaseline: CanvasTextBaseline = 'alphabetic'
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    drawImage: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(text => ({ width: String(text).length * 8 }) as TextMetrics),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    setLineDash: vi.fn(),
    set fillStyle(value: string) {
      fillStyle = value
      fillStyles?.push(value)
    },
    get fillStyle() { return fillStyle },
    set strokeStyle(value: string) { strokeStyle = value },
    get strokeStyle() { return strokeStyle },
    set font(value: string) { font = value },
    get font() { return font },
    set textAlign(value: CanvasTextAlign) { textAlign = value },
    get textAlign() { return textAlign },
    set textBaseline(value: CanvasTextBaseline) { textBaseline = value },
    get textBaseline() { return textBaseline },
    lineWidth: 1,
    lineCap: 'butt' as CanvasLineCap,
    lineJoin: 'miter' as CanvasLineJoin,
  } as unknown as CanvasRenderingContext2D
  return new PaintContext(ctx, theme)
}

function installMarkdownImageMock(): void {
  class MockImage {
    onload: (() => void) | null = null
    onerror: (() => void) | null = null
    naturalWidth = 320
    naturalHeight = 160
    width = 320
    height = 160
    private _src = ''

    get src(): string {
      return this._src
    }

    set src(value: string) {
      this._src = value
      queueMicrotask(() => this.onload?.())
    }
  }
  vi.stubGlobal('Image', MockImage)
}

interface NestedScrollbarTestLayout {
  key: string
  scrollX: number
  hbarRect?: { x: number; y: number; width: number; height: number }
  scrollbarController: {
    state: { hovered: boolean; dragging: boolean }
  }
}

interface NestedScrollbarTestGeometry {
  thumbRect: { x: number; y: number; width: number; height: number }
  trackTravel: number
}

function nestedScrollbarLayouts(
  viewer: RenderMarkdownViewer,
  kind: 'code' | 'table',
): NestedScrollbarTestLayout[] {
  const blocks = (viewer as unknown as {
    _layoutBlocks: Array<{
      code?: NestedScrollbarTestLayout
      table?: NestedScrollbarTestLayout
    }>
  })._layoutBlocks
  return blocks.flatMap(block => block[kind] ? [block[kind]!] : [])
}

function nestedScrollbarGeometry(
  viewer: RenderMarkdownViewer,
  kind: 'code' | 'table',
  layout: NestedScrollbarTestLayout,
): NestedScrollbarTestGeometry {
  const target = viewer as unknown as {
    _codeScrollbarGeometry(value: NestedScrollbarTestLayout): NestedScrollbarTestGeometry
    _tableScrollbarGeometry(value: NestedScrollbarTestLayout): NestedScrollbarTestGeometry
  }
  return kind === 'code'
    ? target._codeScrollbarGeometry(layout)
    : target._tableScrollbarGeometry(layout)
}

function overflowingMarkdown(kind: 'code' | 'table'): string {
  if (kind === 'code') {
    return [
      '```ts',
      'const value = "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz"',
      '```',
    ].join('\n')
  }
  return [
    '| Alpha column | Beta column | Gamma column | Delta column |',
    '| --- | --- | --- | --- |',
    '| alpha value | beta value | gamma value | delta value |',
  ].join('\n')
}

afterEach(() => {
  ClipboardController.instance.resetWriter()
  FocusManager.disposeInstance()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('RenderMarkdownViewer', () => {
  it('creates stable heading slugs and duplicate ids', () => {
    const doc = parseMarkdown([
      '# Intro',
      '## Intro',
      '## 中文 标题!',
    ].join('\n'))

    expect(createMarkdownHeadingSlug('中文 标题!')).toBe('中文-标题')
    expect(collectMarkdownDocumentHeadings(doc)).toEqual([
      { id: 'intro', title: 'Intro', depth: 1 },
      { id: 'intro-2', title: 'Intro', depth: 2 },
      { id: '中文-标题', title: '中文 标题!', depth: 2 },
    ])
  })

  it('lays out and paints only visible markdown blocks', () => {
    const markdown = Array.from({ length: 80 }, (_, index) => `## Heading ${index}\n\nParagraph ${index}`).join('\n\n')
    const viewer = new RenderMarkdownViewer({ markdown })

    viewer.layout({ minWidth: 0, maxWidth: 480, minHeight: 0, maxHeight: 240 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })

    const state = viewer.debugState()
    expect(state.blockCount).toBe(160)
    expect(state.layoutBlockCount).toBe(160)
    expect(state.paintedBlockCount).toBeGreaterThan(0)
    expect(state.paintedBlockCount).toBeLessThan(40)
    expect(state.contentHeight).toBeGreaterThan(240)
  })

  it('keeps framed appearance by default and removes the outer frame when embedded', () => {
    const framedFillStyles: string[] = []
    const embeddedFillStyles: string[] = []
    const framed = new RenderMarkdownViewer({ markdown: 'Hello' })
    const embedded = new RenderMarkdownViewer({ markdown: 'Hello', appearance: 'embedded' })
    const constraints = { minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 100 }

    framed.layout(constraints, false, { theme: ImGuiLightTheme })
    embedded.layout(constraints, false, { theme: ImGuiLightTheme })
    framed.performPaint(createPaintContext(ImGuiLightTheme, framedFillStyles), { x: 0, y: 0 })
    embedded.performPaint(createPaintContext(ImGuiLightTheme, embeddedFillStyles), { x: 0, y: 0 })

    expect(framedFillStyles).toContain(colorToCSS(ImGuiLightTheme.surfaceContent))
    expect(embeddedFillStyles).not.toContain(colorToCSS(ImGuiLightTheme.surfaceContent))
  })

  it('shrink-wraps embedded content in both axes without filling maximum constraints', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const both = new RenderMarkdownViewer({
      markdown: 'Short text',
      appearance: 'embedded',
      shrinkWrap: 'both',
    })
    const heightOnly = new RenderMarkdownViewer({
      markdown: 'Short text',
      appearance: 'embedded',
      shrinkWrap: 'height',
    })
    const constraints = { minWidth: 0, maxWidth: 560, minHeight: 0, maxHeight: 360 }

    both.layout(constraints, false, { theme: ImGuiLightTheme })
    heightOnly.layout(constraints, false, { theme: ImGuiLightTheme })

    expect(both.size.width).toBeLessThan(160)
    expect(both.size.height).toBeLessThan(80)
    expect(heightOnly.size.width).toBe(560)
    expect(heightOnly.size.height).toBe(both.size.height)
    expect(both.debugState().contentHeight).toBe(both.size.height)
    expect(both.debugState().documentContentHeight).toBe(both.size.height)
  })

  it('includes nested list and blockquote indentation in intrinsic width', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const plain = new RenderMarkdownViewer({
      markdown: 'alpha',
      appearance: 'embedded',
      shrinkWrap: 'both',
    })
    const nested = new RenderMarkdownViewer({
      markdown: '- > alpha',
      appearance: 'embedded',
      shrinkWrap: 'both',
    })
    const constraints = { minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 200 }

    plain.layout(constraints, false, { theme: ImGuiLightTheme })
    nested.layout(constraints, false, { theme: ImGuiLightTheme })

    expect(nested.size.width).toBeGreaterThan(plain.size.width)
  })

  it('does not let a thematic break force a shrink-wrapped viewer to maximum width', () => {
    const viewer = new RenderMarkdownViewer({
      markdown: '---',
      appearance: 'embedded',
      shrinkWrap: 'both',
    })

    viewer.layout({ minWidth: 0, maxWidth: 560, minHeight: 0, maxHeight: 360 }, false, {
      theme: ImGuiLightTheme,
    })

    expect(viewer.size.width).toBeLessThan(80)
  })

  it('publishes link and code targets only from real paint snapshots', () => {
    const viewer = new RenderMarkdownViewer({
      markdown: '[Docs](https://example.com)\n\n```sql\nselect 1\n```',
    })
    viewer.layout({ minWidth: 0, maxWidth: 260, minHeight: 0, maxHeight: 120 }, false, {
      theme: ImGuiLightTheme,
    })

    expect(viewer.debugState().links).toEqual([])
    expect(viewer.debugState().codeBlocks[0]?.blockRect).toEqual({ x: 0, y: 0, width: 0, height: 0 })

    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    const painted = viewer.debugState()
    expect(painted.links).toEqual([
      expect.objectContaining({
        href: 'https://example.com',
        rect: expect.objectContaining({ width: expect.any(Number), height: expect.any(Number) }),
      }),
    ])
    expect(painted.visibleTextLines).toContain('Docs')
    expect(painted.codeBlocks[0]!.blockRect.width).toBeGreaterThan(0)
    expect(painted.codeBlocks[0]!.copyButtonRect).toBeNull()

    viewer.markNeedsLayout()
    viewer.layout({ minWidth: 0, maxWidth: 260, minHeight: 0, maxHeight: 120 }, false, {
      theme: ImGuiLightTheme,
    })
    expect(viewer.debugState().links).toEqual([])
    expect(viewer.debugState().visibleTextLines).toEqual([])
  })

  it('uses an explicit code copy payload while keeping the visible preview', () => {
    const copied: string[] = []
    ClipboardController.instance.setWriter(text => { copied.push(text) })
    const viewer = new RenderMarkdownViewer({
      document: {
        type: 'document',
        flavor: 'gfm',
        references: {},
        blocks: [{
          type: 'codeBlock',
          language: 'sql',
          text: 'CREATE TABLE preview …',
          copyText: 'CREATE TABLE users (id INTEGER PRIMARY KEY);',
        }],
      },
    })
    viewer.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 140 }, false, {
      theme: ImGuiLightTheme,
    })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    const blockRect = viewer.debugState().codeBlocks[0]!.blockRect
    viewer.onPointerMove({
      pointerId: 1,
      position: { x: blockRect.x + 4, y: blockRect.y + 4 },
      type: 'move',
    })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    const copyRect = viewer.debugState().codeBlocks[0]!.copyButtonRect
    expect(copyRect).not.toBeNull()

    viewer.onPointerDown({
      pointerId: 1,
      position: { x: copyRect!.x + copyRect!.width / 2, y: copyRect!.y + copyRect!.height / 2 },
      type: 'down',
      button: 0,
    })

    expect(copied).toEqual(['CREATE TABLE users (id INTEGER PRIMARY KEY);'])
  })

  it('updates parsed document when markdown changes', () => {
    const viewer = new RenderMarkdownViewer({ markdown: '# A' })

    expect(viewer.document.blocks[0]).toMatchObject({ type: 'heading' })

    viewer.markdown = '| A | B |\n| --- | --- |\n| 1 | 2 |'

    expect(viewer.document.blocks[0]).toMatchObject({ type: 'table' })
  })

  it('loads and paints markdown images with resolved resource urls', async () => {
    installMarkdownImageMock()
    const viewer = new RenderMarkdownViewer({
      markdown: 'Before ![Architecture](assets/architecture.png) after',
      resolveImageSrc: src => `/docs/${src}`,
    })

    viewer.layout({ minWidth: 0, maxWidth: 420, minHeight: 0, maxHeight: 180 })
    const loadingPaint = createPaintContext()
    viewer.performPaint(loadingPaint, { x: 0, y: 0 })
    expect(vi.mocked(loadingPaint.ctx.drawImage)).not.toHaveBeenCalled()
    expect(vi.mocked(loadingPaint.ctx.fillText).mock.calls.flat()).toContain('图片加载中')

    await Promise.resolve()
    viewer.layout({ minWidth: 0, maxWidth: 420, minHeight: 0, maxHeight: 180 })
    const loadedPaint = createPaintContext()
    viewer.performPaint(loadedPaint, { x: 0, y: 0 })

    expect(viewer.debugState().imageCount).toBe(1)
    expect(vi.mocked(loadedPaint.ctx.drawImage)).toHaveBeenCalled()
    expect((vi.mocked(loadedPaint.ctx.drawImage).mock.calls[0]?.[0] as { src?: string }).src).toBe('/docs/assets/architecture.png')
    expect(viewer.getPlainText()).toBe('Before Architecture after')
  })

  it('loads multiple markdown images in the same document independently', async () => {
    installMarkdownImageMock()
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '![One](one.png)',
        '',
        '![Two](two.png)',
      ].join('\n'),
      resolveImageSrc: src => `/docs/${src}`,
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 420 })
    await Promise.resolve()
    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 420 })
    const context = createPaintContext()
    viewer.performPaint(context, { x: 0, y: 0 })

    const imageSources = vi.mocked(context.ctx.drawImage).mock.calls
      .map(call => (call[0] as { src?: string }).src)
    expect(imageSources).toEqual(['/docs/one.png', '/docs/two.png'])
  })

  it('dispatches link clicks from markdown images wrapped in links', async () => {
    installMarkdownImageMock()
    const onLinkClick = vi.fn()
    const viewer = new RenderMarkdownViewer({
      markdown: '[![Architecture](assets/architecture.png)](https://example.com/image)',
      resolveImageSrc: src => `/docs/${src}`,
      onLinkClick,
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 180 })
    await Promise.resolve()
    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 180 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 40, y: 40 },
      type: 'down',
      button: 0,
    })

    expect(onLinkClick).toHaveBeenCalledWith({ href: 'https://example.com/image', title: undefined })
  })

  it('dispatches link clicks from painted inline link rects', () => {
    const onLinkClick = vi.fn()
    const viewer = new RenderMarkdownViewer({
      markdown: '[Docs](https://example.com/docs)',
      onLinkClick,
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 120 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 20, y: 24 },
      type: 'down',
      button: 0,
    })

    expect(onLinkClick).toHaveBeenCalledWith({ href: 'https://example.com/docs', title: undefined })
  })

  it('dispatches link clicks from table cells using document coordinates', () => {
    const onLinkClick = vi.fn()
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '| Name |',
        '| --- |',
        '| [Docs](https://example.com/table) |',
      ].join('\n'),
      onLinkClick,
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 140 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 26, y: 58 },
      type: 'down',
      button: 0,
    })

    expect(onLinkClick).toHaveBeenCalledWith({ href: 'https://example.com/table', title: undefined })
  })

  it('supports horizontally scrolling overflowing code blocks', () => {
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '```ts',
        'const value = "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz"',
        '```',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 220, minHeight: 0, maxHeight: 140 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })

    const before = viewer.debugState().codeBlocks[0]
    expect(before?.language).toBe('ts')
    expect(before!.contentWidth).toBeGreaterThan(before!.viewportWidth)

    const handled = viewer.onWheel({
      pointerId: 1,
      position: { x: 24, y: 24 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 60,
      shiftKey: true,
    })

    expect(handled).toBe(true)
    expect(viewer.debugState().codeBlocks[0]?.scrollX).toBeGreaterThan(0)
  })

  it('keeps duplicate code block scrollbars independent across hover, track jumps, drags, and relayout', () => {
    const line = 'const value = "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz"'
    const code = ['```ts', line, '```'].join('\n')
    const viewer = new RenderMarkdownViewer({ markdown: `${code}\n\n${code}` })
    const constraints = { minWidth: 0, maxWidth: 180, minHeight: 0, maxHeight: 220 }

    viewer.layout(constraints)
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })

    const [first, second] = nestedScrollbarLayouts(viewer, 'code')
    expect(first).toBeDefined()
    expect(second).toBeDefined()
    expect(first!.key).not.toBe(second!.key)
    expect(first!.scrollbarController).not.toBe(second!.scrollbarController)

    const firstTrack = first!.hbarRect!
    viewer.onPointerMove({
      pointerId: 1,
      position: { x: firstTrack.x + firstTrack.width / 2, y: firstTrack.y + firstTrack.height / 2 },
      type: 'move',
    })
    expect(first!.scrollbarController.state.hovered).toBe(true)
    expect(second!.scrollbarController.state.hovered).toBe(false)

    viewer.onPointerDown({
      pointerId: 1,
      position: { x: firstTrack.x + firstTrack.width - 1, y: firstTrack.y + firstTrack.height / 2 },
      type: 'down',
      button: 0,
    })
    const firstScrollAfterTrackJump = first!.scrollX
    expect(firstScrollAfterTrackJump).toBeGreaterThan(0)
    expect(second!.scrollX).toBe(0)
    expect(first!.scrollbarController.state.dragging).toBe(false)

    const secondGeometry = nestedScrollbarGeometry(viewer, 'code', second!)
    const secondThumb = secondGeometry.thumbRect
    const secondStart = {
      x: secondThumb.x + secondThumb.width / 2,
      y: secondThumb.y + secondThumb.height / 2,
    }
    viewer.onPointerDown({
      pointerId: 2,
      position: secondStart,
      type: 'down',
      button: 0,
      setPointerCapture: vi.fn(),
    })
    expect(second!.scrollbarController.state.dragging).toBe(true)
    expect(first!.scrollbarController.state.dragging).toBe(false)
    viewer.onPointerMove({
      pointerId: 2,
      position: { x: secondStart.x + secondGeometry.trackTravel / 2, y: secondStart.y },
      type: 'move',
      stopPropagation: vi.fn(),
    })
    viewer.onPointerUp({
      pointerId: 2,
      position: { x: secondStart.x + secondGeometry.trackTravel / 2, y: secondStart.y },
      type: 'up',
      button: 0,
      releasePointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })
    const secondScrollAfterDrag = second!.scrollX
    expect(secondScrollAfterDrag).toBeGreaterThan(0)
    expect(first!.scrollX).toBe(firstScrollAfterTrackJump)

    const firstController = first!.scrollbarController
    const secondController = second!.scrollbarController
    viewer.markNeedsLayout()
    viewer.layout(constraints)
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    const [relaidFirst, relaidSecond] = nestedScrollbarLayouts(viewer, 'code')
    expect(relaidFirst!.scrollbarController).toBe(firstController)
    expect(relaidSecond!.scrollbarController).toBe(secondController)
    expect(relaidFirst!.scrollX).toBe(firstScrollAfterTrackJump)
    expect(relaidSecond!.scrollX).toBe(secondScrollAfterDrag)

    viewer.dispose()
    expect(firstController.state).toMatchObject({ hovered: false, dragging: false })
    expect(secondController.state).toMatchObject({ hovered: false, dragging: false })
  })

  it.each(['code', 'table'] as const)(
    'continues a %s scrollbar thumb drag against the current layout after relayout',
    kind => {
      vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
      const viewer = new RenderMarkdownViewer({ markdown: overflowingMarkdown(kind) })
      const initialConstraints = { minWidth: 0, maxWidth: 180, minHeight: 0, maxHeight: 180 }

      viewer.layout(initialConstraints)
      viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
      const originalLayout = nestedScrollbarLayouts(viewer, kind)[0]!
      const originalGeometry = nestedScrollbarGeometry(viewer, kind, originalLayout)
      const start = {
        x: originalGeometry.thumbRect.x + originalGeometry.thumbRect.width / 2,
        y: originalGeometry.thumbRect.y + originalGeometry.thumbRect.height / 2,
      }
      const releasePointerCapture = vi.fn()

      viewer.onPointerDown({
        pointerId: 7,
        position: start,
        type: 'down',
        button: 0,
        setPointerCapture: vi.fn(),
        releasePointerCapture,
      })
      expect(originalLayout.scrollbarController.state.dragging).toBe(true)

      viewer.markNeedsLayout()
      viewer.layout({ ...initialConstraints, maxWidth: 140 })
      const currentLayout = nestedScrollbarLayouts(viewer, kind)[0]!
      const currentGeometry = nestedScrollbarGeometry(viewer, kind, currentLayout)
      expect(currentLayout).not.toBe(originalLayout)
      expect(currentLayout.scrollbarController).toBe(originalLayout.scrollbarController)

      viewer.onPointerMove({
        pointerId: 7,
        position: { x: start.x + currentGeometry.trackTravel / 2, y: start.y },
        type: 'move',
        stopPropagation: vi.fn(),
      })

      expect(currentLayout.scrollX).toBeGreaterThan(0)
      expect(originalLayout.scrollX).toBe(0)

      viewer.onPointerUp({
        pointerId: 7,
        position: { x: start.x + currentGeometry.trackTravel / 2, y: start.y },
        type: 'up',
        stopPropagation: vi.fn(),
      })
      expect(currentLayout.scrollbarController.state.dragging).toBe(false)
      expect(releasePointerCapture).toHaveBeenCalledOnce()
    },
  )

  it.each(['code', 'table'] as const)(
    'ends a %s scrollbar drag when relayout removes its overflow',
    kind => {
      vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
      const viewer = new RenderMarkdownViewer({ markdown: overflowingMarkdown(kind) })
      viewer.layout({ minWidth: 0, maxWidth: 180, minHeight: 0, maxHeight: 180 })
      const layout = nestedScrollbarLayouts(viewer, kind)[0]!
      const geometry = nestedScrollbarGeometry(viewer, kind, layout)
      const releasePointerCapture = vi.fn()

      viewer.onPointerDown({
        pointerId: 8,
        position: {
          x: geometry.thumbRect.x + geometry.thumbRect.width / 2,
          y: geometry.thumbRect.y + geometry.thumbRect.height / 2,
        },
        type: 'down',
        button: 0,
        setPointerCapture: vi.fn(),
        releasePointerCapture,
      })
      expect(layout.scrollbarController.state.dragging).toBe(true)

      viewer.markNeedsLayout()
      viewer.layout({ minWidth: 0, maxWidth: 1200, minHeight: 0, maxHeight: 180 })

      expect(layout.scrollbarController.state.dragging).toBe(false)
      expect(releasePointerCapture).toHaveBeenCalledOnce()
    },
  )

  it.each(['code', 'table'] as const)(
    'releases a captured %s scrollbar drag when its block disappears',
    kind => {
      vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
      const viewer = new RenderMarkdownViewer({ markdown: overflowingMarkdown(kind) })
      viewer.layout({ minWidth: 0, maxWidth: 180, minHeight: 0, maxHeight: 180 })
      const layout = nestedScrollbarLayouts(viewer, kind)[0]!
      const geometry = nestedScrollbarGeometry(viewer, kind, layout)
      const releasePointerCapture = vi.fn()

      viewer.onPointerDown({
        pointerId: 9,
        position: {
          x: geometry.thumbRect.x + geometry.thumbRect.width / 2,
          y: geometry.thumbRect.y + geometry.thumbRect.height / 2,
        },
        type: 'down',
        button: 0,
        setPointerCapture: vi.fn(),
        releasePointerCapture,
      })

      viewer.markdown = 'replacement paragraph'

      expect(layout.scrollbarController.state.dragging).toBe(false)
      expect(releasePointerCapture).toHaveBeenCalledOnce()
    },
  )

  it.each(['code', 'table'] as const)(
    'cancels and releases a captured %s scrollbar drag once',
    kind => {
      vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
      const viewer = new RenderMarkdownViewer({ markdown: overflowingMarkdown(kind) })
      viewer.layout({ minWidth: 0, maxWidth: 180, minHeight: 0, maxHeight: 180 })
      const layout = nestedScrollbarLayouts(viewer, kind)[0]!
      const geometry = nestedScrollbarGeometry(viewer, kind, layout)
      const releasePointerCapture = vi.fn()

      viewer.onPointerDown({
        pointerId: 10,
        position: {
          x: geometry.thumbRect.x + geometry.thumbRect.width / 2,
          y: geometry.thumbRect.y + geometry.thumbRect.height / 2,
        },
        type: 'down',
        button: 0,
        setPointerCapture: vi.fn(),
        releasePointerCapture,
      })
      viewer.onPointerCancel({
        pointerId: 10,
        position: { x: 0, y: 0 },
        type: 'cancel',
        releasePointerCapture: vi.fn(),
        stopPropagation: vi.fn(),
      })

      expect(layout.scrollbarController.state.dragging).toBe(false)
      expect(releasePointerCapture).toHaveBeenCalledOnce()
    },
  )

  it('copies a hovered code block from its copy button', () => {
    const copied: string[] = []
    ClipboardController.instance.setWriter(text => { copied.push(text) })
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '```json',
        '{"ok": true}',
        '```',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 260, minHeight: 0, maxHeight: 140 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onPointerMove({
      pointerId: 1,
      position: { x: 194, y: 26 },
      type: 'move',
    })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 194, y: 26 },
      type: 'down',
      button: 0,
    })

    expect(copied).toEqual(['{"ok": true}'])
  })

  it('maps global pointer coordinates to markdown document coordinates when offset', () => {
    const copied: string[] = []
    const onLinkClick = vi.fn()
    ClipboardController.instance.setWriter(text => { copied.push(text) })
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '[Docs](https://example.com/docs)',
        '',
        '```ts',
        'const value = "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz"',
        '```',
      ].join('\n'),
      onLinkClick,
    })
    viewer.offset = { x: 80, y: 40 }

    viewer.layout({ minWidth: 0, maxWidth: 260, minHeight: 0, maxHeight: 160 })
    viewer.performPaint(createPaintContext(), viewer.globalOffset)

    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 100, y: 64 },
      type: 'down',
      button: 0,
    })
    expect(onLinkClick).toHaveBeenCalledWith({ href: 'https://example.com/docs', title: undefined })

    const handled = viewer.onWheel({
      pointerId: 1,
      position: { x: 104, y: 104 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 60,
      shiftKey: true,
    })
    expect(handled).toBe(true)
    expect(viewer.debugState().codeBlocks[0]?.scrollX).toBeGreaterThan(0)

    viewer.onPointerMove({
      pointerId: 1,
      position: { x: 274, y: 106 },
      type: 'move',
    })
    viewer.performPaint(createPaintContext(), viewer.globalOffset)
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 274, y: 106 },
      type: 'down',
      button: 0,
    })

    expect(copied).toEqual(['const value = "abcdefghijklmnopqrstuvwxyzabcdefghijklmnopqrstuvwxyz"'])
  })

  it('focuses on pointer down and exposes readable plain text for copy', async () => {
    const copied: string[] = []
    ClipboardController.instance.setWriter(text => { copied.push(text) })
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '# Copy',
        '',
        'A **strong** [link](https://example.com).',
        '',
        '- [x] done',
        '',
        '| Name | Value |',
        '| --- | --- |',
        '| A | 1 |',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 180 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 20, y: 24 },
      type: 'down',
      button: 0,
    })

    expect(viewer.isFocused).toBe(true)
    expect(FocusManager.instance.current).toBe(viewer)
    expect(viewer.getPlainText()).toBe([
      'Copy',
      '',
      'A strong link.',
      '',
      '- [x] done',
      '',
      'Name\tValue',
      'A\t1',
    ].join('\n'))

    expect(FocusManager.instance.handleKeyDownEvent(new KeyboardEvent('keydown', { key: 'c', metaKey: true }))).toBe(true)
    await Promise.resolve()
    expect(copied).toEqual([viewer.getPlainText()])
  })

  it('leaves focus order and clears transient interaction when hidden', () => {
    const viewer = new RenderMarkdownViewer({
      markdown: 'alpha beta\n\n```ts\nconst value = 1\n```',
    })
    viewer.layout({ minWidth: 0, maxWidth: 220, minHeight: 0, maxHeight: 120 }, false, { theme: ImGuiLightTheme })
    FocusManager.instance.setFocus(viewer)
    viewer.onPointerMove({
      pointerId: 1,
      position: { x: 12, y: 12 },
      type: 'move',
    })

    viewer.visible = false

    expect(viewer.isFocused).toBe(false)
    expect(FocusManager.instance.current).toBeNull()
    expect(FocusManager.instance.scopeStack[0]!.focusables).not.toContain(viewer)

    viewer.visible = true

    expect(FocusManager.instance.scopeStack[0]!.focusables).toContain(viewer)
  })

  it('copies only the dragged code block selection when selected', async () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const copied: string[] = []
    ClipboardController.instance.setWriter(text => { copied.push(text) })
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '```ts',
        'alpha beta',
        'second line',
        'third line',
        '```',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 180 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 72, y: 33 },
      type: 'down',
      button: 0,
      setPointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })
    viewer.onPointerMove({
      pointerId: 1,
      position: { x: 72, y: 53 },
      type: 'move',
      stopPropagation: vi.fn(),
    })
    viewer.onPointerUp({
      pointerId: 1,
      position: { x: 72, y: 53 },
      type: 'up',
      releasePointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })

    expect(viewer.getCopyText()).toBe('beta\nsecond')
    expect(FocusManager.instance.handleKeyDownEvent(new KeyboardEvent('keydown', { key: 'c', ctrlKey: true }))).toBe(true)
    await Promise.resolve()
    expect(copied).toEqual(['beta\nsecond'])
  })

  it('normalizes reverse dragged code block selections', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '```ts',
        'alpha beta',
        'second line',
        '```',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 180 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 72, y: 53 },
      type: 'down',
      button: 0,
      setPointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })
    viewer.onPointerMove({
      pointerId: 1,
      position: { x: 72, y: 33 },
      type: 'move',
      stopPropagation: vi.fn(),
    })
    viewer.onPointerUp({
      pointerId: 1,
      position: { x: 72, y: 33 },
      type: 'up',
      releasePointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })

    expect(viewer.getCopyText()).toBe('beta\nsecond')
  })

  it('copies dragged paragraph text across markdown blocks', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const viewer = new RenderMarkdownViewer({
      markdown: [
        'alpha beta',
        '',
        'second line',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 180 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 62, y: 24 },
      type: 'down',
      button: 0,
      setPointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })
    viewer.onPointerMove({
      pointerId: 1,
      position: { x: 62, y: 54 },
      type: 'move',
      stopPropagation: vi.fn(),
    })
    viewer.onPointerUp({
      pointerId: 1,
      position: { x: 62, y: 54 },
      type: 'up',
      releasePointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })

    expect(viewer.getCopyText()).toBe('beta\nsecond')
  })

  it('includes table cell text in dragged selections', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '| Name | Value |',
        '| --- | --- |',
        '| A | 1 |',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 180 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 21, y: 55 },
      type: 'down',
      button: 0,
      setPointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })
    viewer.onPointerMove({
      pointerId: 1,
      position: { x: 196, y: 55 },
      type: 'move',
      stopPropagation: vi.fn(),
    })
    viewer.onPointerUp({
      pointerId: 1,
      position: { x: 196, y: 55 },
      type: 'up',
      releasePointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })

    expect(viewer.getCopyText()).toBe('A\t1')
  })

  it('selects partial text inside a table cell from any character', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '| Name | Value |',
        '| --- | --- |',
        '| Alpha | Beta |',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 180 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 37, y: 55 },
      type: 'down',
      button: 0,
      setPointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })
    viewer.onPointerMove({
      pointerId: 1,
      position: { x: 62, y: 55 },
      type: 'move',
      stopPropagation: vi.fn(),
    })
    viewer.onPointerUp({
      pointerId: 1,
      position: { x: 62, y: 55 },
      type: 'up',
      releasePointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })

    expect(viewer.getCopyText()).toBe('pha')
    const context = createPaintContext()
    viewer.performPaint(context, { x: 0, y: 0 })
    const roundRects = vi.mocked(context.ctx.roundRect).mock.calls
    expect(roundRects.some(([x, y, w, h]) =>
      typeof x === 'number' &&
      typeof y === 'number' &&
      typeof w === 'number' &&
      typeof h === 'number' &&
      x >= 36 &&
      x <= 38 &&
      y >= 50 &&
      y <= 60 &&
      w >= 23 &&
      w <= 25 &&
      h > 10,
    )).toBe(true)
  })

  it('sizes markdown table columns from content instead of equal widths', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '| A | Long description |',
        '| --- | --- |',
        '| x | alpha beta gamma |',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 180 })

    const table = viewer.debugState().tables[0]
    expect(table).toBeDefined()
    expect(table!.columns[1]).toBeGreaterThan(table!.columns[0]!)
    expect(table!.contentWidth).toBeCloseTo(table!.viewportWidth, 5)
  })

  it('supports horizontal scrolling for wide markdown tables', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '| A | B | C | D | E |',
        '| --- | --- | --- | --- | --- |',
        '| one | two | three | four | five |',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 170, minHeight: 0, maxHeight: 180 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    const before = viewer.debugState().tables[0]
    expect(before!.contentWidth).toBeGreaterThan(before!.viewportWidth)

    expect(viewer.onWheel({
      pointerId: 1,
      position: { x: 60, y: 55 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 80,
      shiftKey: true,
    })).toBe(true)

    expect(viewer.debugState().tables[0]?.scrollX).toBeGreaterThan(0)
  })

  it('keeps duplicate table scrollbars independent for hover and pointer interaction', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const table = [
      '| A | B | C | D | E |',
      '| --- | --- | --- | --- | --- |',
      '| one | two | three | four | five |',
    ].join('\n')
    const viewer = new RenderMarkdownViewer({ markdown: `${table}\n\n${table}` })

    viewer.layout({ minWidth: 0, maxWidth: 170, minHeight: 0, maxHeight: 260 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })

    const [first, second] = nestedScrollbarLayouts(viewer, 'table')
    expect(first!.key).not.toBe(second!.key)
    expect(first!.scrollbarController).not.toBe(second!.scrollbarController)

    const firstTrack = first!.hbarRect!
    viewer.onPointerMove({
      pointerId: 1,
      position: { x: firstTrack.x + firstTrack.width / 2, y: firstTrack.y + firstTrack.height / 2 },
      type: 'move',
    })
    expect(first!.scrollbarController.state.hovered).toBe(true)
    expect(second!.scrollbarController.state.hovered).toBe(false)

    viewer.onPointerDown({
      pointerId: 1,
      position: { x: firstTrack.x + firstTrack.width - 1, y: firstTrack.y + firstTrack.height / 2 },
      type: 'down',
      button: 0,
    })
    const firstScrollAfterTrackJump = first!.scrollX
    expect(firstScrollAfterTrackJump).toBeGreaterThan(0)
    expect(second!.scrollX).toBe(0)

    const secondGeometry = nestedScrollbarGeometry(viewer, 'table', second!)
    const secondThumb = secondGeometry.thumbRect
    const secondStart = {
      x: secondThumb.x + secondThumb.width / 2,
      y: secondThumb.y + secondThumb.height / 2,
    }
    viewer.onPointerDown({
      pointerId: 2,
      position: secondStart,
      type: 'down',
      button: 0,
      setPointerCapture: vi.fn(),
    })
    viewer.onPointerMove({
      pointerId: 2,
      position: { x: secondStart.x + secondGeometry.trackTravel / 2, y: secondStart.y },
      type: 'move',
      stopPropagation: vi.fn(),
    })
    viewer.onPointerUp({
      pointerId: 2,
      position: { x: secondStart.x + secondGeometry.trackTravel / 2, y: secondStart.y },
      type: 'up',
      button: 0,
      releasePointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })
    expect(second!.scrollX).toBeGreaterThan(0)
    expect(first!.scrollX).toBe(firstScrollAfterTrackJump)
  })

  it('dispatches table cell link clicks after horizontal scrolling', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const onLinkClick = vi.fn()
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '| A | B | C | D | E |',
        '| --- | --- | --- | --- | --- |',
        '| one | two | three | four | [Open](https://example.com/table) |',
      ].join('\n'),
      onLinkClick,
    })

    viewer.layout({ minWidth: 0, maxWidth: 170, minHeight: 0, maxHeight: 180 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onWheel({
      pointerId: 1,
      position: { x: 60, y: 55 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 200,
      shiftKey: true,
    })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 125, y: 55 },
      type: 'down',
      button: 0,
      stopPropagation: vi.fn(),
    })

    expect(onLinkClick).toHaveBeenCalledWith({ href: 'https://example.com/table', title: undefined })
  })

  it('reports the active heading when scrolling the viewport', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const onViewportChange = vi.fn()
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '# First',
        '',
        'alpha',
        '',
        '## Second',
        '',
        'beta',
      ].join('\n'),
      onViewportChange,
    })

    viewer.layout({ minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 56 })

    expect(viewer.getActiveHeading()?.title).toBe('First')
    expect(viewer.scrollToHeading('second')).toBe(true)
    expect(viewer.getActiveHeading()?.title).toBe('Second')
    expect(onViewportChange).toHaveBeenLastCalledWith(expect.objectContaining({
      activeHeading: expect.objectContaining({ title: 'Second' }),
    }))
  })

  it('does not emit viewport changes while resolving a pending anchor during layout', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const onViewportChange = vi.fn()
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '# First',
        '',
        'alpha',
        '',
        '## Second',
        '',
        'beta',
      ].join('\n'),
      onViewportChange,
    })

    expect(viewer.scrollToHeading('second')).toBe(false)
    viewer.layout({ minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 56 })

    expect(viewer.getActiveHeading()?.title).toBe('Second')
    expect(onViewportChange).not.toHaveBeenCalled()
  })

  it('does not use stale table link hit rects after horizontal scrolling', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const onLinkClick = vi.fn()
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '| A | B | C | D | E |',
        '| --- | --- | --- | --- | --- |',
        '| [Open](https://example.com/old) | two | three | four | five |',
      ].join('\n'),
      onLinkClick,
    })

    viewer.layout({ minWidth: 0, maxWidth: 170, minHeight: 0, maxHeight: 180 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onWheel({
      pointerId: 1,
      position: { x: 60, y: 55 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 200,
      shiftKey: true,
    })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 35, y: 55 },
      type: 'down',
      button: 0,
      stopPropagation: vi.fn(),
      setPointerCapture: vi.fn(),
    })

    expect(onLinkClick).not.toHaveBeenCalled()
  })

  it('keeps joined emoji intact in narrow inline runs and combining marks in copied words', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(text).length * 8)
    const cluster = '👩‍💻'
    const viewer = new RenderMarkdownViewer({ markdown: 'A' + cluster.repeat(3) + 'B', appearance: 'embedded' })
    viewer.layout({ minWidth: 48, maxWidth: 48, minHeight: 280, maxHeight: 280 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    const lines = viewer.debugState().visibleTextLines
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join('')).toBe('A' + cluster.repeat(3) + 'B')
    for (const line of lines) expect(line.replaceAll(cluster, '')).toMatch(/^[AB]*$/)
    viewer.dispose()

    const word = new RenderMarkdownViewer({ markdown: 'e\u0301clair beta' })
    word.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 120 })
    word.onPointerDown({ pointerId: 1, type: 'down', position: { x: 32, y: 24 }, button: 0, clickCount: 2 })
    expect(word.getCopyText()).toBe('e\u0301clair')
    word.dispose()
  })

  it('selects a word on double click and a paragraph on triple click', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const viewer = new RenderMarkdownViewer({
      markdown: 'alpha beta',
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 120 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 62, y: 24 },
      type: 'down',
      button: 0,
      clickCount: 2,
      stopPropagation: vi.fn(),
    })

    expect(viewer.getCopyText()).toBe('beta')

    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 62, y: 24 },
      type: 'down',
      button: 0,
      clickCount: 3,
      stopPropagation: vi.fn(),
    })

    expect(viewer.getCopyText()).toBe('alpha beta')
  })

  it('copies dragged code text after horizontal scrolling', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => Array.from(String(text)).length * 8)
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '```txt',
        'abcdefghijklmnopqrstuvwxyz',
        '```',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 120, minHeight: 0, maxHeight: 120 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    expect(viewer.onWheel({
      pointerId: 1,
      position: { x: 30, y: 32 },
      type: 'wheel',
      deltaX: 0,
      deltaY: 40,
      shiftKey: true,
    })).toBe(true)
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 24, y: 32 },
      type: 'down',
      button: 0,
      setPointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })
    viewer.onPointerMove({
      pointerId: 1,
      position: { x: 48, y: 32 },
      type: 'move',
      stopPropagation: vi.fn(),
    })
    viewer.onPointerUp({
      pointerId: 1,
      position: { x: 48, y: 32 },
      type: 'up',
      releasePointerCapture: vi.fn(),
      stopPropagation: vi.fn(),
    })

    expect(viewer.getCopyText()).toBe('fgh')
  })

  it('exposes heading layout and scrolls to anchors', () => {
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '# Start',
        '',
        'See [target](#target-heading).',
        '',
        ...Array.from({ length: 12 }, (_, index) => `Paragraph ${index}`),
        '',
        '## Target Heading',
      ].join('\n\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 90 })

    const outline = viewer.getHeadingOutline()
    expect(outline.map(item => item.id)).toEqual(['start', 'target-heading'])
    expect(outline[1]!.y).toBeGreaterThan(outline[0]!.y)

    expect(viewer.scrollToAnchor('#target-heading')).toBe(true)
    expect(viewer.scrollY).toBeGreaterThan(0)
  })

  it('handles local anchor links inside the viewer', () => {
    const onLinkClick = vi.fn()
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '[jump](#target)',
        '',
        ...Array.from({ length: 10 }, (_, index) => `Paragraph ${index}`),
        '',
        '## Target',
      ].join('\n\n'),
      onLinkClick,
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 90 })
    viewer.performPaint(createPaintContext(), { x: 0, y: 0 })
    viewer.onPointerDown({
      pointerId: 1,
      position: { x: 20, y: 24 },
      type: 'down',
      button: 0,
    })

    expect(viewer.scrollY).toBeGreaterThan(0)
    expect(onLinkClick).not.toHaveBeenCalled()
  })

  it('searches laid out text, tables and code blocks and scrolls to a match', () => {
    const viewer = new RenderMarkdownViewer({
      markdown: [
        '# Search',
        '',
        'Paragraph target value.',
        '',
        '| Name |',
        '| --- |',
        '| table target |',
        '',
        '```ts',
        'const target = true',
        '```',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 80 })
    viewer.searchQuery = 'target'

    const results = viewer.getSearchResults()
    expect(results).toHaveLength(3)
    expect(results.map(result => result.text)).toEqual(['target', 'target', 'target'])
    expect(viewer.debugState().searchResultCount).toBe(3)

    expect(viewer.scrollToSearchResult(2)).toBe(true)
    expect(viewer.activeSearchResultId).toBe(results[2]!.id)
    expect(viewer.debugState().activeSearchResultId).toBe(results[2]!.id)
    expect(viewer.scrollY).toBeGreaterThan(0)
    const visibleScrollY = viewer.scrollY
    expect(viewer.scrollToSearchResult(2)).toBe(true)
    expect(viewer.scrollY).toBe(visibleScrollY)

    viewer.searchQuery = 'missing'
    expect(viewer.activeSearchResultId).toBe('')
  })

  it('paints search highlights from editor theme tokens', () => {
    const theme = createTheme(ImGuiLightTheme, {
      editor: {
        searchMatchBg: rgba(1, 2, 3, 0.4),
        searchActiveMatchBg: rgba(4, 5, 6, 0.7),
      },
    })
    const viewer = new RenderMarkdownViewer({ markdown: 'target and target' })
    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 80 }, false, { theme })
    viewer.searchQuery = 'target'
    viewer.scrollToSearchResult(0)
    const fillStyles: string[] = []

    viewer.performPaint(createPaintContext(theme, fillStyles), { x: 0, y: 0 })

    expect(fillStyles).toContain(colorToCSS(theme.editor!.searchMatchBg))
    expect(fillStyles).toContain(colorToCSS(theme.editor!.searchActiveMatchBg))
  })

  it('does not scroll when navigating to an already visible search match', () => {
    const viewer = new RenderMarkdownViewer({
      markdown: [
        'target first',
        '',
        'target second',
        '',
        ...Array.from({ length: 20 }, (_, index) => `Paragraph ${index}`),
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 100 })
    viewer.searchQuery = 'target'

    const results = viewer.getSearchResults()
    expect(results).toHaveLength(2)
    expect(viewer.scrollY).toBe(0)

    expect(viewer.scrollToSearchResult(1)).toBe(true)
    expect(viewer.activeSearchResultId).toBe(results[1]!.id)
    expect(viewer.scrollY).toBe(0)
  })

  it('preserves scroll when markdown content is replaced', () => {
    const viewer = new RenderMarkdownViewer({
      markdown: [
        'target first',
        '',
        ...Array.from({ length: 20 }, (_, index) => `Paragraph ${index}`),
        '',
        'target second',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 100 })
    viewer.searchQuery = 'target'
    expect(viewer.scrollToSearchResult(1)).toBe(true)
    expect(viewer.scrollY).toBeGreaterThan(0)
    expect(viewer.activeSearchResultId).not.toBe('')
    const scrollY = viewer.scrollY

    viewer.markdown = [
      'target first updated',
      '',
      ...Array.from({ length: 20 }, (_, index) => `Paragraph ${index}`),
      '',
      'target second',
    ].join('\n')
    expect(viewer.scrollY).toBe(scrollY)
    expect(viewer.activeSearchResultId).toBe('')
  })

  it('does not let measure layout clamp the real scroll state', () => {
    const viewer = new RenderMarkdownViewer({
      markdown: Array.from({ length: 40 }, (_, index) => `Paragraph ${index}`).join('\n\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 100 })
    viewer.onWheel({ pointerId: 0, position: { x: 20, y: 20 }, type: 'wheel', deltaX: 0, deltaY: 120 })
    const before = viewer.scrollY

    viewer.measure({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 1000 }, { theme: ImGuiLightTheme })

    expect(before).toBeGreaterThan(0)
    expect(viewer.scrollY).toBe(before)
  })

  it('scrolls to top through an explicit api', () => {
    const viewer = new RenderMarkdownViewer({
      markdown: [
        'target first',
        '',
        ...Array.from({ length: 20 }, (_, index) => `Paragraph ${index}`),
        '',
        'target second',
      ].join('\n'),
    })

    viewer.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: 100 })
    viewer.searchQuery = 'target'
    expect(viewer.scrollToSearchResult(1)).toBe(true)
    expect(viewer.scrollY).toBeGreaterThan(0)

    viewer.scrollToTop()
    expect(viewer.scrollY).toBe(0)
  })
})

it('decodes a URL fragment exactly once, preserving malformed escape sequences', () => {
  expect(normalizeMarkdownAnchor(' #'+encodeURIComponent('\u4e2d\u6587')+' ')).toBe('\u4e2d\u6587')
  expect(normalizeMarkdownAnchor('#%zz')).toBe('%zz')
  expect(normalizeMarkdownAnchor('#%2574arget')).toBe('%74arget')
  const viewer = new RenderMarkdownViewer({ markdown: '# Target' })
  viewer.layout({ minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 56 })
  expect(viewer.scrollToAnchor('#%2574arget')).toBe(false)
  expect(viewer.scrollToAnchor('#%74arget')).toBe(true)
  viewer.dispose()
})
