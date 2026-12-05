/**
 * CodeX's extras library (blocks/libraries.js), a part of its own that loads
 * the first time something needs it: what the later missions read and draw
 * past the default categories' blocks. The screen's size and the colour at a
 * point, filling the screen with a colour or a picture, all four pixels at
 * once from a list, the pixels' brightness from a number a program works
 * out, the whole accelerometer reading as one value, and the light sensor's
 * raw reading. Its words come with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), so the app's own code stays in the first visit's part, unsplit.
 */

const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })
const col = (name) => ({ shadow: { type: 'ocb_color', fields: { COLOR: name } } })
const fourColours = {
  block: {
    type: 'lists_create_with',
    extraState: { itemCount: 4 },
    inputs: { ADD0: col('RED'), ADD1: col('GREEN'), ADD2: col('BLUE'), ADD3: col('YELLOW') },
  },
}

/** Its category's blocks, and its "more" drawer's (toolbox entries). */
export const contents = [
  { kind: 'block', type: 'codex_screen_size' },
  { kind: 'block', type: 'codex_display_fill', inputs: { IMAGE: col('BLUE') } },
  { kind: 'block', type: 'codex_pixels_set_all', inputs: { COLORS: fourColours } },
  // Its brightness a variable: a number there is the Lights category's fill block.
  { kind: 'block', type: 'codex_pixels_fill_bright', inputs: { COLOR: col('WHITE'), BRIGHT: { block: { type: 'variables_get', fields: { VAR: { name: 'level' } } } } } },
  { kind: 'block', type: 'codex_accel_all' },
  { kind: 'block', type: 'codex_light_raw' },
]
export const more = [{ kind: 'block', type: 'codex_get_pixel', inputs: { X: num(120), Y: num(120) } }]

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.codex_screen_size.message0': '📐 screen %1',
    'block.codex_screen_size.tooltip': 'How wide or tall the screen is, in pixels: 240 each way. Half of it is the middle. (In Python, display.width.)',
    'block.codex_screen_size.width': 'width',
    'block.codex_screen_size.height': 'height',
    'block.codex_display_fill.message0': '🖼️ fill the screen with %1',
    'block.codex_display_fill.tooltip': 'Fill the whole screen with one colour, or show a picture over all of it. (In Python, display.fill(BLUE).)',
    'block.codex_pixels_set_all.message0': '🌈 set the pixels to %1',
    'block.codex_pixels_set_all.tooltip': 'All four pixels at once, from a list of four colours: the first for pixel 0, then 1, 2 and 3. (In Python, pixels.set([RED, GREEN, BLUE, YELLOW]).)',
    'block.codex_pixels_fill_bright.message0': '💡 fill pixels with %1 brightness %2',
    'block.codex_pixels_fill_bright.tooltip': 'Light all four pixels in one colour, at a brightness from 0 to 100 that can come from a variable or a sum. (In Python, pixels.fill(WHITE, brightness=level).)',
    'block.codex_accel_all.message0': '📐 accelerometer x, y, z',
    'block.codex_accel_all.tooltip': 'All three tilt readings at once, as a tuple: set x, y and z from it in one go. (In Python, val = accel.read().)',
    'block.codex_light_raw.message0': '🔆 raw light reading',
    'block.codex_light_raw.tooltip': 'The light sensor\'s own number, before it is turned into lux: bigger is brighter. (In Python, light.read().)',
    'block.codex_get_pixel.message0': '🎨 screen colour at x %1 y %2',
    'block.codex_get_pixel.tooltip': 'The colour of one pixel on the screen, as a number. (In Python, display.get_pixel(120, 120).)',
  },
  es: {
    'block.codex_screen_size.message0': '📐 %1 de la pantalla',
    'block.codex_screen_size.tooltip': 'Lo ancha o alta que es la pantalla, en píxeles: 240 en cada sentido. La mitad es el centro. (En Python, display.width.)',
    'block.codex_screen_size.width': 'ancho',
    'block.codex_screen_size.height': 'alto',
    'block.codex_display_fill.message0': '🖼️ llenar la pantalla con %1',
    'block.codex_display_fill.tooltip': 'Llena toda la pantalla con un color, o muestra una imagen sobre toda ella. (En Python, display.fill(BLUE).)',
    'block.codex_pixels_set_all.message0': '🌈 poner los píxeles a %1',
    'block.codex_pixels_set_all.tooltip': 'Los cuatro píxeles a la vez, con una lista de cuatro colores: el primero para el píxel 0, luego el 1, el 2 y el 3. (En Python, pixels.set([RED, GREEN, BLUE, YELLOW]).)',
    'block.codex_pixels_fill_bright.message0': '💡 llenar los píxeles de %1 con brillo %2',
    'block.codex_pixels_fill_bright.tooltip': 'Enciende los cuatro píxeles de un color, con un brillo de 0 a 100 que puede venir de una variable o de una suma. (En Python, pixels.fill(WHITE, brightness=level).)',
    'block.codex_accel_all.message0': '📐 acelerómetro x, y, z',
    'block.codex_accel_all.tooltip': 'Las tres lecturas de inclinación a la vez, como una tupla: asigna x, y y z con ella de una vez. (En Python, val = accel.read().)',
    'block.codex_light_raw.message0': '🔆 lectura de luz sin convertir',
    'block.codex_light_raw.tooltip': 'El número propio del sensor de luz, antes de convertirlo en lux: más grande es más brillante. (En Python, light.read().)',
    'block.codex_get_pixel.message0': '🎨 color de la pantalla en x %1 y %2',
    'block.codex_get_pixel.tooltip': 'El color de un píxel de la pantalla, como un número. (En Python, display.get_pixel(120, 120).)',
  },
}

/** Define its blocks and their Python, with the kit's defineBlocks, value, Order, t and need. */
export function install({ defineBlocks, value, Order, t, need }) {
  const codex = () => need('codex', 'colors')
  const n = (name) => ({ type: 'input_value', name, check: 'Number' })
  const statement = { previousStatement: null, nextStatement: null, style: 'codex_extras_blocks' }
  defineBlocks([
    {
      json: {
        type: 'codex_screen_size',
        args0: [{ type: 'field_dropdown', name: 'SIZE', options: ['width', 'height'].map((s) => [t(`block.codex_screen_size.${s}`), s]) }],
        output: 'Number',
        style: 'codex_extras_blocks',
      },
      python: (block) => {
        codex()
        return [`display.${block.getFieldValue('SIZE')}`, Order.MEMBER]
      },
    },
    {
      json: { type: 'codex_display_fill', args0: [{ type: 'input_value', name: 'IMAGE' }], ...statement },
      python: (block, gen) => {
        codex()
        return `display.fill(${value(gen, block, 'IMAGE', 'BLACK')})\n`
      },
    },
    {
      json: { type: 'codex_pixels_set_all', args0: [{ type: 'input_value', name: 'COLORS', check: 'Array' }], ...statement },
      python: (block, gen) => {
        codex()
        return `pixels.set(${value(gen, block, 'COLORS', '[BLACK, BLACK, BLACK, BLACK]')})\n`
      },
    },
    {
      json: { type: 'codex_pixels_fill_bright', args0: [{ type: 'input_value', name: 'COLOR' }, n('BRIGHT')], inputsInline: true, ...statement },
      python: (block, gen) => {
        codex()
        return `pixels.fill(${value(gen, block, 'COLOR', 'WHITE')}, brightness=${value(gen, block, 'BRIGHT', '40')})\n`
      },
      signature: ['value', 'brightness'],
    },
    {
      json: { type: 'codex_accel_all', output: null, style: 'codex_extras_blocks' },
      python: () => {
        codex()
        return ['accel.read()', Order.FUNCTION_CALL]
      },
    },
    {
      json: { type: 'codex_light_raw', output: 'Number', style: 'codex_extras_blocks' },
      python: () => {
        codex()
        return ['light.read()', Order.FUNCTION_CALL]
      },
    },
    {
      json: { type: 'codex_get_pixel', args0: [n('X'), n('Y')], inputsInline: true, output: 'Number', style: 'codex_extras_blocks' },
      python: (block, gen) => {
        codex()
        return [`display.get_pixel(${value(gen, block, 'X', '0')}, ${value(gen, block, 'Y', '0')})`, Order.FUNCTION_CALL]
      },
      signature: ['x', 'y'],
    },
  ])
}
