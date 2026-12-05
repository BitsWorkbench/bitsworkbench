/** CodeAIR drone: flying, lights, sound, buttons, battery. */
import * as Blockly from 'blockly/core'
import { Order } from 'blockly/python'
import { msg, defineBlocks, value, body, keywordArg, fieldToInput } from './define.js'
import { need } from './context.js'

const MOVES = [
  [msg('block.opt.forward'), 'forward'],
  [msg('block.opt.backward'), 'back'],
  [msg('block.opt.left'), 'left'],
  [msg('block.opt.right'), 'right'],
  [msg('block.opt.up'), 'up'],
  [msg('block.opt.down'), 'down'],
]

/** The buttons by the library's names for them, as the missions write them. */
const BUTTONS = [['0', 'BTN_0'], ['1', 'BTN_1']]
/** The same buttons by number, as a student may write them (codeair.py: BTN_0 = 0). */
const BUTTON_NUMBERS = { BTN_0: '0', BTN_1: '1' }
/** A button block saved when its choices were the numbers. */
const buttonNames = (state) => {
  const n = state.fields?.NUM
  if (n === '0' || n === '1') state.fields.NUM = `BTN_${n}`
}

const air = () => need('codeair', 'colors')
const flight = () => {
  air()
  need('flight')
}

/**
 * The flight plan's name for the recorder, kept with the block: the name the
 * program wrote (`with recorder as rec:`), '' for none (`with recorder:`).
 * A block from the palette, or saved before it had one, has none kept, and
 * writes a name the program uses for nothing else (freeRecorderName).
 */
// A mutator to Blockly (it keeps extra state), with no mutator UI.
Blockly.Extensions.registerMutator('codeair_recorder_name', {
  recorderName_: undefined,
  saveExtraState() {
    return this.recorderName_ === undefined ? null : { recorder: this.recorderName_ }
  },
  loadExtraState(state) {
    const name = state?.recorder
    this.recorderName_ = typeof name === 'string' && /^([A-Za-z_]\w*)?$/.test(name) ? name : undefined
  },
  /** The recorder's name inside this flight plan, '' for none: what its Python writes, and its log blocks (libraries/flight.js). */
  recorderName() {
    return this.recorderName_ ?? freeRecorderName(this)
  },
})

/**
 * `rec`, or failing that `rec2`, `rec3` ...: the first the program does not
 * use already, for a variable, a function or in Python with no block outside
 * this flight plan. So the recorder never takes the place of a student's own `rec`.
 */
function freeRecorderName(block) {
  const used = new Set()
  const ws = block.workspace
  for (const v of ws.getVariableMap().getAllVariables()) used.add(v.getName())
  const inside = new Set(block.getDescendants(false))
  for (const b of ws.getAllBlocks(false)) {
    if (b.type.startsWith('procedures_def')) used.add(b.getFieldValue('NAME')?.replace(/ /g, '_'))
    if ((b.type === 'ocb_python' || b.type === 'ocb_python_value') && !inside.has(b)) {
      for (const word of String(b.getFieldValue('CODE')).match(/[A-Za-z_]\w*/g) || []) used.add(word)
    }
  }
  let name = 'rec'
  for (let n = 2; used.has(name); n++) name = `rec${n}`
  return name
}

defineBlocks([
  // ----------------------------------------------------------- flying
  {
    json: {
      type: 'codeair_safe_flight',
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      style: 'move_blocks',
      mutator: 'codeair_recorder_name',
    },
    python: (block, gen) => {
      flight()
      // The recorder's name inside, `rec` as the missions write it: the program's own
      // when it came from Python (none for `with recorder:`), else a name nothing else uses.
      const name = block.recorderName()
      return `with recorder${name ? ` as ${name}` : ''}:\n${body(gen, block)}`
    },
  },
  {
    json: {
      type: 'codeair_take_off',
      args0: [{ type: 'input_value', name: 'HEIGHT', check: 'Number' }],
      previousStatement: null,
      nextStatement: null,
      style: 'move_blocks',
    },
    python: (block, gen) => {
      flight()
      return `fly.take_off(${value(gen, block, 'HEIGHT', '0.4')})\n`
    },
    upgrade: (state) => fieldToInput(state, 'HEIGHT'),
  },
  {
    json: {
      type: 'codeair_land',
      previousStatement: null,
      nextStatement: null,
      style: 'move_blocks',
    },
    python: () => {
      flight()
      return 'fly.land()\n'
    },
  },
  {
    json: {
      type: 'codeair_move',
      args0: [
        { type: 'field_dropdown', name: 'DIR', options: MOVES },
        { type: 'input_value', name: 'DIST', check: 'Number' },
      ],
      previousStatement: null,
      nextStatement: null,
      style: 'move_blocks',
    },
    python: (block, gen) => {
      flight()
      return `fly.${block.getFieldValue('DIR')}(${value(gen, block, 'DIST', '0.5')})\n`
    },
    upgrade: (state) => fieldToInput(state, 'DIST'),
  },
  {
    json: {
      type: 'codeair_turn',
      args0: [
        { type: 'field_dropdown', name: 'DIR', options: [[msg('block.opt.left'), 'turn_left'], [msg('block.opt.right'), 'turn_right']] },
        { type: 'input_value', name: 'ANGLE', check: 'Number' },
      ],
      previousStatement: null,
      nextStatement: null,
      style: 'move_blocks',
    },
    python: (block, gen) => {
      flight()
      return `fly.${block.getFieldValue('DIR')}(${value(gen, block, 'ANGLE', '90')})\n`
    },
    upgrade: (state) => fieldToInput(state, 'ANGLE'),
  },
  {
    json: {
      type: 'codeair_circle',
      args0: [
        { type: 'field_dropdown', name: 'DIR', options: [[msg('block.opt.left'), 'circle_left'], [msg('block.opt.right'), 'circle_right']] },
        { type: 'input_value', name: 'RADIUS', check: 'Number' },
      ],
      previousStatement: null,
      nextStatement: null,
      style: 'move_blocks',
    },
    python: (block, gen) => {
      flight()
      return `fly.${block.getFieldValue('DIR')}(${value(gen, block, 'RADIUS', '0.5')})\n`
    },
    upgrade: (state) => fieldToInput(state, 'RADIUS'),
  },
  {
    json: {
      type: 'codeair_hover',
      args0: [{ type: 'input_value', name: 'SECS', check: 'Number' }],
      previousStatement: null,
      nextStatement: null,
      style: 'move_blocks',
    },
    python: (block, gen) => {
      flight()
      const secs = value(gen, block, 'SECS', '2')
      return `fly.steady(${secs === '0' ? '' : secs})\n`
    },
    // `fly.steady()` holds for no time at all: a tick of a flight loop (motion_commander.py: seconds=0).
    omit: { SECS: 0 },
  },

  // ------------------------------------------------------------- lights
  {
    // Which NeoPixel, by where it is on the drone: the default in the "set
    // neopixel" block's slot, where a number or a variable can go instead.
    json: {
      type: 'codeair_pixel_pick',
      message0: '%1',
      args0: [
        {
          type: 'field_dropdown',
          name: 'PICK',
          options: [
            [msg('block.opt.front_right_top_0'), '0'],
            [msg('block.opt.front_right_bottom_1'), '1'],
            [msg('block.opt.front_left_top_2'), '2'],
            [msg('block.opt.front_left_bottom_3'), '3'],
            [msg('block.opt.rear_left_bottom_4'), '4'],
            [msg('block.opt.rear_left_top_5'), '5'],
            [msg('block.opt.rear_right_top_6'), '6'],
            [msg('block.opt.rear_right_bottom_7'), '7'],
          ],
        },
      ],
      output: 'Number',
      style: 'lights_blocks',
    },
    python: (block) => [block.getFieldValue('PICK'), Order.ATOMIC],
  },
  {
    json: {
      type: 'codeair_pixel_set',
      args0: [
        { type: 'input_value', name: 'NUM', check: 'Number' },
        { type: 'input_value', name: 'COLOR' },
        { type: 'field_number', name: 'BRIGHT', value: 40, min: 0, max: 100 },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'lights_blocks',
    },
    python: (block, gen) => {
      air()
      return `pixels.set(${value(gen, block, 'NUM', '0')}, ${value(gen, block, 'COLOR', 'WHITE')}${keywordArg(block, 'BRIGHT', 'brightness', 40)})\n`
    },
    // Left out, the library's brightness is 10 (codeair.py DEFAULT_BRIGHTNESS).
    omit: { BRIGHT: 10 },
    signature: ['num', 'value', 'brightness'],
    upgrade: (state) => fieldToInput(state, 'NUM', 'codeair_pixel_pick'),
  },
  {
    json: {
      type: 'codeair_pixels_fill',
      args0: [
        { type: 'input_value', name: 'COLOR' },
        { type: 'field_number', name: 'BRIGHT', value: 40, min: 0, max: 100 },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'lights_blocks',
    },
    python: (block, gen) => {
      air()
      return `pixels.fill(${value(gen, block, 'COLOR', 'WHITE')}${keywordArg(block, 'BRIGHT', 'brightness', 40)})\n`
    },
    omit: { BRIGHT: 10 },
  },
  {
    json: {
      type: 'codeair_pixels_off',
      previousStatement: null,
      nextStatement: null,
      style: 'lights_blocks',
    },
    python: () => {
      air()
      return 'pixels.off()\n'
    },
  },
  {
    json: {
      type: 'codeair_led',
      args0: [
        { type: 'input_value', name: 'NUM', check: 'Number' },
        { type: 'input_value', name: 'BRIGHT', check: 'Number' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'lights_blocks',
    },
    python: (block, gen) => {
      air()
      return `leds.set(${value(gen, block, 'NUM', '0')}, ${value(gen, block, 'BRIGHT', '255')})\n`
    },
    upgrade: (state) => fieldToInput(state, 'NUM'),
  },
  {
    json: {
      type: 'codeair_status_led',
      args0: [{ type: 'input_value', name: 'BRIGHT', check: 'Number' }],
      previousStatement: null,
      nextStatement: null,
      style: 'lights_blocks',
    },
    python: (block, gen) => {
      air()
      return `leds.set_status(${value(gen, block, 'BRIGHT', '255')})\n`
    },
  },

  // -------------------------------------------------------------- sound
  {
    json: {
      type: 'codeair_beep',
      args0: [
        { type: 'input_value', name: 'FREQ', check: 'Number' },
        { type: 'input_value', name: 'MS', check: 'Number' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'sound_blocks',
    },
    python: (block, gen) => {
      air()
      return `speaker.beep(${value(gen, block, 'FREQ', '440')}, ${value(gen, block, 'MS', '250')})\n`
    },
  },
  {
    json: {
      type: 'codeair_quiet',
      previousStatement: null,
      nextStatement: null,
      style: 'sound_blocks',
    },
    python: () => {
      air()
      return 'speaker.off()\n'
    },
  },

  // ------------------------------------------------------------ sensors
  {
    json: {
      type: 'codeair_button',
      args0: [{ type: 'field_dropdown', name: 'NUM', options: BUTTONS }],
      output: 'Boolean',
      style: 'sensors_blocks',
    },
    python: (block) => {
      air()
      return [`buttons.is_pressed(${block.getFieldValue('NUM')})`, Order.FUNCTION_CALL]
    },
    alias: BUTTON_NUMBERS,
    upgrade: buttonNames,
  },
  {
    json: {
      type: 'codeair_button_was',
      args0: [{ type: 'field_dropdown', name: 'NUM', options: BUTTONS }],
      output: 'Boolean',
      style: 'sensors_blocks',
    },
    python: (block) => {
      air()
      return [`buttons.was_pressed(${block.getFieldValue('NUM')})`, Order.FUNCTION_CALL]
    },
    alias: BUTTON_NUMBERS,
    upgrade: buttonNames,
  },
  {
    json: {
      type: 'codeair_battery',
      output: 'Number',
      style: 'sensors_blocks',
    },
    python: () => {
      air()
      return ['power.battery_voltage()', Order.FUNCTION_CALL]
    },
  },
  {
    json: {
      type: 'codeair_on_usb',
      output: 'Boolean',
      style: 'sensors_blocks',
    },
    python: () => {
      air()
      return ['power.is_usb()', Order.FUNCTION_CALL]
    },
  },
])
