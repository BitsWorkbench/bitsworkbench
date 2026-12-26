/**
 * The imports at the top of a mission's program, as it opens in blocks. Every
 * program in the demo and in every pack, turned into blocks on its own board
 * as a chapter opens it: no grey Python block holds an import (or the
 * `motors.enable(True)` setup line). A program of nothing but
 * `from codex import *` opens as no blocks at all; an import the grey Python
 * still runs with is written in the Python's header again, not shown as a
 * block. And the Python those blocks make still has every import its code
 * uses, and comes back to the same blocks.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { chromium } from 'playwright'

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
  if (!ok) {
    console.log(`  FAIL  ${label}`)
    problems.push(label)
  }
  return ok
}

const root = new URL('../public/learn/', import.meta.url)
const files = [new URL('demo/DEMO.json', root), ...readdirSync(new URL('packs/', root)).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => new URL(`packs/${f}`, root))]

/** Every program in a pack: [where, code]. */
function programs(pack) {
  const out = []
  const walk = (o, where) => {
    if (!o || typeof o !== 'object') return
    if (typeof o.code === 'string') out.push([`${where}${o.id ? ` (${o.id})` : ''}`, o.code])
    for (const v of Object.values(o)) walk(v, v?.title ? `${where ? `${where} > ` : ''}${v.title}` : where)
  }
  walk(pack, pack.id)
  return out
}

const IMPORT = /^(from \S+ import |import \S|motors\.enable\(True\)$)/m

/** Whether the Python's code (all but its import lines) uses a name, on its own (not `time.sleep` for `sleep`). */
const uses = (body, name) => new RegExp(`(?<![\\w.])${name}\\b`).test(body)

/** Why an import of the program is not in its Python again, if nothing needs it there; null if something does. */
function notNeeded(line, out, body) {
  if (line === 'from colors import *' && /^from (codex|codeair) import \*$/m.test(out)) return 'colors come with the board'
  const from = /^from (\w+) import (.+)$/.exec(line)
  if (from && out.includes(`from ${from[1]} import *`) && !from[2].includes(' as ')) return 'the whole module is imported'
  if (from && from[2] !== '*' && from[2].split(',').every((n) => !uses(body, n.trim().split(/\s+as\s+/).pop()))) return 'no code uses it'
  if (from && from[2] === '*' && !body.trim()) return 'there is no code'
  const plain = /^import (\w+)$/.exec(line)
  if (plain && !uses(body, plain[1])) return 'no code uses it'
  if (line === 'motors.enable(True)' && !uses(body, 'motors')) return 'no code drives the motors'
  return null
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
await page.evaluate(() => {
  localStorage.clear()
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.packs.v1', 'all') // every pack opens (src/learn/open-packs.js)
  localStorage.setItem('opencodebot.device.v1', 'codebot')
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot)
await page.evaluate(() => window.openCodeBot.loadConverter()) // Python to blocks, below (convert/load.js)

let count = 0
let withImports = 0
for (const file of files) {
  const pack = JSON.parse(readFileSync(file, 'utf8'))
  await page.evaluate((b) => {
    window.openCodeBot.workspace.workspace.clear()
    window.openCodeBot._pickTarget(b)
  }, pack.board)
  await page.waitForFunction((b) => window.openCodeBot.workspace.targetId === b, pack.board)
  const results = await page.evaluate((list) => {
    const app = window.openCodeBot
    const grey = (state) => {
      const out = []
      const walk = (b) => {
        if (!b) return
        if (b.type === 'ocb_python' || b.type === 'ocb_python_value') out.push(b.fields.CODE)
        for (const i of Object.values(b.inputs || {})) walk(i.block)
        walk(b.next?.block)
      }
      for (const b of state?.blocks?.blocks || []) walk(b)
      return out
    }
    return list.map(([where, code]) => {
      const r = app.blocksFromPython(code)
      // (One that leaves its imports to the student stays Python until they are there: its blocks would write them.)
      if (r.differs && !/^(from|import) /m.test(code)) return { where, leftOut: true }
      if (!r.ok) return { where, failed: r.line ?? 'none' }
      app.workspace.replaceBlocks(r.state)
      const out = app._blocksPython()
      const again = app.blocksFromPython(out)
      app.workspace.replaceBlocks(again.state)
      return { where, code, grey: grey(r.state), out, again: app._blocksPython(), greyAgain: grey(again.state) }
    })
  }, programs(pack))
  for (const r of results) {
    if (r.leftOut) continue
    count++
    if (!check(r.failed === undefined, `${r.where}: opens as blocks (stopped at line ${r.failed})`)) continue
    const header = r.code.split('\n').filter((l) => IMPORT.test(l))
    if (header.length) withImports++
    const held = r.grey.filter((c) => IMPORT.test(c))
    check(!held.length, `${r.where}: no grey block holds an import (found ${JSON.stringify(held)})`)
    check(!r.greyAgain.some((c) => IMPORT.test(c)), `${r.where}: nor once its Python comes back`)
    check(r.again === r.out, `${r.where}: its Python comes back to the same blocks`)
    const outLines = r.out.split('\n')
    // (Comments taken out: "# No sleep here!" uses no `sleep`.)
    const body = outLines.filter((l) => !IMPORT.test(l)).map((l) => l.replace(/#.*$/, '')).join('\n')
    for (const line of header) {
      const kept = outLines.includes(line) || notNeeded(line, r.out, body)
      if (!check(kept, `${r.where}: its Python still has "${line}", which its code uses`) && process.env.SHOW) console.log(r.out)
    }
  }
}
console.log(`  ${count} programs, ${withImports} with imports at the top`)

// The chapter a student opens first: a CodeX program of nothing but its import is no blocks.
await page.evaluate(() => window.openCodeBot._pickTarget('codex'))
await page.waitForFunction(() => window.openCodeBot.workspace.targetId === 'codex')
const empty = await page.evaluate(() => window.openCodeBot.blocksFromPython('from codex import *\n').state?.blocks?.blocks || [])
check(empty.length === 0, `"from codex import *" alone opens as no blocks (got ${JSON.stringify(empty)})`)

await browser.close()
if (server) server.kill()
if (problems.length) {
  console.log(`\n${problems.length} problem(s)`)
  process.exit(1)
}
console.log('  ok  start imports')
