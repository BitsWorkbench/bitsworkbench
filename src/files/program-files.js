/**
 * The files a program is made of, in the order Python first imports them:
 * the program itself, then each `.py` file beside it that it imports, each
 * followed at once by what that file imports in turn (as Python runs them),
 * each file once, at its first import. A module the board has for itself
 * (codex.py, time.py) is not the student's program, so a file of that name is
 * listed with the others, not followed. Used by "Save code as PDF".
 */
import { importsOf, isBoardsOwn, isPython } from './companions.js'

const module = (name) => name.replace(/\.py$/i, '').toLowerCase()

/** Files a student may add to the PDF by hand: Python and the data files a program reads. */
const isOther = (name) => isPython(name) || /\.(csv|txt)$/i.test(name)

/**
 * The program `code` at `path` in `store`: { files: [{ path, name, text }],
 * others: [{ path, name }] }. `files` starts with the program (its text as
 * `code`, the editor's, saved or not) and then the files it imports, in
 * first-import order. `others` is every other Python, .csv or .txt file in
 * its folder, which the program does not import, by name.
 */
export async function programFiles(store, path, code) {
  const dir = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  const own = path.split('/').pop()
  const entries = (await store.list(dir)).filter((e) => e.kind === 'file' && e.name !== own)
  // Each module name to its file. On a board's drive names differing only by
  // capitals are one file; here the first by name stands for the module.
  const byModule = new Map()
  const sorted = [...entries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  for (const e of sorted) {
    if (isPython(e.name) && !isBoardsOwn(e.name) && !byModule.has(module(e.name))) byModule.set(module(e.name), e)
  }
  const files = [{ path, name: own, text: code }]
  const taken = new Set()
  const follow = async (text) => {
    for (const name of importsOf(text)) {
      const e = byModule.get(name)
      if (!e || taken.has(e.path)) continue
      taken.add(e.path)
      const file = { path: e.path, name: e.name, text: await store.read(e.path) }
      files.push(file)
      await follow(file.text)
    }
  }
  await follow(code)
  const others = sorted.filter((e) => !taken.has(e.path) && isOther(e.name)).map((e) => ({ path: e.path, name: e.name }))
  return { files, others }
}
