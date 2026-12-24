/**
 * A tutorial's bubble never stops a student doing the step. Every step of the
 * tutorials that come with the app (the demo and the CodeX pack) and of a
 * teacher's mission (tests/fixtures/square-dance.json) is played, at a
 * Chromebook's size and on a phone (a Pixel 7, by touch):
 *
 *   - at rest, the bubble covers neither the step's place nor where its block goes;
 *   - a block from the palette is dragged there for real (a finger on the
 *     phone), and halfway, with the hand over the drop point, nothing of the
 *     tutorial's is under it (the bubble fades and lets the pointer through)
 *     and neither are the palette's categories; dropped, it meets the step;
 *   - the − folds the bubble to a chip, clear of the drop point, and a tap
 *     brings it back; Escape folds it too;
 *   - the tip on sliding the blocks area shows once, on the first step about
 *     the student's blocks.
 *
 * Steps that are not drags are met as a student would leave them (the test
 * says they are met): what is checked there is only where the bubble sits.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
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
  if (!ok || process.env.OCB_VERBOSE) console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
  return ok
}
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')

const PACKS = [
  ['the demo', read('../public/learn/demo/DEMO.json')],
  ['Coding with CodeX', read('../public/learn/packs/LCX.json')],
  ['CodeBot Square Dance', read('./fixtures/square-dance.json')],
].filter(([title]) => !process.env.OCB_PACKS || title.includes(process.env.OCB_PACKS))
const SIZES = [
  ['Chromebook 1366x768', { viewport: { width: 1366, height: 768 } }, false],
  ['Pixel 7', devices['Pixel 7'], true],
].filter(([size]) => !process.env.OCB_SIZES || size.includes(process.env.OCB_SIZES))

/** Do two boxes ({ x, y, w, h }) meet? */
const meet = (a, b) => !!a && !!b && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
for (const [size, device, touch] of SIZES) {
  for (const [title, text] of PACKS) {
    const pack = JSON.parse(text)
    console.log(`${title}, ${size}`)
    const context = await browser.newContext({ ...device, serviceWorkers: 'block' })
    const page = await context.newPage()
    page.on('pageerror', (e) => problems.push(`${title}, ${size}: page error: ${e.message}`))
    await page.addInitScript(([board, id]) => {
      if (sessionStorage.getItem('bubble')) return
      sessionStorage.setItem('bubble', '1')
      localStorage.clear()
      localStorage.setItem('opencodebot.welcome.v1', 'off')
      localStorage.setItem('opencodebot.packs.v1', 'all') // every pack opens (src/learn/open-packs.js)
      localStorage.setItem('opencodebot.device.v1', board)
      localStorage.setItem('opencodebot.learn.runOn.v1', JSON.stringify({ [id]: 'sim' }))
    }, [pack.board, pack.id])
    await page.goto(BASE, { waitUntil: 'networkidle' })
    await page.waitForFunction(() => !!window.openCodeBot)
    await page.evaluate(() => window.openCodeBot.loadConverter()) // Python to blocks, below (convert/load.js)
    const cdp = touch ? await context.newCDPSession(page) : null

    /** A press, a slow drag and a release: a finger on the phone, the mouse on the Chromebook; `halfway` runs with the hand at the end, still down. */
    const drag = async (from, to, halfway) => {
      // Out of the palette sideways first, as a hand does (a drag mostly up or down scrolls the palette instead), then on to the end.
      const steps = 16
      const out = { x: from.x + 40, y: from.y }
      const at = (i) => (i <= 4 ? { x: from.x + (40 * i) / 4, y: from.y } : { x: out.x + ((to.x - out.x) * (i - 4)) / (steps - 4), y: out.y + ((to.y - out.y) * (i - 4)) / (steps - 4) })
      if (touch) {
        const touchAt = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [] })
        await touchAt('touchStart', from)
        for (let i = 1; i <= steps; i++) {
          await touchAt('touchMove', at(i))
          await page.waitForTimeout(40)
        }
        // A hand settles: a pixel off and back, so Blockly sees it come to rest on the join.
        for (const d of [1, 0]) {
          await touchAt('touchMove', { x: to.x + d, y: to.y + d })
          await page.waitForTimeout(150)
        }
        const seen = await halfway()
        await touchAt('touchEnd', null)
        return seen
      }
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      for (let i = 1; i <= steps; i++) {
        await page.mouse.move(at(i).x, at(i).y)
        await page.waitForTimeout(40)
      }
      for (const d of [1, 0]) {
        await page.mouse.move(to.x + d, to.y + d)
        await page.waitForTimeout(150)
      }
      const seen = await halfway()
      await page.mouse.up()
      return seen
    }
    const tap = (sel) => (touch ? page.tap(sel) : page.click(sel))
    const choose = async () => {
      // A file of the journey's name holding something else: replace it, as a student starting over would.
      const asked = await page.$('#modal[open] button[value="choice:replace"], #modal[open] button[value="choice:sim"]')
      if (asked) await asked.click()
    }

    /** The step on show: its id, whether it is met, and the boxes on the page that matter. */
    const where = () => page.evaluate(() => {
      const j = window.openCodeBot.learn.journey
      const s = j.steps?.[j.index]
      const b = document.querySelector('.journey-bubble')
      const r = b && !b.hidden && b.getBoundingClientRect()
      return {
        id: s?.id ?? null,
        index: j.index,
        chapter: s?.chapter ?? null,
        code: s ? j.item.chapters[s.chapter]?.code ?? null : null,
        count: j.steps?.length ?? 0,
        running: j.running,
        ask: !!s?.ask,
        drag: !!s?.point?.startsWith('palette-item:'),
        do: !!s?.do,
        good: !!b?.classList.contains('good'),
        bubble: r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null,
        place: s && !s.ask ? j._locate(s)?.box ?? null : null,
      }
    })

    /**
     * For a drag step: where to press on the palette's block, and where the
     * hand goes so the block's connection lands on the one it joins (its
     * box: the drop point). Null while the palette's block is not on show.
     */
    const plan = () => page.evaluate(() => {
      const j = window.openCodeBot.learn.journey
      const s = j.steps[j.index]
      const places = j.places
      const ws = places.workspace
      const from = places.resolve(s.point)
      if (!from?.block) return null
      // A connection's place on the page (as Blockly's svgMath.wsToScreenCoordinates works it out).
      const screen = (w, c) => {
        const div = w.getInjectionDiv().getBoundingClientRect()
        const o = w.getOriginOffsetInPixels()
        return { x: div.left + o.x + c.x * w.scale, y: div.top + o.y + c.y * w.scale }
      }
      const fb = from.block
      const mine = fb.outputConnection || fb.previousConnection
      const grip = { x: from.box.x + Math.min(12, from.box.w / 4), y: from.box.y + Math.min(14, from.box.h / 2) }
      const svg = ws.getParentSvg().getBoundingClientRect()
      const left = ws.getToolbox()?.getWidth() ?? 0
      const area = { x: svg.left + left, y: svg.top, w: svg.width - left, h: svg.height }
      // The point the block's join lands on, and where on the block the hand holds it.
      const land = (drop, own) => ({ grip, hand: { x: drop.x + grip.x - own.x, y: drop.y + grip.y - own.y }, drop: { x: drop.x - 12, y: drop.y - 12, w: 24, h: 24 } })
      if (!mine) {
        // A block that joins nothing (forever): put down under the program, where its ghost shows, or in the open.
        const to = places.resolve(s.to)?.box
        return { ...land(to ? { x: to.x, y: to.y + to.h + 40 } : { x: area.x + area.w / 3, y: area.y + area.h / 3 }, { x: from.box.x, y: from.box.y }), hat: true }
      }
      const own = screen(fb.workspace, mine)
      let target = null
      const [kind, arg] = (s.to || '').split(/:(.*)/s)
      if (kind === 'after') target = places.programBlock(arg)?.nextConnection
      else if (kind === 'start') target = places.resolve('start')?.block?.getInput('DO')?.connection
      else if (kind === 'field') target = places.resolve(s.to)?.field?.getSourceBlock()?.outputConnection?.targetConnection
      else if (kind === 'block') {
        const b = places.resolve(s.to)?.block
        // A value input for a value block, a statement input for one that stacks (Blockly's connection types 1 and 3).
        const want = fb.outputConnection ? 1 : 3
        target = b?.inputList.find((i) => i.connection?.type === want && (!i.connection.targetBlock() || i.connection.targetBlock().isShadow()))?.connection
      }
      if (target) return land(screen(ws, target), own)
      // Nowhere named: under the program's last block, or in the open middle of an empty blocks area.
      const last = places.programBlocks().at(-1)
      return land(last?.nextConnection ? screen(ws, last.nextConnection) : { x: area.x + area.w / 3, y: area.y + area.h / 3 }, own)
    })

    /** Halfway through a drag: what is under the hand and under the drop point, and how the bubble looks. */
    const underHand = (hand, drop) => page.evaluate(([hand, drop]) => {
      const toolbox = window.openCodeBot.workspace.workspace.getToolbox()?.HtmlDiv
      const what = (x, y) => {
        const el = document.elementFromPoint(x, y)
        if (!el) return 'nothing'
        if (el.closest('.journey-layer')) return `the tutorial's ${el.closest('.journey-bubble, .journey-card, .journey-centre, .journey-strip')?.className.split(' ')[0] ?? 'layer'}`
        if (toolbox?.contains(el)) return "the palette's categories"
        return 'ok'
      }
      const b = document.querySelector('.journey-bubble')
      return { hand: what(hand.x, hand.y), drop: what(drop.x + drop.w / 2, drop.y + drop.h / 2), opacity: Number(getComputedStyle(b).opacity) }
    }, [hand, drop])

    await page.evaluate((text) => window.openCodeBot.learn.library.add(text), text)
    let tipped = 0
    let folded = false
    for (let mi = 0; mi < pack.missions.length; mi++) {
      const mission = pack.missions[mi]
      await page.evaluate(async ([id, mi]) => {
        const learn = window.openCodeBot.learn
        if (learn.tutorial.pack?.id !== id) await learn.open(id)
        await learn._beginMission(mi)
      }, [pack.id, mi])
      await page.waitForSelector('.journey-centre [data-journey="begin"], .journey-bubble:not([hidden])', { timeout: 60000 })
      if (await page.$('.journey-centre:not([hidden]) [data-journey="begin"]')) await page.click('.journey-centre [data-journey="begin"]')
      await page.waitForTimeout(300)
      await choose()
      let guard = 0
      let last = null
      let chapter = null
      while (guard++ < 200) {
        // The coach looks again four times a second: past two of those, the bubble is where it stays.
        await page.waitForTimeout(500)
        await choose()
        const w = await where()
        if (!w.running || w.index < 0 || w.index >= w.count) break
        if (w.id === last && !w.good) {
          check(false, `${mission.title} ${w.id}: stuck`)
          break
        }
        last = w.id
        const label = `${mission.title}, step ${w.index + 1} (${w.id})`
        // Into a chapter with a program of its own: the program a student who did the chapter before
        // has (the steps before were met by the test, not done), so its places are there.
        if (w.chapter !== chapter) {
          if (chapter !== null && w.code != null) {
            await page.evaluate((py) => {
              const app = window.openCodeBot
              app.workspace.replaceBlocks(app.blocksFromPython(py).state)
              // The step again, on that program: it brings its places into sight as it does on arrival.
              app.learn.journey._go(app.learn.journey.index, { fresh: false })
            }, w.code)
            await page.waitForTimeout(700)
            Object.assign(w, await where())
          }
          chapter = w.chapter
        }
        if (w.ask) {
          await page.evaluate(() => {
            const j = window.openCodeBot.learn.journey
            const right = j.steps[j.index].answers.findIndex((a) => a.correct)
            document.querySelector(`.journey-answers [data-value="${right}"]`).click()
          })
        } else {
          if (w.bubble) check(!meet(w.bubble, w.place), `${label}: the bubble is clear of the place it points at`)
          if (await page.evaluate(() => /Tip:/.test(document.querySelector('.journey-bubble .journey-tip')?.textContent ?? ''))) tipped++
          if (w.drag) {
            let p = await plan()
            if (!p) {
              // The block's category closed: open it, as the step's ring says.
              await page.evaluate(() => { const j = window.openCodeBot.learn.journey; j.places.openPalette(j.steps[j.index].palette) })
              await page.waitForTimeout(500)
              p = await plan()
            }
            if (check(!!p && !p.error, `${label}: the block is in the palette, to drag (${p?.error ?? ''})`)) {
              const rest = await where()
              if (!check(!meet(rest.bubble, p.drop), `${label}: at rest, the bubble is clear of the drop point`) && process.env.OCB_DEBUG) {
                console.log(JSON.stringify({ p, rest, keep: await page.evaluate(() => { const j = window.openCodeBot.learn.journey; return j._keepClear?.(j.steps[j.index]) }) }))
                await page.screenshot({ path: `tests/screenshots/bubble-${w.id}-${touch ? 'phone' : 'desktop'}-rest.png` })
              }
              // Fold and unfold, once a size, by touch on the phone: the chip is clear of the drop point too.
              if (!folded && ((folded = true), check(!!(await page.$('.journey-bubble .journey-fold')), `${label}: the bubble has a − to fold it`))) {
                await tap('.journey-bubble .journey-fold')
                await page.waitForTimeout(400)
                const chip = await where()
                check(!!chip.bubble && chip.bubble.h <= 60 && chip.bubble.w <= 260, `${label}: − folds the bubble to a chip (${JSON.stringify(chip.bubble)})`)
                check(!meet(chip.bubble, p.drop) && !meet(chip.bubble, chip.place), `${label}: the chip is clear of the drop point and the place`)
                await tap('.journey-bubble .journey-chip')
                await page.waitForTimeout(400)
                check(await page.evaluate(() => !document.querySelector('.journey-bubble').classList.contains('folded')), `${label}: a tap on the chip brings the bubble back`)
                await page.focus('.journey-bubble .journey-fold')
                await page.keyboard.press('Escape')
                check(await page.evaluate(() => document.querySelector('.journey-bubble').classList.contains('folded')), `${label}: Escape folds it`)
                await tap('.journey-bubble .journey-chip')
                await page.waitForTimeout(300)
              }
              const loose = () => page.evaluate(() => window.openCodeBot.workspace.workspace.getTopBlocks(false).length)
              const before = await loose()
              const seen = await drag(p.grip, p.hand, () => underHand(p.hand, p.drop))
              check(seen.hand === 'ok' && seen.drop === 'ok', `${label}: halfway, nothing covers the drop point (under the hand: ${seen.hand}; at the drop point: ${seen.drop})`)
              check(seen.opacity <= 0.3, `${label}: halfway, the bubble is faint (${seen.opacity})`)
              const met = await page.waitForFunction((id) => {
                const j = window.openCodeBot.learn.journey
                return j.steps[j.index]?.id !== id || document.querySelector('.journey-bubble').classList.contains('good')
              }, w.id, { timeout: 6000 }).then(() => true, () => false)
              // Met, or (a step that also asks for an edit or a run) the block joined the program where it was dropped.
              const joined = met || (!p.hat && (await loose()) === before)
              if (!check(joined, `${label}: dropped there, it joins the program`) && process.env.OCB_DEBUG) {
                console.log(JSON.stringify(p), JSON.stringify(seen), await page.evaluate(() => window.openCodeBot._currentPython()))
                await page.screenshot({ path: `tests/screenshots/bubble-${w.id}-${touch ? 'phone' : 'desktop'}.png` })
              }
              if (!met) await page.evaluate(() => window.openCodeBot.learn.journey._met())
            }
          } else if (w.do) {
            // Met as the student would leave it: only where the bubble sits is this test's. A variable the
            // step asks for is made, and a block it asks to be rid of (`"max": 0`) is gone, so the steps
            // after it find the palette and the program as the student does.
            await page.evaluate(() => {
              const j = window.openCodeBot.learn.journey
              const want = j.steps[j.index].do
              if (want?.event === 'variable' && want.name) j.places.workspace.getVariableMap().createVariable(want.name)
              for (const c of want?.all ?? [want]) if (c?.has && c.max === 0) j.places.programBlock(c.has)?.dispose(true)
              j._met()
            })
          }
        }
        await page.waitForTimeout(150)
        const now = await where()
        if (now.id === w.id && now.index === w.index) {
          const next = await page.$('.journey-bubble [data-journey="next"]')
          if (next) await next.click()
        }
      }
    }
    check(tipped === 1, `the tip on sliding the blocks area shows once (${tipped})`)
    await context.close()
  }
}
await browser.close()
server?.kill()

if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n${problems.map((p) => `  - ${p}`).join('\n')}`)
  process.exit(1)
}
console.log('\nThe bubble kept clear of every step.')
