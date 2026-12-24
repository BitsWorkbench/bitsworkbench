/**
 * Mission packs, read and checked, with no browser: a good pack reads with its
 * defaults filled in, each kind of mistake is named with where it is, and a
 * pack split in two joins back into one.
 */
import { readFileSync } from 'node:fs'
import { readPack, readRest, joinRest, readMission, PackError, FORMAT, missionPalette, cardFiles } from '../src/learn/pack.js'
import { paletteWarnings as warningsWith } from '../src/learn/palette-warnings.js'
import { categoriesOf } from '../src/blocks/toolbox.js'
const paletteWarnings = (pack) => warningsWith(pack, categoriesOf)
import { renderMarkdown } from '../src/learn/markdown.js'
import { Tools, missionTools } from '../src/learn/tools.js'
import { BRAND } from '../src/brand.js'
import { offersBlocks, greyShare, codeLines, MOST_GREY } from '../src/learn/offer.js'
import { missionStandards, FRAMEWORKS } from '../src/learn/standards.js'

let failures = 0
const check = (name, condition, detail = '') => {
  if (condition) console.log(`  ok  ${name}`)
  else {
    console.log(`  FAIL ${name} ${detail}`)
    failures++
  }
}

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const svgUrl = (text) => `data:image/svg+xml;base64,${Buffer.from(text).toString('base64')}`
// A diagram as Fly with Code draws them: its words in <text>, one of which reads like an attribute.
const DIAGRAM = svgUrl('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 172" role="img" aria-label="A hue wheel"><rect x="0.5" y="0.5" width="299" height="171" rx="10" fill="#f7f8fa"/><text x="20" y="24">hue one = 120</text></svg>')

const objective = (id, more = {}) => ({
  type: 'objective',
  id,
  title: 'Lights On',
  instructions: '--Concept--\nThe **LEDs**.\n--/Concept--\n--Blocks--Drag the block.--/Blocks----Python--Type the line.--/Python--\n![The LEDs](leds.png)',
  code: 'from botcore import *\n\nleds.user(0b11110000)\n',
  solution: 'from botcore import *\n\nleds.user(0b11111111)\n',
  trek: [{ md: 'All on.', python: 'leds.user(0b11111111)\npass  # TODO: and the next\n' }],
  goals: [
    { md: 'All on', check: { has: 'leds.user(0b11111111)' } },
    { md: 'In a loop', check: { has: 'leds.user(...)', in: 'while True: ...', min: 1 } },
    { md: 'In order', check: { order: ['motors.enable(True)', 'motors.run(LEFT, ...)'] } },
    { md: 'Both', check: { all: [{ prints: '^hello' }, { any: [{ runs: true, seconds: 2 }, { pick: 'LED' }] }] } },
    { md: 'Saved', check: { event: 'file-created', name: 'lights.py' } },
    { md: 'Green', check: { any: [{ pixel: 0, color: 'GREEN' }, { pixel: 1, color: [255, 20, 147] }] } },
    { md: 'Noted', check: { comment: 'leds.user(...)' } },
  ],
  hints: ['Look at the CodeTrek.'],
  complete: '## Bright idea!',
  ...more,
})

const quiz = (id) => ({
  type: 'quiz',
  id,
  title: 'Checkpoint',
  questions: [{ id: `${id}_Q1`, q: 'How many LEDs?', answers: [{ a: 'Four' }, { a: 'Eight', correct: true }] }],
})

function journey(step) {
  const first = { id: 'J_1', say: 'Press **Run**.', point: 'run', do: { runs: true }, ...step }
  for (const k of Object.keys(first)) if (first[k] === undefined) delete first[k]
  return {
    type: 'journey',
    id: 'J',
    title: 'Hello',
    promise: 'Make it light up.',
    chapters: [{ id: 'J_C', title: 'One', code: 'from botcore import *\n', steps: [first, { id: 'J_2', say: 'Open **Lights**.', point: 'palette:lights', do: { event: 'palette', name: 'lights' }, fx: ['pulse part:^LED'] }] }],
  }
}

const good = () => ({
  format: FORMAT,
  id: 'T',
  title: 'Test pack',
  brief: 'For the tests',
  board: 'codebot',
  avatar: 'leds.png',
  assets: { 'leds.png': PNG },
  missions: [
    { id: 'T_A', title: 'A', flow: [objective('T_A_1'), quiz('T_A_Quiz'), objective('T_A_2', { board: 'codex', xp: 10 })] },
    { id: 'T_B', title: 'B', flow: [objective('T_B_1')] },
  ],
})

/** The problems a pack has, [] when it reads. */
function problemsOf(raw, read = readPack) {
  try {
    read(JSON.stringify(raw))
    return []
  } catch (err) {
    if (!(err instanceof PackError)) throw err
    return err.problems
  }
}
const has = (problems, text) => problems.some((p) => p.includes(text))

console.log('A good pack')
{
  const pack = readPack(JSON.stringify(good()))
  const [a1, , a2] = pack.missions[0].flow
  check('reads', pack.id === 'T' && pack.missions.length === 2)
  check('an objective takes the pack\'s board and 5 xp', a1.board === 'codebot' && a1.xp === 5)
  check('an objective keeps its own board and xp', a2.board === 'codex' && a2.xp === 10)
  check('a quiz gets no board', pack.missions[0].flow[1].board === undefined)
}
{
  const raw = good()
  raw.title = '{app} test pack'
  raw.missions[0].brief = 'Meet {app}'
  const o = raw.missions[0].flow[0]
  o.title = 'In {app}'
  o.trek = [{ md: '{app} lights them', python: 'print(f"{app}")\n' }]
  o.code = 'app = 1\nprint(f"{app}")\n'
  o.goals = [{ md: '{app} says hi', check: { prints: '{app}' } }]
  raw.missions[0].flow[1].questions[0].answers[0].a = 'In {app}'
  const pack = readPack(JSON.stringify(raw))
  const p = pack.missions[0].flow[0]
  const words = [pack.title, pack.missions[0].brief, p.title, p.trek[0].md, p.goals[0].md, pack.missions[0].flow[1].questions[0].answers[0].a]
  check('{app} is the product\'s name in titles, briefs, captions, goals and answers', words.every((w) => w.includes(BRAND.name) && !w.includes('{app}')), words.join(' | '))
  check('and is left as written in code and checks', p.code.includes('f"{app}"') && p.trek[0].python.includes('f"{app}"') && p.goals[0].check.prints === '{app}')
}

console.log('Mistakes, each named where it is')
const mistakes = [
  ['not JSON', 'not a pack', () => '{', true],
  ['a newer format', `needs a newer ${BRAND.name}`, (p) => ({ ...p, format: FORMAT + 1 })],
  ['a missing field', 'title: missing', (p) => ({ ...p, title: undefined })],
  ['a field not in the format', 'colour: not a field', (p) => ({ ...p, colour: 'red' })],
  ['an unknown board', 'board: should be one of', (p) => ({ ...p, board: 'microbit' })],
  ['an SVG with a script in assets', 'assets.x.svg: is an SVG with a script', (p) => ({ ...p, assets: { ...p.assets, 'x.svg': svgUrl('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>') } })],
  ['an SVG with an event handler in assets', 'assets.x.svg: is an SVG with a script', (p) => ({ ...p, assets: { ...p.assets, 'x.svg': svgUrl('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>') } })],
  ['an SVG with HTML in it', 'assets.x.svg: is an SVG with a script', (p) => ({ ...p, assets: { ...p.assets, 'x.svg': svgUrl('<svg><foreignObject><div>hi</div></foreignObject></svg>') } })],
  ['an SVG URL that holds no SVG', 'assets.x.svg: is not an SVG picture', (p) => ({ ...p, assets: { ...p.assets, 'x.svg': svgUrl('<html></html>') } })],
  ['an image of a kind the format does not take', 'should be a data: URL of a PNG, JPEG, GIF, WebP or SVG image', (p) => ({ ...p, assets: { ...p.assets, 'x.bmp': 'data:image/bmp;base64,Qk0=' } })],
  ['an image not in assets', 'no image gone.png', (p) => ({ ...p, avatar: 'gone.png' })],
  ['an id used twice', 'id T_A_1 is also at missions[0].flow[0]', (p) => (p.missions[1].flow.push(objective('T_A_1')), p)],
  ['starter code that does not parse', 'flow[0].code: Python does not parse at line 3', (p) => ((p.missions[0].flow[0].code = 'from botcore import *\n\nleds.user(\n'), p)],
  ['a pattern that does not parse', 'goals[0].check.has: Python does not parse', (p) => ((p.missions[0].flow[0].goals[0].check = { has: 'leds.user(' }), p)],
  ['two kinds in one check', 'should be one check of', (p) => ((p.missions[0].flow[0].goals[0].check = { has: 'x', prints: 'y' }), p)],
  ['a comment check on a pattern that does not parse', 'goals[0].check.comment: Python does not parse', (p) => ((p.missions[0].flow[0].goals[0].check = { comment: 'leds.user(' }), p)],
  ['a pixel check with a color no board names', 'goals[0].check.color: should be one of', (p) => ((p.missions[0].flow[0].goals[0].check = { pixel: 0, color: 'TEAL' }), p)],
  ['a pixel check for black', 'goals[0].check.color: black (off) cannot be checked', (p) => ((p.missions[0].flow[0].goals[0].check = { pixel: 0, color: 'BLACK' }), p)],
  ['a pixel no board has', 'goals[0].check.pixel: no board has a pixel past 7', (p) => ((p.missions[0].flow[0].goals[0].check = { pixel: 9, color: 'RED' }), p)],
  ['a pixel check with a color out of range', 'goals[0].check.color: should be a color name or [r, g, b]', (p) => ((p.missions[0].flow[0].goals[0].check = { pixel: 0, color: [0, 300, 0] }), p)],
  ['a field of another check kind', 'goals[0].check.seconds: not a field', (p) => ((p.missions[0].flow[0].goals[0].check = { has: 'x', seconds: 1 }), p)],
  ['a bad regular expression', 'is not a regular expression', (p) => ((p.missions[0].flow[0].goals[0].check = { prints: '(' }), p)],
  ['a regular expression that can backtrack without end', 'could take forever to match: it has a repeat inside a repeat', (p) => ((p.missions[0].flow[0].goals[0].check = { prints: '(a+)+$' }), p)],
  ['a pattern of two statements', 'a pattern is one statement', (p) => ((p.missions[0].flow[0].goals[0].check = { has: 'x = 1\ny = 2' }), p)],
  ['an unknown event', 'should be one of edited', (p) => ((p.missions[0].flow[0].goals[0].check = { event: 'clicked' }), p)],
  ['a new file with no name', 'file-created needs', (p) => ((p.missions[0].flow[0].goals[0].check = { event: 'file-created' }), p)],
  ['max under min', 'max is less than min', (p) => ((p.missions[0].flow[0].goals[0].check = { has: 'x', min: 3, max: 1 }), p)],
  ['a quiz with no right answer', 'answers: none is correct', (p) => ((p.missions[0].flow[1].questions[0].answers[1].correct = false), p)],
  ['an unknown section', 'no section --Shout--', (p) => ((p.missions[0].overview = '--Shout--hi--/Shout--'), p)],
  ['a section left open', '--Peek-- is not closed', (p) => ((p.missions[0].overview = '--Peek--hi'), p)],
  ['sections crossed', '--/Blocks-- closes --Python--', (p) => ((p.missions[0].overview = '--Blocks----Python--x--/Blocks----/Python--'), p)],
  ['a new file with no title', 'write a new file as', (p) => ((p.missions[0].overview = '--File--'), p)],
  ['four hints', 'three at most', (p) => ((p.missions[0].flow[0].hints = ['a', 'b', 'c', 'd']), p)],
  ['an unknown step', 'flow[0].type: should be objective, quiz or journey', (p) => ((p.missions[0].flow[0].type = 'video'), p)],
  ['a journey step pointing nowhere', 'should start with one of run', (p) => (p.missions[0].flow.push(journey({ point: 'banana' })), p)],
  ['a journey step with a bad pattern', 'steps[0].point', (p) => (p.missions[0].flow.push(journey({ point: 'block:display.show(' })), p)],
  ['a journey step with an unknown effect', 'should start with one of ghost', (p) => (p.missions[0].flow.push(journey({ fx: ['sparkle'] })), p)],
  ['a journey question with no right answer', 'answers: none is correct', (p) => (p.missions[0].flow.push(journey({ say: undefined, do: undefined, ask: 'Which?', answers: [{ a: 'x' }, { a: 'y' }] })), p)],
]
// A field named as something every object inherits is no field of the format either.
for (const name of ['constructor', 'toString', 'hasOwnProperty', '__proto__']) {
  const text = JSON.stringify(good()).replace('"title":"Test pack"', `"title":"Test pack","${name}":1`).replace('"title":"A"', `"title":"A","${name}":1`)
  let problems
  try {
    readPack(text)
    problems = []
  } catch (err) {
    problems = err instanceof PackError ? err.problems : [`threw ${err.message}`]
  }
  check(`a field named ${name} is not a field of the format, on the pack or a mission`, problems.includes(`${name}: not a field of the format`) && problems.includes(`missions[0].${name}: not a field of the format`), JSON.stringify(problems))
}
// A journey (docs/mission-packs.md, "Journeys") reads, with its defaults.
{
  const raw = good()
  raw.missions[0].flow.push(journey({}))
  const pack = readPack(JSON.stringify(raw))
  const j = pack.missions[0].flow.at(-1)
  check('a journey reads, with its xp and board filled in', j.type === 'journey' && j.xp === 5 && j.board === raw.board && j.chapters[0].steps.length === 2)
}
// A step's place in Python (pyTo) when it is not the one `to` names: `end` is under the program's last line.
{
  const raw = good()
  raw.missions[0].flow.push(journey({ to: 'after:time.sleep(...)', pyTo: 'end', fx: ['ghost'] }))
  check('a step with pyTo: end reads', problemsOf(raw).length === 0, JSON.stringify(problemsOf(raw)))
  const bad = good()
  bad.missions[0].flow.push(journey({ pyTo: 'banana' }))
  check('a pyTo that is no place is a problem', problemsOf(bad).some((p) => /pyTo/.test(p)), JSON.stringify(problemsOf(bad)))
}
// field:2:pattern points at a block's second value (an LED's brightness), from format 3.
{
  const at = (place, format = FORMAT) => {
    const raw = { ...good(), format }
    raw.missions[0].flow.push(journey({ point: place }))
    return problemsOf(raw)
  }
  check('field:2: reads in a format 3 pack', at('field:2:pixels.set(...)').length === 0, JSON.stringify(at('field:2:pixels.set(...)')))
  check('field: with no count still reads in format 1', at('field:pixels.set(...)', 1).length === 0, JSON.stringify(at('field:pixels.set(...)', 1)))
  check('field:2: in a format 2 pack is told it needs format 3', has(at('field:2:pixels.set(...)', 2), 'field:2: needs format 3 or later (the pack says 2)'), JSON.stringify(at('field:2:pixels.set(...)', 2)))
  check('field:0: is a problem: values count from 1', has(at('field:0:pixels.set(...)'), 'field: counts its values from 1'), JSON.stringify(at('field:0:pixels.set(...)')))
  check('block:2: and after:2: read in a format 3 pack', at('block:2:pixels.set(...)').length === 0 && at('after:2:pixels.set(...)').length === 0, JSON.stringify([at('block:2:pixels.set(...)'), at('after:2:pixels.set(...)')]))
  check('block:0: is a problem: matches count from 1', has(at('block:0:pixels.set(...)'), 'block: counts its matches from 1'), JSON.stringify(at('block:0:pixels.set(...)')))
  check('field:2: still needs a pattern after it', has(at('field:2:'), 'field needs what it names'), JSON.stringify(at('field:2:')))
  check('and its pattern is checked', has(at('field:2:pixels.set('), 'steps[0].point'), JSON.stringify(at('field:2:pixels.set(')))
}

// `started`: an event a step can wait on, met while the program runs.
{
  const raw = good()
  raw.missions[0].flow.push(journey({ do: { event: 'started' } }))
  check('a step can wait for the program to start', problemsOf(raw).length === 0, JSON.stringify(problemsOf(raw)))
  const bad = good()
  bad.missions[0].flow.push(journey({ do: { event: 'started', name: 'x' } }))
  check('started takes no name', has(problemsOf(bad), 'started takes no name'), JSON.stringify(problemsOf(bad)))
}
for (const [label, expected, change, rawText] of mistakes) {
  let problems
  if (rawText) {
    try {
      readPack(change())
      problems = []
    } catch (err) {
      problems = err.problems ?? []
    }
  } else problems = problemsOf(change(good()))
  check(label, has(problems, expected), JSON.stringify(problems))
}
{
  const p = good()
  p.title = undefined
  p.board = 'microbit'
  p.missions[0].flow[0].code = 'if'
  check('every problem is named, not just the first', problemsOf(p).length === 3, JSON.stringify(problemsOf(p)))
  check('a new file named in Markdown reads', problemsOf({ ...good(), overview: 'Now --File title={my-lights.py}/-- please' }).length === 0)
}

console.log('A pack in two files')
{
  const whole = good()
  const sampler = { ...whole, missions: [whole.missions[0]] }
  const rest = { format: FORMAT, id: 'T', continues: 'T_A', missions: [whole.missions[1]] }
  const joined = joinRest(readPack(JSON.stringify(sampler)), readRest(JSON.stringify(rest)))
  check('joins into the whole pack', JSON.stringify(joined) === JSON.stringify(readPack(JSON.stringify(whole))))
  check('the rest\'s objectives take the pack\'s board', joined.missions[1].flow[0].board === 'codebot')

  const tryJoin = (s, r) => {
    try {
      joinRest(readPack(JSON.stringify(s)), readRest(JSON.stringify(r)))
      return []
    } catch (err) {
      return err.problems
    }
  }
  check('a rest of another pack is refused', has(tryJoin(sampler, { ...rest, id: 'U' }), 'the rest is of pack U'))
  check('a rest after another mission is refused', has(tryJoin(sampler, { ...rest, continues: 'T_Z' }), 'this pack ends with T_A'))
  check('an id in both parts is refused', has(tryJoin(sampler, { ...rest, missions: [{ ...whole.missions[1], id: 'T_A' }] }), 'id T_A is also at missions[0]'))
  const lost = { ...rest, missions: [{ ...whole.missions[1], flow: [objective('T_B_1', { instructions: '![gone](nope.png)' })] }] }
  check('the rest\'s images are checked against the pack\'s', has(tryJoin(sampler, lost), 'no image nope.png'))
  check('a rest has only its own fields', has(problemsOf({ ...rest, title: 'More' }, readRest), 'title: not a field'))
  const GIF = 'data:image/gif;base64,R0lGODlhAQABAAAAACw='
  const own = { ...rest, assets: { 'motor.gif': GIF }, missions: [{ ...whole.missions[1], flow: [objective('T_B_1', { instructions: '![a motor](motor.gif) ![the LEDs](leds.png)' })] }] }
  const withOwn = tryJoin(sampler, own)
  check('a rest brings its own images, and uses the pack\'s', withOwn.length === 0, withOwn.join('; '))
  const both = joinRest(readPack(JSON.stringify(sampler)), readRest(JSON.stringify(own)))
  check('joined, the pack has both parts\' images', both.assets['motor.gif'] === GIF && both.assets['leds.png'] === PNG)
  check('a rest\'s images are checked', has(problemsOf({ ...rest, assets: { 'x.svg': 'data:image/svg+xml;base64,AA==' } }, readRest), 'assets'))
}
{
  const p = good()
  p.assets['hue.svg'] = DIAGRAM
  p.missions[0].flow[0].instructions += '\n![A hue wheel](hue.svg)'
  check('an SVG diagram reads as a picture', problemsOf(p).length === 0, JSON.stringify(problemsOf(p)))
  const html = renderMarkdown('![A hue wheel](hue.svg)', { mode: 'blocks', assets: { 'hue.svg': DIAGRAM } })
  const started = Date.now()
  problemsOf({ ...good(), assets: { 'x.svg': svgUrl('<svg>' + '<'.repeat(100000)) } })
  check('a hostile SVG of many < is checked at once, not over seconds', Date.now() - started < 500, `${Date.now() - started} ms`)
  check('and is shown as an image, never as the SVG itself', html === `<p><img src="${DIAGRAM}" alt="A hue wheel"></p>\n`, html)
}

console.log('The packs that come with the app')
{
  const dir = new URL('../public/learn/packs/', import.meta.url)
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8'))
  check('the list names at least one pack', Array.isArray(index) && index.length > 0)
  for (const entry of index) {
    let pack = null
    try {
      pack = readPack(readFileSync(new URL(entry.file, dir), 'utf8'))
    } catch (err) {
      check(`${entry.file} reads`, false, (err.problems || [err.message]).slice(0, 5).join('; '))
      continue
    }
    check(`${entry.file} reads, and is the pack the list says`, pack.id === entry.id && pack.title === entry.title && pack.brief === entry.brief && pack.board === entry.board)
    check(`${entry.file} says its licence`, /CC BY-NC 4\.0/.test(pack.licence || ''))
    const answered = pack.missions.flatMap((m) => m.flow.filter((o) => 'solution' in o).map((o) => o.id))
    check(`${entry.file} carries no answer key (solution)`, answered.length === 0, answered.slice(0, 5).join(', '))
    // A CodeBot program runs again whenever the robot is switched on or plugged in (it is
    // saved as main.py), so a starter program that drives waits for a button press first.
    // The starter program and the CodeTrek's, comments left out: a `while not` wait before the first move.
    const drivesBeforeWaiting = (python) => {
      const code = python.replace(/#.*$/gm, '')
      const moves = code.search(/motors\.(enable\(True\)|run\()/)
      return moves >= 0 && !/while\s+not\s+buttons\.(was|is)_pressed\(/.test(code.slice(0, moves))
    }
    const drivesAtOnce = pack.missions.flatMap((m) => m.flow.flatMap((o) => [
      ...(drivesBeforeWaiting(o.code || '') ? [o.id] : []),
      ...(drivesBeforeWaiting((o.trek || []).map((t) => t.python || '').join('\n')) ? [`${o.id} (CodeTrek)`] : []),
    ]))
    check(`${entry.file}'s starter programs that drive wait for a button first`, drivesAtOnce.length === 0, drivesAtOnce.join(', '))
    check(`${entry.file} is named in the folder's LICENSE`, readFileSync(new URL('LICENSE', dir), 'utf8').includes(entry.file))
    const own = pack.assets?.[pack.avatar]?.split(',')[1]
    let copied = null
    try {
      copied = readFileSync(new URL(entry.avatar, dir)).toString('base64')
    } catch {
      // no file
    }
    check(`${entry.file}'s picture in Learn (${entry.avatar}) is the pack's own avatar`, !!own && copied === own)
  }
}

console.log('A pack\'s Markdown, as HTML')
{
  const assets = { 'leds.png': PNG }
  const html = (text, mode = 'blocks') => renderMarkdown(text, { mode, assets, label: (name, title) => (title ? `${name}:${title}` : name) })
  check('Markdown renders', html('**bold** and `code`') === '<p><strong>bold</strong> and <code class="md-code">code</code></p>\n')
  const both = 'Now --Blocks--drag the block--/Blocks----Python--type the line--/Python-- please.'
  check('blocks mode keeps the Blocks text, inline', html(both) === '<p>Now drag the block please.</p>\n', html(both))
  check('Python mode keeps the Python text', html(both, 'python') === '<p>Now type the line please.</p>\n', html(both, 'python'))
  const named = html('{app} saves your work --Caution--in {app}--/Caution--')
  check('{app} is the product\'s name, in sections too', !named.includes('{app}') && named.split(BRAND.name).length === 3, named)
  const raw = html('<script>alert(1)</script> <img src=x onerror=alert(1)> <b>hi</b>')
  check('HTML in a pack is shown as text, never run', !/<script|<img|<b>/.test(raw) && raw.includes('&lt;script&gt;'), raw)
  const links = html('[web](https://firialabs.com) [bad](javascript:alert(1)) [data](data:text/html,hi)')
  check('a web link opens in a new tab', links.includes('<a href="https://firialabs.com" target="_blank" rel="noopener noreferrer">web</a>'), links)
  check('no javascript: or data: link', !/href="(javascript|data):/i.test(links), links)
  check('an image is the pack\'s own', html('![The LEDs](leds.png)') === `<p><img src="${PNG}" alt="The LEDs"></p>\n`, html('![The LEDs](leds.png)'))
  check('an image from anywhere else is left out', !html('![x](https://example.com/x.png) ![y](nope.png)').includes('<img'))
  const panel = html('Before\n\n--Concept--\nThe **LEDs**.\n--/Concept--\n\nAfter')
  check('a section is a labelled panel', /<p>Before<\/p>\n<div class="lsec lsec-concept"><p class="lsec-label">Concept<\/p><p>The <strong>LEDs<\/strong>.<\/p>\n<\/div><p>After<\/p>/.test(panel), panel)
  check('a Peek section is folded', html('--Peek--hidden--/Peek--').startsWith('<details class="lsec lsec-peek"><summary>Peek</summary>'))
  check('a new file names the file', html('--File title={blink.py}/--').includes('File:blink.py'))
  check('sections inside sections', /lsec-concept.*lsec-caution.*inner/s.test(html('--Concept--a--Caution--inner--/Caution--b--/Concept--')))
}

console.log('Taught in blocks')
{
  // A stand-in for the app's Python to blocks: a line with "grey" in it has no block.
  const asked = []
  const convert = (python, board) => {
    asked.push({ python, board })
    if (python.includes('syntax error')) return { ok: false, line: 1 }
    return { ok: true, pythonLines: python.split('\n').flatMap((l, i) => (l.includes('grey') ? [i + 1] : [])) }
  }
  const lines = (n, grey) => ['from botcore import *', '# a comment', '', ...Array.from({ length: n }, (_, i) => (i < grey ? `grey(${i})` : `leds.user(${i})`))].join('\n')
  check('blank lines, comments and imports do not count', codeLines(lines(4, 0)).join() === '4,5,6,7', codeLines(lines(4, 0)).join())
  check('a quarter grey is still blocks', offersBlocks({ solution: lines(4, 1) }, 'codebot', convert) === true)
  check('over a quarter grey is Python', offersBlocks({ solution: lines(4, 2) }, 'codebot', convert) === false)
  check('the board is the one given', asked.at(-1).board === 'codebot')
  check('greyShare is the share of counted lines', greyShare(lines(4, 1), (p) => convert(p)) === 0.25)
  check('the solution is judged first', offersBlocks({ solution: lines(4, 0), code: lines(4, 4) }, 'codex', convert) === true)
  check('then the starting code', offersBlocks({ code: lines(4, 4), trek: [{ md: '', python: 'leds.user(1)\n' }] }, 'codex', convert) === false)
  check('then the CodeTrek', offersBlocks({ trek: [{ md: '', python: 'grey()\n' }, { md: '', python: 'leds.user(1)\n' }] }, 'codex', convert) === false)
  check('no code at all: blocks', offersBlocks({}, 'codex', convert) === true)
  check('code that does not parse: Python', offersBlocks({ solution: 'syntax error' }, 'codex', convert) === false)
  check('the pack says blocks: blocks', offersBlocks({ solution: lines(4, 4), blocks: true }, 'codex', convert) === true)
  check('the pack says no blocks: Python', offersBlocks({ solution: lines(4, 0), blocks: false }, 'codex', convert) === false)
  check('MOST_GREY is a quarter', MOST_GREY === 0.25)
}

console.log('A palette: libraries, drawers, only')
{
  const raw = good()
  raw.palette = { libraries: ['random'] }
  raw.missions[0].palette = { libraries: ['random'], more: ['random', 'lights'] }
  raw.missions[0].flow[0].palette = { only: ['lights', 'random'] }
  raw.missions[1].flow[0].palette = { libraries: ['stars'], only: null }
  check('a pack, a mission and an objective may each have a palette', problemsOf(raw).length === 0, JSON.stringify(problemsOf(raw)))
  const pack = readPack(JSON.stringify(raw))
  const [a, b] = pack.missions
  check('the step\'s palette adds to its mission\'s and its pack\'s', JSON.stringify(missionPalette(pack, a, a.flow[0])) === '{"libraries":["random"],"more":["random","lights"],"only":["lights","random"]}', JSON.stringify(missionPalette(pack, a, a.flow[0])))
  check('a step with none has its mission\'s', JSON.stringify(missionPalette(pack, a, a.flow[2])) === '{"libraries":["random"],"more":["random","lights"],"only":null}')
  check('only: null undoes an only given above it', missionPalette(pack, b, b.flow[0]).only === null)
  check('no palette anywhere is null: the default', missionPalette(good(), good().missions[0], null) === null)
  const warnings = paletteWarnings(pack)
  check('a library the board does not have is a warning, with where it is', warnings.some((w) => w.startsWith('missions[1].flow[0].palette.libraries[0]: no library stars on codebot')), JSON.stringify(warnings))
  check('a "more" drawer the board does not have is a warning (Lights has none)', warnings.some((w) => w.startsWith('missions[0].palette.more[1]: no "more" drawer lights on codebot')), JSON.stringify(warnings))
  check('and nothing else here is', warnings.length === 2, JSON.stringify(warnings))
  const on = (palette, board = 'codebot') => paletteWarnings(readPack(JSON.stringify({ ...good(), board, palette })))
  check('a library, a drawer and categories the board has are no warning', !on({ libraries: ['random'], more: ['random'], only: ['lights', 'random', 'variables'] }).length, JSON.stringify(on({ libraries: ['random'], more: ['random'], only: ['lights', 'random', 'variables'] })))
  check('an `only` category the board does not have is a warning (CodeBot has no Screen)', on({ only: ['screen'] }).some((w) => w.startsWith('pack.palette.only[0]: no category screen on codebot')), JSON.stringify(on({ only: ['screen'] })))
  check('the same category on a board that has it is none', !on({ only: ['screen'] }, 'codex').length)
}
{
  const old = { ...good(), format: 1 }
  check('format 8 is this build\'s', FORMAT === 8)
  check('an SVG picture needs format 3: a pack that says 2 is told so', has(problemsOf({ ...good(), format: 2, assets: { ...good().assets, 'hue.svg': DIAGRAM } }), 'assets.hue.svg: an SVG picture needs format 3 or later (the pack says 2)'))
  check('a format 2 pack of PNGs still reads', problemsOf({ ...good(), format: 2 }).length === 0)
  check('a format 1 pack with no palette still reads', problemsOf(old).length === 0, JSON.stringify(problemsOf(old)))
  check('a palette needs format 2: a pack that says 1 is told so', has(problemsOf({ ...old, palette: { libraries: ['random'] } }), 'palette: needs format 2 or later (the pack says 1)'))
  const objective1 = { ...old, missions: [{ ...old.missions[0], flow: [{ ...old.missions[0].flow[0], palette: { libraries: ['random'] } }] }] }
  check('wherever it is', has(problemsOf(objective1), 'flow[0].palette: needs format 2'))
}
{
  // Standards (format 8): what a piece of work teaches, by a framework's codes.
  const tag = (lo, more = {}) => ({ framework: 'AP-CSP-2027', lo, skills: ['2.A'], fit: 'direct', ...more })
  const tagged = (format = FORMAT) => {
    const raw = { ...good(), format }
    raw.standards = [tag('1.5.B', { fit: 'partial' })]
    const [m] = raw.missions
    m.standards = [tag('2.1.A', { fit: 'lab' })]
    m.flow[0].standards = [tag('1.6.A', { ek: ['1.6.A.1', '1.6.A.7'], skills: ['2.A', '3.E'] }), tag('4.7.A', { fit: 'partial' })]
    m.flow[1].standards = [tag('1.6.A', { fit: 'lab' })]
    m.flow[1].questions[0].standards = [tag('4.7.A')]
    m.flow[2].standards = [tag('1.7.B', { fit: 'lab' }), tag('1.6.A', { fit: 'partial' })]
    raw.missions[1].flow = [journey(), objective('T_B_1')]
    raw.missions[1].flow[0].standards = [tag('2.4.B')]
    return raw
  }
  const bad = (change) => {
    const raw = tagged()
    change(raw.missions[0].flow[0].standards[0])
    return problemsOf(raw)
  }
  check('a pack tagged on itself, a mission, objectives, a quiz, a question and a journey reads', problemsOf(tagged()).length === 0, JSON.stringify(problemsOf(tagged())))
  const pack = readPack(JSON.stringify(tagged()))
  check('and keeps its tags as written', pack.missions[0].flow[0].standards[0].ek.join() === '1.6.A.1,1.6.A.7' && pack.standards[0].lo === '1.5.B')
  check('the framework has 62 learning objectives, 395 essential knowledge statements and 22 skills',
    Object.keys(FRAMEWORKS['AP-CSP-2027'].objectives).length === 62 && Object.values(FRAMEWORKS['AP-CSP-2027'].objectives).reduce((a, b) => a + b, 0) === 395 && FRAMEWORKS['AP-CSP-2027'].skills.length === 22)
  check('a learning objective the framework does not have is named', has(bad((t) => (t.lo = '4.8.A')), 'missions[0].flow[0].standards[0].lo: 4.8.A is not a learning objective of AP-CSP-2027'))
  check('essential knowledge of another learning objective is named', has(bad((t) => (t.lo = '4.7.A', t.ek = ['4.5.A.3'])), 'missions[0].flow[0].standards[0].ek[0]: 4.5.A.3 is not essential knowledge of 4.7.A'))
  check('and so is a statement past its objective\'s last', has(bad((t) => (t.ek = ['1.6.A.8'])), 'standards[0].ek[0]: 1.6.A.8 is not essential knowledge of 1.6.A'))
  check('a skill the framework does not have is named', has(bad((t) => (t.skills = ['6.A'])), 'missions[0].flow[0].standards[0].skills[0]: 6.A is not a skill of AP-CSP-2027'))
  check('a fit outside the three is named', has(bad((t) => (t.fit = 'strong')), 'missions[0].flow[0].standards[0].fit: should be one of direct, partial, lab'))
  check('an unknown framework is named', has(bad((t) => (t.framework = 'CSTA-2017')), 'missions[0].flow[0].standards[0].framework: should be one of AP-CSP-2027'))
  for (const name of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) {
    let problems
    try {
      problems = bad((t) => (t.framework = name))
    } catch (e) {
      problems = [`threw ${e.message}`]
    }
    check(`a framework named ${name} is no framework, and named as one would be`, has(problems, 'missions[0].flow[0].standards[0].framework: should be one of AP-CSP-2027'), JSON.stringify(problems))
  }
  {
    const raw = tagged()
    const tags = raw.missions[0].flow[0].standards
    tags.push({ ...tags[0], fit: 'lab' })
    check('a learning objective tagged twice in one place is named', has(problemsOf(raw), 'missions[0].flow[0].standards[2].lo: 1.6.A is tagged twice: one tag per learning objective'), JSON.stringify(problemsOf(raw)))
  }
  {
    // Whatever a field holds, the checker names the problem: it never throws past it.
    const odd = [null, undefined, 7, true, [], ['1.6.A'], {}, { toString: 1 }, { toString: 1, valueOf: 1 }, 'constructor', '__proto__', '']
    const thrown = []
    for (const field of ['framework', 'lo', 'ek', 'skills', 'fit']) {
      for (const value of odd) {
        for (const ek of [undefined, ['null.1'], ['undefined.1'], ['7.1'], ['constructor.1'], ['x']]) {
          try {
            bad((t) => {
              if (ek) t.ek = ek
              if (value === undefined) delete t[field]
              else t[field] = value
            })
          } catch (e) {
            thrown.push(`${field}=${JSON.stringify(value)} ek=${JSON.stringify(ek)}: ${e.message}`)
          }
        }
      }
    }
    check('an odd value in any field of a tag is named as a problem, never thrown past the checker', thrown.length === 0, thrown.slice(0, 3).join('; '))
  }
  check('a code listed twice in a tag is named', has(bad((t) => (t.ek = ['1.6.A.1', '1.6.A.1'])), 'standards[0].ek[1]: 1.6.A.1 is listed twice'))
  check('a misspelt field in a tag is named', has(bad((t) => (t.skill = ['2.A'])), 'standards[0].skill: not a field of the format'))
  check('a tag without its learning objective is named', has(bad((t) => delete t.lo), 'standards[0].lo: missing'))
  check('standards need format 8: a pack that says 7 is told so', has(problemsOf(tagged(7)), 'missions[0].flow[0].standards: needs format 8 or later (the pack says 7)'))
  check('a format 7 pack with no tags still reads', problemsOf({ ...good(), format: 7 }).length === 0)
  const paid = JSON.stringify({ format: FORMAT, id: 'T', mission: { ...tagged().missions[0], flow: [{ ...tagged().missions[0].flow[0], goals: [{ md: 'On', check: { server: 0 } }] }] } })
  check('a paid mission\'s file carries tags under the same checks', readMission(paid).mission.flow[0].standards.length === 2)
  const covered = missionStandards(pack.missions[0])
  const fitOf = (lo) => covered.find((c) => c.lo === lo)?.fit
  check('a mission covers every learning objective its work and itself are tagged with, once each',
    covered.map((c) => c.lo).sort().join() === '1.6.A,1.7.B,2.1.A,4.7.A', JSON.stringify(covered))
  check('each with the strongest fit any of them has', fitOf('1.6.A') === 'direct' && fitOf('4.7.A') === 'direct' && fitOf('1.7.B') === 'lab', JSON.stringify(covered))
  check('a journey\'s tags count toward its mission', missionStandards(pack.missions[1]).map((c) => c.lo).join() === '2.4.B')
}
{
  // An SD card in a CodeAIR's slot (format 5): a mission can start with none.
  const withSd = (sd, format = FORMAT) => {
    const raw = { ...good(), format, board: 'codeair' }
    raw.missions[0].flow[0].sim = { sd }
    return raw
  }
  check('a mission\'s sim.sd reads', problemsOf(withSd(false)).length === 0, JSON.stringify(problemsOf(withSd(false))))
  check('it is read as given', readPack(JSON.stringify(withSd(false))).missions[0].flow[0].sim?.sd === false)
  check('sim.sd needs format 5: a pack that says 4 is told so', has(problemsOf(withSd(false, 4)), 'flow[0].sim.sd: needs format 5 or later (the pack says 4)'), JSON.stringify(problemsOf(withSd(false, 4))))
  check('it is true or false, or the files it puts on the card', has(problemsOf(withSd('no')), 'flow[0].sim.sd: should be true, false or { "files": { path: asset } }'))
}
{
  // Files a mission puts on the SD card (format 7), carried in the pack's assets.
  const MODEL = 'data:application/octet-stream;base64,' + Buffer.from([0x1c, 0, 0, 0, 0x54, 0x46, 0x4c, 0x33]).toString('base64')
  const withFiles = (files, { format = FORMAT, assets = { 'firia.tflite': MODEL } } = {}) => {
    const raw = { ...good(), format, board: 'codeair', assets: { ...good().assets, ...assets } }
    raw.missions[0].flow[0].sim = { sd: { files } }
    return raw
  }
  const ok = withFiles({ 'firia.tflite': 'firia.tflite', 'models/also.tflite': 'firia.tflite' })
  check('a mission\'s files for the SD card read', problemsOf(ok).length === 0, JSON.stringify(problemsOf(ok)))
  const read = readPack(JSON.stringify(ok))
  const files = cardFiles(read.missions[0].flow[0].sim, read.assets)
  check('they come as their bytes, by their paths on the card', JSON.stringify(Object.keys(files)) === '["firia.tflite","models/also.tflite"]' && files['firia.tflite'] instanceof Uint8Array && Buffer.from(files['firia.tflite']).toString('hex') === '1c00000054464c33')
  check('a mission with no files puts none', cardFiles({ sd: false }, read.assets) === null && cardFiles(null, read.assets) === null && cardFiles({ room: 'gym' }, read.assets) === null)
  check('files on the card need format 7: a pack that says 6 is told so', has(problemsOf(withFiles({ 'firia.tflite': 'firia.tflite' }, { format: 6 })), 'flow[0].sim.sd: files on the card need format 7 or later (the pack says 6)'))
  check('and so does a file in assets that is not a picture', has(problemsOf(withFiles({ 'firia.tflite': 'firia.tflite' }, { format: 6 })), 'assets.firia.tflite: a file that is not a picture needs format 7 or later (the pack says 6)'))
  check('a file named must be in assets', has(problemsOf(withFiles({ 'firia.tflite': 'nothere.tflite' })), 'flow[0].sim.sd.files.firia.tflite: no file nothere.tflite in assets'))
  for (const bad of ['/firia.tflite', '../firia.tflite', 'a/../b.tflite', 'a//b', 'models/', 'two words.tflite', ''])
    check(`a path on the card is a path: ${JSON.stringify(bad)} is not`, has(problemsOf(withFiles({ [bad]: 'firia.tflite' })), 'should be a path on the card'))
  check('at least one file', has(problemsOf(withFiles({})), 'should name at least one file'))
  check('a file is not also a folder of another', has(problemsOf(withFiles({ models: 'firia.tflite', 'models/m.tflite': 'firia.tflite' })), 'flow[0].sim.sd.files.models/m.tflite: is in models, which is a file'))
  check('sd as an object has only files', has(problemsOf((() => { const r = withFiles({ 'a.bin': 'firia.tflite' }); r.missions[0].flow[0].sim.sd.extra = 1; return r })()), 'flow[0].sim.sd.extra'))
  check('a file is not a picture: Markdown cannot show one', has(problemsOf((() => { const r = withFiles({ 'a.bin': 'firia.tflite' }); r.missions[0].flow[0].instructions = '![a model](firia.tflite)'; return r })()), 'firia.tflite in assets is a file, not a picture'))
  check('an asset is a picture or a file, nothing else', has(problemsOf(withFiles({ 'a.bin': 'firia.tflite' }, { assets: { 'firia.tflite': 'data:text/html;base64,PGI+' } })), 'should be a data: URL of a PNG, JPEG, GIF, WebP or SVG image, or of a file'))
  // a paid mission's file carries its own model
  const paid = JSON.stringify({ format: FORMAT, id: 'P', mission: { ...withFiles({ 'firia.tflite': 'firia.tflite' }).missions[0] }, assets: { 'firia.tflite': MODEL } })
  let paidProblems = []
  try { readMission(paid, []) } catch (e) { paidProblems = e instanceof PackError ? e.problems : [e.message] }
  check('a paid mission\'s file may carry the file it puts on the card', !paidProblems.some((p) => /sim\.sd|firia\.tflite/.test(p)), JSON.stringify(paidProblems))
}
{
  // A chapter's camera (format 4): the simulator's view as the chapter begins.
  const withCamera = (camera, format = FORMAT) => {
    const j = journey({})
    j.chapters[0].camera = camera
    return { ...good(), format, missions: [{ id: 'T_A', title: 'A', flow: [j] }] }
  }
  check('a chapter\'s camera reads', problemsOf(withCamera({ mode: 'chase', turn: 180, height: 0.2 })).length === 0, JSON.stringify(problemsOf(withCamera({ mode: 'chase', turn: 180, height: 0.2 }))))
  check('it is read as given', readPack(JSON.stringify(withCamera({ mode: 'chase', turn: 180 }))).missions[0].flow[0].chapters[0].camera?.turn === 180)
  check('a chapter\'s camera needs format 4: a pack that says 3 is told so', has(problemsOf(withCamera({ mode: 'chase' }, 3)), 'chapters[0].camera: needs format 4 or later (the pack says 3)'))
  check('its mode is a camera mode', problemsOf(withCamera({ mode: 'sideways' })).some((p) => p.includes('chapters[0].camera.mode')))
  check('its turn is degrees', has(problemsOf(withCamera({ mode: 'chase', turn: 720 })), 'should be degrees'))
  check('a journey\'s sim camera reads as before', problemsOf({ ...good(), missions: [{ id: 'T_A', title: 'A', flow: [{ ...journey({}), sim: { room: 'gym', camera: { mode: 'chase', turn: 155 } } }] }] }).length === 0)
}
{
  // A demo of the app's own (format 6), placed in an objective's instructions by name.
  const withDemo = (marker, format = FORMAT, field = 'instructions') => {
    const raw = { ...good(), format }
    raw.missions[0].flow[0][field] = `Try it.\n\n${marker}\n`
    return raw
  }
  check('a demo in the instructions reads', problemsOf(withDemo('--Demo name={threshold}/--')).length === 0, JSON.stringify(problemsOf(withDemo('--Demo name={threshold}/--'))))
  check('a demo needs format 6: a pack that says 5 is told so', has(problemsOf(withDemo('--Demo name={threshold}/--', 5)), 'a demo needs format 6 or later (the pack says 5)'))
  check('a demo the app does not have is named', has(problemsOf(withDemo('--Demo name={wobble}/--')), 'no demo wobble (there are threshold)'))
  check('it is written --Demo name={...}/--', has(problemsOf(withDemo('--Demo--')), 'place a demo as --Demo name={threshold}/--'))
  check('it goes only in instructions', has(problemsOf(withDemo('--Demo name={threshold}/--', FORMAT, 'complete')), 'a --Demo-- goes in an objective\'s instructions'))
  const html = renderMarkdown('Look.\n\n--Demo name={threshold}/--\n\nThen code it.', { mode: 'python' })
  check('it renders as the app\'s demo, with no code from the pack', html.includes('<div class="pack-demo" data-demo="threshold"></div>') && !html.includes('Demo name'), html)
  const unknown = renderMarkdown('--Demo name={x"><script>/--', { mode: 'python' })
  check('a name the app does not have renders as nothing', !/pack-demo|lsec-demo|<script>/.test(unknown), unknown)
  // Jill's review: `from codex import *` in a mono font alone was hard to tell as code. It is a chip of its own.
  const inline = renderMarkdown('come with `from codex import *` and `<b>`', { mode: 'blocks' })
  check('`code` in a pack\'s words is drawn as code, escaped', inline.includes('<code class="md-code">from codex import *</code>') && inline.includes('<code class="md-code">&lt;b&gt;</code>'), inline)
  // Jill's review: 📄+ in the words read as text. A button named in bold, starting with its symbol, looks like one.
  const ui = (text) => renderMarkdown(text, { mode: 'blocks' })
  check('**📄+** and **▶ Run** are drawn as buttons', ui('Click **📄+**, then **▶ Run**.').match(/<strong class="md-ui">/g)?.length === 2, ui('Click **📄+**, then **▶ Run**.'))
  check('bold words, numbers and quotes stay bold', !/md-ui/.test(ui('**Tool acquired!** **-0.2** **"sweep"** **100** **¡Hola!** **¿Listo?**')), ui('**Tool acquired!** **-0.2** **"sweep"** **100** **¡Hola!** **¿Listo?**'))
  const inBrief = { ...good(), format: FORMAT }
  inBrief.missions[0].brief = '--Demo name={threshold}/--'
  check('nor in a mission\'s brief, which shows as Markdown', has(problemsOf(inBrief), 'a --Demo-- goes in an objective\'s instructions'))
}
{
  const bad = (palette) => problemsOf({ ...good(), palette })
  check('a palette is an object', has(bad(['random']), 'palette: should be an object'))
  check('its libraries are a list of names', has(bad({ libraries: 'random' }), 'palette.libraries: should be a list'))
  check('a name is text', has(bad({ libraries: [3] }), 'palette.libraries[0]: should be text'))
  check('only names at least one category', has(bad({ only: [] }), 'palette.only: should have at least 1'))
  check('a misspelt field is caught', has(bad({ library: ['random'] }), 'palette.library: not a field'))
}

console.log('A toolbox')
{
  const tool = (id, more = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), kind: 'board', board: 'codex', md: 'About ' + id + '.', ...more })
  const raw = { ...good(), format: FORMAT, toolbox: [tool('display', { matches: ['screen'], md: 'Uses ==pixels==.' }), tool('pixels'), tool('comments', { kind: 'python', board: undefined })] }
  raw.toolbox[2] = { id: 'comments', name: 'Comments', kind: 'python', md: 'A # note.' }
  raw.missions[0].overview = 'Meet the ==screen==.'
  check('a pack with a toolbox reads', problemsOf(raw).length === 0, JSON.stringify(problemsOf(raw)))
  const pack = readPack(JSON.stringify(raw))
  const tools = new Tools(pack.toolbox)
  check('a tool answers to its name, its id and its matches, in any case and as a plural', tools.find('Display')?.id === 'display' && tools.find('screens')?.id === 'display' && tools.find('PIXELS')?.id === 'pixels' && tools.find('nothing') === null)
  check("a mission's tools are those its words link, and those they link", JSON.stringify(missionTools(tools, pack.missions[0]).map((t) => t.id).sort()) === '["display","pixels"]', JSON.stringify(missionTools(tools, pack.missions[0]).map((t) => t.id)))
  const html = renderMarkdown('Show it on the ==screen==, with ==glitter==.', { mode: 'blocks', tools, collected: new Set(['display']) })
  check('==term== is a chip that opens its tool, marked once collected', /<button[^>]*class="tool-chip"[^>]*data-tool="display"[^>]*data-have/.test(html), html)
  check('a term no tool answers to is plain marked text', html.includes('<mark>glitter</mark>'), html)
  const bad = (toolbox, format = FORMAT) => problemsOf({ ...good(), format, toolbox })
  check('a toolbox needs format 3', has(bad([tool('display')], 2), 'toolbox: needs format 3'), JSON.stringify(bad([tool('display')], 2)))
  check('two tools with one id are caught', has(bad([tool('display'), tool('display')]), 'tool display is also at'))
  check('a kind is one of the four', has(bad([tool('display', { kind: 'gadget' })]), 'toolbox[0].kind'))
  check('a misspelt field is caught', has(bad([tool('display', { mdd: 'x' })]), 'toolbox[0].mdd: not a field'))
}

if (failures) {
  console.log(`\n${failures} failed`)
  process.exit(1)
}
console.log('\nall passed')
