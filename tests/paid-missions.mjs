/**
 * A class pack's paid missions (docs/mission-packs.md, "Paid missions"),
 * against the tests' class service (fixtures/classroom-server.mjs) and the
 * paid parts learn-packs builds (fixtures/paid/, made by its tools/paid.mjs):
 * the reader takes the index and mission files and refuses an answer in
 * one; with no class session a pack is its free missions only; joined, the
 * first paid mission comes and the others wait, locked; a paid goal turns
 * green from the class's answer; a quiz answer is judged by the class one
 * pick at a time; checks made offline wait and go once back online; one
 * the class cannot judge just now (too many, or failing) is kept, tried
 * again later and never judged here, and the student is told calmly; a
 * mission done brings the next; the app writes no paid progress itself;
 * and no paid check or correct answer ever reaches the browser, in any
 * answer from the class, in what it keeps, or in the built site. Run after
 * `npm run build`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { inflateSync } from 'node:zlib'
import { chromium } from 'playwright'
import { readPack, readIndex, readMission, joinPaid, PackError } from '../src/learn/pack.js'
import { checkBody } from '../src/learn/goals.js'
import { isGuided, journeyOf } from '../src/learn/guide.js'
import { startClassroom, CODE, paidPack } from './fixtures/classroom-server.mjs'
import { configuredApp, routeClass, CLASS_BASE } from './fixtures/classroom-build.mjs'

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
}
/** What the student types and prints in this test: their own work, which this browser keeps as theirs. */
const TYPED = 'leds.user(0b10010110)'
const PRINTED = 'paid-sentinel-42'
const STEP = 'leds.user(0b01011010)'
const refuses = (fn, what) => {
  try {
    fn()
    return false
  } catch (err) {
    return err instanceof PackError && err.problems.some((p) => p.includes(what))
  }
}

// ------------------------------------------------------------ the reader
console.log('the reader')
const P = paidPack('TESTP')
const sampler = readPack(P.sampler)
const index = readIndex(P.index)
check(index.missions.map((m) => m.id).join() === 'TESTP_B,TESTP_C,TESTP_D' && index.continues === 'TESTP_A', 'the index lists the paid missions in order, after the sampler')
const files = new Map(Object.values(P.missions).map((text) => readMission(text, Object.keys(sampler.assets ?? {}))).map((f) => [f.mission.id, f]))
check(files.size === 3, "every mission file learn-packs builds reads, journeys' steps to do and to answer among them")
const joined = joinPaid(sampler, index, new Map([['TESTP_B', files.get('TESTP_B')]]))
check(joined.missions.map((m) => `${m.id}:${m.locked ? 'locked' : m.paid ? 'paid' : 'free'}`).join() === 'TESTP_A:free,TESTP_B:paid,TESTP_C:locked,TESTP_D:locked', 'joined: the free mission, the paid one here, and the others locked with their titles')
check(joined.missions[1].flow[0].board === 'codebot' && joined.missions[1].flow[0].xp === 5, "a paid objective takes the pack's board and xp")

const B = JSON.parse(P.missions.TESTP_B)
const withCheck = structuredClone(B)
withCheck.mission.flow[0].goals[0].check = { has: 'leds.user(0b10010110)' }
check(refuses(() => readMission(JSON.stringify(withCheck)), 'a check is { "server": n }'), 'a paid mission file holding a check is refused')
const withCorrect = structuredClone(B)
withCorrect.mission.flow[1].questions[0].answers[1].correct = true
check(refuses(() => readMission(JSON.stringify(withCorrect)), 'not a field of the format'), 'and one marking a correct answer')
const sampled = JSON.parse(P.sampler)
sampled.missions[0].flow[0].goals[0].check = { server: 0 }
check(refuses(() => readPack(JSON.stringify(sampled)), 'should be one check of'), 'a free pack cannot send its checks to the class')
check(refuses(() => joinPaid(sampler, { ...index, continues: 'TESTP_X' }, new Map()), 'continues'), 'an index that does not follow the sampler is not joined')
check(refuses(() => readIndex(JSON.stringify({ ...index, missions: [{ ...index.missions[0], sha256: 'nope' }] })), 'SHA-256'), "an index entry's SHA-256 is checked")

const guidedSampler = { ...sampler, missions: sampler.missions.map((m) => ({ ...m, flow: [files.get('TESTP_C').mission.flow[1]] })) }
const guidedJoined = joinPaid(guidedSampler, index, new Map())
check(isGuided(guidedJoined) && journeyOf(guidedJoined.missions[1]).chapters.length === 0, 'a guided pack stays guided with paid missions locked, each an empty journey until it comes')

const big = checkBody('X', { program: 'x = 1\n'.repeat(10), runs: [], events: [], lines: Array.from({ length: 300 }, (_, i) => `${i}`.padEnd(1000, '.')), parts: [] })
check(big.printed.length <= 200 && JSON.stringify(big).length <= 240_000 && big.printed.at(-1).startsWith('299'), 'a check carries the latest lines printed, cut to what the class takes')
check(checkBody('X', { program: 'x'.repeat(200_001), runs: [], events: [], lines: [], parts: [] }).program === null, 'and no program too long for the class to judge')

// ------------------------------------------------------------ in the app
const fake = await startClassroom({ port: 0 })
const app = await configuredApp()
// The address the app was built with, whose requests reach this run's class service: an answer may
// be reported at either address.
const CLASS_ORIGINS = [new URL(CLASS_BASE).origin, new URL(fake.base).origin]

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
await routeClass(context, fake.base)
const page = await context.newPage()
page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
// Everything the class sends this browser, to look for answers in.
const received = []
page.on('response', async (res) => {
  if (!CLASS_ORIGINS.includes(new URL(res.url()).origin) || res.status() === 204) return
  received.push(await res.text().catch(() => ''))
})

const until = (fn, arg, timeout = 15000) => page.waitForFunction(fn, arg, { timeout }).then(() => true, () => false)
const untilNode = async (fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (fn()) return true
  return false
}
// page.waitForFunction takes an async function's promise as already true: these poll from here instead.
const untilAsync = async (fn, timeout = 15000) => {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (await fn()) return true
  return false
}
const states = () => page.evaluate(async () => (await window.openCodeBot.learn.library.get('TESTP'))?.missions.map((m) => (m.locked ? 'locked' : m.paid ? 'paid' : 'free')).join())
const ticked = () => page.$$eval('#learn-pane .learn-goals li', (lis) => lis.map((li) => li.dataset.met === 'true').join())
const checks = (item) => fake.state.checkBodies.filter((c) => c.body.item === item)
const BUSY = 'Your class is busy'
const busyNotes = () => page.$$eval('#toast-stack .toast-title', (ts, busy) => ts.filter((t) => t.textContent === busy).length, BUSY)
const program = () => page.evaluate(() => document.querySelector('#python-editor .cm-content').innerText)

await page.goto(`${app.url}?device=loopback&board=codebot`, { waitUntil: 'networkidle' })
await page.evaluate(async () => {
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('opencodebot.welcome.v1', 'off')
  localStorage.setItem('opencodebot.device.v1', 'codebot')
  for (const db of ['opencodebot-learn', 'opencodebot-classroom', 'opencodebot-browser-files']) {
    await new Promise((r) => { const q = indexedDB.deleteDatabase(db); q.onsuccess = q.onerror = q.onblocked = r })
  }
})
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot?.classroom)

console.log('no class session')
await page.evaluate((text) => window.openCodeBot.learn.library.add(text), P.sampler)
check((await states()) === 'free', 'the sampler alone, before a join: its free mission only')

console.log('joined')
const learnOpen = async () => {
  if ((await page.getAttribute('#learn-drawer', 'data-open')) !== 'true') await page.click('#btn-learn')
}
const join = async (name, shared = false) => {
  await learnOpen()
  await page.click('#class-section [data-class-join="new"]')
  await page.waitForSelector('#class-dialog[open] #class-code')
  if (shared) await page.check('#class-shared')
  await page.fill('#class-code', CODE)
  await page.click('#class-dialog button[type="submit"]')
  await page.click(`#class-dialog .class-name:has-text("${name}")`)
  if (name === 'Ben T.') {
    await page.fill('#class-pin', '4321')
    await page.click('#class-dialog button[type="submit"]')
  }
  await until(() => window.openCodeBot.classroom.joined)
}
await join('Ana R.')
await page.waitForSelector('#class-section .class-assignment')
await page.click('#class-section .class-assignment:has-text("A Firia pack")')
await page.waitForFunction(() => document.querySelector('#learn-pane .learn-pack-title')?.textContent === 'Paid test pack')
check((await states()) === 'free,paid,locked,locked', 'the first paid mission comes; the next is not open yet, and waits locked')
check(fake.state.packReads.filter((r) => r.part === 'TESTP_D').length === 0, 'one mission at a time: the third is not asked for')
await page.click('#learn-pane [data-learn="up"]').catch(() => {})
await page.waitForSelector('#learn-pane [data-mission="2"][data-locked="true"]')
await page.click('#learn-pane [data-mission="2"]')
await page.waitForSelector('#learn-pane .learn-locked')
check(await untilNode(() => fake.state.packReads.filter((r) => r.part === 'TESTP_C' && r.status === 403).length === 1), 'going to a locked mission asks the class for it; not open yet, the page says why')

console.log('the seat')
// Seats float: a seat is a student on a pack's paid missions now, kept by reading the mission on
// show again while the page is visible, and given back on moving off the pack or as the page goes.
const onShow = () => page.evaluate(() => JSON.stringify(window.openCodeBot.classroom._on))
const keeps = () => fake.state.packReads.filter((r) => r.part === 'TESTP_B' && r.status === 304).length
const setHidden = (hidden) => page.evaluate((h) => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
  document.dispatchEvent(new Event('visibilitychange'))
}, hidden)
await page.evaluate(() => window.openCodeBot.learn.tutorial.go({ mission: 1, step: 0 }))
check(await until(() => window.openCodeBot.classroom._on?.mission === 'TESTP_B'), `the paid mission on show is the one whose seat is kept (${await onShow()})`)
check((await page.evaluate(() => window.openCodeBot.classroom.keepSeatMs)) === 120_000, 'it is read again every 2 minutes')
// The same, every 300 ms here.
await page.evaluate(() => {
  const c = window.openCodeBot.classroom
  c.keepSeatMs = 300
  c.onMission(null, null, { quiet: true })
  window.openCodeBot.learn.seat()
})
const before = keeps()
check(await untilNode(() => keeps() >= before + 2), 'while it is on show, the mission is read again by its ETag (a 304 that reads nothing)')
// Another mission of the same pack keeps the seat's timer: moving on more often than it ticks
// must never starve the reads.
check(await page.evaluate(() => {
  const c = window.openCodeBot.classroom
  const timer = c._keeping
  c.onMission('TESTP', 'TESTP_C')
  c.onMission('TESTP', 'TESTP_B')
  return c._keeping === timer
}), 'moving to another mission of the same pack keeps the seat and its timer')
const leavesBefore = fake.state.leaves.length
await setHidden(true)
// A read sent just before the page hid may still land: wait until the reads have stopped.
let hiddenAt = keeps()
for (let still = Date.now(); Date.now() - still < 600; await page.waitForTimeout(100)) if (keeps() !== hiddenAt) (hiddenAt = keeps()), (still = Date.now())
await page.waitForTimeout(900)
check(keeps() === hiddenAt, 'a hidden page reads nothing: its seat runs out by itself')
check(fake.state.leaves.length === leavesBefore, 'and gives nothing back, so switching tabs does not churn seats')
await setHidden(false)
check(await untilNode(() => keeps() > hiddenAt, 1000), 'back on the page, the seat is kept again at once')
// Off the paid missions: to the locked one (which writes nothing; the free one would write its own progress).
await page.evaluate(() => window.openCodeBot.learn.tutorial.go({ mission: 2, step: -1 }))
check(await untilNode(() => fake.state.leaves.length === leavesBefore + 1), 'moving off the paid missions gives the seat back at once')
check(fake.state.leaves.at(-1)?.pack === 'TESTP' && fake.state.leaves.at(-1)?.subject === 's-ana' && !fake.state.leaves.at(-1).beacon, 'the seat of that pack, as that student')
const offAt = keeps()
await page.waitForTimeout(900)
check(keeps() === offAt && (await onShow()) === 'null', 'and nothing is read again once off it')
// Back on the pack: the seat is taken at once, not a timer's turn (a minute here) later.
await page.evaluate(() => { window.openCodeBot.classroom.keepSeatMs = 60_000 })
await page.evaluate(() => window.openCodeBot.learn.tutorial.go({ mission: 1, step: 0 }))
check(await untilNode(() => keeps() > offAt, 1500), 'coming back to the pack takes its seat at once')
await until(() => !!window.openCodeBot.classroom._on?.token)
// Only the session that took a seat gives it back: a seat taken by a classmate's earlier session
// on this tab is theirs to let run out.
const leavesNow = fake.state.leaves.length
await page.evaluate(() => {
  const c = window.openCodeBot.classroom
  c._on.token = 'a-classmates-earlier-token'
  c.onMission(null, null)
})
await page.waitForTimeout(500)
check(fake.state.leaves.length === leavesNow, "a seat another session took is not given back with this student's token")
// Joining with a paid mission already on show takes its seat at once.
const joinAt = keeps()
await page.evaluate(() => {
  const c = window.openCodeBot.classroom
  c._on = { pack: 'TESTP', mission: 'TESTP_B', token: null }
  c.dispatchEvent(new Event('change'))
})
check(await untilNode(() => keeps() > joinAt, 1500), 'joining with a paid mission on show takes its seat at once')
// A reload with the mission on show takes it again as the page comes back.
await page.evaluate(() => {
  const c = window.openCodeBot.classroom
  c._on = null
  window.openCodeBot.learn.seat()
})
await until(() => !!window.openCodeBot.classroom._on?.token)
const reloadAt = keeps()
await page.reload({ waitUntil: 'networkidle' })
await page.waitForFunction(() => !!window.openCodeBot?.classroom)
check(await untilNode(() => keeps() > reloadAt, 10_000), 'after a reload, the paid mission on show takes its seat again at once')
await until(() => !!window.openCodeBot.classroom._on?.token)
await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: false })))
check(await untilNode(() => fake.state.leaves.some((l) => l.beacon)), 'as the page goes, the seat goes back by beacon')
const beacon = fake.state.leaves.find((l) => l.beacon)
check(beacon.subject === 's-ana' && beacon.pack === 'TESTP' && /^text\/plain/.test(beacon.type ?? ''), 'the token as a text/plain body, which needs no preflight')
await page.evaluate(() => {
  const c = window.openCodeBot.classroom
  c.keepSeatMs = 120_000
  c.onMission(null, null, { quiet: true })
  window.openCodeBot.learn.seat()
})

console.log('a paid goal')
await page.evaluate(() => window.openCodeBot._toText())
await page.evaluate(() => window.openCodeBot.learn.tutorial.go({ mission: 1, step: 0 }))
await page.waitForSelector('#learn-pane .learn-goals li')
check((await ticked()) === 'false,false', 'a paid objective opens with its goals to do')
await page.click('#python-editor .cm-content')
await page.keyboard.press('Control+End')
await page.keyboard.type(`\n${TYPED}\n`)
check(await until(() => document.querySelector('#learn-pane .learn-goals li')?.dataset.met === 'true'), "typing the line turns its goal green, from the class's answer")
check((await ticked()) === 'true,false', 'and only that goal')
const sent = checks('TESTP_B_1').at(-1)?.body
check(!!sent && sent.program.includes(TYPED) && Array.isArray(sent.runs) && Array.isArray(sent.printed) && Array.isArray(sent.picked) && Array.isArray(sent.events), 'the check carries the program and what the student did, as the route takes it')
const typed = checks('TESTP_B_1').length
check(typed <= 3, `a pause in typing is one check, not one a key: ${typed}`)

await page.click('#btn-share')
await page.waitForSelector('#modal[open]')
const link = await page.evaluate(() => document.querySelector('.share-link')?.value)
const shared = JSON.parse(inflateSync(Buffer.from(/#share=1\.([\w-]+)\.end$/.exec(link)[1], 'base64url')).toString())
check(Object.keys(shared).sort().join() === 'b,f,m' && shared.f.length === 1 && shared.f[0].length === 2 && shared.f[0][1].includes(TYPED), "a paid mission's program is shared as its code")
check(!/TESTP|Objective|Light the|Ana|instructions/.test(JSON.stringify(shared)), 'with nothing of the lesson, the pack, the class or the student')
await page.evaluate(() => document.getElementById('modal').close())
await page.click('#python-editor .cm-content')
await page.keyboard.press('Control+End')

console.log('too many checks')
fake.state.checkFails.push(429)
await page.keyboard.type('# still going\n')
check(await untilNode(() => fake.state.checkFailed.length === 1), 'a check the class says is one too many')
check(await until((busy) => [...document.querySelectorAll('#toast-stack .toast-title')].some((t) => t.textContent === busy), BUSY), 'tells the student, calmly, that the class is busy')
check((await ticked()) === 'true,false', 'and judges nothing here: the goal met stays met, the other is not marked wrong')
check((await program()).includes('# still going') && (await program()).includes(TYPED), "the student's code is kept")
check(await page.evaluate(async () => (await window.openCodeBot.classroom.pending()).some((e) => e.endpoint === '$check')), 'the check is kept to try again, not dropped')
const held = await page.evaluate(() => window.openCodeBot.classroom._checksAfter - Date.now())
check(held > 50_000, `and checks wait a minute before trying again (${Math.round(held / 1000)} s)`)
// The minute, passed at once.
const judgedBefore = checks('TESTP_B_1').length
await page.evaluate(() => {
  window.openCodeBot.classroom._checksAfter = 0
  return window.openCodeBot.classroom._send()
})
check(await untilNode(() => checks('TESTP_B_1').length === judgedBefore + 1), 'then it goes again, and the class judges it')
check(checks('TESTP_B_1').at(-1).body.program.includes('# still going'), 'with the code as the student left it')
check((await ticked()) === 'true,false', 'its answer as before')

console.log('offline')
const beforeOffline = checks('TESTP_B_1').length
await context.setOffline(true)
await page.evaluate((line) => window.openCodeBot.device.dispatchEvent(new CustomEvent('data', { detail: `${line}\r\n` })), PRINTED)
await page.waitForTimeout(2500)
check((await ticked()) === 'true,false' && checks('TESTP_B_1').length === beforeOffline, 'offline, the printed line waits on this computer; nothing is judged here')
check(await page.evaluate(async () => (await window.openCodeBot.classroom.pending()).some((e) => e.endpoint === '$check')), 'the check waits in the outbox')
await context.setOffline(false)
check(await until(() => [...document.querySelectorAll('#learn-pane .learn-goals li')].every((li) => li.dataset.met === 'true')), 'back online, it goes, and the goal turns green')
check(checks('TESTP_B_1').at(-1)?.body.printed.includes(PRINTED), 'with the line printed')

console.log('the next mission')
check(await untilAsync(async () => (await states()).split(',')[2] === 'paid'), 'the mission done, the next one comes from the class')
const afterDone = await states()
check(afterDone === 'free,paid,paid,locked', `and only that one (${afterDone})`)

console.log('a paid quiz')
await page.evaluate(() => window.openCodeBot.learn.tutorial.go({ mission: 1, step: 1 }))
await page.waitForSelector('#learn-pane .learn-answer')
const answer = (text) => page.click(`#learn-pane .learn-answer:has-text("${text}")`)
const verdict = (text) => page.getAttribute(`#learn-pane .learn-answer:has-text("${text}")`, 'data-verdict')
await answer('Three')
check(await until(() => document.querySelector('#learn-pane .learn-answer[data-verdict="wrong"]')), 'a wrong answer is judged wrong by the class')
check(checks('TESTP_B_Q1').length === 1 && checks('TESTP_B_Q1').every((c) => c.body.answers.length === 1), 'one pick a check, never more than the question has correct answers')
console.log('the class failing')
const notesBefore = await busyNotes()
const q1Before = checks('TESTP_B_Q1').length
fake.state.checkFails.push(503, 500)
await answer('Nine')
check(await untilNode(() => fake.state.checkFailed.length === 2), 'the class fails on an answer')
check((await verdict('Nine')) === 'waiting', 'which waits, never judged wrong here')
check(await until((busy) => [...document.querySelectorAll('#toast-stack .toast-title')].some((t) => t.textContent === busy), BUSY), 'the student is told the class is busy')
check(await page.evaluate(async () => (await window.openCodeBot.classroom.pending()).some((e) => e.endpoint === '$check' && e.params.body.answers?.length === 1)), 'the answer is kept to try again, not dropped')
check(await untilNode(() => fake.state.checkFailed.length === 3, 30_000), 'tried again a moment later, and failing again')
check((await verdict('Nine')) === 'waiting', 'still waiting, not wrong')
check((await busyNotes()) - notesBefore <= 1, 'told once, not at each try')
check(await until(() => [...document.querySelectorAll('#learn-pane .learn-answer')].find((b) => b.textContent.includes('Nine'))?.dataset.verdict === 'wrong', null, 40_000), 'once the class answers, its verdict shows: wrong')
check(checks('TESTP_B_Q1').length === q1Before + 1, 'the answer judged once')
await context.setOffline(true)
await answer('Seven')
check((await verdict('Seven')) === 'waiting', 'offline, an answer waits to be judged')
await context.setOffline(false)
check(await until(() => document.querySelector('#learn-pane .learn-answer[data-verdict="right"]')?.textContent.includes('Seven')), 'back online, the class says it is right')
check(await page.evaluate(() => [...document.querySelectorAll('#learn-pane .learn-answer')].every((b) => b.disabled || b.dataset.verdict === 'right')), 'and the question is answered')
// The network back while a send was failing offline: the 'online' flush waits behind that send,
// so the send's own wait must be the usual pause, not the long one for a network that is down.
const heldFor = await page.evaluate(async () => {
  const c = window.openCodeBot.classroom
  while (c._flushing) await c._flushing // no send of its own under way
  clearTimeout(c._timer)
  c._checksAfter = 0
  const { pending } = c.outbox
  const { _sendCheck } = c
  let tried = false
  c.outbox.pending = async () => [{ id: 'held', endpoint: '$check', params: { pack: 'TESTP', mission: 'TESTP_B', body: {} } }]
  // The send fails offline, and the network comes back while it does: the 'online' flush waits behind it.
  c._sendCheck = async () => {
    tried = true
    window.dispatchEvent(new Event('online'))
    throw Object.assign(new Error('offline'), { code: 'offline', passing: true })
  }
  try {
    await c.flush()
    while (c._flushing) await c._flushing
    return tried ? c._hold - Date.now() : -1
  } finally {
    c.outbox.pending = pending
    c._sendCheck = _sendCheck
    c._hold = 0
    c.flush() // anything real waiting goes as before
  }
})
check(heldFor > 0 && heldFor <= 5000, `a send that failed offline as the network came back goes again in moments (${Math.round(heldFor / 1000)} s)`)

console.log('a paid journey')
await page.evaluate(() => window.openCodeBot.learn.tutorial.go({ mission: 2, step: 1 }))
await page.evaluate(() => window.openCodeBot.learn.expand())
await page.click('#learn-pane [data-learn="journey"]')
await page.click('.journey-centre [data-journey="begin"]')
await page.waitForSelector('.journey-bubble [data-journey="next"]')
await page.click('.journey-bubble [data-journey="next"]') // a step to read
await page.waitForTimeout(400)
await page.click('#python-editor .cm-content')
await page.keyboard.press('Control+End')
await page.keyboard.type(`\n${STEP}\n`)
check(await until(() => window.openCodeBot.learn.journey.done.has('TESTP_C_S2')), "a step to do is met by the class's answer")
check(checks('TESTP_C_S2').at(-1)?.body.program.includes(STEP), 'its check carries the program')
await page.evaluate(() => window.openCodeBot.learn.missionsCame('TESTP'))
check(await page.evaluate(() => window.openCodeBot.learn.journey.running), 'a mission coming while a journey plays does not stop it')
await page.click('.journey-bubble [data-journey="next"]')
await page.waitForSelector('.journey-answers button')
await page.click('.journey-answers button:has-text("0b11111111")')
check(await until(() => document.querySelector('.journey-answers button[data-wrong]')), 'a wrong answer to a paid question in a journey is judged wrong')
await page.click('.journey-answers button:has-text("0b01011010")')
check(await until(() => window.openCodeBot.learn.journey.done.has('TESTP_C_S3') && !!document.querySelector('.journey-answers button[data-right]')), 'and the right one right, which answers the step')
check(checks('TESTP_C_S3').length === 2 && checks('TESTP_C_S3').every((c) => c.body.answers.length === 1), 'one pick a check')
await page.click('.journey-bubble [data-journey="exit"]').catch(() => page.evaluate(() => window.openCodeBot.learn.journey.stop()))
await page.evaluate(() => window.openCodeBot.learn.journey.running && window.openCodeBot.learn.journey.stop())

console.log('progress')
check(!fake.state.calls('record_progress').some((r) => String(r.params?.item_id).startsWith('TESTP_')), 'the app writes no paid progress itself')
check(fake.state.progress['s-ana']?.['TESTP/TESTP_B_1']?.judged === true && fake.state.progress['s-ana']['TESTP/TESTP_B_1'].done, "the class records what it judged, for the teacher")
check(JSON.stringify(await page.evaluate(() => window.openCodeBot.learn.library.goals('TESTP', 'TESTP_B_1'))) === '[true,true]', 'and this computer keeps the goals as the class judged them')

console.log('nothing paid in the download')
await untilAsync(() => page.evaluate(async () => (await window.openCodeBot.classroom.pending()).length === 0))
const server = P.server.missions
const secrets = [
  ...Object.values(server).flatMap((m) => Object.values(m.checks).flat().map((c) => JSON.stringify(c))),
  ...Object.values(server).flatMap((m) => Object.values(m.checks).flat().flatMap((c) => Object.values(c).filter((v) => typeof v === 'string'))),
]
const leaks = (text, own = []) => secrets.filter((s) => !own.includes(s) && text.includes(s)).concat(/"correct"\s*:\s*true/.test(text) ? ['"correct": true'] : [])
check(received.length > 5 && received.every((t) => !leaks(t).length), `no answer from the class holds a paid check or a correct answer (${received.length} answers looked at)`)
const kept = await page.evaluate(async () => {
  const dump = async (name) => {
    const db = await new Promise((r) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result) })
    const out = []
    for (const store of db.objectStoreNames) out.push(await new Promise((r) => { db.transaction(store).objectStore(store).getAll().onsuccess = (e) => r(JSON.stringify(e.target.result)) }))
    db.close()
    return out.join('\n')
  }
  return [await dump('opencodebot-learn'), await dump('opencodebot-classroom'), JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage })].join('\n')
})
// The line the student typed and printed is their own work, kept as theirs; no check, as a check, is kept.
const keptLeaks = leaks(kept, [TYPED, PRINTED, STEP])
check(kept.includes('TESTP_B') && !keptLeaks.length, `nor does anything this browser keeps, but the student's own program${keptLeaks.length ? `: ${keptLeaks.join(', ')}` : ''}`)
const site = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? site(path.join(dir, f.name)) : [path.join(dir, f.name)]))
// The free packs on the site keep their own answers, as ever: only the paid checks are looked for there.
const inSite = site('dist-classroom').filter((f) => !/\.(png|jpe?g|webp|glb|bin|wasm|woff2?|ogg|mp3|ico)$/.test(f) && secrets.some((s) => fs.readFileSync(f, 'utf8').includes(s)))
check(!inSite.length, `nor the built site${inSite.length ? `: ${inSite.join(', ')}` : ''}`)

console.log('leaving')
await learnOpen()
await page.click('#class-section [data-class-leave]')
await page.click('#modal button[value="ok"]')
await until(() => !window.openCodeBot.classroom.session)
check((await states()) === 'free', 'with no class session, the pack is its free mission only')
await join('Ben T.', true)
check((await states()) === 'free', "another student on this computer sees none of Ana's paid missions")
await learnOpen()
await page.click('#class-section .class-assignment:has-text("A Firia pack")')
let ben = ''
for (const end = Date.now() + 15000; Date.now() < end && ben !== 'free,paid,locked,locked'; await page.waitForTimeout(200)) ben = await states()
check(ben === 'free,paid,locked,locked', `their own: the first paid mission, the next locked until they are done with it (${ben})`)
await learnOpen()
await page.click('#class-section [data-class-leave]')
await page.click('#modal button[value="ok"]')
await until(() => !window.openCodeBot.classroom.session)
const paid = () => page.evaluate(() => new Promise((resolve) => {
  const q = indexedDB.open('opencodebot-learn')
  q.onsuccess = () => { q.result.transaction('paid').objectStore('paid').getAllKeys().onsuccess = (e) => (q.result.close(), resolve(e.target.result)) }
}))
// (They go just after the session does.)
let left = await paid()
for (const end = Date.now() + 5000; Date.now() < end && left.some((k) => k.startsWith('@class/s-ben/')); await page.waitForTimeout(100)) left = await paid()
check(!left.some((k) => k.startsWith('@class/s-ben/')) && left.some((k) => k.startsWith('@class/s-ana/')), 'leaving a shared computer takes that student\'s paid missions with them')

await browser.close()
app.close()
await fake.close()

if (problems.length) {
  console.error('\nFAILURES:')
  for (const p of problems) console.error(' -', p)
  process.exit(1)
}
console.log('\nAll good.')
