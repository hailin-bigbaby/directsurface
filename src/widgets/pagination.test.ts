import { DrawList } from '../rendering/draw_list'
import { PipelineOwner } from '../core/render_object'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { derivePaginationStyle } from '../theme/component_styles'
import { RenderPagination } from './pagination'

function createPaintContext(): {
  context: PaintContext
  fill: ReturnType<typeof vi.fn>
  stroke: ReturnType<typeof vi.fn>
  fillText: ReturnType<typeof vi.fn>
} {
  const fill = vi.fn()
  const stroke = vi.fn()
  const fillText = vi.fn()
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fill,
    stroke,
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText,
    measureText: vi.fn((text: string) => ({ width: text.length * 8 })),
    strokeStyle: '',
    fillStyle: '',
    font: '',
    lineWidth: 1,
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'middle' as CanvasTextBaseline,
  } as unknown as CanvasRenderingContext2D
  return { context: new PaintContext(ctx, ImGuiDarkTheme), fill, stroke, fillText }
}

afterEach(() => {
  FocusManager.disposeInstance()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('RenderPagination', () => {
  it('shows the current page on keyboard focus without requiring hover and hides it on pointer input', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const pagination = new RenderPagination({ currentPage: 3, totalPages: 12, onChange: vi.fn() })
    pagination.layout({ minWidth: 0, maxWidth: 580, minHeight: 0, maxHeight: 50 }, false, { theme: ImGuiDarkTheme })
    const { context } = createPaintContext()
    const halo = vi.spyOn(DrawList.prototype, 'focusHalo')
    pagination.focusIn()
    pagination.performPaint(context, { x: 0, y: 0 })
    expect(halo).toHaveBeenCalledTimes(1)
    FocusManager.instance.notifyPointerInput()
    pagination.performPaint(context, { x: 0, y: 0 })
    expect(halo).toHaveBeenCalledTimes(1)
    pagination.dispose()
  })

  it('uses the painted local next button and cancels a press if the page changes', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const onChange = vi.fn()
    const pagination = new RenderPagination({ currentPage: 3, totalPages: 12, onChange })
    const theme = { ...ImGuiDarkTheme, fontSize: 13, controlHeight: 22 }
    pagination.attach(new PipelineOwner({}, ImGuiDarkTheme))
    pagination.offset = { x: 24, y: 13 }
    pagination.layout({ minWidth: 0, maxWidth: 600, minHeight: 0, maxHeight: 50 }, false, { theme })
    const { context, fillText } = createPaintContext()
    pagination.paint(context.setTheme(theme), pagination.globalOffset)
    const [, x, y] = fillText.mock.calls.find(([label]) => label === '下一页')!
    const position = { x: x - 16, y }
    const down = { pointerId: 1, type: 'down' as const, position }
    pagination.onPointerDown(down)
    pagination.onPointerUp({ ...down, type: 'up' })
    expect(onChange).toHaveBeenCalledWith(4)
    pagination.onPointerDown(down)
    pagination.currentPage = 5
    pagination.onPointerUp({ ...down, type: 'up' })
    expect(pagination.currentPage).toBe(5)
    expect(onChange).toHaveBeenCalledTimes(1)
    pagination.dispose()
  })

  it('lays out and clamps the current page', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const pagination = new RenderPagination({ currentPage: 99, totalPages: 12 })

    pagination.layout({ minWidth: 0, maxWidth: 400, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })

    expect(pagination.currentPage).toBe(12)
    expect(pagination.size.height).toBeGreaterThan(20)
  })

  it('changes page from keyboard navigation', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const onChange = vi.fn()
    const pagination = new RenderPagination({ currentPage: 3, totalPages: 12, onChange })
    pagination.layout({ minWidth: 0, maxWidth: 500, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    pagination.focusIn()

    expect(pagination.onKeyDown({ key: 'ArrowRight', preventDefault: vi.fn() } as unknown as KeyboardEvent)).toBe(true)
    expect(pagination.currentPage).toBe(4)
    expect(onChange).toHaveBeenCalledWith(4)
    expect(pagination.onKeyDown({ key: 'Home', preventDefault: vi.fn() } as unknown as KeyboardEvent)).toBe(true)
    expect(pagination.currentPage).toBe(1)
  })

  it('commits pointer navigation on release and clears cancelled presses', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const onChange = vi.fn()
    const pagination = new RenderPagination({ currentPage: 3, totalPages: 6, onChange })
    pagination.layout({ minWidth: 0, maxWidth: 500, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    const style = (pagination as any).currentTheme
    const segments = (pagination as any)._segments(style) as Array<{ kind: string; page?: number }>
    const targetIndex = segments.findIndex(segment => segment.kind === 'page' && segment.page === 4)
    const rect = (pagination as any)._segmentRects(
      derivePaginationStyle(ImGuiDarkTheme),
      ImGuiDarkTheme.fontFamily,
    )[targetIndex]
    const point = { x: rect.x + rect.width / 2, y: pagination.size.height / 2 }

    pagination.onPointerMove({ pointerId: 1, position: point, type: 'move' })
    pagination.onPointerDown({ pointerId: 1, position: point, type: 'down' })

    expect(pagination.currentPage).toBe(3)
    expect((pagination as any)._pressedIndex).toBe(targetIndex)

    pagination.onPointerCancel({ pointerId: 1, position: point, type: 'cancel' })
    expect((pagination as any)._pressedIndex).toBe(-1)
    expect(pagination.currentPage).toBe(3)

    pagination.onPointerMove({ pointerId: 1, position: point, type: 'move' })
    pagination.onPointerDown({ pointerId: 1, position: point, type: 'down' })
    pagination.onPointerUp({ pointerId: 1, position: point, type: 'up' })

    expect(pagination.currentPage).toBe(4)
    expect(onChange).toHaveBeenCalledWith(4)
  })

  it('supports dynamic disabled state for pointer and keyboard navigation', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const onChange = vi.fn()
    const pagination = new RenderPagination({ currentPage: 3, totalPages: 12, onChange })
    pagination.layout({ minWidth: 0, maxWidth: 500, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    pagination.focusIn()
    pagination.onPointerMove({ pointerId: 1, position: { x: 8, y: 8 }, type: 'move' })

    pagination.disabled = true

    expect(pagination.disabled).toBe(true)
    expect(pagination.isFocused).toBe(false)
    expect(pagination.onKeyDown({ key: 'ArrowRight', preventDefault: vi.fn() } as unknown as KeyboardEvent)).toBe(false)
    pagination.onPointerDown({ pointerId: 1, position: { x: 8, y: 8 }, type: 'down' })
    expect(pagination.currentPage).toBe(3)
    expect(onChange).not.toHaveBeenCalled()

    pagination.disabled = false
    expect(pagination.onKeyDown({ key: 'ArrowRight', preventDefault: vi.fn() } as unknown as KeyboardEvent)).toBe(true)
    expect(onChange).toHaveBeenCalledWith(4)
  })

  it('paints page items and summary text', () => {
    vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() })
    const pagination = new RenderPagination({ currentPage: 3, totalPages: 12 })
    pagination.layout({ minWidth: 0, maxWidth: 500, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    const painted = createPaintContext()

    pagination.paint(painted.context, { x: 0, y: 0 })

    expect(painted.fill).toHaveBeenCalled()
    expect(painted.stroke).toHaveBeenCalled()
    expect(painted.fillText).toHaveBeenCalledWith('上一页', expect.any(Number), expect.any(Number))
    expect(painted.fillText).toHaveBeenCalledWith('3', expect.any(Number), expect.any(Number))
    expect(painted.fillText).toHaveBeenCalledWith('第 3 / 12 页', expect.any(Number), expect.any(Number))
  })
})
