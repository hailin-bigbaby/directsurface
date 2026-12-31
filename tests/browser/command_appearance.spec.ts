import { test, expect } from 'playwright/test'

for (const dark of [false, true]) test('command icons, colors and overflow ' + (dark ? 'dark' : 'light'), async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  await page.evaluate(() => {
    document.body.style.margin = '0'
    document.body.innerHTML = '<canvas id="app" style="width:680px;height:360px"></canvas>'
    ;(window as any).commandApi = (window as any).renderingUnderTest
  })
  await page.evaluate(dark => {
    const api = (window as any).commandApi
    const manager = new api.CommandManager()
    const calls: string[] = []
    const register = (icon: string, enabled: boolean) => manager.register({
      id: 'save', title: 'Save', icon, enabled: () => enabled, execute: () => calls.push('save'),
    })
    register('document', true)
    manager.register({ id: 'delete', title: 'Delete', icon: 'trash', execute: () => calls.push('delete') })
    const groups = [{ id: 'group', slot: 'leading', items: [
      { kind: 'command', commandId: 'save', icon: 'save', variant: 'primary' },
      { kind: 'command', commandId: 'delete', variant: 'danger' },
    ] }]
    const bar = new api.RenderCommandToolbar({ commandManager: manager, groups })
    const narrow = new api.RenderCommandToolbar({ commandManager: manager, groups })
    narrow.width = 100
    const button = new api.RenderCommandButton({ commandId: 'save', commandManager: manager, variant: 'success' })
    const stack = new api.RenderStackPanel({ spacing: 8, crossAxisAlignment: 'start' })
    for (const child of [bar, button, narrow]) stack.addChild(child)
    const root = new api.RenderWindow({ title: 'Test', chrome: 'none', contentPadding: 10 })
    root.setChildren([new api.RenderPage({ child: stack })])
    const host = api.Application.mount('#app').run(root, {
      dpr: dark ? 2 : 1, getViewportSize: () => ({ width: 680, height: 360 }),
      theme: dark ? api.GraphiteDarkTheme : api.SilverLightTheme,
    })
    Object.assign(window, { fixture: { host, calls, bar, button, narrow, register } })
  }, dark)
  await page.waitForFunction(() => (window as any).fixture.narrow.size.width > 0)
  const click = async (control: string, key?: string) => {
    const point = await page.evaluate(([name, id]) => {
      const box = (window as any).fixture[name!]
      const rect = id ? box.itemRect(id) : { x: 0, y: 0, ...box.size }
      return { x: box.globalOffset.x + rect.x + rect.width / 2, y: box.globalOffset.y + rect.y + rect.height / 2 }
    }, [control, key])
    await page.mouse.click(point.x, point.y)
  }
  await click('bar', 'save')
  await click('button')
  await click('narrow', '__toolbar_overflow__')
  const rect = await page.evaluate(() => {
    const popup = (window as any).commandApi.PopupManager.instance.current
    return popup.itemRect('item:delete')
  })
  await page.mouse.click(rect.x + 10, rect.y + rect.height / 2)
  expect(await page.evaluate(() => (window as any).fixture.calls)).toEqual(['save', 'save', 'delete'])
  await page.evaluate(() => (window as any).fixture.register('check', false))
  await page.waitForFunction(() => {
    const { button, bar } = (window as any).fixture
    return button.disabled && button.icon === 'check' && bar.groups[0].items[0].disabled && !bar.needsLayout
  })
  await click('button')
  await click('bar', 'save')
  expect(await page.evaluate(() => {
    const { calls, bar } = (window as any).fixture
    return [calls.length, bar.groups[0].items[0].icon]
  })).toEqual([3, 'save'])
  await page.evaluate(() => (window as any).fixture.host.dispose())
})

test('a stationary pointer tracks changed hints, cancels a replaced command and paints short labels', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  await page.evaluate(() => {
    document.body.style.margin = '0'
    document.body.innerHTML = '<canvas id="app" style="width:680px;height:360px"></canvas>'
    ;(window as any).commandApi = (window as any).renderingUnderTest
  })
  await page.evaluate(() => {
    const api = (window as any).commandApi
    const manager = new api.CommandManager()
    const calls: string[] = []
    const register = (title: string, icon: string) => manager.register({
      id: 'action', title, icon, execute: () => calls.push(title),
    })
    register('Save', 'save')
    const bar = new api.RenderCommandToolbar({ commandManager: manager, groups: [{
      id: 'a', slot: 'leading', items: [{ kind: 'command', commandId: 'action', showLabel: false }],
    }] })
    const stack = new api.RenderStackPanel({ spacing: 10, crossAxisAlignment: 'start' })
    stack.addChild(bar)
    const buttons = ['I', '新', ''].map(label => new api.RenderCommandButton({ commandId: 'action', label, commandManager: manager }))
    buttons.forEach(b => stack.addChild(b))
    const root = new api.RenderWindow({ title: 'Test', chrome: 'none', contentPadding: 10 })
    root.setChildren([new api.RenderPage({ child: stack })])
    const host = api.Application.mount('#app').run(root, {
      dpr: 1, getViewportSize: () => ({ width: 680, height: 360 }), theme: api.SilverLightTheme,
    })
    Object.assign(window, { fixture: { calls, register, bar, buttons, host } })
  })
  await page.waitForFunction(() => (window as any).fixture.bar.size.width > 0)
  const pixels = () => page.evaluate(() => {
    const ctx = document.querySelector('canvas')!.getContext('2d')!
    return (window as any).fixture.buttons.map((button: any) => {
      const { x, y } = button.globalOffset
      return Array.from(ctx.getImageData(x, y, Math.floor(button.size.width), Math.floor(button.size.height)).data)
    })
  })
  const before = await pixels()
  await page.mouse.move(26, 29)
  const hint = () => page.evaluate(() => {
    const popup = (window as any).commandApi.PopupManager.instance.top
    return popup?.visible ? popup._content : undefined
  })
  await expect.poll(hint).toBe('Save')
  await page.evaluate(() => (window as any).fixture.register('Delete', 'trash'))
  await expect.poll(hint).toBe('Delete')
  await page.mouse.down()
  await page.evaluate(() => (window as any).fixture.register('Open', 'folder'))
  await page.mouse.up()
  await page.mouse.move(500, 300)
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
  const after = await pixels()
  for (let i = 0; i < before.length; ++i) {
    expect(after[i].length).toBe(before[i].length)
    expect(after[i].some((v: number, index: number) => v !== before[i][index])).toBe(true)
  }
  expect(await page.evaluate(() => (window as any).fixture.calls)).toEqual([])
  await page.mouse.click(26, 29)
  await expect.poll(() => page.evaluate(() => (window as any).fixture.calls)).toEqual(['Open'])
  await page.evaluate(() => (window as any).fixture.host.dispose())
})
