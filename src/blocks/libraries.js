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
 *   load      its part: () => import('./libraries/<id>.js'), which imports
 *             nothing (so the app's code is not split out of the first visit's
 *             part to share with it) and exports `strings` ({ en, es } tables),
 *             `install(kit)` (defines its blocks with the kit's defineBlocks,
 *             value and Order), `contents` (its category's toolbox entries) and
 *             `more` (its "more" drawer's)
 * }
 */

const FIRIA_BOARDS = ['codebot', 'codex', 'codeair']

export const LIBRARIES = [
  {
    id: 'random',
    name: 'cat.random',
    colour: '#c2504a',
    modules: ['random'],
    boards: [...FIRIA_BOARDS, 'generic'],
    blocks: ['random_below', 'random_range'],
    load: () => import('./libraries/random.js'),
  },
]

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
 * With no board, any library's.
 */
export function librariesImportedBy(text, board) {
  // A docstring or other triple-quoted text is not code, however its lines start.
  text = text.replace(/("""|''')[\s\S]*?(\1|$)/g, '')
  const found = []
  for (const lib of librariesFor(board)) {
    const modules = lib.modules.map((m) => m.replace(/\./g, '\\.')).join('|')
    const line = new RegExp(`^[ \\t]*(?:import[ \\t]+(?:[\\w.]+[ \\t]*(?:as[ \\t]+\\w+)?[ \\t]*,[ \\t]*)*(?:${modules})\\b|from[ \\t]+(?:${modules})[ \\t]+import\\b)`, 'm')
    if (line.test(text)) found.push(lib.id)
  }
  return found
}

/** The libraries whose blocks are among these block types, by id. */
export function librariesUsedBy(types, board) {
  const have = new Set(types)
  return librariesFor(board)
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
  // Python inside JSON has its line breaks written `\n`.
  const python = String(text).replace(/\\n/g, '\n')
  return [...new Set([...librariesUsedBy(types), ...librariesImportedBy(python)])]
}

// ------------------------------------------------------------ loading

const loaded = new Map() // id → its part
const loading = new Map() // id → the promise of it
let kit = null

/**
 * What a library's part is given to install itself: { defineBlocks, value,
 * Order, addStrings }. blocks/index.js provides it; until then (the pack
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
  return LIBRARIES.filter((lib) => loaded.has(lib.id)).map((lib) => lib.id)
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
  const wanted = [...new Set(ids)].filter((id) => LIBRARIES.some((l) => l.id === id))
  await Promise.all(
    wanted.map((id) => {
      const lib = LIBRARIES.find((l) => l.id === id)
      if (!kit || loaded.has(id)) return null
      if (!loading.has(id)) {
        loading.set(
          id,
          lib
            .load()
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
