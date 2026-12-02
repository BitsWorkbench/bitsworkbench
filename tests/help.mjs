/**
 * Help (⋯ menu, Help & shortcuts): a drawer from the right, as Learn's is,
 * with a tab for each topic. On a Chromebook and on a phone (a Pixel 7, by
 * touch), in English and Spanish: it opens from the menu over a dimmed page
 * that the keyboard cannot reach; its tabs show one short page each and move
 * with the arrow keys, Home and End; the topic last read opens next time;
 * clicking away, ✕ and Esc put it away, back to the ⋯ menu; nothing runs off
 * the side, and each page is short.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { chromium, devices } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}

let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const TOPICS = ['start', 'code', 'sim', 'usb', 'keys']
const WORDS = {
  en: { menu: 'Help & shortcuts', tabs: ['Start', 'Blocks and Python', 'Simulator', 'Real device', 'Shortcuts'] },
  es: { menu: 'Ayuda y atajos', tabs: ['Empezar', 'Bloques y Python', 'Simulador', 'Dispositivo real', 'Atajos'] },
}
const SIZES = [
  ['Chromebook', { viewport: { width: 1366, height: 768 } }, false],
  ['Pixel 7', { ...devices['Pixel 7'] }, true],
]

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})

for (const [size, opts, phone] of SIZES) {
  for (const lang of ['en', 'es']) {
    const label = `${size}, ${lang}`
    console.log(label)
    const context = await browser.newContext(opts)
    await context.addInitScript((lang) => {
      localStorage.setItem('opencodebot.welcome.v1', 'off')
      localStorage.setItem('opencodebot.lang.v1', lang)
    }, lang)
    const page = await context.newPage()
    page.on('pageerror', (e) => problems.push(`${label}: page error: ${e.message}`))
    await page.goto(`${BASE}?device=loopback&board=codebot`, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => !!window.openCodeBot)
    const press = (sel) => (phone ? page.tap(sel) : page.click(sel))
    const state = () =>
      page.evaluate(() => {
        const d = document.getElementById('help-drawer')
        const r = d.getBoundingClientRect()
        const tabs = [...d.querySelectorAll('[role="tab"]')]
        const shown = [...d.querySelectorAll('[role="tabpanel"]')].filter((p) => !p.hidden)
        return {
          open: d.dataset.open === 'true' && !d.hidden,
          inert: document.getElementById('app').inert,
          title: document.getElementById('help-drawer-title').textContent.trim(),
          tabs: tabs.map((t) => t.textContent.replace(/^\P{L}+/u, '').trim()),
          selected: tabs.filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.dataset.topic),
          orientation: d.querySelector('[role="tablist"]').getAttribute('aria-orientation'),
          shown: shown.map((p) => p.dataset.topic),
          labelled: shown.every((p) => document.getElementById(p.getAttribute('aria-labelledby'))?.getAttribute('aria-controls') === p.id),
          focus: document.activeElement?.id,
          right: Math.round(r.right),
          left: Math.round(r.left),
          width: innerWidth,
          scroll: document.documentElement.scrollWidth,
        }
      })
    const open = async () => {
      await press('#btn-menu')
      await press('#app-menu [data-action="help"]')
      await page.waitForFunction(() => document.getElementById('help-drawer').dataset.open === 'true')
      await page.waitForTimeout(350)
    }

    await open()
    let s = await state()
    check(s.open && s.inert && s.title.includes(WORDS[lang].menu), `${label}: the menu's Help opens the drawer, the page under it out of reach (${s.title})`)
    check(JSON.stringify(s.tabs) === JSON.stringify(WORDS[lang].tabs), `${label}: its topics, in ${lang === 'en' ? 'English' : 'Spanish'} (${s.tabs.join(' | ')})`)
    check(s.selected.join() === 'start' && s.shown.join() === 'start' && s.labelled && s.focus === 'help-tab-start', `${label}: Start first, its page alone, the keyboard on its tab (${JSON.stringify(s)})`)
    check(s.orientation === (phone ? 'horizontal' : 'vertical'), `${label}: the tabs ${phone ? 'across the top' : 'down the side'} (${s.orientation})`)
    check(s.right === s.width && s.left >= 0 && s.scroll <= s.width, `${label}: from the right edge, nothing off the side (${s.left}-${s.right} of ${s.width}, scroll ${s.scroll})`)

    // Each topic: one page, short (a quick-start sheet, not a manual), no sideways scroll.
    for (const topic of TOPICS) {
      await press(`#help-tab-${topic}`)
      const page_ = await page.evaluate((topic) => {
        const p = document.getElementById(`help-page-${topic}`)
        return { words: p.textContent.trim().split(/\s+/).length, items: p.querySelectorAll('li, dt').length, wide: p.scrollWidth > p.clientWidth + 1 }
      }, topic)
      s = await state()
      check(s.selected.join() === topic && s.shown.join() === topic, `${label}: ${topic}'s tab shows its page alone`)
      check(page_.words <= 75 && page_.items <= 8 && !page_.wide, `${label}: ${topic} is short (${page_.words} words, ${page_.items} items)`)
    }

    // The keyboard: arrows move between topics (wrapping), Home and End go to the ends.
    if (!phone) {
      await page.focus('#help-tab-keys')
      await page.keyboard.press('ArrowDown')
      check((await state()).focus === 'help-tab-start', `${label}: Down past the last topic wraps to the first`)
      await page.keyboard.press('ArrowUp')
      check((await state()).selected.join() === 'keys', `${label}: Up goes back`)
      await page.keyboard.press('Home')
      check((await state()).focus === 'help-tab-start', `${label}: Home, the first`)
      await page.keyboard.press('End')
      check((await state()).focus === 'help-tab-keys', `${label}: End, the last`)
      await page.keyboard.press('ArrowUp')
      await page.keyboard.press('Escape')
      await page.waitForTimeout(350)
      s = await state()
      check(!s.open && !s.inert && s.focus === 'btn-menu', `${label}: Esc puts it away, the keyboard back on the ⋯ menu (${JSON.stringify({ open: s.open, focus: s.focus })})`)
      await open()
      check((await state()).selected.join() === 'usb', `${label}: it opens on the topic last read`)
      await page.click('#btn-help-close')
      await page.waitForTimeout(350)
      check(!(await state()).open, `${label}: ✕ puts it away`)
      await open()
    }

    // Clicking away puts it away, as Learn's does. A phone's drawer fills the width, as Learn's: a tap on ✕.
    if (phone) await page.tap('#btn-help-close')
    else await page.mouse.click(Math.round(s.width * 0.1), 400)
    await page.waitForTimeout(350)
    s = await state()
    check(!s.open && !s.inert, `${label}: ${phone ? 'a tap on ✕' : 'a click away'} puts it away`)
    await context.close()
  }
}

await browser.close()
server?.kill()
if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log('\nAll good.')
