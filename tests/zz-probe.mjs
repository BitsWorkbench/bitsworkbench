import { chromium, devices } from 'playwright'
const browser = await chromium.launch()
const ctx = await browser.newContext({ ...devices['Pixel 7'] })
const page = await ctx.newPage()
await page.goto('http://localhost:4219/')
await page.waitForFunction(() => window.openCodeBot?.learn?.journey, null, { timeout: 30000 })
await page.keyboard.press('Escape')
await page.evaluate(() => window.openCodeBot.learn.journey.places.openPalette('loops'))
await page.waitForTimeout(800)
const f = await page.evaluate(() => {
  const P = window.openCodeBot.learn.journey.places
  const fl = P.workspace.getFlyout(), fw = fl.getWorkspace()
  const b = fw.getTopBlocks(true).at(-1)
  const before = b.getSvgRoot().getBoundingClientRect().top
  const xy = b.getRelativeToSurfaceXY()
  const sb = fw.scrollbar
  const v = fw.getMetricsManager().getViewMetrics(), c = fw.getMetricsManager().getContentMetrics()
  sb.set(sb.hScroll ? 0 : 0, 200)
  const after = b.getSvgRoot().getBoundingClientRect().top
  return { before, after, xy: [xy.x, xy.y], scale: fw.scale, v, c, methods: Object.getOwnPropertyNames(Object.getPrototypeOf(sb)).join(',') }
})
console.log(JSON.stringify(f))
await page.evaluate(() => { const tb = window.openCodeBot.learn.journey.places.workspace.getToolbox(); tb.HtmlDiv.scrollTop = 200 })
await page.waitForTimeout(300)
console.log(await page.evaluate(() => { const P = window.openCodeBot.learn.journey.places; return JSON.stringify([P.workspace.getFlyout().isVisible(), P.workspace.getToolbox().getToolboxItemById('variables').getDiv().getBoundingClientRect().top]) }))
await browser.close()
