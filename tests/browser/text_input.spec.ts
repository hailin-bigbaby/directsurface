import { test, expect, type Page } from 'playwright/test'

declare const renderingUnderTest: typeof import('../../src/index')

async function openFields(page: Page) {
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  return page.evaluateHandle(() => {
    const a = renderingUnderTest
    document.body.innerHTML = '<canvas id="app" style="width:100%;height:100%"></canvas>'
    const panel = new a.RenderStackPanel({ padding: 20, spacing: 12, crossAxisAlignment: 'stretch' })
    const first = new a.RenderTextBox({ value: '' })
    panel.addChild(first)
    panel.addChild(new a.RenderPasswordField({ value: 'example' }))
    panel.addChild(new a.RenderSearchBox({ value: '' }))
    panel.addChild(new a.RenderTextArea({ value: '' }))
    const main = new a.RenderWindow({ title: 'Text input', chrome: 'none', width: 900, height: 650 })
    main.addChild(panel)
    a.Application.mount('#app').run(main)
    first.requestFocus()
    return a.FocusManager.instance as unknown as { current: { value: string } | null }
  })
}

test('rapid selection collapse before Enter keeps both lines and supports undo and redo', async ({ page }) => {
  const fm = await openFields(page)
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab')
  await fm.evaluate(manager => { manager.current!.value = 'abc\ndef' })
  const value = () => fm.evaluate(manager => manager.current!.value)
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Enter')
    expect(await value()).toBe('abc\ndef\n')
    await page.keyboard.press('ControlOrMeta+z')
    expect(await value()).toBe('abc\ndef')
  }
  await page.keyboard.press('ControlOrMeta+Shift+z')
  expect(await value()).toBe('abc\ndef\n')
  await page.keyboard.press('Escape')
  expect(await fm.evaluate(manager => manager.current === null)).toBe(true)
})

test('secure carrier blocks clipboard export, then retires before the search session', async ({ page }) => {
  await openFields(page)
  await page.keyboard.press('Tab')
  const carrier = await page.waitForSelector('#__ds_ui_input__', { state: 'attached' })
  expect(await carrier.evaluate(el => ['copy', 'cut'].map(type =>
    el.dispatchEvent(new ClipboardEvent(type, { bubbles: true, cancelable: true }))
  ))).toEqual([false, false])
  await page.keyboard.press('Tab')
  expect(await carrier.evaluate(el => [el.isConnected, (el as HTMLTextAreaElement).value])).toEqual([false, ''])
  await page.keyboard.type('demo')
  await expect(page.locator('#__ds_ui_input__')).toHaveValue('demo')
})

test('IME preview, cancel, commit and undo preserve the multiline replacement range', async ({ page }) => {
  const fm = await openFields(page)
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab')
  await fm.evaluate(manager => { manager.current!.value = 'abc\ndef' })
  const value = () => fm.evaluate(manager => manager.current!.value)
  const protocol = await page.context().newCDPSession(page)
  const compose = (text: string) => protocol.send('Input.imeSetComposition', {
    text, selectionStart: text.length, selectionEnd: text.length,
  })
  await page.keyboard.press('ControlOrMeta+a')
  await compose('zhong')
  expect(await value()).toBe('abc\ndef')
  await compose('')
  expect(await value()).toBe('abc\ndef')
  await compose('zhong')
  await protocol.send('Input.insertText', { text: '中' })
  expect(await value()).toBe('中')
  await page.keyboard.press('ControlOrMeta+z')
  expect(await value()).toBe('abc\ndef')
  await expect(page.locator('#__ds_ui_input__')).toHaveJSProperty('selectionEnd', 7)
})

test('plain text editing and navigation remain available in the browser package', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  const result = await page.evaluate(() => {
    const api = renderingUnderTest
    const editor = new api.RenderPlainTextEditor({ value: 'alpha beta' })
    try {
      return [editor.controller.findNext('beta')?.start.column, typeof api.BrowserUriBinding]
    } finally { editor.dispose() }
  })
  expect(result).toEqual([6, 'function'])
})
