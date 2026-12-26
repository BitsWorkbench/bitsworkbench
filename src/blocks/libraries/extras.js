/**
 * The Python extras library (blocks/libraries.js): Python's own forms that are
 * no beginner's, for programs that go past the default palette. A tuple, and
 * names set from one at once (`x, y = pos`); `try` and `with`, whose bodies
 * stay blocks; and a docstring, shown as its function's or its program's
 * comment. It has no module to import: Python that uses these loads it
 * (`uses` in its registry entry).
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), and `convert` is called by the converter (convert/to-blocks.js), with
 * the converter as `this`, for the forms whose Python is not one fixed shape.
 */

/** Its category's blocks; it has no "more" drawer. */
export const contents = [
  { kind: 'block', type: 'ocb_tuple', extraState: { itemCount: 2 } },
  { kind: 'block', type: 'ocb_unpack', extraState: { count: 2 }, fields: { VAR0: { name: 'x' }, VAR1: { name: 'y' } } },
  { kind: 'block', type: 'ocb_try_except' },
  { kind: 'block', type: 'ocb_try_finally' },
  { kind: 'block', type: 'ocb_with', fields: { NAME: 'f' } },
]
export const more = []

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.ocb_tuple.message0': 'tuple of %1',
    'block.ocb_tuple.tooltip': 'Values kept together in order, like a list that never changes: a position (x, y). (In Python, (a, b).)',
    'block.ocb_tuple.more': 'Add a value',
    'block.ocb_tuple.fewer': 'Remove a value',
    'block.ocb_unpack.message0': 'set %1 to %2',
    'block.ocb_unpack.tooltip': 'Set several variables at once from a tuple or list, one value each, in order. (In Python, x, y = pos.)',
    'block.ocb_unpack.more': 'Add a variable',
    'block.ocb_unpack.fewer': 'Remove a variable',
    'block.ocb_try_except.message0': 'try %1',
    'block.ocb_try_except.message1': 'if that fails %1 %2',
    'block.ocb_try_except.tooltip': 'Run the first blocks; if one of them fails with an error, stop there and run the second instead of ending the program. The box can name the error to catch, such as Exception as e. (In Python, try: and except:.)',
    'block.ocb_try_finally.message0': 'try %1',
    'block.ocb_try_finally.message1': 'then always %1',
    'block.ocb_try_finally.tooltip': 'Run the first blocks, then the second, even if the first fail or the program is stopped: for turning motors off at the end. (In Python, try: and finally:.)',
    'block.ocb_with.message0': 'with %1 as %2 %3',
    'block.ocb_with.tooltip': 'Use something that must be closed when done, such as a file, by this name; it is closed after the blocks inside. (In Python, with open(name) as f:.)',
  },
  es: {
    'block.ocb_tuple.message0': 'tupla de %1',
    'block.ocb_tuple.tooltip': 'Valores guardados juntos y en orden, como una lista que nunca cambia: una posición (x, y). (En Python, (a, b).)',
    'block.ocb_tuple.more': 'Añadir un valor',
    'block.ocb_tuple.fewer': 'Quitar un valor',
    'block.ocb_unpack.message0': 'fijar %1 a %2',
    'block.ocb_unpack.tooltip': 'Fija varias variables a la vez desde una tupla o una lista, un valor cada una, en orden. (En Python, x, y = pos.)',
    'block.ocb_unpack.more': 'Añadir una variable',
    'block.ocb_unpack.fewer': 'Quitar una variable',
    'block.ocb_try_except.message0': 'intentar %1',
    'block.ocb_try_except.message1': 'si falla %1 %2',
    'block.ocb_try_except.tooltip': 'Ejecuta los primeros bloques; si uno falla con un error, para ahí y ejecuta los segundos en vez de terminar el programa. La casilla puede nombrar el error a atrapar, como Exception as e. (En Python, try: y except:.)',
    'block.ocb_try_finally.message0': 'intentar %1',
    'block.ocb_try_finally.message1': 'y después siempre %1',
    'block.ocb_try_finally.tooltip': 'Ejecuta los primeros bloques y después los segundos, aunque los primeros fallen o se pare el programa: para apagar los motores al final. (En Python, try: y finally:.)',
    'block.ocb_with.message0': 'con %1 como %2 %3',
    'block.ocb_with.tooltip': 'Usa algo que hay que cerrar al terminar, como un archivo, con este nombre; se cierra después de los bloques de dentro. (En Python, with open(nombre) as f:.)',
  },
}

// ------------------------------------------------------------ docstrings

/** A docstring's text as its block's comment: the lines' common indent taken off, blank lines at either end dropped. */
function clean(content) {
  const lines = content.split('\n')
  const rest = lines.slice(1)
  // (The last line is the closing quotes' indent, even when it is blank.)
  const margin = Math.min(...rest.filter((l, k) => l.trim() || k === rest.length - 1).map((l) => /^ */.exec(l)[0].length))
  const all = [lines[0].trim(), ...rest.map((l) => l.slice(margin).trimEnd())]
  while (all.length && !all[0]) all.shift()
  while (all.length && !all.at(-1)) all.pop()
  const common = Math.min(...all.filter(Boolean).map((l) => /^ */.exec(l)[0].length))
  return all.map((l) => l.slice(common)).join('\n')
}

/** A comment as a docstring, each line after the first indented as the code it opens; null for one that cannot be. */
function literal(text, indent) {
  if (!text.trim() || /"""|\\|"$|\t|\r/.test(text)) return null
  const lines = text.split('\n')
  if (lines.length === 1) return `"""${text}"""`
  return `"""${lines[0]}\n${lines.slice(1).map((l) => (l ? indent + l : '')).join('\n')}\n${indent}"""`
}

// --------------------------------------------------------- the way back

/** Items between brackets or after `=`, with the commas between them: the items, or null if they do not alternate. */
function items(nodes) {
  const out = nodes.filter((c, k) => k % 2 === 0)
  const commas = nodes.filter((c, k) => k % 2 === 1)
  if (commas.some((c) => c.name !== ',') || out.some((c) => c.name === ',' || c.name === '*' || c.text === '*')) return null
  return out
}

export const convert = {
  statements: {
    /** `x, y = pos` and `a, b = 1, 2`: "set x, y to". */
    AssignStatement(s, h) {
      const kids = s.children
      const op = kids.findIndex((c) => c.name === 'AssignOp')
      if (op < 3 || kids[op].text !== '=' || kids.slice(op + 1).some((c) => c.name === 'AssignOp')) return null
      const names = items(kids.slice(0, op))
      if (!names || names.some((c) => c.name !== 'VariableName') || new Set(names.map((c) => c.text)).size !== names.length) return null
      const values = items(kids.slice(op + 1))
      if (!values?.length || !this.pats.shadows.ocb_unpack) return null
      // (Several values: a tuple with no brackets, whose words are its own: blocks/typed.js.)
      const bare = { name: 'TupleExpression', bare: true, from: kids[op].to + /^\s*/.exec(this.source.slice(kids[op].to))[0].length, to: s.from + this.source.slice(s.from, s.to).trimEnd().length, children: values }
      const value = values.length === 1 ? this.value(values[0]) : this.tag(tupleOf(this, values), { node: bare })
      const fields = Object.fromEntries(names.map((c, k) => [`VAR${k}`, { id: this.variable(c.text) }]))
      return { type: 'ocb_unpack', extraState: { count: names.length }, fields, inputs: { VALUE: { block: value } } }
    },

    /** `try:` with one `except` (naming what it catches, or not), or with `finally`. */
    TryStatement(s, h) {
      const [word, first, ...rest] = s.children
      const last = rest.at(-1)
      if (word?.name !== 'try' || first?.name !== 'Body' || last?.name !== 'Body') return null
      // A comment above `except` or `finally`, or at the end of its line, has no place on the block: the try stays Python.
      const keyLine = h.lineAt(this.source, last.from)
      const lineEnd = this.source.indexOf('\n', last.from)
      const between = this.commentsIn(h.codeEnd(h.statementsOf(first)), lineEnd < 0 ? this.source.length : lineEnd)
      if (between.some((c) => c.ownLine || c.line === keyLine)) return null
      if (rest.length === 2 && rest[0].name === 'finally' && this.pats.shadows.ocb_try_finally) {
        return bodies(this, h, { type: 'ocb_try_finally' }, { TRY: first, FINALLY: last })
      }
      const header = rest.slice(1, -1)
      if (rest[0]?.name !== 'except' || header.some((c) => ['Body', 'except', 'else', 'finally'].includes(c.name)) || !this.pats.shadows.ocb_try_except) return null
      const caught = this.source.slice(rest[0].to, last.from).trim()
      return bodies(this, h, { type: 'ocb_try_except', fields: { CATCH: caught } }, { TRY: first, EXCEPT: last })
    },

    /** `with open(name) as f:` and `with thing:` (CodeAIR's flight recorder is its own block, first). */
    WithStatement(s, h) {
      const kids = s.children
      const body = kids.at(-1)
      let name = ''
      if (kids.length === 5 && kids[2].name === 'as' && kids[3].name === 'VariableName') name = kids[3].text
      else if (kids.length !== 3) return null
      if (body?.name !== 'Body' || !this.pats.shadows.ocb_with) return null
      const block = bodies(this, h, { type: 'ocb_with', fields: { NAME: name } }, { DO: body })
      block.inputs.THING = { block: this.value(kids[1]) }
      return block
    },
  },

  values: {
    /** `(a, b)`: "tuple of". */
    TupleExpression(u, h) {
      const inner = u.children.slice(1, -1)
      // `(a,)`: one item, its comma after it.
      const list = inner.at(-1)?.name === ',' ? items(inner.slice(0, -1)) : items(inner)
      return list && this.pats.shadows.ocb_tuple ? tupleOf(this, list) : null
    },
  },

  /** A docstring statement's text, as its function's or program's comment, or null for anything else. */
  docstring(s) {
    if (s.name !== 'ExpressionStatement' || s.children.length !== 1 || s.children[0].name !== 'String') return null
    const m = /^("""|''')([\s\S]*)\1$/.exec(s.children[0].text)
    if (!m || /\\|\t|\r/.test(m[2])) return null
    const text = clean(m[2])
    return text && literal(text, '') !== null ? text : null
  },
}

/** "tuple of" these values. */
function tupleOf(ctx, list) {
  const block = { type: 'ocb_tuple', extraState: { itemCount: list.length } }
  if (list.length) block.inputs = Object.fromEntries(list.map((c, k) => [`ITEM${k}`, { block: ctx.value(c) }]))
  return block
}

/** A block with these statement inputs, each from a body's statements. */
function bodies(ctx, h, block, inputs) {
  block.inputs = {}
  for (const [name, body] of Object.entries(inputs)) {
    const chain = ctx.chain(h.statementsOf(body))
    if (chain) block.inputs[name] = { block: chain }
  }
  return block
}

// ------------------------------------------------------------ the blocks

/** Define its blocks, their Python, and how a docstring is written again. */
export function install({ defineBlocks, value, body, Order, t, Blockly, need, createPlusField, createMinusField, provideDocstrings, freeName }) {
  /** + and - on a block's first row, for a mutator with `count_`, `min_` and `updateShape_` (as the print block's). */
  const plusMinus = (type, key, min, initial) => ({
    count_: initial,
    saveExtraState() {
      return { [key]: this.count_ }
    },
    loadExtraState(state) {
      this.updateShape_(Math.max(min, Number(state?.[key]) || min))
    },
    plus() {
      this.updateShape_(this.count_ + 1)
    },
    minus() {
      if (this.count_ > min) this.updateShape_(this.count_ - 1)
    },
    /** The - beside the +, while there is one to take away. */
    updateMinus_(row) {
      if (this.count_ > min && !this.getField('MINUS')) row.insertFieldAt(1, createMinusField(t(`block.${type}.fewer`)), 'MINUS')
      if (this.count_ <= min && this.getField('MINUS')) row.removeField('MINUS')
    },
  })

  // A tuple's values: ITEM0, ITEM1 ... one more for each +.
  Blockly.Extensions.registerMutator(
    'ocb_tuple_items',
    {
      ...plusMinus('ocb_tuple', 'itemCount', 0, 0),
      updateShape_(count) {
        while (this.count_ < count) this.appendValueInput(`ITEM${this.count_++}`)
        while (this.count_ > count) this.removeInput(`ITEM${--this.count_}`)
        this.updateMinus_(this.inputList[0])
      },
    },
    function () {
      this.inputList[0].insertFieldAt(0, createPlusField(t('block.ocb_tuple.more')), 'PLUS')
    },
  )

  // The names set: VAR0, VAR1 ... on the first row, a comma between; one more for each +.
  Blockly.Extensions.registerMutator(
    'ocb_unpack_names',
    {
      ...plusMinus('ocb_unpack', 'count', 2, 0),
      updateShape_(count) {
        const row = this.getInput('NAMES')
        while (this.count_ < count) {
          const k = this.count_++
          if (k) row.appendField(',', `COMMA${k}`)
          // A new name (the student's +) is a variable of its own; a saved block's names come with it.
          const name = this.isLoading_ ? null : freeName(this, ['x', 'y', 'z'][k] || `item${k}`)
          const field = new Blockly.FieldVariable(name)
          row.appendField(field, `VAR${k}`)
          if (name) field.setValue(Blockly.Variables.getOrCreateVariablePackage(this.workspace, null, name, '').getId())
        }
        while (this.count_ > count) {
          const k = --this.count_
          row.removeField(`VAR${k}`)
          if (k) row.removeField(`COMMA${k}`)
        }
        this.updateMinus_(row)
      },
      loadExtraState(state) {
        this.isLoading_ = true
        this.updateShape_(Math.max(2, Number(state?.count) || 2))
        this.isLoading_ = false
      },
    },
    function () {
      this.getInput('NAMES').insertFieldAt(0, createPlusField(t('block.ocb_unpack.more')), 'PLUS')
    },
  )

  const statements = (...names) => names.map((name) => ({ type: 'input_statement', name }))
  defineBlocks([
    {
      json: { type: 'ocb_tuple', args0: [{ type: 'input_dummy', name: 'EMPTY' }], inputsInline: true, output: null, style: 'extras_blocks', mutator: 'ocb_tuple_items' },
      python: (block, gen) => {
        const parts = Array.from({ length: block.count_ }, (_, k) => value(gen, block, `ITEM${k}`, 'None', Order.NONE))
        return [parts.length === 1 ? `(${parts[0]},)` : `(${parts.join(', ')})`, Order.ATOMIC]
      },
      byHand: true,
    },
    {
      json: {
        type: 'ocb_unpack',
        args0: [{ type: 'input_dummy', name: 'NAMES' }, { type: 'input_value', name: 'VALUE' }],
        inputsInline: true,
        previousStatement: null,
        nextStatement: null,
        style: 'extras_blocks',
        mutator: 'ocb_unpack_names',
      },
      python: (block, gen) => {
        const names = Array.from({ length: block.count_ }, (_, k) => gen.getVariableName(block.getFieldValue(`VAR${k}`)))
        if (!names.length) return ''
        return `${names.join(', ')} = ${value(gen, block, 'VALUE', 'point', Order.NONE)}\n`
      },
      byHand: true,
    },
    {
      json: {
        type: 'ocb_try_except',
        args0: statements('TRY'),
        args1: [{ type: 'field_input', name: 'CATCH', text: '', spellcheck: false }, ...statements('EXCEPT')],
        previousStatement: null,
        nextStatement: null,
        style: 'extras_blocks',
      },
      python: (block, gen) => {
        const caught = block.getFieldValue('CATCH').trim()
        return `try:\n${body(gen, block, 'TRY')}except${caught ? ` ${caught}` : ''}:\n${body(gen, block, 'EXCEPT')}`
      },
      byHand: true,
    },
    {
      json: { type: 'ocb_try_finally', args0: statements('TRY'), args1: statements('FINALLY'), previousStatement: null, nextStatement: null, style: 'extras_blocks' },
      python: (block, gen) => `try:\n${body(gen, block, 'TRY')}finally:\n${body(gen, block, 'FINALLY')}`,
      byHand: true,
    },
    {
      json: {
        type: 'ocb_with',
        args0: [{ type: 'input_value', name: 'THING' }, { type: 'field_input', name: 'NAME', text: 'f', spellcheck: false }, ...statements('DO')],
        previousStatement: null,
        nextStatement: null,
        style: 'extras_blocks',
      },
      python: (block, gen) => {
        const name = block.getFieldValue('NAME').trim()
        return `with ${value(gen, block, 'THING', 'open(name)', Order.NONE)}${name ? ` as ${name}` : ''}:\n${body(gen, block, 'DO')}`
      },
      byHand: true,
    },
  ])

  // A function's docstring goes after its `def` line; the program's, before its imports (generate.js).
  provideDocstrings((block, comment, code, kind, gen) => {
    const text = literal(comment, kind === 'module' ? '' : gen.INDENT)
    if (text === null) return null
    if (kind === 'module') {
      need(`docstring:${text}`)
      return code
    }
    // A function's block: "to do something", or a hat that writes a `def` (a state machine's state or task).
    if (!code.startsWith('def ')) return null
    const at = code.indexOf('\n') + 1
    return `${code.slice(0, at)}${gen.INDENT}${text}\n${code.slice(at)}`
  })
}
