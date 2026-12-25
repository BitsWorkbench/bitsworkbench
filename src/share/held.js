/**
 * Files that are not shared by a link: those worked on with a mission open
 * whose content is not free to pass on. A class's work and its paid missions
 * are; so is a pack opened from the student's own disk, which may be either,
 * since nothing in it says. The missions that come with the app are free.
 *
 * Kept in this browser by where each file is, so a file stays held once the
 * mission is closed or the class is left. Renaming or copying one here holds
 * the new one. Nothing about it leaves the browser.
 */
const STORE = 'opencodebot.notShared.v1'

export class HeldFiles {
  constructor() {
    this._keys = new Set()
    try {
      const kept = JSON.parse(localStorage.getItem(STORE))
      if (Array.isArray(kept)) this._keys = new Set(kept.filter((k) => typeof k === 'string'))
    } catch {
      // nothing kept, or storage blocked: held for this visit
    }
  }

  has(key) {
    return this._keys.has(key)
  }

  hold(key) {
    if (this._keys.has(key)) return
    this._keys.add(key)
    this._keep()
  }

  /** `from` became `to`: a file, or a folder with what is in it. `copy`: `from` is still there. */
  moved(from, to, { copy = false } = {}) {
    for (const key of this._under(from)) {
      this._keys.add(to + key.slice(from.length))
      if (!copy) this._keys.delete(key)
    }
    this._keep()
  }

  /** A file or folder is gone: another by its name later is another file. */
  removed(key) {
    for (const k of this._under(key)) this._keys.delete(k)
    this._keep()
  }

  _under(key) {
    return [...this._keys].filter((k) => k === key || k.startsWith(`${key}/`))
  }

  _keep() {
    try {
      localStorage.setItem(STORE, JSON.stringify([...this._keys]))
    } catch {
      // storage full or blocked: held for this visit
    }
  }
}

/**
 * Whether work in this mission may be passed on: the app's own pack
 * (`pack.own`, library.js), not a class's (`inClass`), and a mission of the
 * pack itself, neither a paid one nor one from a second file.
 */
export function freeToShare(pack, mission, inClass) {
  return !!pack?.own && !inClass && !mission?.paid && !mission?.second
}
