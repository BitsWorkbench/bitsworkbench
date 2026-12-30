/**
 * An edit in blocks changes a typed program as the same edit in Python would.
 *
 * Random programs, two edits one after the other in each, made twice: on the
 * canvas, and in Python's own syntax tree (typed-changes.py). Then every
 * dropdown of every palette block, in a program typed with that block: each
 * choice must write what the block from the palette writes. Programs are the
 * same when every name in them means the same thing and, run, they do the same.
 * Run after `npm run build`. SEED and COUNT try others; SHOW prints more of what fails;
 * OCB_SLOW makes the browser that many times slower, as a busy machine is.
 */
import { spawn, spawnSync } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const SEED = process.env.SEED || '1'
const COUNT = process.env.COUNT || '400'
const SHOW = Number(process.env.SHOW || 1)
const PAGES = 4
const SLOW = Number(process.env.OCB_SLOW || 1) // the browser this many times slower: a busy machine

const python = (args, input) => {
  const run = spawnSync('python3', [new URL('typed-changes.py', import.meta.url).pathname, ...args], { input: input && JSON.stringify(input), encoding: 'utf8', maxBuffer: 1 << 29 })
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

/** In the page: a program opened from its file, then each step made as a student makes it. The program after each. */
async function editInPage({ board, text, steps }) {
  const { Blockly } = window.openCodeBotInternals
  const app = window.openCodeBot
  // Blockly tells of an edit a moment later, a long one on a busy machine: an event of the test's own
  // comes after all it has to tell. Then the app checks the edit by itself: this only watches.
  class Rest extends Blockly.Events.UiBase {
    type = 'test_rest'
  }
  const rest = async () => {
    const { check, workspace: ws } = app.workspace
    const until = performance.now() + 30000
    let told = false
    const hear = (e) => (told ||= e.type === 'test_rest')
    ws.addChangeListener(hear)
    Blockly.Events.fire(new Rest(ws.id))
    while (!told || !check.isDone) {
      if (performance.now() > until) throw new Error(told ? 'the app did not check an edit in 30 seconds' : 'Blockly did not tell of an edit in 30 seconds')
      await new Promise((r) => setTimeout(r, 5))
    }
    ws.removeChangeListener(hear)
  }
  if (app.workspace.targetId !== board) await app._pickTarget(board)
  window.__file = (window.__file ?? 0) + 1
  const path = `t${window.__file}.py`
  await app.stores.browser.write(path, text)
  await app._openRef({ store: 'browser', path }, { view: 'blocks' })
  await rest()
  if (app.view !== 'blocks') return [{ skipped: 'stays Python' }]
  if (app._currentPython() !== text) return [{ python: app._currentPython(), kind: 'opened' }]
  const ws = app.workspace.workspace
  const all = () => ws.getAllBlocks(false)
  const place = ({ at, in: fn, new: made }, type = 'math_number') =>
    all().find((b) => {
      const root = b.getRootBlock().getFieldValue('NAME')
      return b.type === type && String(b.getFieldValue('NUM')) === String(at) && (fn ? root === fn : !made.includes(root))
    })
  const over = (block, k, types) => {
    for (let b = block?.getParent(); b?.outputConnection; b = b.getParent()) if (types.includes(b.type) && !k--) return b
    return null
  }
  const OPS = ['math_arithmetic', 'logic_operation', 'logic_compare']
  const NAMES = { '+': 'ADD', '-': 'MINUS', '*': 'MULTIPLY', '/': 'DIVIDE', '**': 'POWER', and: 'AND', or: 'OR', '==': 'EQ', '!=': 'NEQ', '<': 'LT', '<=': 'LTE', '>': 'GT', '>=': 'GTE' }
  const variable = (name) => ws.getVariableMap().getAllVariables().find((v) => v.getName() === name)
  const out = []
  for (const step of steps) {
    const { kind, to } = step
    const set = (block, field, value) => {
      if (!block?.getField(field)) return false
      block.setFieldValue(value, field)
      return true
    }
    Blockly.Events.setGroup(true)
    let did = false
    if (kind === 'op' || kind === 'logic' || kind === 'compare') {
      const block = over(place(step), step.up, OPS)
      did = block?.type === OPS[['op', 'logic', 'compare'].indexOf(kind)] && set(block, 'OP', NAMES[to])
    } else if (kind === 'number' || kind === 'negative') did = set(place(step), 'NUM', to)
    else if (kind === 'single') did = set(over(place(step), step.up, ['math_round', 'math_single']), 'OP', to) && over(place(step), step.up, ['math_round', 'math_single']).type === step.type
    else if (kind === 'pick' || kind === 'read') {
      const near = place(step)?.getParent()
      const block = kind === 'pick' ? near : near?.getInputTargetBlock('A')
      did = (kind === 'pick' ? /^(variables_set|math_change|controls_for|controls_repeat_ext)$/ : /^variables_get$/).test(block?.type) && set(block, 'VAR', (variable(to) ?? ws.getVariableMap().createVariable(to)).getId())
    } else if (kind === 'grey') {
      const block = all().find((b) => /^ocb_python/.test(b.type) && b.getFieldValue('CODE') === step.code && (step.in ? b.getRootBlock().getFieldValue('NAME') === step.in : !step.new.includes(b.getRootBlock().getFieldValue('NAME'))))
      did = set(block, 'CODE', to)
    } else if (kind === 'colour') {
      const call = place(step)?.getParent()
      const pick = [call, call?.getInputTargetBlock(step.input)].find((b) => b?.getField('COLOR') || b?.getField('PICK') || b?.getField('SIDE'))
      did = !!pick && set(pick, ['COLOR', 'PICK', 'SIDE'].find((f) => pick.getField(f)), to)
    } else if (kind === 'copy' || kind === 'function') {
      const block = all().find((b) => /^procedures_def/.test(b.type) && b.getFieldValue('NAME') === step.name)
      if (kind === 'function') did = set(block, 'NAME', to)
      else did = !!block && Blockly.clipboard.paste(Blockly.clipboard.copy(block), ws)?.getFieldValue('NAME') === step.makes
    } else if (kind === 'rename') {
      did = !!variable(step.name)
      if (did) ws.getVariableMap().renameVariable(variable(step.name), to)
    } else if (kind === 'move') {
      const line = (block) => { while (block?.outputConnection) block = block.getParent(); return block }
      const [block, after] = [line(place(step)), line(place({ ...step, at: to, in: step.into }))]
      did = !!block && !!after
      if (did) {
        block.unplug(true)
        after.nextConnection.connect(block.previousConnection)
      }
    } else if (kind === 'delete') {
      let block = place(step)
      while (block?.outputConnection) block = block.getParent()
      did = !!block
      block?.dispose(true)
    }
    Blockly.Events.setGroup(false)
    await rest()
    // (No such block: the place is in Python the blocks do not say, or two steps met.)
    if (!did) { out.push({ skipped: kind }); break }
    out.push({ kind: step.refused ? 'refused' : kind, python: app._currentPython() })
  }
  // Undone, it is the typed program again.
  for (let i = 0; i < 50 && ws.getUndoStack().length; i++) { ws.undo(false); await rest() }
  out.push({ kind: 'undone', python: app._currentPython() })
  return out
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
async function open() {
  const page = await (await browser.newContext()).newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  await page.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile)
  await page.evaluate(() => window.openCodeBot.loadConverter())
  if (SLOW > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: SLOW })
  return page
}
const pages = await Promise.all(Array.from({ length: PAGES }, open))

/** What the judge says of each: failures by kind, and how many there were. */
function report(cases, skipped, labels) {
  const wrong = python(['judge'], cases)
  for (const kind of Object.keys(labels)) {
    const mine = cases.filter((c) => c.kind === kind)
    const bad = wrong.filter(([i]) => cases[i].kind === kind)
    check(mine.length && !bad.length, `${labels[kind]} (${mine.length - bad.length} of ${mine.length}${skipped[kind] ? `, ${skipped[kind]} not on show as that block` : ''})`)
    for (const [i, why] of bad.slice(0, SHOW)) console.log(`\n--- ${why}: ${cases[i].what}\n${cases[i].typed}\n--- became\n${cases[i].python}\n--- should be\n${cases[i].want}\n`)
  }
}

// ------------------------------------------------------------- random edits, two in a row
{
  const programs = python(['make', SEED, COUNT])
  const cases = []
  const skipped = {}
  let next = 0
  await Promise.all(pages.map(async (page) => {
    while (next < programs.length) {
      const p = programs[next++]
      const got = await page.evaluate(editInPage, p)
      got.forEach((r, k) => {
        if (r.skipped) return (skipped[r.skipped] = (skipped[r.skipped] ?? 0) + 1)
        const own = r.kind === 'undone' || r.kind === 'opened'
        cases.push({ kind: r.kind, python: r.python, typed: p.text, want: own ? p.text : p.wants[k], new: p.steps.slice(0, k + 1).map((s) => s.makes).filter(Boolean), moved: !own && p.steps.slice(0, k + 1).some((s) => s.kind === 'move'), what: JSON.stringify(p.steps.slice(0, own ? 2 : k + 1)) })
      })
    }
  }))
  console.log(`\n${programs.length} random programs (seed ${SEED}), two edits each`)
  const stay = skipped['stays Python'] ?? 0
  check(stay <= programs.length / 50, `nearly every one is on show as blocks (${stay} stay Python)`)
  report(cases, skipped, {
    op: 'an operator changed', logic: 'and, or changed', compare: 'a comparison changed', number: 'a number changed', negative: 'a number made negative', single: 'a rounding or a root changed to another',
    pick: 'another variable picked to set', read: 'another variable picked to read', grey: 'grey Python edited: it says what the student wrote', colour: 'a colour or a wheel changed',
    copy: 'a function copied: a new one, and the old one as it was', rename: 'a variable renamed, and only what is that variable', refused: 'a name that is taken, or an import\'s: nothing is renamed',
    function: 'a function renamed', delete: 'a statement deleted', move: 'a statement moved, into a function or out of it too', undone: 'all of it undone',
  })
}

// ------------------------------------------------------------- every choice of every block
/** In the page: each palette block of a board as a program, and with each choice of each dropdown in it. */
async function choicesInPage(board) {
  const { Blockly, toolboxFor, generatePython } = window.openCodeBotInternals
  const app = window.openCodeBot
  await app._pickTarget(board)
  for (const lib of app.paletteChoice.status(board)) app.paletteChoice.add(board, lib.id)
  for (let i = 0; i < 100 && !app.paletteChoice.status(board).every((lib) => app.workspace.workspace.getToolbox().getToolboxItemById(lib.id)); i++) await new Promise((r) => setTimeout(r, 50))
  const open = toolboxFor(board, { libraries: true, open: [], only: null }).contents.filter((c) => c.drawer).map((c) => c.toolboxitemid)
  for (const id of open) if (!app.paletteChoice.paletteFor(board).open.includes(id)) app.paletteChoice.toggleMore(board, id)
  for (let i = 0; i < 100 && !app.workspace.workspace.options.languageTree.contents.every((c) => !c.drawer || c.more.length); i++) await new Promise((r) => setTimeout(r, 50))
  const ws = new Blockly.Workspace()
  const out = []
  const seen = new Set()
  const drops = (b) => b.inputList.flatMap((i) => i.fieldRow).filter((f) => f.name && f.getOptions && !f.getVariable)
  for (const cat of app.workspace.workspace.options.languageTree.contents) for (const item of cat.contents || []) {
    const key = item.type + JSON.stringify(item.extraState || {})
    if (item.kind !== 'block' || seen.has(key) || /^ocb_(on_start|forever|python)$/.test(item.type)) continue
    seen.add(key)
    ws.clear()
    const hat = ws.newBlock('ocb_on_start')
    const { kind, ...state } = JSON.parse(JSON.stringify(item))
    const block = Blockly.serialization.blocks.append(state, ws)
    if (!block.outputConnection && !block.previousConnection) continue
    for (const input of block.inputList) if (input.type === Blockly.inputs.inputTypes.VALUE && !input.connection.targetBlock()) {
      const ready = ws.newBlock('ocb_python_value')
      ready.setFieldValue('ready', 'CODE')
      input.connection.connect(ready.outputConnection)
    }
    let first = block
    if (block.outputConnection) {
      first = ws.newBlock('ocb_print')
      first.getInput('TEXT').connection.connect(block.outputConnection)
    }
    hat.getInput('DO').connection.connect(first.previousConnection)
    const program = () => generatePython(ws, board).replace(/^(#.*\n)+\n*/, '')
    const typed = program()
    const blocks = block.getDescendants(false)
    const choices = []
    blocks.forEach((b, i) => drops(b).forEach((f) => {
      const was = f.getValue()
      // (A random place, or taking an item away, is a helper function or a block of another shape.)
      for (const [, value] of f.getOptions(false)) {
        if (value === was || value === 'RANDOM' || (f.name === 'MODE' && value === 'REMOVE')) continue
        const shape = blocks.length
        f.setValue(value)
        if (block.getDescendants(false).length === shape) choices.push({ i, type: b.type, field: f.name, value, want: program() })
        f.setValue(was)
      }
    }))
    if (choices.length) out.push({ board, type: item.type, typed, choices })
  }
  ws.dispose()
  return out
}
/** In the page: that program typed, and each choice made in its blocks. */
async function chooseInPage({ board, type, typed, choices }) {
  const { Blockly, generatePython } = window.openCodeBotInternals
  const app = window.openCodeBot
  if (app.workspace.targetId !== board) await app._pickTarget(board)
  await app._librariesFor(typed)
  const result = app.blocksFromPython(typed)
  if (!result.ok) return choices.map(() => null)
  return choices.map(({ i, type: at, field, value }) => {
    const ws = new Blockly.Workspace()
    try {
      Blockly.serialization.workspaces.load(result.state, ws)
      const block = ws.getAllBlocks(false).find((b) => b.type === type)?.getDescendants(false)[i]
      if (block?.type !== at || !block.getField(field)) return null
      block.setFieldValue(value, field)
      return generatePython(ws, board)
    } finally {
      ws.dispose()
    }
  })
}
{
  const programs = (await Promise.all(['codebot', 'codex', 'codeair'].map((board, i) => pages[i].evaluate(choicesInPage, board)))).flat()
  const named = python(['by-name'], programs.map((p) => p.typed))
  const jobs = [...programs.map((p) => ({ ...p, kind: 'star' })), ...programs.flatMap((p, i) => (named[i] ? [{ ...p, typed: named[i], kind: 'named' }] : []))]
  const cases = []
  const skipped = {}
  let next = 0
  await Promise.all(pages.map(async (page) => {
    while (next < jobs.length) {
      const job = jobs[next++]
      ;(await page.evaluate(chooseInPage, job)).forEach((got, k) => {
        if (got === null) return (skipped[job.kind] = (skipped[job.kind] ?? 0) + 1)
        const { type, field, value, want } = job.choices[k]
        cases.push({ kind: job.kind, python: got, want, typed: job.typed, loose: true, what: `${job.board}: ${type} ${field} -> ${value}` })
      })
    }
  }))
  console.log(`\nEvery dropdown of ${programs.length} palette blocks`)
  report(cases, skipped, { star: 'each choice writes what the palette block writes', named: 'and in a program that imports by name' })
}

await browser.close()
server?.kill()
console.log(problems.length ? `\n${problems.length} problem(s)` : '\nall good')
process.exit(problems.length ? 1 : 0)
