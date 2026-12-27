/**
 * What a name means after a change in blocks (docs/typed-programs.md, "What a
 * name means"): the rule's own examples, each made by mouse and real keys, and
 * a change that is done, kept through a reload at any point of the next one.
 * Run after `npm run build`.
 */
import { chromium } from 'playwright'
import { preview } from './fixtures/preview.mjs'
import { canvasTools } from './fixtures/canvas-tools.mjs'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const reachable = (url) => fetch(url, { signal: AbortSignal.timeout(1500) }).then((r) => r.ok, () => false)
const server = (await reachable(BASE)) ? null : await preview({ port: Number(new URL(BASE).port) || 4173 })
const problems = []
const check = (ok, label, more = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label), console.log(more)
}
const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const lines = (text) => text.replace(/\n\n+/g, '\n')

async function open() {
  const page = await (await browser.newContext({ viewport: { width: 1400, height: 900 } })).newPage()
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`) && console.log(e.stack))
  await page.addInitScript(() => { localStorage.setItem('opencodebot.welcome.v1', 'off'); localStorage.setItem('opencodebot.device.v1', 'codebot') })
  await page.goto(`${BASE}?device=loopback`, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile)
  await tools(page)
  return page
}
async function tools(page) {
  await page.evaluate(canvasTools)
  await page.evaluate(() => {
    T.said = []
    openCodeBot.workspace.addEventListener('notkept', ({ detail }) => T.said.push(detail.why))
    // The statement with this number in it, and the middle of a field and the corner of a block on the screen.
    T.line = (n) => { let b = T.ws.getAllBlocks(false).find((b) => b.type === 'math_number' && Number(b.getFieldValue('NUM')) === n); while (b?.outputConnection) b = b.getParent(); return b }
    T.middle = (f) => { T.ws.centerOnBlock(f.getSourceBlock().id); const r = f.getSvgRoot().getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }
    T.corner = (b) => { const r = b.pathObject.svgPath.getBoundingClientRect(); return [r.x + 5, r.y + 6, r.height] }
    T.def = () => T.ws.getAllBlocks(false).find((b) => b.argData_)
  })
}
const settled = (page) => page.evaluate(async () => { await T.rest(); await openCodeBot.workspace.finish(); await T.rest() })

const edits = {
  /** The input `was` renamed, typed over. */
  async input(page, was, name) {
    await page.mouse.click(...(await page.evaluate((was) => { const d = T.def(); return T.middle(d.getField(d.argData_.find((a) => a.model.getName() === was).argId)) }, was)))
    await page.waitForSelector('.blocklyHtmlInput')
    await page.keyboard.press('Control+A')
    await page.keyboard.type(name)
    await page.keyboard.press('Enter')
  },
  async delete(page, n) {
    const [x, y] = await page.evaluate((n) => { T.ws.centerOnBlock(T.line(n).id); return T.corner(T.line(n)) }, n)
    await page.mouse.click(x, y)
    await page.keyboard.press('Delete')
  },
  /** Another variable for the first name of a line, from its menu. */
  async pick(page, n, name) {
    await page.mouse.click(...(await page.evaluate((n) => T.middle([...T.line(n).getFields()].find((f) => f.getVariable)), n)))
    await page.locator('.blocklyDropDownDiv .blocklyMenuItem').filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).first().click()
  },
  /** "set ... to" from the palette under a line, and this variable for it. */
  async add(page, n, name) {
    await page.mouse.click(...(await page.evaluate((n) => { T.ws.centerOnBlock(T.line(n).id); const r = T.ws.getToolbox().getToolboxItems().find((i) => i.getContents?.() === 'VARIABLE').getDiv().getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }, n)))
    await page.waitForFunction(() => T.ws.getFlyout()?.isVisible() && T.ws.getFlyout().getWorkspace().getAllBlocks(false).some((b) => b.type === 'variables_set'))
    const [x, y] = await page.evaluate(() => T.corner(T.ws.getFlyout().getWorkspace().getAllBlocks(false).find((b) => b.type === 'variables_set')))
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 30, y + 15, { steps: 5 })
    const [tx, ty, high] = await page.evaluate((n) => T.corner(T.line(n)), n)
    await page.mouse.move(tx, ty + high - 4, { steps: 10 })
    await page.mouse.up()
    await settled(page)
    const field = await page.evaluate((n) => { const b = T.line(n).getNextBlock(); if (b?.type !== 'variables_set') throw new Error('not dropped there'); return b.getField('VAR').getText() }, n)
    if (field === name) return
    await page.mouse.click(...(await page.evaluate((n) => T.middle(T.line(n).getNextBlock().getField('VAR')), n)))
    await page.locator('.blocklyDropDownDiv .blocklyMenuItem').filter({ hasText: new RegExp(`^\\s*${name}\\s*$`) }).first().click()
  },
  async reload(page) {
    await page.waitForFunction(async () => (await openCodeBot.stores.browser.read(openCodeBot.openFile.path)) === openCodeBot._currentPython())
    await page.reload()
    await page.waitForFunction(() => !!window.openCodeBot?.openFile)
    await tools(page)
  },
  /** A line dragged by itself under another. */
  async drag(page, n, to) {
    const [x, y] = await page.evaluate(([n]) => { T.ws.zoomToFit(); return T.corner(T.line(n)) }, [n])
    await page.keyboard.down('Control')
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 20, y + 15, { steps: 4 })
    const [tx, ty, high] = await page.evaluate((to) => T.corner(T.line(to)), to)
    await page.mouse.move(tx, ty + high - 3, { steps: 8 })
    await page.mouse.up()
    await page.keyboard.up('Control')
    await page.waitForTimeout(250) // (a drop is tidied a moment later)
  },
}

const AREA = 'def area(w, h):\n    side = w * 2\n    return side + h\n\nprint(area(3, 4))\n'
const OWN = 'y = 2\ndef go(n, k):\n    q, k = 15, 16\n    y = 17\n    print(y)\n\ngo(9, 1)\nprint(30)\n'
const N = 'n = 1\ndef add(n):\n    n = n + 25\n    z = 27\n    print(n)\n\nadd(3)\nprint(n)\n'
const TOTAL = 'def f():\n    total = 41\n    print(total)\n\nf()\n'
const LIST = 'k = 4\ndef go(n):\n    a = 15\n    b = 16\n    return [x + a for x in range(n)]\n\nprint(go(3))\nprint(30)\n'
const KEY = LIST.replace('[x + a for x in range(n)]', 'sorted([2, 1], key=lambda v: v + a)')
/** [what, the program, each edit and the program after it (null: turned down)] */
const ROWS = [
  ["an input by a name only the closing return shows too", AREA, [['input', 'h', 'side'], null]],
  ["an input by a variable's name, read in the closing return", 'speed = 50\ndef half(n):\n    return speed / n\n\nprint(half(2))\n', [['input', 'n', 'speed'], null]],
  ['an input by a name of its own', AREA, [['input', 'h', 'high'], AREA.replaceAll('h)', 'high)').replace('+ h', '+ high')]],
  ['the last line that gives a name, gone: the name is what Python finds, and no input takes it', OWN,
    [['delete', 17], OWN.replace('    y = 17\n', '')], [['input', 'k', 'y'], null]],
  ['the line dragged out, and back in: the name is what it was', OWN,
    [['drag', 17, 30], `${OWN.replace('    y = 17\n', '')}y = 17\n`], [['drag', 17, 15], OWN]],
  ['the same with a reload between: what it was is not known any more', OWN,
    [['drag', 17, 30], `${OWN.replace('    y = 17\n', '')}y = 17\n`], [['reload'], `${OWN.replace('    y = 17\n', '')}y = 17\n`], [['drag', 17, 15], null]],
  ['a line put in beside the typed one, which then goes: the name stays the function\'s own', TOTAL,
    [['add', 41, 'total'], TOTAL.replace('41\n', '41\n    total = 0\n')], [['delete', 41], TOTAL.replace('41', '0')]],
  ['the same, with one of that name in the program', `total = 9\n${TOTAL}print(total)\n`,
    [['add', 41, 'total'], `total = 9\n${TOTAL.replace('41\n', '41\n    total = 0\n')}print(total)\n`], [['delete', 41], `total = 9\n${TOTAL.replace('41', '0')}print(total)\n`]],
  ["the program's `n` picked on a line typed with an input `n`, called `k` now", N,
    [['input', 'n', 'k'], N.replace('(n):\n    n = n', '(k):\n    k = k').replace('    print(n)', '    print(k)')],
    [['pick', 25, 'n'], N.replace('(n):\n    n = n', '(k):\n    global n\n    n = k').replace('    print(n)', '    print(k)')]],
  ["and picked on another line of the function", N,
    [['input', 'n', 'k'], N.replace('(n):\n    n = n', '(k):\n    k = k').replace('    print(n)', '    print(k)')],
    [['pick', 27, 'n'], N.replace('(n):\n    n = n', '(k):\n    global n\n    k = k').replace('    z = 27\n    print(n)', '    n = 27\n    print(k)')]],
  // A closing `return` with names of its own is the function's, and no other line of the function has a part in them.
  ...[['a list built', LIST], ['a lambda', KEY]].flatMap(([what, text]) => [
    [`${what} in the closing return, and another line gone`, text, [['delete', 16], text.replace('    b = 16\n', '')]],
    [`${what} in the closing return, and a line put in`, text, [['add', 16, 'b'], text.replace('16\n', '16\n    b = 0\n')]],
    [`${what} in the closing return, and a line dragged out`, text, [['drag', 16, 30], `${text.replace('    b = 16\n', '')}b = 16\n`]],
    [`${what} in the closing return, and the input it reads or not renamed`, text, [['input', 'n', 'many'], text.replace('(n):', '(many):').replace('range(n)', 'range(many)')]],
  ]),
]
console.log('\nThe rule, by its examples')
{
  const page = await open()
  for (const [what, text, ...steps] of ROWS) {
    try {
      await page.evaluate((text) => T.open(text), text)
      let was = text
      for (const [[kind, ...how], want] of steps) {
        await page.evaluate(() => { T.said.length = 0 })
        await edits[kind](page, ...how)
        await settled(page)
        const [got, said] = await page.evaluate(() => [T.now(), T.said.join()])
        check(want === null ? got === was && said === 'name' : lines(got) === lines(want) && !said, `${what}: ${kind} ${how.join(' ')}${want === null ? ', turned down' : ''}`, JSON.stringify({ got, said }))
        was = got
      }
      if (steps.some(([[kind]]) => kind === 'reload')) continue
      for (let k = 0; k < 20 && (await page.evaluate(() => T.ws.getUndoStack().length)); k++) { await page.keyboard.press('Control+Z'); await settled(page) }
      check((await page.evaluate(() => T.now())) === text, `${what}: undone, as it was typed`, await page.evaluate(() => T.now()))
    } catch (err) {
      check(false, `${what}: ${err.message.split('\n')[0]}`)
    }
  }
  await page.context().close()
}

console.log('\nTyped while Blockly still tidies the drop before it')
for (const [what, wait] of [['at once', 0], ['a moment later', 200]]) {
  const page = await open()
  const text = 'speed = 41\nwidth = 42\nprint(speed, 15)\nprint(width, 16)\n'
  await page.evaluate((text) => T.open(text), text)
  // 42 dropped on 41's place: 41 is knocked loose, and is moved aside a moment later.
  const number = (n) => page.evaluate((n) => { const b = T.ws.getAllBlocks(false).find((b) => b.type === 'math_number' && Number(b.getFieldValue('NUM')) === n); const r = b.getField('NUM').getSvgRoot().getBoundingClientRect(); return [...T.corner(b), r.x + r.width / 2, r.y + r.height / 2] }, n)
  const [from, to] = [await number(42), await number(41)]
  await page.mouse.move(from[0], from[1])
  await page.mouse.down()
  await page.mouse.move(from[0] + 20, from[1] + 20, { steps: 3 })
  await page.mouse.move(to[0], to[1] - 3, { steps: 6 })
  await page.mouse.up()
  if (wait) await page.waitForTimeout(wait)
  await page.mouse.click(...(await number(15)).slice(3))
  await page.waitForSelector('.blocklyHtmlInput')
  await page.keyboard.press('Control+A')
  await page.keyboard.type('123', { delay: 80 })
  await page.waitForTimeout(500)
  await page.keyboard.press('Enter')
  await settled(page)
  const [got, said, loose] = await page.evaluate(() => [T.now(), T.said.join(), T.ws.getTopBlocks(false).some((b) => b.type === 'math_number')])
  check(loose && !said && /^speed = 42\n/m.test(got) && got.includes('print(speed, 123)'), `a number typed ${what} is kept, and so is the drop`, JSON.stringify({ got, said, loose }))
  for (let k = 0; k < 8 && (await page.evaluate(() => T.ws.getUndoStack().length)); k++) { await page.keyboard.press('Control+Z'); await settled(page) }
  check((await page.evaluate(() => T.now())) === text, `typed ${what}: undone, as it was typed`, await page.evaluate(() => T.now()))
  await page.context().close()
}

console.log('\nTyped in the next field while the page is busy with the one before')
{
  // (The key comes in the same moment as the click: a slow computer hands the page both at once.)
  const text = 'speed = 41\nwidth = 42\nprint(speed, 15)\nx = [width, 16]  # kept\n'
  const grey = 'speed = 41\nassert speed\nprint(speed)\n'
  const at = (page, n) => page.evaluate((n) => { const b = T.ws.getAllBlocks(false).find((b) => (typeof n === 'number' ? b.type === 'math_number' && Number(b.getFieldValue('NUM')) === n : /^ocb_python/.test(b.type))); const r = b.getField(typeof n === 'number' ? 'NUM' : 'CODE').getSvgRoot().getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }, n)
  for (const [what, typed, program, next, keys, end, want] of [
    ['a number', '60', text, 42, '70', 'Enter', text.replace('41', '60').replace('42', '70')],
    ['a number, left with Escape', '60', text, 42, '70', 'Escape', text.replace('41', '60')],
    ['Python in a grey block', '60', grey, 'grey', 'assert 1', 'Enter', grey.replace('41', '60').replace('assert speed', 'assert 1')],
  ]) {
    const page = await open()
    await page.evaluate((text) => T.open(text), program)
    await page.mouse.click(...(await at(page, 41)))
    await page.waitForSelector('.blocklyHtmlInput')
    await page.keyboard.press('Control+A')
    await page.keyboard.type(typed)
    await page.waitForTimeout(300)
    const [x, y] = await at(page, next)
    await page.mouse.click(x, y)
    await page.keyboard.press('Control+A')
    await page.keyboard.type(keys, { delay: 40 })
    await page.waitForTimeout(300)
    await page.keyboard.press(end)
    await settled(page)
    const [got, said] = await page.evaluate(() => [T.now(), T.said.join()])
    check(got === want && !said, `${what}: ${end === 'Escape' ? 'the change before is kept, and nothing of what was left' : 'both are kept'}`, JSON.stringify({ got, said }))
    if (end === 'Enter') {
      await page.keyboard.press('Control+Z')
      await settled(page)
      const back = await page.evaluate(() => T.now())
      check(back === program.replace('41', '60'), `${what}: one Undo takes back what was typed last, and no more`, back)
    }
    for (let k = 0; k < 8 && (await page.evaluate(() => T.ws.getUndoStack().length)); k++) { await page.keyboard.press('Control+Z'); await settled(page) }
    check((await page.evaluate(() => T.now())) === program, `${what}: undone, as it was typed`, await page.evaluate(() => T.now()))
    await page.context().close()
  }
  // Two numbers changed one after the other, in a program of some length, on a computer as fast as this one and on a slow one.
  for (const count of [40, 200]) for (const slower of [1, 4]) {
    const page = await open()
    const cpu = await page.context().newCDPSession(page)
    const start = 'speed = 41\nwidth = 42\nprint(speed, 15)\nprint(width, 16)\n'
    const long = start + Array.from({ length: count }, (_, i) => `if speed > ${1000 + i}:\n    print(width + ${3000 + i})\n`).join('')
    await page.evaluate((text) => T.open(text), long)
    const places = [await at(page, 41), await at(page, 42)]
    await cpu.send('Emulation.setCPUThrottlingRate', { rate: slower })
    for (const [i, typed] of ['60', '70'].entries()) {
      await page.mouse.click(...places[i])
      await page.waitForTimeout(100)
      await page.keyboard.type(typed, { delay: 60 })
      await page.waitForTimeout(1200)
    }
    await page.keyboard.press('Enter')
    await cpu.send('Emulation.setCPUThrottlingRate', { rate: 1 })
    await settled(page)
    const [got, said] = await page.evaluate(() => [T.now(), T.said.join()])
    check(got === long.replace('41', '60').replace('42', '70') && !said, `two numbers in ${4 + 2 * count} lines, ${slower === 1 ? 'at full speed' : `${slower} times slower`}: both are kept`, JSON.stringify({ got: got.slice(0, 60), said }))
    await page.context().close()
  }
}

console.log('\nA change that is done stays, wherever the page goes next')
const GO = 'def go():\n    print(1)\n\ngo()\nprint(50)\n'
const POINTS = ['the number entered', 'a name opened', 'its first key', 'its second key', 'the name entered']
await Promise.all([0, 1].map(async (half) => {
  for (const stop of POINTS.filter((_, i) => i % 2 === half)) {
    for (const wait of [0, 400]) {
      const page = await open()
      await page.evaluate((text) => T.open(text), GO)
      await page.waitForFunction(() => !!localStorage.getItem('opencodebot.project.v1')?.includes('print(50)'))
      const [number, name] = await page.evaluate(() => { const f = T.line(50).getInputTargetBlock?.('TEXT')?.getField('NUM') ?? T.ws.getAllBlocks(false).find((b) => b.getFieldValue('NUM') === 50).getField('NUM'); const at = (f) => { const r = f.getSvgRoot().getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }; return [at(f), at(T.ws.getAllBlocks(false).find((b) => /^procedures_def/.test(b.type)).getField('NAME'))] })
      const steps = {
        async 'the number entered'() {
          await page.mouse.click(...number)
          await page.waitForSelector('.blocklyHtmlInput')
          await page.keyboard.press('Control+A')
          await page.keyboard.type('77')
          await page.keyboard.press('Enter')
          // (Blockly tells of it once the browser has drawn it.)
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0))))
        },
        'a name opened': () => page.mouse.click(...name),
        async 'its first key'() { await page.keyboard.press('Control+A'); await page.keyboard.type('r') },
        'its second key': () => page.keyboard.type('u'),
        async 'the name entered'() { await page.keyboard.type('n'); await page.keyboard.press('Enter') },
      }
      for (const point of POINTS) { await steps[point](); if (point === stop) break }
      if (wait) await page.waitForTimeout(wait)
      await page.reload()
      await page.waitForFunction(() => !!window.openCodeBot?.openFile)
      const got = lines(await page.evaluate(() => openCodeBot._currentPython()))
      const [kept, named] = [GO.replace('50', '77'), GO.replace('50', '77').replaceAll('go()', 'run()')].map(lines)
      check(got === kept || (stop === 'the name entered' && got === named), `reloaded ${wait ? `${wait} ms after` : 'at'} ${stop}: the number is there, and all of the name or none of it`, got)
      await page.context().close()
    }
  }
}))

await browser.close()
server?.kill?.()
console.log(problems.length ? `\n${problems.length} problem(s)` : '\nall good')
process.exit(problems.length ? 1 : 0)
