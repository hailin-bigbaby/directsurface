// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { FocusManager } from '../../core/focus_manager'
import { InputComposer } from '../../core/input_composer'
import { PopupManager } from '../../core/popup_manager'
import { PaintContext } from '../../rendering/paint_context'
import { DrawList } from '../../rendering/draw_list'
import { ImGuiDarkTheme, ImGuiLightTheme } from '../../theme/default_theme'
import { rgba } from '../../theme/theme'
import { RenderDataGrid } from '../grid_view'
import { RenderTreeGrid } from '../tree_grid'
import { RenderPropertyGrid } from '../property_grid'

const rows = Array.from({ length: 40 }, (_, i) => ({ name: 'r' + i, group: 'group', value: String(i) }))
const origin = { x: 0, y: 0 }
const bounds = { minWidth: 360, maxWidth: 360, minHeight: 180, maxHeight: 180 }
const move = { position: { x: 65, y: 65 }, type: 'move' as const, pointerId: 1, buttons: 0 }

function canvas() {
  const ctx = {
    beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), arc: vi.fn(),
    roundRect: vi.fn(), rect: vi.fn(), fill: vi.fn(), stroke: vi.fn(), fillRect: vi.fn(),
    strokeRect: vi.fn(), save: vi.fn(), restore: vi.fn(), clip: vi.fn(), fillText: vi.fn(),
    measureText: (text: string) => ({ width: text.length * 8 }),
  } as unknown as CanvasRenderingContext2D
  return new PaintContext(ctx, ImGuiDarkTheme)
}

function make(fail = false) {
  const options = {
    columns: [{ key: 'name' as const, title: 'Name', type: 'text' as const, width: 200 }],
    appearance: 'flush' as const, rowHeight: 24, headerHeight: 24,
    resolveCellStyle: vi.fn(() => { if (fail) throw Error('cell'); return null }),
  }
  const data = new RenderDataGrid({ ...options, rows })
  const tree = new RenderTreeGrid({ ...options, treeColumnKey: 'name', roots: rows.map(row => ({ key: row.name, row })) })
  const props = new RenderPropertyGrid({ rows, appearance: 'flush', rowHeight: 24, groupHeight: 24 })
  const grids = [data, tree, props]
  for (const g of grids) g.layout(bounds, false, { theme: ImGuiLightTheme })
  return { grids, data, tree, props, resolve: options.resolveCellStyle }
}

afterEach(() => {
  PopupManager.disposeInstance()
  FocusManager.disposeInstance()
  InputComposer.disposeInstance()
  vi.restoreAllMocks()
})

it('unwinds frame and body clips when an external cell callback throws', () => {
  const { data, tree, grids } = make(true)
  try {
    for (const g of [data, tree]) {
      const context = canvas()
      expect(() => g.paint(context, origin)).toThrow('cell')
      expect(context.ctx.restore).toHaveBeenCalledTimes(vi.mocked(context.ctx.save).mock.calls.length)
    }
  } finally { grids.forEach(g => g.dispose()) }
})

it('leaves flush backgrounds and outer edges to the host and passes the paint theme to style callbacks', () => {
  const { grids, resolve } = make()
  const background = rgba(52, 64, 80)
  const fill = vi.spyOn(DrawList.prototype, 'fillRect')
  const stroke = vi.spyOn(DrawList.prototype, 'strokeRect')
  try {
    for (const grid of grids) {
      const context = canvas()
      resolve.mockClear()
      context.withSurface({ kind: 'composed', background }, () => grid.paint(context, origin))
      if (!(grid instanceof RenderPropertyGrid)) {
        expect(resolve).toHaveBeenCalledWith(expect.objectContaining({ theme: context.theme, backgroundColor: background }))
      }
    }
    for (const spy of [fill, stroke]) {
      expect(spy.mock.calls.some(([x,y,w,h]) => !x && !y && w === 360 && h === 180)).toBe(false)
    }
  } finally { grids.forEach(g => g.dispose()) }
})

it.each(['hide', 'detach'])('discards stale pointer coordinates on %s', action => {
  const { grids, data, tree, props } = make()
  try {
    for (const grid of grids) {
      grid.onPointerMove(move)
      if (action === 'hide') {
        grid.visible = false
        grid.visible = true
      } else grid.detach()
      grid.applyScroll({ ...move, type: 'wheel', deltaX: 0, deltaY: 72 })
    }
    expect([data.interaction.hoveredItemIndex, tree['_hoveredItemIndex'], props['_hoveredIndex']]).toEqual([-1, -1, -1])
  } finally { grids.forEach(g => g.dispose()) }
})

it('re-hits a stationary pointer after scroll and forgets it on leave', () => {
  const { grids, data, tree, props } = make()
  const indices = () => [data.interaction.hoveredItemIndex, tree['_hoveredItemIndex'], props['_hoveredIndex']]
  const scroll = () => grids.forEach(g => g.applyScroll({ ...move, type: 'wheel', deltaX: 0, deltaY: 72 }))
  try {
    grids.forEach(g => g.onPointerMove(move))
    const before = indices()
    scroll()
    expect(indices()).toEqual(before.map(i => i + 3))
    grids.forEach(g => g.onPointerLeave(move))
    scroll()
    expect(indices()).toEqual([-1, -1, -1])
  } finally { grids.forEach(g => g.dispose()) }
})
