import {
  Application,
  CommandManager,
  RenderCommandButton,
  RenderCommandToolbar,
  RenderTreeGrid,
  type ButtonVariant,
  type FormFieldTextAlign,
  GraphiteDarkTheme,
  SilverLightTheme,
  RenderAdaptiveGridPanel,
  RenderBadge,
  RenderButton,
  RenderCard,
  RenderComboBox,
  RenderFormField,
  RenderIconPicker,
  RenderNavigationMenu,
  RenderDataGrid,
  RenderLineChart,
  RenderNumberInput,
  RenderTextArea,
  RenderTokenEdit,
  RenderPage,
  RenderParagraph,
  RenderProgressBar,
  RenderPopover,
  RenderScrollViewer,
  RenderSegmentedControl,
  RenderSlider,
  RenderStackPanel,
  RenderSwitch,
  RenderTabs,
  RenderText,
  RenderTextBox,
  RenderWindow,
  RenderWrapPanel,
  loadDirectSurfaceFonts,
  type AppHost,
  type RenderBox,
} from 'directsurface'
import { createChartExamples } from './chart_examples'
import { createWorkbenchPage } from './workbench_page'
import { createCanvasWorkspacePage } from './canvas_workspace_page'
import { WorkbenchStore } from './workbench_model'
import { workspaceNavigation } from './workspace_navigation'

function column(children: RenderBox[], spacing = 12): RenderStackPanel {
  const panel = new RenderStackPanel({ orientation: 'vertical', spacing, crossAxisAlignment: 'stretch' })
  for (const child of children) panel.addChild(child)
  return panel
}

function page(children: RenderBox[]): RenderStackPanel {
  const content = new RenderStackPanel({
    orientation: 'vertical',
    padding: 24,
    spacing: 20,
    crossAxisAlignment: 'stretch',
  })
  for (const child of children) content.addChild(child)
  return content
}

function commandPreview(): RenderCard {
  const manager = new CommandManager()
  const result = new RenderText('Choose a style and try either Save action.')
  let count = 0
  manager.register({
    id: 'save', title: 'Save', icon: 'document',
    execute: ({ trigger }) => { result.text = `Saved ${++count} times · ${trigger}` },
  })
  const button = new RenderCommandButton({ commandId: 'save', commandManager: manager, variant: 'primary' })
  const bar = new RenderCommandToolbar({ commandManager: manager, groups: [] })
  function apply(variant: ButtonVariant): void {
    button.variant = variant
    bar.setCommandGroups([{ id: 'file', slot: 'leading', items: [
      { kind: 'command', commandId: 'save', variant, icon: 'save' },
    ] }])
  }
  apply('primary')
  const variants: ButtonVariant[] = ['default', 'primary', 'success', 'warning', 'danger', 'text', 'link']
  const choice = new RenderComboBox({
    value: 'primary', options: variants.map(value => ({ label: value, value })),
    onChange: value => { const next = variants.find(v => v === value); if (next) apply(next) },
  })
  const row = new RenderWrapPanel({ spacing: 12, runSpacing: 8 })
  row.addChild(bar)
  row.addChild(button)
  class PreviewCard extends RenderCard {
    override dispose(): void {
      try { super.dispose() } finally { manager.dispose() }
    }
  }
  return new PreviewCard({
    title: 'Command styles',
    description: 'The toolbar overrides the icon. The button inherits it. Both run the same command.',
    child: column([choice, row, result]),
  })
}

function alignmentPreview(): RenderCard {
  const name = new RenderTextBox({ value: 'Office supplies', prefixIcon: 'folder' })
  const amount = new RenderNumberInput({ value: 1250, prefixText: '$', textAlign: 'right' })
  const fields = [new RenderFormField({ label: 'Category', labelWidth: 90, child: name }),
    new RenderFormField({ label: 'Budget', labelWidth: 90, child: amount })]
  const choices: FormFieldTextAlign[] = ['left', 'center', 'right']
  return new RenderCard({
    title: 'Label and value alignment',
    description: 'Start with text on the left and amounts on the right, or align all labels and values together.',
    child: column([new RenderComboBox({
      value: 'auto', options: [{ value: 'auto', label: 'Field defaults' }, ...choices.map(value => ({ value, label: value }))],
      onChange: value => {
        const alignment = choices.find(a => a === value)
        name.textAlign = alignment ?? 'left'
        amount.textAlign = alignment ?? 'right'
        for (const field of fields) field.labelAlign = alignment
      },
    }), ...fields]),
  })
}

interface ShowcaseState {
  darkTheme: boolean
  name: string
  area: string
  period: string
  progress: number
  actionCount: number
  themeSwitch?: RenderSwitch
}

function controlsPage(state: ShowcaseState, setTheme: (dark: boolean) => void): RenderStackPanel {
  const greeting = new RenderText(`Hello, ${state.name || 'visitor'}!`, { role: 'accent', size: 'large' })
  const progress = new RenderProgressBar({ value: state.progress / 100 })
  const selection = new RenderText(`Selected: ${state.area}`, { role: 'secondary' })
  const actionStatus = new RenderText(`Actions run: ${state.actionCount}`, { role: 'secondary' })

  const actions = new RenderWrapPanel({ spacing: 8, runSpacing: 8 })
  actions.addChild(new RenderButton({
    label: 'Run action', cursor: 'pointer',
    variant: 'primary',
    onClick: () => { actionStatus.text = `Actions run: ${++state.actionCount}` },
  }))
  actions.addChild(new RenderButton({
    label: 'Reset count',
    onClick: () => { state.actionCount = 0; actionStatus.text = 'Actions run: 0' },
  }))

  const themeSwitch = new RenderSwitch({ label: 'Dark theme', checked: state.darkTheme, onChange: setTheme })
  state.themeSwitch = themeSwitch

  const cards = new RenderAdaptiveGridPanel({
    minColumnWidth: 320,
    maxColumns: 2,
    columnGap: 12,
    rowGap: 12,
  })
  cards.addChild(new RenderCard({
    title: 'Input & selection',
    description: 'Edit values and see the Canvas view update.',
    child: column([
      new RenderText('Your name', { role: 'secondary' }),
      new RenderTextBox({
        value: state.name,
        prefixIcon: 'person',
        placeholder: 'Type a name',
        onChange: value => { state.name = value; greeting.text = `Hello, ${value || 'visitor'}!` },
      }),
      greeting,
      new RenderText('Project area', { role: 'secondary' }),
      new RenderComboBox({
        options: [
          { value: 'design', label: 'Design' },
          { value: 'engineering', label: 'Engineering' },
          { value: 'content', label: 'Content' },
        ],
        value: state.area.toLowerCase(),
        onChange: (_value, option) => { state.area = option?.label ?? 'None'; selection.text = `Selected: ${state.area}` },
      }),
      selection,
      new RenderSegmentedControl({
        options: [
          { value: 'day', label: 'Day' },
          { value: 'week', label: 'Week' },
          { value: 'month', label: 'Month' },
        ],
        value: state.period,
        onChange: value => { state.period = value },
      }),
    ], 10),
  }))
  cards.addChild(new RenderCard({
    title: 'Feedback & appearance',
    description: 'Try theme, progress and button states.',
    child: column([
      themeSwitch,
      new RenderSlider({
        label: 'Progress',
        value: state.progress,
        min: 0,
        max: 100,
        step: 1,
        showValue: true,
        onChange: value => { state.progress = value; progress.value = value / 100 },
      }),
      progress,
      actions,
      actionStatus,
    ], 16),
  }))

  const destination = new RenderText('Select a workspace below')
  const favorite = new RenderCard({
    title: 'Pin workspace', icon: 'folder', description: 'Click this card or press Space to toggle.',
    onClick: () => { favorite.selected = !favorite.selected },
  })
  const menu = new RenderNavigationMenu({
    title: 'Workspace', accordion: true,
    nodes: [{
      key: 'projects', title: 'Projects', icon: 'folder',
      children: [{ key: 'release', title: 'Release', children: [
        { key: 'plan', title: 'Plan' }, { key: 'review', title: 'Review' },
      ] }],
    }, { key: 'archive', title: 'Archive', icon: 'document' }],
    onSelectionChange: item => { destination.text = item.title },
  })
  menu.height = 252
  const iconName = new RenderText('Icon: folder')
  return page([
    new RenderText('Controls playground', { role: 'title', size: 'large' }),
    new RenderParagraph('Each control below is drawn by DirectSurface. Try typing, selecting, dragging and clicking.'),
    cards,
    commandPreview(),
    alignmentPreview(),
    new RenderCard({
      title: 'Input editing',
      description: 'Focused wheel input, length feedback and batch tags.',
      child: column([
        new RenderText('Quantity: focus before scrolling', { role: 'secondary' }),
        new RenderNumberInput({ value: 1, min: 0, max: 99, wheelMode: 'focus' }),
        new RenderTextArea({ placeholder: 'Add a note', maxLength: 120, showCount: true }),
        new RenderFormField({
          helperText: 'Up to 3 tags; separate with commas or semicolons.',
          child: new RenderTokenEdit({
            options: [
              { value: 'planning', label: 'Planning' },
              { value: 'review', label: 'Review' },
              { value: 'ready', label: 'Ready' },
            ],
            values: ['planning'],
            allowCustomTokens: true,
            maxTokens: 3,
            splitOnEnter: true,
            placeholder: 'Paste tags, then press Enter',
          }),
        }),
      ], 10),
    }),
    new RenderCard({
      title: 'Workspace settings',
      child: column([
        menu, destination, favorite,
        new RenderIconPicker({ value: 'folder', clearable: true,
          onChange: icon => { iconName.text = icon ? 'Icon: ' + icon : 'No icon selected' } }),
        iconName,
      ]),
    }),
  ])
}

interface ProjectRow {
  id: string
  name: string
  owner: string
  status: string
  tasks: number
}

function dataPage(): RenderStackPanel {
  const rows: ProjectRow[] = [
    { id: 'p1', name: 'Canvas runtime', owner: 'Alex', status: 'Active', tasks: 24 },
    { id: 'p2', name: 'Component library and shared interaction patterns for desktop workspaces', owner: 'Morgan', status: 'Active', tasks: 42 },
    { id: 'p3', name: 'Documentation', owner: 'Sam', status: 'Review', tasks: 18 },
    { id: 'p4', name: 'Example apps', owner: 'Jamie', status: 'Planned', tasks: 12 },
    { id: 'p5', name: 'Performance', owner: 'Taylor', status: 'Active', tasks: 31 },
  ]
  const detail = new RenderText('Choose View or open the menu for a project.', { role: 'secondary' })
  const show = (row: ProjectRow) => { detail.text = row.name + ' · ' + row.status + ' · ' + row.tasks + ' tasks' }
  const grid = new RenderDataGrid<ProjectRow>({
    resolveCellStyle: ({ column, value }) => {
      if (column.key === 'status') return { content: { kind: 'badge', status: value === 'Active' ? 'success' : 'normal' } }
      if (column.key === 'tasks') return { content: { kind: 'progress', fraction: Number(value) / 50 } }
    },
    rowKey: 'id',
    columns: [
      { key: 'name', title: 'Project', type: 'text', width: 220, sortable: true, autoRowHeight: true },
      { key: 'owner', title: 'Owner', type: 'text', width: 130, sortable: true },
      { key: 'status', title: 'Status', type: 'text', width: 130, sortable: true },
      { key: 'tasks', title: 'Tasks', type: 'number', width: 162, align: 'right', sortable: true },
      {
        key: 'actions', title: 'Actions', type: 'text', pinned: 'right', width: 164,
        actions: [
          { key: 'view', label: 'View', invoke: show },
          {
            key: 'owner', kind: 'split', label: 'Owner', appearance: 'button',
            invoke: row => { detail.text = row.name + ' · ' + row.owner },
            items: [
              { key: 'tasks', label: 'Show workload', invoke: row => { detail.text = row.owner + ' · ' + row.tasks + ' of 50 tasks' } },
              { key: 'id', label: 'Show project ID', invoke: row => { detail.text = row.name + ' · ' + row.id } },
            ],
          },
        ],
      },
    ],
    rows,
    selectionMode: 'row',
    sortable: true,
    height: 280,
    maxRowHeight: 120,
  })
  const tree = new RenderTreeGrid<ProjectRow>({
    treeColumnKey: 'name', autoFitColumns: true, height: 260, editable: true, defaultExpandAll: true,
    columns: [
      { key: 'name', type: 'text', title: 'Project', width: 235, filterable: true, sortable: true },
      { key: 'owner', type: 'text', title: 'Owner', width: 160, filterable: true, sortable: true },
      { key: 'tasks', type: 'number', title: 'Tasks', width: 155, align: 'right', sortable: true, filterable: true },
    ],
    roots: ['Active', 'Review', 'Planned'].map(status => ({
      key: status, row: { id: status, name: status, owner: '', status, tasks: 0 }, selectable: false,
      children: rows.filter(row => row.status === status).map(row => ({ key: row.id, row: { ...row } })),
    })),
  })
  const treeTools = new RenderWrapPanel({ spacing: 8, runSpacing: 8 })
  treeTools.addChild(new RenderButton({ label: 'Clear filters', onClick: () => { tree.clearAllFilters() } }))
  treeTools.addChild(new RenderButton({ label: 'Reset columns', onClick: () => tree.resetColumnState() }))
  const chart = new RenderLineChart({
    series: [{ name: 'Completed tasks', data: [
      { x: 'Jan', y: 12 }, { x: 'Feb', y: 19 }, { x: 'Mar', y: 27 },
      { x: 'Apr', y: 25 }, { x: 'May', y: 36 }, { x: 'Jun', y: 48 },
    ] }],
    xAxisType: 'category',
    area: true,
    height: 240,
  })

  return page([
    new RenderText('Data & charts', { role: 'title', size: 'large' }),
    new RenderParagraph('Select a row, click a column header to sort, and hover the chart to inspect values. All data on this page is sample data.'),
    new RenderCard({
      title: 'Projects',
      description: 'Resize the Actions column to move extra commands into the overflow menu.',
      child: column([grid, detail], 10),
    }),
    new RenderCard({
      title: 'Delivery trend',
      description: 'A responsive line chart with hover details.',
      child: chart,
    }),
    new RenderCard({
      title: 'Projects by status',
      description: 'Right-click a header or press Shift+F10 to pin or hide columns. Filter by owner and try editing a task count.',
      child: column([treeTools, tree]),
    }),
    createChartExamples().root,
  ])
}

function createApp(): AppHost {
  let appHost: AppHost | undefined
  let savedTheme = 'light'
  try { savedTheme = localStorage.getItem('ds-showcase-theme') ?? 'light' } catch {}
  const state: ShowcaseState = {
    darkTheme: savedTheme === 'dark',
    name: 'visitor',
    area: 'Design',
    period: 'week',
    progress: 56,
    actionCount: 0,
  }
  const store = new WorkbenchStore()
  const themeSelector = new RenderSegmentedControl({
    options: [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }],
    value: state.darkTheme ? 'dark' : 'light',
    onChange: value => setTheme(value === 'dark'),
  })
  function setTheme(dark: boolean): void {
    state.darkTheme = dark
    try { localStorage.setItem('ds-showcase-theme', dark ? 'dark' : 'light') } catch {}
    themeSelector.value = dark ? 'dark' : 'light'
    if (state.themeSwitch) state.themeSwitch.checked = dark
    appHost?.setTheme(dark ? GraphiteDarkTheme : SilverLightTheme)
    document.body.style.background = dark ? '#171a21' : '#f6f7fb'
  }

  const settingsContent = column([
    new RenderText('Appearance', { role: 'title' }),
    new RenderText('Theme', { role: 'secondary' }),
    themeSelector,
  ], 12)
  settingsContent.padding = 14
  const settings = new RenderPopover({ label: 'Settings', content: settingsContent, placement: 'bottom-end', popoverWidth: 260 })
  const brand = column([
    new RenderText('DirectSurface  /  ds-ui', { role: 'title', size: 'large', weight: 'bold' }),
    new RenderText('Project delivery workbench', { role: 'secondary' }),
  ], 4)
  const identity = column([
    new RenderText('Alex Morgan', { weight: 'semibold' }),
    new RenderText('Demo user · Project lead', { role: 'secondary', size: 'small' }),
  ], 2)
  const accountRow = new RenderStackPanel({ orientation: 'horizontal', spacing: 12, mainAxisAlignment: 'end', crossAxisAlignment: 'center' })
  accountRow.addChild(new RenderBadge({ value: 'AM', status: 'primary', appearance: 'filled' }))
  accountRow.addChild(identity)
  accountRow.addChild(new RenderButton({ label: 'Procurement demo', cursor: 'pointer', onClick: () => { window.location.href = new URL('procurement/', window.location.href).href } }))
  accountRow.addChild(settings)
  const header = new RenderAdaptiveGridPanel({ minColumnWidth: 280, maxColumns: 2, columnGap: 12, rowGap: 10, padding: { left: 24, right: 24, top: 16, bottom: 14 } })
  header.addChild(brand)
  header.addChild(accountRow)

  const mainWindow = new RenderWindow({ title: 'DirectSurface project delivery workbench', chrome: 'none' })
  const seedIds = new Set(store.tasks.map(task => task.id))
  const navigation = workspaceNavigation(({ name, params: id }) => {
    if (name === 'task') {
      if (!seedIds.has(id)) return false
      if (!activePage.showTask) return false
      activePage.showTask(id)
    } else {
      if (!['items', 'inspector', 'trend'].includes(id)) return false
      tabs.activeKey = 'workspace'
      switchPage('workspace', id)
    }
    return true
  })
  function createWorkbench() {
    return createWorkbenchPage(store, () => appHost, id => {
      navigation.show(id && seedIds.has(id) ? { name: 'task', params: id } : null)
    })
  }
  let activePage: { root: RenderBox; dispose(): void; showTask?(id: string): void } = createWorkbench()
  const viewer = new RenderScrollViewer({ direction: 'vertical', child: activePage.root })
  const tabs = new RenderTabs({
    tabs: [
      { key: 'workbench', label: 'Workbench' },
      { key: 'controls', label: 'Controls' },
      { key: 'data', label: 'Data & charts' },
      { key: 'workspace', label: 'Canvas workspace' },
    ],
    activeKey: 'workbench',
    onTabChange: key => switchPage(key),
  })

  function switchPage(key: string, panelId = 'items'): void {
    activePage.dispose()
    state.themeSwitch = undefined
    const previous = viewer.child
    if (key === 'workspace') {
      activePage = createCanvasWorkspacePage(mainWindow, panelId, id => {
        navigation.show({ name: 'panel', params: id })
      })
    } else {
      navigation.show(null)
      if (key === 'workbench') activePage = createWorkbench()
      else activePage = { root: key === 'controls' ? controlsPage(state, setTheme) : dataPage(), dispose: () => {} }
    }
    viewer.setChild(activePage.root)
    previous?.dispose()
  }

  tabs.margin = { left: 24, right: 24 }

  const root = new RenderStackPanel({ orientation: 'vertical', spacing: 0, crossAxisAlignment: 'stretch' })
  root.addChild(header)
  root.addChild(tabs)
  root.addChild(viewer, 1)

  mainWindow.setChildren([new RenderPage({ child: root })])
  appHost = Application.mount('#app').run(mainWindow, { theme: state.darkTheme ? GraphiteDarkTheme : SilverLightTheme })
  setTheme(state.darkTheme)
  mainWindow.manage(() => {
    navigation.dispose()
    activePage.dispose()
  })
  void navigation.start().then(result => {
    if (result.status === 'failed' || result.status === 'cancelled') {
      appHost?.uiServices.notify({ type: 'warning', title: 'Link unavailable', message: 'Choose a task or workspace tab.' })
    }
  })
  return appHost
}

let host: AppHost | undefined
void loadDirectSurfaceFonts().then(() => { host = createApp() })
window.addEventListener('pagehide', event => {
  if (!event.persisted) host?.dispose()
})
import.meta.hot?.dispose(() => host?.dispose())
