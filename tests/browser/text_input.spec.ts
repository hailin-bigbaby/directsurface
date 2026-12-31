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

test('TextBox keeps selection, preedit and input geometry synchronized when alignment changes', async ({ page }) => {
  const manager = await openFields(page)
  const box = await manager.evaluateHandle(fm => fm.current as unknown as import('../../src/index').RenderTextBox)
  const carrier = page.locator('#__ds_ui_input__')
  await expect(carrier).toBeFocused()
  await page.keyboard.type('ABC-123')
  await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('Shift+ArrowLeft')
  const align = async (value: 'left' | 'center' | 'right') => box.evaluate((field, value) => {
    field.textAlign = value
    return parseFloat((document.activeElement as HTMLTextAreaElement).style.left)
  }, value)
  // Keyboard selection is read back from the host on the next animation frame.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
  const left = await align('left')
  const center = await align('center')
  const right = await align('right')
  expect(right).toBeGreaterThan(left)
  expect(center).toBeCloseTo((left + right) / 2, 1)
  await expect(carrier).toHaveJSProperty('selectionStart', 5)
  await expect(carrier).toHaveJSProperty('selectionEnd', 7)
  const protocol = await page.context().newCDPSession(page)
  await protocol.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 })
  const composing = await align('center')
  expect(composing).toBeGreaterThan(center)
  await expect(carrier).toHaveValue('ABC-1zhong')
  expect(await box.evaluate(field => [field.value, field.isComposing])).toEqual(['ABC-123', true])
  await protocol.send('Input.insertText', { text: '中' })
  await expect(carrier).toHaveValue('ABC-1中')
  await page.keyboard.press('ControlOrMeta+z')
  await expect(carrier).toHaveValue('ABC-123')
  await expect(carrier).toBeFocused()
})

test('number alignment moves the caret but preserves the live form selection and field bounds', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  const quantity = await page.evaluateHandle(() => {
    const a = renderingUnderTest
    document.body.innerHTML = '<canvas id="app" style="width:100%;height:100%"></canvas>'
    const input = new a.RenderNumberInput({ value: 32, prefixText: '$', suffixText: ' USD' })
    const field = new a.RenderFormField({ label: 'Amount', child: input })
    const panel = new a.RenderStackPanel({ padding: 20, crossAxisAlignment: 'stretch' })
    panel.addChild(field)
    const root = new a.RenderWindow({ title: 'Order', chrome: 'none' })
    root.addChild(panel)
    a.Application.mount('#app').run(root)
    return input
  })
  await page.waitForFunction(input => input.size.width > 0, quantity)
  const origin = await quantity.evaluate(input => input.globalOffset)
  await page.mouse.click(origin.x + 10, origin.y + 12)
  const carrier = page.locator('#__ds_ui_input__')
  await expect(carrier).toBeFocused()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('1234')
  await page.keyboard.press('Shift+ArrowLeft')
  const positions: number[] = []
  for (const align of ['left', 'center', 'right'] as const) {
    const offset = await quantity.evaluate((input, value) => {
      input.textAlign = value
      const field = input.parent as import('../../src/index').RenderFormField
      field.labelAlign = value
      return input.globalOffset
    }, align)
    expect(offset).toEqual(origin)
    await expect(carrier).toBeFocused()
    await expect(carrier).toHaveValue('1234')
    await expect(carrier).toHaveJSProperty('selectionStart', 3)
    await expect(carrier).toHaveJSProperty('selectionEnd', 4)
    positions.push(await carrier.evaluate(el => parseFloat(el.style.left)))
  }
  expect(positions[2]).toBeGreaterThan(positions[0]!)
  expect(positions[1]).toBeCloseTo((positions[0]! + positions[2]!) / 2, 1)
  await page.keyboard.press('Escape')
  expect(await quantity.evaluate(input => input.value)).toBe(32)
})
