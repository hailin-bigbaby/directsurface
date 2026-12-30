import { GraphiteDarkTheme, SilverLightTheme } from '../theme/modern_theme'
import { describe, expect, it, vi } from 'vitest'
import type { BoxConstraints } from '../core/render_object'
import { TextMeasurer } from '../core/text_measurer'
import { PaintContext } from '../rendering/paint_context'
import { DrawList } from '../rendering/draw_list'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { measureChipLayout, paintChip, RenderChip } from './chip'

const constraints: BoxConstraints = {
  minWidth: 0,
  maxWidth: 240,
  minHeight: 0,
  maxHeight: 40,
}

function createPaintContext(): PaintContext {
  const gradient = { addColorStop: vi.fn() }
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    fillText: vi.fn(),
    measureText: vi.fn(() => ({ width: 10 })),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    createLinearGradient: vi.fn(() => gradient),
    set fillStyle(_value: unknown) {},
    get fillStyle() { return '' },
    set strokeStyle(_value: unknown) {},
    get strokeStyle() { return '' },
    lineWidth: 1,
  } as unknown as CanvasRenderingContext2D
  return new PaintContext(ctx, ImGuiDarkTheme)
}

describe('RenderChip', () => {
  it('does not paint a label or keep a close target in a collapsed row', () => {
    const ctx = createPaintContext()
    for (const height of [0, 2]) {
      const result = paintChip(ctx, { label: 'Web', rect: { x: 0, y: 0, width: 60, height }, removable: true })
      expect(result.removeRect).toBeNull()
      expect(measureChipLayout(ctx.theme, 'Web', { removable: true, height }).removeRect).toBeNull()
    }
    expect(ctx.ctx.fillText).not.toHaveBeenCalled()
    expect(ctx.ctx.lineTo).not.toHaveBeenCalled()
  })

  it('never switches targets or accepts a different pointer on release', () => {
    const click = vi.fn(), remove = vi.fn()
    const chip = new RenderChip({ label: 'Shared', removable: true, onClick: click, onRemove: remove })
    chip.layout(constraints, false, { theme: ImGuiDarkTheme })
    const rect = measureChipLayout(ImGuiDarkTheme, chip.label, { removable: true }).removeRect!
    const point = (close: boolean, pointerId = 1) => ({
      position: { x: close ? rect.x + rect.width / 2 : 4, y: chip.size.height / 2 }, pointerId,
    })
    for (const close of [true, false]) {
      chip.onPointerDown({ type: 'down', ...point(close) })
      chip.onPointerUp({ type: 'up', ...point(!close) })
    }
    chip.onPointerDown({ type: 'down', ...point(true) })
    chip.onPointerUp({ type: 'up', ...point(true, 2) })
    expect(remove).not.toHaveBeenCalled()
    chip.onPointerUp({ type: 'up', ...point(true) })
    expect(remove).toHaveBeenCalledOnce()
    chip.onPointerDown({ type: 'down', ...point(false) })
    chip.onPointerLeave({ type: 'move', ...point(false) })
    chip.onPointerUp({ type: 'up', ...point(false) })
    expect(click).not.toHaveBeenCalled()
    chip.dispose()
  })

  it('retains tone and distinguishes selection without a material gradient', () => {
    const paint = vi.spyOn(DrawList.prototype, 'fillAndStrokeRect')
    try {
      for (const theme of [SilverLightTheme, GraphiteDarkTheme]) {
        const context = new PaintContext(createPaintContext().ctx, theme)
        for (const tone of ['primary','violet','success','warning','danger'] as const) {
          paint.mockClear()
          for (const selected of [false, true]) {
            paintChip(context, { label: 'Tag', tone, selected, rect: { x: 0, y: 0, width: 80, height: 24 } })
          }
          expect(paint.mock.calls[0]![4]).not.toEqual(paint.mock.calls[1]![4])
          expect(paint.mock.calls[0]![7]).toBe(paint.mock.calls[1]![7])
          expect(context.ctx.createLinearGradient).not.toHaveBeenCalled()
        }
      }
    } finally { paint.mockRestore() }
  })

  it('reserves the indicator on selection and remeasures after a label change', () => {
    const chip = new RenderChip({ label: 'Web' })
    chip.layout(constraints, false, { theme: SilverLightTheme })
    const width = chip.size.width
    chip.selected = true
    chip.layout(constraints, false, { theme: SilverLightTheme })
    expect(chip.size.width).toBeGreaterThan(width)
    expect(chip.size.width).toBe(measureChipLayout(SilverLightTheme, 'Web', { showCheck: true }).width)
    chip.label = 'Shared workspace'
    chip.layout(constraints, false, { theme: SilverLightTheme })
    expect(chip.size.width).toBe(measureChipLayout(SilverLightTheme, chip.label, { showCheck: true }).width)
    chip.dispose()
  })

  it('measures removable chips wider than plain chips', () => {
    const plain = measureChipLayout(ImGuiDarkTheme, 'TypeScript')
    const removable = measureChipLayout(ImGuiDarkTheme, 'TypeScript', { removable: true })

    expect(removable.width).toBeGreaterThan(plain.width)
    expect(removable.removeRect).not.toBeNull()
  })

  it('invokes onClick and onRemove through pointer interaction', () => {
    const onClick = vi.fn()
    const onRemove = vi.fn()
    const chip = new RenderChip({
      label: 'TypeScript',
      removable: true,
      onClick,
      onRemove,
    })
    chip.layout(constraints, false, { theme: ImGuiDarkTheme })
    const removeRect = measureChipLayout(ImGuiDarkTheme, 'TypeScript', {
      removable: true,
      height: chip.size.height,
    }).removeRect!

    chip.onPointerDown({ pointerId: 1, position: { x: 10, y: chip.size.height / 2 }, type: 'down' })
    chip.onPointerUp({ pointerId: 1, position: { x: 10, y: chip.size.height / 2 }, type: 'up' })
    chip.onPointerDown({
      pointerId: 1,
      position: { x: removeRect.x + removeRect.width / 2, y: removeRect.y + removeRect.height / 2 },
      type: 'down',
    })
    chip.onPointerUp({
      pointerId: 1,
      position: { x: removeRect.x + removeRect.width / 2, y: removeRect.y + removeRect.height / 2 },
      type: 'up',
    })

    expect(onClick).toHaveBeenCalledTimes(1)
    expect(onRemove).toHaveBeenCalledTimes(1)
  })

  it('supports delete key for removable chips', () => {
    const onRemove = vi.fn()
    const chip = new RenderChip({
      label: 'Tag',
      removable: true,
      onRemove,
    })
    const event = { key: 'Delete', preventDefault: vi.fn() } as unknown as KeyboardEvent
    chip.focusIn()

    expect(chip.onKeyDown(event)).toBe(true)
    expect(onRemove).toHaveBeenCalledTimes(1)
  })

  it('paints chip chrome and label', () => {
    const chip = new RenderChip({ label: '活跃', selected: true, removable: true })
    chip.layout(constraints, false, { theme: ImGuiDarkTheme })

    chip.paint(createPaintContext(), { x: 0, y: 0 })
  })

  it('ellipsizes labels when painted in a narrow chip', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => String(text).length * 8)
    const fillText = vi.fn()
    const gradient = { addColorStop: vi.fn() }
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      roundRect: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn(),
      fillText,
      measureText: vi.fn(() => ({ width: 8 })),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      arc: vi.fn(),
      createLinearGradient: vi.fn(() => gradient),
      set fillStyle(_value: unknown) {},
      get fillStyle() { return '' },
      set strokeStyle(_value: unknown) {},
      get strokeStyle() { return '' },
      lineWidth: 1,
    } as unknown as CanvasRenderingContext2D

    paintChip(new PaintContext(ctx, ImGuiDarkTheme), {
      label: '长期业务标签内容',
      rect: { x: 0, y: 0, width: 72, height: 24 },
    })

    expect(String(fillText.mock.calls[0]?.[0])).toContain('...')
  })

  it('keeps the removal target within a very small chip', () => {
    const result = paintChip(createPaintContext(), {
      label: 'test', rect: { x: 3, y: 5, width: 9, height: 8 }, removable: true,
    })
    expect(result.removeRect).toEqual({ x: 3, y: 5, width: 9, height: 8 })
  })

  it('keeps removable icon inside a constrained chip', () => {
    const onRemove = vi.fn()
    const chip = new RenderChip({
      label: '长期业务标签内容',
      removable: true,
      onRemove,
    })
    chip.size = { width: 72, height: 24 }
    const painted = paintChip(createPaintContext(), {
      label: chip.label,
      rect: { x: 0, y: 0, width: chip.size.width, height: chip.size.height },
      removable: true,
    })

    expect(painted.removeRect).not.toBeNull()
    expect(painted.removeRect!.x + painted.removeRect!.width).toBeLessThanOrEqual(chip.size.width)

    chip.onPointerDown({
      pointerId: 1,
      position: {
        x: painted.removeRect!.x + painted.removeRect!.width / 2,
        y: painted.removeRect!.y + painted.removeRect!.height / 2,
      },
      type: 'down',
    })
    chip.onPointerUp({
      pointerId: 1,
      position: {
        x: painted.removeRect!.x + painted.removeRect!.width / 2,
        y: painted.removeRect!.y + painted.removeRect!.height / 2,
      },
      type: 'up',
    })

    expect(onRemove).toHaveBeenCalledTimes(1)
  })
})

it('shares the close hit area across chip measurement and painting with a local hover cue', () => {
  for (const theme of [SilverLightTheme, GraphiteDarkTheme]) {
    const { ctx } = createPaintContext()
    const { width, height, removeRect } = measureChipLayout(theme, 'Web', { removable: true })
    const painted = paintChip(new PaintContext(ctx, theme), {
      label: 'Web', tone: 'primary', removable: true, removeHovered: true, rect: { x: 7, y: 3, width, height },
    })
    expect(painted.removeRect).toEqual({ ...removeRect, x: removeRect!.x + 7, y: removeRect!.y + 3 })
    expect(ctx.arc).toHaveBeenCalled()
  }
})
