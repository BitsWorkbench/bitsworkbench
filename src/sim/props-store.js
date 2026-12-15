// Where a student's props are kept: the layout in the room now, so a reload
// finds it as it was, and the environments they saved by name, all in this
// browser; and a file to take one elsewhere. Browser storage can be missing
// or refuse (a private window, a full disk): then nothing is kept, and
// everything else works.
import { readLayout, writeLayout } from './props.js'

const NOW_KEY = 'bwb.sim.props'
const SAVED_KEY = 'bwb.sim.environments'
// Saved environments kept at most, the newest first.
const MOST = 50

function read(key) {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

/** The props in the room when the page was last here: a list of records (none: []). */
export function loadWorking() {
  try {
    return readLayout(read(NOW_KEY))?.props ?? []
  } catch {
    return []
  }
}

/** Keep the props in the room; false if the browser would not (full, or refused). */
export function saveWorking(props) {
  return write(NOW_KEY, writeLayout({ props }))
}

/** The saved environments, newest first: [{ name, room, board, props, saved }]. */
export function listSaved() {
  const all = read(SAVED_KEY)
  if (!Array.isArray(all)) return []
  return all.map((e) => {
    let l = null
    try { l = readLayout(e) } catch { /* not one of ours */ }
    return l && l.name ? { ...l, saved: Number(e.saved) || 0 } : null
  }).filter(Boolean)
}

/** Save an environment by name (the same name replaces it). False if the browser would not keep it. */
export function saveNamed({ name, room, board, props }) {
  const rest = listSaved().filter((e) => e.name !== name)
  const entry = { ...writeLayout({ name, room, board, props }), saved: Date.now() }
  return write(SAVED_KEY, [entry, ...rest.map((e) => ({ ...writeLayout(e), saved: e.saved }))].slice(0, MOST))
}

export function deleteNamed(name) {
  write(SAVED_KEY, listSaved().filter((e) => e.name !== name).map((e) => ({ ...writeLayout(e), saved: e.saved })))
}

/** An environment as a file's text, to download. */
export function layoutFile(layout) {
  return JSON.stringify(writeLayout(layout), null, 1)
}

/** A file's text as a layout, or null if it is not one this build reads. */
export function readLayoutFile(text) {
  try {
    return readLayout(JSON.parse(text))
  } catch {
    return null
  }
}

/** A name made safe for a file: letters, digits, spaces, dashes. */
export function fileName(name) {
  return `${(name || 'environment').replace(/[^\p{L}\p{N} _-]+/gu, '').trim().slice(0, 60) || 'environment'}.bwbenv.json`
}
