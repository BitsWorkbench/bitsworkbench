/**
 * A student in a class: joining with the class code and their name (and PIN,
 * when the class asks for one), the class's assignments and returned
 * feedback, a raised hand, and their class work and progress saved to the
 * class service. Nothing here makes a request until a student asks to join.
 *
 * Every write goes into the outbox first (outbox.js) and is sent from there:
 * a pause after a change, on Run, on leaving the page, when the network comes
 * back and after joining again, at most WRITES_A_MINUTE a minute. A session
 * that runs out keeps the student's writes for when they join again.
 *
 * What this computer remembers (localStorage): the class code and its name,
 * whether it is a shared computer, and (only when it is not) the student's
 * name, so next time they just tap it. The session itself lives in this tab
 * only (sessionStorage).
 *
 * Events: 'change' when the session starts, lapses or ends; 'pending' when
 * the count of unsent writes may have changed; 'refused' { endpoint } when
 * the class would not take a write (kept, not sent again until it changes);
 * 'left' { who, shared, packs } once a student has left; 'judged' with the
 * class's answer to a paid goal's or question's check; 'checkDelayed' when
 * the class could not judge one just now (it is kept and tried again); 'missions' { pack }
 * when a paid mission's file came.
 *
 * A Firia pack's paid missions come one at a time (docs/mission-packs.md,
 * "Paid missions"), and their goals and questions are judged by the class:
 * this computer sends what the student did and keeps only the answer.
 */
import { ClassroomClient, ClassroomError } from './client.js'
import { Outbox } from './outbox.js'
import { mergeGoals, sameGoals } from './goals.js'
import { PackError } from '../learn/pack.js'
import { t } from '../i18n/index.js'

const DEVICE = 'opencodebot.classroom.v1' // { code, className, shared, subject: { key, label } | null }
const SESSION = 'opencodebot.classroom.session.v1' // { token, code, key, label, className, packs, hand, lapsed }
const TAGS = 'opencodebot.classroom.packTags.v1' // { 'PACK/part': ETag of the copy kept }
const SEEN = 'opencodebot.classroom.seen.v1' // { who: { path: the class's version (updated_at) last read or saved here } }
/** The service allows 20 writes a minute a session; this leaves room. */
export const WRITES_A_MINUTE = 18
/** How long after a change its write waits for more: a pause in typing, and progress a little sooner. */
export const SAVE_PAUSE_MS = 4000
export const PROGRESS_PAUSE_MS = 1500
const RETRY_MS = 30_000
/** The service's limits on a saved file. */
export const MAX_PATH = 256
export const MAX_TEXT = 65536
/** The service's limits on progress: ids' lengths, and the goals as JSON. */
const LIMITS = { pack: 32, item: 128, mission: 128, goals: 8192 }
/** A pack a teacher wrote: its id is T, a digit, then capitals and digits, so it never meets a Firia pack's. */
export const OWN_PACK = /^T[0-9][A-Z0-9]{1,14}$/
/** A paid goal's or question's check, in the outbox: not an endpoint, but the pack's check route. */
export const CHECK = '$check'
/** The service allows 300 checks a session in ten minutes; this leaves room. */
export const CHECKS_A_WINDOW = 280
const CHECK_WINDOW_MS = 600_000
/**
 * Seats float: a seat of a pack is a student on its paid missions now, held
 * for five minutes after each read of one or check on one. While a paid
 * mission is on show and the page is visible, it is read again this often
 * (a 304 that reads nothing) so the student keeps their seat.
 */
export const KEEP_SEAT_MS = 120_000
/** A check the service fails on (not offline, not too many) waits this long before each try again, the last for every try after. */
const CHECK_RETRY_MS = [5_000, 15_000, 60_000]

export class Classroom extends EventTarget {
  /**
   * `base`: the student API's address. `library`: Learn's Library, whose
   * class packs' progress this keeps in step. `client`, `outbox`, `local`,
   * `session` and `win` are for tests.
   */
  constructor({ base, library, client = new ClassroomClient(base), outbox = new Outbox(), local = safeStorage('localStorage'), session = safeStorage('sessionStorage'), win = globalThis }) {
    super()
    this.client = client
    this.outbox = outbox
    this.library = library
    this.local = local
    this.store = session
    this.win = win
    this.device = read(local, DEVICE) ?? { code: null, className: null, shared: null, subject: null }
    this.session = read(session, SESSION)
    // A tab brought back (a restored or duplicated tab) holds a session only while the service would.
    const s = this.session
    if (s?.token && !s.lapsed && (Date.parse(s.expiresAt) < Date.now() || Date.now() - (s.used ?? 0) > (s.idleMinutes ?? 60) * 60_000)) {
      s.lapsed = true
      this._saveSession()
    }
    this._sends = []
    this._checks = [] // when each check of the last ten minutes went
    this._checkTries = new Map() // outbox entry id: tries the service failed on
    this._checksAfter = 0 // checks wait until then (too many, or the service failing)
    this._packList = null
    this._moved = new Map() // path: the copy its work went to, beside newer work
    library.scopeOf = (id) => this.scopeOf(id)
    library.onChange = (change) => this._progressChanged(change).catch((err) => console.warn('classroom: progress', err))
    // Back online: a wait for the network ends now (a wait the write limit asked for does not).
    win.addEventListener?.('online', () => {
      this._onlineAt = Date.now()
      if (!this._limited) this._hold = 0
      this.flush()
    })
    // The app saves the open file and flushes as the page is hidden; this is the last chance.
    win.addEventListener?.('pagehide', () => {
      this.flush({ keepalive: true })
      this._giveSeat({ beacon: true })
    })
    // The seat: kept again at once when the page is back (a hidden page lets it run out), and taken
    // again when a page given back on pagehide comes back from the back-forward cache.
    win.document?.addEventListener?.('visibilitychange', () => this._keepSeat())
    win.addEventListener?.('pageshow', (e) => e.persisted && this._keepSeat())
    this._on = null // { pack, mission, token }: the paid mission on show
    // Joined (or joined again) with a paid mission on show: its seat is taken at once.
    this.addEventListener('change', () => this._on && !this._on.token && this._keepSeat())
    this.keepSeatMs = KEEP_SEAT_MS // shorter in tests
    this._keeping = null
    if (this.joined) this._later(1000)
  }

  // ------------------------------------------------------------ who

  /** The signed-in (or lapsed) student's key on the class list, or null. */
  get who() {
    return this.session?.key ?? null
  }

  /** Signed in, with a session that has not run out. */
  get joined() {
    return !!this.session?.token && !this.session.lapsed
  }

  get lapsed() {
    return !!this.session?.lapsed
  }

  /** Where a class pack's progress is kept on this computer: under the student's own prefix. */
  scopeOf(packId) {
    return this.session?.packs?.includes(packId) ? `@class/${this.session.key}/` : ''
  }

  /** Whether this looks like a Chromebook, where a computer is usually shared. */
  static sharedByDefault(ua = globalThis.navigator?.userAgent ?? '') {
    return /\bCrOS\b/.test(ua)
  }

  /** Whether to treat this computer as shared: as last chosen here, else a Chromebook is. */
  get shared() {
    return this.device.shared ?? Classroom.sharedByDefault()
  }

  // ------------------------------------------------------------ joining

  /** The class a code opens: { subjects: [{ key, label, pin }] }. */
  roster(code) {
    return this.client.door(code)
  }

  /**
   * Sign in as `subject` ({ key, label }) with the class `code`, and the PIN
   * if the class asks for one. Remembers the class (and, on a computer that is
   * not shared, the name); then sends what was waiting for this student.
   */
  async join(code, subject, { pin = null, shared = this.shared } = {}) {
    const s = await this.client.session(code, subject.key, pin)
    const label = s.label ?? subject.label
    // Another student's session in this tab ends here (their writes stay theirs).
    if (this.session?.token && this.session.key !== subject.key) this.client.end(this.session.token).catch(() => {})
    this.session = {
      token: s.token, code, key: subject.key, label, className: null, packs: this.session?.key === subject.key ? this.session.packs : [], hand: false, lapsed: false,
      expiresAt: s.expiresAt, idleMinutes: s.idleMinutes, used: Date.now(),
    }
    this._packList = null
    // A new session: the last one's write and check counts and waits do not carry over.
    this._sends = []
    this._checks = []
    this._checksAfter = 0
    this._hold = 0
    try {
      this.session.className = (await this.client.call(s.token, 'me'))[0]?.class_name ?? null
    } catch {
      // the class's name is only for show
    }
    this._saveSession()
    this.device = { code, className: this.session.className, shared, subject: shared ? null : { key: subject.key, label } }
    write(this.local, DEVICE, this.device)
    this.dispatchEvent(new Event('change'))
    await this.assignments().catch(() => [])
    this.flush()
    return this.session
  }

  /**
   * Leave the class: the session ends, and on a shared computer this
   * student's class progress kept here goes. Unless `force`, does not leave
   * while writes are waiting and cannot be sent: resolves { unsent } instead.
   */
  async leave({ force = false } = {}) {
    if (!this.session) return { left: true }
    // Every flush asked for, the ones queued behind a running one included.
    do await this.flush()
    while (this._flushing || this._again)
    // A check waiting is not the student's work: it stays for when they join again.
    const unsent = (await this.outbox.pending(this.who)).filter((e) => !e.stuck && e.endpoint !== CHECK).length
    if (unsent && !force) return { unsent }
    const { token, key, packs = [] } = this.session
    const shared = this.shared
    // Signing out gives back the student's seats; nothing more to keep.
    this.onMission(null, null, { quiet: true })
    this.session = null
    this._packList = null
    this.store?.removeItem(SESSION)
    if (token) this.client.end(token).catch(() => {})
    if (shared) {
      await this.library.forgetScope(`@class/${key}/`)
      // Checks still waiting hold the student's program: they go with the student.
      for (const e of await this.outbox.pending(key)) if (e.endpoint === CHECK) await this.outbox.sent(e)
      // Writes still waiting keep their own versions, so the rule above holds when they go.
      this._unsee(key)
    }
    this.dispatchEvent(new Event('change'))
    this.dispatchEvent(new CustomEvent('left', { detail: { who: key, shared, packs } }))
    return { left: true }
  }

  /** Forget the remembered class (Join a different class). */
  forgetClass() {
    this.device = { code: null, className: null, shared: this.device.shared, subject: null }
    write(this.local, DEVICE, this.device)
  }

  /** The session `token` ran out: lapsed, if it is still this tab's (not a classmate's who joined since). */
  _lapse(token) {
    if (!this.session || this.session.lapsed || this.session.token !== token) return
    this.session.lapsed = true
    this._saveSession()
    this.dispatchEvent(new Event('change'))
  }

  _saveSession() {
    write(this.store, SESSION, this.session)
  }

  // ------------------------------------------------------------ reading

  /** One read endpoint's rows. A session that has run out lapses (and throws). */
  async call(endpoint, params = {}) {
    if (!this.joined) throw new ClassroomError('session_expired', 401)
    const token = this.session.token
    try {
      const rows = await this.client.call(token, endpoint, params)
      this._used(token)
      return rows
    } catch (err) {
      if (ended(err)) this._lapse(token)
      throw err
    }
  }

  /** The session was used just now: its idle time starts again. */
  _used(token) {
    if (this.session?.token !== token) return
    this.session.used = Date.now()
    this._saveSession()
  }

  /** The open assignments; their packs become the class's packs. */
  async assignments() {
    const rows = await this.call('list_assignments')
    const packs = [...new Set(rows.map((r) => r.pack_id).filter((p) => typeof p === 'string'))]
    if (this.session) {
      // Packs assigned before stay the class's: their progress stays apart.
      this.session.packs = [...new Set([...(this.session.packs ?? []), ...packs])]
      this._saveSession()
    }
    return rows
  }

  feedback() {
    return this.call('get_feedback')
  }

  // ------------------------------------------------------------ writing

  /** Keep a write for this student and send it after `wait` ms (sooner if something else sends). */
  async write(endpoint, params, key = null, wait = 0, base = null) {
    if (!this.who) throw new ClassroomError('session_expired', 401)
    await this.outbox.put(this.who, endpoint, params, key, base)
    this.dispatchEvent(new Event('pending'))
    this._later(wait)
  }

  /** The writes waiting for this student. */
  pending() {
    return this.who ? this.outbox.pending(this.who) : Promise.resolve([])
  }

  /**
   * Send in `ms`, or sooner if a send is already due sooner: changes that
   * keep coming never put a send off, and never before `_hold` (the service
   * asked to wait).
   */
  _later(ms) {
    const due = Math.max(Date.now() + ms, this._hold ?? 0)
    if (this._timer && this._due <= due) return
    clearTimeout(this._timer)
    this._due = due
    this._timer = setTimeout(() => {
      this._timer = null
      this.flush()
    }, due - Date.now())
  }

  /** Wait at least `ms` before sending again; `limited`: for the write limit, not the network. */
  _backOff(ms, limited = false) {
    this._hold = Date.now() + ms
    this._limited = limited
    clearTimeout(this._timer)
    this._timer = null
    this._later(ms)
  }

  /**
   * Send this student's waiting writes, oldest first, as many as the minute
   * allows. One flush at a time; one asked for meanwhile runs after it (with
   * keepalive, if any asker wanted it).
   */
  flush({ keepalive = false } = {}) {
    if (this._flushing) {
      this._again = { keepalive: keepalive || !!this._again?.keepalive }
      return this._flushing
    }
    this._flushing = this._send(keepalive).finally(() => {
      this._flushing = null
      const again = this._again
      if (again) {
        this._again = null
        this.flush(again)
      }
    })
    return this._flushing
  }

  async _send(keepalive) {
    if (!this.joined || Date.now() < (this._hold ?? 0)) return
    clearTimeout(this._timer)
    this._timer = null
    const { token, key } = this.session
    let entries
    try {
      entries = (await this.outbox.pending(key)).filter((e) => !e.stuck)
    } catch {
      return
    }
    for (const e of entries) {
      if (this.session?.token !== token) return // left, or someone else joined
      // Checks have a budget of their own, apart from the writes': one that must wait waits, and the writes still go.
      if (e.endpoint === CHECK) {
        if (Date.now() < (this._checksAfter ?? 0)) continue
        const wait = this._checkSlot()
        if (wait) {
          this._checksAfter = Date.now() + wait
          continue
        }
      } else {
        const wait = this._slot()
        if (wait) return this._backOff(wait, true)
      }
      try {
        if (e.endpoint === CHECK) {
          await this._sendCheck(token, e)
          await this.outbox.sent(e)
          this._checkTries.delete(e.id)
          continue
        }
        if (e.endpoint === 'save_work') {
          await this._sendFile(token, e, keepalive)
          this._used(token)
          continue
        }
        const small = JSON.stringify(e.params).length < 60_000
        await this.client.call(token, e.endpoint, e.params, { keepalive: keepalive && small })
        this._used(token)
      } catch (err) {
        if (ended(err)) return this._lapse(token)
        if (e.endpoint === CHECK && err.passing && err.code !== 'offline') {
          // Too many checks, or the service failing: the check is kept and tried again, never judged here and
          // never dropped (the student's answer stays waiting); checks wait, longer each time, and the writes go on.
          const tries = (this._checkTries.get(e.id) ?? 0) + 1
          this._checkTries.set(e.id, tries)
          this._checksAfter = Date.now() + (err.code === 'rate_limited' ? 60_000 : CHECK_RETRY_MS[Math.min(tries, CHECK_RETRY_MS.length) - 1])
          this.dispatchEvent(new CustomEvent('checkDelayed', { detail: { pack: e.params.pack, mission: e.params.mission, body: e.params.body, code: err.code } }))
          continue
        } else if (err.passing) {
          if (err.code === 'rate_limited') return this._backOff(60_000, true)
          // A send that failed offline as, or just after, the network came back (the 'online' flush
          // waits behind one already going, and the first requests after it may still fail) goes
          // again after the usual pause, not the long wait meant for a network that is down.
          return this._backOff(err.code === 'offline' && Date.now() - (this._onlineAt ?? -Infinity) < RETRY_MS ? SAVE_PAUSE_MS : RETRY_MS)
        }
        // A check refused (the mission not open, no such goal): let go; the goal stays as it was.
        if (e.endpoint === CHECK) {
          this._checkTries.delete(e.id)
          await this.outbox.sent(e)
          this.dispatchEvent(new CustomEvent('judged', { detail: { pack: e.params.pack, mission: e.params.mission, body: e.params.body, refused: err.code } }))
          continue
        }
        // Refused for good: kept, set aside, and the rest still go.
        await this.outbox.setAside(e)
        this.dispatchEvent(new CustomEvent('refused', { detail: { endpoint: e.endpoint, params: e.params } }))
        continue
      }
      await this.outbox.sent(e)
    }
    this.dispatchEvent(new Event('pending'))
    // A change made while the last went out: it goes after the usual pause; a check held back, once it may go.
    const left = (await this.outbox.pending(key)).filter((e) => !e.stuck)
    if (left.some((e) => e.endpoint !== CHECK)) this._later(SAVE_PAUSE_MS)
    else if (left.length) this._later(Math.max(SAVE_PAUSE_MS, (this._checksAfter ?? 0) - Date.now()))
  }

  /**
   * Send a file's save, never over newer work. The save names its `base`,
   * the class's version of the file this computer last read or saved (null:
   * none), and the class keeps it only if its copy is still that version (or
   * it has none). When it is not (the student saved from another computer
   * since, even a moment before this save arrived), this one is saved beside
   * it, as "name (from this computer).py", and the class's copy is left as
   * it is.
   *
   * A version is the service's `updated_at` exactly as it came, never parsed
   * into a Date: a Date drops the microseconds, and the class would refuse
   * every save.
   */
  async _sendFile(token, e, keepalive) {
    const { path, text } = e.params
    const opts = { keepalive: keepalive && text.length < 60_000 }
    let base = e.base ?? null
    // What this computer itself last sent to the file, before this one.
    const before = this._sentSum(path)
    // At most twice: again only over this computer's own last save, once its version is known.
    for (let tries = 0; tries < 2; tries++) {
      // Recorded before it goes, so a lost answer never makes this computer's own save look like another's.
      this._sent(path, text)
      if ((await this.client.write(token, 'save_work', { path, text, base }, opts)) === 1) {
        const saved = await this._version(token, path, text)
        if (saved) this.see(path, saved)
        // A change made while this went out started from what was just saved (or, if another save came between, from before).
        await this.outbox.settle(e, { base: saved ?? base })
        return
      }
      // Not kept: the class holds another version.
      const there = (await this.client.call(token, 'get_work', { path }))[0] ?? null
      if (there && there.text === text) {
        // Already there (a save whose answer was lost): nothing to send.
        this.see(path, there.updated_at)
        if (!(await this.outbox.settle(e, { base: there.updated_at }))) this._later(SAVE_PAUSE_MS)
        return
      }
      // This computer's own last save, its version not read back: saving over it is an ordinary save.
      if (!there || before !== sum(there.text)) break
      base = there.updated_at
    }
    const copy = await this._freeCopy(token, path, text)
    // Saves to the file still on their way from the editor follow it to the copy.
    this._moved.set(path, copy)
    this._sent(copy, text)
    // A free name, or a copy already holding this text (then the class keeps it as it is).
    await this.client.write(token, 'save_work', { path: copy, text, base: null }, opts)
    const saved = await this._version(token, copy, text)
    this.see(copy, saved)
    // Edits made here since go to the copy too, never over the newer work.
    await this.outbox.settle(e, { key: `work:${copy}`, path: copy, base: saved })
    this.dispatchEvent(new CustomEvent('kept-both', { detail: { path, copy } }))
  }

  /** The class's version of a file just saved, if it still holds `text` (else null: another save came between). */
  async _version(token, path, text) {
    try {
      const row = (await this.client.call(token, 'get_work', { path }))[0]
      return row?.text === text ? row.updated_at : null
    } catch {
      return null
    }
  }

  /**
   * A name beside `path` for `text`: "name (from this computer).py", then
   * with 2, 3, ...; a copy already holding `text` (a retry whose answer was
   * lost) is used again rather than making another.
   */
  async _freeCopy(token, path, text) {
    const taken = new Set((await this.client.call(token, 'list_work')).map((r) => r.path))
    const slash = path.lastIndexOf('/') + 1
    const [, stem, ext = ''] = path.slice(slash).match(/^(.*?)(\.[^.]*)?$/)
    const words = t('classroom.copyName')
    for (let n = 1; ; n++) {
      const tag = n === 1 ? ` (${words})` : ` (${words} ${n})`
      const name = `${path.slice(0, slash)}${stem.slice(0, MAX_PATH - slash - tag.length - ext.length)}${tag}${ext}`
      if (!taken.has(name)) return name
      if ((await this.client.call(token, 'get_work', { path: name }))[0]?.text === text) return name
    }
  }

  /** Where saves to `path` go now: the copy its work went to, if it was kept beside newer work. */
  movedTo(path) {
    return this._moved.get(path) ?? path
  }

  /** The student opened `path` itself again: saves go to it once more. */
  reading(path) {
    this._moved.delete(path)
  }

  /** The class's version of a file this computer last read or saved, or null. */
  seenOf(path) {
    return own(read(this.local, SEEN)?.[this.who], path)
  }

  see(path, version) {
    if (!this.who || !version) return
    const all = read(this.local, SEEN) ?? {}
    all[this.who] = { ...all[this.who], [path]: version }
    write(this.local, SEEN, all)
  }

  /** A short sum of the text this computer last saved to `path` (not the text: the sums only tell its own save apart). */
  _sentSum(path) {
    return own(read(this.local, SEEN)?.[`${this.who}#sent`], path)
  }

  /** Whether this computer has sent the class a save of `path` (it may have arrived though its answer did not). */
  hasSent(path) {
    return this._sentSum(path) !== null
  }

  _sent(path, text) {
    if (!this.who) return
    const all = read(this.local, SEEN) ?? {}
    const k = `${this.who}#sent`
    all[k] = { ...all[k], [path]: sum(text) }
    write(this.local, SEEN, all)
  }

  /** Forget the versions seen for a student (they left a shared computer). */
  _unsee(who) {
    const all = read(this.local, SEEN) ?? {}
    delete all[who]
    delete all[`${who}#sent`]
    write(this.local, SEEN, all)
  }

  /** 0 if a write may go now (and counts it), else how long until one may. */
  _slot(now = Date.now()) {
    this._sends = this._sends.filter((t) => now - t < 60_000)
    if (this._sends.length >= WRITES_A_MINUTE) return 60_000 - (now - this._sends[0]) + 50
    this._sends.push(now)
    return 0
  }

  // ------------------------------------------------------------ hands

  async raiseHand({ assignmentId = null, itemId = null, note = null } = {}) {
    await this.write('raise_hand', { assignment_id: assignmentId, item_id: itemId, note: note ? String(note).slice(0, 280) : null }, 'hand', 0)
    this._setHand(true)
  }

  async lowerHand() {
    await this.write('lower_hand', {}, 'hand', 0)
    this._setHand(false)
  }

  get handUp() {
    return !!this.session?.hand
  }

  _setHand(up) {
    if (!this.session) return
    this.session.hand = up
    this._saveSession()
  }

  // ------------------------------------------------------------ files

  /** Save a class file; throws (in the student's words, by `code`) when the class could not hold it. */
  async saveWork(path, text) {
    if (path.length > MAX_PATH) throw new ClassroomError('path_too_long')
    if (text.length > MAX_TEXT) throw new ClassroomError('too_large')
    path = this.movedTo(path)
    await this.write('save_work', { path, text }, `work:${path}`, SAVE_PAUSE_MS, this.seenOf(path))
  }

  // ------------------------------------------------------------ packs and progress

  /**
   * Make an assignment's pack ready in the Library, this student's progress
   * in it brought in from the class, and its place at the assignment's
   * mission. Resolves with the pack's id.
   */
  async openAssignment(a) {
    const id = a.pack_id
    if (this.session && !this.session.packs.includes(id)) {
      this.session.packs.push(id)
      this._saveSession()
    }
    const pack = a.source === 'own' ? await this._ownPack(id) : await this._firiaPack(id, a.mission_id ?? null)
    await this.bringProgress(pack).catch((err) => console.warn('classroom: progress', err))
    if (a.mission_id) {
      const mi = pack.missions.findIndex((m) => m.id === a.mission_id)
      const place = await this.library.place(id)
      if (mi >= 0 && place?.mission !== mi) await this.library.setPlace(id, { mission: mi, step: 0 })
    }
    return id
  }

  /**
   * A Firia pack from the class: its sampler, fetched only when changed, and
   * where the class holds the pack, its paid missions (`_paidMissions`), with
   * `mission` (an assignment's) among them.
   */
  async _firiaPack(id, mission = null) {
    const tags = read(this.local, TAGS) ?? {}
    const kept = await this.library.kept(id)
    const token = this.session?.token
    // Which packs' paid parts the class holds, read afresh as a pack opens (one bought since shows).
    this._packList = null
    try {
      if (!this.joined) throw new ClassroomError('session_expired', 401)
      const sampler = await this.client.part(token, id, 'sampler', kept.pack ? tags[`${id}/sampler`] : null)
      if (sampler) {
        sameId(sampler.text, id)
        await this.library.add(sampler.text)
        tags[`${id}/sampler`] = sampler.etag
        write(this.local, TAGS, tags)
      }
      if (await this._hasIndex(id)) await this._paidMissions(id, mission)
    } catch (err) {
      if (ended(err)) this._lapse(token)
      // Offline, the service busy, or the session lapsed: the copies kept before open.
      if (!(err instanceof ClassroomError && (err.passing || ended(err))) || !kept.pack) throw err
    }
    const pack = await this.library.get(id)
    if (!pack) throw new ClassroomError('no_such_pack', 404)
    return pack
  }

  /** Whether the class holds a pack's paid part (the service lists its `index`). */
  async _hasIndex(id) {
    try {
      this._packList ??= await this.client.packs(this.session.token)
    } catch (err) {
      if (ended(err)) throw err
      return false
    }
    const parts = this._packList.find((p) => p?.pack === id)?.parts
    return Array.isArray(parts) && parts.includes('index')
  }

  /**
   * A class pack's paid missions, one file at a time: its index (fetched
   * only when changed); a kept mission the index now names differently (a
   * new release) fetched again; then the first mission not kept, which the
   * service gives once the one before it is done, and `wanted` (an assigned
   * mission) wherever it is. A mission not open yet stays locked. Each file
   * is checked against the index's SHA-256 before it is kept. Resolves with
   * whether any file came.
   */
  async _paidMissions(id, wanted = null) {
    const token = this.session.token
    const paid = await this.library.paid(id)
    const fresh = await this.client.part(token, id, 'index', paid.index?.sha ?? null)
    if (this.session?.token !== token) return false
    if (fresh) {
      sameId(fresh.text, id)
      await this.library.keepPaid(id, null, fresh.text, fresh.etag)
    }
    const indexText = fresh?.text ?? paid.index?.text
    if (!indexText) return false
    await this.library.dropRest(id)
    let came = false
    let next = true
    for (const e of JSON.parse(indexText).missions) {
      const held = paid.missions.get(e.id)?.sha
      if (held === e.sha256) continue
      if (!held && !next && e.id !== wanted) continue
      if (!held) next = false
      if (await this._fetchMission(token, id, e, held)) came = true
    }
    return came
  }

  /** One paid mission's file, kept once its bytes are the index's: true when a file came and was kept. */
  async _fetchMission(token, id, entry, held) {
    let file
    try {
      file = await this.client.mission(token, id, entry.id, held ? `"${held}"` : null)
    } catch (err) {
      if (err.code === 'not_open' || err.code === 'not_found' || err.code === 'no_such_pack') return false
      throw err
    }
    if (!file) return false
    const sha = await sha256(file.text)
    if (sha !== null && sha !== entry.sha256) {
      console.warn(`${id}/${entry.id}: the file is not the one the index names`)
      return false
    }
    // Another student joined while it came: it is not theirs to keep.
    if (this.session?.token !== token) return false
    try {
      await this.library.keepPaid(id, entry.id, file.text, entry.sha256)
    } catch (err) {
      console.warn(`${id}/${entry.id}: not a paid mission`, err.problems ?? err)
      return false
    }
    return true
  }

  /**
   * Try again for a paid mission the student went to while it was locked
   * (assigned since, or the one before done since): fires 'missions' when
   * any file came. Resolves with whether it did.
   */
  async openMission(packId, missionId) {
    if (!this.joined || !this.scopeOf(packId) || !(await this._hasIndex(packId).catch(() => false))) return false
    try {
      const came = await this._paidMissions(packId, missionId)
      if (came) this.dispatchEvent(new CustomEvent('missions', { detail: { pack: packId } }))
      return came
    } catch (err) {
      if (ended(err)) this._lapse(this.session?.token)
      return false
    }
  }

  // ------------------------------------------------------------ the seat

  /**
   * The paid mission the student has on show (`pack`, `mission`), or none:
   * while there is one, its seat is kept by reading it again every
   * KEEP_SEAT_MS while the page is visible. Moving off a pack gives its seat
   * back at once, so the class after this one finds it free; another
   * mission of the same pack keeps it. `quiet`: give nothing back (signing
   * out does that).
   */
  onMission(pack, mission, { quiet = false } = {}) {
    const was = this._on
    const same = !!was && was.pack === pack
    if (same && was.mission === mission) return
    if (was && !same && !quiet) this._giveSeat()
    // `token`: the session that holds the seat, once a read has taken it.
    this._on = pack && mission ? { pack, mission, token: same ? was.token : null } : null
    // Another mission of the same pack: the seat and its timer go on as they were.
    if (same) return
    clearInterval(this._keeping)
    this._keeping = this._on ? setInterval(() => this._keepSeat(), this.keepSeatMs) : null
    // A pack newly on show takes its seat now, not a timer's turn later.
    if (this._on) this._keepSeat()
  }

  /** Read the paid mission on show again (a 304), so the student keeps their seat of its pack. */
  async _keepSeat() {
    const on = this._on
    if (!on || !this.joined || !this.scopeOf(on.pack) || this.win.document?.hidden) return
    const token = this.session.token
    try {
      const held = (await this.library.paid(on.pack)).missions.get(on.mission)?.sha
      if (!held || this.session?.token !== token) return
      // A file that came (a new release) is the index's to take in, as it is fetched again.
      await this.client.mission(token, on.pack, on.mission, `"${held}"`)
      this._used(token)
      on.token = token
    } catch (err) {
      if (ended(err)) this._lapse(token)
    }
  }

  /** Give back the seat of the pack on show; as the page goes away, by beacon. */
  _giveSeat({ beacon = false } = {}) {
    const on = this._on
    // Only the seat this session took: a classmate who joined on this tab since keeps theirs.
    if (!on?.token || on.token !== this.session?.token || !this.joined) return
    this.client.leave(on.token, on.pack, { beacon }).catch(() => {})
    on.token = null
  }

  // ------------------------------------------------------------ paid goals, judged by the class

  /**
   * Ask the class to judge a goal or question of a paid mission (`body`, as
   * client.js `check` takes it). It waits in the outbox like a write, so a
   * check made offline goes once back online; a later check of a goal takes
   * the place of one still waiting (what the student did only grows), and
   * each answer picked is its own. The answer comes as 'judged' { pack,
   * mission, body, answer }; one the class refuses (not open, no such item)
   * as 'judged' { pack, mission, body, refused }.
   */
  async judge(pack, mission, body) {
    if (!this.who || !this.scopeOf(pack)) return false
    const key = `check:${pack}/${mission}/${body.item}${Array.isArray(body.answers) ? `#${body.answers.join(',')}` : ''}`
    await this.write(CHECK, { pack, mission, body }, key, 0)
    return true
  }

  async _sendCheck(token, e) {
    const { pack, mission, body } = e.params
    const answer = await this.client.check(token, pack, mission, body)
    this._used(token)
    this.dispatchEvent(new CustomEvent('judged', { detail: { pack, mission, body, answer } }))
    // The mission done: the next one opens to this student, and comes now.
    if (answer?.mission_done) this.openMission(pack, null)
  }

  /** 0 if a check may go now (and counts it), else how long until one may. */
  _checkSlot(now = Date.now()) {
    this._checks = this._checks.filter((t) => now - t < CHECK_WINDOW_MS)
    if (this._checks.length >= CHECKS_A_WINDOW) return CHECK_WINDOW_MS - (now - this._checks[0]) + 50
    this._checks.push(now)
    return 0
  }

  /** A pack the teacher wrote, checked whole by the pack reader before it is kept. */
  async _ownPack(id) {
    if (!OWN_PACK.test(id)) throw new ClassroomError('bad_pack')
    let pack
    try {
      // No row: not assigned to this class, or not open yet.
      const row = (await this.call('get_own_pack', { pack_id: id }))[0]
      if (!row) throw new ClassroomError('not_open', 404)
      const text = typeof row.pack === 'string' ? row.pack : JSON.stringify(row.pack)
      // Its own id must be the one assigned, so it can never take a Firia pack's place in the Library.
      let claimed
      try {
        claimed = JSON.parse(text)?.id
      } catch {
        claimed = null
      }
      if (claimed !== id) throw new ClassroomError('bad_pack')
      pack = await this.library.add(text)
    } catch (err) {
      if (err instanceof ClassroomError && err.passing) {
        const kept = await this.library.get(id).catch(() => null)
        if (kept) return kept
      }
      if (err instanceof PackError) throw Object.assign(new ClassroomError('bad_pack'), { problems: err.problems })
      throw err
    }
    if (pack.id !== id) throw new ClassroomError('bad_pack')
    return pack
  }

  /**
   * This student's progress in a class pack, from the class, joined into what
   * this computer keeps: a goal met in either stays met; the class's place
   * unless a newer one is waiting to send.
   */
  async bringProgress(pack) {
    if (!this.joined || !this.scopeOf(pack.id)) return
    const rows = await this.call('get_progress', { pack_id: pack.id })
    for (const r of rows) {
      if (typeof r.item_id !== 'string') continue
      const here = await this.library.goals(pack.id, r.item_id)
      const goals = mergeGoals(here, typeof r.goals === 'string' ? JSON.parse(r.goals) : r.goals)
      if (!sameGoals(here, goals)) await this.library.setGoals(pack.id, r.item_id, goals, { quiet: true })
    }
    const place = (await this.call('get_place', { pack_id: pack.id }))[0]
    if (!place || (await this.outbox.find(this.who, `place:${pack.id}`))) return
    const mi = pack.missions.findIndex((m) => m.id === place.mission)
    if (mi >= 0) await this.library.setPlace(pack.id, { mission: mi, step: Math.max(0, Number(place.step) | 0) }, { quiet: true })
  }

  /** A goal met or a place changed in a class pack: to the class. */
  async _progressChanged({ pack, kind, item, goals, place }) {
    if (!this.who) return
    const p = await this.library.get(pack).catch(() => null)
    if (!p) return
    // Past the class's limits, the class could never take it: it stays on this computer only.
    const fits = (v, max) => typeof v === 'string' && v.length <= max
    if (!fits(pack, LIMITS.pack)) return
    if (kind === 'goals') {
      if (!fits(item, LIMITS.item) || JSON.stringify(goals).length > LIMITS.goals) return
      // A paid mission's progress is the class's own word: the service records what it judged.
      if (p.missions.some((m) => m.paid && m.flow.some((x) => x.id === item))) return
      const it = p.missions.flatMap((m) => m.flow).find((x) => x.id === item)
      const done = goals.includes('$done') || (it?.type === 'objective' ? it.goals.length > 0 && it.goals.every((_, i) => goals[i] === true) : goals.length > 0 && goals.every((g) => g === true))
      return this.write('record_progress', { pack_id: pack, item_id: item, goals, done }, `progress:${pack}/${item}`, PROGRESS_PAUSE_MS)
    }
    const mission = p.missions[place.mission]?.id
    if (fits(mission, LIMITS.mission)) return this.write('set_place', { pack_id: pack, mission, step: place.step | 0 }, `place:${pack}`, PROGRESS_PAUSE_MS)
  }
}

/** A text's SHA-256 as its UTF-8 bytes, in hex; null where the browser cannot (not a secure context). */
async function sha256(text) {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return null
  const hash = await subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** A short sum of a text (FNV-1a, 32 bits, with its length). */
function sum(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return `${text.length}:${(h >>> 0).toString(36)}`
}

/** A refusal that means the session is over (run out, or ended by the teacher): any 401. */
function ended(err) {
  return err?.code === 'session_expired' || err?.status === 401
}

/** A pack's text names the pack asked for, or it is refused before the Library keeps it. */
function sameId(text, id) {
  let claimed = null
  try {
    claimed = JSON.parse(text)?.id
  } catch {
    // not JSON: refused below
  }
  if (claimed !== id) throw new ClassroomError('bad_pack')
}

function safeStorage(name) {
  try {
    return globalThis[name] ?? null
  } catch {
    return null
  }
}

/** What `map` itself has under `key` (a file may be called `constructor`), or null. */
function own(map, key) {
  return map && Object.hasOwn(map, key) ? map[key] : null
}

function read(storage, key) {
  try {
    return JSON.parse(storage?.getItem(key)) ?? null
  } catch {
    return null
  }
}

function write(storage, key, value) {
  try {
    storage?.setItem(key, JSON.stringify(value))
  } catch {
    // storage blocked: remembered for this page only
  }
}
