/**
 * Which of a board's files are the student's, and what a file copied off a
 * board is called. The Files panel's "On the board" section
 * (ui/board-section.js) lists them; the device reads and changes them
 * (docs/device-targets.md).
 *
 * The section shows main.py, the program Run puts there, and the student's
 * own files: those at the top of the drive. Folders (lib/, sounds/), hidden
 * and system files, the board's startup files and its own modules are not
 * shown at all, so nothing that could harm the board is within reach.
 */
import { copyable, isBoardsOwn, isPython } from './companions.js'

/** Files a board's drive holds for itself, by lowercase name. */
const SYSTEM = new Set(['boot_out.txt', 'settings.toml', 'code.txt', 'main.txt', 'safemode.py', 'code.py', 'boot.py'])

/**
 * The board's listing, as the section shows it: { main, files }, main the
 * main.py entry (or null), files the student's, by name.
 */
export function studentFiles(entries) {
  let main = null
  const files = []
  for (const e of entries ?? []) {
    if (e.dir || e.name.startsWith('.')) continue
    const low = e.name.toLowerCase()
    if (low === 'main.py') main = e
    else if (!SYSTEM.has(low) && !isBoardsOwn(e.name)) files.push(e)
  }
  files.sort((a, b) => a.name.localeCompare(b.name))
  return { main, files }
}

/** Whether two names are one file on a board's drive, which ignores capitals. */
export const sameName = (a, b) => a.toLowerCase() === b.toLowerCase()

/**
 * Why a file may not be given this name on a board, as a string key (null:
 * it may): for Python, the rule for a name a program can import, and never
 * the board's own names; for any other file (a log), letters, digits and _
 * with one ending; and never a name already there in any capitals
 * (`others`: the other names on it).
 */
export function boardNameProblem(name, others) {
  if (isPython(name) ? !copyable(name) : !/^\w+(\.\w+)?$/.test(name) || SYSTEM.has(name.toLowerCase())) {
    return isBoardsOwn(name) || SYSTEM.has(name.toLowerCase()) ? 'boardFiles.nameReserved' : 'boardFiles.nameBad'
  }
  if (others.some((o) => sameName(o, name))) return 'boardFiles.nameTaken'
  return null
}

/**
 * The name for a copy of the board's `name` among `taken` (names in the
 * folder it goes to): its own if free, else helpers_codebot.py, then
 * helpers_codebot2.py. Still a name a program can import.
 */
export function copyName(name, board, taken) {
  const free = (n) => !taken.some((t) => sameName(t, n))
  if (free(name)) return name
  const [, stem, ext] = name.match(/^(.*?)(\.[^.]*)?$/)
  const tag = String(board || 'board').replace(/\W/g, '').toLowerCase() || 'board'
  for (let n = 1; ; n++) {
    const candidate = `${stem}_${tag}${n === 1 ? '' : n}${ext ?? ''}`
    if (free(candidate)) return candidate
  }
}

/**
 * Whether a program is a library: a file of the student's own functions,
 * which Run copies to the board under its own name instead of running it.
 * Its first line, and only that, is `# library`, in any capitals: a comment,
 * so the file still imports as usual on any board.
 */
export const isLibrary = (text) => /^#[ \t]*library[ \t]*\r?$/i.test(String(text ?? '').split('\n', 1)[0])

/** A new library's name among `taken`: my_library.py, then my_library2.py, each a name a program can import. */
export function libraryName(taken) {
  for (let n = 1; ; n++) {
    const name = `my_library${n === 1 ? '' : n}.py`
    if (!taken.some((t) => sameName(t, name))) return name
  }
}

/**
 * The copies of the board's `name` that copyName may have made before, among
 * `taken`: its own name, then helpers_codebot.py, helpers_codebot2.py and on,
 * in that order.
 */
export function earlierCopies(name, board, taken) {
  const [, stem, ext] = name.match(/^(.*?)(\.[^.]*)?$/)
  const tag = String(board || 'board').replace(/\W/g, '').toLowerCase() || 'board'
  const prefix = `${stem}_${tag}`.toLowerCase()
  const end = (ext ?? '').toLowerCase()
  const own = (n) => {
    if (sameName(n, name)) return 0
    const low = n.toLowerCase()
    if (!low.startsWith(prefix) || !low.endsWith(end)) return -1
    const rest = low.slice(prefix.length, low.length - end.length)
    if (rest === '') return 1
    return /^\d+$/.test(rest) && Number(rest) >= 2 ? Number(rest) : -1
  }
  return taken
    .map((n) => [n, own(n)])
    .filter(([, i]) => i >= 0)
    .sort((a, b) => a[1] - b[1])
    .map(([n]) => n)
}
