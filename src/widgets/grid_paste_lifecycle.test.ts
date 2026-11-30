import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RenderDataGrid } from './grid_view'
import { ImGuiLightTheme } from '../theme/default_theme'
import { FocusManager } from '../core/focus_manager'
import { InputComposer } from '../core/input_composer'
import { PopupManager } from '../core/popup_manager'
import { GridDataModel } from './grid/grid_data_model'
let clipboardText = ''
const live = new Set<RenderDataGrid<any>>()
function layout(grid: RenderDataGrid<any>) {
  grid.layout({minWidth:0,maxWidth:320,minHeight:0,maxHeight:150},false,{theme:ImGuiLightTheme})
}
function createGrid(rows: any[]) {
  const grid = new RenderDataGrid({rows, editable:true, columns:[
    {key:'id',title:'ID',type:'number'},{key:'name',title:'Name',type:'text'},
    {key:'qty',title:'Qty',type:'number'},{key:'active',title:'Active',type:'boolean'},
  ]})
  live.add(grid)
  return grid
}
beforeEach(() => {
  clipboardText = ''
  vi.stubGlobal('navigator',{clipboard:{readText:vi.fn(()=>Promise.resolve(clipboardText)),writeText:vi.fn(()=>Promise.resolve())}})
})
afterEach(() => {
  for(const grid of live) grid.dispose()
  live.clear(); PopupManager.disposeInstance(); FocusManager.disposeInstance(); InputComposer.disposeInstance()
  vi.unstubAllGlobals(); vi.restoreAllMocks()
})
  it.each(['reselect', 'detach', 'dispose'] as const)('handles a pending CRLF paste after %s', async action => {
    const rows = [
      { id: 1, name: 'Alpha', qty: 2, active: true },
      { id: 2, name: 'Beta', qty: 4, active: false },
    ]
    const grid = createGrid(rows)
    layout(grid)
    let finish!: (text: string) => void
    vi.mocked(navigator.clipboard.readText).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    grid.setSelectedRows([0])
    grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
    if (action === 'reselect') grid.setSelectedRows([1])
    else grid[action]()
    finish('Name\tQty\r\nChanged\t7')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(rows.map(row => [row.name, row.qty])).toEqual([
      action === 'reselect' ? ['Changed', 7] : ['Alpha', 2], ['Beta', 4],
    ])
    if (action !== 'dispose') grid.dispose()
  })

  it.each([true, false])('resolves a pending paste by row key after object reuse (original key retained: %s)', async retained => {
    const recycled = { id: 1, name: 'First' }
    const replacement = { ...recycled }
    const grid = new RenderDataGrid({
      rows: [recycled], rowKey: 'id', editable: true,
      columns: [{ key: 'name', title: 'Name', type: 'text' }],
    })
    try {
      layout(grid)
      grid.setSelectedRows([0])
      clipboardText = 'Name\nChanged'
      grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
      Object.assign(recycled, { id: 3, name: 'Third' })
      grid.rows = retained ? [recycled, replacement] : [recycled]
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(recycled.name).toBe('Third')
      expect(replacement.name).toBe(retained ? 'Changed' : 'First')
    } finally { grid.dispose() }
  })

  it('continues a multi-column paste when the paste itself renames the row', async () => {
    const row = { id: 'old', name: 'First' }
    const grid = new RenderDataGrid({
      rows: [row], rowKey: r => r.id, editable: true,
      columns: [{ key: 'id', title: 'ID', type: 'text' }, { key: 'name', title: 'Name', type: 'text' }],
    })
    try {
      layout(grid)
      grid.setSelectedRows([0])
      clipboardText = 'ID\tName\nnew\tChanged'
      grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(row).toEqual({ id: 'new', name: 'Changed' })
    } finally { grid.dispose() }
  })

  it('skips ambiguous unkeyed references and preserves the other paste offsets', async () => {
    const shared = { name: 'Shared' }, unique = { name: 'Unique' }
    const grid = new RenderDataGrid({
      rows: [shared, shared, unique], editable: true, columns: [{ key: 'name', title: 'Name', type: 'text' }],
    })
    try {
      layout(grid)
      grid.setSelectedRows([0, 2])
      clipboardText = 'Name\nSkipped\nChanged'
      grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
      await new Promise(resolve => setTimeout(resolve, 0))
      expect([shared.name, unique.name]).toEqual(['Shared', 'Changed'])
    } finally { grid.dispose() }
  })

  it.each(['duplicate', 'append-duplicate', 'move', 'remove'] as const)(
    'rechecks an unkeyed paste target after %s', async action => {
      const a = { name: 'A' }, b = { name: 'B' }
      const grid = new RenderDataGrid({
        rows: [a, b], editable: true, columns: [{ key: 'name', title: 'Name', type: 'text' }],
      })
      try {
        layout(grid)
        grid.setSelectedRows([0, 1])
        clipboardText = 'Name\nChanged A\nChanged B'
        grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
        if (action === 'duplicate') grid.rows = [a, b, a]
        if (action === 'append-duplicate') grid.addRows([a])
        if (action === 'move') grid.rows = [b, a]
        if (action === 'remove') grid.rows = [b]
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(a.name).toBe(action === 'move' ? 'Changed A' : 'A')
        expect(b.name).toBe('Changed B')
      } finally { grid.dispose() }
    },
  )

  it('stops a multi-column paste if the first cell write makes its row ambiguous', async () => {
    const row = { first: 'A', second: 'B' }
    const grid = new RenderDataGrid({
      rows: [row], editable: true,
      columns: [{ key: 'first', title: 'First', type: 'text' }, { key: 'second', title: 'Second', type: 'text' }],
      onCellChange: (_row, key) => { if (key === 'first') grid.addRows([row]) },
    })
    try {
      layout(grid)
      grid.setSelectedRows([0])
      clipboardText = 'First\tSecond\nChanged\tSkipped'
      grid.onKeyDown(new KeyboardEvent('keydown', { key: 'v', ctrlKey: true }))
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(grid.rows).toHaveLength(2)
      expect(row).toEqual({ first: 'Changed', second: 'B' })
    } finally { grid.dispose() }
  })


it('invalidates width-dependent quick filter results after interactive widths change', () => {
  const model = new GridDataModel({rows:[{name:'A'}],columns:[{key:'name',title:'Name',width:80}],quickFilter:'wide',
    getCellDisplayText:({column})=>(column.width ?? 0)>=100?'wide':'narrow'})
  try {
    expect(model.visibleRows()).toHaveLength(0)
    model.setInteractiveColumnWidths(new Map([['name',120]]))
    expect(model.visibleRows()).toHaveLength(1)
    expect(model.columns[0]?.widthMode).toBe('interactive')
  } finally {model.dispose()}
})
