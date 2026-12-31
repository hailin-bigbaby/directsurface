import { test, expect } from 'playwright/test'

declare const headerGrid: import('../../src/widgets/tree_grid').RenderTreeGrid
declare const headerApp: typeof import('../../src/index')

for (const dpr of [1, 2]) test('tree column commands and filter recovery at DPR ' + dpr, async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  await page.evaluate(() => {
    document.body.style.margin = '0'
    document.body.innerHTML = '<canvas id="app" style="width:780px;height:540px"></canvas>'
    ;(window as any).headerApp = (window as any).renderingUnderTest
  })
  await page.evaluate(dpr => {
    const { Application, RenderWindow, RenderTreeGrid, RenderPage, ImGuiLightTheme, ImGuiDarkTheme } = headerApp
    const grid = new RenderTreeGrid({
      columns: [
        { key: 'name', title: 'Name', type: 'text', width: 260 },
        { key: 'team', title: 'Team', type: 'text', width: 180, filterable: true },
        { key: 'qty', title: 'Count', type: 'number', width: 420 },
      ],
      roots: [{ key: 'root', row: { name: 'Root', team: 'Group', qty: 0 },
        children: [{ key: 'item', row: { name: 'Item', team: 'West', qty: 1 } }] }],
      treeColumnKey: 'name', autoFitColumns: true,
    })
    const root = new RenderWindow({ title: 'Tree', chrome: 'none', contentPadding: 16 })
    root.setChildren([new RenderPage({ child: grid })])
    const host = Application.mount('#app').run(root, {
      dpr, getViewportSize: () => ({ width: 780, height: 540 }), theme: dpr === 1 ? ImGuiLightTheme : ImGuiDarkTheme,
    })
    Object.assign(window, { headerGrid: grid, host })
  }, dpr)
  await page.waitForFunction(() => headerGrid.size.width > 0)
  await page.mouse.click(316, 30, { button: 'right' })
  await expect.poll(() => page.evaluate(() => headerGrid.debugPopupState().columnMenu.columnKey)).toBe('team')
  const command = async (key: string) => {
    const rect = await page.evaluate(key => (headerGrid as any)._columnMenu._columnMenu.itemRect(key), key)
    await page.mouse.click(rect.x + 10, rect.y + rect.height / 2)
  }
  await command('pin-right')
  await page.waitForFunction(() => !headerGrid.needsLayout && headerGrid.visibleColumns[2]?.key === 'team')
  await page.mouse.click(650, 30, { button: 'right' })
  await command('reset-columns')
  await page.waitForFunction(() => !headerGrid.needsLayout && headerGrid.visibleColumns[1]?.key === 'team')
  await page.mouse.click(442, 31)
  await expect.poll(() => page.evaluate(() => headerGrid.debugPopupState().filter.columnKey)).toBe('team')
  await page.keyboard.press('Escape')
  await page.evaluate(() => headerGrid.setFilterValue('team', 'missing'))
  await page.waitForFunction(() => headerGrid.effectiveDataState === 'empty' && !headerGrid.needsLayout)
  await page.mouse.click(316, 30, { button: 'right' })
  await command('clear-all-filters')
  expect(await page.evaluate(() => headerGrid.debugState().visibleKeys)).toEqual(['root'])
  await page.evaluate(() => (window as any).host.dispose())
})

test('filtering restores the edited node and sorting reveals its new row before F2', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  await page.evaluate(() => {
    document.body.style.margin = '0'
    document.body.innerHTML = '<canvas id="app" style="width:780px;height:540px"></canvas>'
    ;(window as any).headerApp = (window as any).renderingUnderTest
  })
  await page.evaluate(() => {
    const { Application, RenderWindow, RenderTreeGrid, RenderPage, ImGuiLightTheme } = headerApp
    const grid = new RenderTreeGrid({
      columns: [
        { key: 'name', title: 'Name', type: 'text', width: 240, filterable: true },
        { key: 'qty', title: 'Count', type: 'number', width: 180, sortable: true },
      ],
      roots: Array.from({ length: 100 }, (_, qty) => ({
        key: 'row-' + qty, row: { name: 'Item ' + qty, qty },
      })),
      treeColumnKey: 'name', editable: true, rowHeight: 32, headerHeight: 32,
    })
    const root = new RenderWindow({ title: 'Tree', chrome: 'none', contentPadding: 16 })
    root.setChildren([new RenderPage({ child: grid })])
    const host = Application.mount('#app').run(root, {
      dpr: 1, getViewportSize: () => ({ width: 780, height: 540 }), theme: ImGuiLightTheme,
    })
    Object.assign(window, { headerGrid: grid, host })
  })
  await page.waitForFunction(() => headerGrid.size.width > 0 && !headerGrid.needsLayout)
  await page.mouse.click(105, 64)
  await page.evaluate(() => headerGrid.setQuickFilter('Item 99'))
  await page.waitForFunction(() => headerGrid.getVisibleNodes().length === 1 && !headerGrid.needsLayout)
  await page.evaluate(() => headerGrid.clearAllFilters())
  await page.waitForFunction(() => headerGrid.getVisibleNodes().length === 100 && !headerGrid.needsLayout)
  await page.keyboard.press('F2')
  expect(await page.evaluate(() => headerGrid.editingCell?.node.key)).toBe('row-0')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Draft')
  await page.evaluate(() => { headerGrid.filters = headerGrid.getFilters() })
  expect(await page.evaluate(() => headerGrid.editingCell?.text)).toBe('Draft')
  await page.keyboard.press('Escape')
  await page.evaluate(() => { headerGrid.sortState = { key: 'qty', order: 'desc' } })
  await page.waitForFunction(() => headerGrid.debugState().scrollY > 0 && !headerGrid.needsLayout)
  await page.keyboard.press('F2')
  expect(await page.evaluate(() => headerGrid.editingCell?.node.key)).toBe('row-0')
  await page.evaluate(() => (window as any).host.dispose())
})
