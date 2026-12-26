/**
 * Blockly's own blocks, writing the Python a student would. the app is
 * blocks that grow into real Python, and Python comes back to blocks, so a
 * block writes what a student would type, not Blockly's defensive forms.
 */
import * as Blockly from 'blockly/core'
import { pythonGenerator, Order } from 'blockly/python'
import { value } from './define.js'
import { currentFlavor } from './context.js'
import { loops } from 'blockly/blocks'

// "forever" is a loop: without this, Blockly turns off a "break" or "continue"
// in one a moment after it is put there, and leaves it out of the Python.
loops.loopTypes.add('ocb_forever')

// Blockly unplugs what a comparison holds when its two sides are of different
// kinds. Python compares them, and a program's `x + 1 == "a"` stays as it is.
Blockly.Extensions.unregister('logic_compare')
Blockly.Extensions.register('logic_compare', () => {})

// `ball` and `BALL` are two variables in Python; Blockly would write one name for both.
const { getName } = Blockly.Names.prototype
Blockly.Names.prototype.getName = function (nameOrId, type) {
  if (type !== Blockly.Names.NameType.VARIABLE) return getName.call(this, nameOrId, type)
  const name = this.getNameForUserVariable(nameOrId) || nameOrId
  this.exact ??= new Map()
  if (!this.exact.has(name)) this.exact.set(name, this.getDistinctName(name, type))
  return this.exact.get(name)
}
const { reset } = Blockly.Names.prototype
Blockly.Names.prototype.reset = function () {
  reset.call(this)
  this.exact = new Map()
}

// MicroPython's strings have no `.title()`: "Title Case" there is the words'
// own, first letter up and the rest down.
const changeCase = pythonGenerator.forBlock.text_changeCase
pythonGenerator.forBlock.text_changeCase = (block, gen) => {
  if (currentFlavor() !== 'micropython' || block.getFieldValue('CASE') !== 'TITLECASE') return changeCase(block, gen)
  const text = value(gen, block, 'TEXT', "''", Order.MEMBER)
  return [`' '.join(w[:1].upper() + w[1:].lower() for w in ${text}.split(' '))`, Order.FUNCTION_CALL]
}

// Blockly: `x = (x if isinstance(x, Number) else 0) + 1`.
pythonGenerator.forBlock.math_change = (block, gen) => {
  const name = gen.getVariableName(block.getFieldValue('VAR'))
  const delta = value(gen, block, 'DELTA', '0', Order.NONE)
  // "change by -1" is `x -= 1`, as it would be typed.
  return /^-\d+(\.\d+)?$/.test(delta) ? `${name} -= ${delta.slice(1)}\n` : `${name} += ${delta}\n`
}

// Blockly, for three or more: `''.join([str(x) for x in [a, b, c]])`.
// Here every join is `'a' + str(b) + 'c'`: text as it is, anything else in str().
pythonGenerator.forBlock.text_join = (block, gen) => {
  const parts = []
  for (let i = 0; i < block.itemCount_; i++) {
    const target = block.getInputTargetBlock(`ADD${i}`)
    const code = gen.valueToCode(block, `ADD${i}`, Order.NONE) || "''"
    parts.push(target?.type === 'text' ? code : `str(${code})`)
  }
  if (!parts.length) return ["''", Order.ATOMIC]
  if (parts.length === 1) return [parts[0], Order.FUNCTION_CALL]
  return [parts.join(' + '), Order.ADDITIVE]
}

// Blockly imports math for every rounding, though `round(x)` is Python's own:
// the import is written only for rounding up or down (`math.ceil`, `math.floor`).
const mathRound = pythonGenerator.forBlock.math_round
pythonGenerator.forBlock.math_round = (block, gen) => {
  if (block.getFieldValue('OP') !== 'ROUND') return mathRound(block, gen)
  return [`round(${value(gen, block, 'NUM', '0', Order.NONE)})`, Order.FUNCTION_CALL]
}
