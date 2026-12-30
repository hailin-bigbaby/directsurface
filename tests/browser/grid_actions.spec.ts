import { expect, test } from 'playwright/test'

for (const dpr of [1, 2]) {
  test('pinned DataGrid commands keep row identity at DPR ' + dpr, async ({ page }) => {
    await page.goto('/')
    await page.waitForFunction(() => 'renderingUnderTest' in window)
    await page.evaluate(dpr => {
      const { Application, RenderDataGrid, RenderPage, RenderWindow, ImGuiLightTheme } =
        (window as any).renderingUnderTest as typeof import('../../src/index')
      document.body.style.margin = '0'
      const canvas = document.createElement('canvas')
      canvas.id = 'app'
      canvas.style.cssText = 'width:660px;height:242px'
      document.body.append(canvas)
      const log: string[] = []
      const grid = new RenderDataGrid<{ id: number; name: string }>({
        rows: Array.from({ length: 10000 }, (_, i) => ({ id: i + 1, name: 'Project ' + (i + 1) })),
        rowHeight: 36, headerHeight: 30, rowKey: 'id',
        columns: [
          { key: 'name', title: 'Project', type: 'text', width: 710 },
          { key: 'ops', title: 'Actions', type: 'text', width: 206, pinned: 'right', actions: [
            { key: 'view', label: 'View', invoke: row => log.push('view' + row.id) },
            { key: 'edit', label: 'Edit', kind: 'split', appearance: 'button',
              primaryDisabled: row => row.id === 2, invoke: row => log.push('edit' + row.id),
              items: [{ key: 'copy', label: 'Copy', invoke: row => log.push('copy' + row.id) }] },
          ] },
        ],
      })
      const root = new RenderWindow({ title: 'Example', chrome: 'none', contentPadding: 0, contentSpacing: 0 })
      root.setChildren([new RenderPage({ child: grid })])
      const host = Application.mount('#app').run(root, { dpr, getViewportSize: () => ({ width: 660, height: 242 }), theme: ImGuiLightTheme })
      Object.assign(window, { log, host, grid })
    }, dpr)
    // The backing canvas is resized before the first layout has populated hit targets.
    await page.waitForFunction(scale => {
      const { size } = (window as any).grid
      return document.querySelector('canvas')!.width === 660 * scale &&
        size.width === 660 && size.height === 242
    }, dpr)
    await page.mouse.click(510, 48)
    await page.mouse.click(545, 48)
    await page.mouse.click(545, 84)
    await page.mouse.click(579, 48)
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    expect(await page.evaluate(() => (window as any).log)).toEqual(['view1', 'edit1', 'copy1'])
    await page.evaluate(() => (window as any).host.dispose())
  })
}
