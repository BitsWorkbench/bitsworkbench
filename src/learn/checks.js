/**
 * A goal's check (docs/mission-packs.md, "Checks"), against what the student
 * has done. Code checks read the program as Python through Lezer, so spaces,
 * quotes and parentheses do not matter; a pattern is a piece of Python where
 * `...` stands for anything. The other checks read what happened: runs,
 * things done in the app, and which of the pack's regular expressions the
 * output and the clicked parts have matched (the caller tests those, time-boxed:
 * see regex.js).
 */
import { lineAt, tree } from '../convert/tree.js'

/** The single statement a pattern is, parsed once. */
const patterns = new Map()
function patternOf(source) {
  if (!patterns.has(source)) {
    const statement = tree(source).root.children[0]
    // A pattern that is an expression matches that expression anywhere.
    patterns.set(source, statement.name === 'ExpressionStatement' ? statement.children[0] : statement)
  }
  return patterns.get(source)
}

/**
 * The comment at the end of a pattern's first line, or null: a pattern that
 * has one (`pass  # TODO: Motors off`) matches only a statement with that
 * comment (`withComment`), so a step can tell two alike lines apart by it.
 */
const patternComments = new Map()
function patternComment(source) {
  if (!patternComments.has(source)) {
    const c = tree(source).comments.find((c) => c.line === 1 && !c.ownLine)
    patternComments.set(source, c?.text.trim() ? c.text.trim() : null)
  }
  return patternComments.get(source)
}

/** The program, parsed once per text: its tree, and its comments. */
let parsed = { source: null, root: null, comments: [] }
function programOf(source) {
  if (parsed.source !== source) {
    const { root, comments } = tree(source)
    parsed = { source, root, comments }
  }
  return parsed.root
}

/**
 * Whether a goal's check, or a journey step's `do`, is a paid mission's,
 * judged by the class service: `{ "server": n }` (docs/mission-packs.md,
 * "Paid missions"). Here it is never met: only the service's answer meets it.
 */
export const judgedThere = (check) => !!check && typeof check === 'object' && Object.keys(check).length === 1 && Number.isInteger(check.server)

/**
 * Is `check` met? `seen` is what has happened since the objective opened:
 * { program, runs: [{ ok, seconds, pressed: [the simulated board's buttons pressed], or null on a
 *   board over USB, which meets any }], events: [{ name, detail }],
 *   printed: Set of `prints` regexes a line of output matched,
 *   picked: Set of `pick` regexes a clicked part matched,
 *   shown: Set of "n:r,g,b", each color a pixel showed while a program ran (pixelShown) }.
 */
export function met(check, seen) {
  if ('all' in check) return check.all.every((c) => met(c, seen))
  if ('any' in check) return check.any.some((c) => met(c, seen))
  if ('has' in check) return hasMet(check, seen.program)
  if ('order' in check) return inOrder(check.order, seen.program)
  if ('prints' in check) return seen.printed.has(check.prints)
  if ('runs' in check) return seen.runs.some((r) => r.ok && r.seconds >= (check.seconds ?? 0) && (check.pressed === undefined || r.pressed === null || !!r.pressed?.includes(check.pressed)))
  if ('event' in check) return seen.events.some((e) => e.name === check.event && (check.name === undefined || e.detail === check.name))
  if ('pick' in check) return seen.picked.has(check.pick)
  if ('pixel' in check) return pixelShown(check, seen.shown)
  if ('comment' in check) return commented(check.comment, seen.program)
  return false
}

/** Things done that only the simulator has: its Step button, its view, its own tools. */
const SIM_EVENTS = ['stepped', 'orbit', 'sim-tool']

/** Whether `check` can be met only in the simulator, never with a board on USB. */
export function simOnly(check) {
  if ('all' in check) return check.all.some(simOnly)
  if ('any' in check) return check.any.every(simOnly)
  return 'pick' in check || SIM_EVENTS.includes(check.event)
}

/**
 * Has a statement matching `pattern` a comment with words in it: at the end
 * of its first line, or among the comment lines just above it (where a
 * block's comment is written)? An empty comment (Add Comment, nothing typed:
 * `#`) is none.
 */
function commented(pattern, source) {
  const nodes = find(source, pattern)
  if (!nodes.length || parsed.root.error) return false
  // Words: a letter or two at least, not a stray mark.
  return nodes.some((n) => commentsOf(source, n).some((c) => /\p{L}{2}/u.test(c)))
}

/**
 * The comments a matched node's statement has: the one at the end of its
 * first line, then the comment lines just above it, nearest first (where a
 * block's comment is written), empty ones (`#`) among them.
 */
function commentsOf(source, node) {
  programOf(source)
  const { comments, root } = parsed
  const first = lineAt(source, statementAt(root, node.from)?.from ?? node.from)
  const out = comments.filter((c) => c.line === first && !c.ownLine).map((c) => c.text)
  for (let line = first - 1; line >= 1; line--) {
    const c = comments.find((c) => c.line === line && c.ownLine)
    if (!c) break
    out.push(c.text)
  }
  return out
}

/** The innermost statement holding position `pos` (a pattern may match an expression on its later lines). */
function statementAt(node, pos, found = null) {
  if (pos < node.from || pos >= node.to) return found
  const here = /Statement$/.test(node.name) ? node : found
  for (const child of node.children ?? []) {
    if (pos >= child.from && pos < child.to) return statementAt(child, pos, here)
  }
  return here
}

/** The boards' named colors (their colors.py), for a `pixel` check. */
export const COLORS = {
  BLACK: [0, 0, 0], WHITE: [255, 255, 255], RED: [255, 0, 0], GREEN: [0, 255, 0], BLUE: [0, 0, 255],
  YELLOW: [255, 255, 0], CYAN: [0, 255, 255], MAGENTA: [255, 0, 255], BROWN: [111, 78, 55], PINK: [255, 20, 147],
  LIGHT_GRAY: [211, 211, 211], GRAY: [96, 96, 96], ORANGE: [255, 165, 0], DARK_GREEN: [34, 139, 34],
  DARK_BLUE: [0, 0, 139], PURPLE: [106, 13, 173],
}

/**
 * The dimmest a pixel can be and still show a color a check can name: below
 * it, a color's smaller channels round down to the next color's (a dark
 * green that dim is green; a white that dim is red).
 */
export const PIXEL_DIMMEST = 12

/**
 * Did a run show pixel `check.pixel` in `check.color` (a name of COLORS, or
 * [r, g, b])? `shown`: the "n:r,g,b" each pixel showed while a program ran,
 * with "*" once a run on a board over USB, which meets any. A color dimmed
 * (scale_rgb, the same color less bright) is that color, down to
 * PIXEL_DIMMEST. Black is no color to check: a board's pixels start off.
 */
function pixelShown(check, shown) {
  if (!shown) return false
  if (shown.has('*')) return true
  const want = typeof check.color === 'string' ? COLORS[check.color] : check.color
  const top = want ? Math.max(...want) : 0
  if (!top) return false
  for (const key of shown) {
    const [n, rgb] = key.split(':')
    if (Number(n) !== check.pixel) continue
    const got = rgb.split(',').map(Number)
    const bright = Math.max(...got)
    if (bright < PIXEL_DIMMEST) continue
    // The same color at some brightness: each channel the same share of the brightest, within rounding.
    const k = bright / top
    if (got.every((v, i) => Math.abs(v - want[i] * k) <= 2)) return true
  }
  return false
}

/** The nodes of a program's text matching a pattern, in order ([] when it does not parse). */
export function find(source, pattern) {
  try {
    return matched(source, pattern)
  } catch {
    return []
  }
}

/**
 * The nodes of a program (its text) matching a pattern, inside one matching
 * `within` if given, and with the pattern's comment where it has one.
 */
function matched(source, pattern, within = null) {
  const nodes = matches(programOf(source), patternOf(pattern), within && patternOf(within))
  const want = patternComment(pattern)
  if (!want) return nodes
  const words = (text) => text.toLowerCase().replace(/\s+/g, ' ').trim()
  return nodes.filter((n) => commentsOf(source, n).some((c) => words(c).includes(words(want))))
}

/** Every regex in a check (with `prints` or `pick`), for the caller to test what happens against. */
export function regexesOf(check, kind) {
  if (check.all || check.any) return (check.all || check.any).flatMap((c) => regexesOf(c, kind))
  return kind in check ? [check[kind]] : []
}

function hasMet(check, program) {
  const root = program != null && programOf(program)
  if (!root || root.error) return false
  const found = matched(program, check.has, check.in).length
  const max = check.max ?? Infinity
  // At least one, unless the check says how many: `"max": 0` asks for none.
  return found >= (check.min ?? Math.min(1, max)) && found <= max
}

function inOrder(list, program) {
  const root = program != null && programOf(program)
  if (!root || root.error) return false
  let after = -1
  for (const p of list) {
    const next = matched(program, p).find((n) => n.from > after)
    if (!next) return false
    after = next.from
  }
  return true
}

/**
 * The modules the program being matched imports whole (`import time`), while
 * `matches()` runs; empty otherwise, so `same()` called on its own never reads
 * another program's imports. See `calledThrough`.
 */
let wholeModules = new Set()

/** Every node in the program matching `pattern` (inside a node matching `within`, if given), in order. */
export function matches(root, pattern, within = null) {
  wholeModules = new Set(
    root.children.filter((s) => s.name === 'ImportStatement' && s.children[0]?.name === 'import').flatMap((s) => s.children.filter((c) => c.name === 'VariableName').map((c) => c.text)),
  )
  try {
    const out = []
    const walk = (node, inside) => {
      if ((!within || inside) && same(pattern, node)) out.push(node)
      const nowInside = inside || (within && same(within, node))
      for (const c of node.children) walk(c, nowInside)
    }
    walk(root, false)
    return out
  } finally {
    wholeModules = new Set()
  }
}

const PUNCTUATION = new Set(['(', ')', ',', ':', '.', '[', ']', '{', '}'])
const parts = (node) => node.children.filter((c) => !PUNCTUATION.has(c.name))
const isEllipsis = (n) => n.name === 'Ellipsis' || (n.name === 'ExpressionStatement' && n.children.length === 1 && n.children[0].name === 'Ellipsis')
// Statements whose clauses a pattern may stop short of: `if a: ...` matches an `if` with an `else`.
const CLAUSED = new Set(['IfStatement', 'TryStatement', 'ForStatement', 'WhileStatement'])

/**
 * Does program node `n` match pattern node `p`? Besides the same code, a few
 * spellings of it (docs/mission-packs.md, "Checks"): a module's function called
 * through the module (`time.sleep(1)` for `sleep(1)`, when the program has
 * `import time`), and `import time` for `from time import sleep`, since blocks
 * write the first; a `global` line naming more than the pattern's names, as a
 * function's blocks write; and `x += 1` for `x = x + 1`, which blocks write too (but
 * not the other way round: a pattern `x += 1` asks for that spelling).
 */
export function same(p, n) {
  if (isEllipsis(p)) return true
  if (p.name === 'AssignStatement' && n.name === 'UpdateStatement') {
    // Only `x = x + e` means an update; any other assignment is not one.
    const update = asUpdate(p)
    return update !== null && same(update, n)
  }
  if (p.name === 'ImportStatement' && importsWhole(p, n)) return true
  if (p.name === 'ScopeStatement' && n.name === 'ScopeStatement') return namesAmong(p, n)
  if (p.name === 'CallExpression' && n.name === 'CallExpression') {
    const callee = calledThrough(p.children[0], n.children[0])
    if (callee !== null) return callee && argsSame(parts(p.children[1]), parts(n.children[1]))
  }
  if (p.name !== n.name) return false
  if (p.text !== undefined && !p.children.length) return leafSame(p, n)
  if (p.name === 'ArgList') return argsSame(parts(p), parts(n))
  if (p.name === 'Body') return bodySame(parts(p), parts(n))
  const pp = parts(p)
  const np = parts(n)
  if (CLAUSED.has(p.name) ? pp.length > np.length : pp.length !== np.length) return false
  return pp.every((c, i) => same(c, np[i]))
}

/**
 * A pattern calling a bare name (`sleep`) against a program calling a member
 * (`time.sleep`): true when the member is that name on a module the program
 * imports whole, false when it is not; null when this is not that case.
 */
function calledThrough(p, n) {
  if (p.name !== 'VariableName' || n.name !== 'MemberExpression') return null
  const [object, property] = parts(n)
  return object?.name === 'VariableName' && wholeModules.has(object.text) && property?.text === p.text
}

/** `from time import ...` in the pattern, `import time` (among others) in the program. */
function importsWhole(p, n) {
  if (p.children[0]?.name !== 'from' || n.children[0]?.name !== 'import') return false
  const module = p.children[1]?.text
  return n.children.some((c) => c.name === 'VariableName' && c.text === module)
}

/**
 * `global a, b` in the pattern, a `global` line naming a and b among others in the program, in
 * any order: a function made of blocks declares every variable it uses on one line. The same
 * for `nonlocal`.
 */
function namesAmong(p, n) {
  if (p.children[0]?.name !== n.children[0]?.name) return false
  const names = new Set(n.children.filter((c) => c.name === 'VariableName').map((c) => c.text))
  const wanted = p.children.filter((c) => c.name === 'VariableName')
  return wanted.length > 0 && wanted.every((c) => names.has(c.text))
}

/** `x = x + e` as the update statement `x += e` it means, or null when it is not that shape. */
function asUpdate(assign) {
  const [target, op, value, ...more] = assign.children
  if (more.length || op?.name !== 'AssignOp' || value?.name !== 'BinaryExpression') return null
  const [left, arith, right, ...rest] = value.children
  if (rest.length || !['ArithOp', 'BitOp'].includes(arith?.name) || !target || !same(target, left)) return null
  // `+` is the operator's own text; `*` is a child of it.
  const symbol = arith.text ?? arith.children[0]?.text
  return { name: 'UpdateStatement', children: [target, { name: 'UpdateOp', text: `${symbol}=`, children: [] }, right] }
}

function leafSame(p, n) {
  if (p.name === 'Number') return Number(p.text.replace(/_/g, '')) === Number(n.text.replace(/_/g, ''))
  if (p.name === 'String') return stringValue(p.text) === stringValue(n.text)
  return p.text === n.text
}

/** A string literal's text inside its quotes (and prefix). */
const stringValue = (s) => s.replace(/^[rRbBuU]*('''|"""|'|")/, '').replace(/('''|"""|'|")$/, '')

/**
 * Arguments: `f(...)` takes any; otherwise the pattern's positional ones in
 * order, and its keyword ones among the call's.
 */
function argsSame(p, n) {
  if (p.length === 1 && isEllipsis(p[0])) return true
  const split = (list) => {
    const positional = []
    const keyword = new Map()
    for (let i = 0; i < list.length; i++) {
      if (list[i + 1]?.name === 'AssignOp') {
        keyword.set(list[i].text, list[i + 2])
        i += 2
      } else positional.push(list[i])
    }
    return { positional, keyword }
  }
  const pa = split(p)
  const na = split(n)
  if (pa.positional.length !== na.positional.length) return false
  if (!pa.positional.every((c, i) => same(c, na.positional[i]))) return false
  for (const [name, value] of pa.keyword) {
    if (!na.keyword.has(name) || !same(value, na.keyword.get(name))) return false
  }
  return true
}

/** A body: the pattern's statements appear in the program's, in order (others may come between). */
function bodySame(p, n) {
  let i = 0
  for (const statement of n) {
    if (i < p.length && same(p[i], statement)) i++
  }
  return i === p.length
}
