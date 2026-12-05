/**
 * The Time library (blocks/libraries.js), a part of its own that loads the
 * first time something needs it: the board's millisecond clock
 * (`time.ticks_ms`), the time between two of its readings
 * (`time.ticks_diff`), and a wait in milliseconds, as a game loop or a
 * reaction timer measures time. Its words come with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), so the app's own code stays in the first visit's part, unsplit.
 */

const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })
const get = (name) => ({ block: { type: 'variables_get', fields: { VAR: { name } } } })

/** Its category's blocks, and its "more" drawer's (toolbox entries). */
export const contents = [
  { kind: 'block', type: 'time_ticks_ms' },
  { kind: 'block', type: 'time_ticks_diff', inputs: { START: get('start_time'), END: get('end_time') } },
  { kind: 'block', type: 'time_sleep_ms', inputs: { MS: num(20) } },
]
export const more = []

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.time_ticks_ms.message0': '⏱️ milliseconds clock',
    'block.time_ticks_ms.tooltip': 'A clock that counts milliseconds. Read it twice and take the time between to measure how long something took. (In Python, time.ticks_ms().)',
    'block.time_ticks_diff.message0': '⏱️ milliseconds from %1 to %2',
    'block.time_ticks_diff.tooltip': 'How many milliseconds passed between two readings of the milliseconds clock, the earlier one first. Use this, not subtraction: the clock goes back to 0 now and then. (In Python, time.ticks_diff(end_time, start_time).)',
    'block.time_sleep_ms.message0': '⏳ wait %1 milliseconds',
    'block.time_sleep_ms.tooltip': 'Pause for this many thousandths of a second: 1000 is one second. (In Python, time.sleep_ms(20).)',
  },
  es: {
    'block.time_ticks_ms.message0': '⏱️ reloj de milisegundos',
    'block.time_ticks_ms.tooltip': 'Un reloj que cuenta milisegundos. Léelo dos veces y toma el tiempo entre ambas para medir cuánto tardó algo. (En Python, time.ticks_ms().)',
    'block.time_ticks_diff.message0': '⏱️ milisegundos de %1 a %2',
    'block.time_ticks_diff.tooltip': 'Cuántos milisegundos pasaron entre dos lecturas del reloj de milisegundos, la anterior primero. Usa esto, no una resta: el reloj vuelve a 0 de vez en cuando. (En Python, time.ticks_diff(end_time, start_time).)',
    'block.time_sleep_ms.message0': '⏳ esperar %1 milisegundos',
    'block.time_sleep_ms.tooltip': 'Pausa durante estas milésimas de segundo: 1000 es un segundo. (En Python, time.sleep_ms(20).)',
  },
}

/** Define its blocks and their Python, with the kit's defineBlocks, value, Order and need. */
export function install({ defineBlocks, value, Order, need }) {
  const time = () => need('time')
  const ms = (name) => ({ type: 'input_value', name, check: 'Number' })
  defineBlocks([
    {
      json: { type: 'time_ticks_ms', output: 'Number', style: 'ticks_blocks' },
      python: () => {
        time()
        return ['time.ticks_ms()', Order.FUNCTION_CALL]
      },
    },
    {
      json: { type: 'time_ticks_diff', args0: [ms('START'), ms('END')], inputsInline: true, output: 'Number', style: 'ticks_blocks' },
      python: (block, gen) => {
        time()
        return [`time.ticks_diff(${value(gen, block, 'END', '0')}, ${value(gen, block, 'START', '0')})`, Order.FUNCTION_CALL]
      },
    },
    {
      json: { type: 'time_sleep_ms', args0: [ms('MS')], previousStatement: null, nextStatement: null, style: 'ticks_blocks' },
      python: (block, gen) => {
        time()
        return `time.sleep_ms(${value(gen, block, 'MS', '20')})\n`
      },
    },
  ])
}
