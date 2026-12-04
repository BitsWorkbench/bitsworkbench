/**
 * The toolbox a teacher sees depends on which board they picked, so nobody
 * has to scroll past blocks their hardware cannot do.
 */

import { t } from '../i18n/index.js'
import { flavorOf } from '../device/flavor.js'
import { librariesFor, loadedLibrary, drawerOf } from './libraries.js'

const num = (value) => ({ shadow: { type: 'math_number', fields: { NUM: value } } })
const str = (text) => ({ shadow: { type: 'text', fields: { TEXT: text } } })
const col = (name = 'RED') => ({ shadow: { type: 'ocb_color', fields: { COLOR: name } } })
// A dropdown in a slot, where a number or a variable can go instead (a wheel, a line sensor).
const pick = (type, choice) => ({ shadow: { type, fields: { PICK: choice } } })
const bool = (on) => ({ shadow: { type: 'logic_boolean', fields: { BOOL: on ? 'TRUE' : 'FALSE' } } })

const block = (type, inputs) => (inputs ? { kind: 'block', type, inputs } : { kind: 'block', type })

// Each category's id is its style's name (`lights` for lights_category): a mission
// journey points at a category by it (docs/mission-packs.md, `palette:lights`).
const category = (name, style, contents) => ({
  kind: 'category',
  toolboxitemid: style.replace(/_category$/, ''),
  name,
  categorystyle: style,
  contents,
})

const SEP = { kind: 'sep', gap: '28' }

// ---------------------------------------------------------------- shared

const basics = [
  block('ocb_on_start'),
  block('ocb_forever'),
  block('ocb_wait', { SECS: num(1.5) }),
  block('ocb_print', { TEXT: str(t('sample.hello')) }),
  block('ocb_seconds_since_start'),
]

/** Python with no block of its own, typed in or kept from Python turned back into blocks. */
const python = [block('ocb_python'), block('ocb_python_value')]

const logic = [
  block('controls_if'),
  { kind: 'block', type: 'controls_if', extraState: { hasElse: true } },
  block('logic_compare', { A: num(1), B: num(1) }),
  block('logic_operation'),
  block('logic_negate'),
  block('logic_boolean'),
]

const loops = [
  block('controls_repeat_ext', { TIMES: num(4) }),
  block('controls_whileUntil'),
  block('controls_for', { FROM: num(1), TO: num(10), BY: num(1) }),
  block('controls_forEach'),
  block('controls_flow_statements'),
]

const math = [
  block('math_number'),
  block('math_arithmetic', { A: num(1), B: num(1) }),
  block('math_single', { NUM: num(9) }),
  block('math_round', { NUM: num(3.1) }),
  block('math_modulo', { DIVIDEND: num(64), DIVISOR: num(10) }),
  block('math_random_int', { FROM: num(1), TO: num(100) }),
  block('math_constrain', { VALUE: num(50), LOW: num(1), HIGH: num(100) }),
]

const text = [
  block('text'),
  block('text_join'),
  block('text_length', { VALUE: str(t('sample.word')) }),
  block('text_changeCase', { TEXT: str(t('sample.word')) }),
  block('text_isEmpty', { VALUE: str('') }),
]

const lists = [
  block('lists_create_with'),
  block('lists_length'),
  block('lists_getIndex'),
  block('lists_setIndex'),
]

// Logic, Math and Lists have a "more" drawer (blocks/libraries.js DRAWERS).
const generalTail = (open) => [
  SEP,
  withDrawer(category(t('cat.logic'), 'logic_category', logic), open),
  category(t('cat.loops'), 'loops_category', loops),
  withDrawer(category(t('cat.math'), 'math_category', math), open),
  category(t('cat.text'), 'text_category', text),
  withDrawer(category(t('cat.lists'), 'lists_category', lists), open),
  SEP,
  { kind: 'category', toolboxitemid: 'variables', name: t('cat.variables'), categorystyle: 'variables_category', custom: 'VARIABLE' },
  { kind: 'category', toolboxitemid: 'functions', name: t('cat.functions'), categorystyle: 'functions_category', custom: 'PROCEDURE' },
  category(t('cat.python'), 'python_category', python),
  // A student's own saved grey blocks (src/my-blocks), filled in as it opens.
  { kind: 'category', toolboxitemid: 'my-blocks', name: t('cat.myBlocks'), categorystyle: 'python_category', custom: 'MY_BLOCKS' },
]

// ---------------------------------------------------------------- CodeX

const codexCategories = [
  category(t('cat.screen'), 'screen_category', [
    block('codex_show', { THING: str(t('sample.hi')) }),
    block('codex_pic'),
    block('codex_print', { THING: str(t('sample.greeting')), COLOR: col('WHITE'), SCALE: num(2) }),
    block('codex_clear'),
    block('codex_draw_text', { TEXT: str(t('sample.score')), X: num(10), Y: num(10), COLOR: col('YELLOW'), SCALE: num(2) }),
    block('codex_draw_rect', { X: num(20), Y: num(20), W: num(80), H: num(50), COLOR: col('GREEN') }),
    block('codex_draw_circle', { X: num(120), Y: num(120), R: num(30), COLOR: col('CYAN') }),
    block('codex_draw_line', { X1: num(0), Y1: num(0), X2: num(239), Y2: num(239), COLOR: col('MAGENTA') }),
    block('codex_set_pixel', { X: num(120), Y: num(120), COLOR: col('WHITE') }),
    block('codex_brightness', { PCT: num(80) }),
  ]),
  category(t('cat.lights'), 'lights_category', [
    block('codex_pixel_set', { NUM: num(0), COLOR: col('PINK') }),
    block('codex_pixels_fill', { COLOR: col('PURPLE') }),
    block('codex_pixels_off'),
    block('codex_led'),
    block('ocb_color'),
    block('ocb_rgb', { R: num(255), G: num(120), B: num(200) }),
  ]),
  category(t('cat.sound'), 'sound_category', [
    block('codex_note'),
    block('codex_tone', { FREQ: num(440), SECS: num(0.5) }),
    block('codex_mp3', { FILE: str(t('sample.soundFile')) }),
    block('codex_song'),
    block('codex_sound_off'),
  ]),
  category(t('cat.sensors'), 'sensors_category', [
    block('codex_button_pressed'),
    block('codex_button_was_pressed'),
    block('codex_accel'),
    block('codex_light'),
    block('codex_battery'),
    block('codex_on_usb'),
  ]),
  category(t('cat.radio'), 'radio_category', [
    block('radio_on'),
    block('radio_send', { MSG: str(t('sample.word')) }),
    block('radio_on_message'),
    block('radio_receive'),
  ]),
]

// -------------------------------------------------------------- CodeBot

const codebotCategories = [
  category(t('cat.drive'), 'move_category', [
    block('codebot_drive', { POWER: num(60) }),
    block('codebot_drive_for', { POWER: num(60), SECS: num(1) }),
    block('codebot_motor', { SIDE: pick('codebot_side_pick', 'LEFT'), POWER: num(60) }),
    block('codebot_stop'),
    block('codebot_motors_enable', { ON: bool(false) }),
  ]),
  category(t('cat.lights'), 'lights_category', [
    block('codebot_led'),
    block('codebot_leds_all'),
    block('codebot_leds_pattern'),
    block('codebot_led_set', { NUM: num(0), ON: bool(true) }),
    block('codebot_ls_led'),
    block('codebot_ls_leds_all'),
    block('codebot_ls_leds_pattern'),
    block('codebot_ls_led_set', { NUM: num(0), ON: bool(true) }),
    block('codebot_ls_leds_show'),
    block('codebot_prox_led'),
    block('codebot_pwr_led'),
    block('codebot_usb_led'),
  ]),
  category(t('cat.sensors'), 'sensors_category', [
    block('codebot_line_sees'),
    block('codebot_line_value', { NUM: pick('codebot_ls_pick', '0') }),
    block('codebot_prox'),
    block('codebot_prox_range'),
    block('codebot_button'),
    block('codebot_button_was'),
    block('codebot_accel'),
    block('codebot_encoder', { SIDE: pick('codebot_side_pick', 'LEFT') }),
    block('codebot_volts'),
    block('codebot_on_usb'),
    block('codebot_temp'),
  ]),
  category(t('cat.sound'), 'sound_category', [
    block('codebot_tone_for', { FREQ: num(440), SECS: num(0.3) }),
    block('codebot_tone', { FREQ: num(440) }),
    block('codebot_quiet'),
  ]),
]

// -------------------------------------------------------------- CodeAIR

const codeairCategories = [
  category(t('cat.fly'), 'move_category', [
    block('codeair_safe_flight'),
    block('codeair_take_off', { HEIGHT: num(0.4) }),
    block('codeair_move', { DIST: num(0.5) }),
    block('codeair_turn', { ANGLE: num(90) }),
    block('codeair_circle', { RADIUS: num(0.5) }),
    block('codeair_hover', { SECS: num(2) }),
    block('codeair_land'),
  ]),
  category(t('cat.lights'), 'lights_category', [
    block('codeair_pixel_set', { NUM: pick('codeair_pixel_pick', '0'), COLOR: col('CYAN') }),
    block('codeair_pixels_fill', { COLOR: col('GREEN') }),
    block('codeair_pixels_off'),
    block('codeair_led', { NUM: num(0), BRIGHT: num(255) }),
    block('codeair_status_led', { BRIGHT: num(255) }),
    block('ocb_color'),
    block('ocb_rgb', { R: num(255), G: num(120), B: num(200) }),
  ]),
  category(t('cat.sound'), 'sound_category', [
    block('codeair_beep', { FREQ: num(880), MS: num(250) }),
    block('codeair_quiet'),
  ]),
  category(t('cat.sensors'), 'sensors_category', [
    block('codeair_button'),
    block('codeair_button_was'),
    block('codeair_battery'),
    block('codeair_on_usb'),
  ]),
  category(t('cat.radio'), 'radio_category', [
    block('radio_on'),
    block('radio_send', { MSG: str(t('sample.word')) }),
    block('radio_on_message'),
    block('radio_receive'),
  ]),
]

// ------------------------------------- a MicroPython / CircuitPython board

/**
 * Pins (blocks/pins.js). The pins each starts on are a Raspberry Pi Pico's,
 * by the names its Python knows them by: the board most students will have.
 */
const pin = (type, name) => ({ kind: 'block', type, fields: { PIN: name } })
const genericCategories = (flavor) => [
  category(t('cat.pins'), 'pins_category', [
    { ...pin('pins_write', 'LED'), inputs: { ON: bool(true) } },
    pin('pins_read', 'GP14'),
    pin('pins_analog', flavor === 'micropython' ? 'GP26' : 'A0'),
    block('pins_ms'),
  ]),
]

const DEVICE_CATEGORIES = {
  codex: codexCategories,
  codebot: codebotCategories,
  codeair: codeairCategories,
  generic: genericCategories,
}

/** The CodeTrek category's toolbox id, for showing and hiding it. */
export const CODETREK_ID = 'codetrek'

/** The "Add a library" category's toolbox id; its flyout lists the board's libraries (workspace/libraries.js). */
export const ADD_LIBRARY_ID = 'add-library'

/** A "more" drawer's button names its category after this: `more:random`. */
export const MORE_KEY = 'more:'

/**
 * What the palette shows beyond the default (workspace/libraries.js decides it):
 * `libraries`, the ids of the libraries switched on, or true for all of them;
 * `open`, the categories whose "more" drawer is open, or true for all;
 * `only`, null, or the only categories to show (a mission's, for a quiz).
 */
export const DEFAULT_PALETTE = Object.freeze({ libraries: [], open: [], only: null })

/** Every block there is for a board, its loaded libraries' too: the way back from Python finds any of them (convert/patterns.js). */
export const FULL_PALETTE = Object.freeze({ libraries: true, open: true, only: null })

/**
 * A category with a "more" drawer: the drawer's button after its blocks, and
 * the drawer's blocks while it is open. `base`, `more`, `moreOpen` and `drawer`
 * are for the Python palette, which draws the drawer itself.
 */
function drawn(cat, more, open) {
  const moreOpen = open === true || open.includes(cat.toolboxitemid)
  const button = { kind: 'button', text: t(moreOpen ? 'palette.fewer' : 'palette.more'), callbackKey: MORE_KEY + cat.toolboxitemid }
  return { ...cat, contents: [...cat.contents, button, ...(moreOpen ? more : [])], base: cat.contents, more, moreOpen, drawer: true }
}

/** A default category whose drawer is a part's (blocks/libraries.js DRAWERS): its blocks show once the part has loaded. */
function withDrawer(cat, open) {
  const part = drawerOf(cat.toolboxitemid)
  return part ? drawn(cat, loadedLibrary(part.id)?.more[cat.toolboxitemid] || [], open) : cat
}

/** A library's category (blocks/libraries.js), from its loaded part, with its "more" drawer if it has one. */
function libraryCategory(lib, { contents, more }, open) {
  const cat = { kind: 'category', toolboxitemid: lib.id, name: t(lib.name), categorystyle: `${lib.id}_category`, contents }
  return more.length ? drawn(cat, more, open) : { ...cat, base: contents, more }
}

/** Only the categories named (and the CodeTrek), with no separator left at an end or doubled. */
function onlyThese(contents, only) {
  const kept = contents.filter((c) => c.kind !== 'category' || c.toolboxitemid === CODETREK_ID || only.includes(c.toolboxitemid))
  return kept.filter((c, i) => c.kind !== 'sep' || (kept.slice(0, i).some((x) => x.kind === 'category' && !x.hidden) && kept[i + 1] && kept[i + 1].kind !== 'sep'))
}

/**
 * Build the toolbox for a board. Pass null for the "nothing picked" view.
 * `palette` (DEFAULT_PALETTE's shape) adds the libraries switched on and
 * opens drawers; left out, it is the default palette a beginner sees.
 */
export function toolboxFor(targetId, palette = DEFAULT_PALETTE) {
  const cats = DEVICE_CATEGORIES[targetId] || []
  const deviceCats = typeof cats === 'function' ? cats(flavorOf(targetId)) : cats
  const { libraries = [], open = [], only = null } = palette
  const boardLibs = librariesFor(targetId)
  // A library switched on shows once its part has loaded (blocks/libraries.js loadLibraries).
  const libCats = boardLibs
    .filter((lib) => (libraries === true || libraries.includes(lib.id)) && loadedLibrary(lib.id))
    .map((lib) => libraryCategory(lib, loadedLibrary(lib.id), open))
  const contents = [
    // A mission's CodeTrek (src/learn/trek-blocks.js): shown only while an
    // objective with one is open, filled in as it opens.
    { kind: 'category', toolboxitemid: CODETREK_ID, name: t('cat.codetrek'), categorystyle: 'trek_category', custom: 'CODETREK', hidden: 'true' },
    category(t('cat.basics'), 'basics_category', basics),
    ...(deviceCats.length ? [SEP, ...deviceCats] : []),
    ...(libCats.length ? [SEP, ...libCats] : []),
    ...generalTail(open),
    // The board's libraries, to switch on and off (workspace/libraries.js fills it in as it opens).
    ...(boardLibs.length ? [{ kind: 'category', toolboxitemid: ADD_LIBRARY_ID, name: t('cat.addLibrary'), categorystyle: 'library_category', custom: 'LIBRARIES' }] : []),
  ]
  return { kind: 'categoryToolbox', contents: only ? onlyThese(contents, only) : contents }
}

/**
 * A board's categories, every block there is (FULL_PALETTE), for checking
 * what a pack's palette names: { id, library, drawer } each, `drawer` whether
 * it has a "more" drawer, null for a library whose part has not loaded yet.
 */
export function categoriesOf(board) {
  const cats = toolboxFor(board, FULL_PALETTE)
    .contents.filter((c) => c.kind === 'category')
    .map((c) => ({ id: c.toolboxitemid, library: false, drawer: !!c.drawer }))
  for (const lib of librariesFor(board)) {
    const part = loadedLibrary(lib.id)
    const drawer = part ? part.more.length > 0 : null
    const at = cats.find((c) => c.id === lib.id)
    if (at) Object.assign(at, { library: true, drawer })
    else cats.push({ id: lib.id, library: true, drawer })
  }
  return cats
}

/** Every block type that belongs to a specific board. */
export const DEVICE_BLOCK_PREFIX = { codex: 'codex_', codebot: 'codebot_', codeair: 'codeair_', generic: 'pins_' }
