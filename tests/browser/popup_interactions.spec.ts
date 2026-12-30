import { test, expect } from 'playwright/test'
declare const popupAudit: any
for (const dark of [false, true]) test(`popup confirmation and input ownership (${dark ? 'dark' : 'light'})`, async ({ page }, info) => {
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  await page.evaluate(html => { document.body.innerHTML = html; (window as any).popupAudit = (window as any).renderingUnderTest }, '<canvas width="900" height="650" style="position:fixed;inset:0"></canvas>')
  await page.evaluate(dark => {
    const a = popupAudit, manager = a.PopupManager.instance
    const theme = dark ? a.ImGuiDarkTheme : a.ModernCompactLightTheme
    const canvas = document.querySelector('canvas')!, ctx = canvas.getContext('2d')!
    manager.setContextProvider(() => ({ theme, viewport: { width: 900, height: 650, dpr: 1 } }))
    const paint = () => { ctx.fillStyle = dark ? '#20242b' : '#ffffff'; ctx.fillRect(0, 0, 900, 650); manager.current?.paint(new a.PaintContext(ctx, theme)) }
    manager.setPaintInvalidator(() => requestAnimationFrame(paint))
    for (const [native, method, type] of [['pointermove', 'handlePointerMove', 'move'], ['pointerdown', 'handlePointerDown', 'down'], ['pointerup', 'handlePointerUp', 'up']]) {
      canvas.addEventListener(native, (e: any) => { manager[method]({ pointerId: e.pointerId, pointerType: e.pointerType, button: e.button, buttons: e.buttons, type, position: { x: e.clientX, y: e.clientY } }); paint() })
    }
    const anchor = { [a.GET_POPUP_ANCHOR_RECT]: () => ({ x: 30, y: 20, width: 240, height: 28 }) }
    const t: any = { result: null, popup: null, open(kind: string) {
      manager.current?.close(); t.result = null
      const onSelect = (value: unknown) => { t.result = value; return true }
      const base = { anchor, onSelect, onClose() {} }
      if (kind === 'dropdown') { t.popup = new a.DropdownPopup(); t.popup.open({ ...base, options: ['Alpha', 'Beta', 'Gamma'].map(value => ({value, label:value})), selectedValue:'Alpha', searchable:false, maxVisibleItems:8 }) }
      if (kind === 'color') { t.popup = new a.ColorPickerPopup(); t.popup.open({ ...base, color:{r:29,g:95,b:191,a:1}, onConfirm:onSelect, onCancel(){} }) }
      if (kind === 'time') { t.popup = new a.TimePickerPopup(); t.popup.open({ ...base, value:'08:30', precision:'minute', hourStep:1, minuteStep:1, secondStep:1 }) }
      if (kind === 'range') { t.popup = new a.TimeRangePickerPopup(); t.popup.open({ ...base, value:{start:'08:30',end:'17:30'}, precision:'minute', hourStep:1, minuteStep:1, secondStep:1, allowOvernight:false }) }
      if (kind === 'date') { t.popup = new a.DatePickerPopup(); t.popup.open({ ...base, selected: {year:2026,month:4,day:14} }) }
      if (kind === 'dates') { t.popup = new a.DateRangePickerPopup(); t.popup.open({ ...base, value:{start:'2026-10-22',end:'2026-10-23'} }) }
      if (kind === 'tree') { t.popup = (new a.RenderDropTreeEdit({ roots: [] }))._popup; t.popup.open({ ...base, selectedValue:'a', searchable:false, maxVisibleItems:8, initialQuery:'', resolveRoots:()=>[{key:'a',label:'Office'},{key:'b',label:'Equipment'}] }) }
      paint()
    } }; (window as any).audit = t; paint()
  }, dark)
  const open = async (kind: string) => page.evaluate(kind => (window as any).audit.open(kind), kind)
  const visible = () => page.evaluate(() => (window as any).audit.popup.visible)
  const result = () => page.evaluate(() => (window as any).audit.result)
  await open('dropdown')
  await page.keyboard.press('Enter')
  expect(await result()).toBe('Alpha'); expect(await visible()).toBe(false)
  await open('dropdown')
  await page.mouse.move(100, 120)
  await page.screenshot({ path: info.outputPath('dropdown-hover.png') })
  await page.keyboard.press('ArrowDown')
  await page.screenshot({ path: info.outputPath('dropdown-keyboard.png') })
  await page.keyboard.press('Enter')
  expect(await result()).toBe('Beta'); expect(await visible()).toBe(false)
  for (const kind of ['color', 'time', 'range', 'tree']) {
    await open(kind)
    await page.screenshot({ path: info.outputPath(`${kind}-default.png`) })
    await page.keyboard.press('Enter')
    expect(await visible(), kind).toBe(false); expect(await result(), kind).not.toBeNull()
    await open(kind); await page.keyboard.press('Escape'); expect(await visible()).toBe(false)
  }
  await open('range'); await page.keyboard.press('Tab'); await page.keyboard.press('Tab')
  await page.screenshot({ path: info.outputPath('range-focus-end.png') })
  await page.keyboard.press('Escape')
  await open('date')
  const calendar = await page.evaluate(() => (window as any).audit.popup.debugState())
  const header = { x: calendar.panelX + calendar.panelW / 2, y: calendar.panelY + 18 }
  await page.mouse.click(header.x, header.y)
  await page.keyboard.press('ArrowRight')
  expect(await page.evaluate(() => (window as any).audit.popup.debugState().viewMonth)).toBe(5)
  await page.screenshot({ path: info.outputPath('month-keyboard-focus.png') })
  await page.mouse.move(calendar.panelX + 30, calendar.panelY + 55)
  await page.screenshot({ path: info.outputPath('month-mouse-hover.png') })
  await page.mouse.move(600, 400)
  await page.screenshot({ path: info.outputPath('month-after-leave.png') })
  await page.mouse.click(header.x, header.y)
  await page.keyboard.press('ArrowRight')
  expect(await page.evaluate(() => (window as any).audit.popup.debugState().viewYear)).toBe(2027)
  await page.screenshot({ path: info.outputPath('year-keyboard-focus.png') })
  await page.keyboard.press('Enter')
  expect(await page.evaluate(() => (window as any).audit.popup.debugState().viewMode)).toBe('month')
  await page.keyboard.press('Enter')
  expect(await page.evaluate(() => (window as any).audit.popup.debugState().viewMode)).toBe('day')
  await page.keyboard.press('Enter')
  expect(await result()).toEqual({year:2027,month:5,day:14})
  expect(await visible()).toBe(false)
  await open('dates')
  const rect = await page.evaluate(() => (window as any).audit.popup.debugState())
  await page.mouse.click(rect.panelX + rect.panelW / 2, rect.panelY + rect.panelH - 14)
  expect(await visible()).toBe(false)
  expect(await result()).toEqual({start:'2026-10-22',end:'2026-10-23'})
})

// Uses the built public entry and actual browser pointer/keyboard dispatch.
declare const dateConfirmationAudit: any

test('date fields accept empty OK, close on date selection and retain date-time drafts', async ({ page }, info) => {
  await page.clock.setFixedTime(new Date(2026, 10, 30, 10, 15, 30))
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  await page.evaluate(() => {
    const a = (window as any).renderingUnderTest
    document.body.innerHTML = '<canvas id="app" style="position:fixed;inset:0;width:100%;height:100%"></canvas>'
    const fields = [new a.RenderDatePicker({ value: '', width: 280 }), new a.RenderDatePicker({ value: '', width: 280, showTime: true })]
    const root = new a.RenderStackPanel({ padding: 24, spacing: 20 })
    fields.forEach((child: any, index: number) => root.addChild(new a.RenderFormField({ label: index ? 'Date and time' : 'Date', labelWidth: 110, child })))
    const main = new a.RenderWindow({ title: 'Date confirmation', chrome: 'none', width: 900, height: 650 })
    main.addChild(root)
    const host = a.Application.mount('#app').run(main, { theme: a.ModernCompactLightTheme })
    ;(window as any).dateConfirmationAudit = { fields, host }
  })
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForTimeout(100)
  const open = async (index: number) => {
    const position = await page.evaluate(index => dateConfirmationAudit.fields[index].globalOffset, index)
    await page.mouse.click(position.x + 12, position.y + 13)
    return page.evaluate(index => dateConfirmationAudit.fields[index]._popup.debugState(), index)
  }
  const selectDay = async (p: any) => page.mouse.click(p.panelX + p.padding + p.cellSize * 4.5, p.panelY + p.headerHeight + p.cellSize * 1.5)
  const confirm = async (p: any) => page.mouse.click(p.panelX + p.panelW / 2, p.panelY + p.panelH - p.footerHeight / 2)
  let p = await open(0)
  await confirm(p)
  expect(await page.evaluate(() => dateConfirmationAudit.fields[0].value)).toBe('2026-11-30')
  p = await open(0)
  await selectDay(p)
  expect(await page.evaluate(() => dateConfirmationAudit.fields[0].value)).toBe('2026-11-05')
  expect(await page.evaluate(() => dateConfirmationAudit.fields[0]._popup.visible)).toBe(false)
  p = await open(1)
  await selectDay(p)
  expect(await page.evaluate(() => dateConfirmationAudit.fields[1].value)).toBe('')
  expect(await page.evaluate(() => dateConfirmationAudit.fields[1]._popup.visible)).toBe(true)
  const hour = await page.evaluate(() => dateConfirmationAudit.fields[1]._popup.debugState().segments.hour)
  await page.mouse.click(hour.x + hour.w / 2, hour.y + hour.h / 2)
  await page.keyboard.press('1')
  await page.keyboard.press('4')
  await page.screenshot({ path: info.outputPath('date-time-pending.png') })
  await confirm(await page.evaluate(() => dateConfirmationAudit.fields[1]._popup.debugState()))
  expect(await page.evaluate(() => dateConfirmationAudit.fields[1].value)).toBe('2026-11-05T14:00:00')
  expect(await page.evaluate(() => dateConfirmationAudit.fields[1]._popup.visible)).toBe(false)
  await page.screenshot({ path: info.outputPath('dates-confirmed.png') })
  expect(errors).toEqual([])
  await page.evaluate(() => dateConfirmationAudit.host.dispose())
})

declare const inputSessionAudit: any

test('input sessions preserve command cancellation, composition and window ownership', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  await page.evaluate(() => {
    const a = (window as any).renderingUnderTest
    document.body.innerHTML = '<canvas id="app" style="position:fixed;inset:0;width:100%;height:100%"></canvas>'
    const main = new a.RenderWindow({ title: 'Main', chrome: 'none', width: 900, height: 650 })
    const first = new a.RenderTextBox({ value: '', width: 280 })
    main.addChild(first)
    const host = a.Application.mount('#app').run(main)
    const other = new a.RenderWindow({ title: 'Other', x: 400, y: 140, width: 360, height: 240 })
    const second = new a.RenderTextBox({ value: '' })
    const combo = new a.RenderComboBox({ searchable: true, options: [{ value: 'a', label: 'Alpha' }, { value: 'b', label: 'Beta' }] })
    other.addChild(second); other.addChild(combo)
    host.uiServices.showWindow(other)
    const counts = [0, 0], managers = [new a.CommandManager(), new a.CommandManager()]
    const bindings = [main, other].map((source, index) => {
      managers[index].rootScope.register({ id: 'probe', title: 'Probe', shortcut: 'F6', execute: () => { counts[index]++ } })
      return new a.CommandShortcutController({ commandManager: managers[index], source })
    })
    main.addKeyboardEventListener('keydown', (event: any) => { if (event.key === 'F6') event.preventDefault() }, { capture: true, once: true })
    ;(window as any).inputSessionAudit = { fields: [first, second], combo, host, bindings, managers, counts }
    first.requestFocus()
  })
  await page.keyboard.press('F6')
  expect(await page.evaluate(() => inputSessionAudit.counts)).toEqual([0, 0])
  await page.keyboard.press('F6')
  await expect.poll(() => page.evaluate(() => inputSessionAudit.counts)).toEqual([1, 0])
  await page.keyboard.insertText('Alpha')
  await page.evaluate(() => {
    const ta = document.activeElement as HTMLTextAreaElement
    ta.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
    ta.dispatchEvent(new CompositionEvent('compositionupdate', { data: '中文', bubbles: true }))
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: 'F6', isComposing: true, bubbles: true, cancelable: true }))
    ta.value = 'Alpha中文'; ta.setSelectionRange(7, 7)
    ta.dispatchEvent(new CompositionEvent('compositionend', { data: '中文', bubbles: true }))
  })
  expect(await page.evaluate(() => inputSessionAudit.counts)).toEqual([1, 0])
  expect(await page.evaluate(() => inputSessionAudit.fields[0].value)).toBe('Alpha中文')
  await page.evaluate(() => inputSessionAudit.fields[1].requestFocus())
  await page.keyboard.press('F6')
  await page.keyboard.insertText('Beta')
  await expect.poll(() => page.evaluate(() => inputSessionAudit.counts)).toEqual([1, 1])
  expect(await page.evaluate(() => inputSessionAudit.fields.map((field: any) => field.value))).toEqual(['Alpha中文', 'Beta'])
  const position = await page.evaluate(() => inputSessionAudit.combo.globalOffset)
  await page.mouse.click(position.x + 12, position.y + 13)
  await page.keyboard.insertText('Alpha')
  expect(await page.evaluate(() => inputSessionAudit.combo._popup.visible)).toBe(true)
  await page.screenshot({ path: info.outputPath('input-window-popup.png') })
  await page.keyboard.press('Escape')
  expect(await page.evaluate(() => inputSessionAudit.combo._popup.visible)).toBe(false)
  expect(await page.evaluate(() => inputSessionAudit.combo.isFocused)).toBe(true)
  expect(await page.evaluate(() => inputSessionAudit.fields.map((field: any) => field.value))).toEqual(['Alpha中文', 'Beta'])
  await page.evaluate(() => {
    inputSessionAudit.bindings.forEach((binding: any) => binding.dispose())
    inputSessionAudit.managers.forEach((manager: any) => manager.dispose())
    inputSessionAudit.host.dispose()
  })
  expect(errors).toEqual([])
})

declare const hoverHandoffAudit: any

test('popup hover keeps its tooltip and hidden pressed content cannot click', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  await page.evaluate(() => {
    const a = (window as any).renderingUnderTest
    document.body.innerHTML = '<canvas id="app" style="position:fixed;inset:0;width:100%;height:100%"></canvas>'
    const main = new a.RenderWindow({ title: 'Hover transition', chrome: 'none', width: 900, height: 650 })
    const button = new a.RenderButton({ label: 'Main button', tooltip: 'Main hint', width: 260 })
    button.tooltipDelay = 0
    main.addChild(button)
    const host = a.Application.mount('#app').run(main, { theme: a.ModernCompactLightTheme })
    const events: string[] = [], clicks: string[] = []
    const content = new a.RenderButton({ label: 'Popup button', tooltip: 'Popup hint', width: 260, onClick: () => clicks.push('click') })
    content.tooltipDelay = 0
    const anchor = { [a.GET_POPUP_ANCHOR_RECT]: () => ({ x: button.globalOffset.x, y: button.globalOffset.y, width: button.size.width, height: button.size.height }) }
    const popup = new a.PopoverPopup({ anchor, content, width: 280 })
    button.addPointerEventListener('pointerleave', () => events.push('main leave'))
    content.addPointerEventListener('pointerenter', () => events.push('popup enter'))
    ;(window as any).hoverHandoffAudit = { host, button, content, popup, events, clicks }
  })
  await page.waitForFunction(() => hoverHandoffAudit.button.size.width > 0)
  const position = await page.evaluate(() => hoverHandoffAudit.button.globalOffset)
  await page.mouse.move(position.x + 30, position.y + 12)
  await page.evaluate(() => hoverHandoffAudit.popup.open())
  const rect = await page.evaluate(() => hoverHandoffAudit.popup.debugState().panelRect)
  await page.mouse.move(rect.x + 30, rect.y + 15)
  await expect.poll(() => page.evaluate(() => hoverHandoffAudit.host.uiServices.tooltipManager.visible)).toBe(true)
  expect(await page.evaluate(() => hoverHandoffAudit.events)).toEqual(['main leave', 'popup enter'])
  await page.mouse.move(rect.x + 31, rect.y + 15)
  expect(await page.evaluate(() => hoverHandoffAudit.host.uiServices.tooltipManager.visible)).toBe(true)
  await page.screenshot({ path: info.outputPath('popup-hover.png') })
  await page.mouse.down()
  await page.evaluate(() => { hoverHandoffAudit.content.visible = false })
  await page.mouse.up()
  expect(await page.evaluate(() => hoverHandoffAudit.clicks)).toEqual([])
  await page.evaluate(() => hoverHandoffAudit.popup.close())
  await page.mouse.move(850, 600)
  expect(await page.evaluate(() => hoverHandoffAudit.host.uiServices.tooltipManager.visible)).toBe(false)
  await page.evaluate(() => {
    hoverHandoffAudit.content.dispose()
    hoverHandoffAudit.host.dispose()
  })
  await page.mouse.move(860, 610)
  expect(errors).toEqual([])
})

test('a long dropdown reuses label widths and bounds its entrance damage', async ({ page }) => {
  await page.goto('/')
  await page.waitForFunction(() => !!(window as any).renderingUnderTest)
  const result = await page.evaluate(() => {
    const a = (window as any).renderingUnderTest
    const manager = a.PopupManager.instance
    const theme = a.ImGuiLightTheme
    manager.setContextProvider(() => ({ theme, viewport: { width: 900, height: 650, dpr: 1 } }))
    const ctx = document.createElement('canvas').getContext('2d')!
    const popup = new a.DropdownPopup()
    let reads = 0
    const options = Array.from({ length: 5000 }, (_, i) => ({
      value: String(i), get label() { reads++; return 'Item ' + i },
    }))
    popup.open({ anchor: { [a.GET_POPUP_ANCHOR_RECT]: () => ({ x: 120, y: 40, width: 180, height: 30 }) },
      options, selectedValue: '0', searchable: false, maxVisibleItems: 10, onSelect() {}, onClose() {} })
    try {
      const paint = new a.PaintContext(ctx, theme)
      popup.paint(paint)
      const initial = reads
      reads = 0
      for (let i = 0; i < 12; i++) popup.paint(paint)
      const damage = popup.entrancePaintBounds(manager.context)
      return { initial, reads, width: damage?.width, height: damage?.height }
    } finally { popup.close() }
  })
  expect(result.initial).toBeGreaterThanOrEqual(5000)
  expect(result.reads).toBeLessThan(5000)
  expect(result.width).toBeLessThan(900)
  expect(result.height).toBeLessThan(650)
})
