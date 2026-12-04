/**
 * The Random library's blocks (libraries.js): Python's `random.randrange`,
 * which missions use to pick from a list (a list's positions start at 0) and
 * to choose a number in a range that leaves out its end.
 */
import { Order } from 'blockly/python'
import { defineBlocks, value } from './define.js'

/** The import Blockly's own random blocks write, under the same key, so it is written once. */
function importRandom(gen) {
  gen.definitions_.import_random = 'import random'
}

defineBlocks([
  {
    json: {
      type: 'random_below',
      args0: [{ type: 'input_value', name: 'STOP', check: 'Number' }],
      inputsInline: true,
      output: 'Number',
      style: 'random_blocks',
    },
    python: (block, gen) => {
      importRandom(gen)
      return [`random.randrange(${value(gen, block, 'STOP', '10')})`, Order.FUNCTION_CALL]
    },
  },
  {
    json: {
      type: 'random_range',
      args0: [
        { type: 'input_value', name: 'START', check: 'Number' },
        { type: 'input_value', name: 'STOP', check: 'Number' },
      ],
      inputsInline: true,
      output: 'Number',
      style: 'random_blocks',
    },
    python: (block, gen) => {
      importRandom(gen)
      return [`random.randrange(${value(gen, block, 'START', '0')}, ${value(gen, block, 'STOP', '10')})`, Order.FUNCTION_CALL]
    },
  },
])
