import { describe, expect, it, vi } from 'vitest'
import { PipelineOwner, type BoxConstraints, type LayoutContext, type RenderObject } from '../core/render_object'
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
  it.each(['before', 'after'])('keeps the slot consistent when detach throws %s clearing the owner', when => {
    const old = new FixedBox(10, 10)
    const next = new FixedBox(20, 20)
    const card = new RenderCard({ title: 'A', child: old })
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    card.attach(owner)
    const detach = old.detach.bind(old)
    vi.spyOn(old, 'detach').mockImplementationOnce(() => {
      if (when === 'after') detach()
      throw new Error('detach failed')
    })
    const dirty = vi.spyOn(card, 'markNeedsLayout')
    expect(() => card.setChild(next)).toThrow('detach failed')
    expect(card.child).toBe(when === 'before' ? old : undefined)
    expect(old.parent).toBe(when === 'before' ? card : undefined)
    expect(old.owner).toBe(when === 'before' ? owner : undefined)
    expect(next.parent).toBeUndefined()
    expect(next.owner).toBeUndefined()
    if (when === 'after') expect(dirty).toHaveBeenCalledOnce()
    card.setChild(next)
    expect(next.owner).toBe(owner)
    expect(next.parent).toBe(card)
    card.dispose()
  })

  it.each(['before', 'after'])('allows retry when action attach throws %s taking ownership', when => {
    const content = new FixedBox(10, 10)
    const action = new FixedBox(12, 12)
    const card = new RenderCard({ title: 'A', child: content })
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    card.attach(owner)
    const attach = action.attach.bind(action)
    vi.spyOn(action, 'attach').mockImplementationOnce(target => {
      if (when === 'after') attach(target)
      throw new Error('attach failed')
    })
    expect(() => card.setActions(action)).toThrow('attach failed')
    expect(card.actions).toBeUndefined()
    expect(action.parent).toBeUndefined()
    expect(action.owner).toBeUndefined()
    expect(content.parent).toBe(card)
    expect(content.owner).toBe(owner)
    card.setActions(action)
    expect(card.actions).toBe(action)
    expect(action.owner).toBe(owner)
    card.dispose()
  })

  it('publishes the replacement between detach and attach and leaves other slots alone', () => {
    const previous = new FixedBox(10, 10)
    const next = new FixedBox(12, 12)
    const actions = new FixedBox(8, 8)
    const card = new RenderCard({ title: 'A', child: previous, actions })
    const owner = new PipelineOwner({}, ImGuiDarkTheme)
    card.attach(owner)
    next.attach(new PipelineOwner({}, ImGuiDarkTheme))
    const dirty = vi.spyOn(card, 'markNeedsLayout')
    const detach = previous.detach.bind(previous)
    const attach = next.attach.bind(next)
    vi.spyOn(previous, 'detach').mockImplementation(() => {
      expect(card.child).toBe(previous)
      expect(previous.parent).toBeUndefined()
      detach()
    })
    vi.spyOn(next, 'attach').mockImplementation(target => {
      expect(previous.owner).toBeUndefined()
      expect(card.child).toBe(next)
      expect(next.parent).toBe(card)
      attach(target)
    })
    card.setChild(previous)
    expect(dirty).not.toHaveBeenCalled()
    card.setChild(next)
    expect(previous.detach).toHaveBeenCalledOnce()
    expect(next.attach).toHaveBeenCalledOnce()
    expect(next.attach).toHaveBeenCalledWith(owner)
    expect(dirty).toHaveBeenCalledOnce()
    expect(actions.owner).toBe(owner)
    card.setActions(undefined)
    expect(actions.parent).toBeUndefined()
    expect(actions.owner).toBeUndefined()
    expect(next.owner).toBe(owner)
    card.dispose()
  })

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
