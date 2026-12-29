import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const example = resolve(root, 'examples/basic-app')
const url = 'http://127.0.0.1:4174/'
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const server = spawn(npm, ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4174', '--strictPort'], {
  cwd: example,
  stdio: ['ignore', 'pipe', 'pipe'],
  detached: process.platform !== 'win32',
})
let serverOutput = ''
for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { serverOutput += chunk.toString() })

const geometry = {
  projectAtlas: [94, 274],
  newTask: [274, 247],
  drawerTitle: [984, 138],
  drawerCreate: [925, 478],
  drawerDateClear: [1212, 403],
  drawerCalendar: [1232, 403],
  calendarToday: [926, 361],
  firstTask: [432, 418],
  drawerStatus: [1100, 338],
  statusDone: [919, 431],
  drawerSave: [931, 478],
  settings: [1210, 36],
  darkTheme: [1181, 150],
  controlsTab: [139, 91],
  workbenchTab: [65, 91],
  dataTab: [218, 91],
  canvasWorkspaceTab: [334, 91],
}

function canvasHash(area) {
  const canvas = document.querySelector('canvas#app')
  if (!(canvas instanceof HTMLCanvasElement)) return null
  const pixels = canvas.getContext('2d')?.getImageData(area.x, area.y, area.width, area.height).data
  if (!pixels) return null
  let hash = 2166136261
  for (const byte of pixels) hash = Math.imul(hash ^ byte, 16777619)
  return hash >>> 0
}

async function hash(page, area) { return page.evaluate(canvasHash, area) }

async function expectCanvasChange(page, area, before) {
  await page.waitForFunction(({ area, before }) => {
    const canvas = document.querySelector('canvas#app')
    if (!(canvas instanceof HTMLCanvasElement)) return false
    const pixels = canvas.getContext('2d')?.getImageData(area.x, area.y, area.width, area.height).data
    if (!pixels) return false
    let next = 2166136261
    for (const byte of pixels) next = Math.imul(next ^ byte, 16777619)
    return (next >>> 0) !== before
  }, { area, before })
}

async function backgroundRed(page) {
  return page.evaluate(() => document.querySelector('canvas#app')?.getContext('2d')?.getImageData(500, 20, 1, 1).data[0])
}

// Freeze Date only. Keep animation frames and timers running in real time.
const sampleDay = new Date('2026-12-23T12:00:00Z')
async function openSample(browser, width, height, day = sampleDay) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1, timezoneId: 'UTC' })
  await page.clock.setFixedTime(day)
  return page
}

let browser
try {
  let ready = false
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null) throw new Error(`Showcase server exited early: ${serverOutput}`)
    try { if ((await fetch(url)).ok) { ready = true; break } } catch {}
    await sleep(100)
  }
  if (!ready) throw new Error(`Showcase server did not start: ${serverOutput}`)

  browser = await chromium.launch({ headless: true })
  const page = await openSample(browser, 1280, 720)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const dockIs = value => page.waitForFunction(expected =>
    new URL(location.href).searchParams.get('dock') === expected, value)
  await page.goto(url + '?keep=1&dock=/tasks/DS-101#sample', { waitUntil: 'networkidle' })
  await page.mouse.click(...geometry.drawerTitle)
  await page.waitForFunction(() => document.activeElement?.value === 'Refresh navigation system')
  await page.keyboard.press('Escape')
  await dockIs(null)
  assert.equal(new URL(page.url()).searchParams.get('keep'), '1')
  assert.equal(new URL(page.url()).hash, '#sample')

  await page.goto(url + '?keep=1&dock=/tasks/DS-101&dock=/tasks/DS-102#sample', { waitUntil: 'networkidle' })
  assert.equal(new URL(page.url()).searchParams.getAll('dock').length, 2)
  await page.mouse.click(...geometry.canvasWorkspaceTab)
  await dockIs('/workspace/items')
  const repaired = new URL(page.url())
  assert.deepEqual(repaired.searchParams.getAll('dock'), ['/workspace/items'])
  assert.equal(repaired.searchParams.get('keep'), '1')
  assert.equal(repaired.hash, '#sample')

  await page.goto(url + '?dock=/workspace/trend', { waitUntil: 'networkidle' })
  await page.mouse.click(885, 296) // Inspector, beside Trend in the right-hand group.
  await dockIs('/workspace/inspector')
  await page.reload({ waitUntil: 'networkidle' })
  await page.mouse.click(950, 296) // Trend
  await dockIs('/workspace/trend')
  await page.mouse.click(...geometry.workbenchTab)
  await dockIs(null)

  await page.goto(url, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => document.querySelector('canvas#app')?.width >= 1280)

  const totalArea = { x: 215, y: 421, width: 72, height: 44 }
  const initialTotal = await hash(page, totalArea)
  await page.mouse.click(...geometry.projectAtlas)
  await expectCanvasChange(page, totalArea, initialTotal)

  const filteredTotal = await hash(page, totalArea)
  await page.mouse.click(...geometry.newTask)
  await page.waitForTimeout(350)
  const dueArea = { x: 904, y: 395, width: 145, height: 17 }
  const dueBeforeClear = await hash(page, dueArea)
  await page.mouse.click(...geometry.drawerDateClear)
  await expectCanvasChange(page, dueArea, dueBeforeClear)
  const dueCleared = await hash(page, dueArea)
  await page.mouse.click(...geometry.drawerTitle)
  await page.keyboard.type('Launch readiness review')
  const errorArea = { x: 882, y: 423, width: 185, height: 27 }
  const beforeError = await hash(page, errorArea)
  await page.mouse.click(...geometry.drawerCreate)
  await expectCanvasChange(page, errorArea, beforeError)
  await page.mouse.click(...geometry.drawerCalendar)
  await page.waitForTimeout(180)
  await page.mouse.click(...geometry.calendarToday)
  await expectCanvasChange(page, dueArea, dueCleared)
  await page.mouse.click(...geometry.drawerCreate)
  await page.waitForTimeout(350)
  await expectCanvasChange(page, totalArea, filteredTotal)
  await page.waitForTimeout(350)

  const doneArea = { x: 475, y: 421, width: 65, height: 46 }
  const beforeDone = await hash(page, doneArea)
  await page.mouse.move(1170, 620)
  for (let index = 0; index < 10; index++) await page.mouse.wheel(0, 500)
  const drawerArea = { x: 880, y: 110, width: 190, height: 130 }
  const beforeDrawer = await hash(page, drawerArea)
  await page.waitForTimeout(450) // Let smooth scrolling settle before hitting a row.
  await page.mouse.click(...geometry.firstTask)
  await expectCanvasChange(page, drawerArea, beforeDrawer)
  await page.waitForTimeout(350)
  await dockIs('/tasks/DS-101')
  await page.mouse.click(...geometry.drawerStatus)
  await page.mouse.click(...geometry.statusDone)
  await page.mouse.click(...geometry.drawerSave)
  await dockIs(null)
  await page.waitForTimeout(350)
  await page.mouse.move(1170, 620)
  for (let index = 0; index < 10; index++) await page.mouse.wheel(0, -500)
  await expectCanvasChange(page, doneArea, beforeDone)

  assert.ok((await backgroundRed(page)) > 180, 'light theme expected before switch')
  await page.waitForTimeout(5500) // Let success toasts clear the settings trigger.
  await page.mouse.click(...geometry.settings)
  await page.waitForTimeout(200)
  await page.mouse.click(...geometry.darkTheme)
  await page.waitForFunction(() => document.querySelector('canvas#app')?.getContext('2d')?.getImageData(500, 20, 1, 1).data[0] < 80)
  await page.mouse.click(...geometry.controlsTab)
  await page.mouse.click(...geometry.dataTab)
  await page.mouse.click(...geometry.workbenchTab)
  const beforeReload = await hash(page, totalArea)
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => document.querySelector('canvas#app')?.width >= 1280)
  await expectCanvasChange(page, totalArea, beforeReload)
  assert.ok((await backgroundRed(page)) < 80, 'dark theme should persist after reload')
  const beforeWorkspace = await hash(page, { x: 30, y: 150, width: 420, height: 130 })
  await page.mouse.click(...geometry.canvasWorkspaceTab)
  await expectCanvasChange(page, { x: 30, y: 150, width: 420, height: 130 }, beforeWorkspace)
  const gridArea = { x: 40, y: 448, width: 290, height: 48 }
  const beforeFilter = await hash(page, gridArea)
  await page.mouse.click(220, 386)
  await page.keyboard.type('ITEM-09999')
  await expectCanvasChange(page, gridArea, beforeFilter)
  const floatArea = { x: 900, y: 325, width: 270, height: 180 }
  const beforeFloat = await hash(page, floatArea)
  await page.mouse.click(94, 250)
  await expectCanvasChange(page, floatArea, beforeFloat)
  const beforeDock = await hash(page, floatArea)
  await page.mouse.click(226, 250)
  await expectCanvasChange(page, floatArea, beforeDock)
  assert.deepEqual(errors, [])
  await page.close()

  // On January 2 the first three Atlas tasks fall in December.
  const january = await openSample(browser, 1280, 720, new Date('2027-01-02T12:00:00Z'))
  january.on('pageerror', error => errors.push(error.message))
  await january.goto(url, { waitUntil: 'networkidle' })
  const januaryTotal = await hash(january, totalArea)
  await january.mouse.click(...geometry.projectAtlas)
  await expectCanvasChange(january, totalArea, januaryTotal)
  await january.mouse.move(1170, 620)
  for (let index = 0; index < 10; index++) await january.mouse.wheel(0, 500)
  await january.waitForTimeout(450) // Let smooth scrolling settle before hitting a row.
  await january.mouse.click(...geometry.firstTask)
  await january.waitForFunction(() => new URL(location.href).searchParams.get('dock') === '/tasks/DS-104')
  await january.close()

  for (const width of [768, 390]) {
    const responsive = await openSample(browser, width, 760)
    responsive.on('pageerror', error => errors.push(error.message))
    // Observe the confirmation drawn by the production app. Font metrics and
    // wrapping shift dashboard counters between platforms and viewport widths.
    await responsive.addInitScript(() => {
      for (const Context of [globalThis.CanvasRenderingContext2D, globalThis.OffscreenCanvasRenderingContext2D]) {
        if (!Context) continue
        const draw = Context.prototype.fillText
        Context.prototype.fillText = function (text, ...args) {
          const result = draw.call(this, text, ...args)
          if (text === 'Task created') window.taskCreatedPainted = true
          return result
        }
      }
    })
    await responsive.goto(url, { waitUntil: 'networkidle' })
    await responsive.waitForFunction(() => document.querySelector('canvas#app')?.width >= 300)
    await responsive.mouse.click(137, width === 390 ? 303 : 254)
    await responsive.waitForTimeout(350)
    const calendarArea = width === 390
      ? { x: 66, y: 122, width: 188, height: 250 }
      : { x: 372, y: 122, width: 188, height: 250 }
    const beforeCalendar = await hash(responsive, calendarArea)
    await responsive.mouse.click(width === 390 ? 345 : 724, 403)
    await responsive.waitForTimeout(180)
    await expectCanvasChange(responsive, calendarArea, beforeCalendar)
    await responsive.keyboard.press('Escape') // Close the calendar without changing the date.
    await responsive.mouse.click(width === 390 ? 170 : 590, 148)
    await responsive.keyboard.type(`Responsive task ${width}`)
    await responsive.mouse.click(width === 390 ? 106 : 410, 478)
    await responsive.waitForTimeout(500)
    await responsive.waitForFunction(() => window.taskCreatedPainted === true)
    const beforeWorkspace = await hash(responsive, { x: 30, y: 184, width: 250, height: 125 })
    if (width === 390) {
      await responsive.mouse.click(350, 141)
      await responsive.mouse.click(240, 173)
    } else {
      await responsive.mouse.click(334, 91)
    }
    await expectCanvasChange(responsive, { x: 30, y: 184, width: 250, height: 125 }, beforeWorkspace)
    await responsive.close()
  }
  assert.deepEqual(errors, [])
  console.log('Showcase browser smoke passed: task and workspace deep links, workbench flow, 10,000-row grid filter, float/dock panels, responsive pages')
} finally {
  try { await browser?.close() } finally {
    try {
      if (server.pid && process.platform !== 'win32') process.kill(-server.pid, 'SIGTERM')
      else server.kill('SIGTERM')
    } catch (error) { if (error.code !== 'ESRCH') throw error }
    server.stdout.destroy()
    server.stderr.destroy()
  }
}
