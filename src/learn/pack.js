/**
 * Mission packs, read and checked (the format is docs/mission-packs.md).
 * A pack comes from outside, as a file or from a class, so it is checked
 * whole before anything uses it, and every problem is named with where it is.
 */
import { tree } from '../convert/tree.js'
import { riskyRegex } from './regex.js'
import { BRAND } from '../brand.js'
import { CAMERA_MODES } from '../sim/kinds.js'
import { libraryOf } from '../blocks/libraries.js'
import { judgedThere, COLORS } from './checks.js'
import { DEMOS } from './demos/index.js'
import { FRAMEWORKS, FITS } from './standards.js'

/**
 * The newest format this build reads. A pack says the format it is written
 * in, and a pack in a newer one is refused with "needs a newer" by builds
 * before it, rather than with a field they do not know. 2 added `palette`,
 * 3 the `toolbox`, SVG pictures in `assets` and a place's `field:2:`, 4 a
 * chapter's `camera`, 5 a mission's `sim.sd`, 6 a `--Demo--` in an
 * objective's instructions, 7 files on the SD card (`sim.sd.files`) and
 * files in `assets` that are not pictures, 8 `standards`.
 */
export const FORMAT = 8
/** The format each later field needs, for a pack that says an older one. */
const SINCE = { palette: 2, toolbox: 3, svg: 3, fieldNth: 3, chapterCamera: 4, sd: 5, demo: 6, sdFiles: 7, standards: 8 }
export const BOARDS = ['codebot', 'codex', 'codeair']
export const SECTIONS = ['Blocks', 'Python', 'Concept', 'Caution', 'Peek', 'Remix', 'Run', 'Debug', 'Touch', 'ConsoleData', 'CheckTheTrek']
export const EVENTS = ['edited', 'file-created', 'trek-used', 'stepped', 'switched', 'orbit', 'palette', 'toolbox', 'tool', 'goals', 'sim-tool', 'started', 'variable']
/** Events that may name what they are about (`"name"`); file-created must. */
const NAMED_EVENTS = ['file-created', 'palette', 'tool', 'sim-tool', 'variable']
/** A toolbox entry's kinds, each a heading of the toolbox (docs/mission-packs.md, "The toolbox"). */
export const TOOL_KINDS = ['python', 'board', 'computing', 'app']

/** A journey step's named places (docs/mission-packs.md, "Journeys"): the kind, before any `:`. */
export const PLACES = ['run', 'stop', 'pause', 'step', 'switch', 'sim', 'terminal', 'program', 'palette', 'palette-item', 'block', 'field', 'after', 'start', 'part', 'end', 'toolbox', 'rail', 'goals', 'connect', 'files', 'sim-tool']
/** Effects a journey step can ask for, by name. */
export const EFFECTS = ['ghost', 'beam', 'zoom', 'pulse', 'morph']
/** Explainer cards a journey step can show. */
export const CARDS = ['picture', 'compare', 'callout']

/** A pack that breaks the format: `problems` is every one, `where: what` each. */
export class PackError extends Error {
  constructor(problems) {
    super(problems.join('\n'))
    this.name = 'PackError'
    this.problems = problems
  }
}

/** A pack file's text, as a pack. Objectives get their board and xp filled in. */
export function readPack(text) {
  const raw = parse(text)
  const c = new Checker(raw?.format)
  c.fields(raw, '', {
    format: c.format,
    id: c.text,
    title: c.text,
    brief: c.text,
    overview: [c.md, false],
    complete: [c.md, false],
    board: (v, at) => c.oneOf(v, at, BOARDS),
    licence: [c.text, false],
    runs: [(v, at) => c.oneOf(v, at, ['sim', 'usb']), false],
    avatar: [c.asset, false],
    assets: [c.assets, false],
    palette: [c.palette, false],
    toolbox: [c.toolbox, false],
    standards: [c.standards, false],
    missions: (v, at) => c.list(v, at, c.mission),
  })
  // Images are checked once every asset name is known.
  c.assetNames = new Set(Object.keys(isObject(raw.assets) ? raw.assets : {}))
  c.finish()
  return withDefaults(raw)
}

/** The second file of a split pack: its id, the mission it continues after, its missions. */
export function readRest(text) {
  const raw = parse(text)
  const c = new Checker(raw?.format)
  c.fields(raw, '', {
    format: c.format,
    id: c.text,
    continues: c.text,
    assets: [c.assets, false],
    toolbox: [c.toolbox, false],
    missions: (v, at) => c.list(v, at, c.mission),
  })
  c.finish()
  return raw
}

/**
 * A pack with its rest: the rest's missions after the pack's. The rest must
 * be this pack's and continue from its last mission; its board is the
 * pack's, and its images are the pack's and its own.
 */
export function joinRest(pack, rest) {
  const problems = []
  if (rest.id !== pack.id) problems.push(`id: the rest is of pack ${rest.id}, not ${pack.id}`)
  const last = pack.missions.at(-1)?.id
  if (rest.continues !== last) problems.push(`continues: the rest follows ${rest.continues}, but this pack ends with ${last}`)
  const assets = { ...pack.assets, ...rest.assets }
  const toolbox = joinTools(pack.toolbox, rest.toolbox)
  const joined = { ...pack, missions: [...pack.missions, ...rest.missions], ...(Object.keys(assets).length ? { assets } : {}), ...(toolbox ? { toolbox } : {}) }
  const seen = new Map()
  allIds(joined).forEach(([id, at]) => (seen.has(id) ? problems.push(`${at}: id ${id} is also at ${seen.get(id)}`) : seen.set(id, at)))
  if (problems.length) throw new PackError(problems)
  // The rest's Markdown may use the pack's images and its own; it was checked without them.
  const c = new Checker(rest.format)
  c.assetNames = new Set(Object.keys(assets))
  rest.missions.forEach((m, i) => c.mission(m, `missions[${pack.missions.length + i}]`))
  c.finish()
  return withDefaults(joined)
}

/**
 * A paid pack's index (docs/mission-packs.md, "Paid missions"): its paid
 * missions in order, each with its title and the SHA-256 of its file.
 */
export function readIndex(text) {
  const raw = parse(text)
  const c = new Checker(raw?.format)
  const entry = (v, at) =>
    c.fields(v, at, {
      id: c.text,
      title: c.text,
      brief: [c.text, false],
      bytes: c.whole,
      sha256: (s, w) => (typeof s === 'string' && /^[0-9a-f]{64}$/.test(s)) || c.problem(w, 'should be a SHA-256, in hex'),
    })
  c.fields(raw, '', { format: c.format, id: c.text, continues: c.text, missions: (v, at) => c.list(v, at, entry) })
  if (Array.isArray(raw?.missions)) {
    const seen = new Set()
    raw.missions.forEach((m, i) => (seen.has(m?.id) ? c.problem(`missions[${i}].id`, `${m.id} is listed twice`) : seen.add(m?.id)))
  }
  c.finish()
  return raw
}

/**
 * One paid mission's file: `{ format, id, mission, assets? }`. Its goal
 * checks are `{ "server": n }`, a journey step's `do` is `{ "server": 0 }`
 * and each question says `"correct": "server"`, its answers marking none:
 * the class service judges them. `images`: the names of the pack's own
 * pictures, which the mission's Markdown may use besides its own (null:
 * pictures named are not checked).
 */
export function readMission(text, images = null) {
  const raw = parse(text)
  const c = new Checker(raw?.format, { paid: true })
  c.fields(raw, '', { format: c.format, id: c.text, mission: c.mission, assets: [c.assets, false], toolbox: [c.toolbox, false] })
  if (images) c.assetNames = new Set([...images, ...Object.keys(isObject(raw?.assets) ? raw.assets : {})])
  c.finish()
  return raw
}

/**
 * A pack with its paid missions after its own: each index entry the mission
 * from its file where `files` (by mission id, each read by readMission) has
 * it, else a locked mission with only the index's title and brief, which
 * opens once its file comes. Every paid mission is marked `paid`. An index
 * that is not this pack's, or that does not follow its last mission, adds
 * nothing (PackError).
 */
export function joinPaid(pack, index, files) {
  const problems = []
  if (index.id !== pack.id) problems.push(`id: the index is of pack ${index.id}, not ${pack.id}`)
  const last = pack.missions.at(-1)?.id
  if (index.continues !== last) problems.push(`continues: the paid missions follow ${index.continues}, but this pack ends with ${last}`)
  const assets = { ...pack.assets }
  let toolbox = pack.toolbox
  const paid = index.missions.map((e) => {
    const file = files.get(e.id)
    if (!file || file.id !== pack.id || file.mission.id !== e.id) return { id: e.id, title: e.title, ...(e.brief ? { brief: e.brief } : {}), flow: [], paid: true, locked: true }
    Object.assign(assets, file.assets)
    toolbox = joinTools(toolbox, file.toolbox)
    return { ...file.mission, paid: true }
  })
  const joined = { ...pack, missions: [...pack.missions, ...paid], ...(Object.keys(assets).length ? { assets } : {}), ...(toolbox ? { toolbox } : {}) }
  const seen = new Map()
  allIds(joined).forEach(([id, at]) => (seen.has(id) ? problems.push(`${at}: id ${id} is also at ${seen.get(id)}`) : seen.set(id, at)))
  if (problems.length) throw new PackError(problems)
  return withDefaults(joined)
}

// --------------------------------------------------------------- the checks

function parse(text) {
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new PackError([`not a pack file: ${err.message}`])
  }
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/**
 * The files a mission's `sim` puts on the SD card, from the pack's `assets`:
 * { path on the card: bytes }, or null when it puts none.
 */
export function cardFiles(sim, assets) {
  const files = isObject(sim?.sd) && isObject(sim.sd.files) ? Object.entries(sim.sd.files) : []
  const out = {}
  for (const [path, name] of files) {
    const url = assets?.[name]
    if (typeof url !== 'string' || !url.includes(';base64,')) continue
    const bin = atob(url.slice(url.indexOf(';base64,') + 8))
    out[path] = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  }
  return Object.keys(out).length ? out : null
}
const IMAGE = /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]+=*$/
// A file that is not a picture, such as a model a mission puts on the SD card.
const FILE = /^data:application\/octet-stream;base64,[A-Za-z0-9+/]+=*$/
// A path on the SD card: folders and a name, each of letters, digits, _ - and .
const CARD_PATH = /^(?!.*(^|\/)\.\.?(\/|$))[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/
// A pack's pictures are only ever shown as <img>, where an SVG's scripts never
// run and it loads nothing from elsewhere. Even so an SVG that carries a
// script or an event handler is refused, so a pack that does is caught here
// rather than trusted to that one rule everywhere it is shown.
// Within one tag only ([^<>]): a scan from each `<` stops at the next one, so
// an SVG of many `<` and no `>` is checked in linear time, not quadratic.
const SVG_ACTIVE = /<script|<foreignObject|<[^<>]*\son[a-z]+\s*=|<[^<>]*href\s*=\s*["']?\s*javascript:/i

function svgProblem(url) {
  if (!url.startsWith('data:image/svg+xml;')) return null
  let text
  try {
    text = atob(url.slice(url.indexOf(',') + 1))
  } catch {
    return 'is not base64 an SVG can be read from'
  }
  if (!/<svg[\s>/]/.test(text)) return 'is not an SVG picture (an <svg> element, written in UTF-8)'
  if (SVG_ACTIVE.test(text)) return 'is an SVG with a script, an event handler or embedded HTML, which a pack may not carry'
  return null
}

class Checker {
  /**
   * `version`: the format the pack says it is written in. `paid`: a paid
   * mission's file, whose checks and correct answers are the class service's.
   */
  constructor(version, { paid = false } = {}) {
    this.version = version
    this.paid = paid
    this.problems = []
    this.ids = new Map()
    this.images = [] // [name, at]: checked in finish(), once the assets are known
    this.cardFiles = [] // [name, at]: files for the SD card, checked likewise
    this.fileAssets = new Set() // the assets that are files, not pictures
    this.assetNames = null
    // Each check is (value, where); the methods are bound so tables can name them.
    for (const name of Object.getOwnPropertyNames(Checker.prototype)) {
      if (name !== 'constructor' && typeof this[name] === 'function') this[name] = this[name].bind(this)
    }
  }

  problem(at, what) {
    this.problems.push(`${at || 'pack'}: ${what}`)
  }

  finish() {
    if (this.assetNames) {
      for (const [name, at] of this.images) {
        if (!this.assetNames.has(name)) this.problem(at, `no image ${name} in assets`)
        else if (this.fileAssets.has(name)) this.problem(at, `${name} in assets is a file, not a picture`)
      }
      for (const [name, at] of this.cardFiles) {
        if (!this.assetNames.has(name)) this.problem(at, `no file ${name} in assets`)
      }
    }
    if (this.problems.length) throw new PackError(this.problems)
  }

  /** An object with these fields, each `check` or `[check, required]`, and no others. */
  fields(value, at, spec) {
    if (!isObject(value)) return this.problem(at, 'should be an object')
    for (const [key, entry] of Object.entries(spec)) {
      const [check, required] = Array.isArray(entry) ? entry : [entry, true]
      const where = at ? `${at}.${key}` : key
      if (value[key] === undefined) {
        if (required) this.problem(where, 'missing')
      } else check(value[key], where)
    }
    for (const key of Object.keys(value)) {
      // Own keys only: `constructor` or `toString` is no field of the format.
      if (!Object.hasOwn(spec, key)) this.problem(at ? `${at}.${key}` : key, 'not a field of the format')
    }
  }

  list(value, at, each, { min = 1 } = {}) {
    if (!Array.isArray(value)) return this.problem(at, 'should be a list')
    if (value.length < min) this.problem(at, `should have at least ${min}`)
    value.forEach((v, i) => each(v, `${at}[${i}]`))
  }

  format(v, at) {
    if (!Number.isInteger(v) || v < 1) this.problem(at, 'should be a format number')
    else if (v > FORMAT) this.problem(at, `format ${v} needs a newer ${BRAND.name} (this one reads ${FORMAT})`)
  }

  text(v, at) {
    if (typeof v !== 'string' || !v.trim()) this.problem(at, 'should be text')
  }

  number(v, at) {
    if (typeof v !== 'number' || !(v >= 0)) this.problem(at, 'should be a number, 0 or more')
  }

  whole(v, at) {
    if (!Number.isInteger(v) || v < 0) this.problem(at, 'should be a whole number, 0 or more')
  }

  yes(v, at) {
    if (typeof v !== 'boolean') this.problem(at, 'should be true or false')
  }

  oneOf(v, at, choices) {
    if (!choices.includes(v)) this.problem(at, `should be one of ${choices.join(', ')}`)
  }

  id(v, at) {
    this.text(v, at)
    if (typeof v !== 'string') return
    if (this.ids.has(v)) this.problem(at, `id ${v} is also at ${this.ids.get(v)}`)
    else this.ids.set(v, at)
  }

  regex(v, at) {
    this.text(v, at)
    try {
      new RegExp(v)
    } catch {
      return this.problem(at, 'is not a regular expression')
    }
    const risk = riskyRegex(v)
    if (risk) this.problem(at, `could take forever to match: it has ${risk}`)
  }

  /** A journey's file name: one Python can import, and not one the board keeps for itself. */
  pyFile(v, at) {
    if (typeof v !== 'string' || !/^[A-Za-z_]\w*\.py$/.test(v)) return this.problem(at, 'should be a Python file name, like light_show.py')
    if (['main', 'boot', 'code', 'safemode'].includes(v.slice(0, -3).toLowerCase())) this.problem(at, `${v} is the board's own name: pick another`)
  }

  python(v, at) {
    if (typeof v !== 'string') return this.problem(at, 'should be Python, as text')
    const { root } = tree(v)
    if (root.error) this.problem(at, `Python does not parse at line ${root.error.line}`)
    return root
  }

  pattern(v, at) {
    this.text(v, at)
    if (typeof v !== 'string') return
    const root = this.python(v, at)
    if (root && !root.error && root.children.length !== 1) this.problem(at, 'a pattern is one statement or expression (use order for several)')
  }

  asset(v, at) {
    this.text(v, at)
    if (typeof v === 'string') this.images.push([v, at])
  }

  assets(v, at) {
    if (!isObject(v)) return this.problem(at, 'should be an object of images by name')
    for (const [name, url] of Object.entries(v)) {
      if (typeof url === 'string' && FILE.test(url)) {
        this.fileAssets.add(name)
        if (Number.isInteger(this.version) && this.version < SINCE.sdFiles) this.problem(`${at}.${name}`, `a file that is not a picture needs format ${SINCE.sdFiles} or later (the pack says ${this.version})`)
      } else if (typeof url !== 'string' || !IMAGE.test(url)) this.problem(`${at}.${name}`, 'should be a data: URL of a PNG, JPEG, GIF, WebP or SVG image, or of a file (data:application/octet-stream)')
      else {
        const svg = svgProblem(url)
        if (svg) this.problem(`${at}.${name}`, svg)
        else if (url.startsWith('data:image/svg+xml;') && Number.isInteger(this.version) && this.version < SINCE.svg) {
          this.problem(`${at}.${name}`, `an SVG picture needs format ${SINCE.svg} or later (the pack says ${this.version})`)
        }
      }
    }
  }

  /** An objective's instructions: Markdown, where a demo may go. */
  instructions(v, at) {
    this.md(v, at, { demo: true })
  }

  /** Markdown: sections known and closed in order, images from the pack. */
  md(v, at, { demo = false } = {}) {
    if (typeof v !== 'string') return this.problem(at, 'should be Markdown, as text')
    const open = []
    for (const [, close, name, rest, selfClosed] of v.matchAll(/--(\/?)([A-Za-z]+)([^\n]*?)(\/?)--/g)) {
      if (name === 'Demo') {
        const which = /^\s*name=\{([^}]+)\}\s*$/.exec(rest)?.[1]
        if (!demo) this.problem(at, 'a --Demo-- goes in an objective\'s instructions')
        else if (!selfClosed || !which) this.problem(at, 'place a demo as --Demo name={threshold}/--')
        else if (!Object.hasOwn(DEMOS, which)) this.problem(at, `no demo ${which} (there are ${Object.keys(DEMOS).join(', ')})`)
        else if (Number.isInteger(this.version) && this.version < SINCE.demo) this.problem(at, `a demo needs format ${SINCE.demo} or later (the pack says ${this.version})`)
        continue
      }
      if (name === 'File') {
        if (!selfClosed || !/^\s*title=\{[^}]+\}\s*$/.test(rest)) this.problem(at, 'write a new file as --File title={name}/--')
        continue
      }
      if (!SECTIONS.includes(name)) {
        this.problem(at, `no section --${name}--`)
        continue
      }
      if (rest.trim() || selfClosed) {
        this.problem(at, `--${name}-- takes nothing more`)
        continue
      }
      if (!close) open.push(name)
      else if (open.at(-1) === name) open.pop()
      else this.problem(at, `--/${name}-- closes ${open.length ? `--${open.at(-1)}--` : 'nothing'}`)
    }
    if (open.length) this.problem(at, `--${open.at(-1)}-- is not closed`)
    for (const [, src] of v.matchAll(/!\[[^\]]*\]\(\s*([^)\s]+)/g)) this.images.push([src, at])
  }

  mission(v, at) {
    this.fields(v, at, {
      id: this.id,
      title: this.text,
      // shown as Markdown when there is no overview (tutorial.js), where a demo has no place
      brief: [(b, where) => {
        this.text(b, where)
        if (typeof b === 'string' && /--Demo\b/.test(b)) this.problem(where, 'a --Demo-- goes in an objective\'s instructions')
      }, false],
      overview: [this.md, false],
      complete: [this.md, false],
      avatar: [this.asset, false],
      palette: [this.palette, false],
      standards: [this.standards, false],
      flow: (f, where) => this.list(f, where, this.step),
    })
  }

  /**
   * What the palette shows: libraries switched on, "more" drawers open, and
   * perhaps only some categories. Ids are text here; whether the app knows a
   * library is a warning, not an error (palette-warnings.js), so a pack and the app
   * can move separately.
   */
  palette(v, at) {
    if (Number.isInteger(this.version) && this.version < SINCE.palette) this.problem(at, `needs format ${SINCE.palette} or later (the pack says ${this.version})`)
    const ids = (min) => (l, where) => this.list(l, where, this.text, { min })
    this.fields(v, at, {
      libraries: [ids(0), false],
      more: [ids(0), false],
      only: [(o, where) => o === null || ids(1)(o, where), false],
    })
  }

  /**
   * The toolbox: entries a pack's words name as ==a term==, each a short
   * reference the student collects (docs/mission-packs.md, "The toolbox").
   */
  toolbox(v, at) {
    if (Number.isInteger(this.version) && this.version < SINCE.toolbox) this.problem(at, `needs format ${SINCE.toolbox} or later (the pack says ${this.version})`)
    const seen = new Map()
    this.list(v, at, (tool, w) => {
      this.fields(tool, w, {
        id: (id, where) => {
          this.text(id, where)
          if (typeof id === 'string' && seen.has(id)) this.problem(where, `tool ${id} is also at ${seen.get(id)}`)
          else if (typeof id === 'string') seen.set(id, where)
        },
        name: this.text,
        brief: [this.text, false],
        kind: (k, where) => this.oneOf(k, where, TOOL_KINDS),
        board: [(b, where) => this.oneOf(b, where, BOARDS), false],
        matches: [(m, where) => this.list(m, where, this.text, { min: 0 }), false],
        md: this.md,
      })
    }, { min: 0 })
  }

  step(v, at) {
    if (!isObject(v)) return this.problem(at, 'should be an object')
    if (v.type === 'objective') this.objective(v, at)
    else if (v.type === 'quiz') this.quiz(v, at)
    else if (v.type === 'journey') this.journey(v, at)
    else this.problem(`${at}.type`, 'should be objective, quiz or journey')
  }

  objective(v, at) {
    this.fields(v, at, {
      type: () => {},
      id: this.id,
      title: this.text,
      xp: [this.whole, false],
      board: [(b, where) => this.oneOf(b, where, BOARDS), false],
      instructions: this.instructions,
      code: [this.python, false],
      solution: [this.python, false],
      trek: [(t, where) => this.list(t, where, (chunk, w) => this.fields(chunk, w, { md: this.md, python: this.python })), false],
      goals: (g, where) => this.list(g, where, (goal, w) => this.fields(goal, w, { md: this.md, check: this.check })),
      hints: [(h, where) => this.list(h, where, this.md, { min: 0 }), false],
      complete: [this.md, false],
      blocks: [this.yes, false],
      sim: [this.sim, false],
      palette: [this.palette, false],
      standards: [this.standards, false],
    })
    if (Array.isArray(v.hints) && v.hints.length > 3) this.problem(`${at}.hints`, 'three at most')
  }

  /**
   * A journey: the objective's work as small guided steps, in chapters. Each
   * chapter may start from a program (`code`), the same in blocks and in
   * Python, so a student can pick up a chapter in either mode.
   */
  /** Where the simulated board starts: its room, a course, and the camera ({ mode, turn, height, distance }). */
  sim(v, at) {
    this.fields(v, at, {
      room: [this.text, false],
      course: [this.text, false],
      // whether an SD card is in a CodeAIR's slot as the mission begins (left
      // out, one is), or the files the mission puts on it: { files: { path: asset } }
      sd: [(b, where) => {
        if (Number.isInteger(this.version) && this.version < SINCE.sd) this.problem(where, `needs format ${SINCE.sd} or later (the pack says ${this.version})`)
        if (isObject(b)) {
          if (Number.isInteger(this.version) && this.version < SINCE.sdFiles) this.problem(where, `files on the card need format ${SINCE.sdFiles} or later (the pack says ${this.version})`)
          this.fields(b, where, { files: this.cardFilesOf })
        } else if (typeof b !== 'boolean') this.problem(where, 'should be true, false or { "files": { path: asset } }')
      }, false],
      camera: [this.camera, false],
    })
  }

  /** Files for the SD card: each its path on the card and the name of a file in `assets`. */
  cardFilesOf(v, at) {
    if (!isObject(v) || !Object.keys(v).length) return this.problem(at, 'should name at least one file: { path on the card: name in assets }')
    for (const [path, name] of Object.entries(v)) {
      if (!CARD_PATH.test(path) || path.length > 255) this.problem(`${at}.${path}`, 'should be a path on the card, such as model.tflite or data/model.tflite')
      if (typeof name !== 'string' || !name) this.problem(`${at}.${path}`, 'should be the name of a file in assets')
      else this.cardFiles.push([name, `${at}.${path}`])
    }
    // a file cannot also be a folder of another
    const paths = Object.keys(v)
    for (const p of paths) for (const q of paths) if (q.startsWith(p + '/')) this.problem(`${at}.${q}`, `is in ${p}, which is a file`)
  }

  /** A camera for the simulator: { mode, turn, height, distance }. */
  camera(v, at) {
    const metres = (n, w) => (typeof n === 'number' && n > 0 && n <= 5) || this.problem(w, 'should be metres, more than 0 and at most 5')
    this.fields(v, at, {
      mode: (m, w) => this.oneOf(m, w, CAMERA_MODES),
      turn: [(n, w) => (typeof n === 'number' && n >= -360 && n <= 360) || this.problem(w, 'should be degrees, -360 to 360'), false],
      height: [metres, false],
      distance: [metres, false],
    })
  }

  journey(v, at) {
    this.fields(v, at, {
      type: () => {},
      id: this.id,
      title: this.text,
      xp: [this.whole, false],
      board: [(b, where) => this.oneOf(b, where, BOARDS), false],
      promise: this.md,
      file: [this.pyFile, false],
      chapters: (c, where) => this.list(c, where, this.chapter),
      solution: [this.python, false],
      complete: [this.md, false],
      sim: [this.sim, false],
      palette: [this.palette, false],
      standards: [this.standards, false],
    })
  }

  chapter(v, at) {
    this.fields(v, at, {
      id: this.id,
      title: this.text,
      code: [this.python, false],
      pyCode: [this.python, false],
      fresh: [this.yes, false],
      file: [this.pyFile, false],
      camera: [(c, where) => {
        if (Number.isInteger(this.version) && this.version < SINCE.chapterCamera) this.problem(where, `needs format ${SINCE.chapterCamera} or later (the pack says ${this.version})`)
        this.camera(c, where)
      }, false],
      steps: (s, where) => this.list(s, where, this.journeyStep),
    })
    if (v?.fresh && !v.code) this.problem(`${at}.fresh`, 'needs the chapter\'s code to start from')
  }

  journeyStep(v, at) {
    if (!isObject(v)) return this.problem(at, 'should be an object')
    const asks = 'ask' in v
    this.fields(v, at, {
      id: this.id,
      mode: [(m, where) => this.oneOf(m, where, ['blocks', 'python']), false],
      ...(asks
        ? {
            ask: this.md,
            answers: this.answers,
            ...this.judged(),
          }
        : { say: this.md, point: [this.place, false], also: [(a, where) => this.list(a, where, (p, w) => this.place(p, w)), false], palette: [this.text, false], to: [this.place, false], pyTo: [this.place, false], do: [this.check, false] }),
      goal: [this.md, false],
      cheer: [this.md, false],
      hints: [(h, where) => this.list(h, where, this.md, { min: 0 }), false],
      more: [this.md, false],
      skippable: [this.yes, false],
      onward: [this.yes, false],
      show: [(c, where) => this.fields(c, where, {
        card: (k, w) => this.oneOf(k, w, CARDS),
        caption: this.md,
        asset: [this.asset, false],
        part: [this.place, false],
      }), false],
      fx: [(f, where) => this.list(f, where, (e, w) => {
        if (typeof e !== 'string' || !EFFECTS.includes(e.split(' ')[0])) return this.problem(w, `should start with one of ${EFFECTS.join(', ')}`)
        const [kind, ...rest] = e.split(' ')
        const places = rest.join(' ').split(' > ').filter(Boolean)
        const wants = { ghost: 0, morph: 0, zoom: 1, pulse: 1, beam: 2 }[kind]
        if (places.length !== wants) return this.problem(w, `${kind} takes ${wants === 2 ? 'two places, as "from > to"' : wants ? 'a place' : 'nothing'}`)
        places.forEach((p) => this.place(p.trim(), w))
      }), false],
    })
    if (asks) this.someCorrect(v, at)
    if (Array.isArray(v.hints) && v.hints.length > 3) this.problem(`${at}.hints`, 'three at most')
  }

  /** A named place on screen: `run`, `palette:lights`, `block:display.show(...)`, `part:^Neo_0$`... */
  place(v, at) {
    if (typeof v !== 'string') return this.problem(at, 'should be a place')
    let [kind, arg] = v.split(/:(.*)/s)
    if (!PLACES.includes(kind)) return this.problem(at, `should start with one of ${PLACES.join(', ')}`)
    // field:2:pattern, the block's second value; block:2: and after:2:, the second block that matches (src/learn/journey/places.js placeParts).
    const nth = ['field', 'block', 'after'].includes(kind) && /^(\d+):(.*)$/s.exec(arg ?? '')
    if (nth) {
      if (Number(nth[1]) < 1) this.problem(at, `${kind}: counts its ${kind === 'field' ? 'values' : 'matches'} from 1`)
      if (Number.isInteger(this.version) && this.version < SINCE.fieldNth) this.problem(at, `${kind}:${nth[1]}: needs format ${SINCE.fieldNth} or later (the pack says ${this.version})`)
      arg = nth[2]
    }
    if (['palette', 'palette-item', 'block', 'field', 'after', 'part', 'sim-tool'].includes(kind) && !arg) return this.problem(at, `${kind} needs what it names, after a colon`)
    if (['palette-item', 'block', 'field', 'after'].includes(kind)) this.pattern(arg, at)
    if (kind === 'part') this.regex(arg, at)
  }

  quiz(v, at) {
    this.fields(v, at, {
      type: () => {},
      id: this.id,
      title: this.text,
      overview: [this.md, false],
      complete: [this.md, false],
      standards: [this.standards, false],
      questions: (q, where) => this.list(q, where, this.question),
    })
  }

  question(v, at) {
    this.fields(v, at, {
      id: this.id,
      q: this.md,
      xp: [this.whole, false],
      answers: this.answers,
      standards: [this.standards, false],
      ...this.judged(),
    })
    this.someCorrect(v, at)
  }

  /** A question's answers: in a paid mission, none marked (the class service knows which are correct). */
  answers(a, where) {
    this.list(a, where, (answer, w) => this.fields(answer, w, { a: this.md, ...(this.paid ? {} : { correct: [this.yes, false] }) }), { min: 2 })
  }

  /** A paid mission's question says `"correct": "server"`. */
  judged() {
    return this.paid ? { correct: (c, w) => c === 'server' || this.problem(w, 'in a paid mission, a question says "correct": "server"') } : {}
  }

  someCorrect(v, at) {
    if (!this.paid && Array.isArray(v?.answers) && !v.answers.some((a) => a?.correct === true)) this.problem(`${at}.answers`, 'none is correct')
  }

  /**
   * What a piece of work teaches, by a framework's codes (docs/mission-packs.md,
   * "Standards"): [{ framework, lo, ek?, skills?, fit }]. Each code must be one
   * the framework has, and each essential knowledge code one of its learning
   * objective's.
   */
  standards(v, at) {
    if (Number.isInteger(this.version) && this.version < SINCE.standards) this.problem(at, `needs format ${SINCE.standards} or later (the pack says ${this.version})`)
    const tagged = new Set()
    this.list(v, at, (tag, w) => {
      // Text and own keys only: a framework named `constructor`, or an object that can't be
      // made text ({ "toString": 1 }), is no framework, and is never put into a message.
      const fw = isObject(tag) && typeof tag.framework === 'string' && Object.hasOwn(FRAMEWORKS, tag.framework) ? FRAMEWORKS[tag.framework] : null
      const lo = isObject(tag) && typeof tag.lo === 'string' ? tag.lo : null
      if (fw && lo !== null && Object.hasOwn(fw.objectives, lo)) {
        if (tagged.has(`${tag.framework} ${lo}`)) this.problem(`${w}.lo`, `${lo} is tagged twice: one tag per learning objective`)
        tagged.add(`${tag.framework} ${lo}`)
      }
      const codes = (list, where, known, what) => {
        const seen = new Set()
        this.list(list, where, (code, cw) => {
          if (typeof code !== 'string') this.problem(cw, 'should be a code, as text')
          else if (fw && !known(code)) this.problem(cw, `${code} is not ${what}`)
          else if (seen.has(code)) this.problem(cw, `${code} is listed twice`)
          seen.add(code)
        })
      }
      this.fields(tag, w, {
        framework: (f, where) => this.oneOf(f, where, Object.keys(FRAMEWORKS)),
        lo: (lo, where) => {
          if (typeof lo !== 'string') this.problem(where, 'should be a learning objective\'s code, as text')
          else if (fw && !Object.hasOwn(fw.objectives, lo)) this.problem(where, `${lo} is not a learning objective of ${tag.framework}`)
        },
        ek: [(ek, where) => codes(ek, where, (code) => {
          const n = lo !== null && code.startsWith(`${lo}.`) ? code.slice(lo.length + 1) : ''
          return /^[1-9]\d*$/.test(n) && Object.hasOwn(fw.objectives, lo) && Number(n) <= fw.objectives[lo]
        }, `essential knowledge of ${lo ?? 'its learning objective'}`), false],
        skills: [(s, where) => codes(s, where, (code) => fw.skills.includes(code), `a skill of ${fw ? tag.framework : 'its framework'}`), false],
        fit: (f, where) => this.oneOf(f, where, FITS),
      })
    })
  }

  /** A goal's check: exactly one kind, with that kind's fields; in a paid mission, only `{ "server": n }`. */
  check(v, at) {
    if (this.paid) return judgedThere(v) && v.server >= 0 ? null : this.problem(at, 'in a paid mission, a check is { "server": n }')
    if (!isObject(v)) return this.problem(at, 'should be a check')
    const kinds = Object.keys(CHECKS).filter((k) => k in v)
    if (kinds.length !== 1) return this.problem(at, `should be one check of ${Object.keys(CHECKS).join(', ')}`)
    this.fields(v, at, CHECKS[kinds[0]](this))
    if (v.min !== undefined && v.max !== undefined && v.max < v.min) this.problem(at, 'max is less than min')
    if (v.event === 'file-created' && v.name === undefined) this.problem(at, 'file-created needs the file\'s name')
    if (v.event !== undefined && !NAMED_EVENTS.includes(v.event) && v.name !== undefined) this.problem(`${at}.name`, `${v.event} takes no name`)
  }
}

/** Each check kind's fields, keyed by the field that names the kind. */
const CHECKS = {
  has: (c) => ({ has: c.pattern, min: [c.whole, false], max: [c.whole, false], in: [c.pattern, false] }),
  order: (c) => ({ order: (v, at) => c.list(v, at, c.pattern, { min: 2 }) }),
  all: (c) => ({ all: (v, at) => c.list(v, at, c.check) }),
  any: (c) => ({ any: (v, at) => c.list(v, at, c.check) }),
  prints: (c) => ({ prints: c.regex }),
  runs: (c) => ({ runs: (v, at) => (v === true ? null : c.problem(at, 'should be true')), seconds: [c.number, false], pressed: [c.whole, false] }),
  event: (c) => ({
    event: (v, at) => c.oneOf(v, at, EVENTS),
    name: [c.text, false],
  }),
  pick: (c) => ({ pick: c.regex }),
  comment: (c) => ({ comment: c.pattern }),
  pixel: (c) => ({
    // CodeX has pixels 0 to 3, CodeAIR 0 to 7.
    pixel: (v, at) => {
      c.whole(v, at)
      if (v > 7) c.problem(at, 'no board has a pixel past 7')
    },
    color: (v, at) => {
      const rgb = typeof v === 'string' ? COLORS[v] : v
      if (typeof v === 'string' && !rgb) return c.oneOf(v, at, Object.keys(COLORS))
      if (!Array.isArray(rgb) || rgb.length !== 3 || !rgb.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)) return c.problem(at, 'should be a color name or [r, g, b]')
      // Every board's pixels start off, so every run would meet it.
      return Math.max(...rgb) ? null : c.problem(at, 'black (off) cannot be checked: a board\'s pixels start off')
    },
  }),
}

// --------------------------------------------------------------- the result

function allIds(pack) {
  const out = []
  pack.missions.forEach((m, i) => {
    out.push([m.id, `missions[${i}]`])
    m.flow.forEach((s, j) => {
      out.push([s.id, `missions[${i}].flow[${j}]`])
      s.questions?.forEach((q, k) => out.push([q.id, `missions[${i}].flow[${j}].questions[${k}]`]))
      s.chapters?.forEach((c, k) => {
        out.push([c.id, `missions[${i}].flow[${j}].chapters[${k}]`])
        c.steps?.forEach((st, n) => out.push([st.id, `missions[${i}].flow[${j}].chapters[${k}].steps[${n}]`]))
      })
    })
  })
  return out
}

/** Fields that hold code, checks or names of things, where `{app}` is left as written. */
const NOT_WORDS = new Set(['id', 'board', 'code', 'pyCode', 'solution', 'python', 'check', 'assets', 'avatar', 'sim', 'format', 'continues', 'do', 'point', 'also', 'palette', 'to', 'pyTo', 'fx', 'mode', 'card', 'part', 'kind', 'matches'])

/** Two toolboxes as one: a later part's entry of the same id is the newer word on it. */
function joinTools(a, b) {
  if (!a?.length && !b?.length) return a || b
  const byId = new Map((a || []).map((tool) => [tool.id, tool]))
  for (const tool of b || []) byId.set(tool.id, tool)
  return [...byId.values()]
}

/**
 * The pack's words with `{app}` as the product's name (src/brand.js): titles,
 * briefs, Markdown, captions, quizzes. A pack is kept as its file's text and
 * read afresh each time, so a renamed product reads right in packs kept before.
 */
export function named(value, key = '') {
  if (NOT_WORDS.has(key)) return value
  if (typeof value === 'string') return value.replaceAll('{app}', BRAND.name)
  if (Array.isArray(value)) return value.map((v) => named(v))
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, named(v, k)]))
  return value
}

/**
 * The palette while a mission's step is open: the pack's, the mission's and
 * the step's libraries and open drawers together; `only` the nearest one
 * given (the step's, else the mission's, else the pack's). Null when none says.
 */
export function missionPalette(pack, mission, step) {
  const layers = [pack?.palette, mission?.palette, step?.palette].filter(Boolean)
  if (!layers.length) return null
  const union = (key) => [...new Set(layers.flatMap((p) => p[key] || []))]
  const only = layers.reduce((o, p) => (p.only !== undefined ? p.only : o), null)
  return { libraries: union('libraries'), more: union('more'), only }
}

function withDefaults(raw) {
  const pack = named(raw)
  return {
    ...pack,
    missions: pack.missions.map((m) => ({
      ...m,
      flow: m.flow.map((s) => (s.type === 'objective' || s.type === 'journey' ? { xp: 5, board: pack.board, ...s } : s)),
    })),
  }
}
