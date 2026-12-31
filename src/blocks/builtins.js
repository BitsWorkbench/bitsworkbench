/**
 * Blockly's own blocks, writing the Python a student would. the app is
 * blocks that grow into real Python, and Python comes back to blocks, so a
 * block writes what a student would type, not Blockly's defensive forms.
 */
import * as Blockly from 'blockly/core'
import { pythonGenerator, Order } from 'blockly/python'
import { value } from './define.js'
import { currentFlavor } from './context.js'
import { freeName } from './typed.js'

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
// An empty slot adds nothing, so it writes nothing (not `str('')`): dropping
// **num** into the first of two slots is `str(num)`, as a student would type it.
pythonGenerator.forBlock.text_join = (block, gen) => {
  const parts = []
  for (let i = 0; i < block.itemCount_; i++) {
    const target = block.getInputTargetBlock(`ADD${i}`)
    if (!target) continue
    const code = gen.valueToCode(block, `ADD${i}`, Order.NONE) || "''"
    parts.push(target.type === 'text' ? code : `str(${code})`)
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

// + on a function gives it an input of a name of its own. And − takes that
// input's value off its calls: Blockly would take off their last.
for (const type of ['procedures_defnoreturn', 'procedures_defreturn']) {
  const { init } = Blockly.Blocks[type]
  Blockly.Blocks[type].init = function () {
    init.call(this)
    const { minus } = this
    this.plus = () => {
      const name = Blockly.Variables.generateUniqueNameFromOptions(Blockly.Procedures.DEFAULT_ARG, this.argData_.map(({ model }) => model.getName()))
      this.addArg_(freeName(this, name))
      Blockly.Procedures.mutateCallers(this)
    }
    this.minus = (argId) => {
      const at = this.argData_.findIndex((input) => input.argId === argId)
      const calls = Blockly.Procedures.getCallers(this.getFieldValue('NAME'), this.workspace).map((call) => {
        const values = this.argData_.slice(at).map((_, i) => call.getInput(`ARG${at + i}`)?.connection.targetConnection)
        values.forEach((value) => value?.disconnect())
        return [call, values.slice(1)]
      })
      minus.call(this, argId)
      for (const [call, values] of calls) values.forEach((value, i) => value && call.getInput(`ARG${at + i}`)?.connection.connect(value))
    }
  }
}
