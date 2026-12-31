/**
 * An untouched starter program saved in one language is still the starter in
 * another, though its words and its variable's name are not today's: picking
 * another board opens that board's starter. With a word of it changed it is
 * the student's, and stays.
 * Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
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
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
await page.addInitScript(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))

const python = () => page.evaluate(() => window.openCodeBot._currentPython())
const pick = (board) => page.evaluate((b) => window.openCodeBot._pickTarget(b), board)
const openIn = async (lang) => {
  // Not `networkidle`: the simulator, on by itself, may still be fetching the board.
  await page.goto(`${BASE}?lang=${lang}`, { waitUntil: 'load' })
  await page.waitForFunction(() => !!window.openCodeBot?.openFile)
}

// Something only that board's starter says in that language.
const SAYS = {
  codex: { en: 'Hi there!', es: '¡Hola!' },
  codebot: { en: 'Press button 0', es: 'Presiona' },
  codeair: { en: 'for count in', es: 'for cuenta in' },
}
const IMPORTS = { codex: 'from codex', codebot: 'from botcore', codeair: 'from codeair' }

/** The board's starter saved in `from`, a word of it changed or not, then opened in `to`. */
async function savedThenOpened(board, from, to, changed) {
  await openIn(from)
  await page.evaluate(() => window.openCodeBot.workspace.clear())
  await pick(board)
  await page.evaluate(async (changed) => {
    const { workspace } = window.openCodeBot
    if (changed) workspace.workspace.getAllBlocks(false).find((b) => b.type === 'text').setFieldValue('mine', 'TEXT')
    await window.openCodeBot._save(true)
    workspace.save()
  }, changed)
  await openIn(to)
}

for (const [from, to] of [['en', 'es'], ['es', 'en']]) {
  for (const [board, next] of [['codex', 'codebot'], ['codebot', 'codeair'], ['codeair', 'codex']]) {
    await savedThenOpened(board, from, to, false)
    check((await python()).includes(SAYS[board][from]), `${board}: its starter saved in ${from} opens in ${to} as it was`)
    await pick(next)
    const now = await python()
    check(now.includes(IMPORTS[next]) && now.includes(SAYS[next][to]) && !now.includes(SAYS[board][from]), `${board}: and picking ${next} opens the ${next} starter, in ${to}`)
  }
  await savedThenOpened('codex', from, to, true)
  await pick('codebot')
  check((await python()).includes("'mine'"), `codex: its starter from ${from} with a word changed is the student's, and stays`)
}

await browser.close()
server?.kill()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
