/**
 * Libraries: blocks a beginner's palette leaves out until something asks for
 * them. Each is a category of its own, with the Python module it imports, and
 * is switched on three ways: by the student (the palette's "Add a library"),
 * by the program (its blocks, or an import in the student's Python), or by
 * the open mission (docs/mission-packs.md, `palette`). The default palette
 * never changes.
 *
 * This file is the registry, a small manifest the first visit carries: no
 * Blockly, so the pack checker can read it too. A library's blocks, their
 * Python, their words and its toolbox entries are a part of their own
 * (libraries/<id>.js), loaded the first time something needs them
 * (loadLibraries), so the first visit stays the same size however many
 * libraries there are.
 *
 * A library: {
 *   id        what a pack names it by (`random`), its category's toolbox id, and
 *             the name of its colour (`random_category`, `random_blocks`)
 *   name      its category's name, a key in the string table (with `<name>.about`,
 *             the line Add a library shows), there before the library loads
 *   colour    its category's and its blocks' colour
 *   modules   the Python modules whose import switches it on
 *   boards    the boards that have it
 *   blocks    its block types, for knowing a program uses it before it loads
 *   uses      (with no module to import) the Python that is its blocks', a
 *             regular expression: Python it matches loads the part before it
 *             becomes blocks, and in Python switches the library on. It reads
 *             whole files, a shared link's too, so it must take time in
 *             proportion to them: `^[ \t]*`, not `^\s*`, and from the first
 *             `if` on a line, not from each (tests/slow-text.mjs)
 *   load      its part: () => import('./libraries/<id>.js'), which imports
 *             nothing (so the app's code is not split out of the first visit's
 *             part to share with it) and exports `strings` ({ en, es } tables),
 *             `install(kit)` (defines its blocks with the kit's defineBlocks,
 *             value and Order), `contents` (its category's toolbox entries) and
 *             `more` (its "more" drawer's), and may export `convert`, its way
 *             back from Python where a block's Python is not one fixed shape
 *             (convert/to-blocks.js: `statements` and `values` by node kind)
 * }
 *
 * The default palette's own categories have "more" drawers too, in a part of
 * their own (DRAWERS): its blocks are Python's own (min, a list's item at an
 * index), so it has no module, only `uses`. It loads the first time a drawer
 * opens or Python needs it, and exports `more` as { <category id>: entries }.
 */
import { latePart, PART_TIMEOUT_MS } from '../ui/late-part.js'

const FIRIA_BOARDS = ['codebot', 'codex', 'codeair']

export const LIBRARIES = [
  {
    id: 'random',
    name: 'cat.random',
    colour: '#c2504a',
    modules: ['random'],
    boards: [...FIRIA_BOARDS, 'generic'],
    blocks: ['random_below', 'random_range', 'random_range_step'],
    load: () => import('./libraries/random.js'),
  },
  {
    id: 'extras',
    name: 'cat.extras',
    colour: '#5f7f9e',
    modules: [],
    boards: [...FIRIA_BOARDS, 'generic'],
    blocks: ['ocb_tuple', 'ocb_unpack', 'ocb_try_except', 'ocb_try_finally', 'ocb_with'],
    // try, with, names set from a tuple, a tuple, and a docstring (`"""`, or a saved block's `data` saying its comment is one).
    uses: /^[ \t]*(?:try|with)\b|^[ \t]*\w+[ \t]*,[\w \t,]*=(?!=)|(?<![\w)\]])\([^()\n]*,|"""|'''|^docstring$/m,
    load: () => import('./libraries/extras.js'),
  },
  {
    id: 'flight',
    name: 'cat.flight',
    colour: '#22808a',
    modules: ['flight'],
    boards: ['codeair'],
    blocks: ['codeair_flying', 'codeair_start_move', 'codeair_start_turn', 'codeair_stop', 'codeair_start_linear', 'codeair_flight_data', 'codeair_sensor_group', 'codeair_rec_log', 'codeair_print_report'],
    load: () => import('./libraries/flight.js'),
  },
  {
    id: 'blue_leds',
    name: 'cat.blue_leds',
    colour: '#3f6fd8',
    modules: [],
    boards: ['codeair'],
    blocks: ['codeair_led_toggle', 'codeair_led_mask'],
    // The blue LEDs toggled, or set from a mask.
    uses: /\bleds\.(?:toggle|set_mask)\s*\(/,
    load: () => import('./libraries/blue_leds.js'),
  },
  {
    id: 'state_machine',
    name: 'cat.state_machine',
    colour: '#8e44ad',
    modules: ['state_machine'],
    boards: ['codeair'],
    blocks: ['codeair_sm_new', 'codeair_sm_task', 'codeair_sm_state', 'codeair_sm_add_task', 'codeair_sm_add_task_with', 'codeair_sm_run_tasks', 'codeair_sm_schedule', 'codeair_sm_add_state', 'codeair_sm_start', 'codeair_sm_next_state', 'codeair_sm_next_state_after', 'codeair_sm_event', 'codeair_sm_debug'],
    load: () => import('./libraries/state_machine.js'),
  },
  {
    id: 'camera',
    name: 'cat.camera',
    colour: '#b03a7a',
    modules: [],
    boards: ['codeair'],
    blocks: ['codeair_camera_take', 'codeair_camera_ready'],
    // A picture taken, or asked whether one is ready.
    uses: /\bcamera\.(?:take\s*\(|frame_available\b)/,
    load: () => import('./libraries/camera.js'),
  },
  {
    id: 'data_pipe',
    name: 'cat.data_pipe',
    colour: '#2e86c1',
    modules: [],
    boards: ['codeair'],
    blocks: ['codeair_pipe_image', 'codeair_pipe_chart', 'codeair_pipe_chart_series', 'codeair_pipe_connect'],
    // A picture or a chart sent, or the pipe pointed somewhere.
    uses: /\bpipe\.(?:image|chart|connect)\s*\(/,
    load: () => import('./libraries/data_pipe.js'),
  },
  {
    id: 'sd_card',
    name: 'cat.sd_card',
    colour: '#8a6d1f',
    modules: [],
    boards: ['codeair'],
    blocks: ['codeair_sd_mount', 'codeair_sd_ready', 'codeair_sd_unmount'],
    // The SD card mounted, asked after, or let go.
    uses: /\bsdcard\.(?:mount|is_ready|umount)\s*\(/,
    load: () => import('./libraries/sd_card.js'),
  },
  {
    id: 'soundmaker',
    name: 'cat.soundmaker',
    colour: '#c0619b',
    modules: ['soundlib'],
    boards: ['codex'],
    blocks: ['codex_sound_tone', 'codex_sound_mp3', 'codex_sound_play', 'codex_sound_play_loop', 'codex_sound_stop', 'codex_sound_pitch', 'codex_sound_glide'],
    load: () => import('./libraries/soundmaker.js'),
  },
  {
    id: 'ticks',
    name: 'cat.ticks',
    colour: '#4d8f6a',
    modules: [],
    boards: [...FIRIA_BOARDS],
    blocks: ['time_ticks_ms', 'time_ticks_diff', 'time_sleep_ms'],
    // The millisecond clock read, two readings compared, or a wait in milliseconds.
    uses: /\btime\.(?:ticks_ms|ticks_diff|sleep_ms)\s*\(/,
    load: () => import('./libraries/ticks.js'),
  },
  {
    id: 'codex_extras',
    name: 'cat.codex_extras',
    colour: '#6b7fb0',
    modules: [],
    boards: ['codex'],
    blocks: ['codex_screen_size', 'codex_display_fill', 'codex_pixels_set_all', 'codex_pixels_fill_bright', 'codex_accel_all', 'codex_light_raw', 'codex_get_pixel'],
    // The screen's size or a colour on it, the screen filled, the pixels from a list or at a brightness worked out,
    // the whole accelerometer, the raw light reading.
    uses: /\bdisplay\.(?:width|height|get_pixel\s*\(|fill\s*\()|\bpixels\.set\(\s*(?:[[(]|\w+\s*\))|^(?:(?!\bpixels\.fill\().)*\bpixels\.fill\([^\n]*,\s*(?:brightness\s*=\s*)?[A-Za-z_(]|\baccel\.read\(\)(?!\s*\[)|\blight\.read\(\)/m,
    load: () => import('./libraries/codex_extras.js'),
  },
  {
    id: 'codebot_extras',
    name: 'cat.codebot_extras',
    colour: '#7d8b2e',
    modules: [],
    boards: ['codebot'],
    blocks: ['codebot_prox_detect', 'codebot_prox_leds_show', 'codebot_prox_range_both', 'codebot_ls_check', 'codebot_leds_user_show', 'codebot_accel_all'],
    // Both proximity sensors, their range or all the line sensors read whole (not one of them by index),
    // the proximity lights set whole, the user lights from anything but the eight bits a Lights block writes,
    // the whole accelerometer.
    uses: /\bprox\.(?:detect|range)\((?![^()\n]*\)\s*\[)|\bls\.check\((?![^()\n]*\)\s*\[)|\bleds\.prox\(|\bleds\.user\((?!0b[01]{8}\))|\baccel\.read\(\)(?!\s*\[)/,
    load: () => import('./libraries/codebot_extras.js'),
  },
]

export const DRAWERS = [
  {
    id: 'drawers',
    categories: ['logic', 'math', 'lists'],
    blocks: ['logic_ternary', 'ocb_min_max', 'ocb_abs', 'ocb_int', 'ocb_round_to', 'ocb_floor_div', 'ocb_pi', 'ocb_trig', 'ocb_item_at', 'ocb_set_item_at', 'ocb_list_copy', 'ocb_list_clear'],
    // min( and the rest, math., //, a if b else c, .copy( and .clear(, and items[i].
    uses: /\b(?:min|max|abs|int|round|math\.\w+)\s*\(|math\.pi|[\w)\]]\s*\/\/|^(?:(?!\bif\b).)*\bif\b.*\belse\b|\.(?:copy|clear)\(|[\w)\]]\[\s*[a-zA-Z_(]/m,
    load: () => import('./libraries/drawers.js'),
  },
]

/** Every part that loads on demand, the libraries' and the drawers'. */
const PARTS = [...LIBRARIES, ...DRAWERS]

// Each part's loader (its file is libraries/<id>.js), with a timeout: the
// app waits for the libraries a kept program needs before it starts (main.js),
// and a request that never answers must not keep it from starting. Waited on
// past the timeout, retried at a fresh address after a failure (ui/late-part.js).
const loaders = new Map()
const loaderOf = (lib) => {
  if (!loaders.has(lib.id)) loaders.set(lib.id, latePart(lib.load, lib.id, { timeout: PART_TIMEOUT_MS }))
  return loaders.get(lib.id)
}

/** The part whose drawer a default category's is (DRAWERS), or null. */
export function drawerOf(category) {
  return DRAWERS.find((d) => d.categories.includes(category)) || null
}

/** The libraries a board has, in the order their categories appear; every library for none. */
export function librariesFor(board) {
  return board === undefined ? LIBRARIES : LIBRARIES.filter((lib) => lib.boards.includes(board))
}

/** One of a board's libraries by its id, or null. */
export function libraryOf(board, id) {
  return librariesFor(board).find((lib) => lib.id === id) || null
}

/** Every block type a library's category or drawer holds. */
export function blockTypesOf(library) {
  return library.blocks
}

/**
 * The libraries a program's Python imports, by id: `import random`,
 * `from random import randrange`, `import random as r`. Only whole import
 * lines at the start of a line count, not the word in a comment or string.
 * A library with no module is there when the Python is its (`uses`). With no
 * board, any library's.
 */
export function librariesImportedBy(text, board) {
  // A docstring or other triple-quoted text is not code, however its lines start.
  const code = text.replace(/("""|''')[\s\S]*?(\1|$)/g, '')
  const found = []
  for (const lib of librariesFor(board)) {
    if (!lib.modules.length) {
      if (lib.uses?.test(text)) found.push(lib.id)
      continue
    }
    const modules = lib.modules.map((m) => m.replace(/\./g, '\\.')).join('|')
    const line = new RegExp(`^[ \\t]*(?:import[ \\t]+(?:[\\w.]+(?:[ \\t]+as[ \\t]+\\w+)?[ \\t]*,[ \\t]*)*(?:${modules})\\b|from[ \\t]+(?:${modules})[ \\t]+import\\b)`, 'm')
    if (line.test(code)) found.push(lib.id)
  }
  return found
}

/** The libraries whose blocks are among these block types, by id. */
export function librariesUsedBy(types, board) {
  const have = new Set(types)
  return (board === undefined ? PARTS : librariesFor(board))
    .filter((lib) => blockTypesOf(lib).some((type) => have.has(type)))
    .map((lib) => lib.id)
}

/**
 * The libraries anything kept as text needs before it is opened, by id: a
 * saved project or a layout (its blocks, as JSON), Python (its imports), or
 * both. Any board's, so a project for another board loads whole too.
 */
export function librariesIn(text) {
  const types = [...String(text).matchAll(/"type"\s*:\s*"(\w+)"/g)].map((m) => m[1])
  const python = textOf(String(text))
  const drawers = DRAWERS.filter((d) => d.uses.test(python)).map((d) => d.id)
  return [...new Set([...librariesUsedBy(types), ...librariesImportedBy(python), ...drawers])]
}

/**
 * What kept text says, to look for Python in: JSON's keys and strings, one to
 * a line (a block's `data`, itself JSON, opened too), less its ids, which are
 * random and could read as anything; text that is no JSON, as it is.
 */
function textOf(text) {
  let kept
  try {
    kept = JSON.parse(text)
  } catch {
    return text
  }
  const strings = []
  const walk = (v, key) => {
    if (typeof v === 'string') {
      if (/id$/i.test(key)) return
      if (v.startsWith('{')) {
        try {
          return walk(JSON.parse(v), key)
        } catch {
          // text that starts with a brace
        }
      }
      strings.push(v)
    } else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (!Array.isArray(v)) strings.push(k)
        walk(x, Array.isArray(v) ? key : k)
      }
    }
  }
  try {
    walk(kept, '')
  } catch {
    return text // nested too deep to be any project
  }
  return strings.join('\n')
}

// ------------------------------------------------------------ loading

const loaded = new Map() // id → its part
const loading = new Map() // id → the promise of it
let kit = null

/**
 * What a library's part is given to install itself: { defineBlocks, value,
 * body, Order, addStrings, t, Blockly, need, createPlusField, createMinusField,
 * provideDocstrings, freeName }. blocks/index.js provides it; until then (the pack
 * checker, outside the page) no library loads.
 */
export function provideLibraryKit(given) {
  kit = given
}
/** Says 'load' (detail: the id) when a library's part has loaded and its blocks are defined. */
export const libraryLoads = new EventTarget()

/** A library's part once it has loaded ({ contents, more }), else null. */
export function loadedLibrary(id) {
  return loaded.get(id) || null
}

/** The ids of the libraries loaded so far, in the registry's order. */
export function loadedIds() {
  return PARTS.filter((lib) => loaded.has(lib.id)).map((lib) => lib.id)
}

/**
 * Load these libraries' parts, and define their blocks. Resolves, when all
 * have loaded or failed, to the ids of those that could not load (offline, or
 * a page left on an old build whose parts are gone): said in the console and
 * left out, their blocks open as nothing this version knows, so whatever
 * needs them must not be opened as blocks (app.js _openRef, workspace.js tryLoad).
 * A library this version does not have is not among them.
 */
export async function loadLibraries(ids) {
  const wanted = [...new Set(ids)].filter((id) => PARTS.some((l) => l.id === id))
  await Promise.all(
    wanted.map((id) => {
      const lib = PARTS.find((l) => l.id === id)
      if (!kit || loaded.has(id)) return null
      if (!loading.has(id)) {
        loading.set(
          id,
          loaderOf(lib)()
            .then((part) => {
              kit.addStrings(part.strings)
              part.install(kit)
              loaded.set(id, part)
              libraryLoads.dispatchEvent(new CustomEvent('load', { detail: id }))
            })
            .catch((err) => {
              loading.delete(id)
              console.warn(`library ${id}`, err)
            }),
        )
      }
      return loading.get(id)
    }),
  )
  return wanted.filter((id) => !loaded.has(id))
}
