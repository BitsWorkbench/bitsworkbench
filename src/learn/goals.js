/**
 * Watches what the student does while an objective is open and says which of
 * its goals are met: the program as it changes, each run and how it ended,
 * the output, and things done in the app. A goal once met stays met. Fires
 * `goals` with [met?] for the objective's goals whenever that changes.
 *
 * A paid mission's goals (`{ "server": n }`) are judged by the class
 * service: what the student did goes to `remote` (start's option) a moment
 * after they pause, at most one at a time, and its answer comes back
 * through `judged`.
 */
import { State } from '../device/device-target.js'
import { met, regexesOf, judgedThere } from './checks.js'

const SETTLE_MS = 300 // a program still being typed is checked once it pauses
/** How long after the last thing done a paid goal's check waits for more: one check per pause. */
export const REMOTE_PAUSE_MS = 1500
/** The most lines printed, parts picked, things done and pixel colors shown a check carries: the latest. */
const KEPT = 200
/** The class service takes a check of at most 256 KB; this leaves room. */
const MOST_BYTES = 240_000
/** A program longer than this meets no code check on the class service. */
const LONGEST_PROGRAM = 200_000

/**
 * What a check sends of what the student did (the class service's check
 * route): the program, runs, things done, lines printed and parts picked,
 * the latest of each, cut to fit.
 */
export function checkBody(item, seen) {
  const program = typeof seen.program === 'string' && seen.program.length <= LONGEST_PROGRAM ? seen.program : null
  const body = { item, program, runs: seen.runs.slice(-KEPT), events: seen.events.slice(-KEPT), printed: seen.lines.slice(-KEPT), picked: seen.parts.slice(-KEPT) }
  while (JSON.stringify(body).length > MOST_BYTES && body.printed.length) body.printed = body.printed.slice(Math.ceil(body.printed.length / 2))
  return body
}

export class GoalWatcher extends EventTarget {
  /**
   * `device`: the app's device (its state, data and program-error events);
   * `program()`: the student's program as Python; `tester`: a RegexTester.
   */
  constructor({ device, program, tester }) {
    super()
    this.device = device
    this.program = program
    this.tester = tester
    this.goals = null
    this.done = []
    this.seen = null
    this.run = null // { started, failed, pressed, told } while a program runs; `told`: it is known to have started
    this.line = ''
    this.decoder = new TextDecoder()
    device.addEventListener('state', (e) => this._state(e.detail))
    device.addEventListener('program-error', () => this.run && (this.run.failed = true))
    device.addEventListener('data', (e) => this._data(e.detail))
  }

  /**
   * Watch an objective's goals, `done` being those met before. `remote(seen)`:
   * where what the student did goes for goals the class service judges.
   */
  start(goals, done = [], { remote = null } = {}) {
    this.stop()
    this.goals = goals
    this.done = goals.map((_, i) => !!done[i])
    this.seen = { program: this.program(), runs: [], events: [], printed: new Set(), picked: new Set(), shown: new Set(), lines: [], parts: [] }
    // Already running when the watch begins (Run pressed during the step before): it has started.
    if (this.run?.told) this.seen.events.push({ name: 'started' })
    if (this.run && !this.run.forgotten && this.run.pressed === null) this.seen.shown.add('*')
    this.remote = goals.some((g) => judgedThere(g.check)) ? remote : null
    this.sent = null
    this._check()
    this._remoteSoon()
  }

  stop() {
    this.goals = null
    this.remote = null
    clearTimeout(this.timer)
    clearTimeout(this.remoteTimer)
  }

  /** The class service's answer for the goals it judges: [met?] by goal. A goal once met stays met. */
  judged(met) {
    if (!this.goals || !Array.isArray(met)) return
    const now = this.done.map((d, i) => d || (judgedThere(this.goals[i].check) && met[i] === true))
    if (now.some((m, i) => m !== this.done[i])) {
      this.done = now
      this.dispatchEvent(new CustomEvent('goals', { detail: now }))
    }
  }

  /** What the student did, to the class service a moment after they pause, while a goal it judges is not met. */
  _remoteSoon() {
    if (!this.remote) return
    clearTimeout(this.remoteTimer)
    this.remoteTimer = setTimeout(() => {
      if (!this.remote || !this.goals || this.goals.every((g, i) => this.done[i] || !judgedThere(g.check))) return
      const body = checkBody(null, this.seen)
      // Nothing new since the last one: no check.
      const sum = JSON.stringify(body)
      if (sum === this.sent) return
      this.sent = sum
      this.remote(body)
    }, REMOTE_PAUSE_MS)
  }

  /** The program changed: checked again once it settles. */
  programChanged() {
    if (!this.goals) return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.seen.program = this.program()
      this.event('edited')
    }, SETTLE_MS)
  }

  /** Something the student did in the app (docs/mission-packs.md, the `event` check). */
  event(name, detail) {
    if (!this.goals) return
    this.seen.events.push({ name, detail })
    this._check()
    this._remoteSoon()
  }

  /** One of the simulated board's buttons (BTN 0, BTN 1) pressed: kept with the run, for `runs` with `pressed`. */
  pressed(n) {
    this.run?.pressed?.add(n)
  }

  /**
   * A frame of the simulated board: each NeoPixel's color while a program
   * runs, as it shows (brightness applied), kept for `pixel` checks. Each new
   * color is checked as it comes, so only the latest few hundred are kept.
   */
  frame(snapshot) {
    if (!this.goals || !this.run || this.run.forgotten) return
    const shown = this.seen.shown
    let fresh = false
    snapshot?.devices?.[0]?.pixels?.forEach((p, n) => {
      const key = `${n}:${p.join(',')}`
      if (shown.has(key)) return
      shown.add(key)
      fresh = true
    })
    if (!fresh) return
    // Oldest first, as a Set keeps them; never the over-USB '*' (it is added only where no frames come).
    for (const key of shown) {
      if (shown.size <= KEPT) break
      shown.delete(key)
    }
    this._check()
  }

  /**
   * The student clicked the simulated board: the part under the click, or
   * its names, that part's first, then the small part within a fingertip
   * (view.js partsAt). A pick check is met by either.
   */
  async pick(parts) {
    const names = [].concat(parts).map(String)
    if (this.remote && this.seen) {
      for (const name of names) keep(this.seen.parts, name)
      this._remoteSoon()
    }
    for (const name of names) await this._match('pick', name, this.seen?.picked)
  }

  /**
   * The run going on is not the student's to count: one stopped for them (a
   * new chapter). Until the program is at rest, it neither starts a run nor
   * meets one: a stopped CodeAIR lands first, and says it is running again
   * while it does.
   */
  forgetRun() {
    this.run = { forgotten: true }
  }

  // `starting`: sent to run, and not known to have started (the simulator's Python may still have to load); then the same state again without it.
  _state({ state, neverRan, starting }) {
    if (this.run?.forgotten) {
      if (state !== State.RUNNING) this.run = null
      return
    }
    if (state === State.RUNNING && !this.run) {
      // On a board over USB its buttons can't be seen: null, a run that meets any `pressed`.
      this.run = { started: performance.now(), failed: false, pressed: this.device.simulating === false ? null : new Set(), told: false }
      // Nor its pixels: a run there meets any `pixel`.
      if (this.run.pressed === null && this.seen) this.seen.shown.add('*')
    }
    if (state === State.RUNNING && !starting && !this.run.told) {
      this.run.told = true
      // `started`: the program is running, met at once, so a step can say "watch it" before "press Stop".
      this.event('started')
    }
    else if (state !== State.RUNNING && this.run) {
      const { started, failed, pressed } = this.run
      this.run = null
      if (!this.goals || neverRan) return
      this.seen.runs.push({ ok: !failed, seconds: (performance.now() - started) / 1000, pressed: pressed && [...pressed].sort((a, b) => a - b) })
      this._check()
      this._remoteSoon()
    }
  }

  _data(bytes) {
    const text = typeof bytes === 'string' ? bytes : this.decoder.decode(bytes, { stream: true })
    // Terminal colours and cursor moves are not part of what the program printed.
    const lines = (this.line + text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')).split(/\r?\n/)
    this.line = lines.pop().slice(-1000)
    for (const line of lines) {
      const printed = line.replace(/\r/g, '')
      if (this.remote && this.seen) keep(this.seen.lines, printed.slice(-1000))
      this._match('prints', printed, this.seen?.printed)
    }
    if (lines.length) this._remoteSoon()
  }

  /** Test what happened against the open objective's regexes of one kind; record and check any that match. */
  async _match(kind, text, into) {
    if (!this.goals || !into) return
    const goals = this.goals
    for (const regex of new Set(goals.flatMap((g) => regexesOf(g.check, kind)))) {
      if (into.has(regex)) continue
      if ((await this.tester.test(regex, text)) && this.goals === goals) {
        into.add(regex)
        this._check()
      }
    }
  }

  _check() {
    if (!this.goals) return
    const now = this.goals.map((g, i) => this.done[i] || met(g.check, this.seen))
    if (now.some((m, i) => m !== this.done[i])) {
      this.done = now
      this.dispatchEvent(new CustomEvent('goals', { detail: now }))
    }
  }
}

/** Add to a list kept to its latest KEPT. */
function keep(list, value) {
  list.push(value)
  if (list.length > KEPT) list.splice(0, list.length - KEPT)
}
