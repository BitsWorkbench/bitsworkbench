/**
 * Which libraries (blocks/libraries.js) the palettes show, and which "more"
 * drawers are open: the one answer both palettes, blocks and Python, draw.
 *
 * A library is on when any of these says so:
 * - the student added it (the palette's "Add a library"), or an import in
 *   their Python switched it on (typed, or Python turned into blocks). Both
 *   are kept in this browser, per board, so they survive a reload, until the
 *   student removes the library again;
 * - the program uses it now: its blocks are on the canvas, or the typed
 *   Python imports it. Nothing a program uses ever leaves the palette;
 * - the open mission names it (docs/mission-packs.md, `palette`), for as long
 *   as one of its steps is open.
 * With none of these, the palette is the default a beginner always sees.
 */
import { LIBRARIES, librariesFor, libraryOf, librariesImportedBy, librariesUsedBy } from '../blocks/libraries.js'
import { ADD_LIBRARY_ID, MORE_KEY } from '../blocks/toolbox.js'
import { t } from '../i18n/index.js'

const STORAGE_KEY = 'opencodebot.libraries.v1'

const ADD_KEY = 'library-add:'
const REMOVE_KEY = 'library-remove:'

export class PaletteChoice extends EventTarget {
  constructor() {
    super()
    /** { [board]: [library id] }: added by the student or switched on by an import. */
    this.kept = this._read()
    /** The program's own use, for one board: { board, ids }. */
    this.used = { board: null, ids: [] }
    /** The open mission's palette ({ libraries, more, only }), or null. */
    this.mission = null
    /** Drawers the student opened (true) or closed (false), by category id. */
    this.drawers = new Map()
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
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.kept))
    } catch {
      // Private browsing, or a full quota: the libraries stay on until the page goes.
    }
  }

  /** Run `change` and say so if it changed what the palettes show. */
  _changing(board, change) {
    const before = JSON.stringify(this.paletteFor(board))
    change()
    if (JSON.stringify(this.paletteFor(board)) !== before) this.dispatchEvent(new CustomEvent('change'))
  }

  /** The libraries kept on for a board (added, or switched on by an import), that the board has. */
  keptFor(board) {
    return (this.kept[board] || []).filter((id) => libraryOf(board, id))
  }

  /** Switch a library on for a board, kept until removed. */
  add(board, id) {
    if (!libraryOf(board, id) || this.keptFor(board).includes(id)) return
    this._changing(board, () => {
      this.kept[board] = [...this.keptFor(board), id]
      this._write()
    })
  }

  /** Switch a kept library off again (one the program or the mission uses stays: see status). */
  remove(board, id) {
    if (!this.keptFor(board).includes(id)) return
    this._changing(board, () => {
      this.kept[board] = this.keptFor(board).filter((x) => x !== id)
      this._write()
    })
  }

  /** Python the student typed or turned into blocks: each library it imports is switched on. */
  switchOnImports(board, text) {
    for (const id of librariesImportedBy(text || '', board)) this.add(board, id)
  }

  /**
   * What the program uses now, from its blocks (block types) or its typed
   * Python (text): those libraries stay on while it does.
   */
  setUsed(board, { types = [], text = '' } = {}) {
    const ids = [...new Set([...librariesUsedBy(types, board), ...librariesImportedBy(text, board)])]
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

  /** Open a category's "more" drawer, or close it. */
  toggleMore(board, id) {
    this._changing(board, () => {
      this.drawers.set(id, !this.paletteFor(board).open.includes(id))
    })
  }

  /** Why a library is on for a board: 'used', 'mission' or 'kept'; null when it is off. */
  why(board, id) {
    if (this.used.board === board && this.used.ids.includes(id)) return 'used'
    const mission = this.mission
    if (mission && [...(mission.libraries || []), ...(mission.only || [])].includes(id)) return 'mission'
    if (this.keptFor(board).includes(id)) return 'kept'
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
 * The board's libraries as the "Add a library" lists show them, in both
 * palettes: { id, name, about, action, text } each, where `action` is 'add'
 * or 'remove' (a button saying `text`), or null (`text` says why it stays).
 */
export function libraryRows(choice, board) {
  return choice.status(board).map((lib) => {
    const name = t(lib.name)
    const row = { id: lib.id, name, about: t(`${lib.name}.about`) }
    if (lib.why === 'kept') return { ...row, action: 'remove', text: t('library.remove', { name }) }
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
    workspace.registerButtonCallback(MORE_KEY + lib.id, () => choice.toggleMore(board(), lib.id))
  }
  choice.addEventListener('change', () => blockWorkspace.refreshPalette())
  // The program's own use, after every change to it (blocks, or typed Python).
  blockWorkspace.addEventListener('change', () => {
    const text = blockWorkspace.mode === 'text' ? blockWorkspace.pythonText : ''
    // An import typed in the Python switches its library on, and it stays on.
    if (text) choice.switchOnImports(board(), text)
    const types = blockWorkspace.mode === 'text' ? [] : workspace.getAllBlocks(false).map((b) => b.type)
    choice.setUsed(board(), { types, text })
  })
  // The list of libraries shows the change at once.
  choice.addEventListener('change', () => {
    if (workspace.getToolbox()?.getSelectedItem()?.getId?.() === ADD_LIBRARY_ID) workspace.refreshToolboxSelection()
  })
}
