/**
 * The mission packs a student has opened, and where they are in each, kept in
 * this browser (IndexedDB), so a pack opened from a file stays until it is
 * replaced. A pack in two files (docs/mission-packs.md) is kept as its two
 * texts and joined when read.
 *
 * A pack a class works in keeps its places and goals apart, under the
 * student's own prefix (`scopeOf`), so a student in a class never sees
 * progress made outside it, or by a classmate on the same computer; and its
 * changes are told to `onChange`, for the class (classroom/classroom.js).
 *
 * A class pack's paid missions (docs/mission-packs.md, "Paid missions") are
 * kept under that prefix too, its index and each mission's file as the class
 * gave them, and join the pack only while it has one: with no class session,
 * the pack is its free missions only. Their files hold no check or correct
 * answer: the class service judges those.
 */
import { readPack, readRest, joinRest, readIndex, readMission, joinPaid, PackError } from './pack.js'
import { loadLibraries } from '../blocks/libraries.js'
import { categoriesOf } from '../blocks/toolbox.js'

const DB = 'opencodebot-learn'
const PACKS = 'packs' // { id, text, rest? }
const PLACES = 'places' // { id, mission, step }
const DONE = 'done' // { key: 'pack/objective', goals: [met?] }
const PAID = 'paid' // { key: 'prefix' + 'pack/index' or 'pack/m/mission', text, sha }: a class pack's paid part

/** A pack, after saying in the console what its palette names that this app leaves out (palette-warnings.js, loaded then). */
function warned(pack) {
  if (pack.palette || pack.missions.some((m) => m.palette || m.flow.some((s) => s.palette))) {
    const named = [pack, ...pack.missions, ...pack.missions.flatMap((m) => m.flow)].flatMap((p) => [...(p.palette?.libraries || []), ...(p.palette?.more || []), ...(p.palette?.only || [])])
    Promise.all([import('./palette-warnings.js'), loadLibraries(named)])
      .then(([{ paletteWarnings }]) => paletteWarnings(pack, categoriesOf).forEach((w) => console.warn(`${pack.id}: ${w}`)))
      .catch(() => {})
  }
  return pack
}

export class Library {
  /**
   * `words`: a pack's text with the app's words put in (words.js), each time
   * it is read, so a kept pack follows the app's language. Kept as written.
   */
  constructor({ words = (text) => text } = {}) {
    this.words = words
    /** A pack's progress prefix: '' for the student's own, else the class student's. */
    this.scopeOf = () => ''
    /** Told { kind: 'goals', pack, item, goals } or { kind: 'place', pack, place } for a pack with a prefix. */
    this.onChange = null
  }

  _changed(pack, change) {
    if (this.scopeOf(pack)) this.onChange?.({ pack, ...change })
  }

  /** Every pack kept, joined with its rest where it has one, by title. */
  async list() {
    const all = await tx(PACKS, 'readonly', (s) => s.getAll())
    return (await Promise.all(all.map((e) => this._joined(e)))).sort((a, b) => a.title.localeCompare(b.title))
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
   * `own`: it comes with the app (the pack then says so, `pack.own`), not from a file.
   */
  async add(text, { own = false } = {}) {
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
      return warned(pack)
    }
    const pack = readPack(this.words(text))
    const old = await tx(PACKS, 'readonly', (s) => s.get(pack.id))
    const entry = { id: pack.id, text, ...(own ? { own } : {}), ...(old?.rest ? { rest: old.rest } : {}) }
    await tx(PACKS, 'readwrite', (s) => s.put(entry))
    return warned(await this._joined(entry))
  }

  /** Whether a pack is kept, and with its rest: { pack, rest } (each true or false). */
  async kept(id) {
    const entry = await tx(PACKS, 'readonly', (s) => s.get(id))
    return { pack: !!entry, rest: !!entry?.rest }
  }

  /** A kept pack, with its rest if the rest still follows it, and its paid missions while it is a class pack. */
  async _joined(entry) {
    let pack = { ...readPack(this.words(entry.text)), ...(entry.own ? { own: true } : {}) }
    const kept = this.scopeOf(pack.id) ? await tx(PAID, 'readonly', (s) => s.getAll(this._paidRange(pack.id))) : []
    const index = kept.find((k) => k.key === this._paidKey(pack.id, 'index'))
    // A class's paid missions take the place of a second file kept from before.
    if (entry.rest && !index) {
      try {
        const first = pack.missions.length
        pack = joinRest(pack, readRest(entry.rest))
        // Which missions came from the second file, for what may be shared (share/held.js).
        pack = { ...pack, missions: pack.missions.map((m, i) => (i < first ? m : { ...m, second: true })) }
      } catch {
        // a rest that no longer follows: the pack alone
      }
    }
    if (!index) return pack
    try {
      const images = Object.keys(pack.assets ?? {})
      const files = new Map()
      for (const k of kept) {
        if (k === index) continue
        try {
          const file = readMission(this.words(k.text), images)
          files.set(file.mission.id, file)
        } catch (err) {
          console.warn(`${pack.id}: a paid mission kept here is not one`, err.problems ?? err)
        }
      }
      return joinPaid(pack, readIndex(index.text), files)
    } catch (err) {
      console.warn(`${pack.id}: its paid missions do not follow it`, err.problems ?? err)
      return pack
    }
  }

  /**
   * A class pack's paid part as the class gave it: { index: { text } | null,
   * missions: Map of mission id to { sha } }. Empty with no class session.
   */
  async paid(id) {
    if (!this.scopeOf(id)) return { index: null, missions: new Map() }
    const kept = await tx(PAID, 'readonly', (s) => s.getAll(this._paidRange(id)))
    const indexKey = this._paidKey(id, 'index')
    const missions = new Map()
    for (const k of kept) if (k.key !== indexKey) missions.set(k.key.slice(this._paidKey(id, 'm/').length), { sha: k.sha })
    return { index: kept.find((k) => k.key === indexKey) ?? null, missions }
  }

  /**
   * Keep a class pack's index (`mission` null) or one paid mission's file,
   * checked first (a PackError when it is not one). Only while the pack is a
   * class pack: with no class session nothing paid is kept.
   */
  async keepPaid(id, mission, text, sha = null) {
    if (!this.scopeOf(id)) return
    if (mission === null) {
      const index = readIndex(text)
      if (index.id !== id) throw new PackError([`id: the index is of pack ${index.id}, not ${id}`])
    } else {
      const file = readMission(this.words(text))
      if (file.id !== id || file.mission.id !== mission) throw new PackError([`mission: this file is ${file.id}/${file.mission.id}, not ${id}/${mission}`])
    }
    await tx(PAID, 'readwrite', (s) => s.put({ key: this._paidKey(id, mission === null ? 'index' : `m/${mission}`), text, sha }))
  }

  /**
   * Let go of a pack's second file: the class now gives its paid missions
   * one at a time, and a rest kept from before holds their checks and answers.
   */
  async dropRest(id) {
    const entry = await tx(PACKS, 'readonly', (s) => s.get(id))
    if (!entry?.rest) return
    const { rest, ...kept } = entry
    await tx(PACKS, 'readwrite', (s) => s.put(kept))
  }

  _paidKey(id, part) {
    return `${this.scopeOf(id)}${id}/${part}`
  }

  _paidRange(id) {
    const p = this._paidKey(id, '')
    return IDBKeyRange.bound(p, `${p}￿`)
  }

  /** Where the student is in a pack: { mission, step }, or null at the pack's start. */
  async place(id) {
    const p = await tx(PLACES, 'readonly', (s) => s.get(this.scopeOf(id) + id))
    return p ? { mission: p.mission, step: p.step } : null
  }

  /** `quiet`: not told to onChange (progress that came from the class). */
  async setPlace(id, place, { quiet = false } = {}) {
    const key = this.scopeOf(id) + id
    await tx(PLACES, 'readwrite', (s) => (place ? s.put({ ...place, id: key }) : s.delete(key)))
    if (!quiet && place) this._changed(id, { kind: 'place', place })
  }

  /** Which of an objective's goals the student has met: [true, false, ...], or [] if none yet. */
  async goals(packId, objectiveId) {
    return (await tx(DONE, 'readonly', (s) => s.get(`${this.scopeOf(packId)}${packId}/${objectiveId}`)))?.goals ?? []
  }

  async setGoals(packId, objectiveId, goals, { quiet = false } = {}) {
    await tx(DONE, 'readwrite', (s) => s.put({ key: `${this.scopeOf(packId)}${packId}/${objectiveId}`, goals }))
    if (!quiet && goals?.length) this._changed(packId, { kind: 'goals', item: objectiveId, goals })
  }

  /** Whether the student has been in a pack: a place in it, or any goal met. */
  async begun(id) {
    if (await this.place(id)) return true
    const all = await tx(DONE, 'readonly', (s) => s.getAll(this._range(id)))
    return all.some((d) => d.goals?.some?.(Boolean))
  }

  /** Start a pack over: its place and every goal met are forgotten (the pack itself, and the student's files, stay). */
  async forget(id) {
    await tx(PLACES, 'readwrite', (s) => s.delete(this.scopeOf(id) + id))
    await tx(DONE, 'readwrite', (s) => s.delete(this._range(id)))
  }

  /** Forget every place and goal kept under a prefix (a class student's, as they leave a shared computer). */
  async forgetScope(prefix) {
    if (!prefix) return
    const range = IDBKeyRange.bound(prefix, `${prefix}￿`)
    await tx(PLACES, 'readwrite', (s) => s.delete(range))
    await tx(DONE, 'readwrite', (s) => s.delete(range))
    await tx(PAID, 'readwrite', (s) => s.delete(range))
  }

  /** The keys of a pack's goals. */
  _range(id) {
    const p = `${this.scopeOf(id)}${id}/`
    return IDBKeyRange.bound(p, `${p}￿`)
  }

  /** Every objective of a pack with all its goals met, by id. */
  async finished(pack) {
    const all = await tx(DONE, 'readonly', (s) => s.getAll(this._range(pack.id)))
    const skip = this.scopeOf(pack.id).length + pack.id.length + 1
    const goalsOf = new Map(all.map((d) => [d.key.slice(skip), d.goals]))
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
    const open = indexedDB.open(DB, 3)
    open.onupgradeneeded = () => {
      const db = open.result
      const add = (name, keyPath) => db.objectStoreNames.contains(name) || db.createObjectStore(name, { keyPath })
      add(PACKS, 'id')
      add(PLACES, 'id')
      add(DONE, 'key')
      add(PAID, 'key')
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
