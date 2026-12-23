import { describe, expect, it, vi } from 'vitest'
import type { BoxConstraints, LayoutContext, RenderObject } from '../core/render_object'
import { RenderBox } from '../layout/render_box'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { RenderButton } from './button'
import { RenderCard } from './card'

class FixedBox extends RenderBox {
  constructor(
    private readonly desiredWidth: number,
    private readonly desiredHeight: number,
  ) {
    super()
  }

  performLayout(constraints: BoxConstraints, _context: LayoutContext): void {
    this.size = {
      width: Math.max(constraints.minWidth, Math.min(constraints.maxWidth, this.desiredWidth)),
      height: Math.max(constraints.minHeight, Math.min(constraints.maxHeight, this.desiredHeight)),
    }
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}
}

function createPaintContext(): { context: PaintContext; fill: ReturnType<typeof vi.fn>; stroke: ReturnType<typeof vi.fn> } {
  const fill = vi.fn()
  const stroke = vi.fn()
  const gradient = { addColorStop: vi.fn() }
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
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 10 })),
    createLinearGradient: vi.fn(() => gradient),
    set fillStyle(_value: unknown) {},
    get fillStyle() { return '' },
    set strokeStyle(_value: unknown) {},
    get strokeStyle() { return '' },
    set font(_value: unknown) {},
    get font() { return '' },
    textAlign: 'left' as CanvasTextAlign,
    textBaseline: 'middle' as CanvasTextBaseline,
    lineWidth: 1,
    shadowBlur: 0,
  } as unknown as CanvasRenderingContext2D
  return { context: new PaintContext(ctx, ImGuiDarkTheme), fill, stroke }
}

describe('RenderCard', () => {
  it('lays out padded content below the header', () => {
    const content = new RenderButton({ label: '保存' })
    const card = new RenderCard({ title: '常用操作', description: '把常见动作收在一个块里', child: content })

    card.layout({ minWidth: 0, maxWidth: 260, minHeight: 0, maxHeight: 220 }, false, { theme: ImGuiDarkTheme })

    expect(content.offset.x).toBeGreaterThan(0)
    expect(content.offset.y).toBeGreaterThan(0)
    expect(card.size.height).toBeGreaterThan(content.size.height)
  })

  it('stretches aligned content across the padded content lane', () => {
    const content = new FixedBox(40, 20)
    content.horizontalAlignment = 'stretch'
    const card = new RenderCard({ title: 'Stretch', child: content, style: { padding: 10 } })

    card.layout({ minWidth: 240, maxWidth: 240, minHeight: 0, maxHeight: 160 }, false, { theme: ImGuiDarkTheme })

    expect(content.size.width).toBe(220)
  })

  it('paints the card chrome', () => {
    const card = new RenderCard({ title: '常用操作' })
    card.layout({ minWidth: 0, maxWidth: 220, minHeight: 0, maxHeight: 120 }, false, { theme: ImGuiDarkTheme })
    const painted = createPaintContext()

    card.paint(painted.context, { x: 0, y: 0 })

    expect(painted.fill).toHaveBeenCalled()
    expect(painted.stroke).toHaveBeenCalled()
  })

  it('stacks narrow header actions without covering card content', () => {
    const actions = new FixedBox(140, 20)
    const content = new FixedBox(100, 24)
    const card = new RenderCard({
      title: '非常长的卡片标题',
      description: '用于审查卡片标题与操作区的布局',
      actions,
      child: content,
    })

    card.layout({ minWidth: 0, maxWidth: 180, minHeight: 0, maxHeight: 180 }, false, { theme: ImGuiDarkTheme })

    expect(actions.offset.x).toBeGreaterThan(0)
    expect(actions.offset.y).toBeGreaterThan(0)
    expect(content.offset.y).toBeGreaterThan(actions.offset.y + actions.size.height)
  })

  it('paints translucent card chrome with reusable variant styling', () => {
    const card = new RenderCard({
      title: '登录到主工作台',
      variant: 'translucent',
      style: { padding: 26 },
    })
    card.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 180 }, false, { theme: ImGuiDarkTheme })
    const painted = createPaintContext()

    card.paint(painted.context, { x: 0, y: 0 })

    expect(card.variant).toBe('translucent')
    expect(card.size.width).toBeGreaterThan(52)
    expect(painted.fill.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(painted.stroke.mock.calls.length).toBeGreaterThanOrEqual(2)
  })
})
