/**
 * The "more" drawers of the default palette's Logic, Math and Lists
 * (blocks/libraries.js DRAWERS): Python's own, for what missions write once
 * they go past the beginner's blocks. A conditional expression, min and max of
 * two values, abs, int, rounding to places, floor division, pi and the
 * trigonometry of radians, and a list's item at an index counted from 0, as
 * Python counts, with its copy and clear. A part of its own, loaded the first
 * time a drawer opens or Python needs it; its words come with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the kit).
 */

const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })
const block = (type, inputs) => (inputs ? { kind: 'block', type, inputs } : { kind: 'block', type })

/** Each category's drawer (toolbox entries), by the category's id. */
export const more = {
  // Blockly's own: `a if test else b`.
  logic: [block('logic_ternary')],
  math: [
    block('ocb_min_max', { A: num(1), B: num(2) }),
    block('ocb_abs', { NUM: num(5) }),
    block('ocb_int', { NUM: num(3.7) }),
    block('ocb_round_to', { NUM: num(3.14159), PLACES: num(2) }),
    block('ocb_floor_div', { A: num(7), B: num(2) }),
    block('ocb_pi'),
    block('ocb_trig', { NUM: num(0) }),
  ],
  lists: [block('ocb_item_at', { INDEX: num(0) }), block('ocb_set_item_at', { INDEX: num(0) }), block('ocb_list_copy'), block('ocb_list_clear')],
}

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.ocb_min_max.message0': 'the %1 of %2 and %3',
    'block.ocb_min_max.tooltip': 'The smaller or the larger of two numbers. (In Python, min(a, b) or max(a, b).)',
    'block.ocb_min_max.smaller': 'smaller',
    'block.ocb_min_max.larger': 'larger',
    'block.ocb_abs.message0': 'absolute value of %1',
    'block.ocb_abs.tooltip': 'The number without its minus sign: -5 gives 5. (In Python, abs(x).)',
    'block.ocb_int.message0': 'whole number part of %1',
    'block.ocb_int.tooltip': 'The number with its decimals cut off: 3.7 gives 3. (In Python, int(x), which also turns text such as "42" into a number.)',
    'block.ocb_round_to.message0': 'round %1 to %2 decimal places',
    'block.ocb_round_to.tooltip': 'Round to so many places after the point: 3.14159 to 2 places is 3.14. (In Python, round(x, 2).)',
    'block.ocb_floor_div.message0': '%1 ÷ %2 in whole numbers',
    'block.ocb_floor_div.tooltip': 'How many whole times the second number goes into the first: 7 in whole numbers of 2 is 3. (In Python, a // b.)',
    'block.ocb_pi.message0': 'π',
    'block.ocb_pi.tooltip': 'Pi, about 3.14159: a circle\'s distance around is pi times its width. (In Python, math.pi.)',
    'block.ocb_trig.message0': '%1 %2',
    'block.ocb_trig.tooltip': 'Sine, cosine and tangent take an angle in radians (a half turn is π); their inverses give one back. (In Python, math.sin(x) and the rest.)',
    'block.ocb_item_at.message0': 'in list %1 item at index %2',
    'block.ocb_item_at.tooltip': 'The item at this place in the list, counting from 0 as Python does: index 0 is the first item. (In Python, items[i].)',
    'block.ocb_set_item_at.message0': 'in list %1 set index %2 to %3',
    'block.ocb_set_item_at.tooltip': 'Put a new item at this place in the list, counting from 0 as Python does. (In Python, items[i] = x.)',
    'block.ocb_list_copy.message0': 'a copy of list %1',
    'block.ocb_list_copy.tooltip': 'A new list with the same items, so changing one leaves the other as it was. (In Python, items.copy().)',
    'block.ocb_list_clear.message0': 'empty list %1',
    'block.ocb_list_clear.tooltip': 'Take every item out of the list. (In Python, items.clear().)',
  },
  es: {
    'block.ocb_min_max.message0': 'el %1 de %2 y %3',
    'block.ocb_min_max.tooltip': 'El menor o el mayor de dos números. (En Python, min(a, b) o max(a, b).)',
    'block.ocb_min_max.smaller': 'menor',
    'block.ocb_min_max.larger': 'mayor',
    'block.ocb_abs.message0': 'valor absoluto de %1',
    'block.ocb_abs.tooltip': 'El número sin su signo menos: -5 da 5. (En Python, abs(x).)',
    'block.ocb_int.message0': 'parte entera de %1',
    'block.ocb_int.tooltip': 'El número sin sus decimales: 3.7 da 3. (En Python, int(x), que también convierte un texto como "42" en un número.)',
    'block.ocb_round_to.message0': 'redondear %1 a %2 decimales',
    'block.ocb_round_to.tooltip': 'Redondea a tantas cifras después del punto: 3.14159 a 2 cifras es 3.14. (En Python, round(x, 2).)',
    'block.ocb_floor_div.message0': '%1 ÷ %2 en números enteros',
    'block.ocb_floor_div.tooltip': 'Cuántas veces enteras cabe el segundo número en el primero: 7 entre 2 en números enteros es 3. (En Python, a // b.)',
    'block.ocb_pi.message0': 'π',
    'block.ocb_pi.tooltip': 'Pi, más o menos 3.14159: la vuelta de un círculo mide pi por su ancho. (En Python, math.pi.)',
    'block.ocb_trig.message0': '%1 %2',
    'block.ocb_trig.tooltip': 'Seno, coseno y tangente toman un ángulo en radianes (media vuelta es π); sus inversas devuelven uno. (En Python, math.sin(x) y las demás.)',
    'block.ocb_item_at.message0': 'en la lista %1 el elemento en el índice %2',
    'block.ocb_item_at.tooltip': 'El elemento en este lugar de la lista, contando desde 0 como Python: el índice 0 es el primero. (En Python, items[i].)',
    'block.ocb_set_item_at.message0': 'en la lista %1 poner en el índice %2 %3',
    'block.ocb_set_item_at.tooltip': 'Pone un elemento nuevo en este lugar de la lista, contando desde 0 como Python. (En Python, items[i] = x.)',
    'block.ocb_list_copy.message0': 'una copia de la lista %1',
    'block.ocb_list_copy.tooltip': 'Una lista nueva con los mismos elementos: si cambias una, la otra queda igual. (En Python, items.copy().)',
    'block.ocb_list_clear.message0': 'vaciar la lista %1',
    'block.ocb_list_clear.tooltip': 'Saca todos los elementos de la lista. (En Python, items.clear().)',
  },
}

/** The functions of the trig block, as Python's math module names them. */
const TRIG = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan']

/** Define its blocks and their Python, with the kit's defineBlocks, value and Order. */
export function install({ defineBlocks, value, Order, t }) {
  const importMath = (gen) => {
    gen.definitions_.import_math = 'import math'
  }
  const number = (name) => ({ type: 'input_value', name, check: 'Number' })
  const list = (name) => ({ type: 'input_value', name, check: 'Array' })
  defineBlocks([
    {
      json: {
        type: 'ocb_min_max',
        args0: [{ type: 'field_dropdown', name: 'OP', options: [[t('block.ocb_min_max.smaller'), 'min'], [t('block.ocb_min_max.larger'), 'max']] }, number('A'), number('B')],
        inputsInline: true,
        output: 'Number',
        style: 'math_blocks',
      },
      python: (block, gen) => [`${block.getFieldValue('OP')}(${value(gen, block, 'A', '0')}, ${value(gen, block, 'B', '0')})`, Order.FUNCTION_CALL],
    },
    {
      json: { type: 'ocb_abs', args0: [number('NUM')], output: 'Number', style: 'math_blocks' },
      python: (block, gen) => [`abs(${value(gen, block, 'NUM', '0')})`, Order.FUNCTION_CALL],
    },
    {
      json: { type: 'ocb_int', args0: [{ type: 'input_value', name: 'NUM' }], output: 'Number', style: 'math_blocks' },
      python: (block, gen) => [`int(${value(gen, block, 'NUM', '0')})`, Order.FUNCTION_CALL],
    },
    {
      json: { type: 'ocb_round_to', args0: [number('NUM'), number('PLACES')], inputsInline: true, output: 'Number', style: 'math_blocks' },
      python: (block, gen) => [`round(${value(gen, block, 'NUM', '0')}, ${value(gen, block, 'PLACES', '0')})`, Order.FUNCTION_CALL],
    },
    {
      json: { type: 'ocb_floor_div', args0: [number('A'), number('B')], inputsInline: true, output: 'Number', style: 'math_blocks' },
      python: (block, gen) => [`${value(gen, block, 'A', '0', Order.MULTIPLICATIVE)} // ${value(gen, block, 'B', '1', Order.MULTIPLICATIVE)}`, Order.MULTIPLICATIVE],
    },
    {
      json: { type: 'ocb_pi', output: 'Number', style: 'math_blocks' },
      python: (block, gen) => {
        importMath(gen)
        return ['math.pi', Order.MEMBER]
      },
    },
    {
      json: {
        type: 'ocb_trig',
        args0: [{ type: 'field_dropdown', name: 'OP', options: TRIG.map((f) => [f, f]) }, number('NUM')],
        inputsInline: true,
        output: 'Number',
        style: 'math_blocks',
      },
      python: (block, gen) => {
        importMath(gen)
        return [`math.${block.getFieldValue('OP')}(${value(gen, block, 'NUM', '0')})`, Order.FUNCTION_CALL]
      },
    },
    {
      json: { type: 'ocb_item_at', args0: [list('LIST'), number('INDEX')], inputsInline: true, output: null, style: 'list_blocks' },
      python: (block, gen) => [`${value(gen, block, 'LIST', 'items', Order.MEMBER)}[${value(gen, block, 'INDEX', '0')}]`, Order.MEMBER],
    },
    {
      json: {
        type: 'ocb_set_item_at',
        args0: [list('LIST'), number('INDEX'), { type: 'input_value', name: 'TO' }],
        inputsInline: true,
        previousStatement: null,
        nextStatement: null,
        style: 'list_blocks',
      },
      python: (block, gen) => `${value(gen, block, 'LIST', 'items', Order.MEMBER)}[${value(gen, block, 'INDEX', '0')}] = ${value(gen, block, 'TO', 'None')}\n`,
    },
    {
      json: { type: 'ocb_list_copy', args0: [list('LIST')], output: 'Array', style: 'list_blocks' },
      python: (block, gen) => [`${value(gen, block, 'LIST', 'items', Order.MEMBER)}.copy()`, Order.FUNCTION_CALL],
    },
    {
      json: { type: 'ocb_list_clear', args0: [list('LIST')], previousStatement: null, nextStatement: null, style: 'list_blocks' },
      python: (block, gen) => `${value(gen, block, 'LIST', 'items', Order.MEMBER)}.clear()\n`,
    },
  ])
}
