import { RenderStackPanel } from '../layout/render_flex'
import type { RenderBox } from '../layout/render_box'
import { RenderText } from './basic'
import { RenderBorder } from './border'
import { RenderIcon } from './icon'
import { RenderPropertyGrid, type RenderPropertyGridOptions } from './property_grid'
import { RenderSearchBox } from './search_box'
import { RenderSegmentedControl } from './segmented_control'

/** Composes the existing property editors with a searchable, sortable inspector. */
export class RenderPropertyInspector extends RenderStackPanel {
  static override debugTypeName = 'RenderPropertyInspector'
  readonly grid: RenderPropertyGrid
  readonly subtitle: RenderText

  constructor(options: RenderPropertyGridOptions & {
    title?: string
    subtitle?: string
    objectSelector?: RenderBox
  } = {}) {
    super({ spacing: 8, crossAxisAlignment: 'stretch' })
    const header = new RenderStackPanel({ orientation: 'horizontal', crossAxisAlignment: 'center', spacing: 8 })
    header.addChild(new RenderIcon({ name: 'options', size: 18 }))
    header.addChild(new RenderText(options.title ?? '属性检查器', { role: 'title', overflow: 'ellipsis' }), 1)
    this.subtitle = new RenderText(options.subtitle ?? '', { role: 'secondary', size: 'small' })
    header.addChild(this.subtitle)
    this.addChild(new RenderBorder({ child: header, background: 'muted', material: 'glass', padding: 9 }))
    if (options.objectSelector) this.addChild(options.objectSelector)

    this.grid = new RenderPropertyGrid({ showDescriptionPanel: true, ...options, inspector: true })
    let query = ''
    let alphabetical = false
    const toolbar = new RenderStackPanel({ orientation: 'horizontal', crossAxisAlignment: 'center', spacing: 8 })
    const search = new RenderSearchBox({
      value: '', placeholder: '搜索属性', clearable: true,
      onChange: value => {
        if (this.grid.setView(value, alphabetical)) query = value
        else search.value = query
      },
    })
    const order = new RenderSegmentedControl({
      value: 'group',
      options: [{ value: 'group', label: '分类' }, { value: 'alpha', label: 'A–Z' }],
      onChange: value => {
        if (this.grid.setView(query, value === 'alpha')) alphabetical = value === 'alpha'
        else order.value = alphabetical ? 'alpha' : 'group'
      },
    })
    order.width = 94
    toolbar.addChild(search, 1)
    toolbar.addChild(order)
    this.addChild(toolbar)
    this.addChild(this.grid, 1)
  }
}
