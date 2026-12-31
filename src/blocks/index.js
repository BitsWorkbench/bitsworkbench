/** Registering every block definition, once, at startup. */
import './locale.js'
import 'blockly/blocks'
// Swaps the gear-and-bubble mutators (if/else if, join, list, function
// inputs) for plain + and - buttons on the block. Dragging tiny blocks around
// inside a bubble is where young students and teachers got stuck.
import '@blockly/block-plus-minus'
import { pythonGenerator, Order } from 'blockly/python'

// Four spaces, so the code in the Python tab looks like the Python students
// will go on to write by hand.
pythonGenerator.INDENT = '    '
// A block's comment is written as the student wrote it, not re-wrapped, so
// it comes back the same from Python.
pythonGenerator.COMMENT_WRAP = Infinity

import './builtins.js'
import './comments.js'
import './basics.js'
import './codex.js'
import './codebot.js'
import './codeair.js'
import './radio.js'
import './pins.js'
import './module-calls.js'
// A library's part, when it loads, defines its blocks with these (libraries.js).
import * as Blockly from 'blockly/core'
import { defineBlocks, value, body } from './define.js'
import { need } from './context.js'
import { provideDocstrings } from './comments.js'
import { createPlusField } from '@blockly/block-plus-minus/src/field_plus.js'
import { createMinusField } from '@blockly/block-plus-minus/src/field_minus.js'
import { freeName } from './typed.js'
import { addStrings, t } from '../i18n/index.js'
import { provideLibraryKit } from './libraries.js'
provideLibraryKit({ defineBlocks, value, body, Order, addStrings, t, Blockly, need, createPlusField, createMinusField, provideDocstrings, freeName })
// Blocks saved by an earlier version load as today's.
import './upgrade.js'

// The + and − blocks take away what typing an input's name made on the way (`s`, `sp`, `spe` for
// `speed`) with a call Blockly no longer has: without it the name's editor never closes.
Blockly.Workspace.prototype.deleteVariableById ??= function (id) {
  const map = this.getVariableMap()
  const variable = map.getVariableById(id)
  if (variable && !Blockly.Variables.getVariableUsesById(this, id).length) map.deleteVariable(variable)
}

export { toolboxFor } from './toolbox.js'
export { cuteTheme } from './theme.js'
export { generatePython, generateWithLines, savedBlocks, highlightPython, devicesUsed, boardOfPython } from './generate.js'
