// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { FocusManager } from '../core/focus_manager'
import { PopupManager, type Popup } from '../core/popup_manager'
import { PipelineOwner, type BoxConstraints, type LayoutContext, type RenderObject } from '../core/render_object'
import { RenderBox } from '../layout/render_box'
import { deriveLabeledFieldStyle } from '../theme/component_styles'
import { ImGuiDarkTheme } from '../theme/default_theme'
import { RenderFormPanel } from './form_grid'
import { RenderTextArea } from './text_area'
import { RenderFormField } from './form_field'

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

function field(label: string): RenderFormField {
  return new RenderFormField({
    label,
    child: new FixedBox(80, 20),
  })
}

function invalidField(label: string): RenderFormField {
  return new RenderFormField({
    label,
    status: 'error',
    message: `${label}不能为空`,
    child: new FixedBox(80, 20),
  })
}

function adornersOf(box: RenderBox): RenderObject[] {
  const adorners: RenderObject[] = []
  box.visitAdornerChildren(child => adorners.push(child))
  return adorners
}

afterEach(() => {
  PopupManager.instance.dispose()
  FocusManager.disposeInstance()
})

describe('RenderFormPanel', () => {
  it('uses automatic columns by default and exposes only field-specific collection methods', () => {
    const grid = new RenderFormPanel()
    grid.addField(field('A'))
    grid.addField(field('B'))
    grid.addField(field('C'))
    grid.addField(field('D'))

    expect(grid.columns).toBe('auto')
    expect(grid.maxColumns).toBe(4)
    expect('clearChildren' in grid).toBe(false)

    grid.layout({ minWidth: 0, maxWidth: 500, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    expect(grid.debugState().effectiveColumnCount).toBe(2)

    grid.layout({ minWidth: 0, maxWidth: 1000, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    expect(grid.debugState().effectiveColumnCount).toBe(4)
  })

  it('lays out labeled fields in equal columns and supports column spans', () => {
    const grid = new RenderFormPanel({
      columns: 3,
      labelWidth: 70,
      columnGap: 12,
      rowGap: 8,
    })
    const first = field('客户')
    const second = field('部门')
    const third = field('员工')
    const summary = field('主诉')
    grid.addField(first)
    grid.addField(second)
    grid.addField(third)
    grid.addField(summary, { columnSpan: 2 })

    grid.layout({ minWidth: 0, maxWidth: 720, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(grid.size.width).toBe(720)
    expect(first.size.width).toBe(232)
    expect(first.offset).toEqual({ x: 0, y: 0 })
    expect(second.offset.x).toBe(244)
    expect(third.offset.x).toBe(488)
    expect(summary.size.width).toBe(476)
    expect(summary.offset.x).toBe(0)
    expect(summary.offset.y).toBe(first.size.height + 8)
    expect(first.labelWidth).toBeUndefined()
    expect(first.parentLabelWidthOverride).toBe(70)
  })

  it('reduces column count adaptively for narrow work areas', () => {
    const grid = new RenderFormPanel({
      columns: 'auto',
      maxColumns: 3,
      minColumnWidth: 180,
      columnGap: 12,
      rowGap: 8,
    })
    const first = field('客户')
    const second = field('部门')
    const third = field('员工')
    grid.addField(first)
    grid.addField(second)
    grid.addField(third)

    grid.layout({ minWidth: 0, maxWidth: 420, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(first.size.width).toBe(204)
    expect(second.offset.x).toBe(216)
    expect(third.offset.x).toBe(0)
    expect(third.offset.y).toBe(first.size.height + 8)
  })

  it('invalidates layout when sizing options change', () => {
    const grid = new RenderFormPanel({ columns: 2 })
    grid.addField(field('客户'))
    grid.layout({ minWidth: 0, maxWidth: 420, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(grid.needsLayout).toBe(false)

    grid.columns = 3
    expect(grid.needsLayout).toBe(true)

    grid.layout({ minWidth: 0, maxWidth: 420, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    grid.labelWidth = 80
    expect(grid.needsLayout).toBe(true)
  })

  it('applies and clears panel label width without overwriting field state', () => {
    const style = deriveLabeledFieldStyle(ImGuiDarkTheme)
    const grid = new RenderFormPanel({
      columns: 1,
      labelWidth: 70,
      columnGap: 12,
      rowGap: 8,
    })
    const first = new RenderFormField({
      label: 'A',
      labelWidth: 120,
      child: new FixedBox(80, 20),
    })
    grid.addField(first)

    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(first.labelWidth).toBe(120)
    expect(first.parentLabelWidthOverride).toBe(70)
    expect(first.child!.offset.x).toBe(70 + style.labelGap)

    grid.labelWidth = undefined
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(first.labelWidth).toBe(120)
    expect(first.parentLabelWidthOverride).toBeUndefined()
    expect(first.child!.offset.x).toBe(120 + style.labelGap)
  })

  it('keeps editor lanes aligned when a label is longer than the panel label width', () => {
    const style = deriveLabeledFieldStyle(ImGuiDarkTheme)
    const grid = new RenderFormPanel({
      columns: 1,
      labelWidth: 70,
      columnGap: 12,
      rowGap: 8,
    })
    const short = field('姓名')
    const long = field('非常非常长的检查项目名称')
    grid.addField(short)
    grid.addField(long)

    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(short.child!.offset.x).toBe(70 + style.labelGap)
    expect(long.child!.offset.x).toBe(short.child!.offset.x)
    expect(long.parentLabelOverflowOverride).toBe('ellipsis')
    expect(long.labelOverflowed).toBe(true)
  })

  it('skips invisible fields when resolving placements and row gaps', () => {
    const grid = new RenderFormPanel({
      columns: 2,
      columnGap: 12,
      rowGap: 8,
    })
    const first = field('客户')
    const hidden = field('隐藏字段')
    const second = field('部门')
    hidden.visible = false
    grid.addField(first)
    grid.addField(hidden)
    grid.addField(second)

    grid.layout({ minWidth: 0, maxWidth: 420, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(first.offset).toEqual({ x: 0, y: 0 })
    expect(second.offset.y).toBe(0)
    expect(second.offset.x).toBeGreaterThan(first.offset.x)
    expect(hidden.size).toEqual({ width: 0, height: 0 })
  })

  it('releases an attached hidden field badge and its owned tooltip popup, then restores one badge', () => {
    const owner = new PipelineOwner()
    const grid = new RenderFormPanel({ columns: 1 })
    const hidden = invalidField('隐藏字段')
    grid.addField(hidden)
    grid.attach(owner)
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    const oldBadge = hidden.validationBadge!
    const closeTooltip = vi.fn()
    const tooltip: Popup = { hitTest: () => false, close: closeTooltip }
    PopupManager.instance.open(tooltip, { owner: oldBadge })

    hidden.visible = false

    expect(hidden.validationBadge).toBeUndefined()
    expect(adornersOf(grid)).not.toContain(oldBadge)
    expect(oldBadge.parent).toBeUndefined()
    expect(oldBadge.owner).toBeUndefined()
    expect(closeTooltip).toHaveBeenCalledOnce()

    hidden.visible = true
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(hidden.validationBadge).toBeDefined()
    expect(hidden.validationBadge).not.toBe(oldBadge)
    expect(adornersOf(grid)).toEqual([hidden.validationBadge])
  })

  it.each([
    ['remove', true],
    ['remove', false],
    ['replace', true],
    ['replace', false],
    ['clear', true],
    ['clear', false],
  ] as const)('releases validation adorners for %s with attached=%s and permits reuse', (operation, attached) => {
    const owner = new PipelineOwner()
    const grid = new RenderFormPanel({ columns: 1 })
    const target = invalidField('目标字段')
    grid.addField(target)
    if (attached) grid.attach(owner)
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    const oldBadge = target.validationBadge!

    if (operation === 'remove') grid.removeField(target)
    else if (operation === 'replace') grid.replaceField(target, field('替换字段'))
    else grid.clearFields()

    expect(adornersOf(grid)).not.toContain(oldBadge)
    expect(oldBadge.parent).toBeUndefined()
    expect(oldBadge.owner).toBeUndefined()
    expect(target.parent).toBeUndefined()
    expect(target.owner).toBeUndefined()

    const nextOwner = new PipelineOwner()
    const nextGrid = new RenderFormPanel({ columns: 1 })
    nextGrid.addField(target)
    nextGrid.attach(nextOwner)
    nextGrid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(adornersOf(nextGrid)).toEqual([target.validationBadge])
    expect(target.validationBadge?.parent).toBe(nextGrid)
    expect(target.validationBadge?.owner).toBe(nextOwner)
  })

  it('keeps exactly one badge across container detach and reattach, then releases it on dispose', () => {
    const owner = new PipelineOwner()
    const grid = new RenderFormPanel({ columns: 1 })
    const target = invalidField('客户')
    grid.addField(target)
    grid.attach(owner)
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    const badge = target.validationBadge!

    grid.detach()
    expect(adornersOf(grid)).toEqual([badge])
    expect(badge.owner).toBeUndefined()

    grid.attach(owner)
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    expect(adornersOf(grid)).toEqual([badge])
    expect(badge.owner).toBe(owner)

    grid.dispose()
    expect(target.validationBadge).toBeUndefined()
    expect(badge.parent).toBeUndefined()
    expect(badge.owner).toBeUndefined()
  })

  it('uses automatic columns up to maxColumns and supports full-row fields', () => {
    const grid = new RenderFormPanel({
      columns: 'auto',
      maxColumns: 3,
      minColumnWidth: 180,
      columnGap: 12,
      rowGap: 8,
    })
    const first = field('客户')
    const second = field('部门')
    const summary = field('主诉')
    grid.addField(first)
    grid.addField(second)
    grid.addField(summary, { columnSpan: 'full' })

    grid.layout({ minWidth: 0, maxWidth: 720, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(first.size.width).toBe(232)
    expect(second.offset.x).toBe(244)
    expect(summary.offset.x).toBe(0)
    expect(summary.size.width).toBe(720)
    expect(summary.offset.y).toBe(first.size.height + 8)
    expect(grid.debugState()).toMatchObject({
      effectiveColumnCount: 3,
      placements: [
        { childIndex: 0, label: '客户', labelPlacement: 'inline', row: 0, column: 0, columnSpan: 1 },
        { childIndex: 1, label: '部门', labelPlacement: 'inline', row: 0, column: 1, columnSpan: 1 },
        { childIndex: 2, label: '主诉', labelPlacement: 'inline', row: 1, column: 0, columnSpan: 3 },
      ],
    })

    grid.layout({ minWidth: 0, maxWidth: 420, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    expect(grid.debugState().effectiveColumnCount).toBe(2)
    expect(summary.size.width).toBe(420)
  })

  it('adapts label placement from actual field width and honors field overrides', () => {
    const grid = new RenderFormPanel({
      columns: 'auto',
      maxColumns: 2,
      minColumnWidth: 180,
      labelPlacement: 'adaptive',
      labelPlacementBreakpoint: 250,
      columnGap: 12,
      rowGap: 8,
    })
    const automatic = field('自动标签')
    const forcedInline = field('强制行内')
    grid.addField(automatic)
    grid.addField(forcedInline, { labelPlacement: 'inline' })

    grid.layout({ minWidth: 0, maxWidth: 420, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })

    expect(automatic.resolvedLabelPlacement).toBe('top')
    expect(automatic.child!.offset.x).toBe(0)
    expect(automatic.child!.offset.y).toBeGreaterThan(0)
    expect(forcedInline.resolvedLabelPlacement).toBe('inline')
    expect(forcedInline.child!.offset.x).toBeGreaterThan(0)

    grid.layout({ minWidth: 0, maxWidth: 620, minHeight: 0, maxHeight: Infinity }, false, { theme: ImGuiDarkTheme })
    expect(automatic.resolvedLabelPlacement).toBe('inline')
  })

  it('owns structural changes and keeps the render tree attached consistently', () => {
    const owner = new PipelineOwner()
    const grid = new RenderFormPanel({ columns: 2 })
    const first = field('A')
    const second = field('B')
    const replacement = field('C')
    grid.addField(first)
    grid.attach(owner)

    grid.insertField(0, second, { columnSpan: 2 })
    expect(grid.children).toEqual([second, first])
    expect(second.parent).toBe(grid)
    expect(second.owner).toBe(owner)
    expect(grid.getFieldData(second)).toEqual({ columnSpan: 2 })

    expect(grid.moveField(first, 0)).toBe(true)
    expect(grid.children).toEqual([first, second])
    expect(grid.setFieldData(first, { columnSpan: 'full' })).toBe(true)
    expect(grid.replaceField(second, replacement)).toBe(true)
    expect(second.parent).toBeUndefined()
    expect(second.owner).toBeUndefined()
    expect(replacement.parent).toBe(grid)
    expect(replacement.owner).toBe(owner)

    expect(grid.removeField(first)).toBe(true)
    expect(first.parent).toBeUndefined()
    expect(first.owner).toBeUndefined()
    expect(grid.removeField(first)).toBe(false)
  })

  it('rejects duplicate fields and fields owned by another parent', () => {
    const firstGrid = new RenderFormPanel()
    const secondGrid = new RenderFormPanel()
    const first = field('A')
    firstGrid.addField(first)

    expect(() => firstGrid.addField(first)).toThrow(/same field/)
    expect(() => secondGrid.addField(first)).toThrow(/already has a parent/)
  })

  it('preserves theme gap fallback by exposing undefined until explicitly overridden', () => {
    const grid = new RenderFormPanel()

    expect(grid.columnGap).toBeUndefined()
    expect(grid.rowGap).toBeUndefined()

    grid.columnGap = 0
    grid.rowGap = 0
    expect(grid.columnGap).toBe(0)
    expect(grid.rowGap).toBe(0)
  })

  it('normalizes invalid responsive layout numbers without producing invalid geometry', () => {
    const grid = new RenderFormPanel({
      columns: 'auto',
      minColumnWidth: Number.NaN,
      labelPlacement: 'adaptive',
      labelPlacementBreakpoint: Number.POSITIVE_INFINITY,
      columnGap: Number.NaN,
      rowGap: -8,
    })
    grid.addField(field('客户'))

    expect(grid.minColumnWidth).toBe(220)
    expect(grid.labelPlacementBreakpoint).toBe(280)
    expect(grid.columnGap).toBeUndefined()
    expect(grid.rowGap).toBe(0)

    grid.minColumnWidth = Number.NEGATIVE_INFINITY
    grid.labelPlacementBreakpoint = Number.NaN
    grid.columnGap = -12
    grid.rowGap = Number.NaN
    grid.layout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 200 }, false, { theme: ImGuiDarkTheme })

    expect(grid.minColumnWidth).toBe(220)
    expect(grid.labelPlacementBreakpoint).toBe(280)
    expect(grid.columnGap).toBe(0)
    expect(grid.rowGap).toBeUndefined()
    expect(grid.debugState().effectiveColumnCount).toBe(1)
    expect(Number.isFinite(grid.size.width)).toBe(true)
    expect(Number.isFinite(grid.size.height)).toBe(true)
  })
})

describe('FormPanel editor alignment', () => {
  it('keeps a multiline editor out of the adjacent feedback area', () => {
    const panel = new RenderFormPanel({ columns: 2 })
    const first = field('A')
    const area = new RenderTextArea({ value: '初稿' })
    panel.addField(first)
    panel.addField(new RenderFormField({ label: 'B', child: area }))
    const bounds = { minWidth: 0, maxWidth: 640, minHeight: 0, maxHeight: Infinity }
    panel.layout(bounds)
    const original = { ...area.size }
    const origin = area.globalOffset.y
    first.helperText = '第一行\n第二行'
    panel.layout(bounds)
    expect(area.size).toEqual(original)
    expect(area.globalOffset.y).toBe(origin)
    expect(panel.size.height).toBeGreaterThan(original.height)
    panel.dispose()
  })

  it('reserves the tallest label, editor and feedback independently', () => {
    const panel = new RenderFormPanel({ columns: 2 })
    const left = new RenderFormField({ label: 'A', child: new FixedBox(100, 28), validationDisplay: 'inline' })
    const right = new RenderFormField({ label: 'B', child: new FixedBox(100, 34) })
    const next = field('C')
    panel.addField(left)
    panel.addField(right, { labelPlacement: 'top' })
    panel.addField(next)
    const layout = () => {
      panel.layout({ minWidth: 0, maxWidth: 640, minHeight: 0, maxHeight: Infinity })
      expect(left.child!.globalOffset.y + 14).toBe(right.child!.globalOffset.y + 17)
      return next.offset.y
    }
    const original = layout()
    const y = left.child!.globalOffset.y
    left.helperText = '提示'
    const withHelp = layout()
    expect(withHelp).toBeGreaterThan(original)
    left.message = '错误第一行\n错误第二行'
    expect(layout()).toBeGreaterThan(withHelp)
    expect(left.child!.globalOffset.y).toBe(y)
    left.message = ''
    expect(layout()).toBe(withHelp)
    left.helperText = ''
    expect(layout()).toBe(original)
    panel.dispose()
  })
})
