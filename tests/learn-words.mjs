/**
 * The words of every guided mission in public/learn/packs, read as a student
 * of each mode sees them, with no browser. Each check is a kind of fault a
 * teacher's review found once, looked for in every pack, so a new mission
 * is held to it too:
 *
 *   - in blocks, no "line" of code, no Python in a question, no name in
 *     capitals where the block's menu says it in small letters;
 *   - a part to click says it is in the simulator, and a ring it mentions is there;
 *   - code is written as code, not in bold;
 *   - a new file comes with how to keep files in a folder;
 *   - a step asks for one thing: an edit, or a run, not both;
 *   - a tool's examples are for the pack's own board.
 */
import { readFileSync, readdirSync } from 'node:fs'

const DIR = new URL('../public/learn/packs/', import.meta.url)
const MODULE = { codebot: 'botcore', codex: 'codex', codeair: 'codeair' }
const COLORS = 'BLACK|RED|ORANGE|YELLOW|GREEN|CYAN|BLUE|PURPLE|MAGENTA|PINK|WHITE'

let failures = 0
const check = (name, bad) => {
  console.log(`  ${bad.length ? 'FAIL' : 'ok'}  ${name}`)
  for (const b of bad) console.log(`        ${b}`)
  failures += bad.length
}

/** `md` as one mode's student reads it: the other mode's words gone, this one's tags too. */
const inMode = (md, mode) => {
  const [mine, other] = mode === 'blocks' ? ['Blocks', 'Python'] : ['Python', 'Blocks']
  return md.replace(new RegExp(`--${other}--[\\s\\S]*?--/${other}--`, 'g'), '').replace(new RegExp(`--/?${mine}--`, 'g'), '')
}
/** Words that may show Python to a student of blocks: they say it is Python. */
const saysPython = (s) => /\bPython\b/.test(s)
/** Bold text that is code: a call, or a name given a value. */
const boldCode = (text) => [...text.matchAll(/\*\*([^*\n]+)\*\*/g)].some(([, bold]) => /\w\(.*\)|\w = /.test(bold))
/** A line of the program, in words. Not CodeBot's line sensors, nor things lined up, nor the lines of text a board prints. */
const CODE_LINE = /\b(lines|(a|an|the|one|each|every|that|this|which|new|first|last|next|blank|lit-up|highlighted|whole) line)\b(?! sensor)/i
const TEXT_LINE = /\bprint\b|\bBoth lines\b/

const leaves = (c) => (c?.all || c?.any ? (c.all || c.any).flatMap(leaves) : c ? [c] : [])
const wordsOf = (s) => [s.say, s.ask, s.goal, s.cheer, s.more, s.show?.caption, ...(s.hints ?? []), ...(s.answers ?? []).flatMap((a) => [a.a, a.why])].filter(Boolean)

for (const file of readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'index.json').sort()) {
  const pack = JSON.parse(readFileSync(new URL(file, DIR), 'utf8'))
  const steps = pack.missions.flatMap((m) => m.flow.filter((f) => f.type === 'journey').flatMap((j) => j.chapters.flatMap((c) => c.steps)))
  if (!steps.length) continue
  console.log(pack.title)
  const inBlocks = steps.filter((s) => s.mode !== 'python')
  const found = (list, mode, test) => list.flatMap((s) => wordsOf(s).map((w) => inMode(w, mode)).filter(test).map((t) => `${s.id}: ${t}`))

  check('in blocks, a program is made of blocks, not lines', found(inBlocks, 'blocks', (t) => CODE_LINE.test(t) && !saysPython(t) && !TEXT_LINE.test(t)))
  check('in blocks, a question asks about blocks, not Python', inBlocks.filter((s) => s.ask).map((s) => [s, [s.ask, ...s.answers.map((a) => a.a)].map((w) => inMode(w, 'blocks')).join(' / ')]).filter(([, t]) => /`[^`]*[(=#:][^`]*`/.test(t) && !saysPython(t)).map(([s, t]) => `${s.id}: ${t}`))
  check("in blocks, a color has its menu's name, not Python's", found(inBlocks, 'blocks', (t) => new RegExp(`\\*\\*(${COLORS})\\*\\*`).test(t)))
  check('code is written as code, not in bold', ['blocks', 'python'].flatMap((mode) => found(steps.filter((s) => (s.mode ?? mode) === mode), mode, boldCode)))
  check('a part to click is in the simulator', steps.filter((s) => leaves(s.do).some((c) => c.pick) && !/simulator/i.test(s.say)).map((s) => `${s.id}: ${s.say}`))
  check('a gold ring in the words is on a part', steps.filter((s) => /gold ring/i.test(s.say ?? '') && !s.point?.startsWith('part:')).map((s) => s.id))
  check('a new file comes with how to keep files in a folder', steps.filter((s) => leaves(s.do).some((c) => c.event === 'file-created') && !s.hints?.some((h) => h.includes('Use a folder on this computer'))).map((s) => s.id))
  check('a step asks for an edit or a run, not both', steps.filter((s) => { const l = leaves(s.do); return l.some((c) => c.runs) && l.some((c) => 'has' in c || 'order' in c) }).map((s) => s.id))
  check("a tool's examples are for the pack's board", (pack.toolbox ?? []).flatMap((t) => [...t.md.matchAll(/^(?:from|import) (botcore|codex|codeair)\b/gm)].filter(([, m]) => m !== MODULE[pack.board]).map(([l]) => `${t.id}: ${l}`)))
}
console.log(failures ? `\n${failures} to put right.` : '\nEvery guided mission reads right in both modes.')
process.exit(failures ? 1 : 0)
