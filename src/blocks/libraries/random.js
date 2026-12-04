/**
 * The Random library (blocks/libraries.js), a part of its own that loads the
 * first time something needs it: Python's `random.randrange`, which missions
 * use to pick from a list (a list's positions start at 0) and to choose a
 * number in a range that leaves out its end. Its words come with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), so the app's own code stays in the first visit's part, unsplit.
 */

const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })

/** Its category's blocks, and its "more" drawer's (toolbox entries). */
export const contents = [{ kind: 'block', type: 'random_below', inputs: { STOP: num(10) } }]
export const more = [{ kind: 'block', type: 'random_range', inputs: { START: num(1), STOP: num(7) } }]

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.random_below.message0': '🎲 random number below %1',
    'block.random_below.tooltip': 'A whole number from 0 up to, but not including, this one: below 10 gives 0 to 9, every position of a list of ten. (In Python, random.randrange(10).)',
    'block.random_range.message0': '🎲 random number from %1 below %2',
    'block.random_range.tooltip': 'A whole number from the first up to, but not including, the second: from 1 below 7 rolls a die. (In Python, random.randrange(1, 7).)',
  },
  es: {
    'block.random_below.message0': '🎲 número al azar menor que %1',
    'block.random_below.tooltip': 'Un número entero desde 0 hasta este, sin incluirlo: menor que 10 da de 0 a 9, cada posición de una lista de diez. (En Python, random.randrange(10).)',
    'block.random_range.message0': '🎲 número al azar desde %1 menor que %2',
    'block.random_range.tooltip': 'Un número entero desde el primero hasta el segundo, sin incluirlo: desde 1 menor que 7 tira un dado. (En Python, random.randrange(1, 7).)',
  },
}

/** The import Blockly's own random blocks write, under the same key, so it is written once. */
function importRandom(gen) {
  gen.definitions_.import_random = 'import random'
}

/** Define its blocks and their Python, with the kit's defineBlocks, value and Order. */
export function install({ defineBlocks, value, Order }) {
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
}
