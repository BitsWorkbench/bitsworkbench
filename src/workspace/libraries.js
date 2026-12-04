/**
 * Which libraries (blocks/libraries.js) the palettes show, and which "more"
 * drawers are open: the one answer both palettes, blocks and Python, draw.
 *
 * A library is on when any of these says so:
 * - the student added it (the palette's "Add a library"): kept in this
 *   browser, per board, so it survives a reload, until the student removes it;
 * - the program uses it now: its blocks are on the canvas, or the student's
 *   Python imports it (or, for one with no module, is its: a `try:`), for as
 *   long as that is there. An import the
 *   blocks write themselves (`import random` for Blockly's own random
 *   integer) is the app's, not the student's, and switches nothing on;
 * - the open mission names it (docs/mission-packs.md, `palette`), for as long
 *   as one of its steps is open.
 * With none of these, the palette is the default a beginner always sees.
 *
 * A library's part loads when it is switched on (blocks/libraries.js
 * loadLibraries), and its category shows once it has; the default categories'
 * drawers' part (Logic, Math, Lists: DRAWERS) when one first opens.
 */
import { LIBRARIES, DRAWERS, librariesFor, libraryOf, librariesImportedBy, librariesUsedBy, librariesIn, loadLibraries, loadedLibrary, libraryLoads, drawerOf } from '../blocks/libraries.js'
import { ADD_LIBRARY_ID, MORE_KEY } from '../blocks/toolbox.js'
import { generatePython } from '../blocks/index.js'
import { t } from '../i18n/index.js'

const STORAGE_KEY = 'opencodebot.libraries.v1'

const ADD_KEY = 'library-add:'
const REMOVE_KEY = 'library-remove:'

export class PaletteChoice extends EventTarget {
  constructor() {
    super()
    /** { [board]: [library id] }: the libraries the student added. */
    this.added = this._read()
    /** The program's own use, for one board: { board, ids }. */
    this.used = { board: null, ids: [] }
    /** The open mission's palette ({ libraries, more, only }), or null. */
    this.mission = null
    /** Drawers the student opened (true) or closed (false), by category id. */
    this.drawers = new Map()
    // A library's part in: its category can show.
    libraryLoads.addEventListener('load', () => this.dispatchEvent(new CustomEvent('change')))
  }

  _read() {
    try {
      const kept = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}')
      return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {}
    } catch {
      return {}
    }
  }

  _write() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.added))
    } catch {
      // Private browsing, or a full quota: the libraries stay on until the page goes.
    }
  }

  /** Run `change` and say so if it changed what the palettes show; load the parts of the libraries now on, and of the drawers open. */
  _changing(board, change) {
    const before = JSON.stringify(this.paletteFor(board))
    change()
    const after = this.paletteFor(board)
    const drawers = after.open.map((id) => drawerOf(id)?.id).filter(Boolean)
    loadLibraries([...after.libraries, ...drawers].filter((id) => !loadedLibrary(id)))
    if (JSON.stringify(after) !== before) this.dispatchEvent(new CustomEvent('change'))
  }

  /** The libraries the student added for a board, that the board has. */
  addedFor(board) {
    return (this.added[board] || []).filter((id) => libraryOf(board, id))
  }

  /**
   * The student adds a library for a board: on until they remove it. Kept
   * once its part has loaded; one that cannot load (offline) is not kept, and
   * says 'unavailable' (detail: its id), for the app to tell the student.
   */
  async add(board, id) {
    if (!libraryOf(board, id) || this.addedFor(board).includes(id)) return
    if ((await loadLibraries([id])).length) {
      this.dispatchEvent(new CustomEvent('unavailable', { detail: id }))
      return
    }
    if (this.addedFor(board).includes(id)) return
    this._changing(board, () => {
      this.added[board] = [...this.addedFor(board), id]
      this._write()
    })
  }

  /** The student removes a library they added (one the program or the mission uses stays: see status). */
  remove(board, id) {
    if (!this.addedFor(board).includes(id)) return
    this._changing(board, () => {
      this.added[board] = this.addedFor(board).filter((x) => x !== id)
      this._write()
    })
  }

  /**
   * What the program uses now: in blocks, its block types; in Python, the
   * libraries its text imports, less `ignore`, those whose import the app
   * wrote itself. Those libraries are on while it does.
   */
  setUsed(board, { types = [], text = '', ignore = [] } = {}) {
    const imported = librariesImportedBy(text, board).filter((id) => !ignore.includes(id))
    const ids = [...new Set([...librariesUsedBy(types, board), ...imported])]
    if (this.used.board === board && this.used.ids.join() === ids.join()) return
    this._changing(board, () => {
      this.used = { board, ids }
    })
  }

  /** The open mission's palette (pack.js missionPalette), or null when no mission is open. */
  setMission(palette, board) {
    if (JSON.stringify(palette || null) === JSON.stringify(this.mission)) return
    this._changing(board, () => {
      this.mission = palette || null
    })
  }

  /**
   * Open a category's "more" drawer, or close it. A default category's drawer
   * whose part cannot load (offline) closes again, and says 'unavailable'
   * (detail: the category's name key).
   */
  async toggleMore(board, id) {
    const opening = !this.paletteFor(board).open.includes(id)
    this._changing(board, () => {
      this.drawers.set(id, opening)
    })
    const part = drawerOf(id)
    if (opening && part && (await loadLibraries([part.id])).length) {
      this._changing(board, () => {
        this.drawers.set(id, false)
      })
      this.dispatchEvent(new CustomEvent('unavailable', { detail: `cat.${id}` }))
    }
  }

  /** Why a library is on for a board: 'used', 'mission' or 'added'; null when it is off. */
  why(board, id) {
    if (this.used.board === board && this.used.ids.includes(id)) return 'used'
    const mission = this.mission
    if (mission && [...(mission.libraries || []), ...(mission.only || [])].includes(id)) return 'mission'
    if (this.addedFor(board).includes(id)) return 'added'
    return null
  }

  /** The board's libraries, each with whether it is on and why: for the "Add a library" lists. */
  status(board) {
    return librariesFor(board).map((lib) => ({ ...lib, why: this.why(board, lib.id) }))
  }

  /** What the palettes show for a board (blocks/toolbox.js DEFAULT_PALETTE's shape). */
  paletteFor(board) {
    const libraries = librariesFor(board)
      .map((lib) => lib.id)
      .filter((id) => this.why(board, id))
    const ids = new Set([...librariesFor(board).map((lib) => lib.id), ...(this.mission?.more || []), ...this.drawers.keys()])
    const open = [...ids].filter((id) => (this.drawers.has(id) ? this.drawers.get(id) : !!this.mission?.more?.includes(id)))
    return { libraries, open, only: this.mission?.only || null }
  }
}

/**
 * The libraries what this browser keeps needs, by id: the saved program, its
 * kept copies and the files' layouts (anything in storage that names a
 * library's blocks or imports its module), and the libraries the student
 * added. The app loads them before it opens any of it, so nothing opens as
 * blocks this version does not know.
 */
export function librariesKept() {
  const ids = new Set()
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      const kept = localStorage.getItem(key) || ''
      // The libraries added: { board: [id] }.
      if (key === STORAGE_KEY) {
        try {
          Object.values(JSON.parse(kept) || {}).flat().forEach((id) => ids.add(String(id)))
        } catch {
          // not as this version keeps it: nothing added
        }
      } else librariesIn(kept).forEach((id) => ids.add(id))
    }
  } catch {
    // storage blocked: nothing kept
  }
  return [...ids]
}

/**
 * The board's libraries as the "Add a library" lists show them, in both
 * palettes: { id, name, about, action, text } each, where `action` is 'add'
 * or 'remove' (a button saying `text`), or null (`text` says why it stays).
 */
export function libraryRows(choice, board) {
  return choice.status(board).map((lib) => {
    const name = t(lib.name)
    const row = { id: lib.id, name, about: t(`${lib.name}.about`) }
    if (lib.why === 'added') return { ...row, action: 'remove', text: t('library.remove', { name }) }
    if (lib.why) return { ...row, action: null, text: t(lib.why === 'used' ? 'library.inUse' : 'library.forMission') }
    return { ...row, action: 'add', text: t('library.add', { name }) }
  })
}

/** The "Add a library" category's flyout in blocks: each library's name, what it is, and its button or why it stays. */
function libraryFlyout(choice, board) {
  const rows = libraryRows(choice, board)
  if (!rows.length) return [{ kind: 'label', text: t('library.none') }]
  return rows.flatMap((row) => [
    { kind: 'label', text: row.name, 'web-class': 'library-name' },
    { kind: 'label', text: row.about },
    row.action ? { kind: 'button', text: row.text, callbackKey: (row.action === 'add' ? ADD_KEY : REMOVE_KEY) + row.id } : { kind: 'label', text: row.text },
  ])
}

/**
 * Give a BlockWorkspace its libraries: the "Add a library" category, the
 * buttons in it and in each "more" drawer, and the toolbox drawn again when
 * `choice` changes, with the category that was open still open.
 */
export function installLibraries(blockWorkspace, choice) {
  const workspace = blockWorkspace.workspace
  const board = () => blockWorkspace.targetId
  workspace.registerToolboxCategoryCallback('LIBRARIES', () => libraryFlyout(choice, board()))
  for (const lib of LIBRARIES) {
    workspace.registerButtonCallback(ADD_KEY + lib.id, () => choice.add(board(), lib.id))
    workspace.registerButtonCallback(REMOVE_KEY + lib.id, () => choice.remove(board(), lib.id))
  }
  for (const id of [...LIBRARIES.map((lib) => lib.id), ...DRAWERS.flatMap((d) => d.categories)]) {
    workspace.registerButtonCallback(MORE_KEY + id, () => choice.toggleMore(board(), id))
  }
  choice.addEventListener('change', () => blockWorkspace.refreshPalette())
  // In Python, the blocks stay as they were when the student switched: the
  // imports their Python writes for libraries they do not use (Blockly's random
  // integer writes `import random`) are the app's, and switch nothing on.
  // Worked out again only when the blocks or the board change.
  let appImports = null
  workspace.addChangeListener((e) => {
    if (!e.isUiEvent) appImports = null
  })
  blockWorkspace.addEventListener('toolbox', () => {
    appImports = null
  })
  const ignored = (types) => {
    appImports ??= librariesImportedBy(generatePython(workspace, board()), board()).filter((id) => !librariesUsedBy(types, board()).includes(id))
    return appImports
  }
  // The program's own use, after every change to it (blocks, or typed Python).
  blockWorkspace.addEventListener('change', () => {
    const types = workspace.getAllBlocks(false).map((b) => b.type)
    if (blockWorkspace.mode === 'text') choice.setUsed(board(), { text: blockWorkspace.pythonText, ignore: ignored(types) })
    else choice.setUsed(board(), { types })
  })
  // The list of libraries shows the change at once.
  choice.addEventListener('change', () => {
    if (workspace.getToolbox()?.getSelectedItem()?.getId?.() === ADD_LIBRARY_ID) workspace.refreshToolboxSelection()
  })
}
