/**
 * Plays a journey (docs/mission-packs.md, "Journeys"): its steps one at a
 * time, each pointed at, checked by the same checks as goals, and answered;
 * the student's place kept by step id, so leaving and coming back resumes.
 *
 * A journey is played in one mode, blocks or Python, chosen when it starts.
 * The program is the same in both, so switching mid-journey loses nothing,
 * but each step's words and places belong to its mode: the coach pauses until
 * the student switches back.
 */
import { t } from '../../i18n/index.js'
import { getTarget } from '../../device/targets.js'
import { esc } from '../esc.js'
import { Coach } from './coach.js'
import { simOnly } from '../checks.js'

export const FINISHED = '$done' // in a journey's progress: the finish was reached
const PAN_TIP = 'opencodebot.journey.panTip.v1' // set once the tip on sliding the blocks area has shown
const SIM_BUTTONS = ['step', 'pause'] // the bar's buttons only the simulator has: a program on a board runs on
const DROP_ROOM = 56 // px under where a block goes: the block, and the hand dropping it

/** A title as a Python file's stem: "Light Show" is light_show. */
const stemOf = (title) => {
  const s = title.toLowerCase().normalize('NFKD').replace(/[^\w\s]/g, '').trim().replace(/\s+/g, '_')
  return /^[a-z_]/.test(s) ? s : `mission_${s}`
}

/**
 * Where a journey's chapter is worked (docs/mission-packs.md, "Journeys"):
 * { folder, file }. The journey's files live in a folder of their own, named
 * for its file (light_show/), so Run never takes another program's files to
 * the board; its file is its `file`, or named for its title (light_show.py);
 * a chapter with a `file` of its own is worked in that one, and so are the
 * chapters after it.
 */
export function fileOf(item, chapter) {
  const base = item.file || `${stemOf(item.title)}.py`
  let file = base
  item.chapters.slice(0, chapter + 1).forEach((c) => (file = c.file || file))
  return { folder: base.replace(/\.py$/i, ''), file }
}

/** A chapter's program in a mode: its `pyCode` in Python when it has one, else its `code` (null for none). */
export function codeOf(chapter, mode) {
  return (mode === 'python' && chapter?.pyCode) || chapter?.code || null
}

/** 0 to n - 1 in a random order. */
function shuffled(n) {
  const order = [...Array(n).keys()]
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  return order
}

/** A journey's steps in a mode, each knowing its chapter. */
const stepsIn = (item, mode) => item.chapters.flatMap((c, ci) => c.steps.filter((s) => !s.mode || s.mode === mode).map((s) => ({ ...s, chapter: ci })))

/** A chapter's programs in both modes: a file holding one is the pack's, replaced without asking. */
function startsOf(chapter) {
  return [chapter?.code, chapter?.pyCode].filter(Boolean)
}

export class Journey extends EventTarget {
  /**
   * `places`: a Places; `md(text, mode)`: Markdown to HTML; `watcher`: a
   * GoalWatcher of its own; `library`: where progress is kept; `side()`:
   * { sim, terminal, strip } boxes on the page (any may be null), `strip` what the strip lies over: the simulator, or the goals' row while there is none;
   * `useFile({ folder, file, code, ours, carry })`: work in a journey's file
   * (fileOf), opened; made from `code` when it is new, or, with no code, from
   * the program on show when `carry`. Given `code` and a file of that name
   * holding something else, the student chooses: save theirs under another
   * name, or replace it; unless it holds one of `ours`, the chapter's own
   * programs, which is replaced without asking. True once the file is open, false if they did neither.
   * `stage(step)`: put what a step points at on screen (the simulator for
   * null: an opening, a question, the finish); the mission controller is in
   * charge of the screen while a step is up.
   * Fires `finished` when the student leaves the finish card, `exit` when they
   * stop, `place` whenever the step on show changes, and `chapter` (its
   * index) when that step is in another chapter than the last one shown.
   * `judge(pack, body)`: for a paid mission's step (`"do": { "server": 0 }`,
   * or a question that says `"correct": "server"`), send the class what the
   * student did or picked (classroom.js `judge`); its answer comes back
   * through `judged`.
   * `boardInstead()`: the name of the board on USB that programs run on
   * instead of the simulator, or null; `useSim()`: to the simulator from it,
   * for a step only the simulator can meet.
   */
  constructor({ places, md, watcher, library, side, useFile, effects = null, stage = null, judge = () => false, boardInstead = () => null, useSim = () => {} }) {
    super()
    this.boardInstead = boardInstead
    this.useSim = useSim
    this.judge = judge
    this.stage = stage
    this.places = places
    this.md = md
    this.watcher = watcher
    this.library = library
    this.side = side
    this.useFile = useFile
    this.effects = effects
    this.coach = null
    this.running = false
    watcher.addEventListener('goals', (e) => e.detail[0] && this._met())
  }

  /**
   * Begin, or carry on, `item` of `pack` in `mode`, in its file; `chapter`
   * (an index) starts that chapter over from its program; `now` skips the
   * opening card, straight into the first step (the demo: Try a Demo! already
   * said what it is). False when the student, asked about a file of that
   * name, chose neither: nothing changed.
   */
  async start(pack, item, mode, { chapter = null, now = false, fromStart = false } = {}) {
    if (chapter !== null && !(await this.useFile({ ...fileOf(item, chapter), code: codeOf(item.chapters[chapter], mode), ours: startsOf(item.chapters[chapter]), carry: true }))) return false
    this.stop()
    this.pack = pack
    this.item = item
    this.mode = mode
    this.paused = false
    this.revisit = false // a finished journey walked through again (fromStart)
    this._shownChapter = null
    this.coach = new Coach({ md: (text) => this.md(text, this.mode), menuOpen: () => !!this.places?.menuOpen?.() })
    this.coach.addEventListener('action', (e) => this._action(e.detail))
    this.steps = stepsIn(item, mode)
    this.done = new Set(await this.library.goals(pack.id, item.id))
    this.running = true
    if (chapter !== null) {
      const first = this.steps.findIndex((s) => s.chapter === chapter)
      // In both modes: a student who carried on in the other has its steps done too.
      item.chapters.slice(chapter).forEach((c) => c.steps.forEach((s) => this.done.delete(s.id)))
      this.done.delete(FINISHED)
      await this._save()
      this._go(first)
      return true
    }
    const next = this.steps.findIndex((s) => !this.done.has(s.id))
    // Carrying on: in the file of the chapter the student is in (made from the program on show, for work from before journeys had files).
    const again = next === -1 && fromStart
    if (next !== 0 && !again) await this.useFile({ ...fileOf(item, next === -1 ? item.chapters.length - 1 : this.steps[next].chapter), carry: true })
    // A finished journey picked again (Jill's review: only its end showed): its first step, done, with Next.
    if (again && (await this.useFile({ ...fileOf(item, 0), carry: true }))) {
      this.revisit = true
      this._go(0)
    } else if (next === -1) await this._finish()
    else if (next === 0 && now) await this._begin()
    else if (next === 0) this._opening()
    else this._go(next)
    return true
  }

  /**
   * Where the student makes a file named `name` while the step on show asks
   * them to make it (a `file-created` of that name): the journey's folder,
   * when one of its chapters works in a file of that name, so that chapter
   * takes the student's file wherever they asked for it. Else null.
   */
  fileFor(name) {
    const s = this.running && !this.paused ? this.steps[this.index] : null
    const same = (a, b) => typeof a === 'string' && a.split('/').pop().toLowerCase() === b.toLowerCase()
    const asks = (d) => !!d && (d.event === 'file-created' ? same(d.name, name) : [...(d.all ?? []), ...(d.any ?? [])].some(asks))
    if (!s || !asks(s.do)) return null
    const at = this.item.chapters.map((c, i) => fileOf(this.item, i)).find((w) => same(w.file, name))
    return at ? `${at.folder}/${at.file}` : null
  }

  /** The journey starts in its file, from its first chapter's program. */
  async _begin() {
    if (!(await this.useFile({ ...fileOf(this.item, 0), code: codeOf(this.item.chapters[0], this.mode), ours: startsOf(this.item.chapters[0]), carry: true }))) return false
    this._go(0)
    return true
  }

  /** Put the coach away; progress stays. */
  stop() {
    this.watcher.stop()
    this.effects?.clear()
    this.coach?.dispose()
    this.coach = null
    this.running = false
  }

  /**
   * The student switched mode: pause the journey, which carries on when they
   * switch back, or in the new mode when they choose to.
   */
  setMode(mode) {
    if (!this.running) return
    // At the opening, nothing begun: the journey is the student's in the mode they pick.
    if (this.index === -1 && mode !== this.mode && !this.paused) {
      this.mode = mode
      this.steps = stepsIn(this.item, mode)
      return
    }
    if (mode !== this.mode && !this.paused) {
      this.paused = true
      this.pausedIn = mode
      this.watcher.stop()
      this.effects?.clear()
      this.coach.card(null)
      const name = (m) => t(m === 'python' ? 'journey.modePython' : 'journey.modeBlocks')
      this.coach.centre(`<h2 tabindex="-1">${esc(t('journey.pausedTitle'))}</h2><p>${esc(t('journey.paused', { mode: name(this.mode) }))}</p>
        <div class="journey-row"><button type="button" class="btn btn-small" data-journey="switch-back">${esc(t('journey.switchBack', { mode: name(this.mode) }))}</button>
        <button type="button" class="btn btn-small" data-journey="carry-on">${esc(t('journey.carryOnIn', { mode: name(mode) }))}</button>
        <button type="button" class="btn-plain journey-link" data-journey="exit">${esc(t('journey.exit'))}</button></div>`, () => this.side().sim)
    } else if (mode === this.mode && this.paused) {
      this.paused = false
      this._go(this.index, { fresh: false })
    }
  }

  /**
   * Paused in the other mode, the student carries on in it: the journey's
   * steps become that mode's, from the first in the same chapter not yet done
   * (the program is the same either way). At the finish it stays there. A
   * chapter the student finished in the old mode counts as finished in this
   * one too (its steps of this mode only are marked done), so the journey
   * carries on here when it opens again.
   */
  async _carryOn() {
    if (!this.paused) return
    const finished = this.index >= this.steps.length
    const chapter = this.chapter
    const was = { mode: this.mode, steps: this.steps }
    this.mode = this.pausedIn
    this.steps = stepsIn(this.item, this.mode)
    const next = finished ? -1 : this.steps.findIndex((s) => s.chapter >= chapter && !this.done.has(s.id))
    const to = next === -1 ? this.steps.length : next
    // Into a later chapter: its own file or program, as Next takes the student there.
    if (to < this.steps.length && this.steps[to].chapter !== chapter && !(await this._enterChapter(this.steps[to].chapter, chapter))) {
      // The student chose neither: still paused, as before.
      Object.assign(this, was)
      return
    }
    const finishedIn = (c) => was.steps.every((s) => s.chapter !== c || this.done.has(s.id))
    this.steps.filter((s) => s.mode === this.mode && (finished || s.chapter < chapter) && finishedIn(s.chapter)).forEach((s) => this.done.add(s.id))
    await this._save()
    this.paused = false
    this._go(to)
  }

  /**
   * Into chapter `i` from chapter `from` (the one before, as Next goes): a
   * chapter with a file of its own, or a `fresh` one, starts from its own
   * program there (the student's file as they left it, when reached before),
   * and one in another file than `from`'s opens it. False when the student,
   * asked about the file, chose neither.
   */
  async _enterChapter(i, from = i - 1) {
    const c = this.item.chapters[i]
    const same = (a, b) => a.folder === b.folder && a.file === b.file
    if (!c.file && !c.fresh && same(fileOf(this.item, i), fileOf(this.item, from))) return true
    const reached = this.steps.some((x) => x.chapter === i && this.done.has(x.id))
    const code = c.fresh && !reached ? codeOf(c, this.mode) : null
    return this.useFile({ ...fileOf(this.item, i), code, ours: startsOf(c), carry: true })
  }

  /** The chapter the step on show belongs to (0 at the opening, the last at the finish). */
  get chapter() {
    if (!this.steps?.length) return 0
    return this.steps[Math.max(0, Math.min(this.index ?? 0, this.steps.length - 1))].chapter
  }

  /**
   * Play chapter `i` from its first step, progress kept: steps done before
   * show as done, with Next. A chapter reached before opens its file as the
   * student left it; one not reached starts from its program.
   */
  async goChapter(i) {
    const first = this.steps.findIndex((s) => s.chapter === i)
    if (first === -1) return
    const reached = this.steps.some((s) => s.chapter === i && this.done.has(s.id))
    const code = reached ? null : codeOf(this.item.chapters[i], this.mode)
    if (!(await this.useFile({ ...fileOf(this.item, i), code, ours: startsOf(this.item.chapters[i]), carry: true }))) return
    if (this.paused) return
    this._go(first)
  }

  /** Keep a mark in the journey's progress (guide.js: what the student unlocked). */
  async mark(name) {
    this.done.add(name)
    await this._save()
  }

  // ------------------------------------------------------------ steps

  _opening() {
    this.index = -1
    this.stage?.(null)
    this.dispatchEvent(new CustomEvent('place'))
    this._strip()
    this.coach.centre(`<h2 tabindex="-1">${esc(this.item.title)}</h2>${this.md(this.item.promise, this.mode)}
      <div class="journey-row"><button type="button" class="btn" data-journey="begin">${esc(t('journey.begin'))}</button></div>`, () => this.side().sim)
    this.effects?.opening?.()
  }

  _go(i, { fresh = true } = {}) {
    this.index = i
    this.hint = false
    this.picked = new Set()
    this.right = new Map() // a paid question's answers the class has judged: place: right?
    // A question's answers in an order of their own, kept while the step is on show (as a quiz's are),
    // and when it is drawn again (back from the other mode).
    const id = this.steps[i]?.id
    if (fresh || this.orderOf !== id) {
      this.order = shuffled(this.steps[i]?.answers?.length ?? 0)
      this.orderOf = id
    }
    this.effects?.clear()
    this.coach.card(null)
    const s = this.steps[i]
    if (!s) return this._finish()
    // Done before it is shown (Back, or a chapter played again): Next is its one action, so no ghost
    // to follow and no meeting it again to rush on.
    this.shownDone = this.done.has(s.id)
    // A question answered before (Back, or a chapter played again): its right answers picked, with Next.
    if (s.ask && s.correct !== 'server' && this.done.has(s.id)) s.answers.forEach((a, j) => a.correct && this.picked.add(j))
    this.dispatchEvent(new CustomEvent('place'))
    // Into another chapter (or the journey's first): a program held paused from before is not this chapter's.
    if (s.chapter !== this._shownChapter) {
      this._shownChapter = s.chapter
      this.dispatchEvent(new CustomEvent('chapter', { detail: s.chapter }))
    }
    // What the step points at, on screen first: the controller, not the student, has the screen now.
    this.stage?.(s.ask ? null : s)
    // (A block in a category: once that category is open, below; before, another category's block could match.)
    if (!s.ask && !s.point?.startsWith('palette-item:')) this.places.reveal?.(s.point)
    // And where its block goes, so the student can reach it (on a phone the categories can cover it).
    if (!s.ask && s.to) this.places.reveal?.(s.to)
    this._strip()
    // ‹ Back while the step before is in this chapter (each chapter can start a program of its own).
    this.coach.back = i > 0 && this.steps[i - 1].chapter === s.chapter
    // Its card shows with the bubble (a picture is often the help the step needs), all but
    // a compare on a step to do, which shows the program the student made once it is met.
    if (s.show && (!s.do || s.show.card !== 'compare')) this.coach.card(this._card(s.show), this.side().terminal)
    if (s.ask) return this._ask()
    this.coach.step({ ...this._view(s), tip: this._panTip(s), fresh })
    // A step to read plays its effects with it: there is nothing to meet first.
    if (!s.do) this.effects?.met?.(s)
    if (fresh) this.coach.announce(`${this._where(s).where}. ${this._plain(s.say)}${!s.do && s.cheer ? ` ${this._plain(s.cheer)}` : ''}`)
    // A block in a category: open it, so the ring lands on the block itself.
    // (Not in Python: its palette's cards cover the code a step may ask to click first; the ring is on the category instead.)
    if (s.palette && !this.places.resolve(s.point) && !this.places.python?.()) {
      this.places.openPalette(s.palette)
      // Its block, up from under the category's fold (on a phone most of a category is under it).
      this.places.reveal?.(s.point)
      // Where its block goes, again: clear of the category's blocks now they are open.
      if (s.to) this.places.reveal?.(s.to)
    }
    if (!s.do) return
    if (!this.shownDone) this.effects?.waiting?.(s)
    this.places.sim?.()?.resetTurn?.()
    this.watcher.start([{ md: '', check: s.do }], [], { remote: (body) => this.judge(this.pack, { ...body, item: s.id }) })
    // A variable made before the step opened (made, then a reload): there already, as if just made.
    if (this.mode === 'blocks') for (const name of this.places.variables?.() ?? []) this.watcher.event('variable', name)
  }

  /**
   * The class's answer to a paid step's check: { item, met } for a step to
   * do, { item, right, done } for a question, with `places`, the answers
   * picked. The step met once the class says so, on screen or not.
   */
  async judged(answer, places = []) {
    const i = this.steps?.findIndex((s) => s.id === answer?.item) ?? -1
    if (!this.running || i < 0) return
    const s = this.steps[i]
    if (Array.isArray(answer.met)) {
      if (i === this.index) return this.watcher.judged(answer.met)
      if (answer.met[0] === true && !this.done.has(s.id)) {
        this.done.add(s.id)
        await this._save()
      }
      return
    }
    if (!Array.isArray(answer.right) || i !== this.index) return
    places.forEach((p, k) => typeof answer.right[k] === 'boolean' && this.right.set(p, answer.right[k]))
    if (answer.done && !this.done.has(s.id)) {
      this.done.add(s.id)
      await this._save()
      this._strip()
    }
    this._ask()
  }

  /**
   * The board on USB in the way of step `s`, by name: one only the simulator
   * can meet, or that asks for a button only it has (stepping to the end is
   * met by a run, but a board has no Step), not met yet. Null when there is
   * none. (A paid step's `do` is the class's: not known here.)
   */
  _inTheWay(s) {
    return s?.do && !this.done.has(s.id) && (SIM_BUTTONS.includes(s.point) || simOnly(s.do)) ? this.boardInstead() : null
  }

  /** The side changed size: the strip over it follows. */
  sideResized() {
    if (this.running && this.steps && this.index !== undefined) this._strip()
  }

  /** The simulator came on show, or gave way to a board on USB: the strip follows, and the step on show offers the way to it, or no longer does. */
  boardChanged() {
    const s = this.running && !this.paused ? this.steps?.[this.index] : null
    if (!s) return
    const focused = this.coach.focused // its button pressed from the keyboard goes with the words drawn again
    this._strip() // over the simulator, or the goals' row while there is none
    if (s.ask || this.coach.good || this._inTheWay(s) === this._offered) return
    this.coach.step({ ...this._view(s), hintShown: this.hint ? this.md(s.hints[0], this.mode) : null, fresh: false })
    if (focused) this.coach.focus()
  }

  /** The coach's view of the step on show. */
  _view(s) {
    this._offered = this._inTheWay(s)
    return {
      ...this._where(s),
      doneBefore: this.done.has(s.id),
      index: this.index,
      // A step to read has its cheer with it (no meeting to wait for), and any step its `more`, folded.
      html: this.md(s.say, this.mode) + (!s.do && s.cheer ? `<div class="journey-read-cheer">${this.md(s.cheer, this.mode)}</div>` : '') + this._more(s),
      locate: () => this._locate(s),
      also: () => (s.also ?? []).map((p) => this.places.resolve(p)?.box).filter(Boolean),
      // A copy the student has just made, too: they must be able to take hold of it.
      avoid: () => [...this._keepClear(s), this.places.looseBox?.()].filter(Boolean),
      over: () => this.side().sim,
      hints: s.hints?.length ?? 0,
      skippable: !!s.skippable,
      toSim: this._offered && t('journey.toSim', { device: this._offered }),
      showMe: !!this.effects?.hasHelp?.(s),
      // A step with nothing to do is one to read: Next, at once.
      read: !s.do,
    }
  }

  /**
   * What the bubble must not cover besides the step's place: where its block
   * goes (`to`), or while that is out of sight, the room under the program's
   * last block; for a block from the palette with nowhere named, the room
   * under the block the step points at (it goes by that one), else the
   * program, where it will be dropped, or with no program yet, the open
   * blocks area;
   * and for a category of the palette, its blocks once it is open.
   */
  _keepClear(s) {
    // Pointing at where the block goes (after a drop elsewhere): that is the place itself, not one to shy from.
    if (this._atSlot) return []
    // A category opened: the block the student takes is in its flyout, beside the category, where the bubble sits.
    // So too on a step that names its category and points elsewhere (the block it goes in): the block to take is
    // one of the open category's, and on a phone the bubble sat over it (Heartbeat's "button A was pressed").
    // A step on the block itself keeps clear of that block, its own place, and leaves the rest of the category.
    const category = s.point?.startsWith('palette:')
    const flyout = (category || (s.palette && !s.point?.startsWith('palette-item:'))) && this.places.flyoutBox?.()
    const with_ = (boxes) => (flyout ? [...boxes, flyout] : boxes)
    // Where the block goes, and the room it takes under that spot as the hand lets it go.
    const to = s.to ? this.places.boxes(s.to) : []
    if (to.length) return with_(to.map((b) => ({ ...b, h: b.h + DROP_ROOM })))
    // Named but out of sight (under the blocks area's edge, or a program not the one the step expects): a block
    // from the palette goes under the program's last block, so the room there.
    const fromPalette = category || s.palette || s.point?.startsWith('palette-item:')
    const last = s.to && fromPalette && this.places.programBlocks().at(-1)?.getSvgRoot()?.getBoundingClientRect()
    if (last?.width) return with_([{ x: last.left, y: last.bottom - 4, w: Math.max(last.width, 160), h: DROP_ROOM }])
    // A button that opens a panel (the files list): once open, the panel is where the student goes next.
    const control = s.point && this.places.resolve(s.point)?.el
    const panel = control?.getAttribute?.('aria-expanded') === 'true' && document.getElementById(control.getAttribute('aria-controls'))
    if (panel && !panel.hidden) {
      const r = panel.getBoundingClientRect()
      if (r.width && r.height) return [{ x: r.left, y: r.top, w: r.width, h: r.height }]
    }
    // A block from the palette, wherever the step points (a category, the block itself, the block it goes by).
    if (fromPalette) {
      // Pointing at the block it goes by: the room under that block, so the bubble stays beside it, pointing.
      const by = !category && !s.point?.startsWith('palette-item:') && this.places.resolve(s.point)?.box
      if (by) return with_([{ x: by.x, y: by.y + by.h, w: by.w, h: DROP_ROOM }])
      const program = this.places.boxes('program')
      if (program.length) return with_(program)
      // No program yet: the block goes into the open blocks area, about a third of the way in.
      const a = this.places.blocksArea()
      return with_(a ? [{ x: a.x + a.w / 3 - 48, y: a.y + a.h / 3 - 48, w: 96, h: 96 }] : [])
    }
    return []
  }

  /**
   * Once in this browser, on the first step about the student's blocks: how
   * to slide the blocks area, so they can move their blocks out from under
   * anything in the way. Blocks only: Python's editor scrolls like any page.
   */
  _panTip(s) {
    if (this.mode !== 'blocks' || !/^(program|block|field|after|palette-item)(:|$)/.test(s.point || '')) return ''
    try {
      if (localStorage.getItem(PAN_TIP)) return ''
      localStorage.setItem(PAN_TIP, '1')
    } catch {
      // No storage (a private window): the tip shows each time, which does no harm.
    }
    return esc(t('journey.panTip'))
  }

  /**
   * Where a step points now: its place; once its block is dropped somewhere
   * else, where the block goes (`to`); else a palette block's category while
   * that is closed.
   */
  _locate(s) {
    const [kind, arg] = (s.point || '').split(/:(.*)/s)
    const own = this.places.resolve(s.point)
    const dropped = !own && kind === 'palette-item' && s.to && !this.places.python?.() && this.places.looseBlock(arg)
    const slot = dropped && this.places.resolve(s.to)
    // The ring on the dashed slot itself, as wide as the block that goes there.
    if (slot && this.effects?.slotSize) slot.box = { ...slot.box, ...this.effects.slotSize }
    this._atSlot = !!slot
    const found = own || slot || (s.palette ? this.places.resolve(`palette:${s.palette}`) : null)
    // Gone from the screen (the simulator closed, a block scrolled away): put it back, now and then.
    // Never while something is dragged: the blocks area must not slide under the student's hand.
    if (!found && s.point && !this.coach?.good && !this.coach?.passing && Date.now() - (this._staged ?? 0) > 1500) {
      this._staged = Date.now()
      // Only the palette out of sight: scrolled, without closing the panels or menus the student has open.
      if (kind !== 'palette' && kind !== 'palette-item') this.stage?.(s)
      this.places.reveal?.(s.point)
      // Its category, scrolled under the palette's fold on a phone.
      if (s.palette) this.places.reveal?.(`palette:${s.palette}`)
    }
    // Its block in the open category, under that category's fold (the ring went to the category): scrolled up.
    if (!own && !dropped && kind === 'palette-item' && found && !this.coach?.good && !this.coach?.passing && Date.now() - (this._revealedItem ?? 0) > 1500) {
      this._revealedItem = Date.now()
      this.places.reveal?.(s.point)
    }
    // Where its block goes, gone (a category opened over it): back in sight, now and then, never mid-drag.
    if (found && s.to && !slot && !this.places.resolve(s.to) && !this.coach?.good && !this.coach?.passing && Date.now() - (this._revealedTo ?? 0) > 1500) {
      this._revealedTo = Date.now()
      this.places.reveal?.(s.to)
    }
    return found
  }

  /** Answers to the question on show that the class would not judge: no longer picked, so they can be picked again. */
  unpick(item, places) {
    const s = this.steps?.[this.index]
    if (!this.running || s?.id !== item) return
    for (const p of places) if (!this.right.has(p)) this.picked.delete(p)
    this._ask()
  }

  _ask() {
    const s = this.steps[this.index]
    // A paid question: right or wrong only once the class has judged it (undefined while it judges).
    const paid = s.correct === 'server'
    this.coach.ask({
      ...this._where(s),
      index: this.index,
      html: this.md(s.ask, this.mode) + this._more(s),
      answers: s.answers.map((a, i) => ({ ...a, correct: paid ? this.right.get(i) : !!a.correct, html: this.md(a.a, this.mode) })),
      solved: paid ? this.done.has(s.id) : undefined,
      picked: this.picked,
      order: this.order,
      over: this.side().sim,
      cheer: s.cheer && this.md(s.cheer, this.mode),
    })
  }

  async _met() {
    const s = this.steps[this.index]
    if (!s || this.paused) return
    this.watcher.stop()
    this.done.add(s.id)
    await this._save()
    // A step that only opens the way to the next: on to it, no Next to press.
    if (s.onward && !this.shownDone && this.index + 1 < this.steps.length) return this._action({ action: 'next' })
    this._strip()
    // A step that offers several tools, met by opening one, keeps its words above the cheer: the others
    // stay a click away until Next (Jill's review: one click, and the rest were gone).
    const say = s.do?.event === 'tool' && !s.do.name ? this.md(s.say, this.mode) : ''
    const offers = (say.match(/class="tool-chip"/g) || []).length > 1
    const cheer = s.cheer ? this.md(s.cheer, this.mode) : ''
    this.coach.met({ html: offers ? say + (cheer && `<div class="journey-read-cheer">${cheer}</div>`) + this._more(s) : cheer + this._more(s) })
    this.coach.announce(`${t('journey.done')}. ${this._plain(s.cheer || '')}`)
    this.effects?.met?.(s)
    if (s.show) this.coach.card(this._card(s.show), this.side().terminal)
  }

  /** A step's `more`: Markdown to read, folded until the student opens it; nothing when it has no words for this mode. */
  _more(s) {
    const words = s.more ? this.md(s.more, this.mode).trim() : ''
    return words ? `<details class="journey-more-read"><summary>${esc(t('journey.readMore'))}</summary>${words}</details>` : ''
  }

  _card(show) {
    const caption = this.md(show.caption, this.mode)
    if (show.card === 'picture' && show.asset) return `<div class="journey-card-row"><img src="${esc(this.pack.assets?.[show.asset] || '')}" alt=""><div>${caption}</div></div>`
    if (show.card === 'compare') return `<pre class="journey-code">${esc(this.effects?.programText?.() ?? '')}</pre>${caption}`
    return caption
  }

  async _finish() {
    this.index = this.steps.length
    this.watcher.stop()
    this.done.add(FINISHED)
    await this._save()
    this.stage?.(null)
    this.dispatchEvent(new CustomEvent('place'))
    this._strip()
    // A line naming the board ({board}) is left out for a pack with none.
    const board = getTarget(this.item.board || this.pack.board)?.name
    const cheers = t('journey.cheers', { board }).split('\n').filter((c) => board || !c.includes('{board}'))
    const cheer = cheers[Math.floor(Math.random() * cheers.length)]
    this.coach.centre(`<h2 tabindex="-1">🎉 ${esc(t('journey.finished'))}</h2><p class="journey-cheer"><strong>${esc(cheer)}</strong></p>${this.md(this.item.complete || '', this.mode)}
      <div class="journey-row"><button type="button" class="btn" data-journey="finish">${esc(t('journey.next'))}</button></div>`, () => this.side().sim)
    this.coach.announce(t('journey.finished'))
    this.effects?.finish?.()
    this.dispatchEvent(new CustomEvent('progress'))
  }

  _strip() {
    const done = new Set(this.steps.map((s, i) => (this.done.has(s.id) ? i : -1)).filter((i) => i >= 0))
    const s = this.steps[this.index]
    this.coach.strip({ title: this.item.title, index: this.index, count: this.steps.length, done, over: this.side().strip, where: s ? this._where(s).where : '' })
  }

  /**
   * Where a step sits, as the student sees it: the objective it serves, by
   * the number and name the mission bar and the goals over the simulator give
   * it (a chapter is an objective, its steps the goals). Never a count of
   * steps the student cannot see.
   */
  _where(s) {
    const n = s.chapter + 1
    const title = this.item.chapters[s.chapter]?.title ?? ''
    return { where: t('journey.where', { n, title }), chip: t('journey.whereShort', { n }) }
  }

  async _save() {
    await this.library.setGoals(this.pack.id, this.item.id, [...this.done])
    this.dispatchEvent(new CustomEvent('progress'))
  }

  _plain(md) {
    const div = document.createElement('div')
    div.innerHTML = this.md(md, this.mode)
    return div.textContent.trim()
  }

  async _action({ action, value }) {
    const s = this.steps[this.index]
    switch (action) {
      case 'begin': return this._begin()
      case 'next': {
        // A step to read is done once read.
        const read = this.steps[this.index]
        if (read && !read.ask && !read.do && !this.done.has(read.id)) {
          this.done.add(read.id)
          await this._save()
        }
        const s = this.steps[this.index + 1]
        if (s && s.chapter !== this.steps[this.index]?.chapter && !(await this._enterChapter(s.chapter))) return
        return this._go(this.index + 1)
      }
      case 'back': {
        // The step before, in this chapter, as it was left: done, with Next. Neither the program nor progress changes.
        if (!(this.index > 0 && this.steps[this.index - 1].chapter === s?.chapter)) return
        this.watcher.stop()
        this._go(this.index - 1)
        // The Back pressed is gone with the bubble drawn again: Next has the focus, as on a step met.
        return this.coach.focusNext()
      }
      case 'skip':
        this.done.add(s.id)
        await this._save()
        return this._go(this.index + 1)
      case 'hint':
        this.hint = true
        return this.coach.step({ ...this._view(s), hintShown: this.md(s.hints[0], this.mode), fresh: false })
      case 'to-sim':
        return this.useSim()
      case 'show-me':
        // The ghost flies from the block in its category: open it first (a drop elsewhere closed it).
        if (s.palette && !this.places.resolve(s.point)) {
          this.places.openPalette(s.palette)
          this.places.reveal?.(s.point)
          await new Promise((r) => setTimeout(r, 350))
        }
        return this.effects?.waiting?.(s, { again: true })
      case 'answer': {
        const i = Number(value)
        if (this.picked.has(i)) return
        this.picked.add(i)
        // One answer a check: never more picks at once than the question has correct answers.
        if (s.correct === 'server') {
          this.judge(this.pack, { item: s.id, answers: [i] })
          return this._ask()
        }
        // Met once every correct answer is picked (docs/mission-packs.md: with several, the student finds them all).
        if (s.answers.every((a, j) => !a.correct || this.picked.has(j))) {
          this.done.add(s.id)
          await this._save()
          this._strip()
        }
        return this._ask()
      }
      case 'fold':
        return this.coach.fold(true)
      case 'unfold':
        return this.coach.fold(false)
      case 'switch-back':
        return this.dispatchEvent(new CustomEvent('switch-mode', { detail: this.mode }))
      case 'carry-on':
        return this._carryOn()
      case 'exit':
        this.stop()
        return this.dispatchEvent(new CustomEvent('exit'))
      case 'finish':
        this.stop()
        return this.dispatchEvent(new CustomEvent('finished'))
    }
  }
}

/** Is a journey's progress (its kept goals) finished? */
export const journeyDone = (progress) => Array.isArray(progress) && progress.includes(FINISHED)
