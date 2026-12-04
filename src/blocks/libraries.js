/**
 * Libraries: blocks a beginner's palette leaves out until something asks for
 * them. Each is a category of its own, with the Python module it imports, and
 * is switched on three ways: by the student (the palette's "Add a library"),
 * by an import in the student's Python, or by the open mission
 * (docs/mission-packs.md, `palette`). The default palette never changes.
 *
 * This file is the registry, as data: no Blockly, so the pack checker can
 * read it too. The blocks themselves are defined like any other (random.js),
 * and their toolbox entries are here, beside the library they belong to.
 *
 * A library: {
 *   id        what a pack names it by (`random`), its category's toolbox id, and its
 *             colour's name in theme.js HUE (`random_category`, `random_blocks`)
 *   name      its category's name, a key in the string table
 *   modules   the Python modules whose import switches it on
 *   boards    the boards that have it
 *   contents  its category's blocks (toolbox entries)
 *   more      its "more" drawer: blocks for later, shown when the drawer is open
 * }
 */

const num = (value) => ({ shadow: { type: 'math_number', fields: { NUM: value } } })
const block = (type, inputs) => (inputs ? { kind: 'block', type, inputs } : { kind: 'block', type })

const FIRIA_BOARDS = ['codebot', 'codex', 'codeair']

export const LIBRARIES = [
  {
    id: 'random',
    name: 'cat.random',
    modules: ['random'],
    boards: [...FIRIA_BOARDS, 'generic'],
    contents: [block('random_below', { STOP: num(10) })],
    more: [block('random_range', { START: num(1), STOP: num(7) })],
  },
]

/** The libraries a board has, in the order their categories appear. */
export function librariesFor(board) {
  return LIBRARIES.filter((lib) => lib.boards.includes(board))
}

/** One of a board's libraries by its id, or null. */
export function libraryOf(board, id) {
  return librariesFor(board).find((lib) => lib.id === id) || null
}

/** Every block type a library's category or drawer holds. */
export function blockTypesOf(library) {
  return [...library.contents, ...library.more].filter((item) => item.kind === 'block').map((item) => item.type)
}

/**
 * The libraries a program's Python imports, by id: `import random`,
 * `from random import randrange`, `import random as r`. Only whole import
 * lines at the start of a line count, not the word in a comment or string.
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
