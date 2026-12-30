import { describe, expect, it, vi } from 'vitest'
import { ImGuiDarkTheme } from '../../theme/default_theme'
import { GridViewport } from './grid_viewport'
import type { GridColumnDef } from './grid_types'

interface RowData {
  id: number
  name: string
  qty: number
}

const columns: GridColumnDef<RowData>[] = [
  { key: 'id', title: 'ID', type: 'number', width: 40, fixed: true },
  { key: 'name', title: 'Name', type: 'text', width: 100, fixed: true },
  { key: 'qty', title: 'Qty', type: 'number', width: 80 },
]

describe('GridViewport', () => {
  it.each([false, true])('ignores fractional noise but keeps real overflow with pinned columns=%s', pinned => {
    const cols: GridColumnDef<RowData>[] = Array.from({ length: 6 }, (_, i) => ({
      key: 'c' + i, title: 'Column ' + i, type: 'text',
      pinned: pinned && i === 0 ? 'left' : pinned && i === 5 ? 'right' : false,
    }))
    const viewport = new GridViewport<RowData>({ rowHeight: 30, headerHeight: 30, autoHorizontalGutter: true })
    const gutter = viewport.scrollbarWidth(ImGuiDarkTheme)
    for (const width of [385, 384, 385]) {
      viewport.performLayout({ minWidth: 0, maxWidth: width + gutter, minHeight: 0, maxHeight: 180 }, ImGuiDarkTheme, cols)
      viewport.clampScrollOffsets(cols, 40)
      const overflow = width < 385
      expect(viewport.canScrollX(cols)).toBe(overflow)
      expect(viewport.viewHeight).toBe(150 - (overflow ? gutter : 0))
      expect(viewport.hScrollbarGeometry({ x: 0, y: 0 }, cols).maxScroll).toBeCloseTo(385 - width)
      expect(viewport.scrollByWheel(cols, 40, 1, 0)).toBe(overflow ? 'moved' : 'bubble')
      expect(viewport.scrollX).toBe(overflow ? 1 : 0)
    }
  })

  it('shares visible geometry across sections and invalidates it on scroll, resize and reorder', () => {
    const v = new GridViewport({ rowHeight: 24 })
    const cols: GridColumnDef[] = Array.from({ length: 256 }, (_, i) => ({
      type: 'text', key: 'c' + i, title: String(i), width: 88.5, fixed: i === 0,
      pinned: i === 255 ? 'right' : undefined,
    }))
    const bounds = { minWidth: 0, maxWidth: 410, minHeight: 0, maxHeight: 200 }
    v.performLayout(bounds, ImGuiDarkTheme, cols)
    const origin = { x: 8.5, y: 0 }
    const check = () => {
      const clips = v.visibleColumnClips(cols, origin.x)
      expect(clips.map(c => c.colIndex)).toEqual(cols.flatMap((_, i) =>
        v.visibleCellRect(cols, origin.x, i).w > 0 ? [i] : []))
      for (const c of clips) {
        expect(v.colAtX(c.clipX + c.clipW / 2, origin, cols)).toBe(c.colIndex)
      }
      return clips
    }
    const first = check()
    expect(v.visibleColumnClips(cols, origin.x)).toBe(first)
    v.setScrollX(cols, 10000.25)
    expect(check()).not.toBe(first)
    const widths = [...v.colWidths]
    widths[0] = 125
    v.replaceColumnWidths(widths)
    expect(check()[0]?.clipW).toBe(125)
    widths[0] = 50
    expect(v.colWidths[0]).toBe(125)
    expect(v.colX(1)).toBe(125)
    expect(check()[0]?.clipW).toBe(125)
    v.performLayout({ ...bounds, maxWidth: 135 }, ImGuiDarkTheme, cols)
    check()
    v.resetColumnWidths()
    expect(v.totalContentWidth()).toBe(0)
    expect(v.visibleColumnClips(cols, origin.x)).toEqual([])
  })

  it('only queries the relevant axis at a wheel boundary', () => {
    const viewport = new GridViewport<RowData>({ rowHeight: 24, headerHeight: 28 })
    viewport.performLayout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 200 }, ImGuiDarkTheme, columns)
    const horizontal = vi.spyOn(viewport, 'canScrollX')
    const vertical = vi.spyOn(viewport, 'canScrollY')
    expect(viewport.scrollByWheel(columns, 100, 0, 12)).toBe('moved')
    expect(vertical).not.toHaveBeenCalled()
    expect(viewport.scrollByWheel(columns, 100, 0, -12)).toBe('moved')
    expect(viewport.scrollByWheel(columns, 100, 0, -12)).toBe('contained')
    expect(viewport.scrollByWheel(columns, 1, 0, -12)).toBe('bubble')
    expect(horizontal).not.toHaveBeenCalled()
  })

  it('computes fixed regions and cell rectangles consistently', () => {
    const viewport = new GridViewport<RowData>({ rowHeight: 24, headerHeight: 28 })
    viewport.performLayout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 200 }, ImGuiDarkTheme, columns)

    expect(viewport.fixedColumnCount(columns)).toBe(2)
    expect(viewport.fixedContentWidth(columns)).toBe(140)
    expect(viewport.fixedRegionWidth(columns)).toBe(140)
    expect(viewport.cellGlobalRect(columns, { x: 10, y: 20 }, 2, 0)).toEqual({
      x: 10,
      y: 96,
      w: 40,
      h: 24,
    })
  })

  it('clamps vertical and horizontal scrolling to the viewport bounds', () => {
    const viewport = new GridViewport<RowData>({ rowHeight: 24, headerHeight: 28 })
    viewport.performLayout({ minWidth: 0, maxWidth: 220, minHeight: 0, maxHeight: 140 }, ImGuiDarkTheme, columns)

    viewport.setScrollY(20, 999)
    viewport.setScrollX(columns, 999)

    expect(viewport.scrollY).toBeGreaterThan(0)
    expect(viewport.scrollY).toBeLessThanOrEqual(viewport.totalContentHeight(20))
    expect(viewport.scrollX).toBeGreaterThanOrEqual(0)
    expect(viewport.scrollX).toBeLessThanOrEqual(viewport.scrollableContentWidth(columns))
  })

  it('clips partially hidden scrollable cells against the fixed column region', () => {
    const wideColumns: GridColumnDef<RowData>[] = [
      { key: 'id', title: 'ID', type: 'number', width: 100, fixed: true },
      { key: 'name', title: 'Name', type: 'text', width: 100 },
      { key: 'qty', title: 'Qty', type: 'number', width: 100 },
      { key: 'active' as keyof RowData & string, title: 'Active', type: 'text', width: 100 },
    ]
    const viewport = new GridViewport<RowData>({ rowHeight: 24, headerHeight: 28 })
    viewport.performLayout({ minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 140 }, ImGuiDarkTheme, wideColumns)

    viewport.setScrollX(wideColumns, 30)

    expect(viewport.cellX(wideColumns, 0, 1)).toBe(70)
    expect(viewport.visibleCellRect(wideColumns, 0, 1)).toEqual({
      x: 100,
      w: 70,
    })
  })

  it('accounts for the filter row in body geometry and hit testing', () => {
    const viewport = new GridViewport<RowData>({ rowHeight: 20, headerHeight: 20, filterRowHeight: 24 })
    viewport.performLayout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 120 }, ImGuiDarkTheme, columns)

    expect(viewport.headerSectionHeight).toBe(44)
    expect(viewport.viewHeight).toBe(120 - 44 - viewport.scrollbarWidth(ImGuiDarkTheme))
    expect(viewport.cellGlobalRect(columns, { x: 10, y: 10 }, 1, 1)).toEqual({
      x: 50,
      y: 74,
      w: 100,
      h: 20,
    })
    expect(viewport.rowAtY(53, { x: 10, y: 10 }, 3)).toBe(-1)
    expect(viewport.rowAtY(55, { x: 10, y: 10 }, 3)).toBe(0)
    expect(viewport.filterRowColAt({ x: 55, y: 32 }, { x: 10, y: 10 }, columns)).toBe(1)
  })

  it('does not resolve rows below the grid body viewport', () => {
    const viewport = new GridViewport<RowData>({ rowHeight: 20, headerHeight: 20, filterRowHeight: 20 })
    viewport.performLayout({ minWidth: 0, maxWidth: 320, minHeight: 0, maxHeight: 120 }, ImGuiDarkTheme, columns)
    viewport.setScrollY(50, 300)

    const globalOffset = { x: 10, y: 10 }
    const bodyY = globalOffset.y + viewport.headerSectionHeight
    const bodyBottom = bodyY + viewport.viewHeight

    expect(viewport.rowAtY(bodyY, globalOffset, 50)).toBeGreaterThanOrEqual(0)
    expect(viewport.rowAtY(bodyBottom - 1, globalOffset, 50)).toBeGreaterThanOrEqual(0)
    expect(viewport.rowAtY(bodyBottom, globalOffset, 50)).toBe(-1)
    expect(viewport.rowAtY(bodyBottom + viewport.scrollbarWidth(ImGuiDarkTheme) / 2, globalOffset, 50)).toBe(-1)
  })

  it('fits a whole page without shrinking below the configured row height', () => {
    const viewport = new GridViewport<RowData>({ fitRows: 10, rowHeight: 32, headerHeight: 40, reserveScrollbars: false })
    for (const [height, expected] of [[762, 72], [340, 32], [540, 50]] as const) {
      viewport.performLayout({ minWidth: 0, maxWidth: 1200, minHeight: 0, maxHeight: height }, ImGuiDarkTheme, columns)
      expect(viewport.rowHeight).toBe(expected)
    }
  })

  it('redistributes stretch space after honoring unequal minimum widths', () => {
    const viewport = new GridViewport<RowData>({ rowHeight: 20, headerHeight: 20, reserveScrollbars: false })
    const columns: GridColumnDef<RowData>[] = [
      { key: 'id', title: 'ID', type: 'text', widthMode: 'fixed', width: 70 },
      { key: 'name', title: 'Name', type: 'text', widthMode: 'stretch', minWidth: 180 },
      { key: 'qty', title: 'Qty', type: 'number', widthMode: 'stretch', minWidth: 70 },
    ]
    for (const [width, expected] of [[350, [70, 180, 100]], [310, [70, 180, 70]], [470, [70, 200, 200]]] as const) {
      viewport.performLayout({ minWidth: 0, maxWidth: width, minHeight: 0, maxHeight: 120 }, ImGuiDarkTheme, columns)
      expect(viewport.colWidths).toEqual(expected)
    }
  })

  it('applies column width modes during layout', () => {
    const widthModeColumns: GridColumnDef<RowData>[] = [
      { key: 'id', title: 'ID', type: 'number', width: 50, widthMode: 'fixed' },
      { key: 'name', title: 'Name', type: 'text', widthMode: 'autoContent' },
      { key: 'qty', title: 'Qty', type: 'number', minWidth: 70, widthMode: 'stretch' },
    ]
    const viewport = new GridViewport<RowData>({ rowHeight: 20, headerHeight: 20 })

    viewport.performLayout(
      { minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 120 },
      ImGuiDarkTheme,
      widthModeColumns,
      { preferredWidth: column => column.key === 'name' ? 120 : 0 },
    )

    const availableWidth = 300 - viewport.scrollbarWidth(ImGuiDarkTheme)
    expect(viewport.colWidths[0]).toBe(50)
    expect(viewport.colWidths[1]).toBe(120)
    expect(viewport.colWidths[2]).toBe(Math.max(70, availableWidth - 170))
    expect(viewport.resizeColAt(
      { x: 50, y: 10 },
      { x: 0, y: 0 },
      widthModeColumns,
      true,
    )).toBe(-1)
  })

  it('scrolls ordinary columns into the center viewport with nearest alignment', () => {
    const revealColumns: GridColumnDef<RowData>[] = [
      { key: 'id', title: 'ID', type: 'number', width: 80, fixed: true },
      { key: 'name', title: 'Name', type: 'text', width: 100 },
      { key: 'qty', title: 'Qty', type: 'number', width: 100 },
      { key: 'extra' as keyof RowData & string, title: 'Extra', type: 'text', width: 100 },
      { key: 'tail' as keyof RowData & string, title: 'Tail', type: 'text', width: 80, pinned: 'right' },
    ]
    const viewport = new GridViewport<RowData>({ rowHeight: 20, headerHeight: 20 })
    viewport.performLayout(
      { minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 120 },
      ImGuiDarkTheme,
      revealColumns,
    )

    expect(viewport.scrollToColumn(revealColumns, 3)).toBe(true)
    const rightAlignedScroll = viewport.scrollX
    const visible = viewport.visibleCellRect(revealColumns, 0, 3)
    expect(visible.w).toBe(viewport.colWidths[3])
    expect(rightAlignedScroll).toBeGreaterThan(0)
    expect(viewport.scrollToColumn(revealColumns, 3)).toBe(false)
    expect(viewport.scrollX).toBe(rightAlignedScroll)

    expect(viewport.scrollToColumn(revealColumns, 1)).toBe(true)
    expect(viewport.scrollX).toBe(0)
  })

  it('does not horizontally scroll pinned columns or an already visible oversized column', () => {
    const revealColumns: GridColumnDef<RowData>[] = [
      { key: 'id', title: 'ID', type: 'number', width: 80, fixed: true },
      { key: 'name', title: 'Name', type: 'text', width: 260 },
      { key: 'qty', title: 'Qty', type: 'number', width: 100 },
      { key: 'extra' as keyof RowData & string, title: 'Extra', type: 'text', width: 200 },
      { key: 'tail' as keyof RowData & string, title: 'Tail', type: 'text', width: 80, pinned: 'right' },
    ]
    const viewport = new GridViewport<RowData>({ rowHeight: 20, headerHeight: 20 })
    viewport.performLayout(
      { minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 120 },
      ImGuiDarkTheme,
      revealColumns,
    )

    expect(viewport.scrollToColumn(revealColumns, 1)).toBe(false)
    expect(viewport.scrollX).toBe(0)
    expect(viewport.scrollToColumn(revealColumns, 0)).toBe(false)
    expect(viewport.scrollToColumn(revealColumns, 4)).toBe(false)
    expect(viewport.scrollX).toBe(0)

    viewport.setScrollX(revealColumns, 999)
    const before = viewport.scrollX
    expect(viewport.scrollToColumn(revealColumns, 1)).toBe(true)
    expect(viewport.scrollX).toBeLessThan(before)
    expect(viewport.scrollToColumn(revealColumns, 1)).toBe(false)
  })

  it('scrolls an oversized column by a cell-local point without changing pinned columns', () => {
    const revealColumns: GridColumnDef<RowData>[] = [
      { key: 'id', title: 'ID', type: 'number', width: 80, fixed: true },
      { key: 'name', title: 'Name', type: 'text', width: 260 },
      { key: 'qty', title: 'Qty', type: 'number', width: 100 },
      { key: 'tail' as keyof RowData & string, title: 'Tail', type: 'text', width: 80, pinned: 'right' },
    ]
    const viewport = new GridViewport<RowData>({ rowHeight: 20, headerHeight: 20 })
    viewport.performLayout(
      { minWidth: 0, maxWidth: 300, minHeight: 0, maxHeight: 120 },
      ImGuiDarkTheme,
      revealColumns,
    )
    viewport.setScrollX(revealColumns, 200)

    expect(viewport.scrollToColumnPoint(revealColumns, 1, 40, { start: 8, end: 8 })).toBe(true)
    expect(viewport.scrollX).toBe(32)
    expect(viewport.scrollToColumnPoint(revealColumns, 1, 40, { start: 8, end: 8 })).toBe(false)
    expect(viewport.scrollToColumnPoint(revealColumns, 1, 250, { start: 8, end: 8 })).toBe(true)
    const centerWidth = 300 - 80 - 80 - ImGuiDarkTheme.scrollbarSize
    expect(viewport.scrollX).toBe(250 + 8 - centerWidth)
    expect(viewport.scrollToColumnPoint(revealColumns, 1, 250, { start: 8, end: 8 })).toBe(false)
    expect(viewport.scrollToColumnPoint(revealColumns, 0, 40)).toBe(false)
    expect(viewport.scrollToColumnPoint(revealColumns, 3, 40)).toBe(false)
  })
})
