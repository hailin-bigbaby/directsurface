import { PipelineOwner } from '../core/render_object'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { RenderBreadcrumb } from './breadcrumb'

function createPaintContext(): {
  context: PaintContext
  fillText: ReturnType<typeof vi.fn>
  stroke: ReturnType<typeof vi.fn>
  calls: string[]
} {
  const calls: string[] = []
  const fillText = vi.fn()
  const stroke = vi.fn()
  const ctx = {
    save: vi.fn(() => calls.push('save')),
    restore: vi.fn(() => calls.push('restore')),
    beginPath: vi.fn(() => calls.push('beginPath')),
    roundRect: vi.fn(),
    rect: vi.fn(() => calls.push('rect')),
    clip: vi.fn(() => calls.push('clip')),
    fill: vi.fn(),
    stroke,
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn((text: string, x: number, y: number) => {
      calls.push(`fillText:${text}`)
      fillText(text, x, y)
    }),
    measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
    strokeStyle: '',
    fillStyle: '',
    font: '',
    lineWidth: 1,
    lineCap: 'round' as CanvasLineCap,
    lineJoin: 'round' as CanvasLineJoin,
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'middle' as CanvasTextBaseline,
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
  } as unknown as CanvasRenderingContext2D
  return { context: new PaintContext(ctx, ImGuiDarkTheme), fillText, stroke, calls }
}

afterEach(() => {
  FocusManager.disposeInstance()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('RenderBreadcrumb', () => {
  it('navigates at the painted start of a locally themed second label', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const onNavigate = vi.fn()
    const breadcrumb = new RenderBreadcrumb({
      items: ['DirectSurface UI', 'Demo', 'Current'].map(label => ({ key: label, label })),
      onNavigate,
    })
    breadcrumb.attach(new PipelineOwner({}, ImGuiDarkTheme))
    breadcrumb.offset = { x: 31, y: 25 }
    const theme = { ...ImGuiDarkTheme, fontSize: 11 }
    breadcrumb.layout({ minWidth: 0, maxWidth: 520, minHeight: 0, maxHeight: 60 }, false, { theme })
    const { context, fillText } = createPaintContext()
    breadcrumb.paint(context.setTheme(theme), breadcrumb.globalOffset)
    const [, x, y] = fillText.mock.calls.find(([label]) => label === 'Demo')!
    breadcrumb.onPointerDown({ pointerId: 1, type: 'down', position: { x: x + 2, y } })
    expect(onNavigate).toHaveBeenCalledWith(breadcrumb.items[1], 1)
    breadcrumb.dispose()
  })

  it('lays out the breadcrumb path horizontally', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const breadcrumb = new RenderBreadcrumb({
      items: [
        { key: 'home', label: '首页' },
        { key: 'docs', label: '文档' },
        { key: 'detail', label: '详情' },
      ],
    })

    breadcrumb.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 32 }, false, { theme: ImGuiDarkTheme })

    expect(breadcrumb.size.width).toBeGreaterThan(60)
    expect(breadcrumb.size.height).toBeGreaterThan(18)
  })

  it('navigates through keyboard focus', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const onNavigate = vi.fn()
    const breadcrumb = new RenderBreadcrumb({
      items: [
        { key: 'home', label: '首页' },
        { key: 'docs', label: '文档' },
        { key: 'detail', label: '详情' },
      ],
      onNavigate,
    })
    breadcrumb.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 32 }, false, { theme: ImGuiDarkTheme })
    breadcrumb.focusIn()

    expect(breadcrumb.onKeyDown({ key: 'ArrowRight', preventDefault: vi.fn() } as unknown as KeyboardEvent)).toBe(true)
    expect(breadcrumb.onKeyDown({ key: 'Enter', preventDefault: vi.fn() } as unknown as KeyboardEvent)).toBe(true)
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ key: 'docs' }), 1)
  })

  it('supports dynamic disabled state for pointer and keyboard navigation', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const onNavigate = vi.fn()
    const breadcrumb = new RenderBreadcrumb({
      items: [
        { key: 'home', label: '首页' },
        { key: 'docs', label: '文档' },
        { key: 'detail', label: '详情' },
      ],
      onNavigate,
    })
    breadcrumb.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 32 }, false, { theme: ImGuiDarkTheme })
    breadcrumb.focusIn()
    breadcrumb.onPointerMove({ pointerId: 1, position: { x: 8, y: 8 }, type: 'move' })

    breadcrumb.disabled = true

    expect(breadcrumb.disabled).toBe(true)
    expect(breadcrumb.isFocused).toBe(false)
    expect(breadcrumb.onKeyDown({ key: 'Enter', preventDefault: vi.fn() } as unknown as KeyboardEvent)).toBe(false)
    breadcrumb.onPointerDown({ pointerId: 1, position: { x: 8, y: 8 }, type: 'down' })
    expect(onNavigate).not.toHaveBeenCalled()

    breadcrumb.disabled = false
    breadcrumb.focusIn()
    expect(breadcrumb.onKeyDown({ key: 'Enter', preventDefault: vi.fn() } as unknown as KeyboardEvent)).toBe(true)
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ key: 'home' }), 0)
  })

  it('paints breadcrumb labels', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const breadcrumb = new RenderBreadcrumb({
      items: [
        { key: 'home', label: '首页' },
        { key: 'docs', label: '文档' },
        { key: 'detail', label: '详情' },
      ],
    })
    breadcrumb.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 32 }, false, { theme: ImGuiDarkTheme })
    const painted = createPaintContext()

    breadcrumb.paint(painted.context, { x: 0, y: 0 })

    expect(painted.fillText).toHaveBeenCalledWith('首页', expect.any(Number), expect.any(Number))
    expect(painted.fillText).toHaveBeenCalledWith('文档', expect.any(Number), expect.any(Number))
    expect(painted.fillText).toHaveBeenCalledWith('详情', expect.any(Number), expect.any(Number))
  })

  it('clips long breadcrumb paths to its constrained width', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const breadcrumb = new RenderBreadcrumb({
      items: [
        { key: 'home', label: '首页' },
        { key: 'module', label: '非常长的业务模块名称' },
        { key: 'detail', label: '详情' },
      ],
    })
    breadcrumb.layout({ minWidth: 0, maxWidth: 80, minHeight: 0, maxHeight: 32 }, false, { theme: ImGuiDarkTheme })
    const painted = createPaintContext()

    breadcrumb.paint(painted.context, { x: 0, y: 0 })

    const clipIndex = painted.calls.indexOf('clip')
    expect(clipIndex).toBeGreaterThanOrEqual(0)
    expect(painted.calls.indexOf('fillText:首页')).toBeGreaterThan(clipIndex)
  })
})
