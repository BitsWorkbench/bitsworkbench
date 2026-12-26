/**
 * Whether the Python the blocks write says what the student's says, and where
 * it does not. Both are compared as parsed programs (tree.js), with only the
 * differences the blocks make on purpose, none of which changes what a program
 * does, read as the same (`canon`). What is left over stays Python
 * (to-blocks.js), so becoming blocks never changes a program.
 */
import { everyNode, statementsOf } from './tree.js'
import { decode } from './to-blocks.js'

const COMPARE = new Set(['<', '>', '<=', '>=', '==', '!=', 'in', 'is', 'not'])
export const isCompare = (n) => n?.name === 'BinaryExpression' && COMPARE.has(n.children[1]?.text ?? n.children[1]?.name)

/** `a < b < c`: one comparison of three, which `(a < b) < c` is not. */
export const isChained = (n) => isCompare(n) && isCompare(n.children[0]) && !n.children[0].paren

const isCall = (n, name) => n.name === 'CallExpression' && n.children[0]?.name === 'VariableName' && n.children[0].text === name
/** The one argument of `name(x)`, or null. */
const only = (n, name) => (isCall(n, name) && n.children[1]?.children.length === 3 ? n.children[1].children[1] : null)
const isText = (n) => ['String', 'FormatString', 'ContinuedString'].includes(n.name)
const text = (n) => n.text ?? n.name

/** A number as its value and kind: 1.0 is not 1 (it prints otherwise), 0xFF is 255. */
function number(node) {
  const t = node.text.replace(/_/g, '').toLowerCase()
  if (/^(0x[\da-f]+|0o[0-7]+|0b[01]+|\d+)$/.test(t)) return `int ${BigInt(t)}`
  return /j$/.test(t) ? t : `float ${Number(t)}`
}

function flat(node, op) {
  return node.name === 'BinaryExpression' && text(node.children[1]) === op ? [...flat(node.children[0], op), ...flat(node.children[2], op)] : [node]
}
/** `a + b + c`, left to right, as Python adds them. */
function sum(node) {
  return node.name === 'BinaryExpression' && text(node.children[1]) === '+' ? [...sum(node.children[0]), node.children[2]] : [node]
}

/** What a node holds, without comments and the comma a list may end with. */
const BRACKETED = new Set(['ArrayExpression', 'TupleExpression', 'DictionaryExpression', 'SetExpression'])
function held(n) {
  const all = n.children.filter((c) => c.name !== 'Comment')
  return BRACKETED.has(n.name) ? all.filter((c, k) => c.name !== ',' || k < all.length - 2) : all
}

/** Calls that take a length of time, a speed or an angle: 1.0 does what 1 does. (`display.print(1.0)` shows it; most others may.) */
const ANY_KIND = /^(time\.sleep|motors\.run|fly\.\w+|math\.(sqrt|sin|cos|tan|radians|degrees))$/
const takesAnyKind = (name, names) => ANY_KIND.test(name) && !names.own?.has(name.split('.')[0])
const negative = (n) => n.name === 'UnaryExpression' && text(n.children[0]) === '-' && n.children[1]?.name === 'Number'
const anyKind = (n) => (n.name === 'Number' ? number(n) : `-${number(n.children[1])}`).replace(/(int|float) /, '')

const TEXT_CALLS = ['str', 'input', 'chr', 'hex', 'bin', 'oct', 'repr']
const TEXT_METHODS = new Set(['upper', 'lower', 'strip', 'lstrip', 'rstrip', 'replace', 'format', 'join', 'title', 'capitalize', 'center', 'ljust', 'rjust', 'zfill', 'swapcase'])

/** Whether a value is text for sure. Joining anything else to text with `+` may stop the program; the blocks would write `str(...)`, and it would go on. */
export function surelyText(n, names) {
  if (isText(n)) return !/^[rR]?[bB]/.test(n.text ?? '')
  const [a, op, b] = n.children
  if (n.name === 'VariableName') return !!names.texts.has(n.text)
  if (n.name === 'CallExpression') {
    if (TEXT_CALLS.some((f) => isCall(n, f))) return !names.own?.has(a.text)
    return a.name === 'MemberExpression' && TEXT_METHODS.has(text(a.children[2])) && text(a.children[1]) === '.' && surelyText(a.children[0], names)
  }
  if (n.name === 'MemberExpression') return text(op) === '[' && surelyText(a, names)
  if (n.name === 'ParenthesizedExpression') return surelyText(op, names)
  if (n.name === 'ConditionalExpression') return surelyText(a, names) && surelyText(n.children.at(-1), names)
  if (n.name !== 'BinaryExpression') return false
  if (text(op) === '+') return surelyText(a, names) && surelyText(b, names)
  if (text(op) === '*') return surelyText(a, names) || surelyText(b, names)
  return text(op) === '%' && surelyText(a, names)
}

/** A piece of a program as a text that is the same for two that do the same. `names`: what a name stands for. */
export function canon(node, names = (n) => n) {
  const go = (n) => canon(n, names)
  const kids = (n) => held(n).map((c) => go(c))
  if (names.spelled?.has(node)) return names.spelled.get(node)
  if (node.name === 'Number') return number(node)
  if (node.name === 'String') return JSON.stringify(decode(node.text) ?? node.text)
  if (node.name === 'VariableName') return names(node.text)
  if (node.inside && names.renamed?.size) return withNames(node, names.renamed)
  if (node.text !== undefined) return node.text || node.name
  if (node.name === 'AssignStatement') node = tupled(node)
  if (negative(node)) return `-${go(node.children[1])}`
  if (isChained(node)) {
    const chain = (n) => (isChained(n) ? [...chain(n.children[0]), ...n.children.slice(1)] : n.children)
    return `chain(${chain(node).map((c) => go(c)).join(' ')})`
  }
  if (node.name === 'BinaryExpression') {
    const op = text(node.children[1])
    if (op === 'and' || op === 'or') return `(${flat(node, op).map((c) => go(c)).join(` ${op} `)})`
    if (op === '+') {
      const parts = sum(node)
      // Joining text: the blocks write `str(x)` for each part that is not text already.
      if (parts.some((p) => isText(p) || only(p, 'str'))) return `join(${parts.map((p) => (names.texts && !only(p, 'str') && !surelyText(p, names) ? `not text ${go(p)}` : go(only(p, 'str') ?? p))).join(', ')})`
    }
  }
  if (node.name === 'MemberExpression' && text(node.children[1]) === '.') return `${go(node.children[0])}.${text(node.children[2])}`
  if (node.name === 'CallExpression') {
    const [callee, args] = node.children
    const name = go(callee)
    const loose = takesAnyKind(name, names)
    const plain = (n) => (name === 'range' ? (only(n, 'int') ?? n) : n)
    return `${name}(${(args?.children || []).filter((c) => !['(', ')', ','].includes(c.name)).map((c) => (loose && (c.name === 'Number' || negative(c)) ? anyKind(c) : go(plain(c)))).join(', ')})`
  }
  return `${node.name}[${kids(node).join(' ')}]`
}

/** An f-string's text with its names as they are written now. */
function withNames(node, renamed) {
  const at = []
  for (const part of node.inside) everyNode(part, (n) => n.name === 'VariableName' && renamed.has(n.text) && at.push(n))
  let out = node.text
  for (const n of at.sort((a, b) => b.from - a.from)) out = out.slice(0, n.from - node.from) + renamed.get(n.text) + out.slice(n.to - node.from)
  return out
}

/** `x = 1, 2` as `x = (1, 2)`. */
function tupled(s) {
  const op = s.name === 'AssignStatement' ? s.children.findLastIndex((c) => c.name === 'AssignOp') : -1
  const items = s.children.slice(op + 1)
  if (op < 0 || !items.some((c) => c.name === ',')) return s
  const token = (text) => ({ name: text, text, children: [] })
  return { ...s, children: [...s.children.slice(0, op + 1), { name: 'TupleExpression', from: items[0].from, to: items.at(-1).to, children: [token('('), ...items, token(')')] }] }
}

const BODY = (n) => n.name === 'Body'
const defName = (s) => (s.name === 'FunctionDefinition' ? s.children[1]?.text : null)

/**
 * The student's nodes (statements, and values in them) that `made` says
 * otherwise. `skip(statement, made)`: a statement of either side to pass over, one the
 * blocks write or leave out themselves. `alias`: the student's name -> `module.name`.
 */
export function differences(source, made, { skip, alias = new Map(), own = new Set(), texts = new Set(), used, matched = new Set(), spelled = new Map() }) {
  const out = new Set()
  // A name Python or a block has a use for is written another way by the blocks (`sum`, `sum2`):
  // the same everywhere, or not the same program.
  const renamed = new Map()
  const theirs = Object.assign((n) => alias.get(n) ?? renamed.get(n) ?? n, { own, spelled, renamed, texts })
  const ours = Object.assign((n) => alias.get(n) ?? n, { own, texts })
  const sawNames = (a, b) => {
    if (a.name === 'VariableName' && b.name === 'VariableName' && !alias.has(a.text) && own.has(a.text) && /^\w+\d+$/.test(b.text) && b.text.startsWith(a.text) && !own.has(b.text)) renamed.set(a.text, b.text)
    if (a.children.length === b.children.length) a.children.forEach((c, k) => sawNames(c, b.children[k]))
  }
  const kids = (n) => tupled(n).children.filter((c) => c.name !== 'Comment' && !BODY(c))
  /** A call's arguments, given by position or name or left out as its block says they may be: `matched`. */
  const sameArgs = (a, b, callee) => {
    const loose = callee && takesAnyKind(canon(callee, theirs), theirs)
    const plain = (c, names) => (loose && (c.name === 'Number' || negative(c)) ? anyKind(c) : canon(c, names))
    const values = (n) => n.children.filter((c, k) => !['(', ')', ',', 'AssignOp'].includes(c.name) && n.children[k + 1]?.name !== 'AssignOp')
    const [x, y] = [values(a), values(b)]
    const left = x.map((c) => plain(c, theirs))
    const more = [] // the block writes these out: a default the call left to the library
    for (const c of y) {
      const at = left.indexOf(plain(c, ours))
      if (at < 0) {
        more.push(c)
        continue
      }
      left.splice(at, 1)
      x.splice(at, 1)
    }
    return (!x.length || !more.length) && [...x, ...more].every((c) => !c.children.length || c.name === 'UnaryExpression')
  }
  const value = (a, b, callee) => {
    if (canon(a, theirs) === canon(b, ours)) return
    if (a.name === 'ArgList' && b.name === 'ArgList' && matched.has(a) && sameArgs(a, b, callee)) return
    // The smallest part that differs, as long as the rest is the same shape.
    const [x, y] = [held(a), held(b)]
    if (a.name === b.name && x.length && x.length === y.length && x.every((c, k) => c.name === y[k].name || !['+', '-', 'and', 'or', 'not'].includes(text(c))) && !isCompare(a) && !['and', 'or', '+'].includes(text(x[1] ?? {}))) {
      const inner = x.map((c, k) => [c, y[k]]).filter(([c, d]) => canon(c, theirs) !== canon(d, ours))
      if (inner.length && inner.every(([c]) => c.children.length || c.name === 'Number')) return inner.forEach(([c, d]) => value(c, d, a.name === 'CallExpression' ? a.children[0] : null))
    }
    out.add(a)
  }
  const statement = (a, b) => {
    const [ba, bb] = [a.children.filter(BODY), b.children.filter(BODY)]
    const [x, y] = [kids(a), kids(b)]
    if (a.name === 'UpdateStatement' && b.name === 'UpdateStatement') return update(a) === update(b) || out.add(a)
    if (a.name !== b.name || ba.length !== bb.length || x.length !== y.length) return out.add(a)
    if (!ba.length && canon(a, theirs) === canon(b, ours)) return
    x.forEach((c, k) => {
      if (canon(c, theirs) === canon(y[k], ours)) return
      // A loop that only counts: its counter's name is the block's to choose, if nothing else reads it.
      if (a.name === 'ForStatement' && k === 1 && c.name === 'VariableName' && !used(a, c.text) && !used(b, y[k].text)) return
      if (c.children.length || c.name === 'Number') value(c, y[k])
      else out.add(a)
    })
    ba.forEach((body, k) => list(statementsOf(body), statementsOf(bb[k]), a))
  }
  const update = (s) => {
    const [target, op, by] = s.children
    const negate = (t) => (t.startsWith('-') ? t.slice(1) : `-${t}`)
    const n = canon(by, s.made ? ours : theirs)
    const number = /^-?(int|float) /.test(n)
    return `${canon(target, s.made ? ours : theirs)} ${number && text(op) === '-=' ? `+= ${negate(n)}` : `${text(op)} ${n}`}`
  }
  const list = (a, b, parent) => {
    a = a.filter((s) => s.name !== 'PassStatement' && !skip(s, false))
    b = b.filter((s) => s.name !== 'PassStatement' && !skip(s, true))
    if (a.length === b.length) return a.forEach((s, k) => statement(s, b[k]))
    // One more or fewer: the first that differs, or the statement they are in.
    const k = a.findIndex((s, i) => !b[i] || s.name !== b[i].name || canon(s, theirs) !== canon(b[i], ours))
    out.add(k < 0 ? (a.at(-1) ?? parent) : a[k])
  }
  const mark = (n) => { n.made = true; n.children.forEach(mark) }
  mark(made)
  const [a, b] = [statementsOf(source), statementsOf(made)]
  const defsOf = (l) => new Map(l.filter(defName).map((s) => [defName(s), s]))
  const [da, db] = [defsOf(a), defsOf(b)]
  sawNames({ name: '', children: a.filter((s) => !defName(s) && !skip(s, false)) }, { name: '', children: b.filter((s) => !defName(s) && !skip(s, true)) })
  for (const [name, s] of da) db.has(name) ? sawNames(s, db.get(name)) : null
  // (Blockly writes the functions first.)
  for (const [name, s] of da) db.has(name) ? statement(s, db.get(name)) : out.add(s)
  list(a.filter((s) => !defName(s)), b.filter((s) => !defName(s)), a.find((s) => !defName(s)) ?? a[0])
  out.delete(undefined)
  return out
}
