/**
 * A program's companion files: the other `.py` files in its folder that it
 * imports, which Run puts on the board (or the simulator's drive) first, so
 * that `import safety` finds the student's safety.py, as on CodeSpace.
 * Connecting copies nothing; Run copies only what the program imports.
 *
 * It writes to a real board, so it is careful:
 * - only `.py` files directly in the program's folder that the program
 *   imports (or a file it imports does), by their own names, at the top of
 *   the board's drive (never into lib/ or a subfolder);
 * - never a name the board needs for itself, in any case (the drive is FAT):
 *   main.py (Run's own), boot.py, code.py, or a module the board has
 *   (botcore.py, codex.py, colors.py, time.py, ...), which a student's file of
 *   that name would hide; nor two files whose names differ only by case.
 *   Those are refused, by name, and not copied;
 * - a file already copied to this board as it is now is not copied again.
 *   (The memory is this tab's, cleared when the board or simulator changes: a
 *   file changed on the board from elsewhere is not noticed.)
 *
 * A file once copied stays on the board until removed: Run does not delete
 * anything from a student's board.
 */

/**
 * Names Run never puts on a board, as module names, lowercase (the boards'
 * drives are FAT: `Code.py` is `code.py`). A file at the top of the drive
 * comes before the board's own modules on `sys.path`, so one of these names
 * would hide the real one, or take over the board.
 */
const RESERVED = new Set([
  // The board's own startup files (CircuitPython runs code.py before main.py, which is Run's own).
  'main', 'boot', 'code', 'safemode',
  // Modules the boards ship that the simulator does not carry (firialabs devices API).
  'commander', 'crtpstack', 'high_level_commander', 'motion_commander', 'position_hl_commander',
  'widgets', 'fulltest', 'lis2dh', 'lis2hh', 'mic_check', 'codex_drivers',
  // CircuitPython's and MicroPython's own modules.
  'array', 'binascii', 'board', 'builtins', 'busio', 'collections', 'digitalio', 'errno', 'gc', 'io', 'json',
  'math', 'microcontroller', 'micropython', 'neopixel', 'os', 'random', 're', 'select', 'storage', 'struct',
  'supervisor', 'sys', 'time', 'analogio', 'pwmio', 'audiocore', 'audiobusio', 'audiomp3', 'displayio', 'usb_cdc',
  // Everything the simulator's Python carries for the boards: modules, and packages by their folder.
  ...Object.keys(import.meta.glob('../sim/python/**/*.py')).flatMap((p) => {
    const parts = p.replace(/^\.\.\/sim\/python\/[^/]+\//, '').replace(/\.py$/, '').split('/')
    return [parts[0], parts.at(-1)].map((n) => n.toLowerCase())
  }),
])

const module = (name) => name.replace(/\.py$/i, '').toLowerCase()

/** Whether a file of this name is Python, however its extension is written. */
export const isPython = (name) => /\.py$/i.test(name)

/** Whether a file of this name is one the board needs for itself (boot.py, botcore.py), in any capitals. */
export const isBoardsOwn = (name) => isPython(name) && RESERVED.has(module(name))

/** Whether Run may put a file of this name on a board. */
export function copyable(name) {
  return /^[A-Za-z_]\w*\.py$/.test(name) && !RESERVED.has(module(name))
}

/**
 * The modules a program imports at the top of a package (`import a, b.c as d`
 * and `from e.f import g` give a, b and e), lowercase, as module() names them.
 */
export function importsOf(code) {
  const names = new Set()
  for (const m of code.matchAll(/^[ \t]*(?:from[ \t]+([A-Za-z_]\w*)(?:\.[\w.]*)?[ \t]+import\b|import[ \t]+([^\n#;]+))/gm)) {
    const parts = m[1] ? [m[1]] : m[2].split(',')
    for (const part of parts) {
      const name = /^\s*([A-Za-z_]\w*)/.exec(part)?.[1]
      if (name) names.add(name.toLowerCase())
    }
  }
  return names
}

/**
 * The companions of the program `code` at `path` in `store`: { files:
 * [{ name, text }], refused: [name] }, the other `.py` files beside it that
 * it imports, and those they import in turn. A file it does not import is
 * neither copied nor named. `missing`: whether it imports a file that could not
 * be read, or may be there though the store could not list what it holds now
 * (class-store.js, `listing`). `old`: whether a text is the one the store last
 * had, and may have changed since (`look`).
 */
export async function companionsOf(store, path, code) {
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  const own = path.split('/').pop()
  const wanted = importsOf(code)
  // With no import that could be a file Run copies, a store that is slow to answer is not asked: what it knows will do.
  const ask = [...wanted].some((name) => copyable(`${name}.py`))
  const { entries: all, listed } = ask && store.listing ? await store.listing(dir) : { entries: await store.list(dir, { kept: true }), listed: true }
  const entries = all.filter((e) => e.kind === 'file' && isPython(e.name) && e.name !== own)
  // On the board's drive, names differing only by case are one file: both are refused.
  const count = new Map()
  for (const e of [...entries, { name: own }]) count.set(module(e.name), (count.get(module(e.name)) || 0) + 1)
  const files = []
  const refused = []
  const seen = new Set()
  let unread = false
  let old = false
  // The files wanted so far, read together (a store can be slow to answer), then those they import in turn.
  for (let batch; (batch = entries.filter((e) => !seen.has(e.name) && wanted.has(module(e.name)))).length; ) {
    for (const e of batch) seen.add(e.name)
    const fit = batch.filter((e) => copyable(e.name) && count.get(module(e.name)) === 1)
    refused.push(...batch.filter((e) => !fit.includes(e)).map((e) => e.name))
    const looks = await Promise.all(fit.map((e) => (store.look ? store.look(e.path) : store.read(e.path).then((text) => ({ text, now: true }))).catch(() => null)))
    fit.forEach((e, i) => {
      if (!looks[i]) return void (unread = true)
      const { text, now } = looks[i]
      if (!now) old = true
      files.push({ name: e.name, text })
      for (const name of importsOf(text)) wanted.add(name)
    })
  }
  const found = new Set([...files.map((f) => f.name), ...refused].map(module))
  const missing = unread || (!listed && [...wanted].some((name) => !found.has(name) && copyable(`${name}.py`)))
  return { files, refused, missing, old }
}

/**
 * What has been copied to which board, so an unchanged file is not copied
 * again: by the board's kind and id, each file's text as copied.
 */
export class CopiedFiles {
  constructor() {
    this.boards = new Map()
  }

  /** The files not on this board as they are now. */
  changed(board, files) {
    const had = this.boards.get(board)
    return files.filter((f) => had?.get(f.name) !== f.text)
  }

  /** These files are now on this board. */
  copied(board, files) {
    if (!this.boards.has(board)) this.boards.set(board, new Map())
    for (const f of files) this.boards.get(board).set(f.name, f.text)
  }

  /** A file was renamed on this board: it is what was copied, under its new name. */
  renamed(board, from, to) {
    const had = this.boards.get(board)
    const key = had && [...had.keys()].find((k) => k.toLowerCase() === from.toLowerCase())
    if (key == null) return
    const text = had.get(key)
    had.delete(key)
    had.set(to, text)
  }

  /** These files are not on this board (deleted, or not in its listing): Run copies them again. */
  removed(board, names) {
    const had = this.boards.get(board)
    const gone = new Set(names.map((n) => n.toLowerCase()))
    for (const key of [...(had?.keys() ?? [])]) if (gone.has(key.toLowerCase())) had.delete(key)
  }

  /** The board holds only these files now (its listing): anything else copied is gone. */
  present(board, names) {
    const had = this.boards.get(board)
    const there = new Set(names.map((n) => n.toLowerCase()))
    for (const key of [...(had?.keys() ?? [])]) if (!there.has(key.toLowerCase())) had.delete(key)
  }

  /** The board may no longer hold what was copied (another board, a new simulator). */
  forget(board) {
    this.boards.delete(board)
  }
}
