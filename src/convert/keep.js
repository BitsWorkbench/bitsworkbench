/**
 * Blocks made from typed Python (to-blocks.js), given the words they were typed
 * with (blocks/typed.js), and checked: each block shows what its Python says,
 * and together they write the program, word for word. What fails is named, to
 * stay Python.
 */
import * as Blockly from 'blockly/core'
import { pythonGenerator, Order } from 'blockly/python'
import { tree, statementsOf, unwrap } from './tree.js'
import { asTyped, holesOf, loading, markOf, onOneLine, ownWords, settle, shield, sigOf } from '../blocks/typed.js'
import { blocksPython } from '../blocks/generate.js'
import { firstDifference } from '../blocks/words.js'

/** A token's text. (The parser gives `*` and `**` a node inside their own.) */
const word = (n) => n?.text ?? (n?.children?.length === 1 ? word(n.children[0]) : n?.name)
const { NONE } = Order

const BINARY = {
  '**': Order.EXPONENTIATION, '*': Order.MULTIPLICATIVE, '/': Order.MULTIPLICATIVE, '//': Order.MULTIPLICATIVE, '%': Order.MULTIPLICATIVE, '@': Order.MULTIPLICATIVE,
  '+': Order.ADDITIVE, '-': Order.ADDITIVE, '<<': Order.BITWISE_SHIFT, '>>': Order.BITWISE_SHIFT, '&': Order.BITWISE_AND, '^': Order.BITWISE_XOR, '|': Order.BITWISE_OR,
  and: Order.LOGICAL_AND, or: Order.LOGICAL_OR,
}
const LITERAL = /^(VariableName|Number|String|FormatString|Boolean|None|ArrayExpression|DictionaryExpression|SetExpression|TupleExpression|Array\w+|Dictionary\w+|Set\w+)$/

/** How tightly a value holds together. */
function orderOf(node) {
  if (LITERAL.test(node.name)) return Order.ATOMIC
  if (node.name === 'CallExpression') return Order.FUNCTION_CALL
  if (node.name === 'MemberExpression') return Order.MEMBER
  if (node.name === 'UnaryExpression') return word(node.children[0]) === 'not' ? Order.LOGICAL_NOT : Order.UNARY_SIGN
  if (node.name === 'BinaryExpression') return BINARY[word(node.children[1])] ?? (isCompare(node) ? Order.RELATIONAL : NONE)
  if (node.name === 'ConditionalExpression') return Order.CONDITIONAL
  return NONE
}

/** How tightly the code around a value, `parent`, takes hold of it. */
function hold(parent, node) {
  if (node.paren || !parent || /Statement$|^Body$|^ArgList$|^ArrayExpression$|^TupleExpression$|^DictionaryExpression$|^SetExpression$/.test(parent.name)) return NONE
  if (parent.name === 'MemberExpression') return parent.children[0] === node ? Order.MEMBER : NONE
  if (['CallExpression', 'BinaryExpression', 'UnaryExpression', 'ConditionalExpression'].includes(parent.name)) return parent.name === 'CallExpression' ? Order.MEMBER : orderOf(parent)
  return Order.MEMBER
}

function parentOf(root, node) {
  for (const c of root.children) {
    if (c === node) return root
    if (c.from <= node.from && c.to >= node.to) {
      const found = parentOf(c, node)
      if (found) return found
    }
  }
  return null
}

const inside = (n, from, to) => n.from >= from && n.to <= to

/** `a < b < c`: one comparison of three, which no block says. */
const COMPARES = new Set(['<', '>', '<=', '>=', '==', '!=', 'in', 'is', 'not'])
const isCompare = (n) => n?.name === 'BinaryExpression' && COMPARES.has(word(n.children[1]))
export const isChained = (n) => isCompare(n) && isCompare(n.children[0]) && !n.children[0].paren

/** The words of a piece of the program with holes at these places: text and holes, in order. */
function partsOf(ctx, spans, holes, { keepComments = false } = {}) {
  const parts = []
  let text = ''
  const add = (piece) => {
    if (typeof piece === 'string') text += piece
    else {
      if (text) parts.push(text)
      text = ''
      parts.push(piece)
    }
  }
  spans.forEach(({ from, to, indent }, k) => {
    if (k) add('\n')
    const cuts = [
      ...holes.filter((h) => h.from >= from && h.to <= to),
      ...(keepComments ? [] : ctx.allComments.filter((c) => c.from >= from && c.to <= to && !holes.some((h) => inside(c, h.from, h.to))).map((c) => ({ from: c.from, to: c.to, part: '' }))),
    ].sort((a, b) => a.from - b.from)
    let at = from
    const plain = (end) => add(dedent(ctx.shielded.slice(at, end), indent))
    for (const cut of cuts) {
      plain(cut.from)
      add(cut.part)
      at = cut.to
    }
    plain(to)
  })
  if (text) parts.push(text)
  return parts
}

/** Lines after the first, less the indent of the statement they are in (never inside a string: typed.js shield). */
const dedent = (text, indent) => text.replace(new RegExp(`\\n[ \\t]{0,${indent}}`, 'g'), '\n')

/** Where a statement's code ends, less the space the parser counts to it. */
const endOf = (ctx, s) => s.from + ctx.source.slice(s.from, s.to).trimEnd().length
const indentAt = (source, pos) => pos - (source.lastIndexOf('\n', pos - 1) + 1)

/** The blank lines above a statement and the comments that go with it, up to three. */
function blanks(ctx, s) {
  const notes = (ctx.notes.get(s) || []).filter((c) => c.ownLine && c.from < s.from)
  const lines = ctx.source.slice(0, notes[0]?.from ?? s.from).split('\n').slice(0, -1)
  let n = 0
  while (n < 3 && lines.length && !lines.pop().trim()) n++
  return n
}

/**
 * Give the blocks of `state` their words. `ctx` is the converter's Context, its
 * blocks numbered (ctx.made: id -> what each was made of). { python } once the
 * blocks write the program again; else { refuse }: nodes that must stay Python.
 */
export function keepWords(ctx, state, board, program) {
  const ws = new Blockly.Workspace()
  const refuse = []
  // (Hats have no number of their own.)
  state.blocks.blocks.forEach((b, i) => (b.id ??= `hat${i}`))
  try {
    try {
      loading(() => Blockly.serialization.workspaces.load(state, ws))
    } catch (err) {
      // A block that does not fit where it would go.
      const id = err?.childState?.id ?? err?.childBlock?.id ?? err?.state?.id
      if (!ctx.made.has(id)) throw err
      // It is seldom the only one: each is found now, not in a try of its own.
      return { refuse: [...new Set([id, ...misfits(state)])].filter((one) => ctx.made.has(one)).map((one) => ctx.made.get(one)) }
    }
    settle(ws)
    for (const { id, over } of placesIn(state)) {
      const block = ws.getBlockById(id)
      if (ctx.made.has(id) && (!block?.isEnabled() || (block.outputConnection ?? block.previousConnection)?.targetBlock()?.id !== over)) refuse.push(ctx.made.get(id))
    }
    if (refuse.length) return { refuse }

    ws.typedProgram = program
    const own = { ...pythonGenerator.forBlock }
    const kept = new Map()
    asTyped(pythonGenerator, ws, () => {
      for (const [id, made] of ctx.made) {
        const block = ws.getBlockById(id)
        if (!block) continue // a block that is part of another's words
        const k = wordsFor(ctx, ws, block, made, own[block.type])
        if (k) kept.set(id, { p: program.id, ...k })
        else refuse.push(made)
      }
    })
    if (refuse.length) return { refuse }
    const give = (b) => {
      const k = kept.get(b.id)
      if (k) {
        b.data = JSON.stringify({ ...JSON.parse(b.data || '{}'), typed: k })
        ws.getBlockById(b.id).data = b.data
      }
    }
    everyBlock(state, give)
    const python = blocksPython(ws, board)
    const at = program.part ? -1 : firstDifference(ctx.source, python)
    return at < 0 ? { python } : { refuse: [], at, python }
  } finally {
    ws.dispose()
  }
}

export function everyBlock(state, see) {
  const walk = (b) => {
    if (!b) return
    see(b)
    for (const input of Object.values(b.inputs || {})) {
      walk(input.block)
      walk(input.shadow)
    }
    walk(b.next?.block)
  }
  ;(state.blocks?.blocks || []).forEach(walk)
}

/** The blocks of a state that do not fit in the input they are given to: each kind of pair is tried once, by itself. */
function misfits(state) {
  const ws = new Blockly.Workspace()
  const fits = new Map()
  const out = []
  const bare = ({ type, extraState, fields }) => ({ type, ...(extraState ? { extraState } : {}), ...(fields ? { fields } : {}) })
  const alone = ({ type, extraState }) => ({ type, ...(extraState ? { extraState } : {}) })
  try {
    everyBlock(state, (b) => {
      for (const [name, input] of Object.entries(b.inputs || {})) {
        for (const child of [input.block, input.shadow]) {
          if (!child) continue
          const pair = JSON.stringify([alone(b), name, alone(child)])
          if (!fits.has(pair)) {
            let ok = true
            try {
              loading(() => Blockly.serialization.blocks.append({ ...bare(b), inputs: { [name]: { block: bare(child) } } }, ws))
            } catch {
              ok = false
            }
            fits.set(pair, ok)
          }
          if (!fits.get(pair)) out.push(child.id)
        }
      }
    })
  } finally {
    ws.dispose()
  }
  return out
}

/** Each block of a state with the block it hangs from. */
function placesIn(state) {
  const out = []
  const walk = (b, over) => {
    if (!b) return
    if (over) out.push({ id: b.id, over })
    for (const input of Object.values(b.inputs || {})) walk(input.block ?? input.shadow, b.id)
    walk(b.next?.block, b.id)
  }
  state.blocks.blocks.forEach((b) => walk(b, null))
  return out
}

/** What one block keeps (blocks/typed.js), or null when it would show something else than was typed. */
function wordsFor(ctx, ws, block, made, own) {
  const { n, node, stmts, def, tail, again = {} } = made
  const from = (node ?? stmts[0]).from
  const whole = node ? [{ from, to: node.to, indent: indentAt(ctx.source, lineStmt(ctx, node)) }] : stmts.map((s) => ({ from: s.from, to: endOf(ctx, s), indent: indentAt(ctx.source, s.from) }))
  const to = whole.at(-1).to
  const top = node ?? { name: 'Body', children: stmts, from, to }
  const fields = block.inputList.flatMap((input) => input.fieldRow).filter((f) => f instanceof Blockly.FieldVariable)
  const base = { n, ...(fields.length ? { v: Object.fromEntries(fields.map((f) => [f.name, f.getText()])) } : {}), ...(stmts ? { b: ctx.first.has(stmts[0]) ? 0 : blanks(ctx, stmts[0]), ...(ctx.places.has(stmts[0]) ? { at: stmts[0].from } : {}), u: ctx.made.get(block.getSurroundParent()?.id)?.n ?? 0 } : {}) }
  const grey = /^ocb_python/.test(block.type)

  const holes = []
  if (!grey) {
    for (const input of block.inputList) {
      if (input.type !== Blockly.inputs.inputTypes.VALUE) continue
      const child = ctx.made.get(input.connection.targetBlock()?.id)
      if (!child?.node) continue
      for (const at of [child.node, ...(again[input.name] ?? [])]) {
        const real = unwrap(at)
        if (!inside(real, from, to)) continue
        holes.push({ from: real.from, to: real.to, part: [input.name, child.n, hold(parentOf(top, real), real)] })
      }
    }
  }
  const names = new Set(holes.map((h) => h.part[0]))
  const mine = ownWords(block, pythonGenerator, own, names)
  const slots = [...mine.code.matchAll(/__s_(\w+?)__/g)].map((m) => m[1])
  const statement = stmts?.length === 1 ? stmts[0] : null
  const bodies = grey ? [] : (statement?.children ?? []).filter((c) => c.name === 'Body')
  // (`if x: return` is one block with no blocks in it: its body is in its words.)
  if (slots.length && bodies.length !== slots.length) return null

  if (def) {
    const body = bodies[0]
    const start = body.from + ctx.source.slice(body.from).indexOf(':') + 1
    const t = [
      ...partsOf(ctx, [{ from, to: start, indent: base.b === undefined ? 0 : indentAt(ctx.source, from) }], []),
      '\n',
      { g: 1 },
      { s: 'STACK' },
      ...(def.end ? [`${pythonGenerator.INDENT}return `, ...holes.filter((h) => h.part[0] === 'RETURN').flatMap((h) => bracketed(ctx, def.end, h)), '\n'] : []),
    ]
    const docstring = def.doc ? { d: ctx.shielded.slice(def.doc.from, endOf(ctx, def.doc)) } : {}
    return { ...base, t, def: { g: def.globals.map((s) => ctx.text(s)), to: def.to, in: block.getVars?.() ?? [], ...docstring }, ...(def.doc ? { c: block.getCommentText() } : {}), s: markOf(sigOf(block, names)) }
  }

  if (slots.length) bodies.forEach((body, k) => {
    const colon = body.from + ctx.source.slice(body.from).indexOf(':') + 1
    const next = statement.children.find((c) => c.from >= body.to && c !== body)
    holes.push({ from: colon, to: next ? next.from : to, part: { s: slots[k] } })
  })
  // A pattern's own comment at the end of its line (a note's name) is among its words.
  if (tail) whole.at(-1).to = tail.to
  let t = partsOf(ctx, whole, holes, { keepComments: (grey && !node) || !!tail })
  if (node) t = t.map((part) => (typeof part === 'string' ? onOneLine(part) : part))
  if (stmts) {
    // A body starts on a line of its own.
    t = t.flatMap((part) => (part.s ? ['\n', part] : [part]))
    if (!t.at(-1)?.s) t.push('\n')
  }
  t = joined(t)
  if (!grey && block.type !== 'ocb_forever' && !shows(ctx, block, mine, t, made)) return null
  return { ...base, t, ...(node ? { o: node.bare ? NONE : orderOf(node) } : {}), ...(node?.bare ? { w: 1 } : {}), s: markOf(sigOf(block, names)) }
}

/** `return (x)`: the brackets around it are typed too. */
function bracketed(ctx, end, hole) {
  const at = end.from + 'return'.length
  return [ctx.shielded.slice(at, hole.from).trimStart(), hole.part, ctx.shielded.slice(hole.to, endOf(ctx, end))].filter((part) => part !== '')
}

function joined(parts) {
  const out = []
  for (const part of parts) {
    if (typeof part === 'string' && typeof out.at(-1) === 'string') out[out.length - 1] += part
    else out.push(part)
  }
  return out
}

/** The start of the statement a value is in, for its lines' indent. */
function lineStmt(ctx, node) {
  let at = node.from
  for (const s of ctx.stmts) if (s.from <= node.from && s.to >= node.to) at = s.from
  return at
}

/**
 * Whether the block's own Python says what was typed. Only how it is spelled may
 * differ, and each way it may is here: a name imported by name, a number or text
 * written another way, arguments its pattern matched, `str()` round a part of a
 * joined text, `int()` in `range`, the counter of a loop that only repeats.
 */
function shows(ctx, block, mine, t, made) {
  const typed = t.map((part) => (typeof part === 'string' ? part : Array.isArray(part) ? `__v_${part[0]}__` : `    __s_${part.s}__\n`)).join('')
  const [a, b] = [mine.code, typed].map((code) => tree(made.node ? `(${code})\n` : code).root)
  if (a.error || b.error) return false
  const says = (x, y) => {
    ;[x, y] = [bracketless(unwrap(x)), bracketless(unwrap(y))]
    if (isChained(y) && !isChained(x)) return false
    if (x.name === 'MemberExpression' && y.name === 'VariableName') return ctx.imported.get(y.text) === dotted(x)
    if (block.type === 'text_join' && y.name !== 'CallExpression') x = only(x, 'str') ?? x
    if (x.name === 'ArgList' && y.name === 'ArgList' && made.matched) return true
    if (x.name === 'CallExpression' && y.name === 'CallExpression' && word(x.children[0]) === 'range' && word(y.children[0]) === 'range' && !only(only(y, 'range') ?? y, 'int')) {
      const inner = only(only(x, 'range') ?? x, 'int')
      if (inner && only(y, 'range')) return says(inner, only(y, 'range'))
    }
    if (x.name === 'UpdateStatement' && y.name === 'UpdateStatement') return says(x.children[0], y.children[0]) && change(x) === change(y)
    if (x.name !== y.name) return !!made.matched && !!block.type && x.name === 'VariableName' && y.name === 'Number'
    if (x.name === 'Number') return number(x) === number(y)
    if (x.name === 'String') return ctx.decode(x.text) !== null && ctx.decode(x.text) === ctx.decode(y.text)
    if (x.text !== undefined || y.text !== undefined) return x.text === y.text
    if (block.type === 'controls_repeat_ext' && x.name === 'ForStatement') return says(x.children[3], y.children[3])
    return x.children.length === y.children.length && x.children.every((c, k) => says(c, y.children[k]))
  }
  return says(a, b)
}

/** `x, y = 1, 2` as `x, y = (1, 2)`. */
function bracketless(s) {
  const at = s.name === 'AssignStatement' ? s.children.findLastIndex((c) => c.name === 'AssignOp') + 1 : 0
  const items = s.children?.slice(at) ?? []
  if (!at || !items.some((c) => c.name === ',')) return s
  const mark = (text) => ({ name: text, text, children: [] })
  return { ...s, children: [...s.children.slice(0, at), { name: 'TupleExpression', children: [mark('('), ...items, mark(')')] }] }
}

const number = (n) => Number(n.text.replace(/_/g, ''))
function only(node, name) {
  const [callee, args] = node.children ?? []
  return node.name === 'CallExpression' && word(callee) === name && args?.children.length === 3 ? unwrap(args.children[1]) : null
}
/** `x -= 1` and `x += -1`: the same change. */
function change(s) {
  const [, op, by] = s.children
  const value = unwrap(by)
  const negative = value.name === 'UnaryExpression' && word(value.children[0]) === '-' && value.children[1].name === 'Number'
  const n = negative ? -number(value.children[1]) : value.name === 'Number' ? number(value) : null
  return n === null ? `${op.text} ${JSON.stringify(value, (k, v) => (k === 'from' || k === 'to' || k === 'paren' ? undefined : v))}` : `+= ${op.text === '-=' ? -n : n}`
}
function dotted(n) {
  if (n.name === 'VariableName') return n.text
  return n.name === 'MemberExpression' && n.children.length === 3 ? `${dotted(n.children[0])}.${word(n.children[2])}` : null
}
