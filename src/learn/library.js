/**
 * The mission packs a student has opened, and where they are in each, kept in
 * this browser (IndexedDB), so a pack opened from a file stays until it is
 * replaced. A pack in two files (docs/mission-packs.md) is kept as its two
 * texts and joined when read.
 */
import { readPack, readRest, joinRest, PackError } from './pack.js'

const DB = 'opencodebot-learn'
const PACKS = 'packs' // { id, text, rest? }
const PLACES = 'places' // { id, mission, step }
const DONE = 'done' // { key: 'pack/objective', goals: [met?] }

export class Library {
  /**
   * `words`: a pack's text with the app's words put in (words.js), each time
   * it is read, so a kept pack follows the app's language. Kept as written.
   */
  constructor({ words = (text) => text } = {}) {
    this.words = words
  }

  /** Every pack kept, joined with its rest where it has one, by title. */
  async list() {
    const all = await tx(PACKS, 'readonly', (s) => s.getAll())
    return all.map((e) => this._joined(e)).sort((a, b) => a.title.localeCompare(b.title))
  }

  /** One pack by id, or null. */
  async get(id) {
    const entry = await tx(PACKS, 'readonly', (s) => s.get(id))
    return entry ? this._joined(entry) : null
  }

  /**
   * Keep a pack file's text: a pack (replacing one of the same id, and keeping
   * its rest if the rest still follows it), or the rest of a pack already
   * kept. Returns the pack as it now reads; throws a PackError if it is not one.
   */
  async add(text) {
    let raw
    try {
      raw = JSON.parse(text)
    } catch (err) {
      throw new PackError([`not a pack file: ${err.message}`])
    }
    if (raw && typeof raw === 'object' && 'continues' in raw) {
      const rest = readRest(text)
      const entry = await tx(PACKS, 'readonly', (s) => s.get(rest.id))
      if (!entry) throw new PackError([`this is the rest of pack ${rest.id}: open the pack itself first`])
      const pack = joinRest(readPack(this.words(entry.text)), rest)
      await tx(PACKS, 'readwrite', (s) => s.put({ ...entry, rest: text }))
      return pack
    }
    const pack = readPack(this.words(text))
    const old = await tx(PACKS, 'readonly', (s) => s.get(pack.id))
    const entry = { id: pack.id, text, ...(old?.rest ? { rest: old.rest } : {}) }
    await tx(PACKS, 'readwrite', (s) => s.put(entry))
    return this._joined(entry)
  }

  /** A kept pack, with its rest if the rest still follows it. */
  _joined(entry) {
    const pack = readPack(this.words(entry.text))
    if (!entry.rest) return pack
    try {
      return joinRest(pack, readRest(entry.rest))
    } catch {
      return pack
    }
  }

  /** Where the student is in a pack: { mission, step }, or null at the pack's start. */
  async place(id) {
    const p = await tx(PLACES, 'readonly', (s) => s.get(id))
    return p ? { mission: p.mission, step: p.step } : null
  }

  async setPlace(id, place) {
    await tx(PLACES, 'readwrite', (s) => (place ? s.put({ id, ...place }) : s.delete(id)))
  }

  /** Which of an objective's goals the student has met: [true, false, ...], or [] if none yet. */
  async goals(packId, objectiveId) {
    return (await tx(DONE, 'readonly', (s) => s.get(`${packId}/${objectiveId}`)))?.goals ?? []
  }

  async setGoals(packId, objectiveId, goals) {
    await tx(DONE, 'readwrite', (s) => s.put({ key: `${packId}/${objectiveId}`, goals }))
  }

  /** Whether the student has been in a pack: a place in it, or any goal met. */
  async begun(id) {
    if (await this.place(id)) return true
    const all = await tx(DONE, 'readonly', (s) => s.getAll(IDBKeyRange.bound(`${id}/`, `${id}/￿`)))
    return all.some((d) => d.goals?.some?.(Boolean))
  }

  /** Start a pack over: its place and every goal met are forgotten (the pack itself, and the student's files, stay). */
  async forget(id) {
    await tx(PLACES, 'readwrite', (s) => s.delete(id))
    await tx(DONE, 'readwrite', (s) => s.delete(IDBKeyRange.bound(`${id}/`, `${id}/￿`)))
  }

  /** Every objective of a pack with all its goals met, by id. */
  async finished(pack) {
    const all = await tx(DONE, 'readonly', (s) => s.getAll(IDBKeyRange.bound(`${pack.id}/`, `${pack.id}/￿`)))
    const goalsOf = new Map(all.map((d) => [d.key.slice(pack.id.length + 1), d.goals]))
    const out = new Set()
    for (const m of pack.missions) {
      for (const s of m.flow) {
        if (s.type === 'objective' && s.goals.every((_, i) => goalsOf.get(s.id)?.[i])) out.add(s.id)
        // A journey keeps the ids of its steps done, and '$done' once finished (journey/journey.js).
        if (s.type === 'journey' && goalsOf.get(s.id)?.includes?.('$done')) out.add(s.id)
      }
    }
    return out
  }
}

/** One transaction on one store; resolves with the request's result once it commits. */
function tx(store, mode, request) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 2)
    open.onupgradeneeded = () => {
      const db = open.result
      const add = (name, keyPath) => db.objectStoreNames.contains(name) || db.createObjectStore(name, { keyPath })
      add(PACKS, 'id')
      add(PLACES, 'id')
      add(DONE, 'key')
    }
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const t = db.transaction(store, mode)
      const req = request(t.objectStore(store))
      t.oncomplete = () => {
        db.close()
        resolve(req.result)
      }
      t.onerror = () => {
        db.close()
        reject(t.error)
      }
    }
  })
}
