/**
 * The Blockly workspace: injection, per-device toolbox swapping, and keeping
 * the student's work safe in localStorage between visits.
 */
import * as Blockly from 'blockly/core'
import { pythonGenerator } from 'blockly/python'
import { toolboxFor, cuteTheme, generatePython } from '../blocks/index.js'
import { HEADER_COMMENT, markedPython, savedBlocks, writtenPython } from '../blocks/generate.js'
import { t } from '../i18n/index.js'
import starterWords from '../i18n/starter-words.js'
import { librariesIn, loadedLibrary } from '../blocks/libraries.js'
import { docstringUnwritten } from '../blocks/comments.js'
import { MIN_CLEAR } from '../learn/journey/places.js'
import { functionsFlyout } from '../blocks/module-calls.js'
import { onModulesChange } from '../blocks/modules.js'
import { TypedCheck, TOLD, halfTyped } from '../blocks/check.js'
import { loading, typedOf, followRename, whyNotRename } from '../blocks/typed.js'

const STORAGE_KEY = 'opencodebot.project.v1'
/**
 * Saved projects this version could not open, each kept under its own key by
 * the time it was found (`opencodebot.project.unopened.<ms>`), never over an
 * earlier one: one saved by a newer version (a block or a slot this one does
 * not have), or one no version opens (cut off, say). See restore.
 */
const COPY_PREFIX = 'opencodebot.project.unopened.'
/** At most this many copies: past them a new one is not kept (the saved project is still not written over). */
const MAX_COPIES = 8

/**
 * Every name a program's `# Device:` line has given a board, in either
 * language. The blocks write the line for the board picked, so a program saved
 * under another board than its own carries that one's.
 */
const BOARD_NAMES = [
  'CodeBot CB3', 'CodeBot CB2 (older model)', 'CodeBot CB2 (modelo anterior)', 'CodeX handheld', 'CodeX de mano', 'CodeAIR drone', 'Dron CodeAIR',
  'Other Python board', 'Otra placa Python', 'MicroPython / CircuitPython board', 'Placa MicroPython / CircuitPython',
]

/**
 * A program without the header the blocks wrote on it: the banner, then a
 * board by its name. Null if it does not start with exactly that. Line
 * endings are as Windows writes them or not, the last one there or not: a file
 * can lose either on its way through another program, unchanged by anyone.
 */
function unheaded(python) {
  const [banner, device, ...program] = python.replace(/\r\n/g, '\n').replace(/([^\n])$/, '$1\n').split('\n')
  const ours = banner.startsWith('# Made with ') && HEADER_COMMENT(banner.slice(2)) && BOARD_NAMES.some((name) => device === `# Device: ${name}`)
  return ours ? program.join('\n') : null
}

function readStorage(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/**
 * The blocks' format, stamped on every saved project (`formatVersion`). A
 * version that finds a newer one than it knows does not open the project
 * (restore keeps it, untouched): its blocks may hold a field, a slot or a
 * dropdown choice this version would drop without a word.
 *
 * BUMP IT whenever a block gains or loses a field, an input or a dropdown
 * choice, or a saved value comes to mean something else (CONTRIBUTING.md,
 * "Adding a block"). Projects saved before it existed are format 0.
 */
export const PROJECT_FORMAT_VERSION = 7

/** A project from a version newer than this one (loadProject). */
class NewerProjectError extends Error {}

/**
 * Blockly lets the program scroll until its edge reaches the middle of the
 * view. An open category's blocks lie over the program and can cover more
 * than that (Screen's, most of a Chromebook's blocks area), so while one is
 * open the program may scroll right until it sits just clear of them: a
 * mission can bring the block it points at out from under them
 * (journey/places.js reveal). The room the view is in now always stays, so a
 * category closing does not snap the program back; the student's own
 * scrolling gives it up. Blockly measures these in pixels.
 */
class ClearOfFlyout extends Blockly.MetricsManager {
  getPaddedContent_(view, content) {
    const padded = super.getPaddedContent_(view, content)
    const flyout = this.workspace_.getFlyout?.()
    const width = flyout?.isVisible?.() ? flyout.getWidth() : 0
    // only where the category leaves room beside it (not a phone): as clearArea in places.js
    const under = width && view.width - width >= MIN_CLEAR ? width : 0
    const left = Math.min(padded.left, under ? content.left - under - 32 : Infinity, view.left)
    return left < padded.left ? { ...padded, left } : padded
  }
}

/** A load error from a newer version's save: a newer format, a block type or a slot this version does not have. */
function fromNewerVersion(err) {
  return (
    err instanceof NewerProjectError ||
    err instanceof Blockly.serialization.exceptions.MissingConnection ||
    /^Invalid block definition for type/.test(err?.message || '')
  )
}
export const DEFAULT_PROJECT_NAME = t('project.default')

/** Space between stacks lined up below the others (workspace units). */
const PLACE_GAP = 48

/** What a stack or note on the canvas is, for keeping its place: its kind, and a function's name or a note's text. */
function placeKey(item) {
  if (item instanceof Blockly.BlockSvg) return `${item.type}:${item.getField('NAME') ? item.getFieldValue('NAME') : ''}`
  return `note:${item.getText()}`
}

/** Tidy a project name: one line, no runs of spaces, never empty. */
export function cleanProjectName(name) {
  const tidy = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60)
  return tidy || DEFAULT_PROJECT_NAME
}

/** A file name made from a project name, safe on every operating system. */
export function fileNameFor(name, extension) {
  const base = cleanProjectName(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return `${base || 'project'}.${extension}`
}

/**
 * Add Comment opens the comment's note, ready to type in. Blockly's leaves it
 * closed behind a "?" on the block, which a student new to comments does not
 * know to press (Micro Musician's review: Add Comment seemed to add only a "?").
 */
let commentsOpen = false
function openNewComments() {
  if (commentsOpen) return
  commentsOpen = true
  watchCommentTyping()
  const item = Blockly.ContextMenuRegistry.registry.getItem('blockComment')
  if (!item) return
  const COMMENT = Blockly.icons.IconType.COMMENT
  const add = item.callback
  item.callback = (scope, ...rest) => {
    const block = scope.block
    const adding = !!block && !block.hasIcon(COMMENT)
    add(scope, ...rest)
    if (!adding) return
    const icon = block.getIcon(COMMENT)
    Promise.resolve(icon?.setBubbleVisible(true)).then(() => {
      // Its text box, to type in (on a phone the keyboard comes up).
      const editor = icon?.getBubble?.()?.getEditor?.()
      if (editor) Blockly.getFocusManager().focusNode(editor)
    })
  }
}

/**
 * A comment's words reach its block as they are typed (a pause in typing),
 * not only once its text box loses the focus: Blockly keeps them on the
 * textarea's change, so a step on the comment waited for the student to tap
 * elsewhere. The change, fired, leaves the caret be.
 */
function watchCommentTyping() {
  let typed = null
  document.addEventListener('input', (e) => {
    const box = e.target
    if (!box.matches?.('textarea.blocklyCommentText')) return
    clearTimeout(typed)
    typed = setTimeout(() => box.isConnected && box.dispatchEvent(new Event('change')), 400)
  }, true)
}

export class BlockWorkspace extends EventTarget {
  /**
   * `palette(board)` says what the toolbox shows beyond the default
   * (workspace/libraries.js PaletteChoice.paletteFor); left out, the default.
   */
  constructor(container, targetId = null, { palette = () => undefined } = {}) {
    super()
    this.targetId = targetId
    this.paletteOf = palette
    this.name = DEFAULT_PROJECT_NAME
    /** 'blocks', or 'text' once the student starts typing Python. */
    this.mode = 'blocks'
    /** The typed program, used only in text mode. */
    this.pythonText = ''
    const toolbox = this._toolbox()
    this._toolboxDrawn = JSON.stringify(toolbox)
    openNewComments()
    this.workspace = Blockly.inject(container, {
      toolbox,
      theme: cuteTheme,
      renderer: 'zelos',
      trashcan: true,
      sounds: false,
      // Bundled locally so the editor still works with no internet.
      media: './blockly-media/',
      grid: { spacing: 28, length: 3, colour: '#ece9e1', snap: true },
      zoom: { controls: true, wheel: true, startScale: 0.85, minScale: 0.4, maxScale: 2, scaleSpeed: 1.1 },
      move: { scrollbars: true, drag: true, wheel: true },
      plugins: { metricsManager: ClearOfFlyout },
    })
    // Variables: Blockly's own, with a number in **set x to** (as **change x by** has), so the
    // value is there to click and type: an empty slot writes `x = 0`, and plugging a 0 in changes nothing a guide could see.
    this.workspace.registerToolboxCategoryCallback(Blockly.VARIABLE_CATEGORY_NAME, (ws) =>
      Blockly.Variables.flyoutCategory(ws).map((item) =>
        item.kind === 'block' && item.type === 'variables_set' && !item.inputs?.VALUE ? { ...item, inputs: { ...item.inputs, VALUE: { shadow: { type: 'math_number', fields: { NUM: 0 } } } } } : item,
      ),
    )

    // Functions: Blockly's own, then a block for each function of the program's other files (safety.py).
    this.workspace.registerToolboxCategoryCallback(Blockly.PROCEDURE_CATEGORY_NAME, functionsFlyout)
    onModulesChange(() => this.workspace?.refreshToolboxSelection())

    // A typed program's variable takes no name its Python has for something else: the app says so.
    const variables = this.workspace.getVariableMap()
    const rename = variables.renameVariable
    variables.renameVariable = (variable, name) => {
      const from = variable.getName()
      if (from === name || !typedOf(this.workspace)) return rename.call(variables, variable, name)
      const why = Blockly.Events.getRecordUndo() ? whyNotRename(this.workspace, from, name, generatePython(this.workspace, this.targetId)) : null
      if (why) {
        this.dispatchEvent(new CustomEvent('notrenamed', { detail: { why, from, name } }))
        return variable
      }
      // Another of that name (one nothing uses, or one a function's input made as it was undone) gives way
      // to this one: left there, Blockly would keep that and drop this, which the blocks were typed with.
      const other = variables.getAllVariables().find((v) => v.getName() === name)
      if (other && other !== variable) {
        // (A function and its calls keep their inputs' variables in lists of their own.)
        const mine = (model) => (model.getId() === other.getId() ? variable : model)
        for (const block of this.workspace.getAllBlocks(false)) {
          if (block.argData_) for (const input of block.argData_) input.model = mine(input.model)
          else if (block.argumentVarModels_) block.argumentVarModels_ = block.argumentVarModels_.map(mine)
          else block.renameVarById(other.getId(), variable.getId())
        }
        variables.deleteVariable(other)
      }
      // Blockly takes `b` and `B` for one name and would make them one variable: a typed program can have both.
      if (!variables.getAllVariables().some((v) => v !== variable && v.getName().toLowerCase() === name.toLowerCase())) return rename.call(variables, variable, name)
      Blockly.Events.fire(new (Blockly.Events.get(Blockly.Events.VAR_RENAME))(variable, name))
      variable.setName(name)
      for (const block of this.workspace.getAllBlocks(false)) block.updateVarName(variable)
      return variable
    }

    // A typed program's blocks change only what the student changed: anything else is undone, and the app says why.
    this.check = new TypedCheck(this.workspace, {
      write: (ws) => markedPython(ws, this.targetId, { aside: halfTyped }),
      program: (ws) => writtenPython(ws, this.targetId),
      follow: (event) => followRename(this.workspace, event, pythonGenerator),
      undone: (detail) => this.dispatchEvent(new CustomEvent('notkept', { detail })),
      changed: () => this.dispatchEvent(new CustomEvent('change')),
      tooMuch: (python) => {
        this.setMode('text', python)
        this.dispatchEvent(new CustomEvent('toomuch'))
      },
    })
    this.workspace.addChangeListener((event) => {
      if (event.isUiEvent) {
        // (Told before what the drop moved.)
        if (event.type === TOLD || (event.type === Blockly.Events.BLOCK_DRAG && !event.isStart)) this.check.soon()
        return
      }
      this.check.saw(event)
    })
  }

  resize() {
    Blockly.svgResize(this.workspace)
  }

  /** No blocks on the canvas. */
  get hasNoBlocks() {
    return this.workspace.getTopBlocks(false).length === 0
  }

  /**
   * Nothing to lose: no blocks and no typed Python. Everything that would
   * replace or clear the project checks this, so typed code counts as work.
   */
  get isEmpty() {
    // (A typed program may have no blocks: its imports alone, which can run a module of the student's.)
    const typed = this.mode === 'text' ? this.pythonText : this.workspace.typedProgram?.text ?? ''
    return this.hasNoBlocks && !typed.trim()
  }

  /**
   * The canvas holds its board's starter program as it came: nothing of the
   * student's yet. A starter this version retired, kept from an earlier visit,
   * counts too, so it is replaced as today's would be, and so does either one
   * saved in another language.
   */
  get isStarter() {
    const starters = [STARTER_PROJECTS[this.targetId], ...(RETIRED_STARTERS[this.targetId] ?? [])].filter(Boolean)
    if (this.mode === 'text' || !starters.length) return false
    const mine = generatePython(this.workspace, this.targetId)
    return starters.flatMap((starter) => inEachLanguage(starter.blocks)).some((blocks) => {
      const scratch = new Blockly.Workspace()
      try {
        Blockly.serialization.workspaces.load(blocks, scratch)
        return generatePython(scratch, this.targetId) === mine
      } finally {
        scratch.dispose()
      }
    })
  }

  /**
   * Put today's starter in place of one this version retired, kept from an
   * earlier visit: the old ones moved the board as soon as they ran. Only one
   * exactly as it came. The blocks (those behind Python too) must be the old
   * starter's and nothing more, not a loose or disabled block, an unused
   * variable or a note; the Python on show, and `fileText`, the open file's
   * own, must be what the blocks wrote for it, header included. Anything else
   * is the student's, and stays. Its name and view are kept. True if it was
   * put there.
   */
  renewStarter(fileText = null) {
    const ws = this.workspace
    const starter = STARTER_PROJECTS[this.targetId]
    const retired = RETIRED_STARTERS[this.targetId] ?? []
    if (!starter || !retired.length || ws.getTopComments(false).length) return false
    const text = this.mode === 'text'
    const texts = [text ? this.pythonText : null, fileText].filter((python) => python !== null)
    const parts = (w) => `${w.getAllBlocks(false).length} ${w.getVariableMap().getAllVariables().length}`
    // Python opened with no blocks behind it yet (a file with no layout kept) is judged by its text.
    const drawn = !text || parts(ws) !== '0 0'
    const everyWay = retired.flatMap((starter) => inEachLanguage(starter.blocks).map((blocks) => ({ ...starter, blocks })))
    const old = everyWay.some(({ blocks, spelled }) => {
      const scratch = new Blockly.Workspace()
      try {
        Blockly.serialization.workspaces.load(blocks, scratch)
        const bare = (w) => generatePython(w, this.targetId).split('\n').slice(2).join('\n') // the header is today's, whatever the language calls the board
        const written = [bare(scratch)]
        for (const [now, was] of spelled) written.push(written.at(-1).replace(now, was))
        // Blocks made from an older file's Python keep its spelling, so any of them will do here too.
        const mine = [bare(ws), unheaded(generatePython(ws, this.targetId))]
        if (drawn && (parts(ws) !== parts(scratch) || !mine.some((python) => written.includes(python)))) return false
        return texts.every((t) => written.includes(unheaded(t)))
      } finally {
        scratch.dispose()
      }
    })
    if (!old) return false
    this.loadProject(starter)
    if (text) this.setMode('text', generatePython(ws, this.targetId))
    return true
  }

  /** Swap the toolbox when the teacher (or a plugged-in board) picks a device. */
  setTarget(targetId) {
    if (targetId === this.targetId) return
    this.targetId = targetId
    this._updateToolbox()
    this.check.again()
    this.dispatchEvent(new CustomEvent('change'))
  }

  /** Build the toolbox again for the same board (its flavor changed: device/flavor.js). */
  refreshToolbox() {
    this._updateToolbox()
    this.check.again()
    this.dispatchEvent(new CustomEvent('change'))
  }

  /**
   * Draw the toolbox again if what it shows changed (a library switched on or
   * off, a drawer opened), with the category that was open still open.
   */
  refreshPalette() {
    const next = this._toolbox()
    if (JSON.stringify(next) === this._toolboxDrawn) return
    const toolbox = this.workspace.getToolbox()
    const open = toolbox?.getSelectedItem()?.getId?.()
    this._updateToolbox(next)
    const item = open && toolbox.getToolboxItemById(open)
    if (item?.isVisible?.()) toolbox.setSelectedItem(item)
  }

  /** The toolbox for the board, with what the palette shows beyond the default. */
  _toolbox() {
    return toolboxFor(this.targetId, this.paletteOf(this.targetId))
  }

  _updateToolbox(next = this._toolbox()) {
    this._toolboxDrawn = JSON.stringify(next)
    this.workspace.updateToolbox(next)
    // Hidden categories (the CodeTrek) come back hidden: their owners show them again.
    this.dispatchEvent(new CustomEvent('toolbox'))
  }

  /** No blocks, nothing kept of the program they were (blocks/typed.js), and nothing of it to undo to. */
  emptyCanvas() {
    const undo = Blockly.Events.getRecordUndo()
    Blockly.Events.setRecordUndo(false)
    try {
      this.workspace.clear()
    } finally {
      Blockly.Events.setRecordUndo(undo)
    }
    this.workspace.typedProgram = null
    this.workspace.clearUndo()
    this.check.start()
  }

  clear() {
    this.emptyCanvas()
    this.setMode('blocks')
    this.dispatchEvent(new CustomEvent('replace'))
    this.dispatchEvent(new CustomEvent('change'))
  }

  /**
   * The same project's program, as new blocks (typed Python turned back into
   * blocks): the stacks are laid out in a column, in program order.
   */
  replaceBlocks(state) {
    const before = this._places()
    Blockly.serialization.workspaces.load(state, this.workspace)
    this._keepPlaces(before, state)
    // (What was undone to would be the blocks of another program.)
    this.workspace.clearUndo()
    this.check.start()
    this.showProgram()
    this.dispatchEvent(new CustomEvent('change'))
  }

  /**
   * The program in view: centred, but a program wider or taller than the view
   * (a phone's) shows its left edge and its top, where it starts.
   */
  showProgram() {
    const ws = this.workspace
    ws.scrollCenter()
    const box = ws.getBlocksBoundingBox()
    const view = ws.getMetricsManager().getViewMetrics(true)
    const margin = 12
    const dx = Math.max(0, view.left + margin - box.left) * ws.scale
    const dy = Math.max(0, view.top + margin - box.top) * ws.scale
    if (dx || dy) ws.scroll(ws.scrollX + dx, ws.scrollY + dy)
  }

  /** The stacks and notes on the canvas, top to bottom. */
  _tops() {
    const notes = (this.workspace.getTopComments?.() || []).sort(
      (a, b) => a.getRelativeToSurfaceXY().y - b.getRelativeToSurfaceXY().y,
    )
    return [...this.workspace.getTopBlocks(true), ...notes]
  }

  /** Where each stack and note stands, by what it is (placeKey). */
  _places() {
    const places = new Map()
    for (const item of this._tops()) {
      const key = placeKey(item)
      if (!places.has(key)) places.set(key, [])
      places.get(key).push(item.getRelativeToSurfaceXY())
    }
    return places
  }

  /**
   * Stacks and notes that were on the canvas before (the "on start" stack,
   * "forever", a function by its name, a note by its text) keep their
   * places, and new ones line up below them. The blocks' Python follows
   * their order top to bottom, so when the old places would change that
   * order, or nothing was there before, the canvas is tidied instead.
   */
  _keepPlaces(before, state) {
    const tops = this._tops()
    const fresh = []
    const kept = []
    for (const item of tops) {
      const at = before.get(placeKey(item))?.shift()
      if (!at) {
        fresh.push(item)
        continue
      }
      item.moveTo(new Blockly.utils.Coordinate(at.x, at.y))
      kept.push(item)
    }
    if (!kept.length) return this.workspace.cleanUp()
    // Sizes are known once Blockly has drawn the new blocks.
    Blockly.renderManagement.triggerQueuedRenders(this.workspace)
    const left = Math.min(...kept.map((item) => item.getBoundingRectangle().left))
    let bottom = Math.max(...kept.map((item) => item.getBoundingRectangle().bottom))
    for (const item of fresh) {
      item.moveTo(new Blockly.utils.Coordinate(left, bottom + PLACE_GAP))
      bottom = item.getBoundingRectangle().bottom
    }
    const wanted = [
      ...(state.blocks?.blocks || []).map((b) => `${b.type}:${b.fields?.NAME ?? ''}`),
      ...(state.workspaceComments || []).map((c) => `note:${c.text}`),
    ]
    if (this._tops().map(placeKey).join('\n') !== wanted.join('\n')) {
      // Back to the order the state has, then tidied.
      Blockly.serialization.workspaces.load(state, this.workspace)
      this.workspace.cleanUp()
    }
  }

  /** Switch between blocks and typed Python. `text` seeds text mode. */
  setMode(mode, text = this.pythonText) {
    const next = mode === 'text' ? 'text' : 'blocks'
    const nextText = next === 'text' ? text : ''
    if (next === this.mode && nextText === this.pythonText) return
    this.mode = next
    this.pythonText = nextText
    this.dispatchEvent(new CustomEvent('mode'))
    this.dispatchEvent(new CustomEvent('change'))
  }

  setPythonText(text) {
    if (this.mode !== 'text' || text === this.pythonText) return
    this.pythonText = text
    this.dispatchEvent(new CustomEvent('change'))
  }

  rename(name) {
    const next = cleanProjectName(name)
    if (next === this.name) return
    this.name = next
    // The name is the open file's (the app sets it); the program is unchanged.
    this.dispatchEvent(new CustomEvent('rename'))
  }

  /**
   * A project is the blocks plus the board they were written for. Typed Python
   * on show as blocks (blocks/typed.js) is saved as its Python, in text mode
   * with no blocks behind it, and its blocks apart (`shown`): a version that
   * does not know those opens the program as the Python it is.
   */
  toProject() {
    const blocks = savedBlocks(this.workspace)
    const python = this.mode === 'text' ? this.pythonText : typedOf(this.workspace) ? generatePython(this.workspace, this.targetId) : null
    const shown = this.mode !== 'text' && python !== null
    return {
      format: 'opencodebot',
      version: 1,
      formatVersion: PROJECT_FORMAT_VERSION,
      name: this.name,
      device: this.targetId,
      // (Saved by a version that knows typed programs: App _fromEarlier.)
      knowsTyped: true,
      blocks: shown ? {} : blocks,
      ...(python !== null ? { mode: 'text', python } : {}),
      ...(shown ? { shown: blocks } : {}),
    }
  }

  loadProject(project) {
    if (!project?.blocks) throw new Error(t('openFailed.notProject'))
    if (Number(project.formatVersion) > PROJECT_FORMAT_VERSION) throw new NewerProjectError(t('openFailed.newer'))
    if (project.device) this.setTarget(project.device)
    // Starter programs carry no name; keep whatever the student called it.
    if (project.name) this.name = cleanProjectName(project.name)
    this.dispatchEvent(new CustomEvent('rename'))
    if (this._loadShown(project)) this.setMode('blocks')
    else {
      loading(() => Blockly.serialization.workspaces.load(project.blocks, this.workspace))
      this.setMode(project.mode, typeof project.python === 'string' ? project.python : '')
    }
    this.workspace.clearUndo()
    this.check.start()
    // Another project in place of this one (a file the app had open is no longer it).
    this.dispatchEvent(new CustomEvent('replace'))
    this.dispatchEvent(new CustomEvent('change'))
  }

  /** The blocks a typed program was on show as (toProject), if they write that program again; else its Python is the program. */
  _loadShown(project) {
    if (!project.shown || project.mode !== 'text' || typeof project.python !== 'string') return false
    try {
      loading(() => Blockly.serialization.workspaces.load(project.shown, this.workspace))
      return !!typedOf(this.workspace) && generatePython(this.workspace, this.targetId) === project.python
    } catch (err) {
      console.warn('blocks', err)
      return false
    }
  }

  /**
   * What the student is typing on a block is typed, and checked: before they do
   * something with the program (run it, save it, share it, turn it into Python).
   * Without it they would have the program from before (generate.js).
   */
  async finish() {
    if (this.mode !== 'text') await this.check.finish()
  }

  save() {
    // Another tab is the one editing: this one must not write over its work.
    if (this.readOnly) return
    // Nor may a version that could not open the saved project (restore).
    if (this.unopened) return
    // (In the middle of a change it is the program from before that is saved, and this one once it is done and checked: generate.js.)
    // Nor before what an earlier version left is safe beside the file (App _fromEarlier).
    if (this.holdsSave) return
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.toProject()))
      this.older = false
    } catch {
      // Private browsing, or a full quota: not worth interrupting a lesson.
      this.older = true
    }
  }

  /**
   * The open file holds the program. An older one left in this browser, where
   * it could not be saved, would be put over the file's on the next visit: it goes.
   */
  inFile() {
    if (!this.older) return
    try {
      localStorage.removeItem(STORAGE_KEY)
    } catch {
      // storage blocked: nothing is there
    }
  }

  /**
   * Bring back the saved project. The saved project, when it opens, is always
   * the one used. One this version cannot open is never written over: it is
   * kept as a copy, and `unopened` says why ('newer': saved by a newer version,
   * so nothing may be written from this page until it reloads; 'missing': its
   * blocks need a library whose part did not load (offline, or a page left on
   * an old build), so the same until it reloads; 'broken': no
   * version opens it, so nothing is written until the student starts over).
   * With nothing saved, the newest copy this version opens is brought back
   * (`restoredCopy`, its key: the app lets it go once it is saved again).
   * Copies are otherwise the app's to settle (copies, pythonOfCopy, dropCopy).
   */
  restore({ fileOpen = false } = {}) {
    const raw = readStorage(STORAGE_KEY)
    if (raw) {
      const why = this.tryLoad(raw)
      // (Its text as it was: a copy of it, kept by an older visit, can go.)
      if (!why) this.openedRaw = raw
      if (!why) this.fromEarlier = !JSON.parse(raw).knowsTyped
      if (!why) return true
      // `unopenedRaw`: the text kept; `copyKept`: whether a copy of it is stored for sure.
      this.unopenedRaw = raw
      this.copyKept = this.keepCopy(raw)
      this.unopened = why
      this.emptyCanvas()
      this.dispatchEvent(new CustomEvent('unopened', { detail: why }))
      return false
    }
    // A copy is brought back in place only where no file is open: its program would go over the file's.
    // (With one open, the app makes the copy a file of its own: _settleCopies.)
    if (fileOpen) return false
    for (const copy of this.copies().reverse()) {
      if (!this.tryLoad(copy.raw)) {
        this.restoredCopy = copy.key
        return true
      }
    }
    return false
  }

  /** Load a saved project's text: null when it opened, else why not ('newer', 'missing' or 'broken'). Nothing is saved meanwhile. */
  tryLoad(raw) {
    const was = this.unopened
    // A load that stops halfway must not be saved as it stands.
    this.unopened = 'loading'
    try {
      this.loadProject(JSON.parse(raw))
      // A docstring kept on a block is written back by a library's part: without it the program would change, as without its blocks.
      if (this.workspace.getAllBlocks(false).some(docstringUnwritten)) return 'missing'
      return null
    } catch (err) {
      if (!fromNewerVersion(err)) return 'broken'
      // Blocks this version has, in a library whose part did not load: not a newer version's (blocks/libraries.js).
      return librariesIn(raw).some((id) => !loadedLibrary(id)) ? 'missing' : 'newer'
    } finally {
      this.unopened = was
    }
  }

  /** The copies kept, oldest first: [{ key, raw }]. */
  copies() {
    const out = []
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i)
        if (key?.startsWith(COPY_PREFIX)) out.push({ key, raw: localStorage.getItem(key) })
      }
    } catch {
      // storage blocked: no copies to see
    }
    return out.sort((a, b) => Number(a.key.slice(COPY_PREFIX.length)) - Number(b.key.slice(COPY_PREFIX.length)))
  }

  /** Keep a save this version could not open, under a key of its own: true once a copy with this text is stored for sure. */
  keepCopy(raw) {
    const copies = this.copies()
    if (copies.some((c) => c.raw === raw)) return true
    if (copies.length >= MAX_COPIES) return false
    let at = Date.now()
    while (readStorage(COPY_PREFIX + at) !== null) at++
    try {
      localStorage.setItem(COPY_PREFIX + at, raw)
    } catch {
      // storage full or blocked: the saved project is still there, not written over
    }
    // Kept only if it reads back the same.
    return readStorage(COPY_PREFIX + at) === raw
  }

  /** Whether a project is saved in this browser. */
  isSaved() {
    return readStorage(STORAGE_KEY) !== null
  }

  /** Let a copy go: only once its program is safe elsewhere. */
  dropCopy(key) {
    if (!key.startsWith(COPY_PREFIX)) return
    try {
      localStorage.removeItem(key)
    } catch {
      // storage blocked: it stays, and is settled again next time
    }
  }

  /**
   * A copy's program as Python, read without touching the canvas: { python,
   * name, device }, or null where this version cannot open it either.
   */
  pythonOfCopy(raw) {
    const ws = new Blockly.Workspace()
    try {
      const project = JSON.parse(raw)
      // A newer format may hold what this version would drop: the copy waits for a version that knows it.
      if (Number(project.formatVersion) > PROJECT_FORMAT_VERSION) return null
      loading(() => Blockly.serialization.workspaces.load(project.blocks, ws))
      const device = project.device || this.targetId
      const python = project.mode === 'text' && typeof project.python === 'string' ? project.python : generatePython(ws, device)
      return { python, name: cleanProjectName(project.name), device }
    } catch {
      return null
    } finally {
      ws.dispose()
    }
  }

  /** Start over from a saved project no version opens (its copy is kept): saving works again. */
  startOver() {
    if (this.unopened !== 'broken' || !this.copyKept) return
    this.unopened = null
    this.dispatchEvent(new CustomEvent('startover'))
  }

  /** Flash a block red, e.g. when a program throws. */
  highlight(blockId) {
    this.workspace.highlightBlock(blockId || null)
  }
}

// A starter that moves the board waits for a button first: `was` is the
// board's "button was pressed" block, `fields` names the button.
const pressToGo = (was, fields) => ({
  type: 'controls_whileUntil',
  fields: { MODE: 'UNTIL' },
  inputs: {
    BOOL: { block: { type: was, fields } },
    DO: { block: { type: 'ocb_wait', inputs: { SECS: { shadow: { type: 'math_number', fields: { NUM: 0.05 } } } } } },
  },
})
// ...saying so first: "Press button 0 to go", then `block`.
const prompt = (block) => ({
  type: 'ocb_print',
  inputs: { TEXT: { shadow: { type: 'text', fields: { TEXT: t('example.text.pressToGo') } } } },
  next: { block },
})

const number = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })
const airFlight = {
  type: 'codeair_safe_flight',
  inputs: { DO: { block: {
    type: 'codeair_take_off', inputs: { HEIGHT: number(0.4) },
    next: { block: { type: 'codeair_hover', inputs: { SECS: number(2) }, next: { block: { type: 'codeair_land' } } } },
  } } },
}
// CodeAIR's starter: lit blue, it waits for button 0 as CodeBot's does (`was`, the block that
// reads it), then does `then`.
const airStarter = (was, then) => ({
  languageVersion: 0,
  blocks: [{
    type: 'ocb_on_start', x: 60, y: 60,
    inputs: { DO: { block: {
      type: 'codeair_pixels_fill', fields: { BRIGHT: 40 },
      inputs: { COLOR: { shadow: { type: 'ocb_color', fields: { COLOR: 'BLUE' } } } },
      next: { block: prompt({ ...pressToGo(was, { NUM: 'BTN_0' }), next: { block: then } }) },
    } } },
  }],
})
// Three beeps, a second apart, before the propellers turn.
const airCountdown = (next) => ({
  type: 'controls_for', fields: { VAR: { id: 'starter-count' } },
  inputs: {
    FROM: number(3), TO: number(1), BY: number(1),
    DO: { block: {
      type: 'codeair_beep', inputs: { FREQ: number(660), MS: number(100) },
      next: { block: { type: 'ocb_wait', inputs: { SECS: number(1) } } },
    } },
  },
  next: { block: next },
})

// Earlier starters (Dec 2026): before they waited for a button, and CodeAIR's before it
// counted down. One kept from an earlier visit, as it came, is still the starter (isStarter), and
// is replaced when it opens (renewStarter), in whatever language it was saved, known by the Python
// saved for it: `spelled` is how the blocks wrote it
// before, newest first: [what they wrote after, what they wrote then], each on top of the last.
const WAS_CODEAIR = {
  spelled: [
    ['with recorder as rec:', 'with recorder:'], // to Dec 4, 0.1.0 with it
    ['from codeair import *\n', 'from codeair import *\nfrom colors import *\n'], // to Nov 17
  ],
}
const RETIRED_STARTERS = {
  codebot: [{
    spelled: [['leds.user(0b11111111)', 'leds.user(0xFF)']],
    blocks: { blocks: { languageVersion: 0, blocks: [{
      type: 'ocb_on_start', x: 60, y: 60,
      inputs: { DO: { block: {
        type: 'codebot_drive_for', fields: { DIR: 'forward' },
        inputs: { POWER: { shadow: { type: 'math_number', fields: { NUM: 50 } } }, SECS: { shadow: { type: 'math_number', fields: { NUM: 1 } } } },
        next: { block: { type: 'codebot_leds_all', fields: { ON: '0xFF' } } },
      } } },
    }] } },
  }],
  codeair: [
    { ...WAS_CODEAIR, blocks: { blocks: { languageVersion: 0, blocks: [{ type: 'ocb_on_start', x: 60, y: 60, inputs: { DO: { block: airFlight } } }] } } },
    { ...WAS_CODEAIR, spelled: [], blocks: { blocks: airStarter('codeair_button_was', airFlight) } }, // Dec 13 to 22: only ever written as now
  ],
}

/** A starter's blocks as they are now, then with its words in each language (i18n/starter-words.js). */
function inEachLanguage(blocks) {
  const translated = Object.values(starterWords).map((words) => {
    const word = new Map(Object.entries(words).map(([key, text]) => [t(key), text]))
    return JSON.parse(JSON.stringify(blocks), (_, value) => word.get(value) ?? value)
  })
  return [blocks, ...translated]
}

export const STARTER_PROJECTS = {
  codex: {
    device: 'codex',
    blocks: {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'ocb_on_start',
            x: 60,
            y: 60,
            inputs: {
              DO: {
                block: {
                  type: 'codex_show',
                  inputs: { THING: { shadow: { type: 'text', fields: { TEXT: t('starter.hello') } } } },
                  next: {
                    block: {
                      type: 'codex_pixels_fill',
                      fields: { BRIGHT: 40 },
                      inputs: { COLOR: { shadow: { type: 'ocb_color', fields: { COLOR: 'PINK' } } } },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    },
  },
  codebot: {
    device: 'codebot',
    blocks: {
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'ocb_on_start',
            x: 60,
            y: 60,
            inputs: {
              DO: {
                // Waits for button 0, a light on meanwhile: the program on CodeBot runs again
                // whenever it is switched on or plugged in, on a desk too.
                block: {
                  type: 'codebot_ls_leds_all',
                  fields: { ON: '0b11111' },
                  next: {
                    block: prompt({
                      ...pressToGo('codebot_button_was', { NUM: '0' }),
                      next: {
                        block: {
                          type: 'codebot_ls_leds_all',
                          fields: { ON: '0b00000' },
                          next: {
                            block: {
                          type: 'codebot_drive_for',
                          fields: { DIR: 'forward' },
                          inputs: {
                            POWER: { shadow: { type: 'math_number', fields: { NUM: 50 } } },
                            SECS: { shadow: { type: 'math_number', fields: { NUM: 1 } } },
                          },
                          next: { block: { type: 'codebot_leds_all', fields: { ON: '0xFF' } } },
                            },
                          },
                        },
                      },
                    }),
                  },
                },
              },
            },
          },
        ],
      },
    },
  },
  codeair: {
    device: 'codeair',
    blocks: {
      // The button as it is now, not a press the board remembers (examples/index.js says why).
      blocks: airStarter('codeair_button', airCountdown(airFlight)),
      variables: [{ name: t('example.var.count'), id: 'starter-count' }],
    },
  },
}
