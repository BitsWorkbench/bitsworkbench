/**
 * The student's own modules: the functions of the other Python files in the
 * open program's folder (safety.py beside the flight program), which a
 * program uses after `from safety import *`. The Functions category shows a
 * block for each (module-calls.js), and Python back to blocks
 * (convert/to-blocks.js) finds them. The app says which files there are
 * (setModules); nothing here reads a file.
 */

/** module name -> [{ name, params, returns }], in the file's order. */
let current = new Map()
const listeners = new Set()

const NAME = /^[A-Za-z]\w*$/
const DEF = /^def[ \t]+([A-Za-z_]\w*)[ \t]*\(([^()]*)\)[ \t]*(?:->[^:]*)?:/

/**
 * The functions a module offers a block for: each top-level `def` whose
 * signature is on one line, with plain parameters (no default, `*`, type or
 * `self`), and not private (`_name`). `returns`: a `return` with a value in
 * its body, so its block is a value. A name defined twice is its last `def`,
 * as Python has it.
 */
export function functionsIn(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  const found = new Map()
  // Lines inside a triple-quoted string (a docstring's example) are not code.
  const quoted = new Set()
  for (let i = 0, open = null; i < lines.length; i++) {
    if (open) quoted.add(i)
    for (const q of lines[i].match(/"""|'''/g) ?? []) open = open ? (q === open ? null : open) : q
  }
  for (let i = 0; i < lines.length; i++) {
    const m = !quoted.has(i) && DEF.exec(lines[i])
    if (!m) continue
    const [, name, list] = m
    const params = list.split(',').map((p) => p.trim()).filter(Boolean)
    // The body: the lines after, up to the next line of code at the left edge.
    let returns = false
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j]
      if (/^\S/.test(line) && !/^#/.test(line)) break
      if (/^\s+return\s+[^\s#;]/.test(line)) returns = true
    }
    found.delete(name)
    if (!NAME.test(name) || !params.every((p) => NAME.test(p) && p !== 'self') || new Set(params).size !== params.length) continue
    found.set(name, { name, params, returns })
  }
  return [...found.values()]
}

/**
 * The open program's folder's other Python files, `[{ name, text }]` (the
 * app picks the ones a program could import: safety.py, not main.py). The
 * blocks follow at once; listeners hear of a change.
 */
export function setModules(files) {
  const next = new Map()
  for (const { name, text } of files) {
    const module = name.replace(/\.py$/i, '')
    if (!NAME.test(module)) continue
    const fns = functionsIn(text)
    if (fns.length) next.set(module, fns)
  }
  if (JSON.stringify([...next]) === JSON.stringify([...current])) return
  current = next
  for (const fn of listeners) fn()
}

/** The modules and their functions, as setModules last had them. */
export function projectModules() {
  return current
}

/** Hear when the modules change (a file saved, another folder opened). */
export function onModulesChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
