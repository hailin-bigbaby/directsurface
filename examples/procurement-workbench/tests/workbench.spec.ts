import { test, expect, type Page } from '@playwright/test'
async function boot(page: Page, namespace: string) {
  page.on('pageerror', error => console.error('PAGE', error.message))
  await page.goto(`/?namespace=${namespace}`)
  await expect.poll(() => page.evaluate(() => !!(window as any).__PROCUREMENT__), { timeout: 30_000 }).toBe(true)
}
test('real OPFS persists submissions, locks second tab, and floats a panel without isolation headers', async ({ page, context, browser }) => {
  console.log('Chromium version:', browser.version())
  await boot(page, `test-${Date.now()}`)
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(false)
  const record = await page.evaluate(async () => {
    const t = (window as any).__PROCUREMENT__; const app = t.app
    const doc = app.create(['r1']); t.showDocument(doc)
    app.changeLine(doc.draft.id, doc.draft.lines[0].id, { quantity: '2' })
    const quote = app.readyData.seed.quotes.find((q: any) => q.itemId === 'paper' && q.supplierId === 's1')
    app.chooseQuote(doc.draft.id, doc.draft.lines[0].id, quote.id)
    await app.write(doc.draft.id, 'submit')
    if (doc.error) throw new Error(doc.error.message)
    return { id: doc.draft.id, number: doc.record.number }
  })
  await page.screenshot({ path: 'test-results/workbench.png' })
  const second = await context.newPage(); await second.goto(page.url())
  await expect(second.locator('#bootstrap')).toContainText('另一标签')
  await second.close()
  await page.route('**/data/**', route => route.abort())
  await page.reload()
  await expect.poll(() => page.evaluate(() => !!(window as any).__PROCUREMENT__), { timeout: 30_000 }).toBe(true)
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.orders.find((r: any) => r.id === id)?.status, record.id)).toBe('submitted')
  expect(await page.evaluate(() => { const t = (window as any).__PROCUREMENT__; return t.manager.floatItem('quotes', { x: 500, y: 150, width: 500, height: 350 }) })).toBe(true)
  await page.screenshot({ path: 'test-results/floating.png' })
})

async function clickTab(page: Page, id: string) {
  const rect = await page.evaluate(id => (window as any).__PROCUREMENT__.tabRect(id), id)
  expect(rect).toBeTruthy(); await page.mouse.click(rect.x + 25, rect.y + rect.height / 2)
}
async function clickControl(page: Page, key: string) {
  const rect = await page.evaluate(key => {
    const t = (window as any).__PROCUREMENT__
    const ids: Record<string, string> = { save: 'order.save', submit: 'order.submit', reconcile: 'order.reconcile', exportButton: 'data.export', resetButton: 'data.reset' }
    if (!ids[key]) return t[key].paintBounds
    const rect = t.commandToolbar.itemRect(ids[key]); if (!rect) throw Error(`Command is in overflow: ${ids[key]}`)
    const offset = t.commandToolbar.globalOffset; return { ...rect, x: rect.x + offset.x, y: rect.y + offset.y }
  }, key)
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2)
}
test('cancelling a reload preserves the draft, keyboard editing and tab navigation', async ({ page }) => {
  await boot(page, `cancel-reload-${Date.now()}`)
  const [first, second] = await page.evaluate(() => {
    const t = (window as any).__PROCUREMENT__
    const a = t.app.create(['r5']); t.showDocument(a)
    const b = t.app.create(['r1']); t.showDocument(b)
    t.app.changeLine(b.draft.id, b.draft.lines[0].id, { quantity: '2' })
    return [a.draft.id, b.draft.id]
  })
  await clickTab(page, second)
  const confirmation = page.waitForEvent('dialog')
  await page.evaluate(() => { setTimeout(() => location.reload(), 0) })
  const dialog = await confirmation
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  const active = () => page.evaluate(() => (window as any).__PROCUREMENT__.manager.activeItemId)
  expect(await active()).toBe(second)
  await clickTab(page, first)
  await expect.poll(active).toBe(first)
  await clickTab(page, second)
  await expect.poll(active).toBe(second)
  expect(await page.evaluate(id => {
    const t = (window as any).__PROCUREMENT__
    return t.app.documents.get(id).draft.lines[0].quantity
  }, second)).toBe('2')
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.beginEdit(0, 'quantity'), second)).toBe(true)
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.insertText('3')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Escape')
  await clickControl(page, 'save')
  await expect.poll(() => page.evaluate(id =>
    (window as any).__PROCUREMENT__.app.documents.get(id).record?.draft.lines[0].quantity, second)).toBe('3')
})

test('real keyboard editing, invalid mouse tab activation, IME guard, close confirmation and submit modal', async ({ page }) => {
  await boot(page, `edit-${Date.now()}`)
  const ids = await page.evaluate(() => {
    const t = (window as any).__PROCUREMENT__
    const a = t.app.create(['r5']); t.showDocument(a)
    const b = t.app.create(['r1']); t.showDocument(b)
    return [a.draft.id, b.draft.id]
  })
  await clickTab(page, ids[0])
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.beginEdit(0, 'quantity'), ids[0])).toBe(true)
  await page.keyboard.insertText('1.5')
  await clickTab(page, ids[1])
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.manager.activeItemId)).toBe(ids[0])
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.editingCell?.text, ids[0])).toBe('1.5')
  await page.keyboard.press('Escape')
  await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.beginEdit(0, 'quantity'), ids[0])
  await page.keyboard.insertText('1'); await page.keyboard.press('Tab')
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.lines[0].quantity, ids[0])).toBe('1')
  await page.keyboard.press('Escape')
  await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.beginEdit(0, 'remark'), ids[0])
  await page.evaluate(() => document.getElementById('__ds_ui_input__')!.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })))
  await clickTab(page, ids[1])
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.manager.activeItemId)).toBe(ids[0])
  await page.evaluate(() => {
    const input = document.getElementById('__ds_ui_input__') as HTMLTextAreaElement
    input.dispatchEvent(new CompositionEvent('compositionupdate', { data: '办公', bubbles: true }))
    input.value = '办公'; input.setSelectionRange(2, 2)
    input.dispatchEvent(new CompositionEvent('compositionend', { data: '办公', bubbles: true }))
  })
  await page.keyboard.press('Enter')
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.lines[0].remark, ids[0])).toBe('办公')
  await page.keyboard.press('Meta+s')
  await expect.poll(() => page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).record?.status, ids[0])).toBe('draft')
  await page.evaluate(id => { const t = (window as any).__PROCUREMENT__; const d = t.app.documents.get(id); t.app.chooseQuote(id, d.draft.lines[0].id, 'q-monitor-s1') }, ids[0])
  await page.keyboard.press('Meta+Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.overlay.activeModal?.title)).toBe('提交审批')
  await page.evaluate(() => (window as any).__PROCUREMENT__.overlay.closeModal('ok'))
  await expect.poll(() => page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).record?.status, ids[0])).toBe('submitted')
  await clickTab(page, ids[1])
  await page.evaluate(id => { void (window as any).__PROCUREMENT__.manager.closeItem(id) }, ids[1])
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.overlay.activeModal?.title)).toBe('未保存的订单')
  await page.evaluate(() => (window as any).__PROCUREMENT__.overlay.closeModal('cancel'))
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.manager.hasItem(id), ids[1])).toBe(true)
})

test('mouse dragging displays preview, Escape cancels and docking preserves drafts', async ({ page }) => {
  await boot(page, `drag-${Date.now()}`)
  const before = await page.evaluate(() => JSON.stringify((window as any).__PROCUREMENT__.app.active.draft))
  const rect = await page.evaluate(() => (window as any).__PROCUREMENT__.tabRect('quotes'))
  await page.mouse.move(rect.x + 45, rect.y + 12); await page.mouse.down()
  await page.mouse.move(720, 400, { steps: 20 })
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.manager.isDragging)).toBe(true)
  await page.mouse.move(720, 875, { steps: 10 })
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.manager.dropTarget?.region)).toBe('bottom')
  await page.screenshot({ path: 'test-results/dragging.png' })
  await page.keyboard.press('Escape'); await page.mouse.up()
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.manager.isDragging)).toBe(false)
  expect(await page.evaluate(() => JSON.stringify((window as any).__PROCUREMENT__.app.active.draft))).toBe(before)
  await page.mouse.move(rect.x + 45, rect.y + 12); await page.mouse.down()
  await page.mouse.move(720, 875, { steps: 20 }); await page.mouse.up()
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.manager.items.find((i: any) => i.itemId === 'quotes').placement.region)).toBe('bottom')
  expect(await page.evaluate(() => JSON.stringify((window as any).__PROCUREMENT__.app.active.draft))).toBe(before)
})

test('export downloads committed JSON and reset confirmation restores only this dataset', async ({ page }) => {
  await boot(page, `reset-${Date.now()}`)
  const generation = await page.evaluate(() => (window as any).__PROCUREMENT__.app.readyData.generation)
  const downloadPromise = page.waitForEvent('download')
  await clickControl(page, 'exportButton')
  const download = await downloadPromise
  expect(download.suggestedFilename()).toBe('procurement-snapshot.json')
  const stream = await download.createReadStream(); const chunks: Buffer[] = []
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
  const exported = JSON.parse(Buffer.concat(chunks).toString())
  expect(exported.orders).toHaveLength(8); expect(exported.generation).toBe(generation)
  await page.evaluate(() => { const t = (window as any).__PROCUREMENT__; const d = t.app.create(['r1']); t.showDocument(d) })
  await clickControl(page, 'resetButton')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.overlay.activeModal?.title)).toBe('重置演示数据')
  await page.evaluate(() => (window as any).__PROCUREMENT__.overlay.closeModal('cancel'))
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.app.readyData.generation)).toBe(generation)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.commands.evaluate('data.reset').executing)).toBe(false)
  await clickControl(page, 'resetButton')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.overlay.activeModal?.title)).toBe('重置演示数据')
  await page.evaluate(() => (window as any).__PROCUREMENT__.overlay.closeModal('ok'))
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.app.readyData.generation)).not.toBe(generation)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.manager.items.filter((i: any) => i.kind === 'document').length)).toBe(0)
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.app.orders.length)).toBe(8)
})

test('failed seed verification preserves an empty database and explicit retry initializes safely', async ({ page }) => {
  await page.route('**/data/manifest.json', async route => {
    const response = await route.fetch(); const manifest = await response.json()
    await route.fulfill({ json: { ...manifest, sha256: '0'.repeat(64) } })
  })
  await page.goto(`/?namespace=seed-fail-${Date.now()}`)
  await expect(page.locator('#bootstrap')).toContainText('样本校验失败', { timeout: 30_000 })
  await page.unroute('**/data/manifest.json')
  await page.getByRole('button', { name: '重试', exact: true }).click()
  await expect.poll(() => page.evaluate(() => !!(window as any).__PROCUREMENT__), { timeout: 30_000 }).toBe(true)
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.app.orders.length)).toBe(8)
})

test('keyboard row context, quotation choice and unsaved editor protection survive ordinary editing', async ({ page }) => {
  await boot(page, `review-${Date.now()}`)
  const id = await page.evaluate(() => (window as any).__PROCUREMENT__.app.activeId)
  await clickTab(page, id)
  await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.selectCell(0, 'name'), id)
  const gridRect = await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.paintBounds, id)
  await page.mouse.click(gridRect.x + 40, gridRect.y + 44)
  // Actual keyboard row navigation must change the quote candidates to pens on the third row.
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.quoteGrid.rows[0]?.id)).toBe('q-pens-s1')
  await page.evaluate(() => (window as any).__PROCUREMENT__.quoteGrid.selectCell(0, 'supplier'))
  await page.evaluate(id => (window as any).__PROCUREMENT__.app.changeRemark(id, '更新备注不应清空报价选择'), id)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.applyQuote.disabled)).toBe(false)
  await clickControl(page, 'applyQuote')
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.lines[2].quoteId, id)).toBe('q-pens-s1')
  await page.evaluate(async id => { const t = (window as any).__PROCUREMENT__; await t.app.write(id, 'save'); t.documents.get(id).grid.beginEdit(0, 'quantity') }, id)
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.hasUncommittedInput())).toBe(false)
  await page.keyboard.insertText('invalid')
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.app.hasUnsaved)).toBe(false)
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.hasUncommittedInput())).toBe(true)
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.hasUncommittedInput())).toBe(false)
})

test('procurement operator can select a request, create, price and save an order through Canvas controls', async ({ page }) => {
  await boot(page, `operator-${Date.now()}`)
  const requestRect = await page.evaluate(() => (window as any).__PROCUREMENT__.requestGrid.paintBounds)
  await page.mouse.click(requestRect.x + 20, requestRect.y + 44)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.createOrder.disabled)).toBe(false)
  await clickControl(page, 'createOrder')
  const id = await page.evaluate(() => (window as any).__PROCUREMENT__.app.activeId)
  expect(id).not.toContain('sample-order')
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.createOrder.disabled)).toBe(true)
  const gridRect = await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.paintBounds, id)
  await page.mouse.dblclick(gridRect.x + 180, gridRect.y + 44)
  await page.keyboard.insertText('2'); await page.keyboard.press('Enter')
  const quoteRect = await page.evaluate(() => (window as any).__PROCUREMENT__.quoteGrid.paintBounds)
  await page.mouse.click(quoteRect.x + 60, quoteRect.y + 44)
  await clickControl(page, 'applyQuote')
  await expect.poll(() => page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.lines[0].quoteId, id)).toBe('q-paper-s1')
  const supplierRect = await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).supplier.paintBounds, id)
  await page.mouse.click(supplierRect.x + supplierRect.width - 20, supplierRect.y + supplierRect.height / 2)
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.overlay.activeModal?.title)).toBe('变更供应商')
  await page.evaluate(() => (window as any).__PROCUREMENT__.overlay.closeModal('cancel'))
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.supplierId, id)).toBe('s1')
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).supplier.value, id)).toBe('s1')
  await clickControl(page, 'save')
  await expect.poll(() => page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).record?.totals.grossCents, id)).toBe('24000')
})

test('standard date popup cancels cleanly and compact desktop keeps actions accessible', async ({ page }) => {
  await boot(page, `components-${Date.now()}`)
  const id = await page.evaluate(() => (window as any).__PROCUREMENT__.app.activeId)
  await clickTab(page, id)
  const before = await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.lines[0].deliveryDate, id)
  await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.beginEdit(0, 'deliveryDate'), id)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.popupOpen())).toBe(true)
  await page.screenshot({ path: test.info().outputPath('date-selected.png') })
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.popupOpen())).toBe(false)
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.lines[0].deliveryDate, id)).toBe(before)
  await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.beginEdit(0, 'deliveryDate'), id)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.popupOpen())).toBe(true)
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.popupOpen())).toBe(false)
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.lines[0].deliveryDate, id)).toBe(before)
  await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.beginEdit(0, 'deliveryDate'), id)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.popupOpen())).toBe(true)
  await page.keyboard.press('ArrowRight')
  await page.screenshot({ path: test.info().outputPath('date-keyboard-focus.png') })
  const popupRect = await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.debugPopupState().datePicker.state, id)
  await page.mouse.move(popupRect.panelX + popupRect.panelW * .78, popupRect.panelY + 186)
  await page.screenshot({ path: test.info().outputPath('date-mouse-hover.png') })

  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.popupOpen())).toBe(false)
  const nextDay = new Date(`${before}T12:00:00`)
  nextDay.setDate(nextDay.getDate() + 1)
  const expected = `${nextDay.getFullYear()}-${String(nextDay.getMonth() + 1).padStart(2, '0')}-${String(nextDay.getDate()).padStart(2, '0')}`
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.lines[0].deliveryDate, id)).toBe(expected)
  await page.setViewportSize({ width: 1024, height: 768 })
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.toolbar.size.width)).toBe(1024)
  const controls = await page.evaluate(() => {
    const t = (window as any).__PROCUREMENT__
    return ['order.save', 'order.submit', 'data.export', 'data.reset'].map(id => { const r = t.commandToolbar.itemRect(id); const o = t.commandToolbar.globalOffset; return { ...r, x: r.x + o.x, y: r.y + o.y } })
  })
  for (const rect of controls) { expect(rect.x).toBeGreaterThanOrEqual(0); expect(rect.x + rect.width).toBeLessThanOrEqual(1024) }
  await page.screenshot({ path: test.info().outputPath('procurement-components-compact.png') })
})

async function openCompactTool(page: Page, id: string) {
  const rect = await page.evaluate(() => {
    const menu = (window as any).__PROCUREMENT__.panelsMenu; const r = menu.itemRect('panels'); const o = menu.globalOffset
    return { x: r.x + o.x, y: r.y + o.y, width: r.width, height: r.height }
  })
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2)
  const index = ['requests', 'orders', 'quotes', 'context', 'feedback'].indexOf(id)
  for (let i = 0; i <= index; i++) await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.manager.activeAutoHideItemId)).toBe(id)
  // The model opens synchronously; Canvas hit geometry is assigned in the following render frame.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
}
test('compact workspace gives the editor room, opens tools on demand and restores owned groups', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await boot(page, `compact-${Date.now()}`)
  const id = await page.evaluate(() => (window as any).__PROCUREMENT__.app.activeId)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.compactLayout.compact)).toBe(true)
  await expect.poll(() => page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.size.width, id)).toBeGreaterThan(900)
  const rect = await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.paintBounds, id)
  await page.mouse.dblclick(rect.x + 180, rect.y + 44)
  await page.keyboard.press('Meta+a'); await page.keyboard.insertText('3'); await page.keyboard.press('Enter')
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.lines[0].quantity, id)).toBe('3')
  await page.screenshot({ path: test.info().outputPath('procurement-compact-editor.png') })
  await openCompactTool(page, 'quotes')
  const quoteRect = await page.evaluate(() => (window as any).__PROCUREMENT__.quoteGrid.paintBounds)
  await page.mouse.click(quoteRect.x + 60, quoteRect.y + 44)
  await clickControl(page, 'applyQuote')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.manager.activeAutoHideItemId)).toBeNull()
  await openCompactTool(page, 'requests')
  await page.screenshot({ path: test.info().outputPath('procurement-compact-panel.png') })
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.manager.activeAutoHideItemId)).toBeNull()
  await clickControl(page, 'save')
  await expect.poll(() => page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).record.draft.lines[0].quantity, id)).toBe('3')
  await page.setViewportSize({ width: 1440, height: 960 })
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.compactLayout.compact)).toBe(false)
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.manager.autoHideItems.map((i: any) => i.itemId))).toEqual(['feedback'])
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.lines[0].quantity, id)).toBe('3')
  const picker = await page.evaluate(() => (window as any).__PROCUREMENT__.layoutPicker.paintBounds)
  await page.mouse.click(picker.x + picker.width - 15, picker.y + picker.height / 2)
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.compactLayout.preference)).toBe('focus')
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.compactLayout.compact)).toBe(true)
  await page.mouse.click(picker.x + picker.width - 15, picker.y + picker.height / 2)
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.compactLayout.preference)).toBe('expanded')
  await page.setViewportSize({ width: 1024, height: 768 })
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.compactLayout.compact)).toBe(false)
})

test('resize defers during invalid input and preserves manually hidden and floating tools', async ({ page }) => {
  await boot(page, `compact-guard-${Date.now()}`)
  const id = await page.evaluate(() => {
    const t = (window as any).__PROCUREMENT__
    t.manager.autoHideItem('context')
    t.manager.floatItem('feedback', { x: 200, y: 300, width: 400, height: 180 })
    const d = t.app.create(['r5']); t.showDocument(d); t.documents.get(d.draft.id).grid.beginEdit(0, 'quantity'); return d.draft.id
  })
  await page.keyboard.insertText('1.5')
  await page.setViewportSize({ width: 1024, height: 768 })
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.compactLayout.compact)).toBe(false)
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.editingCell.text, id)).toBe('1.5')
  await page.keyboard.press('Escape')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.compactLayout.compact)).toBe(true)
  await page.setViewportSize({ width: 1440, height: 960 })
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.compactLayout.compact)).toBe(false)
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.manager.items.find((i: any) => i.itemId === 'context').placement.mode)).toBe('autoHide')
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.manager.items.find((i: any) => i.itemId === 'feedback').placement.mode)).toBe('floating')
})

test('compact request errors remain visible and 800px keeps the order editable', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 700 })
  await boot(page, `compact-small-${Date.now()}`)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.compactLayout.compact)).toBe(true)
  const id = await page.evaluate(() => (window as any).__PROCUREMENT__.app.activeId)
  await expect.poll(() => page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).grid.size.width, id)).toBeGreaterThan(700)
  await openCompactTool(page, 'requests')
  const rect = await page.evaluate(() => (window as any).__PROCUREMENT__.requestGrid.paintBounds)
  await page.mouse.click(rect.x + 20, rect.y + 44)
  await page.mouse.click(rect.x + 20, rect.y + 44 + 4 * 29)
  await clickControl(page, 'createOrder')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.overlay.activeModal?.title)).toBe('操作未完成')
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.app.activeId)).toBe(id)
  await page.screenshot({ path: test.info().outputPath('procurement-compact-800.png') })
})

async function openToolbarOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.commandToolbar.needsLayout)).toBe(false)
  const rect = await page.evaluate(() => {
    const toolbar = (window as any).__PROCUREMENT__.commandToolbar
    const r = toolbar.itemRect('__toolbar_overflow__'); const o = toolbar.globalOffset
    return { x: r.x + o.x, y: r.y + o.y, width: r.width, height: r.height }
  })
  await page.mouse.click(rect.x + rect.width / 2, rect.y + rect.height / 2)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.commandToolbar.debugState().openItemId)).toBe('__toolbar_overflow__')
}
test('toolbar buttons align with ordinary controls and show hover feedback', async ({ page }) => {
  await boot(page, `toolbar-height-${Date.now()}`)
  const rect = await page.evaluate(() => {
    const t = (window as any).__PROCUREMENT__
    const r = t.commandToolbar.itemRect('order.save'), o = t.commandToolbar.globalOffset
    return { ...r, x: r.x + o.x, y: r.y + o.y, buttonHeight: t.createOrder.size.height, pickerHeight: t.layoutPicker.size.height }
  })
  expect(rect.height).toBe(rect.buttonHeight)
  expect(rect.height).toBe(rect.pickerHeight)
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
  await page.screenshot({ path: test.info().outputPath('toolbar-height-hover-wide.png') })
})

test('command toolbar overflows data management and preserves menu actions and shortcuts', async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 760 })
  await boot(page, `command-toolbar-${Date.now()}`)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.commandToolbar.debugState().overflowGroupIds)).toEqual(['数据管理'])
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.commandToolbar.debugState().visibleItemIds)).toContain('order.save')
  const picker = await page.evaluate(() => (window as any).__PROCUREMENT__.layoutPicker.paintBounds)
  expect(picker.x + picker.width).toBeLessThanOrEqual(560)
  await openToolbarOverflow(page)
  await page.screenshot({ path: test.info().outputPath('procurement-command-overflow.png') })
  const download = page.waitForEvent('download')
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
  expect((await download).suggestedFilename()).toBe('procurement-snapshot.json')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.commands.evaluate('data.export').executing)).toBe(false)
  await openToolbarOverflow(page)
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.overlay.activeModal?.title)).toBe('重置演示数据')
  await page.keyboard.press('Escape')
  const id = await page.evaluate(() => { const t = (window as any).__PROCUREMENT__; t.app.changeRemark(t.app.activeId, '窄屏快捷键'); return t.app.activeId })
  await page.keyboard.press('Control+s')
  await expect.poll(() => page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).record.draft.remark, id)).toBe('窄屏快捷键')
  await page.keyboard.press('Meta+Enter')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.overlay.activeModal?.title)).toBe('提交审批')
  await page.keyboard.press('Escape')
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).record.status, id)).toBe('draft')
})


test('polished UI shows quote terms inline and returns from the order list to the editor', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await boot(page, `ui-finish-${Date.now()}`)
  const id = await page.evaluate(() => { const t = (window as any).__PROCUREMENT__; const d = t.app.create(['r5']); t.showDocument(d); return d.draft.id })
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.documents.get(id).summary.text, id)).toContain('待计价')
  await openCompactTool(page, 'quotes')
  const rect = await page.evaluate(() => (window as any).__PROCUREMENT__.quoteGrid.paintBounds)
  await page.mouse.click(rect.x + 60, rect.y + 44)
  const detail = await page.evaluate(() => (window as any).__PROCUREMENT__.quoteDetail.text)
  expect(detail).toContain('付款：'); expect(detail).toContain('质保：'); expect(detail).toContain('有效至：')
  await clickControl(page, 'applyQuote')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.manager.activeAutoHideItemId)).toBeNull()
  await openCompactTool(page, 'orders')
  const orderRect = await page.evaluate(() => (window as any).__PROCUREMENT__.orderGrid.paintBounds)
  await page.mouse.dblclick(orderRect.x + 70, orderRect.y + 44)
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.manager.activeAutoHideItemId)).toBeNull()
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.app.activeId)).toBe('sample-order-8')
})

test('create-order button grows with selection count and shrinks after deselection', async ({ page }) => {
  await boot(page, `button-label-${Date.now()}`)
  const original = await page.evaluate(() => (window as any).__PROCUREMENT__.createOrder.size.width)
  const grid = await page.evaluate(() => { const g = (window as any).__PROCUREMENT__.requestGrid; return { ...g.paintBounds, header: g.headerHeight, row: g.rowHeight } })
  for (let i = 0; i < 12; i++) {
    await page.mouse.click(grid.x + 20, grid.y + grid.header + grid.row * (i + 0.5))
    await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.createOrder.label)).toBe(`生成订单 (${i + 1})`)
    if (i === 0) await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.createOrder.size.width)).toBeGreaterThan(original)
  }
  const width12 = await page.evaluate(() => (window as any).__PROCUREMENT__.createOrder.size.width)
  await page.screenshot({ path: test.info().outputPath('procurement-button-fixed.png'), clip: { x: 0, y: 60, width: 325, height: 300 } })
  for (let i = 11; i >= 0; i--) await page.mouse.click(grid.x + 20, grid.y + grid.header + grid.row * (i + 0.5))
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.createOrder.label)).toBe('生成订单')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.createOrder.size.width)).toBe(original)
  expect(width12).toBeGreaterThan(original)
})

for (const width of [1440, 1024]) test(`validation feedback does not leave a dock tab attached to the pointer at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 960 })
  await boot(page, `pointer-validation-${width}-${Date.now()}`)
  if (width < 1240) await openCompactTool(page, 'requests')
  const g = await page.evaluate(() => { const t = (window as any).__PROCUREMENT__.requestGrid; return { ...t.paintBounds, rowHeight: t.rowHeight, headerHeight: t.headerHeight } })
  for (let i = 0; i < 3; i++) await page.mouse.click(g.x + 20, g.y + g.headerHeight + g.rowHeight * (i + .5))
  await clickControl(page, 'createOrder')
  const id = await page.evaluate(() => (window as any).__PROCUREMENT__.app.activeId)
  await clickControl(page, 'submit')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.overlay.activeModal?.title)).toBe('提交审批')
  await page.evaluate(() => (window as any).__PROCUREMENT__.overlay.closeModal('ok'))
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.manager.activeAutoHideItemId)).toBe('feedback')
  const rect = await page.evaluate(id => (window as any).__PROCUREMENT__.tabRect(id), id)
  await page.mouse.click(rect.x + 30, rect.y + rect.height / 2)
  await page.mouse.move(rect.x + 100, rect.y + 160, { steps: 10 })
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.manager.isDragging)).toBe(false)
  await clickTab(page, 'sample-order-8')
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.app.activeId)).toBe('sample-order-8')
  await page.mouse.move(rect.x + 30, rect.y + rect.height / 2)
  await page.mouse.down()
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.manager.activeAutoHideItemId)).toBe('feedback')
  await page.mouse.up()
  await page.mouse.move(rect.x + 70, rect.y + rect.height / 2)
  await page.mouse.move(rect.x + 100, rect.y + 160, { steps: 10 })
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.manager.isDragging)).toBe(false)
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.tabPointerState(id), id)).toEqual({ pressed: '', dragging: '' })
  await page.screenshot({ path: test.info().outputPath('after-validation-header-click.png') })
  await page.keyboard.press('Escape')
  await page.mouse.move(rect.x + 30, rect.y + rect.height / 2)
  await page.mouse.down()
  await page.mouse.move(rect.x + 100, rect.y + 160, { steps: 10 })
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.manager.isDragging)).toBe(true)
  await page.mouse.up()
  expect(await page.evaluate(() => (window as any).__PROCUREMENT__.manager.isDragging)).toBe(false)
  expect(await page.evaluate(id => (window as any).__PROCUREMENT__.app.documents.get(id).draft.lines.length, id)).toBe(3)
})

test('order headers offer column commands and keep the active document when filtering', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await boot(page, `headers-${Date.now()}`)
  await openCompactTool(page, 'orders')
  const { x, y, before } = await page.evaluate(() => {
    const t = (window as any).__PROCUREMENT__
    const origin = t.orderGrid.globalOffset
    return { x: origin.x + 52, y: origin.y + 12, before: t.app.activeId }
  })
  await page.mouse.click(x, y, { button: 'right' })
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.orderGrid.debugPopupState().columnMenu.columnKey)).toBe('number')
  await page.keyboard.press('Escape')
  await page.evaluate(() => (window as any).__PROCUREMENT__.orderGrid.setFilterValue('number', 'no-such-order'))
  await expect.poll(() => page.evaluate(() => (window as any).__PROCUREMENT__.orderGrid.effectiveDataState)).toBe('empty')
  const result = await page.evaluate(() => {
    const t = (window as any).__PROCUREMENT__
    t.orderGrid.clearAllFilters()
    return [t.orderGrid.effectiveDataState, t.app.activeId]
  })
  expect(result).toEqual(['ready', before])
})
