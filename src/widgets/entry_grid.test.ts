// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { PopupManager } from '../core/popup_manager'
import { TextMeasurer } from '../core/text_measurer'
import { FocusManager, type Focusable } from '../core/focus_manager'
import { PipelineOwner, type BoxConstraints, type LayoutContext, type RenderLifecycleAware, type RenderLoadedContext, type RenderObject } from '../core/render_object'
import { HitTestResult } from '../gestures/hit_test'
import { PaintContext } from '../rendering/paint_context'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { deriveEntryGridStyle, deriveLabeledFieldStyle } from '../theme/component_styles'
import { RenderBox } from '../layout/render_box'
import { RenderEntryGrid, auto, fieldTrack, fr, labelTrack, px, wideFieldTrack } from './entry_grid'
import { RenderFormField } from './form_field'
import { RenderTextBox } from './text_field'

class FixedBox extends RenderBox {
  constructor(
    private readonly desiredWidth: number,
    private readonly desiredHeight: number,
  ) {
    super()
  }

  performLayout(_constraints: BoxConstraints, _context: LayoutContext): void {
    this.size = { width: this.desiredWidth, height: this.desiredHeight }
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}
}

class LoadedFixedBox extends FixedBox implements RenderLifecycleAware {
  readonly loadedContexts: RenderLoadedContext[] = []

  onLoaded(context: RenderLoadedContext): void {
    this.loadedContexts.push(context)
  }
}

class HintedBox extends FixedBox {
  constructor(
    desiredWidth: number,
    desiredHeight: number,
    private readonly minWidthHint: number,
  ) {
    super(desiredWidth, desiredHeight)
  }

  override getMinLayoutWidthHint(): number | undefined {
    return this.minWidthHint
  }
}

class HintedFillBox extends RenderBox {
  constructor(
    private readonly desiredHeight: number,
    private readonly minWidthHint: number,
  ) {
    super()
  }

  override getMinLayoutWidthHint(): number | undefined {
    return this.minWidthHint
  }

  performLayout(constraints: BoxConstraints): void {
    this.size = { width: constraints.maxWidth, height: this.desiredHeight }
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}
}

class FocusableBox extends FixedBox implements Focusable {
  private _focused = false

  get isFocused(): boolean { return this._focused }
  focusIn(): void { this._focused = true }
  focusOut(): void { this._focused = false }
}

function invalidField(label: string): RenderFormField {
  return new RenderFormField({
    label,
    status: 'error',
    message: `${label}不能为空`,
    child: new RenderTextBox({ value: '' }),
  })
}

function adornersOf(box: RenderBox): RenderObject[] {
  const adorners: RenderObject[] = []
  box.visitAdornerChildren(child => adorners.push(child))
  return adorners
}

function feedbackLayoutsOf(grid: RenderEntryGrid): Array<{ x: number; y: number; width: number; height: number }> {
  return [...(grid as unknown as {
    _feedbackLayouts: Map<number, Array<{ x: number; y: number; width: number; height: number }>>
  })._feedbackLayouts.values()].flat()
}

function createFeedbackPaintContext(): {
  context: PaintContext
  textClips: Array<{ x: number; y: number; width: number; height: number } | undefined>
} {
  let pendingRect: { x: number; y: number; width: number; height: number } | undefined
  let activeClip: { x: number; y: number; width: number; height: number } | undefined
  const clipStack: Array<typeof activeClip> = []
  const textClips: Array<typeof activeClip> = []
  const ctx = {
    save: vi.fn(() => clipStack.push(activeClip)),
    restore: vi.fn(() => { activeClip = clipStack.pop() }),
    beginPath: vi.fn(() => { pendingRect = undefined }),
    rect: vi.fn((x: number, y: number, width: number, height: number) => {
      pendingRect = { x, y, width, height }
    }),
    roundRect: vi.fn(),
    clip: vi.fn(() => { activeClip = pendingRect }),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(() => { textClips.push(activeClip ? { ...activeClip } : undefined) }),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    set fillStyle(_value: unknown) {},
    get fillStyle() { return '' },
    set strokeStyle(_value: unknown) {},
    get strokeStyle() { return '' },
    set font(_value: string) {},
    get font() { return '' },
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
  } as unknown as CanvasRenderingContext2D
  return { context: new PaintContext(ctx, ImGuiDarkTheme), textClips }
}

afterEach(() => {
  PopupManager.instance.dispose()
  FocusManager.disposeInstance()
})

describe('RenderEntryGrid', () => {
  it('resolves px and fr tracks into predictable cell widths', () => {
    const grid = new RenderEntryGrid({
      columns: [px(100), fr(1), px(100), fr(2)],
      columnGap: 0,
      rowGap: 0,
    })
    const a = new FixedBox(10, 20)
    const b = new FixedBox(10, 20)
    const c = new FixedBox(10, 20)
    const d = new FixedBox(10, 20)
    grid.addChild(a)
    grid.addChild(b)
    grid.addChild(c)
    grid.addChild(d)

    grid.layout({ minWidth: 0, maxWidth: 600, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(a.offset.x).toBe(0)
    expect(b.offset.x).toBeCloseTo(100)
    expect(c.offset.x).toBeCloseTo(233.333, 2)
    expect(d.offset.x).toBeCloseTo(333.333, 2)
  })

  it('supports column spans for wider input cells', () => {
    const grid = new RenderEntryGrid({
      columns: [px(100), fr(1), px(100), fr(2)],
      columnGap: 8,
      rowGap: 4,
    })
    const first = new FixedBox(80, 18)
    const second = new FixedBox(120, 20)
    const wide = new FixedBox(200, 24)
    grid.addChild(first)
    grid.addChild(second)
    grid.addChild(wide, { columnSpan: 2 })

    grid.layout({ minWidth: 0, maxWidth: 600, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(wide.offset.x).toBeGreaterThan(second.offset.x)
    expect(wide.size.width).toBeGreaterThan(second.size.width)
    expect(grid.size.height).toBeGreaterThanOrEqual(wide.size.height)
  })

  it('supports auto tracks sized from content width', () => {
    const grid = new RenderEntryGrid({
      columns: [auto(), fr(1)],
      columnGap: 8,
      rowGap: 0,
    })
    const label = new FixedBox(96, 18)
    const editor = new FixedBox(160, 22)
    grid.addChild(label)
    grid.addChild(editor)

    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(label.offset.x).toBe(0)
    expect(editor.offset.x).toBe(104)
  })

  it('skips invisible children when resolving placements and track measurements', () => {
    const grid = new RenderEntryGrid({
      columns: [auto(), auto()],
      columnGap: 8,
      rowGap: 4,
    })
    const first = new FixedBox(40, 18)
    const hidden = new FixedBox(200, 40)
    const second = new FixedBox(60, 20)
    hidden.visible = false
    grid.addChild(first)
    grid.addChild(hidden)
    grid.addChild(second)

    grid.layout({ minWidth: 0, maxWidth: 200, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(first.offset).toEqual({ x: 0, y: 1 })
    expect(second.offset.y).toBe(0)
    expect(second.offset.x).toBe(48)
    expect(hidden.size).toEqual({ width: 0, height: 0 })
  })

  it('does not paint row feedback for invisible fields', () => {
    const grid = new RenderEntryGrid({
      columns: [auto(), fr(1)],
      columnGap: 8,
      rowGap: 4,
      validationPresentation: 'row-feedback',
    })
    const visible = new RenderFormField({
      label: '客户',
      child: new FixedBox(80, 22),
    })
    const hidden = new RenderFormField({
      label: '隐藏',
      child: new FixedBox(80, 22),
      status: 'error',
      message: '不应显示',
    })
    hidden.visible = false
    grid.addChild(visible)
    grid.addChild(hidden)

    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect((grid as unknown as { _feedbackLayouts: Map<number, unknown[]> })._feedbackLayouts.size).toBe(0)
  })

  it.each(['none', 'row-feedback'] as const)('releases hidden field validation state for %s presentation', presentation => {
    const owner = new PipelineOwner()
    const grid = new RenderEntryGrid({
      columns: [fr(1)],
      validationPresentation: presentation,
    })
    const hidden = invalidField('隐藏字段')
    grid.addChild(hidden)
    grid.attach(owner)
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    hidden.visible = false

    expect(hidden.validationBadge).toBeUndefined()
    expect(adornersOf(grid)).toEqual([])

    hidden.visible = true
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    if (presentation === 'none') {
      expect(adornersOf(grid)).toEqual([hidden.validationBadge])
      expect(hidden.validationBadge?.parent).toBe(grid)
    } else {
      expect(hidden.validationBadge).toBeUndefined()
      expect(adornersOf(grid)).toEqual([])
    }
  })

  it.each([
    ['none', 'remove', true],
    ['none', 'remove', false],
    ['none', 'replace', true],
    ['none', 'clear', false],
    ['row-feedback', 'remove', true],
    ['row-feedback', 'replace', false],
    ['row-feedback', 'clear', true],
  ] as const)('releases field state for presentation=%s operation=%s attached=%s', (presentation, operation, attached) => {
    const owner = new PipelineOwner()
    const grid = new RenderEntryGrid({ columns: [fr(1)], validationPresentation: presentation })
    const target = invalidField('目标字段')
    grid.addChild(target)
    if (attached) grid.attach(owner)
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    const oldBadge = target.validationBadge

    if (operation === 'remove') grid.removeChild(target)
    else if (operation === 'replace') grid.replaceChild(target, new FixedBox(10, 20))
    else grid.clearChildren()

    expect(adornersOf(grid)).not.toContain(oldBadge)
    expect(oldBadge?.parent).toBeUndefined()
    expect(oldBadge?.owner).toBeUndefined()
    expect(target.parent).toBeUndefined()
    expect(target.owner).toBeUndefined()
    expect(target.parentValidationDisplayOverride).toBeUndefined()

    const nextOwner = new PipelineOwner()
    const nextGrid = new RenderEntryGrid({ columns: [fr(1)], validationPresentation: 'none' })
    nextGrid.addChild(target)
    nextGrid.attach(nextOwner)
    nextGrid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(adornersOf(nextGrid)).toEqual([target.validationBadge])
    expect(target.validationBadge?.parent).toBe(nextGrid)
    expect(target.validationBadge?.owner).toBe(nextOwner)
  })

  it('does not fire form field lifecycle during column width measurement', () => {
    const owner = new PipelineOwner()
    const grid = new RenderEntryGrid({
      columns: [auto(), fr(1)],
      columnGap: 8,
      rowGap: 0,
    })
    const label = new LoadedFixedBox(96, 18)
    const editor = new FixedBox(160, 22)
    grid.addChild(label)
    grid.addChild(editor)
    grid.attach(owner)

    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(label.loadedContexts).toHaveLength(1)
    expect(label.loadedContexts[0]?.constraints.maxWidth).not.toBe(Infinity)
  })

  it('lets configured tracks shrink proportionally without pushing editor columns to zero width', () => {
    const grid = new RenderEntryGrid({
      columns: [
        auto({ min: 56, shrink: 1 }),
        fr(1, { min: 80, shrink: 1 }),
        auto({ min: 56, shrink: 1 }),
        fr(2, { min: 104, shrink: 2 }),
      ],
      columnGap: 8,
      rowGap: 0,
    })
    const first = new RenderFormField({
      label: '客户姓名',
      child: new FixedBox(200, 22),
    })
    const second = new RenderFormField({
      label: '会员卡号',
      child: new FixedBox(200, 22),
    })
    const third = new RenderFormField({
      label: '负责员工',
      child: new FixedBox(200, 22),
    })
    const fourth = new RenderFormField({
      label: '摘要',
      child: new FixedBox(200, 22),
    })
    grid.addChild(first)
    grid.addChild(second)
    grid.addChild(third)
    grid.addChild(fourth)

    grid.layout({ minWidth: 0, maxWidth: 340, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(second.size.width).toBeGreaterThan(0)
    expect(fourth.size.width).toBeGreaterThan(0)
    expect(second.size.width).toBeLessThan(200)
    expect(fourth.size.width).toBeLessThan(200)
    expect(grid.size.width).toBe(340)
  })

  it('keeps equal-width entry columns proportional when the container shrinks', () => {
    const grid = new RenderEntryGrid({
      columns: [fieldTrack(), fieldTrack(), fieldTrack(), fieldTrack()],
      columnGap: 8,
      rowGap: 0,
    })
    const first = new RenderFormField({
      label: '客户姓名',
      child: new FixedBox(200, 22),
    })
    const second = new RenderFormField({
      label: '会员卡号',
      child: new FixedBox(200, 22),
    })
    const third = new RenderFormField({
      label: '负责员工',
      child: new FixedBox(200, 22),
    })
    const fourth = new RenderFormField({
      label: '摘要',
      child: new FixedBox(200, 22),
    })
    grid.addChild(first)
    grid.addChild(second)
    grid.addChild(third)
    grid.addChild(fourth)

    grid.layout({ minWidth: 0, maxWidth: 560, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(first.size.width).toBe(second.size.width)
    expect(second.size.width).toBe(third.size.width)
    expect(third.size.width).toBe(fourth.size.width)
    expect(second.size.width).toBeGreaterThan(0)
    expect(grid.size.width).toBe(560)
  })

  it('respects child minimum width hints when shrinking flexible tracks', () => {
    const grid = new RenderEntryGrid({
      columns: [labelTrack(), fieldTrack()],
      columnGap: 8,
      rowGap: 0,
    })
    const label = new FixedBox(72, 22)
    const hintedField = new HintedFillBox(22, 140)
    grid.addChild(label)
    grid.addChild(hintedField)

    grid.layout({ minWidth: 0, maxWidth: 180, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(hintedField.size.width).toBe(140)
    expect(grid.size.width).toBeGreaterThan(180)
  })

  it('grows flexible tracks proportionally from their configured base widths', () => {
    const grid = new RenderEntryGrid({
      columns: [labelTrack(), fieldTrack(1), labelTrack(), wideFieldTrack(2)],
      columnGap: 8,
      rowGap: 0,
    })
    const first = new RenderFormField({
      label: '客户姓名',
      child: new FixedBox(120, 22),
    })
    const second = new RenderFormField({
      label: '会员卡号',
      child: new FixedBox(120, 22),
    })
    const third = new RenderFormField({
      label: '负责员工',
      child: new FixedBox(120, 22),
    })
    const fourth = new RenderFormField({
      label: '摘要',
      child: new FixedBox(120, 22),
    })
    grid.addChild(first)
    grid.addChild(second)
    grid.addChild(third)
    grid.addChild(fourth)

    grid.layout({ minWidth: 0, maxWidth: 760, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(fourth.size.width).toBeGreaterThan(second.size.width)
    expect(grid.size.width).toBe(760)
  })

  it('respects explicit max widths while distributing extra width', () => {
    const grid = new RenderEntryGrid({
      columns: [fr(1, { min: 80, max: 100, grow: 1 }), fr(1, { min: 80, grow: 1 })],
      columnGap: 0,
      rowGap: 0,
    })
    const first = new FixedBox(90, 20)
    const second = new FixedBox(90, 20)
    grid.addChild(first)
    grid.addChild(second)

    grid.layout({ minWidth: 0, maxWidth: 400, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(second.offset.x).toBe(100)
    expect(grid.size.width).toBe(400)
  })

  it('supports row spans for taller summary fields', () => {
    const grid = new RenderEntryGrid({
      columns: [px(120), fr(1)],
      columnGap: 8,
      rowGap: 6,
    })
    const first = new FixedBox(100, 20)
    const second = new FixedBox(140, 20)
    const summary = new FixedBox(200, 60)
    grid.addChild(first)
    grid.addChild(summary, { rowSpan: 2 })
    grid.addChild(second)

    grid.layout({ minWidth: 0, maxWidth: 360, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(summary.offset.x).toBeGreaterThan(first.offset.x)
    expect(summary.offset.y).toBe(0)
    expect(grid.size.height).toBeGreaterThan(46)
  })

  it('renders row feedback below the row without changing same-row alignment', () => {
    const grid = new RenderEntryGrid({
      columns: [auto(), fr(1), auto(), fr(1)],
      columnGap: 8,
      rowGap: 6,
      validationPresentation: 'row-feedback',
    })
    const firstEditor = new FixedBox(120, 20)
    const secondEditor = new FixedBox(120, 20)
    const thirdEditor = new FixedBox(120, 20)
    const fourthEditor = new FixedBox(120, 20)
    const nextRowEditor = new FixedBox(120, 20)
    const first = new RenderFormField({
      label: '客户姓名',
      status: 'error',
      message: '客户姓名不能为空',
      child: firstEditor,
    })
    const second = new RenderFormField({
      label: '会员卡号',
      child: secondEditor,
    })
    const third = new RenderFormField({
      label: '负责部门',
      child: thirdEditor,
    })
    const fourth = new RenderFormField({
      label: '服务等级',
      child: fourthEditor,
    })
    const fifth = new RenderFormField({
      label: '负责员工',
      status: 'warning',
      message: '请补全员工工号',
      child: nextRowEditor,
    })
    grid.addChild(first)
    grid.addChild(second)
    grid.addChild(third)
    grid.addChild(fourth)
    grid.addChild(fifth)

    grid.layout({ minWidth: 0, maxWidth: 420, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(first.offset.y).toBe(second.offset.y)
    expect(fifth.offset.y).toBeGreaterThan(first.offset.y + first.size.height + 6)
    expect(grid.size.height).toBeGreaterThan(first.size.height + fifth.size.height + 6)
  })

  it('uses status-only field presentation while row feedback owns the message', () => {
    const grid = new RenderEntryGrid({
      columns: [fieldTrack()],
      validationPresentation: 'row-feedback',
    })
    const editor = new RenderTextBox({ value: '' })
    const field = new RenderFormField({
      label: '客户姓名',
      status: 'error',
      message: '客户姓名不能为空',
      child: editor,
    })
    grid.addChild(field)

    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(field.parentValidationDisplayOverride).toBe('status-only')
    expect(field.validationBadge).toBeUndefined()
    expect(editor.status).toBe('error')
    expect((grid as unknown as { _feedbackLayouts: Map<number, unknown[]> })._feedbackLayouts.size).toBe(1)

    grid.validationPresentation = 'none'
    expect(field.parentValidationDisplayOverride).toBeUndefined()
    expect(field.validationBadge).toBeDefined()

    grid.validationPresentation = 'row-feedback'
    expect(grid.removeChild(field)).toBe(true)
    expect(field.parentValidationDisplayOverride).toBeUndefined()
    expect(field.validationBadge).toBeUndefined()
  })

  it('reflows row feedback when a status-only field message changes after layout', () => {
    const grid = new RenderEntryGrid({
      columns: [fieldTrack()],
      validationPresentation: 'row-feedback',
    })
    const field = new RenderFormField({
      label: '客户姓名',
      status: 'error',
      child: new RenderTextBox({ value: '' }),
    })
    grid.addChild(field)
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    expect(grid.needsLayout).toBe(false)

    field.message = '客户姓名不能为空'

    expect(grid.needsLayout).toBe(true)
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    expect((grid as unknown as { _feedbackLayouts: Map<number, unknown[]> })._feedbackLayouts.size).toBe(1)
  })

  it('keeps row feedback inside a narrow field span', () => {
    const grid = new RenderEntryGrid({
      columns: [fr(1, { min: 0 })],
      validationPresentation: 'row-feedback',
    })
    const field = new RenderFormField({
      label: '客户姓名',
      status: 'error',
      message: '客户姓名不能为空',
      child: new FixedBox(40, 20),
    })
    grid.addChild(field)

    grid.layout({ minWidth: 0, maxWidth: 80, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    const layouts = [...(grid as unknown as {
      _feedbackLayouts: Map<number, Array<{ x: number; width: number }>>
    })._feedbackLayouts.values()].flat()
    expect(layouts).toHaveLength(1)
    expect(layouts[0]!.x).toBeGreaterThanOrEqual(0)
    expect(layouts[0]!.width).toBeGreaterThanOrEqual(0)
    expect(layouts[0]!.x + layouts[0]!.width).toBeLessThanOrEqual(grid.size.width)
  })

  it('falls back from a 6px editor lane to the complete field span', () => {
    const grid = new RenderEntryGrid({
      columns: [fr(1, { min: 0 })],
      validationPresentation: 'row-feedback',
    })
    const field = new RenderFormField({
      label: '客户',
      labelWidth: 68,
      labelOverflow: 'clip',
      status: 'error',
      message: '客户姓名不能为空',
      child: new FixedBox(6, 20),
    })
    grid.addChild(field)

    grid.layout({ minWidth: 0, maxWidth: 80, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(field.child!.offset.x).toBe(74)
    expect(feedbackLayoutsOf(grid)).toEqual([
      expect.objectContaining({ x: 0, width: 80 }),
    ])
  })

  it('clips every painted feedback text line to its feedback block', () => {
    const grid = new RenderEntryGrid({
      columns: [fr(1, { min: 0 })],
      validationPresentation: 'row-feedback',
    })
    grid.addChild(new RenderFormField({
      label: '客户姓名',
      status: 'error',
      message: '这是一个很长的中文错误消息，需要换行并限制在反馈区域中',
      child: new FixedBox(40, 20),
    }))
    grid.layout({ minWidth: 0, maxWidth: 80, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    const layout = feedbackLayoutsOf(grid)[0]!
    const { context, textClips } = createFeedbackPaintContext()

    ;(grid as unknown as { _paintFeedback(context: PaintContext, offset: { x: number; y: number }): void })
      ._paintFeedback(context, { x: 0, y: 0 })

    expect(textClips.length).toBeGreaterThan(1)
    expect(textClips.every(clip => clip?.x === layout.x &&
      clip.y === layout.y &&
      clip.width === layout.width &&
      clip.height === layout.height)).toBe(true)
  })

  it.each([-1, 0, 1])('uses the readable lane threshold at delta=%d', delta => {
    const width = 200
    const entryStyle = deriveEntryGridStyle(ImGuiDarkTheme)
    const fieldStyle = deriveLabeledFieldStyle(ImGuiDarkTheme)
    const minReadable = Math.max(
      TextMeasurer.measureWidth('W', entryStyle.feedbackFontSize, ImGuiDarkTheme.fontFamily),
      TextMeasurer.measureWidth('国', entryStyle.feedbackFontSize, ImGuiDarkTheme.fontFamily),
    )
    const laneWidth = entryStyle.feedbackPaddingX * 2 + minReadable + delta
    const editorOffset = width - laneWidth
    const grid = new RenderEntryGrid({ columns: [fr(1, { min: 0 })], validationPresentation: 'row-feedback' })
    const field = new RenderFormField({
      label: '阈值',
      labelWidth: editorOffset - fieldStyle.labelGap,
      labelOverflow: 'clip',
      status: 'error',
      message: '错误',
      child: new FixedBox(laneWidth, 20),
    })
    grid.addChild(field)

    grid.layout({ minWidth: 0, maxWidth: width, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    const feedback = feedbackLayoutsOf(grid)[0]!
    if (delta < 0) {
      expect(feedback.x).toBe(0)
      expect(feedback.width).toBe(width)
    } else {
      expect(feedback.x).toBeCloseTo(editorOffset)
      expect(feedback.width).toBeCloseTo(laneWidth)
    }
  })

  it('keeps zero-width feedback geometry finite without widening the grid', () => {
    const grid = new RenderEntryGrid({ columns: [fr(1, { min: 0 })], validationPresentation: 'row-feedback' })
    grid.addChild(new RenderFormField({
      label: '零宽',
      status: 'error',
      message: '错误',
      child: new FixedBox(0, 20),
    }))

    grid.layout({ minWidth: 0, maxWidth: 0, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(grid.size.width).toBe(0)
    const feedback = feedbackLayoutsOf(grid)[0]!
    expect(feedback.width).toBe(0)
    expect([feedback.x, feedback.y, feedback.width, feedback.height].every(Number.isFinite)).toBe(true)
  })

  it('prefers validation badge adorners over neighboring field content in hit testing', () => {
    const grid = new RenderEntryGrid({
      columns: [auto(), fr(1), auto(), fr(2)],
      columnGap: 8,
      rowGap: 6,
      validationPresentation: 'none',
    })
    const first = new RenderFormField({
      label: '客户姓名',
      status: 'error',
      message: '客户姓名不能为空',
      child: new FixedBox(120, 20),
    })
    const second = new RenderFormField({
      label: '性别',
      child: new FixedBox(120, 20),
    })
    const third = new RenderFormField({
      label: '年龄',
      child: new FixedBox(120, 20),
    })
    const fourth = new RenderFormField({
      label: '卡号',
      child: new FixedBox(160, 20),
    })
    grid.addChild(first)
    grid.addChild(second)
    grid.addChild(third)
    grid.addChild(fourth)

    grid.layout({ minWidth: 0, maxWidth: 640, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    const badge = first.validationBadge!
    const result = new HitTestResult()
    const point = {
      x: badge.globalOffset.x + badge.size.width / 2,
      y: badge.globalOffset.y + badge.size.height / 2,
    }

    expect(grid.hitTestPath(point, result)).toBe(true)
    expect(result.deepest?.target).toBe(badge as any)
  })

  it('moves focus to the next field on unhandled Enter when enter navigation is enabled', () => {
    const grid = new RenderEntryGrid({
      columns: [labelTrack(), fieldTrack()],
      enterNavigation: 'next-focusable',
    })
    const first = new FocusableBox(120, 20)
    const second = new FocusableBox(120, 20)
    grid.addChild(first)
    grid.addChild(second)
    FocusManager.instance.setRootResolver(() => [grid])
    FocusManager.instance.register(first)
    FocusManager.instance.register(second)
    FocusManager.instance.setFocus(first)

    const handled = grid.handleUnhandledEnterFromDescendant(first, new KeyboardEvent('keydown', {
      key: 'Enter',
      bubbles: true,
      cancelable: true,
    }))

    expect(handled).toBe(true)
    expect(FocusManager.instance.current).toBe(second)
    FocusManager.instance.dispose()
  })

  it('owns structural changes and keeps the render tree attached consistently', () => {
    const owner = new PipelineOwner()
    const grid = new RenderEntryGrid({ columns: [fr(1), fr(1)] })
    const first = new FixedBox(10, 20)
    const second = new FixedBox(10, 20)
    const replacement = new FixedBox(10, 20)
    grid.addChild(first)
    grid.attach(owner)

    grid.insertChild(0, second, { columnSpan: 2, rowSpan: 2 })
    expect(grid.children).toEqual([second, first])
    expect(second.parent).toBe(grid)
    expect(second.owner).toBe(owner)
    expect(grid.getChildData(second)).toEqual({ columnSpan: 2, rowSpan: 2 })

    expect(grid.moveChild(first, 0)).toBe(true)
    expect(grid.children).toEqual([first, second])
    expect(grid.setChildData(first, { columnSpan: 2 })).toBe(true)
    expect(grid.replaceChild(second, replacement)).toBe(true)
    expect(second.parent).toBeUndefined()
    expect(second.owner).toBeUndefined()
    expect(replacement.parent).toBe(grid)
    expect(replacement.owner).toBe(owner)

    expect(grid.removeChild(first)).toBe(true)
    expect(first.parent).toBeUndefined()
    expect(first.owner).toBeUndefined()
    expect(grid.removeChild(first)).toBe(false)
  })

  it('rejects duplicate children and children owned by another parent', () => {
    const firstGrid = new RenderEntryGrid({ columns: [fr(1)] })
    const secondGrid = new RenderEntryGrid({ columns: [fr(1)] })
    const first = new FixedBox(10, 20)
    firstGrid.addChild(first)

    expect(() => firstGrid.addChild(first)).toThrow(/same child/)
    expect(() => secondGrid.addChild(first)).toThrow(/already has a parent/)
  })

  it('copies track configuration and requires at least one column', () => {
    const columns = [px(100), fr(1)]
    const grid = new RenderEntryGrid({ columns })
    columns.push(fr(2))

    expect(grid.columns).toHaveLength(2)
    expect(Object.getOwnPropertyDescriptor(RenderEntryGrid.prototype, 'columns')?.set).toBeUndefined()
    expect(() => new RenderEntryGrid({ columns: [] })).toThrow(/at least one column/)

    grid.setColumns([fr(1), fr(2), fr(1)])
    expect(grid.columns).toHaveLength(3)
  })
})

describe('EntryGrid composed feedback', () => {
  it('keeps aligned feedback at its laid-out position after a temporary width measurement', () => {
    const grid = new RenderEntryGrid({ columns: [fr(1)], validationPresentation: 'row-feedback' })
    const field = invalidField('姓名')
    field.width = 240
    field.margin = { left: 24, right: 8 }
    field.horizontalAlignment = 'end'
    grid.addChild(field)
    const bounds = { minWidth: 0, maxWidth: 400, minHeight: 0, maxHeight: Infinity }
    grid.layout(bounds)
    const feedback = feedbackLayoutsOf(grid)[0]!
    expect(feedback.x).toBe(field.child!.globalOffset.x)
    expect(feedback.x + feedback.width).toBe(392)
    grid.measure({ ...bounds, maxWidth: 130 })
    expect(feedbackLayoutsOf(grid)).toEqual([feedback])
    grid.dispose()
  })

  it('only takes over error and warning messages and keeps the editor row aligned', () => {
    const grid = new RenderEntryGrid({ columns: [fr(1), fr(1)], validationPresentation: 'row-feedback' })
    const editor = new FixedBox(100, 28)
    const left = new RenderFormField({
      child: editor, validationDisplay: 'inline', status: 'success', message: '成功',
    })
    const right = new RenderFormField({ label: 'B', child: new FixedBox(100, 28) })
    grid.addChild(left)
    grid.addChild(right)
    const layout = () => {
      grid.layout({ minWidth: 0, maxWidth: 480, minHeight: 0, maxHeight: Infinity })
      expect(editor.globalOffset.y).toBe(right.child!.globalOffset.y)
    }
    layout()
    expect(left.size.height).toBeGreaterThan(28)
    const successHeight = left.size.height
    left.status = 'error'
    left.message = '错误'
    layout()
    expect(left.size.height).toBe(28)
    expect(grid.size.height).toBeGreaterThan(28)
    const feedback = (grid as any)._feedbackLayouts.get(0)
    expect(feedback[0].lines).toEqual(['错误'])
    left.helperText = '常驻说明'
    layout()
    expect(left.size.height).toBeGreaterThan(28)
    expect(grid.size.height).toBeGreaterThan(left.size.height)
    left.helperText = ''
    left.status = 'default'
    left.message = '已加载'
    layout()
    expect(grid.size.height).toBe(successHeight)
    grid.dispose()
  })
})
