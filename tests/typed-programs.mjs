/**
 * Typed Python on show as blocks never becomes another program. Random programs
 * (tests/typed-programs.py: star, narrow, late, missing and failing imports, names read
 * early, every kind of statement and spacing) become blocks, and Python itself
 * compares what the blocks write with what was typed, whole and with nothing
 * passed over: as they are, and after one change, which must be the only one.
 * Run after `npm run build`. SEED and COUNT try others.
 */
import { spawn, spawnSync } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const SEED = process.env.SEED || '1'
const COUNT = process.env.COUNT || '600'
const PAGES = 4

const python = (args, input) => {
  const run = spawnSync('python3', [new URL('typed-programs.py', import.meta.url).pathname, ...args], { input, encoding: 'utf8', maxBuffer: 1 << 29 })
  if (run.status !== 0) throw new Error(run.stderr)
  return JSON.parse(run.stdout)
}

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

/** In the page: each program as blocks, then with one change; what its blocks write each time. */
function inPage(programs) {
  const { Blockly, generatePython } = window.openCodeBotInternals
  const app = window.openCodeBot
  const MARK = 98321
  return Promise.all(programs.map(async ({ board, text, n }) => {
    const out = []
    await app._librariesFor(text)
    app.workspace.setTarget(board)
    let result
    try {
      result = app.blocksFromPython(text)
    } catch (err) {
      return [{ n, kind: 'threw', python: String(err.stack).slice(0, 400) }]
    }
    if (!result.ok) return [{ n, kind: result.differs ? 'differs' : `line ${result.line}` }]
    const after = (kind, change) => {
      const ws = new Blockly.Workspace()
      Blockly.serialization.workspaces.load(result.state, ws)
      const was = change(ws)
      if (was !== undefined) out.push({ n, kind, was, python: generatePython(ws, board) })
      ws.dispose()
    }
    // (`made` gone, the program is not given back from the text kept beside the blocks.)
    after('as typed', (ws) => { ws.typedProgram &&= { ...ws.typedProgram, made: '' }; return ws.getAllBlocks(false).filter((b) => /^ocb_python/.test(b.type)).length })
    after('number', (ws) => {
      const numbers = ws.getAllBlocks(false).filter((b) => b.type === 'math_number' && b.data?.includes('"typed"'))
      if (!numbers.length) return undefined
      const block = numbers[(n * 7919) % numbers.length]
      const was = JSON.parse(block.data).typed.t.join('')
      block.setFieldValue(MARK, 'NUM')
      return was
    })
    // A block put in, somewhere among the statements there are.
    const add = (type, input) => (ws) => {
      const spots = ws.getAllBlocks(false).filter((b) => b.nextConnection && !b.isInFlyout)
      const hat = ws.getTopBlocks(true).find((b) => b.type === 'ocb_on_start' || b.type === 'ocb_forever')
      if (!spots.length && !hat) return undefined
      const block = ws.newBlock(type)
      const number = ws.newBlock('math_number')
      number.setFieldValue(MARK, 'NUM')
      block.getInput(input).connection.connect(number.outputConnection)
      const at = spots.length ? spots[(n * 104729) % spots.length].nextConnection : hat.getInput('DO').connection
      at.connect(block.previousConnection)
      return type
    }
    // A copy of one typed value where another was: with a name there instead (`hole`), and the value by itself (`alone`), Python can tell.
    const values = (ws) => ws.getAllBlocks(false).filter((b) => b.outputConnection?.targetConnection && b.data?.includes('"typed"'))
    const swap = (put) => {
      const ws = new Blockly.Workspace()
      Blockly.serialization.workspaces.load(result.state, ws)
      try {
        const all = values(ws)
        const [to, from] = [all[(n * 7919) % all.length], all[(n * 104729 + 1) % all.length]]
        const copy = Blockly.serialization.blocks.save(from, { addCoordinates: false })
        const at = to.outputConnection.targetConnection
        const block = put(ws, copy, to, at)
        return block === null ? null : generatePython(ws, board)
      } finally {
        ws.dispose()
      }
    }
    const into = (ws, state, to, at) => {
      to.dispose()
      if (at.targetBlock()) at.targetBlock().dispose()
      const block = Blockly.serialization.blocks.append(state, ws)
      if (!ws.connectionChecker.canConnect(block.outputConnection, at, false)) return null
      at.connect(block.outputConnection)
      return block
    }
    const name = (code) => ({ type: 'ocb_python_value', fields: { CODE: code } })
    const ws0 = new Blockly.Workspace()
    Blockly.serialization.workspaces.load(result.state, ws0)
    const some = values(ws0).length > 1
    ws0.dispose()
    if (some) {
      const moved = swap(into)
      const hole = moved && swap((ws, copy, to, at) => into(ws, name('hole98321'), to, at))
      const alone = hole && swap((ws, copy, to, at) => {
        into(ws, name('hole98321'), to, at)
        const print = ws.newBlock('ocb_print')
        print.getInput('TEXT').connection.connect(Blockly.serialization.blocks.append(copy, ws).outputConnection)
        const mark = ws.newBlock('ocb_python')
        mark.setFieldValue('alone98321', 'CODE')
        print.nextConnection.connect(mark.previousConnection)
        ws.getTopBlocks(true).find((b) => b.type === 'ocb_on_start' || b.type === 'ocb_forever').getInput('DO').connection.targetBlock().previousConnection.disconnect()
        ws.getTopBlocks(true).find((b) => b.type === 'ocb_on_start' || b.type === 'ocb_forever').getInput('DO').connection.connect(print.previousConnection)
      })
      if (alone) out.push({ n, kind: 'moved', python: moved, hole, alone })
    }
    after('add', add('ocb_print', 'TEXT'))
    after('wait', add('ocb_wait', 'SECS'))
    return out
  })).then((all) => all.flat())
}

const programs = python(['make', SEED, COUNT]).map((p, n) => ({ ...p, n }))
const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const results = []
let next = 0
await Promise.all(Array.from({ length: PAGES }, async () => {
  const page = await browser.newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  await page.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.evaluate(() => window.openCodeBot.loadConverter())
  // One board at a time in each page.
  while (next < programs.length) for (const p of programs.slice(next, (next += 25))) results.push(...(await page.evaluate(inPage, [p])))
}))
await browser.close()
server?.kill()

const cases = results.filter((r) => r.python && r.kind !== 'threw').map((r) => ({ ...r, typed: programs[r.n].text }))
const wrong = python(['judge'], JSON.stringify(cases))
const of = (kind) => results.filter((r) => r.kind === kind)
console.log(`\n${programs.length} random programs (seed ${SEED}): ${of('as typed').length} as blocks, ${of('as typed').filter((r) => !r.was).length} of them with no Python left`)
check(!of('threw').length, `none stops the converter ${of('threw').slice(0, 2).map((r) => `\n${r.python}\n${programs[r.n].text}`)}`)
check(of('as typed').length + of('differs').length === programs.length, 'every program Python can read is read')
check(of('differs').length <= programs.length / 50, `nearly every one can be blocks (${of('differs').length} stay Python)`)
for (const [kind, label] of [['as typed', 'the blocks write the typed program'], ['number', 'a number changed changes nothing else'], ['moved', 'a value put where another was means there what it meant'], ['add', 'a block put in changes nothing else'], ['wait', 'a block that needs an import brings that, and nothing else']]) {
  const bad = wrong.filter(([i]) => cases[i].kind === kind)
  check(cases.some((c) => c.kind === kind) && !bad.length, `${label} (${of(kind).length - bad.length} of ${of(kind).length})`)
  for (const [i, why] of bad.slice(0, Number(process.env.SHOW || 2))) console.log(`\n--- ${why}: program ${cases[i].n}\n${cases[i].typed}\n--- became\n${cases[i].python}\n`)
}

console.log(problems.length ? `\n${problems.length} problem(s)` : '\nall good')
process.exit(problems.length ? 1 : 0)
