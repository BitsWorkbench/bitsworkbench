/**
 * Calling a function from another of the student's files: "safety: button
 * arm" for `button_arm()` from safety.py, a statement or, for a function that
 * returns a value, a value. Each writes its call and `from safety import *`
 * at the top of the program, as the student's Python would have it. The
 * Functions category offers one for each function of the folder's other
 * files (modules.js), and Python back to blocks finds them
 * (convert/to-blocks.js).
 */
import * as Blockly from 'blockly/core'
import { Order } from 'blockly/python'
import { defineBlocks } from './define.js'
import { need } from './context.js'
import { t } from '../i18n/index.js'
import { projectModules } from './modules.js'
import { programNames, takenFrom, typedOf } from './typed.js'

export const MODULE_CALL = 'ocb_module_call'
export const MODULE_CALL_VALUE = 'ocb_module_call_value'

/** A function's name as its block says it: `button_arm` is "button arm", as Blockly's own function blocks have it. */
export const spoken = (name) => name.replace(/(?<=[A-Za-z0-9])_(?=[A-Za-z0-9])/g, ' ')

Blockly.Extensions.registerMutator('ocb_module_call_shape', {
  module_: '',
  name_: '',
  params_: [],
  saveExtraState() {
    return { module: this.module_, name: this.name_, params: [...this.params_] }
  },
  loadExtraState(state) {
    this.setCall_(String(state?.module ?? ''), String(state?.name ?? ''), Array.isArray(state?.params) ? state.params.map(String) : [])
  },
  /** The function it calls, and an input for each of its parameters. */
  setCall_(module, name, params) {
    this.module_ = module
    this.name_ = name
    this.params_ = params
    this.setFieldValue(`${module}: ${spoken(name)}`, 'LABEL')
    for (let i = 0; this.getInput(`ARG${i}`); i++) this.removeInput(`ARG${i}`)
    params.forEach((p, i) => this.appendValueInput(`ARG${i}`).setAlign(Blockly.inputs.Align.RIGHT).appendField(p))
    this.setInputsInline(params.length > 0 && params.length < 3)
  },
})

/** The call's Python, and the import it needs. */
function callCode(block, gen) {
  // It runs on the board as the student's own Python does, under the board's import (generate.js).
  need('python', `line:from ${block.module_} import *`)
  const args = block.params_.map((_, i) => gen.valueToCode(block, `ARG${i}`, Order.NONE) || 'None')
  return `${block.name_}(${args.join(', ')})`
}

defineBlocks([
  {
    json: {
      type: 'ocb_module_call',
      message0: '%1',
      args0: [{ type: 'field_label', name: 'LABEL', text: '' }],
      previousStatement: null,
      nextStatement: null,
      style: 'procedure_blocks',
      mutator: 'ocb_module_call_shape',
    },
    python: (block, gen) => `${callCode(block, gen)}\n`,
    byHand: true,
  },
  {
    json: {
      type: 'ocb_module_call_value',
      message0: '%1',
      args0: [{ type: 'field_label', name: 'LABEL', text: '' }],
      output: null,
      style: 'procedure_blocks',
      mutator: 'ocb_module_call_shape',
    },
    python: (block, gen) => [callCode(block, gen), Order.FUNCTION_CALL],
    byHand: true,
  },
])

/** A call block's JSON for a function of a module: in the palette, and from Python. */
export function moduleCallBlock(module, fn) {
  return { type: fn.returns ? MODULE_CALL_VALUE : MODULE_CALL, extraState: { module, name: fn.name, params: fn.params } }
}

/**
 * The Functions category: Blockly's own (make a function, call the program's
 * own), then each of the folder's other files with a block for each of its
 * functions. Not one whose name the program has for something of its own: the
 * call would reach that.
 */
export function functionsFlyout(workspace) {
  const items = Blockly.Procedures.flyoutCategory(workspace)
  const own = programNames(workspace)
  for (const [module, all] of projectModules()) {
    const fns = all.filter((fn) => !own.has(fn.name) && !takenFrom(typedOf(workspace), module, fn.name))
    if (!fns.length) continue
    items.push({ kind: 'label', text: t('functions.fromFile', { file: `${module}.py` }) })
    for (const fn of fns) items.push({ kind: 'block', ...moduleCallBlock(module, fn) })
  }
  return items
}
