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
import { ClassroomError } from '../classroom/client.js'

/**
 * How long the class has to answer (ms) where a Run, Share or an opened folder
 * waits for it; then what this page last had is used. Never where the answer
 * decides whether a file is written (exists).
 */
const WAIT = 5000

/** What `work` gives, or `offline` if it takes too long. */
function inTime(work) {
  let timer
  const late = new Promise((resolve, reject) => (timer = setTimeout(() => reject(new ClassroomError('offline')), WAIT)))
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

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
    this.asked = 0 // times the class was asked for its list
    this.heard = 0 // which of them `known` came from
    this.known = null // Set of paths the class holds, once listed
    this.texts = new Map() // path: text last read or written, this page only
    this.dirs = new Set() // folders made here, until a file is saved in them
  }

  /**
   * Every file path, the class's and those waiting to send: { paths, listed }.
   * `ask`: ask the class again, waiting for it (true), or not for long ('soon');
   * else its last list does. `listed`: whether the class gave its list just now.
   */
  async _paths(ask) {
    this._mine()
    // (Before the list is asked for: a save on its way now is in one or the other.)
    const waiting = (await this.classroom.pending()).filter((e) => e.endpoint === 'save_work' && !e.stuck).map((e) => e.params.path)
    let known = this.known
    let listed = false
    if (this.classroom.joined && ask) {
      const who = this._who
      const nth = ++this.asked
      const list = this.classroom.call('list_work').then((rows) => {
        const paths = new Set(rows.map((r) => r.path).filter((p) => typeof p === 'string'))
        // One that comes late is kept for the next time, unless a newer one has come, or another student has signed in.
        if (this._who === who && this.classroom.who === who && nth > this.heard) {
          this.known = paths
          this.heard = nth
        }
        return paths
      })
      try {
        known = await (ask === 'soon' ? inTime(list) : list)
        listed = true
      } catch {
        // offline, or no answer in time: what was listed before
      }
    }
    return { paths: new Set([...(known ?? []), ...this.texts.keys(), ...waiting]), listed }
  }

  async list(dir = '', { kept = false } = {}) {
    return (await this._listing(dir, !kept && 'soon')).entries
  }

  /**
   * What list() gives, and whether the class was asked and answered: { entries,
   * listed }. If it did not (the session ran out, or the class cannot be
   * reached or does not answer in time), the entries are what this page knew before: a file saved from
   * another computer since may be missing from them.
   */
  listing(dir = '') {
    return this._listing(dir, 'soon')
  }

  async _listing(dir, ask) {
    const prefix = dir ? `${dir}/` : ''
    const { paths, listed } = await this._paths(ask)
    const seen = new Map()
    for (const p of [...paths, ...this.dirs]) {
      if (!p.startsWith(prefix)) continue
      const [name, ...more] = p.slice(prefix.length).split('/')
      if (!name) continue
      const kind = more.length || this.dirs.has(p) ? 'dir' : 'file'
      if (!seen.has(name) || kind === 'dir') seen.set(name, { name, path: prefix + name, kind })
    }
    return { entries: [...seen.values()].sort(byKindThenName), listed }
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
    return (await this._text(path, false)).text
  }

  /**
   * What read() gives, for a Run, which does not wait long: { text, now }.
   * `now` is false for the text this page last had, when the class did not
   * answer (in time): it may have been changed on another computer since.
   */
  look(path) {
    return this._text(path, true)
  }

  async _text(path, soon) {
    this._mine()
    const waiting = await this.classroom.outbox.find(this.classroom.who, `work:${path}`)
    if (waiting) return { text: waiting.params.text, now: true }
    if (this.classroom.joined) {
      try {
        const asked = this.classroom.call('get_work', { path })
        const row = (await (soon ? inTime(asked) : asked))[0]
        if (!row) throw new Error(`${path}: not found`)
        // The version read here is what a save from here may go over (classroom.js, _sendFile).
        this.classroom.see(path, row.updated_at)
        this.classroom.reading(path)
        this.texts.set(path, row.text ?? '')
        return { text: row.text ?? '', now: true }
      } catch (err) {
        if (!this.texts.has(path)) throw err
      }
    }
    if (this.texts.has(path)) return { text: this.texts.get(path), now: false }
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
    // One this computer sent, its version not read back: only a list newer than that says whether it is there.
    const sent = !this.classroom.seenOf(path) && this.classroom.hasSent(path)
    const { paths, listed } = await this._paths(!this.known || sent)
    if (paths.has(path) || this.dirs.has(path)) return true
    // The class deletes nothing: one this computer has read or saved there is there, though the list did not come.
    // (A save would go over it, as over the version last seen.)
    if (this.classroom.seenOf(path)) return true
    if (sent && !listed) return true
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
