/**
 * My class: a student's files saved to their class (classroom/classroom.js),
 * there while they are in the class, and theirs alone. A save goes into the
 * class's outbox and on to the class after a pause, so a file reads back as
 * last written even before (or without) the network. The FileStore methods
 * are described in store.js; the class keeps files, never deletes or renames
 * them, so `canRemove` is false and those two say so.
 *
 * `name` is the signed-in student's key on the class list: the open file
 * records it, so a file stays the student's who saved it, and a classmate
 * signing in on the same computer never reads or writes it.
 */
import { t } from '../i18n/index.js'
import { byKindThenName } from './browser-store.js'

export class ClassStore {
  constructor(classroom) {
    this.kind = 'class'
    this.canRemove = false
    this.classroom = classroom
    this._reset(null)
  }

  get name() {
    return this.classroom.who
  }

  /** What is kept of the last student's files goes when another signs in. */
  _mine() {
    if (this._who !== this.classroom.who) this._reset(this.classroom.who)
  }

  _reset(who) {
    this._who = who
    this.known = null // Set of paths the class holds, once listed
    this.texts = new Map() // path: text last read or written, this page only
    this.dirs = new Set() // folders made here, until a file is saved in them
  }

  /**
   * Whether the class's list of files has come, for this student on this page.
   * Until it has (the session ran out, or the class cannot be reached), list()
   * gives only what this page holds: a file missing from it may still be there.
   */
  get listed() {
    this._mine()
    return this.known !== null
  }

  /** Every file path: the class's, and those waiting to send. */
  async _paths(fresh) {
    this._mine()
    if (this.classroom.joined && (fresh || !this.known)) {
      try {
        this.known = new Set((await this.classroom.call('list_work')).map((r) => r.path).filter((p) => typeof p === 'string'))
      } catch {
        // offline: what was listed before
      }
    }
    const waiting = (await this.classroom.pending()).filter((e) => e.endpoint === 'save_work' && !e.stuck).map((e) => e.params.path)
    return new Set([...(this.known ?? []), ...this.texts.keys(), ...waiting])
  }

  async list(dir = '') {
    const prefix = dir ? `${dir}/` : ''
    const paths = await this._paths(dir === '')
    const seen = new Map()
    for (const p of [...paths, ...this.dirs]) {
      if (!p.startsWith(prefix)) continue
      const [name, ...more] = p.slice(prefix.length).split('/')
      if (!name) continue
      const kind = more.length || this.dirs.has(p) ? 'dir' : 'file'
      if (!seen.has(name) || kind === 'dir') seen.set(name, { name, path: prefix + name, kind })
    }
    return [...seen.values()].sort(byKindThenName)
  }

  /**
   * A file's text as this computer already has it (waiting to be sent, or
   * read or saved here), with no request: so it is not marked as seen, which
   * a later save of it from here would go over (classroom.js). Null when this
   * computer has none.
   */
  async peek(path) {
    const waiting = await this.classroom.outbox.find(this.classroom.who, `work:${path}`)
    if (waiting) return waiting.params.text
    return this.texts.has(path) ? this.texts.get(path) : null
  }

  async read(path) {
    this._mine()
    const waiting = await this.classroom.outbox.find(this.classroom.who, `work:${path}`)
    if (waiting) return waiting.params.text
    if (this.classroom.joined) {
      try {
        const row = (await this.classroom.call('get_work', { path }))[0]
        if (!row) throw new Error(`${path}: not found`)
        // The version read here is what a save from here may go over (classroom.js, _sendFile).
        this.classroom.see(path, row.updated_at)
        this.classroom.reading(path)
        this.texts.set(path, row.text ?? '')
        return row.text ?? ''
      } catch (err) {
        if (!this.texts.has(path)) throw err
      }
    }
    if (this.texts.has(path)) return this.texts.get(path)
    throw new Error(t('classroom.joinAgainToSave'))
  }

  async write(path, text) {
    this._mine()
    try {
      await this.classroom.saveWork(path, text)
    } catch (err) {
      throw new Error(t(err.code === 'path_too_long' ? 'classroom.error.path_too_long' : err.code === 'too_large' ? 'classroom.error.too_large' : 'classroom.joinAgainToSave'))
    }
    this.texts.set(path, text)
    this.known?.add(path)
  }

  async exists(path) {
    const paths = await this._paths(false)
    if (paths.has(path) || this.dirs.has(path)) return true
    return [...paths, ...this.dirs].some((p) => p.startsWith(`${path}/`))
  }

  async mkdir(path) {
    this._mine()
    const parts = path.split('/')
    for (let i = 1; i <= parts.length; i++) this.dirs.add(parts.slice(0, i).join('/'))
  }

  async remove() {
    throw new Error(t('classroom.noRemove'))
  }

  async rename() {
    throw new Error(t('classroom.noRemove'))
  }
}
