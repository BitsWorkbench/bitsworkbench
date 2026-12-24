/** Blocks every board shares: starting, waiting, repeating, printing. */
import { Order } from 'blockly/python'
import { registerFieldMultilineInput } from '@blockly/field-multilineinput'
import { parser } from '@lezer/python'
import { msg, defineBlocks, value, body } from './define.js'

registerFieldMultilineInput()
import { need, currentFlavor } from './context.js'
import { t } from '../i18n/index.js'
import * as Blockly from 'blockly/core'
import { loops } from 'blockly/blocks'
// forever is a loop: break and continue inside it are allowed, and write
// their code (Blockly greys them out anywhere but a loop it knows).
loops.loopTypes.add('ocb_forever')
// The + and - the join and list blocks have (blocks/index.js), for print's values.
import { createPlusField } from '@blockly/block-plus-minus/src/field_plus.js'
import { createMinusField } from '@blockly/block-plus-minus/src/field_minus.js'

/**
 * The print block's values: TEXT, then TEXT1, TEXT2 ... one more for each +.
 * A print of one value saves as it always did, with no extra state.
 */
Blockly.Extensions.registerMutator(
  'ocb_print_items',
  {
    itemCount_: 1,
    saveExtraState() {
      return this.itemCount_ > 1 ? { itemCount: this.itemCount_ } : null
    },
    loadExtraState(state) {
      this.updateShape_(Math.max(1, Number(state?.itemCount) || 1))
    },
    updateShape_(count) {
      if (count === this.itemCount_) return
      while (this.itemCount_ < count) this.appendValueInput(`TEXT${this.itemCount_++}`)
      while (this.itemCount_ > count) this.removeInput(`TEXT${--this.itemCount_}`)
      // One value sits at the block's edge, as it always has; more go in a row.
      this.setInputsInline(this.itemCount_ > 1)
      const row = this.getInput('TEXT')
      if (this.itemCount_ > 1 && !this.getField('MINUS')) row.insertFieldAt(1, createMinusField(t('block.ocb_print.fewer')), 'MINUS')
      if (this.itemCount_ < 2 && this.getField('MINUS')) row.removeField('MINUS')
    },
    plus() {
      this.updateShape_(this.itemCount_ + 1)
    },
    minus() {
      if (this.itemCount_ > 1) this.updateShape_(this.itemCount_ - 1)
    },
  },
  function () {
    this.getInput('TEXT').insertFieldAt(0, createPlusField(t('block.ocb_print.more')), 'PLUS')
  },
)

export const COLOR_CHOICES = [
  [msg('block.opt.red'), 'RED'],
  [msg('block.opt.orange'), 'ORANGE'],
  [msg('block.opt.yellow'), 'YELLOW'],
  [msg('block.opt.green'), 'GREEN'],
  [msg('block.opt.dark_green'), 'DARK_GREEN'],
  [msg('block.opt.cyan'), 'CYAN'],
  [msg('block.opt.blue'), 'BLUE'],
  [msg('block.opt.dark_blue'), 'DARK_BLUE'],
  [msg('block.opt.purple'), 'PURPLE'],
  [msg('block.opt.magenta'), 'MAGENTA'],
  [msg('block.opt.pink'), 'PINK'],
  [msg('block.opt.brown'), 'BROWN'],
  [msg('block.opt.white'), 'WHITE'],
  [msg('block.opt.gray'), 'GRAY'],
  [msg('block.opt.light_gray'), 'LIGHT_GRAY'],
  [msg('block.opt.off_black'), 'BLACK'],
  // The screen's see-through colour (colors.py): text drawn on what is there.
  [msg('block.opt.transparent'), 'TRANSPARENT'],
]

defineBlocks([
  {
    json: {
      type: 'ocb_on_start',
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      style: 'start_hat',
      helpUrl: '',
    },
    python: (block, gen) => {
      headerNeeds(block)
      // The body is written at top level, so peel off exactly one indent step.
      return gen.statementToCode(block, 'DO').replace(new RegExp(`^${gen.INDENT}`, 'gm'), '')
    },
  },

  {
    json: {
      type: 'ocb_forever',
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      style: 'loop_hat',
    },
    python: (block, gen) => {
      headerNeeds(block)
      return `while True:\n${body(gen, block)}`
    },
  },

  {
    json: {
      type: 'ocb_wait',
      args0: [{ type: 'input_value', name: 'SECS', check: 'Number' }],
      previousStatement: null,
      nextStatement: null,
      style: 'basics_blocks',
    },
    python: (block, gen) => {
      need('time')
      return `time.sleep(${value(gen, block, 'SECS', '1', Order.NONE)})\n`
    },
  },

  // Not in the palette (waits are in seconds, fractions welcome); kept so a
  // saved program that has one still loads and runs.
  {
    json: {
      type: 'ocb_wait_ms',
      args0: [{ type: 'input_value', name: 'MS', check: 'Number' }],
      previousStatement: null,
      nextStatement: null,
      style: 'basics_blocks',
    },
    python: (block, gen) => {
      need('time')
      return `time.sleep(${value(gen, block, 'MS', '100', Order.NONE)} / 1000)\n`
    },
  },

  {
    // One value, or more with its +: `print("Left:", left, "mm")`.
    json: {
      type: 'ocb_print',
      args0: [{ type: 'input_value', name: 'TEXT' }],
      previousStatement: null,
      nextStatement: null,
      style: 'basics_blocks',
      mutator: 'ocb_print_items',
    },
    python: (block, gen) => {
      const items = [value(gen, block, 'TEXT', "''", Order.NONE)]
      for (let k = 1; k < block.itemCount_; k++) items.push(value(gen, block, `TEXT${k}`, "''", Order.NONE))
      return `print(${items.join(', ')})\n`
    },
  },

  // A value block run for what it does, its answer unused: `buttons.was_pressed(0)`
  // on its own clears a press. Not in the palette: it comes from Python.
  {
    json: {
      type: 'ocb_value_statement',
      args0: [{ type: 'input_value', name: 'VALUE' }],
      previousStatement: null,
      nextStatement: null,
      style: 'basics_blocks',
    },
    python: (block, gen) => `${value(gen, block, 'VALUE', 'None', Order.NONE)}\n`,
  },

  {
    json: {
      type: 'ocb_color',
      message0: '%1',
      args0: [{ type: 'field_dropdown', name: 'COLOR', options: COLOR_CHOICES }],
      output: null,
      style: 'lights_blocks',
    },
    python: (block) => [block.getFieldValue('COLOR'), Order.ATOMIC],
  },

  {
    json: {
      type: 'ocb_rgb',
      args0: [
        { type: 'input_value', name: 'R', check: 'Number' },
        { type: 'input_value', name: 'G', check: 'Number' },
        { type: 'input_value', name: 'B', check: 'Number' },
      ],
      inputsInline: true,
      output: null,
      style: 'lights_blocks',
    },
    python: (block, gen) => {
      const r = value(gen, block, 'R', '0', Order.NONE)
      const g = value(gen, block, 'G', '0', Order.NONE)
      const b = value(gen, block, 'B', '0', Order.NONE)
      return [`(${r}, ${g}, ${b})`, Order.ATOMIC]
    },
  },

  {
    json: {
      type: 'ocb_seconds_since_start',
      output: 'Number',
      style: 'basics_blocks',
    },
    // MicroPython has no time.monotonic(); its clock is time.ticks_ms().
    python: () => {
      need('time')
      return currentFlavor() === 'micropython' ? ['time.ticks_ms() / 1000', Order.MULTIPLICATIVE] : ['time.monotonic()', Order.FUNCTION_CALL]
    },
  },

  // Python with no block of its own: typed into the block, or kept from
  // Python that came back to blocks. Any number of lines.
  {
    json: {
      type: 'ocb_python',
      args0: [{ type: 'field_multilinetext', name: 'CODE', text: 'print("hi")', spellcheck: false }],
      previousStatement: null,
      nextStatement: null,
      style: 'python_blocks',
    },
    python: (block) => {
      greyNeeds(block)
      return `${block.getFieldValue('CODE')}\n`
    },
  },
  // A step left for the student, from a mission's CodeTrek: a placeholder
  // that runs as nothing, saying what goes there. In Python, `pass  # TODO:
  // what to do`. Not in the palette: it comes in with the code around it.
  {
    json: {
      type: 'ocb_todo',
      args0: [{ type: 'field_input', name: 'TEXT', text: '', spellcheck: false }],
      previousStatement: null,
      nextStatement: null,
      style: 'trek_blocks',
    },
    // Where the student's own Python goes, on the board: it gets the board's import, as grey Python does.
    python: (block) => {
      need('python')
      return `pass  # TODO: ${block.getFieldValue('TEXT')}\n`
    },
  },
  {
    json: {
      type: 'ocb_python_value',
      args0: [{ type: 'field_input', name: 'CODE', text: 'pow(2, 3)', spellcheck: false }],
      output: null,
      style: 'python_blocks',
    },
    // Bracketed where the code around it binds tighter, unless it is one
    // piece already (a name, a call, a string): `2 * (a + b)` stays right.
    python: (block) => {
      greyNeeds(block)
      const code = block.getFieldValue('CODE')
      return [code, isAtom(code) ? Order.ATOMIC : Order.NONE]
    },
  },
])

/**
 * What a grey block's Python needs. It runs on the board, so it gets the
 * board's own import (generate.js). And Python that came back to blocks keeps,
 * in its `data`, the import lines at the top of the program it was in that it
 * runs with (`from flight import *`): those are written in the header, never
 * as a grey block of their own (convert/to-blocks.js).
 */
function greyNeeds(block) {
  need('python')
  headerNeeds(block)
}

/**
 * The import lines a block keeps in its `data` (`header`), written in the
 * program's header: a grey block's (greyNeeds), and those "on start" or
 * "forever" keep for a program that states an import no block writes yet
 * (`import radio` before the code that uses it: convert/to-blocks.js).
 */
function headerNeeds(block) {
  let data
  try {
    data = JSON.parse(block.data || 'null')
  } catch {
    return
  }
  const lines = data?.header
  if (Array.isArray(lines)) for (const line of lines) if (typeof line === 'string') need(`line:${line}`)
  // A program typed with no `motors.enable(...)`, made into blocks: the blocks add none (generate.js setupLines).
  if (data?.motorsAsTyped === true) need('motors_as_typed')
}

/** One piece of Python that never needs brackets around it. */
function isAtom(code) {
  const top = parser.parse(code).topNode.firstChild?.firstChild
  return !!top && top.from === 0 && top.to === code.trim().length && ATOMS.has(top.name)
}

const ATOMS = new Set([
  'VariableName', 'CallExpression', 'MemberExpression', 'SubscriptExpression', 'Number', 'String',
  'FormatString', 'Boolean', 'None', 'ParenthesizedExpression', 'ArrayExpression', 'DictionaryExpression',
  'TupleExpression', 'SetExpression', 'ArrayComprehensionExpression', 'DictionaryComprehensionExpression',
])
