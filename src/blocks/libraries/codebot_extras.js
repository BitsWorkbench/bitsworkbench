/**
 * CodeBot's extras library (blocks/libraries.js), a part of its own that loads
 * the first time something needs it: the later missions' whole-sensor reads
 * and lights from a value. Both proximity sensors at once, at a power and
 * sensitivity; both sides' range, at a number of samples and a power; all
 * five line sensors at once, against a threshold, for a dark or a reflective
 * line; the whole accelerometer reading; and the proximity and user lights
 * set from a value a program works out (a detection, a count). Its words
 * come with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), so the app's own code stays in the first visit's part, unsplit.
 */

const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })
const bool = (b) => ({ shadow: { type: 'logic_boolean', fields: { BOOL: b } } })
const get = (name) => ({ block: { type: 'variables_get', fields: { VAR: { name } } } })

/** Its category's blocks, and its "more" drawer's (toolbox entries). */
export const contents = [
  { kind: 'block', type: 'codebot_prox_detect', inputs: { POWER: num(1), SENS: num(100) } },
  { kind: 'block', type: 'codebot_prox_leds_show', inputs: { VALUE: get('p') } },
  { kind: 'block', type: 'codebot_prox_range_both', inputs: { SAMPLES: num(4), POWER: num(1) } },
  { kind: 'block', type: 'codebot_ls_check', inputs: { THRESH: num(1000), REFLECTIVE: bool('FALSE') } },
  { kind: 'block', type: 'codebot_leds_user_show', inputs: { VALUE: get('count') } },
  { kind: 'block', type: 'codebot_accel_all' },
]
export const more = []

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.codebot_prox_detect.message0': '👀 proximity both sides, power %1 sensitivity %2',
    'block.codebot_prox_detect.tooltip': 'Whether each proximity sensor sees something, left and right at once, as a pair of True or False. Power is how bright the sensors shine, 1 to 8; sensitivity is how far they look, 0 to 100. (In Python, prox.detect(), the same as prox.detect(1, 100).)',
    'block.codebot_prox_leds_show.message0': '💡 proximity lights show %1',
    'block.codebot_prox_leds_show.tooltip': 'Light the two proximity lights from a pair of True or False, such as what the proximity sensors see, or a number: 0 is off, 1 left, 2 right, 3 both. (In Python, leds.prox(p).)',
    'block.codebot_prox_range_both.message0': '📏 proximity range both sides, samples %1 power %2',
    'block.codebot_prox_range_both.tooltip': 'How close something is to each proximity sensor, left and right, as a pair of numbers from 0 to 100, or -1 when nothing is there. More samples is more exact and slower; power is how bright the sensors shine, 0 to 8. (In Python, prox.range(), the same as prox.range(4, 1).)',
    'block.codebot_ls_check.message0': '〰️ line sensors, threshold %1 reflective line %2',
    'block.codebot_ls_check.tooltip': 'All five line sensors at once, far left first, as True where each sees a line: a reading past the threshold. Reflective is True for a shiny or white line on a dark floor. A threshold of 0 gives the raw readings instead. (In Python, ls.check(), the same as ls.check(1000, False).)',
    'block.codebot_leds_user_show.message0': '💡 user lights show %1',
    'block.codebot_leds_user_show.tooltip': 'Light the eight user lights from a number, 0 to 255, its bits one light each, or from a list of eight True or False. (In Python, leds.user(count).)',
    'block.codebot_accel_all.message0': '📐 accelerometer x, y, z',
    'block.codebot_accel_all.tooltip': 'All three tilt readings at once, as a tuple: set x, y and z from it in one go. (In Python, x, y, z = accel.read().)',
  },
  es: {
    'block.codebot_prox_detect.message0': '👀 proximidad a ambos lados, potencia %1 sensibilidad %2',
    'block.codebot_prox_detect.tooltip': 'Si cada sensor de proximidad ve algo, izquierdo y derecho a la vez, como un par de True o False. La potencia es cuánto brillan los sensores, de 1 a 8; la sensibilidad, hasta dónde miran, de 0 a 100. (En Python, prox.detect(), lo mismo que prox.detect(1, 100).)',
    'block.codebot_prox_leds_show.message0': '💡 luces de proximidad muestran %1',
    'block.codebot_prox_leds_show.tooltip': 'Enciende las dos luces de proximidad con un par de True o False, como lo que ven los sensores de proximidad, o con un número: 0 apagadas, 1 izquierda, 2 derecha, 3 ambas. (En Python, leds.prox(p).)',
    'block.codebot_prox_range_both.message0': '📏 distancia de proximidad a ambos lados, muestras %1 potencia %2',
    'block.codebot_prox_range_both.tooltip': 'Lo cerca que está algo de cada sensor de proximidad, izquierdo y derecho, como un par de números de 0 a 100, o -1 si no hay nada. Más muestras es más exacto y más lento; la potencia es cuánto brillan los sensores, de 0 a 8. (En Python, prox.range(), lo mismo que prox.range(4, 1).)',
    'block.codebot_ls_check.message0': '〰️ sensores de línea, umbral %1 línea reflectante %2',
    'block.codebot_ls_check.tooltip': 'Los cinco sensores de línea a la vez, el de más a la izquierda primero, con True donde cada uno ve una línea: una lectura que pasa el umbral. Reflectante es True para una línea brillante o blanca sobre un suelo oscuro. Un umbral de 0 da las lecturas sin convertir. (En Python, ls.check(), lo mismo que ls.check(1000, False).)',
    'block.codebot_leds_user_show.message0': '💡 luces de usuario muestran %1',
    'block.codebot_leds_user_show.tooltip': 'Enciende las ocho luces de usuario con un número, de 0 a 255, un bit por luz, o con una lista de ocho True o False. (En Python, leds.user(count).)',
    'block.codebot_accel_all.message0': '📐 acelerómetro x, y, z',
    'block.codebot_accel_all.tooltip': 'Las tres lecturas de inclinación a la vez, como una tupla: asigna x, y y z con ella de una vez. (En Python, x, y, z = accel.read().)',
  },
}

/** Define its blocks and their Python, with the kit's defineBlocks, value, Order and need. */
export function install({ defineBlocks, value, Order, need }) {
  const bot = () => need('botcore')
  const n = (name) => ({ type: 'input_value', name, check: 'Number' })
  const style = 'codebot_extras_blocks'
  const statement = { previousStatement: null, nextStatement: null, style }

  // A call's arguments, less those at the end that hold what the library takes
  // when they are left out (each block's `omit`), as students write the call:
  // prox.detect() rather than prox.detect(1, 100).
  const isNumber = (n) => (code) => /^-?[\d.]+$/.test(code) && Number(code) === n
  const args = (gen, block, slots) => {
    const codes = slots.map(([name, fallback]) => value(gen, block, name, fallback))
    while (codes.length && slots[codes.length - 1][2](codes[codes.length - 1])) codes.pop()
    return codes.join(', ')
  }

  defineBlocks([
    {
      json: { type: 'codebot_prox_detect', args0: [n('POWER'), n('SENS')], inputsInline: true, output: null, style },
      python: (block, gen) => {
        bot()
        return [`prox.detect(${args(gen, block, [['POWER', '1', isNumber(1)], ['SENS', '100', isNumber(100)]])})`, Order.FUNCTION_CALL]
      },
      // Left out, the library's power is 1 and its sensitivity 100 (botcore.py Proximity.detect).
      omit: { POWER: 1, SENS: 100 },
      signature: ['power', 'sens'],
    },
    {
      json: { type: 'codebot_prox_leds_show', args0: [{ type: 'input_value', name: 'VALUE' }], ...statement },
      python: (block, gen) => {
        bot()
        return `leds.prox(${value(gen, block, 'VALUE', '0')})\n`
      },
    },
    {
      json: { type: 'codebot_prox_range_both', args0: [n('SAMPLES'), n('POWER')], inputsInline: true, output: null, style },
      python: (block, gen) => {
        bot()
        return [`prox.range(${args(gen, block, [['SAMPLES', '4', isNumber(4)], ['POWER', '1', isNumber(1)]])})`, Order.FUNCTION_CALL]
      },
      // Left out, the library takes 4 samples at power 1 (botcore.py Proximity.range).
      omit: { SAMPLES: 4, POWER: 1 },
      signature: ['samples', 'power'],
    },
    {
      json: { type: 'codebot_ls_check', args0: [n('THRESH'), { type: 'input_value', name: 'REFLECTIVE', check: 'Boolean' }], inputsInline: true, output: null, style },
      python: (block, gen) => {
        bot()
        return [`ls.check(${args(gen, block, [['THRESH', '1000', isNumber(1000)], ['REFLECTIVE', 'False', (code) => code === 'False']])})`, Order.FUNCTION_CALL]
      },
      // Left out, the library's threshold is 1000 and the line dark (botcore.py LineSensors.check).
      omit: { THRESH: 1000, REFLECTIVE: true },
      signature: ['thresh', 'is_reflective'],
    },
    {
      json: { type: 'codebot_leds_user_show', args0: [{ type: 'input_value', name: 'VALUE' }], ...statement },
      python: (block, gen) => {
        bot()
        return `leds.user(${value(gen, block, 'VALUE', '0')})\n`
      },
    },
    {
      json: { type: 'codebot_accel_all', output: null, style },
      python: () => {
        bot()
        return ['accel.read()', Order.FUNCTION_CALL]
      },
    },
  ])
}
