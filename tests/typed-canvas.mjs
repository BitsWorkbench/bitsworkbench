/**
 * Whatever a student does on the canvas, the lines of a typed program they did
 * not touch stay what they were.
 *
 * The edits come from Blockly itself: every item of its menus and of the blocks'
 * own, every field, every + and −, drags to any place a block fits, blocks from
 * the palette. New names are mostly ones the program uses already. After each
 * edit typed-canvas.py holds the program against the one before it. Run after
 * `npm run build`. SEED and COUNT try others; SHOW prints more of what fails;
 * ONLY=<edit> makes only those; ONE=<n> prints every step of one program.
 */
import { spawn, spawnSync } from 'node:child_process'
import { chromium } from 'playwright'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const SEED = process.env.SEED || '1'
const COUNT = process.env.COUNT || '400'
const SHOW = Number(process.env.SHOW || 1)
const ONLY = process.env.ONLY || ''
const PAGES = Number(process.env.PAGES || 4)
const EDITS = 3

const python = (args, input) => {
  const run = spawnSync('python3', [new URL('typed-canvas.py', import.meta.url).pathname, ...args], { input: input && JSON.stringify(input), encoding: 'utf8', maxBuffer: 1 << 29 })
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

/** In the page: a program opened from its file, then edits a student could make, chosen by `seed`. The program and its blocks after each. */
async function editInPage({ board, text, seed, edits, only }) {
  const { Blockly } = window.openCodeBotInternals
  const app = window.openCodeBot
  // Blockly tells of an edit a moment later, and Delete All takes its blocks one after another: until nothing more goes or comes.
  const rest = async () => {
    const seen = () => `${app.workspace.workspace.getAllBlocks(false).length} ${app.workspace.check.isDone}`
    await new Promise((r) => setTimeout(r, 40))
    for (let was = null, k = 0; k < 100 && (was !== seen() || !was.endsWith('true')); k++) {
      was = seen()
      await new Promise((r) => setTimeout(r, 15))
    }
  }
  // (mulberry32)
  let s = seed >>> 0
  const random = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let x = Math.imul(s ^ (s >>> 15), 1 | s)
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
  const any = (list) => list[Math.floor(random() * list.length)]

  if (app.workspace.targetId !== board) await app._pickTarget(board)
  window.__file = (window.__file ?? 0) + 1
  const path = `c${window.__file}.py`
  await app.stores.browser.write(path, text)
  await app._openRef({ store: 'browser', path }, { view: 'blocks' })
  await rest()
  if (app.view !== 'blocks') return { skipped: 'stays Python' }
  if (app._currentPython() !== text) return { skipped: 'opened as another program' }
  const ws = app.workspace.workspace
  const vars = () => ws.getVariableMap().getAllVariables()

  // What is on the canvas, a line at a time.
  const mark = (n) => Math.round((n - 1) / 4) * 4 + 1
  const line = (b) => [b, ...b.inputList.filter((i) => i.type === Blockly.inputs.inputTypes.VALUE).flatMap((i) => i.connection.targetBlock()?.getDescendants(false) ?? [])]
  const said = (name) => [name, name.trim().replace(/\W/g, '_'), encodeURI(name.trim().replace(/ /g, '_')).replace(/\W/g, '_')]
  const describe = () => ws.getAllBlocks(false).filter((b) => !b.outputConnection || !b.getParent()).map((b) => {
    const all = line(b)
    const grey = all.some((x) => /^ocb_python/.test(x.type))
    const texts = all.flatMap((x) => [...x.getFields()].map((f) => String(f.getValue())))
    const numbers = texts.flatMap((v) => v.match(/\b\d{4,}\b/g) ?? []).map(Number).filter((n) => n > 1000).map(mark)
    const shown = all.flatMap((x) => [...x.getFields()].filter((f) => f.getVariable || f.name === 'NAME' || f.namesFunction).map((f) => f.getText()).concat(x.getVars?.() ?? [], /^ocb_python/.test(x.type) ? (x.getFieldValue('CODE').match(/[^\W\d]\w*/gu) ?? []) : []))
    const over = []
    for (let p = b.getSurroundParent(); p; p = p.getSurroundParent()) over.push(p.id)
    let on = true
    for (let p = b; p; p = p.getSurroundParent()) on &&= p.isEnabled()
    const own = JSON.stringify(all.map((x) => [x.type, [...x.getFields()].map((f) => f.getValue()), x.saveExtraState ? JSON.stringify(x.saveExtraState()) : '', x.isEnabled(), x.getCommentText()]))
    return { id: b.id, mark: numbers.length ? Math.min(...numbers) : null, type: b.type, grey, shown: shown.flatMap(said), place: over.join(), on, own }
  })

  // Names a student may type: mostly ones the program has.
  const pool = () => any([...new Set([...(app._currentPython().match(/[^\W\d]\w*/gu) ?? []), ...vars().map((v) => v.getName())])].concat('i', 'sleep', 'time', 'random', 'print', 'speed 2', 'tamaño', 'Speed', 'list', 'fresh', 'fresh', 'if', ''))
  let last = 5001
  const number = () => (last += 4)
  const answer = { value: null }
  const { prompt, confirm } = Blockly.dialog
  Blockly.dialog.setPrompt((_, __, done) => done(answer.value))
  Blockly.dialog.setConfirm((_, done) => done(true))
  const all = () => ws.getAllBlocks(false)
  const real = () => all().filter((b) => !b.isShadow() && b.type !== 'ocb_on_start')
  const checker = ws.connectionChecker
  /** Every place a block fits, that is not in itself. */
  const fits = (block) => {
    const mine = new Set(block.getDescendants(false))
    const from = block.outputConnection ?? block.previousConnection
    return from ? all().filter((b) => !mine.has(b)).flatMap((b) => b.getConnections_(true)).filter((c) => c !== from && checker.canConnect(c, from, false)) : []
  }
  const drop = (block) => {
    const at = any(fits(block))
    if (!at) return false
    at.connect(block.outputConnection ?? block.previousConnection)
    return true
  }
  const menu = (options, scope) => {
    const o = any(options.filter((o) => o.enabled && o.callback && !/Help|^(undo|redo)/.test(o.id ?? '')))
    if (!o) return null
    o.callback(scope, new PointerEvent('pointerdown'), new PointerEvent('pointerup'), new Blockly.utils.Coordinate(50, 50))
    return o.id ?? (typeof o.text === 'string' ? o.text : o.text.textContent)
  }
  const click = new PointerEvent('pointerdown')
  const kinds = {
    menu() {
      const block = any(real())
      if (!block) return null
      answer.value = pool()
      const own = []
      block.customContextMenu?.(own)
      const what = menu([...Blockly.ContextMenuRegistry.registry.getContextMenuOptions({ block, focusedNode: block }, click), ...own], { block, focusedNode: block })
      return what && { what: `${what} on ${block.type}, "${answer.value}"`, takes: /Delete|Disable/.test(what) }
    },
    canvas() {
      answer.value = pool()
      const what = menu(Blockly.ContextMenuRegistry.registry.getContextMenuOptions({ workspace: ws, focusedNode: ws }, click), { workspace: ws, focusedNode: ws })
      return what && { what, takes: /Delete/.test(what) }
    },
    disable() {
      const block = any(all().filter((b) => b.type !== 'ocb_on_start'))
      if (!block) return null
      const item = Blockly.ContextMenuRegistry.registry.getItem('blockDisable')
      if (item.preconditionFn({ block, focusedNode: block }, click) !== 'enabled') return null
      item.callback({ block, focusedNode: block }, click, click, new Blockly.utils.Coordinate(0, 0))
      return { what: `disable ${block.type}`, takes: true }
    },
    field() {
      const [block, field] = any(all().flatMap((b) => [...b.getFields()].filter((f) => f.name && f.EDITABLE && f.isCurrentlyEditable() && !f.getVariable && f.name !== 'NAME').map((f) => [b, f]))) ?? []
      if (!field) return null
      if (field.getOptions) field.setValue(any(field.getOptions(false).filter((o) => Array.isArray(o)))[1])
      else if (/^ocb_python/.test(block.type)) {
        const code = field.getValue()
        const cut = random() < 0.4
        const to = cut ? code.slice(0, Math.ceil(random() * code.length)) : code.replace(/[^\W\d]\w*/u, pool() || 'x')
        field.setValue(to)
        return { what: `${block.type}: ${code} -> ${to}`, unfinished: true }
      } else if (block.type === 'math_number') field.setValue(any([number(), number(), -3, 0.5, 0]))
      else field.setValue(any([pool(), "it's", 'a\nb', '"', '\\', '']))
      return { what: `${block.type} ${field.name} = ${field.getValue()}`, rename: /^procedures_def/.test(block.type) }
    },
    variable() {
      const [block, field] = any(all().flatMap((b) => [...b.getFields()].filter((f) => f.getVariable).map((f) => [b, f]))) ?? []
      if (!field) return null
      const was = field.getText()
      const name = random() < 0.5 ? any(vars()).getName() : pool()
      if (!name.trim()) return null
      field.setValue((vars().find((v) => v.getName() === name) ?? ws.getVariableMap().createVariable(name)).getId())
      return { what: `${block.type}: ${was} picked as ${name}`, chose: [name], takes: true }
    },
    rename() {
      const variable = any(vars())
      if (!variable) return null
      const was = variable.getName()
      answer.value = pool()
      Blockly.Variables.renameVariable(ws, variable)
      return { what: `variable ${was} renamed ${answer.value}`, rename: true }
    },
    function() {
      const def = any(all().filter((b) => /^(procedures_def|codeair_sm_(state|task)$)/.test(b.type)))
      if (!def) return null
      const was = def.getFieldValue('NAME')
      const name = pool()
      def.setFieldValue(name, 'NAME')
      return { what: `function ${was} renamed ${name}`, rename: true }
    },
    button() {
      const [block, field] = any(all().flatMap((b) => [...b.getFields()].filter((f) => f instanceof Blockly.FieldImage && f.clickHandler).map((f) => [b, f]))) ?? []
      if (!field) return null
      field.clickHandler(field)
      return { what: `${field.name ?? 'button'} on ${block.type}`, takes: true, rename: /^procedures/.test(block.type) }
    },
    input() {
      const def = any(all().filter((b) => /^procedures_def/.test(b.type) && b.argData_?.length))
      const fields = def ? [...def.getFields()].filter((f) => f.EDITABLE && !f.getVariable && f.name !== 'NAME') : []
      const field = any(fields)
      if (!field) return null
      const was = field.getValue()
      const name = pool()
      field.setValue(name)
      field.onFinishEditing_(field.getValue()) // as its editor does as it closes
      return { what: `input ${was} of ${def.getFieldValue('NAME')} renamed ${name}`, rename: true }
    },
    drag() {
      const block = any(real().filter((b) => b.previousConnection || b.outputConnection))
      if (!block) return null
      const one = random() < 0.5
      block.unplug(one)
      const joined = random() < 0.9 && drop(block)
      return { what: `${block.type} (${one ? 'alone' : 'with those below'}) dragged ${joined ? `into ${block.getParent().type}` : 'loose'}`, takes: true }
    },
    palette() {
      const toolbox = ws.getToolbox()
      const flyout = ws.getFlyout()
      const category = any(toolbox.getToolboxItems().filter((i) => i.isSelectable() && i.getContents().length))
      toolbox.setSelectedItem(category)
      const shown = flyout.getWorkspace().getTopBlocks(false).filter((b) => !/^ocb_(on_start|forever)$/.test(b.type) && b.isEnabled())
      const block = shown.length ? any(shown).startDrag(click) : null
      block?.endDrag(click)
      toolbox.clearSelection()
      if (!block) return null
      // (The blocks for the student's own variables are for those: any other comes with names nobody chose.)
      const given = category.getContents() === 'VARIABLE' ? [] : block.getDescendants(false).map((b) => b.id)
      for (const b of block.getDescendants(false)) if (b.type === 'math_number') b.setFieldValue(number(), 'NUM')
      const joined = drop(block)
      return { what: `new ${block.type} ${joined ? `in ${block.getParent().type}` : 'loose'}`, takes: true, given }
    },
    newVariable() {
      const name = pool()
      if (!name.trim()) return null
      const variable = ws.getVariableMap().getVariable(name) ?? ws.getVariableMap().createVariable(name)
      const block = Blockly.serialization.blocks.append({ type: any(['variables_set', 'math_change', 'controls_for']), fields: { VAR: { id: variable.getId() } } }, ws, { recordUndo: true })
      for (const input of block.inputList) if (input.type === Blockly.inputs.inputTypes.VALUE && !input.connection.targetBlock()) {
        const n = ws.newBlock('math_number')
        n.initSvg()
        n.setFieldValue(number(), 'NUM')
        input.connection.connect(n.outputConnection)
      }
      return { what: `new ${block.type} for ${name}, ${drop(block) ? `in ${block.getParent().type}` : 'loose'}`, chose: [variable.getName()] }
    },
    newFunction() {
      const block = Blockly.serialization.blocks.append({ type: 'procedures_defnoreturn', fields: { NAME: pool() || 'do' } }, ws, { recordUndo: true })
      return { what: `new function ${block.getFieldValue('NAME')}` }
    },
    paste() {
      const block = any(real())
      if (!block) return null
      const cut = random() < 0.3
      const data = Blockly.clipboard.copy(block)
      if (!data) return null
      const { type } = block
      if (cut) block.checkAndDelete()
      const made = Blockly.clipboard.paste(data, ws)
      return made && { what: `${type} ${cut ? 'cut' : 'copied'} and pasted ${random() < 0.7 && drop(made) ? 'in' : 'loose'}`, takes: true }
    },
    comment() {
      const block = any(real())
      if (!block) return null
      const to = any([null, 'words', 'two\nlines', '"""', "it's a \\", '# more'])
      block.setCommentText(to)
      return { what: `comment on ${block.type}: ${to}` }
    },
  }

  const refused = []
  const heard = ({ detail }) => refused.push(`${detail.why}${detail.name ? ` ${detail.name}` : ''}${detail.id ? ` (${ws.getBlockById(detail.id)?.type})` : ''}`)
  app.workspace.addEventListener('notkept', heard)
  const out = []
  let before = { python: text, blocks: describe() }
  try {
    for (let k = 0, tries = 0; k < edits && tries < 40; tries++) {
      const kind = only || any(Object.keys(kinds))
      Blockly.Events.setGroup(true)
      let did = null
      let threw = null
      try {
        did = kinds[kind]()
      } catch (err) {
        threw = err.stack.split('\n').slice(0, 4).join('\n')
      }
      Blockly.Events.setGroup(false)
      if (!did && !threw) continue
      await rest()
      if (threw) { out.push({ kind, threw }); break }
      const now = { python: app._currentPython(), blocks: describe() }
      const why = refused.splice(0).join()
      out.push({ kind, ...did, chose: (did.chose ?? []).flatMap(said), takes: !!did.takes, refused: why, before: before.python, after: now.python, was: before.blocks, blocks: now.blocks })
      // (Python the student left half typed: nothing to hold the next edit against.)
      if (did.unfinished) break
      before = now
      k++
    }
    // Undone, it is the typed program again.
    for (let i = 0; i < 60 && ws.getUndoStack().length; i++) { ws.undo(false); await rest() }
    return { steps: out, undone: app._currentPython() }
  } finally {
    app.workspace.removeEventListener('notkept', heard)
    Blockly.dialog.setPrompt(prompt)
    Blockly.dialog.setConfirm(confirm)
  }
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const errors = []
async function open() {
  const page = await (await browser.newContext()).newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  await page.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile)
  await page.evaluate(() => window.openCodeBot.loadConverter())
  return page
}
const pages = await Promise.all(Array.from({ length: PAGES }, open))
const programs = python(['make', SEED, COUNT])
if (process.env.ONE) {
  const n = Number(process.env.ONE)
  pages[0].on('console', (m) => m.text().startsWith('undo') && console.log(m.text()))
  await pages[0].evaluate(() => {
    const { check } = window.openCodeBot.workspace
    const after = check._afterUndo
    check._afterUndo = function () {
      const step = this.steps.get(this._step())
      const was = this.write(this.ws, { marked: true }).replace(/^\s*#@@.*\n/gm, '')
      after.call(this)
      console.log(`undo: ${step ? (step.state ? 'step and blocks known' : 'no blocks') : 'STEP UNKNOWN'}, came back ${step?.python === was ? 'right' : `wrong\n${was}\nwanted\n${step?.python}`}, now ${this.good?.python === step?.python ? 'right' : 'wrong'}`)
    }
  })
  const { steps, undone } = await pages[0].evaluate(editInPage, { ...programs[n], seed: Number(SEED) * 100003 + n, edits: EDITS, only: ONLY })
  console.log(programs[n].text, ...steps.map((s) => `\n--- ${s.what ?? s.threw} ${s.refused ? `(undone: ${s.refused})` : ''}\n${s.after}`), '\n--- undone\n', undone)
  await browser.close()
  process.exit(0)
}
const cases = []
const threw = []
const notUndone = []
const skipped = []
let next = 0
await Promise.all(pages.map(async (page) => {
  while (next < programs.length) {
    const n = next++
    const { steps, undone, skipped: why } = await page.evaluate(editInPage, { ...programs[n], seed: Number(SEED) * 100003 + n, edits: EDITS, only: ONLY })
    if (why) { skipped.push([why, programs[n].text]); continue }
    for (const step of steps) step.threw ? threw.push([step.kind, step.threw]) : cases.push({ ...step, first: programs[n].text })
    if (undone !== programs[n].text) notUndone.push([steps.map((s) => s.what).join('; '), programs[n].text, undone])
  }
}))

console.log(`\n${programs.length} random programs (seed ${SEED}), up to ${EDITS} edits each, as Blockly offers them`)
check(skipped.length <= programs.length / 20, `nearly every one is on show as blocks (${skipped.length} not)`)
for (const [why, text] of skipped.slice(0, SHOW - 1)) console.log(`--- ${why}\n${text}`)
const wrong = python(['judge'], cases)
for (const kind of [...new Set(cases.map((c) => c.kind))].sort()) {
  const mine = cases.filter((c) => c.kind === kind)
  const bad = wrong.filter(([i]) => cases[i].kind === kind)
  const still = mine.filter((c) => c.before === c.after).length
  check(!bad.length, `${kind}: the lines nobody touched are as they were (${mine.length - bad.length} of ${mine.length}; ${still} left the program as it was)`)
  for (const [i, why] of bad.slice(0, SHOW)) console.log(`\n--- ${why}\n--- ${cases[i].what}\n${cases[i].before}--- became\n${cases[i].after}`)
}
// An edit may be undone only for a reason: a name that is something else already.
const undone = cases.filter((c) => c.refused)
check(undone.length <= cases.length / 25, `few edits are undone (${undone.length} of ${cases.length})`)
for (const c of undone.slice(0, SHOW * 8)) console.log(`      ${c.refused}: ${c.what}`)
if (SHOW > 4) for (const c of undone) console.log(`\n~~~ ${c.refused}: ${c.what}\n${c.before}`)
check(!threw.length, `no edit throws (${threw.length})`)
for (const [kind, why] of threw.slice(0, SHOW)) console.log(`--- ${kind}: ${why}`)
check(!errors.length, `no error on the page (${errors.length}) ${[...new Set(errors)].slice(0, 5).join(' | ')}`)
check(!notUndone.length, `undone, each is the typed program again (${notUndone.length} not)`)
for (const [what, text, got] of notUndone.slice(0, SHOW)) console.log(`--- ${what}\n${text}--- undone\n${got}`)

await browser.close()
server?.kill()
console.log(problems.length ? `\n${problems.length} problem(s)` : '\nall good')
process.exit(problems.length ? 1 : 0)
