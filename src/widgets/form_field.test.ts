import { SilverLightTheme, GraphiteDarkTheme } from '../theme/modern_theme'
import { inlineUnitWidth } from './form_field_shell'
import { RenderNumberInput } from './number_input'
import { describe, expect, it, vi } from 'vitest'
import { TextMeasurer } from '../core/text_measurer'
import type { BoxConstraints, LayoutContext, RenderObject } from '../core/render_object'
import { HitTestResult } from '../gestures/hit_test'
import { PaintContext } from '../rendering/paint_context'
import { deriveLabeledFieldStyle } from '../theme/component_styles'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { RenderBox } from '../layout/render_box'
import { RenderStackPanel } from '../layout/render_flex'
import { RenderTextArea } from './text_area'
import { RenderTextBox } from './text_field'
import { RenderFormField } from './form_field'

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

class ConstraintRespectingBox extends RenderBox {
  lastConstraints?: BoxConstraints

  performLayout(constraints: BoxConstraints, _context: LayoutContext): void {
    this.lastConstraints = constraints
    this.size = {
      width: constraints.maxWidth === Infinity ? 120 : constraints.maxWidth,
      height: Math.min(30, constraints.maxHeight),
    }
  }

  visitChildren(_visitor: (child: RenderObject) => void): void {}
}

function createTextPaintContext(): {
  context: PaintContext
  fillText: ReturnType<typeof vi.fn>
} {
  const fillText = vi.fn()
  const ctx = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    roundRect: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(),
    fillText,
    measureText: vi.fn(() => ({ width: 10 })),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    set fillStyle(_value: unknown) {},
    get fillStyle() { return '' },
    set strokeStyle(_value: unknown) {},
    get strokeStyle() { return '' },
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
  } as unknown as CanvasRenderingContext2D
  return { context: new PaintContext(ctx, ImGuiDarkTheme), fillText }
}

class NonHostWrapper extends RenderBox {
  constructor(
    readonly child: RenderBox,
    private readonly insetX = 0,
    private readonly insetY = 0,
  ) {
    super()
    child.parent = this
  }

  visitChildren(visitor: (child: RenderObject) => void): void {
    visitor(this.child)
  }

  performLayout(constraints: BoxConstraints, context: LayoutContext): void {
    this.child.layout(constraints, true, context)
    this.child.offset = { x: this.insetX, y: this.insetY }
    this.size = {
      width: this.child.size.width + this.insetX,
      height: this.child.size.height + this.insetY,
    }
  }
}

describe('RenderFormField', () => {
  it.each([SilverLightTheme, GraphiteDarkTheme])('reserves the unit before the stepper and keeps compact feedback outside the editor', theme => {
    const editor = new RenderNumberInput({ value: 12 })
    const field = new RenderFormField({ label: '工时', unit: '小时', child: editor, status: 'warning', message: '超时' })
    const bounds = { minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 100 }
    field.layout(bounds, false, { theme })
    const unit = inlineUnitWidth(editor, editor.size.width)
    expect(unit).toBeGreaterThan(0)
    const text = editor['_textAreaRect']()
    expect(text.x + text.w).toBeLessThanOrEqual(editor.globalOffset.x + editor.size.width - editor['_stepperWidth']() - unit)
    const badge = field.validationBadge!
    expect(badge.offset.x).toBeGreaterThanOrEqual(editor.offset.x + editor.size.width)
    expect(badge.offset.x + badge.size.width).toBeLessThanOrEqual(field.size.width + .01)
    field.measure({ ...bounds, maxWidth: 100 }, { theme: ImGuiDarkTheme })
    expect(inlineUnitWidth(editor, editor.size.width)).toBe(unit)
    field.layout(bounds, false, { theme: ImGuiDarkTheme })
    expect(inlineUnitWidth(editor, editor.size.width)).toBeGreaterThan(0)
    expect(badge.offset.x).toBeGreaterThanOrEqual(editor.offset.x + editor.size.width)
    field.dispose()
  })

  it('reserves a fixed label lane and gives the rest to the editor', () => {
    const field = new RenderFormField({
      label: '客户姓名',
      labelWidth: 90,
      child: new RenderTextBox({ value: '' }),
    })

    field.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })

    expect(field.child).toBeDefined()
    expect(field.child!.offset.x).toBeGreaterThanOrEqual(96)
    expect(field.child!.size.width).toBe(224)
  })

  it('expands the label lane by default when the label is wider than labelWidth', () => {
    const short = new RenderFormField({
      label: '姓名',
      labelWidth: 40,
      child: new RenderTextBox({ value: '' }),
    })
    const long = new RenderFormField({
      label: '非常非常长的检查项目名称',
      labelWidth: 40,
      child: new RenderTextBox({ value: '' }),
    })

    short.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    long.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })

    expect(long.child!.offset.x).toBeGreaterThan(short.child!.offset.x)
    expect(long.labelOverflow).toBe('expand')
  })

  it('can clip the label lane to keep the editor offset fixed', () => {
    const style = deriveLabeledFieldStyle(ImGuiDarkTheme)
    const field = new RenderFormField({
      label: '非常非常长的检查项目名称',
      labelWidth: 40,
      labelOverflow: 'clip',
      child: new RenderTextBox({ value: '' }),
    })

    field.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })

    expect(field.child!.offset.x).toBe(40 + style.labelGap)
  })

  it('ellipsizes overflowing labels and exposes tooltip only over the label lane', () => {
    const measure = vi.spyOn(TextMeasurer, 'measureWidth')
      .mockImplementation(text => Array.from(String(text)).length * 8)
    const field = new RenderFormField({
      label: 'Alphabet',
      labelWidth: 56,
      labelOverflow: 'ellipsis',
      child: new FixedBox(80, 20),
    })
    const painted = createTextPaintContext()

    field.layout({ minWidth: 0, maxWidth: 220, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    field.paint(painted.context, { x: 0, y: 0 })

    expect(field.labelOverflowed).toBe(true)
    expect(painted.fillText.mock.calls.some(call => String(call[0]).endsWith('...'))).toBe(true)
    expect(painted.fillText.mock.calls.some(call => call[0] === 'Alphabet')).toBe(false)

    field.onPointerMove({
      pointerId: 1,
      position: { x: 20, y: 8 },
      localPosition: { x: 20, y: 8 },
      type: 'move',
    })
    expect(field.tooltip).toBe('Alphabet')

    field.onPointerMove({
      pointerId: 1,
      position: { x: 120, y: 8 },
      localPosition: { x: 120, y: 8 },
      type: 'move',
    })
    expect(field.tooltip).toBeUndefined()
    measure.mockRestore()
  })

  it('places the label above the editor without changing the editor instance', () => {
    const child = new FixedBox(120, 20)
    const field = new RenderFormField({
      label: '项目摘要',
      labelPlacement: 'top',
      child,
    })

    field.layout({ minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 80 }, false, { theme: ImGuiDarkTheme })

    expect(field.resolvedLabelPlacement).toBe('top')
    expect(field.child).toBe(child)
    expect(child.offset.x).toBe(0)
    expect(child.offset.y).toBeGreaterThan(0)
    expect(field.size.height).toBeGreaterThan(child.size.height)
  })

  it('budgets top label and inline message before constraining the editor height', () => {
    const child = new ConstraintRespectingBox()
    const field = new RenderFormField({
      label: '项目摘要',
      labelPlacement: 'top',
      status: 'error',
      message: '请输入项目摘要',
      validationDisplay: 'inline',
      child,
    })

    field.layout({ minWidth: 0, maxWidth: 240, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })

    expect(Number.isFinite(child.size.height)).toBe(true)
    expect(Number.isFinite(child.lastConstraints!.maxHeight)).toBe(true)
    expect(child.size.height).toBeGreaterThanOrEqual(0)
    expect(child.offset.y + child.outerSize.height).toBeLessThanOrEqual(field.size.height)
    expect(field.size.height).toBeLessThanOrEqual(40)
  })

  it.each(['left', 'center', 'right'] as const)('aligns the label and required mark together at %s', labelAlign => {
    const editor = new RenderNumberInput({ value: 42 })
    const field = new RenderFormField({ label: '数量', labelWidth: 100, required: true, labelAlign, child: editor })
    field.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    const style = deriveLabeledFieldStyle(ImGuiDarkTheme)
    const label = TextMeasurer.measureWidth('数量', style.labelFontSize, ImGuiDarkTheme.fontFamily, style.labelFontWeight)
    const star = TextMeasurer.measureWidth('*', style.labelFontSize, ImGuiDarkTheme.fontFamily)
    const factor = labelAlign === 'left' ? 0 : labelAlign === 'center' ? 0.5 : 1
    const painted = createTextPaintContext()
    field.paint(painted.context, { x: 12, y: 0 })
    expect(painted.fillText.mock.calls.find(call => call[0] === '数量')![1]).toBe(Math.round(12 + (100 - star) * factor))
    expect(painted.fillText.mock.calls.find(call => call[0] === '*')![1]).toBe(Math.round(12 + (100 - label - star) * factor + label))
    const editorX = editor.offset.x
    field.labelAlign = undefined
    const reset = createTextPaintContext()
    field.paint(reset.context, { x: 12, y: 0 })
    expect(reset.fillText.mock.calls.find(call => call[0] === '数量')![1]).toBe(Math.round(112 - star))
    expect(editor.offset.x).toBe(editorX)
    field.dispose()
  })

  it('preserves top label placement defaults and permits an explicit override', () => {
    const field = new RenderFormField({ label: '数量', labelPlacement: 'top', child: new FixedBox(80, 20) })
    field.layout({ minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 100 }, false, { theme: ImGuiDarkTheme })
    const labelX = () => {
      const painted = createTextPaintContext()
      field.paint(painted.context, { x: 10, y: 0 })
      return painted.fillText.mock.calls.find(call => call[0] === '数量')![1]
    }
    expect(labelX()).toBe(10)
    field.labelAlign = 'center'
    expect(labelX()).toBe(160)
    field.labelAlign = undefined
    expect(labelX()).toBe(10)
    field.dispose()
  })

  it.each([undefined, 'left', 'center', 'right'] as const)('keeps the required mark inside a clipped label lane at %s', labelAlign => {
    const field = new RenderFormField({
      label: '非常非常长的检查项目名称',
      labelWidth: 40,
      labelAlign,
      labelOverflow: 'clip',
      required: true,
      child: new RenderTextBox({ value: '' }),
    })
    const painted = createTextPaintContext()

    field.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    field.paint(painted.context, { x: 0, y: 0 })

    const requiredCall = painted.fillText.mock.calls.find(call => call[0] === '*')
    expect(requiredCall).toBeDefined()
    expect(Number(requiredCall?.[1])).toBeLessThanOrEqual(40)
  })

  it('vertically centers shorter children within the row', () => {
    const child = new FixedBox(80, 14)
    const field = new RenderFormField({
      label: '床位',
      labelWidth: 72,
      child,
    })

    field.layout({ minWidth: 0, maxWidth: 220, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })

    expect(child.offset.y).toBeGreaterThan(0)
    expect(field.size.height).toBeGreaterThanOrEqual(child.size.height)
  })

  it('adds message height below the row without changing editor lane', () => {
    const field = new RenderFormField({
      label: '客户姓名',
      required: true,
      status: 'error',
      message: '客户姓名不能为空',
      validationDisplay: 'inline',
      child: new RenderTextBox({ value: '' }),
    })

    field.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 80 }, false, { theme: ImGuiDarkTheme })

    expect(field.child).toBeDefined()
    expect(field.child!.offset.x).toBeGreaterThan(0)
    expect(field.size.height).toBeGreaterThan(field.child!.size.height)
  })

  it('keeps compact validation messages out of the row height by default', () => {
    const plain = new RenderFormField({
      label: '客户姓名',
      child: new RenderTextBox({ value: '' }),
    })
    const field = new RenderFormField({
      label: '客户姓名',
      status: 'error',
      message: '客户姓名不能为空',
      child: new RenderTextBox({ value: '' }),
    })

    plain.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 80 }, false, { theme: ImGuiDarkTheme })
    field.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 80 }, false, { theme: ImGuiDarkTheme })

    expect(field.size.height).toBe(field.child!.size.height)
    expect(field.size.width).toBe(plain.size.width)
    expect(field.validationBadge).toBeDefined()
  })

  it('supports status-only and none validation display without message duplication', () => {
    const child = new RenderTextBox({ value: '' })
    const field = new RenderFormField({
      label: '客户姓名',
      status: 'error',
      message: '客户姓名不能为空',
      validationDisplay: 'status-only',
      child,
    })

    expect(field.validationBadge).toBeUndefined()
    expect(child.status).toBe('error')

    field.validationDisplay = 'none'
    expect(field.validationBadge).toBeUndefined()
    expect(child.status).toBe('default')
  })

  it('invalidates layout when a status-only message changes for parent feedback consumers', () => {
    const field = new RenderFormField({
      label: '客户姓名',
      status: 'error',
      validationDisplay: 'status-only',
      child: new RenderTextBox({ value: '' }),
    })
    field.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })
    expect(field.needsLayout).toBe(false)

    field.message = '客户姓名不能为空'

    expect(field.needsLayout).toBe(true)
  })

  it('reserves a separate unit lane after the editor without shrinking the label lane', () => {
    const field = new RenderFormField({
      label: '体温',
      labelWidth: 72,
      unit: '℃',
      child: new ConstraintRespectingBox(),
    })

    field.layout({ minWidth: 0, maxWidth: 260, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })

    expect(field.child).toBeDefined()
    expect(field.child!.offset.x).toBeGreaterThanOrEqual(78)
    expect(field.size.width).toBeGreaterThan(field.child!.offset.x + field.child!.size.width)
  })

  it('supports a lightweight meta text lane after the unit column', () => {
    const field = new RenderFormField({
      label: '脉搏',
      unit: '次/分',
      metaText: '正常',
      metaTone: 'success',
      child: new RenderTextBox({ value: '80' }),
    })

    field.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 40 }, false, { theme: ImGuiDarkTheme })

    expect(field.child).toBeDefined()
    expect(field.size.width).toBeGreaterThan(field.child!.offset.x + field.child!.size.width + 20)
  })

  it('propagates validation status to child fields that support status borders', () => {
    const child = new RenderTextBox({ value: '' })
    const field = new RenderFormField({
      label: '客户姓名',
      status: 'error',
      child,
    })

    expect(child.status).toBe('error')

    field.status = 'warning'

    expect(child.status).toBe('warning')
  })

  it('exposes tooltip text only while hovering the validation indicator', () => {
    const field = new RenderFormField({
      label: '客户姓名',
      status: 'error',
      message: '客户姓名不能为空',
      child: new RenderTextBox({ value: '' }),
    })

    field.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 80 }, false, { theme: ImGuiDarkTheme })

    expect(field.validationBadge).toBeDefined()
    expect(field.validationBadge!.tooltip).toBe('客户姓名不能为空')
    expect(field.child!.hitTest({
      x: field.globalOffset.x + field.validationBadge!.offset.x + field.validationBadge!.size.width / 2,
      y: field.globalOffset.y + field.validationBadge!.offset.y + field.validationBadge!.size.height / 2,
    })).toBe(false)
    expect(field.validationBadge!.hitTest({
      x: field.validationBadge!.globalOffset.x + field.validationBadge!.size.width / 2,
      y: field.validationBadge!.globalOffset.y + field.validationBadge!.size.height / 2,
    })).toBe(true)

    field.validationBadge!.onPointerEnter?.({
      pointerId: 1,
      position: { x: 0, y: 0 },
      localPosition: { x: 4, y: 4 },
      type: 'move',
    })

    field.validationBadge!.onPointerLeave?.({
      pointerId: 1,
      position: { x: 0, y: 0 },
      localPosition: { x: 0, y: 0 },
      type: 'move',
    })
  })

  it('keeps validation badge hit testing correct through a non-host intermediate wrapper', () => {
    const host = new RenderStackPanel({ orientation: 'horizontal', spacing: 12 })
    const field = new RenderFormField({
      label: '客户姓名',
      status: 'error',
      message: '客户姓名不能为空',
      child: new RenderTextBox({ value: '' }),
    })
    const wrapper = new NonHostWrapper(field, 18, 6)
    host.addChild(wrapper)
    host.addChild(new FixedBox(80, 20))

    host.layout({ minWidth: 0, maxWidth: 480, minHeight: 0, maxHeight: 80 }, false, { theme: ImGuiDarkTheme })

    const badge = field.validationBadge!
    const point = {
      x: badge.globalOffset.x + badge.size.width / 2,
      y: badge.globalOffset.y + badge.size.height / 2,
    }
    const result = new HitTestResult()

    expect(host.hitTestPath(point, result)).toBe(true)
    expect(result.deepest?.target).toBe(badge as any)
  })
})

describe('composed field feedback', () => {
  it('reserves the actual wrapped message height above a fixed bottom edge', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 10)
    const area = new RenderTextArea({ maxWidth: 60, margin: { horizontal: 6 } })
    const field = new RenderFormField({
      child: area, height: 137, validationDisplay: 'inline', message: '请确认全部内容后重新填写',
    })
    const bounds = { minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 200 }
    const style = deriveLabeledFieldStyle(ImGuiDarkTheme)
    field.layout(bounds, false, { theme: ImGuiDarkTheme })
    expect(area.size.width).toBe(60)
    expect(area.size.height).toBe(137 - style.messageGap - style.messageLineHeight * 2)
    field.message = '请确认'
    field.layout(bounds, false, { theme: ImGuiDarkTheme })
    expect(area.size.height).toBe(137 - style.messageGap - style.messageLineHeight)
    field.dispose()
  })

  it('keeps the body usable when the outer height cannot fit help', () => {
    const child = new RenderTextBox({ value: '' })
    const field = new RenderFormField({ child, helperText: '请输入姓名', height: 28 })
    field.layout({ minWidth: 0, maxWidth: 260, minHeight: 0, maxHeight: 100 })
    expect(child.size.height).toBe(28)
    expect(child.height).toBeUndefined()
    expect(field.size.height).toBe(28)
    field.dispose()
  })

  it('does not replace the visible lines during a narrow measurement', () => {
    vi.spyOn(TextMeasurer, 'measureWidth').mockImplementation(text => text.length * 10)
    const field = new RenderFormField({ child: new FixedBox(120, 28), helperText: '保持同一行' })
    const bounds = { minWidth: 0, maxWidth: 120, minHeight: 0, maxHeight: Infinity }
    field.layout(bounds)
    expect(field.measure({ ...bounds, maxWidth: 20 }).height).toBeGreaterThan(field.size.height)
    const painted = createTextPaintContext()
    field.performPaint(painted.context, { x: 0, y: 0 })
    expect(painted.fillText.mock.calls.map(call => call[0])).toEqual(['保持同一行'])
    field.dispose()
  })

  it('uses the editor lane for an unlabeled field and restores wrapped help after an error', () => {
    const child = new FixedBox(112, 28)
    const field = new RenderFormField({
      child, width: 112, labelPlacement: 'top', helperText: '行一\n行二', validationDisplay: 'inline',
    })
    field.setParentLabelWidthOverride(80)
    const paint = () => {
      const painted = createTextPaintContext()
      field.layout({ minWidth: 0, maxWidth: 400, minHeight: 0, maxHeight: Infinity })
      field.performPaint(painted.context, { x: 0, y: 0 })
      return painted.fillText.mock.calls.map(call => call[0])
    }
    expect(paint()).toEqual(['行一', '行二'])
    expect(child.offset).toEqual({ x: 0, y: 0 })
    expect(child.size.width).toBe(112)
    const initial = field.size.height
    field.message = '格式错误'
    field.status = 'error'
    expect(paint()).toEqual(['格式错误'])
    expect(field.size.height).toBeLessThan(initial)
    field.message = ''
    expect(paint()).toEqual(['行一', '行二'])
    field.helperText = ''
    expect(paint()).toEqual([])
    expect(field.size.height).toBe(28)
    field.dispose()
  })
})
