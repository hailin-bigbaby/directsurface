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

test('single-line completions return from details, commit once and release Tab', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  const state = await page.evaluateHandle(() => {
    const a = renderingUnderTest
    document.body.innerHTML = '<canvas id="app" style="position:fixed;inset:0;width:100%;height:100%"></canvas>'
    const panel = new a.RenderStackPanel({ padding: 20, spacing: 12 })
    const submitted: string[] = []
    const field = new a.RenderCodeEditor({
      singleLine: true, value: 'SU', completionCommitPolicy: 'strict',
      languageAdapter: { getCompletions: () => [
        { label: 'SUM', detail: 'Add values' }, { label: 'SUMIF', detail: 'Add matching values' },
      ] },
      onSingleLineSubmit: value => submitted.push(value),
    })
    const next = new a.RenderTextBox({})
    panel.addChild(field)
    panel.addChild(next)
    const main = new a.RenderWindow({ title: 'Expressions', chrome: 'none' })
    main.addChild(panel)
    a.Application.mount('#app').run(main)
    return { field, next, submitted, focus: a.FocusManager.instance }
  })
  await expect.poll(() => state.evaluate(({ field }) => field.size.height)).toBeGreaterThan(0)
  await state.evaluate(async ({ field, focus }) => {
    focus.setFocus(field)
    field.controller.setCursor({ line: 0, column: 2 })
    await field.triggerCompletion()
  })
  await expect.poll(() => state.evaluate(({ field }) => !!field.debugState().completionDetailRect)).toBe(true)
  await page.keyboard.press('F1')
  expect(await state.evaluate(({ field }) => field.debugState().completionDetailFocused)).toBe(true)
  await page.keyboard.press('Escape')
  expect(await state.evaluate(({ field }) => field.isFocused && field.completionVisible)).toBe(true)
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  expect(await state.evaluate(({ field, submitted }) => [field.value, submitted])).toEqual(['SUMIF', []])
  await page.keyboard.press('Enter')
  expect(await state.evaluate(({ submitted }) => submitted)).toEqual(['SUMIF'])
  await page.keyboard.press('Tab')
  expect(await state.evaluate(({ focus, next }) => focus.current === next)).toBe(true)
})

test('late completions cannot edit an inactive document or reopen after Escape', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  const results = await page.evaluate(async () => {
    const a = renderingUnderTest
    document.body.innerHTML = '<canvas id="app" style="position:fixed;inset:0;width:100%;height:100%"></canvas>'
    const panel = new a.RenderStackPanel({})
    const field = new a.RenderCodeEditor({ value: 'a' })
    field.height = 180
    const other = new a.RenderTextBox({})
    panel.addChild(field)
    panel.addChild(other)
    const main = new a.RenderWindow({ title: 'Notes', chrome: 'none' })
    main.addChild(panel)
    a.Application.mount('#app').run(main)
    const focus = a.FocusManager.instance
    const results = []
    for (const action of ['blur', 'escape', 'hide']) {
      focus.setFocus(field)
      field.controller.setCursor({ line: 0, column: 1 })
      let resolve!: (items: { label: string }[]) => void
      let signal!: AbortSignal
      field.setLanguageAdapter({
        getCompletions: (_text, _pos, _ctx, request) => {
          signal = request!.signal
          return new Promise<{ label: string }[]>(done => { resolve = done })
        },
      })
      const pending = field.triggerCompletion()
      if (action === 'blur') focus.setFocus(other)
      if (action === 'escape') document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      if (action === 'hide') panel.visible = false
      resolve([{ label: 'apple' }])
      await pending
      results.push([action, signal.aborted, field.isFocused, field.completionVisible, field.acceptSelectedCompletion(), field.value])
    }
    return results
  })
  expect(results).toEqual([
    ['blur', true, false, false, false, 'a'],
    ['escape', true, true, false, false, 'a'],
    ['hide', true, false, false, false, 'a'],
  ])
})
