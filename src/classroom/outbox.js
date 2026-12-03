/**
 * Class writes not yet sent, kept in this browser (IndexedDB) until the
 * class service has them, so work done offline, or as a session runs out,
 * is never lost. Each is the student's own (`who`, their name's key on the
 * class list) and goes only with that student's session.
 *
 * A write with a `key` takes the place of the one before it with the same
 * key: the latest text of a file, the latest place in a pack, the goals of
 * an objective joined (a goal met stays met). Each change of an entry bumps
 * its `rev`, and a sent entry is let go only if it is still the revision
 * that was sent, so a change made while it was on its way goes next.
 */
import { mergeGoals } from './goals.js'

const DB = 'opencodebot-classroom'
const STORE = 'outbox' // { id, who, key, endpoint, params, rev, stuck? }

export class Outbox {
  /** `db`: the IndexedDB name (tests use their own). */
  constructor({ db = DB } = {}) {
    this.db = db
  }

  /**
   * Keep a write for `who`; returns its entry. `base`: for a file, the
   * class's version of it this computer last read or saved (null: none). A
   * write taking the place of one waiting keeps that one's base: the edits
   * all started from it.
   */
  put(who, endpoint, params, key = null, base = null) {
    return this._tx('readwrite', (s, done) => {
      s.getAll().onsuccess = (e) => {
        const old = key ? e.target.result.find((x) => x.who === who && x.key === key) : null
        const entry = old
          ? { ...old, endpoint, params: combine(old.endpoint === endpoint, endpoint, old.params, params), stuck: false, rev: old.rev + 1 }
          : { who, key, endpoint, params, base, rev: 0 }
        s.put(entry).onsuccess = (r) => done({ ...entry, id: r.target.result })
      }
    })
  }

  /** Set a write aside: the class refused it. It is kept, and not sent again until it changes. */
  setAside(entry) {
    return this._tx('readwrite', (s, done) => {
      s.get(entry.id).onsuccess = (e) => {
        const now = e.target.result
        if (now && now.rev === entry.rev) s.put({ ...now, stuck: true })
        done()
      }
    })
  }

  /** `who`'s writes, oldest first. */
  pending(who) {
    return this._tx('readonly', (s, done) => {
      s.getAll().onsuccess = (e) => done(e.target.result.filter((x) => x.who === who).sort((a, b) => a.id - b.id))
    })
  }

  /** The write with this key still to send (not one the class refused), or null. */
  async find(who, key) {
    return (await this.pending(who)).find((x) => x.key === key && !x.stuck) ?? null
  }

  /** Let a sent write go, unless it changed since it was sent (then it goes again). */
  sent(entry) {
    return this._tx('readwrite', (s, done) => {
      s.get(entry.id).onsuccess = (e) => {
        const now = e.target.result
        if (now && now.rev === entry.rev) s.delete(entry.id).onsuccess = () => done(true)
        else done(false)
      }
    })
  }

  /**
   * A file write was sent: let it go, or, if it changed since, keep the
   * newer one with `change` ({ base }, or { key, path, base } to send it to
   * another file). Resolves true if it went.
   */
  settle(entry, change) {
    return this._tx('readwrite', (s, done) => {
      s.get(entry.id).onsuccess = (e) => {
        const now = e.target.result
        if (!now) return done(true)
        if (now.rev === entry.rev) {
          s.delete(entry.id)
          return done(true)
        }
        const { key = now.key, path = now.params.path, base } = change
        s.put({ ...now, key, base, params: { ...now.params, path } })
        done(false)
      }
    })
  }

  /** Forget every write of `who`'s. */
  clear(who) {
    return this._tx('readwrite', (s, done) => {
      s.getAll().onsuccess = (e) => {
        for (const x of e.target.result) if (x.who === who) s.delete(x.id)
        done()
      }
    })
  }

  /** One transaction; resolves with what `work` hands `done`, once it commits. */
  _tx(mode, work) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(this.db, 1)
      open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true })
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const t = db.transaction(STORE, mode)
        let result
        work(t.objectStore(STORE), (r) => (result = r))
        t.oncomplete = () => {
          db.close()
          resolve(result)
        }
        t.onerror = t.onabort = () => {
          db.close()
          reject(t.error)
        }
      }
    })
  }
}

/** A later write of the same key over an earlier one: progress is joined, anything else replaced. */
function combine(same, endpoint, before, after) {
  if (!same || endpoint !== 'record_progress') return after
  return { ...after, goals: mergeGoals(before.goals, after.goals), done: !!(before.done || after.done) }
}
