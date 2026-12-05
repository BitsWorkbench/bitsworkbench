/**
 * CodeAIR's Blue LEDs library (blocks/libraries.js), a part of its own that
 * loads the first time something needs it: toggling one of the eight blue
 * LEDs, and lighting several at once from a binary mask, as the Multitasking
 * missions blink them. The Lights category's "set blue LED" stays the
 * beginner's block. Its words come with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), so the app's own code stays in the first visit's part, unsplit.
 */

const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })

/** Its category's blocks, and its "more" drawer's (toolbox entries). */
export const contents = [
  { kind: 'block', type: 'codeair_led_toggle', inputs: { NUM: num(0) } },
  { kind: 'block', type: 'codeair_led_mask', inputs: { MASK: num(255), BRIGHT: num(50) } },
]
export const more = []

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.codeair_led_toggle.message0': '💡 toggle blue LED %1',
    'block.codeair_led_toggle.tooltip': 'Off if it was on, on if it was off: run it again and again to blink. (In Python, leds.toggle(0).)',
    'block.codeair_led_mask.message0': '💡 set blue LEDs %1 brightness to %2',
    'block.codeair_led_mask.tooltip': 'All eight at once, one bit each: 1 lights LED 0, 2 LED 1, 4 LED 2, up to 128 for LED 7. Add them up for several, 255 for all and 0 for none. (In Python, leds.set_mask(255, 50).)',
  },
  es: {
    'block.codeair_led_toggle.message0': '💡 alternar LED azul %1',
    'block.codeair_led_toggle.tooltip': 'Apagado si estaba encendido, encendido si estaba apagado: repítelo para parpadear. (En Python, leds.toggle(0).)',
    'block.codeair_led_mask.message0': '💡 poner LED azules %1 con brillo %2',
    'block.codeair_led_mask.tooltip': 'Los ocho a la vez, un bit cada uno: 1 enciende el LED 0, 2 el LED 1, 4 el LED 2, hasta 128 para el LED 7. Súmalos para varios, 255 para todos y 0 para ninguno. (En Python, leds.set_mask(255, 50).)',
  },
}

/** Define its blocks and their Python, with the kit's defineBlocks, value and need. */
export function install({ defineBlocks, value, need }) {
  const air = () => need('codeair', 'colors')
  defineBlocks([
    {
      json: {
        type: 'codeair_led_toggle',
        args0: [{ type: 'input_value', name: 'NUM', check: 'Number' }],
        previousStatement: null,
        nextStatement: null,
        style: 'blue_leds_blocks',
      },
      python: (block, gen) => {
        air()
        return `leds.toggle(${value(gen, block, 'NUM', '0')})\n`
      },
    },
    {
      json: {
        type: 'codeair_led_mask',
        args0: [
          { type: 'input_value', name: 'MASK', check: 'Number' },
          { type: 'input_value', name: 'BRIGHT', check: 'Number' },
        ],
        inputsInline: true,
        previousStatement: null,
        nextStatement: null,
        style: 'blue_leds_blocks',
      },
      python: (block, gen) => {
        air()
        return `leds.set_mask(${value(gen, block, 'MASK', '255')}, ${value(gen, block, 'BRIGHT', '50')})\n`
      },
      signature: ['bitmask', 'brightness'],
    },
  ])
}
