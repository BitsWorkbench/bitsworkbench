/**
 * Learn's mission packs in the app: opening a pack (from a file, or one kept
 * from before); while one is open, the mission rail at the right edge and the
 * tutorial in a drawer that slides out from it over the simulator and the
 * terminal; and which pack was open and whether its drawer was, so a reload
 * comes back to them.
 */
import { t } from '../i18n/index.js'
import { toast, showModal, choose } from '../ui/notify.js'
import { getTarget } from '../device/targets.js'
import { isGuided, speaksPython, journeyOf, chapterStates, missionStates, firstToDo, runOn, setRunOn, runChoice, missionsHtml, unlockWarning, chapterUnlocked, MISSION_UNLOCKED } from './guide.js'
import { Library } from './library.js'
import { packWords } from './words.js'
import { PackError, named, missionPalette, cardFiles } from './pack.js'
import { librariesIn, loadLibraries } from '../blocks/libraries.js'
import { loadConverter, converterLoaded, converterLoads } from '../convert/load.js'
import { Tutorial, loadMarkdown } from './tutorial.js'
import { GoalWatcher } from './goals.js'
import { RegexTester } from './regex.js'
import { offersBlocks } from './offer.js'
import { BRAND } from '../brand.js'
import { Rail } from './rail.js'
import { Journey, FINISHED } from './journey/journey.js'
import { Effects } from './journey/effects.js'
import { Places } from './journey/places.js'
import { GoalsHud } from './hud.js'
import { esc } from './esc.js'
import { packOpens } from './open-packs.js'
import { ToolboxPanel } from './toolbox.js'
import { Tools, missionTools } from './tools.js'

/** The demo's pack id (public/learn/demo/DEMO.json). */
export const DEMO_PACK = 'DEMO'
/** The board the demo drives (its pack's `board`). */
export const DEMO_BOARD = 'codebot'

const OPEN = 'opencodebot.learn.v1' // { id, drawer: false when the student closed it }
/** Where a pack's collected tools are kept, beside its objectives' goals: the tools' ids. */
const TOOLBOX = '$toolbox'

export class Learn {
  /**
   * `pane`, `rail`, `workarea`: the elements; `onResize()` after the rail
   * comes or goes, for the editor and the side to fit again;
   * `device`, the app's device, and `program()`, the student's program as
   * Python, for the goals, and `connectedProgram()`, the same with only the
   * blocks snapped into it, for a guide's steps; `onTrek(trek)` with the CodeTrek of the objective
   * on show (null when none is), for the palettes; `onPalette(palette)` with the
   * open mission's palette (pack.js missionPalette; null when none is open); `blocksFromPython(python,
   * board)`, the app's Python to blocks, to judge whether an objective is
   * taught in blocks; `toPython()` when the student asks to switch to Python.
   * For journeys: `blocks`, the BlockWorkspace; `simView()`, the simulator's
   * view while it is open; `pythonView()`, { editor, palette } while Python is
   * on show (journey/places.js); `useFile(...)`, to work in a journey's file
   * (journey.js: true once it is open, the student's work never lost);
   * `switchMode(mode)`, back to the mode a paused journey is in.
   * For guided packs (guide.js): `prepare({ board, runOn })`, the board up in
   * the simulator or on USB (false when the board on USB did not connect);
   * `stage(step, { board, runOn })`, what a step points at put on screen;
   * `startSim(sim)`, a mission's `sim` ({ room, course, camera, sd }, and
   * `sdFiles`, the files it puts on the SD card as { path: bytes }; or null
   * for a mission with none) applied to the simulator as it begins;
   * `simCamera(camera)`, a chapter's camera ({ mode, turn, height,
   * distance }), the view alone;
   * `onOpen(open)` when a pack opens or closes (the Learn button follows).
   * `simStage()`: the simulator's stage while it is on show, for the goals
   * HUD, and `goalsDock()`, where the HUD goes while it is not (hud.js);
   * `boardInstead(board)`: the name of the board on USB that programs run on
   * instead of the simulator of `board`, or null; `useSim(board)`: from it to
   * that simulator, true once it is on.
   */
  constructor({ pane, rail, workarea, onResize, device, program, connectedProgram = program, onTrek, onPalette = () => {}, blocksFromPython, toPython, blocks, simView, pythonView = () => null, useFile, switchMode, prepare = async () => true, stage = () => {}, startSim = () => {}, simCamera = () => {}, onOpen = () => {}, simStage = () => null, goalsDock = () => null, boardInstead = () => null, useSim = async () => false, onDemoDone = () => {}, openStore = () => null }) {
    this.prepare = prepare
    this.onDemoDone = onDemoDone
    this.startSim = startSim
    this.useSim = useSim
    this.simCamera = simCamera
    this.onOpen = onOpen
    this.toPython = toPython
    this.switchMode = switchMode
    this.guided = false
    this.pane = pane
    this.railEl = rail
    this.workarea = workarea
    this.onResize = onResize
    this.onTrek = onTrek
    this.onPalette = onPalette
    this.library = new Library({ words: packWords })
    /**
     * The class, for a class pack's paid missions (classroom.js), or null:
     * `judge(pack, mission, body)` sends a check (false when it cannot),
     * `open(pack, mission)` tries again for a locked mission, `on(pack,
     * mission)` says which paid mission is on show (null, null: none), so
     * the student keeps their seat of its pack while it is.
     */
    this.paid = null
    const offered = new WeakMap() // objective: taught in blocks? Packs do not change once read.
    this.tutorial = new Tutorial(pane, {
      offersBlocks: (objective, board) => {
        // With no way to blocks (offline), blocks are offered, and judged once it is in.
        if (!offered.has(objective) && !converterLoaded()) return true
        if (!offered.has(objective)) offered.set(objective, offersBlocks(objective, board, blocksFromPython))
        return offered.get(objective)
      },
    })
    // Judged without the converter (offline), an objective is judged again once it is in.
    converterLoads.addEventListener('load', () => this.tutorial.refresh())
    this.tutorial.addEventListener('python', () => toPython())
    this.tutorial.addEventListener('place', (e) => {
      this.library.setPlace(this.tutorial.pack.id, e.detail)
      this._watch()
      // A paid mission not here yet: the class is asked for it again (assigned since, or the one before done).
      const m = e.detail && this.tutorial.pack.missions[e.detail.mission]
      if (m?.locked) this.paid?.open(this.tutorial.pack.id, m.id)
      // Missions that came while a journey played are taken in once it has stopped.
      if (this._missionsWaiting && !this.journey.running) this.missionsCame(this._missionsWaiting)
    })
    this.tutorial.addEventListener('locked', (e) => this.paid?.open(this.tutorial.pack.id, e.detail.mission))
    this.tutorial.addEventListener('answer', (e) => {
      const { question, mission, answers } = e.detail
      this.paid?.judge(this.tutorial.pack.id, mission, { item: question, answers })
    })
    this.tutorial.addEventListener('close', () => this.close())
    this.tutorial.addEventListener('shown', () => this._drawRail())
    this.rail = new Rail(rail, { controls: pane.id })
    this.rail.addEventListener('toggle', () => (this.drawerOpen ? this.collapse() : this.expand()))
    this.rail.addEventListener('missions', () => this._missionsCard())
    this.rail.addEventListener('chapter', (e) => this._goChapter(e.detail))
    this.rail.addEventListener('go', (e) => {
      this.expand()
      this.tutorial.go(e.detail)
    })
    // Escape puts the drawer away, and the student is back at the rail's button.
    pane.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      this.collapse()
    })
    const tester = new RegexTester()
    this.watcher = new GoalWatcher({ device, program, tester })
    this.watcher.addEventListener('goals', (e) => this._goalsMet(e.detail))

    const box = (sel) => {
      const r = document.querySelector(sel)?.getBoundingClientRect()
      return r && r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null
    }
    const places = new Places({ blocks, sim: simView, python: pythonView, openStore })
    this.journey = new Journey({
      places,
      effects: new Effects({ places }),
      md: (text, mode) => this.tutorial.mdFor(text, mode),
      // A step is met by blocks snapped in, not by one still being dragged or dropped loose.
      watcher: new GoalWatcher({ device, program: connectedProgram, tester }),
      library: this.library,
      side: () => ({ sim: box('#panel-sim'), terminal: box('#panel-terminal'), strip: workarea.dataset.side === 'closed' ? null : box('#panel-sim') ?? box('#goals-dock') }),
      useFile,
      // In a guided pack the controller has the screen: what each step points at comes back into view.
      stage: (step) => this.guided && stage(step, { board: this._board(), runOn: this.runOn }),
      judge: (pack, body) => this._judge(pack, body),
      boardInstead: () => boardInstead(this._board()),
      useSim: () => this._toSim(),
    })
    // The strip lies over the simulator or the goals' row: placed again as the side changes size or hides.
    const sized = new ResizeObserver(() => this.journey.sideResized())
    for (const sel of ['#side-pane', '#panel-sim', '#goals-dock']) sized.observe(document.querySelector(sel))
    this.tutorial.addEventListener('journey', (e) => this._startJourney(e.detail.chapter))
    // Folding the goals and opening them again is the `goals` event.
    this.hud = new GoalsHud(simStage, { dock: goalsDock, toggled: () => this.event('goals') })

    // The toolbox (toolbox.js): the pack's tools, opened from the rail or from a tool's chip in any of its words.
    this.tutorial.tools = new Tools()
    this.tutorial.collected = new Set()
    const toolboxEl = document.createElement('aside')
    toolboxEl.className = 'toolbox-pane'
    toolboxEl.id = 'toolbox-pane'
    toolboxEl.setAttribute('aria-label', t('toolbox.title'))
    toolboxEl.hidden = true
    workarea.append(toolboxEl)
    this.toolbox = new ToolboxPanel(toolboxEl, {
      md: (text) => this.tutorial.mdFor(text, this.tutorial.mode),
      mode: () => this.tutorial.mode,
      blocksFromPython: (python) => blocksFromPython(python, this._board()),
    })
    this.toolbox.addEventListener('opened', () => {
      this._drawRail()
      this.event('toolbox')
    })
    this.toolbox.addEventListener('closed', () => {
      this._drawRail()
      // Focus back where the student opens it again.
      if (!document.activeElement || document.activeElement === document.body) this.railEl.querySelector('.rail-toolbox')?.focus({ preventScroll: true })
    })
    this.toolbox.addEventListener('tool', (e) => this._collect(e.detail))
    this.rail.addEventListener('toolbox', () => (this.toolbox.isOpen ? this.toolbox.close() : this.toolbox.open(null, { by: 'rail' })))
    // A tool's chip, wherever the pack's words show (the drawer, the coach's bubble and cards, the goals): the tool, collected.
    document.addEventListener('click', (e) => {
      const chip = e.target.closest?.('.tool-chip[data-tool]')
      if (!chip || !this.isOpen || toolboxEl.contains(chip)) return
      e.preventDefault()
      this.toolbox.open(chip.dataset.tool, { by: 'tool' })
    })
    this.journey.addEventListener('progress', () => {
      this._journeyProgress()
      this._hud()
    })
    this.journey.addEventListener('place', () => {
      // On to a step about something else: the toolbox opened for the last one makes way (it covers the simulator).
      const s = this.journey.steps?.[this.journey.index]
      if (!/^(toolbox|rail)$/.test(s?.point || '')) this.toolbox.close()
      if (this.guided) this._drawRail()
      this._hud()
    })
    // Into a chapter (docs/mission-packs.md): the simulator's view is the camera of the nearest chapter
    // at or before it that names one, else the journey's `sim` camera, however the student got there
    // (straight on, a resume, back on the rail). Only the view changes: the room, its course and the
    // board stay as they are. A view already that camera is left as the student turned it.
    this.journey.addEventListener('chapter', (e) => this._chapterView(e.detail))
    this.journey.addEventListener('exit', () => {
      this._save({ journey: false })
      // Leaving the guide of a guided pack leaves the tutorial: there is no drawer to go back to.
      if (this.guided) return this.close()
      this.expand()
    })
    this.journey.addEventListener('switch-mode', (e) => switchMode(e.detail))
    this.journey.addEventListener('finished', () => {
      this._save({ journey: false })
      if (this.guided && this.journey.revisit) return this._afterRevisit()
      if (this.guided) return this._nextMission()
      this.tutorial.go({ ...this.tutorial.place, step: this.tutorial.place.step + 1 })
      this.expand()
    })
  }

  // ------------------------------------------------------- guided packs

  /** The board the mission on show runs on. */
  _board() {
    const pack = this.tutorial.pack
    return this.tutorial.objective?.board || pack?.board
  }

  /** Each mission of a guided pack: 'done', 'open' or 'locked' (guide.js), a paid mission not here yet locked whatever came before. */
  async _missionStates(pack) {
    return missionStates(await this._progresses(pack)).map((s, i) => (pack.missions[i].locked ? 'locked' : s))
  }

  /** Every mission's journey progress, in order. */
  _progresses(pack) {
    return Promise.all(pack.missions.map((m) => this.library.goals(pack.id, journeyOf(m).id)))
  }

  /**
   * Begin a guided mission (the first not done for null): the student's
   * choice of simulator or board, asked once for the pack; the board up; then
   * the coach, at its opening card or where the student left off (`now`:
   * past the opening card, into the first step).
   */
  async _beginMission(mi, { now = false, fromStart = false } = {}) {
    const pack = this.tutorial.pack
    if (mi === null || !pack.missions[mi]) mi = firstToDo(await this._missionStates(pack))
    this.journey.stop()
    // A paid mission not here yet: the class is asked for it (the tutorial's place does), and it begins once it comes (missionsCame).
    if (pack.missions[mi].locked) {
      this.tutorial.go({ mission: mi, step: -1 })
      return toast({ kind: 'info', title: pack.missions[mi].title, detail: t('learn.lockedPaid') })
    }
    this.tutorial.go({ mission: mi, step: 0 })
    const device = getTarget(this._board())?.name || this._board()
    // A pack made for one way (`runs`: the demo is the simulator's) asks nothing.
    let how = pack.runs === 'sim' || pack.runs === 'usb' ? pack.runs : runOn(pack.id)
    if (!how) {
      how = await choose(runChoice(device))
      // Closed without a choice: nothing starts, and the student is out of the tutorial.
      if (!how) return this.close()
      setRunOn(pack.id, how)
    }
    this.runOn = how
    if (!(await this._prepare(device))) return
    // another mission, or the pack closed, while the board got ready: this one does not start
    if (this.tutorial.pack !== pack || this.tutorial.place?.mission !== mi || !this.isOpen) return
    if (this.runOn === 'sim') this._simSetup()
    // the view the mission began with, in the simulator: a first chapter with no camera of its own keeps it
    this._chapterCamera = this.runOn === 'sim' ? this.tutorial.objective?.sim?.camera : null
    if (!(await this.journey.start(pack, this.tutorial.objective, this.tutorial.mode, { now, fromStart }))) return
    this._save({ journey: true })
    this._drawRail()
  }

  /** The mission's room, course, camera and SD card, in the simulator. */
  _simSetup() {
    const sim = this.tutorial.objective?.sim ?? null
    const files = cardFiles(sim, this.tutorial.pack.assets)
    this.startSim(files ? { ...sim, sdFiles: files } : sim)
  }

  /**
   * From the board on USB to the simulator, for a step only it can meet: the
   * mission's board there, set up as if the mission had begun in it. The pack
   * runs there from now on; the choice remembered for it stays the student's.
   */
  async _toSim() {
    const { pack, objective } = this.tutorial
    if (!(await this.useSim(this._board()))) return
    if (this.tutorial.pack !== pack || this.tutorial.objective !== objective || !this.isOpen) return
    this._simSetup()
    if (!this.guided) return
    this.runOn = 'sim'
    this._chapterCamera = objective?.sim?.camera
    this._chapterView(this.journey.chapter)
  }

  /** The simulator's view for chapter `i`: the camera of the nearest chapter at or before it that names one, else the journey's. */
  _chapterView(i) {
    if (!this.guided || this.runOn !== 'sim') return
    const item = this.journey.item
    const before = (item?.chapters ?? []).slice(0, i + 1).reverse().find((c) => c.camera)
    const camera = before?.camera ?? item?.sim?.camera
    if (!camera || camera === this._chapterCamera) return
    this._chapterCamera = camera
    this.simCamera(camera)
  }

  /** The board up as the student chose; a board that would not connect offers the simulator. False if they gave up. */
  async _prepare(device) {
    while (!(await this.prepare({ board: this._board(), runOn: this.runOn }))) {
      const how = await choose({ ...runChoice(device), title: t('guide.noBoardTitle', { device }), bodyHtml: `<p>${t('guide.noBoardBody', { device })}</p>` })
      if (!how) {
        this.close()
        return false
      }
      this.runOn = how
      setRunOn(this.tutorial.pack.id, how)
    }
    return true
  }

  /** The pack's missions, from the rail: go to one (a locked one asks first), or change how they run. */
  async _missionsCard() {
    const pack = this.tutorial.pack
    if (!pack) return
    const states = await this._missionStates(pack)
    const current = this.tutorial.place?.mission ?? -1
    const device = getTarget(this._board())?.name || this._board()
    let picked = null
    let change = false
    const closed = showModal({ title: pack.title, bodyHtml: missionsHtml(pack, states, current, this.runOn, device), confirmText: t('examples.close') })
    const dialog = document.getElementById('modal')
    const onClick = (e) => {
      const m = e.target.closest('[data-guide-mission]')
      if (m) {
        picked = Number(m.dataset.guideMission)
        dialog.close('pick')
      } else if (e.target.closest('[data-guide-run]')) {
        change = true
        dialog.close('run')
      }
    }
    dialog.addEventListener('click', onClick)
    await closed
    dialog.removeEventListener('click', onClick)
    if (change) {
      const how = await choose(runChoice(device))
      if (!how || how === this.runOn) return
      setRunOn(pack.id, how)
      this.runOn = how
      if (await this._prepare(device)) this.journey.stage?.(null)
      return
    }
    if (picked === null) return
    // A paid mission not here yet opens only as the class gives it, never by the student's unlocking.
    if (pack.missions[picked].locked) return this._beginMission(picked)
    if (states[picked] === 'locked') {
      // Only the next one unlocks, whichever locked one was picked.
      const k = states.indexOf('locked')
      const mission = pack.missions[k]
      if ((await choose(unlockWarning('mission', mission.title))) !== 'unlock') return
      const j = journeyOf(mission)
      await this.library.setGoals(pack.id, j.id, [...(await this.library.goals(pack.id, j.id)), MISSION_UNLOCKED])
      picked = k
    }
    // (The one on show, unless it stands at its finish: picked again, it opens at its start.)
    if (picked === current && this.journey.running && this.journey.index < this.journey.steps.length) return
    // Picked from the list, a mission done before opens at its start (done, with Next), not at its finish.
    await this._beginMission(picked, { fromStart: true })
  }

  /** A chapter from the rail: played from its start, progress kept; a locked one asks first, then only the next one unlocks. */
  async _goChapter(i) {
    const item = this.tutorial.objective
    if (!this.guided || item?.type !== 'journey') return
    if (!this.journey.running || this.journey.item !== item) await this._beginMission(this.tutorial.place.mission)
    if (!this.journey.running) return
    const states = chapterStates(item, [...this.journey.done], this.tutorial.mode)
    if (states[i] === 'locked') {
      const k = states.indexOf('locked')
      const chapter = item.chapters[k]
      if ((await choose(unlockWarning('chapter', chapter.title))) !== 'unlock') return
      await this.journey.mark(chapterUnlocked(chapter))
      i = k
    }
    await this.journey.goChapter(i)
  }

  /**
   * A mission done before, walked through again, at its finish: back to the
   * first mission not done (the one the student was on); all done, out of the
   * tutorial. Not the next mission (perhaps finished too, at its finish), nor
   * the pack's last words with their offer to start it all again in Python.
   */
  async _afterRevisit() {
    const states = await this._missionStates(this.tutorial.pack)
    const i = states.findIndex((s) => s !== 'done')
    if (i === -1) return this.close()
    return this._beginMission(i)
  }

  /** A guided mission finished: the next one begins; after the last, the pack's own words, then out of the tutorial. */
  async _nextMission() {
    const pack = this.tutorial.pack
    const next = this.tutorial.place.mission + 1
    if (next < pack.missions.length) return this._beginMission(next)
    // Done in blocks: the same again in Python, when the pack has words for Python; else the program as Python, one press away.
    const blocks = this.tutorial.mode === 'blocks'
    const again = blocks && speaksPython(pack)
    const how = await choose({
      title: t('guide.packDoneTitle', { title: pack.title }),
      bodyHtml: this.tutorial.mdFor(pack.complete, this.tutorial.mode) || `<p>${t('guide.packDone')}</p>`,
      choices: [
        ...(blocks ? [{ value: again ? 'again' : 'python', label: t(again ? 'guide.againPython' : 'guide.seePython'), primary: true }] : []),
        { value: 'exit', label: t('btn.exitTutorial'), primary: !blocks },
      ],
    })
    if (how === 'again') {
      // From the first mission, in Python: progress starts over, the program is the student's to keep or replace.
      for (const m of pack.missions) if (!m.locked) await this.library.setGoals(pack.id, journeyOf(m).id, [])
      await this.toPython()
      return this._beginMission(0)
    }
    this.close()
    if (how === 'python') await this.toPython()
    // The demo done: where to go next (Jill's review: a student who went straight to the demo never heard of Learn).
    if (pack.id === DEMO_PACK) this.onDemoDone()
  }

  /**
   * The demo (Try a Demo!, on the welcome): a small guided pack that comes
   * with the app, learn/demo/DEMO.json, in one click: past its opening card,
   * into its first step. Tried before and left part way: the student is asked
   * whether to start over (from the first step, in blocks) or carry on where
   * they were. Finished: it starts over, as there is nothing to carry on.
   */
  async openDemo() {
    let pack
    try {
      const res = await fetch(new URL('learn/demo/DEMO.json', document.baseURI))
      if (!res.ok) throw new Error(`${res.status}`)
      pack = await this.library.add(await res.text())
    } catch (err) {
      console.warn('learn: demo', err)
      pack = await this.library.get(DEMO_PACK).catch(() => null)
      if (!pack) return toast({ kind: 'error', title: t('learn.unreachable', { title: t('welcome.demo') }) })
    }
    const progress = await this._progresses(pack)
    const started = progress.some((goals) => goals.length)
    const finished = progress.every((goals) => goals.includes(FINISHED))
    if (started && !finished) {
      const how = await choose({
        title: t('demo.againTitle'),
        bodyHtml: `<p>${esc(t('demo.againBody'))}</p>`,
        choices: [
          { value: 'over', label: t('demo.startOver'), primary: true },
          { value: 'resume', label: t('demo.carryOn') },
        ],
      })
      if (!how) return
      if (how === 'resume') return this.open(pack.id, { now: true })
    }
    for (const m of pack.missions) for (const item of m.flow) await this.library.setGoals(pack.id, item.id, [])
    await this.library.setPlace(pack.id, null)
    // From the start, in blocks (a student who went on to Python is taken back).
    if (this.tutorial.mode !== 'blocks') this.switchMode?.('blocks')
    await this.open(pack.id, { now: true })
  }

  /** Hand the journey on show over to the coach: the drawer goes, the coach comes. */
  async _startJourney(chapter) {
    const item = this.tutorial.objective
    if (item?.type !== 'journey') return
    // A chapter started over asks first when it would replace the student's work: kept working, nothing changes.
    if (!(await this.journey.start(this.tutorial.pack, item, this.tutorial.mode, { chapter }))) return
    this.collapse()
    this._save({ journey: true })
  }

  async _journeyProgress() {
    const pack = this.tutorial.pack
    const item = this.tutorial.objective
    if (!pack || item?.type !== 'journey') return
    this.tutorial.journeyProgress = await this.library.goals(pack.id, item.id)
    this.tutorial.finished = await this.library.finished(pack)
    this.tutorial.refresh()
    this._drawRail()
  }

  /** Whether the drawer is out (a pack is open and the student has not put it away). */
  get drawerOpen() {
    return this.isOpen && this.workarea.dataset.drawer === 'open'
  }

  /** Slide the drawer out, and take the student into it. */
  expand() {
    if (!this.isOpen || this.guided) return
    this._setDrawer(true)
    this.pane.querySelector('.learn-body')?.focus({ preventScroll: true })
  }

  /** Put the drawer away (Run does, so the simulator and the terminal are in view). */
  collapse() {
    if (!this.drawerOpen) return
    const inside = this.pane.contains(document.activeElement)
    this._setDrawer(false)
    if (inside) this.rail.toggleButton?.focus()
  }

  _setDrawer(open) {
    this.workarea.dataset.drawer = open ? 'open' : 'closed'
    // Out of sight is out of reach: no Tab stop or screen reader in a closed drawer.
    this.pane.inert = !open
    this._save({ drawer: open })
    this._drawRail()
  }

  _drawRail() {
    if (!this.isOpen || !this.tutorial.pack) return
    this._toolboxState()
    if (this.guided) {
      const item = this.tutorial.objective
      if (item?.type !== 'journey') return
      const playing = this.journey.item === item && this.journey.running
      const progress = playing ? [...this.journey.done] : this.tutorial.journeyProgress || []
      return this.rail.renderGuided({
        pack: this.tutorial.pack,
        mission: this.tutorial.place.mission,
        chapters: item.chapters,
        states: chapterStates(item, progress, this.tutorial.mode),
        current: playing && this.journey.index >= 0 ? this.journey.chapter : -1,
        toolbox: this._railToolbox(),
      })
    }
    this.rail.render({ pack: this.tutorial.pack, place: this.tutorial.place, finished: this.tutorial.finished, open: this.drawerOpen, toolbox: this._railToolbox() })
  }

  /** The rail's toolbox button: how many tools the student has, and whether the toolbox is open (null for a pack with none). */
  _railToolbox() {
    const tools = this.tutorial.tools
    if (!tools?.size) return null
    return { have: tools.list.filter((tool) => this.tutorial.collected.has(tool.id)).length, open: this.toolbox.isOpen }
  }

  /** The toolbox's panel told the pack's tools, what the student has, and the mission's own. */
  _toolboxState() {
    const pack = this.tutorial.pack
    const mission = this.tutorial.place ? pack.missions[this.tutorial.place.mission] : null
    let named = []
    if (mission) {
      this._toolsFor ??= new WeakMap()
      if (!this._toolsFor.has(mission)) this._toolsFor.set(mission, missionTools(this.tutorial.tools, mission))
      named = this._toolsFor.get(mission)
    }
    this.toolbox.set({ tools: this.tutorial.tools, collected: this.tutorial.collected, mission: named, board: this._board() })
  }

  /** A tool opened: the student has it from now on, kept with the pack's progress; the `tool` event. */
  async _collect(id) {
    const pack = this.tutorial.pack
    if (pack && !this.tutorial.collected.has(id)) {
      this.tutorial.collected.add(id)
      // Quiet: a class records goals, and a tool is not one.
      await this.library.setGoals(pack.id, TOOLBOX, [...this.tutorial.collected], { quiet: true })
      this._drawRail()
      // Chips on show say the tool is had now.
      document.querySelectorAll(`.tool-chip[data-tool="${CSS.escape(id)}"]`).forEach((chip) => (chip.dataset.have = 'true'))
    }
    this.event('tool', id)
  }

  /** The student's program changed. */
  programChanged() {
    this.watcher.programChanged()
    this.journey.watcher.programChanged()
  }

  /** The student clicked the simulated board: the parts it names (docs/mission-packs.md, `pick`). */
  pick(parts) {
    this.watcher.pick(parts)
    this.journey.watcher.pick(parts)
  }

  /** A button of the simulated board pressed while a program runs (docs/mission-packs.md, `runs` with `pressed`). */
  pressed(n) {
    this.watcher.pressed(n)
    this.journey.watcher.pressed(n)
  }

  /** A frame of the simulated board (docs/mission-packs.md, `pixel`). */
  frame(snapshot) {
    this.watcher.frame(snapshot)
    this.journey.watcher.frame(snapshot)
  }

  /** Something the student did that a goal can ask for (docs/mission-packs.md, `event`). */
  event(name, detail) {
    this.watcher.event(name, detail)
    this.journey.watcher.event(name, detail)
  }

  /** Tell the class which paid mission is on show, if one is (a locked one is not yet). */
  seat() {
    const pack = this.isOpen ? this.tutorial.pack : null
    const place = pack ? this.tutorial.place : null
    const mission = place ? pack.missions[place.mission] : null
    const paid = mission?.paid && !mission.locked
    this.paid?.on?.(paid ? pack.id : null, paid ? mission.id : null)
  }

  /** Watch the objective on show, if one is, starting from the goals met before. */
  async _watch() {
    const pack = this.tutorial.pack
    const objective = this.isOpen && this.tutorial.objective
    this.watcher.stop()
    this.watching = null
    this.onTrek(objective?.trek ?? null)
    // The mission's palette while any of its steps is open (its introduction and finish too).
    const place = this.isOpen && pack ? this.tutorial.place : null
    const mission = place ? pack.missions[place.mission] : null
    this.onPalette(mission ? missionPalette(pack, mission, objective || null) : null)
    this.seat()
    if (this.journey.running && this.journey.item !== objective) this.journey.stop()
    if (objective?.type === 'journey') {
      this.tutorial.journeyProgress = await this.library.goals(pack.id, objective.id)
      if (this.tutorial.objective === objective) this.tutorial.refresh()
      return
    }
    if (!objective) return
    const before = await this.library.goals(pack.id, objective.id)
    if (this.tutorial.objective !== objective) return
    this.tutorial.setDone(before)
    this.watching = { pack, objective, done: before }
    this.watcher.start(objective.goals, before, { remote: (body) => this._judge(pack, { ...body, item: objective.id }) })
    this._hud()
  }

  /** Send the class a paid item's check, in the mission that holds it. */
  _judge(pack, body) {
    const mission = pack.missions.find((m) => m.paid && m.flow.some((s) => s.id === body.item || s.chapters?.some((c) => c.steps.some((st) => st.id === body.item))))
    return !!mission && !!this.paid?.judge(pack.id, mission.id, body)
  }

  /**
   * The class could not judge a check just now (too many, or the service
   * failing): it waits and is tried again, so the goal or answer stays
   * waiting, never judged wrong. The student is told once, calmly, until a
   * check gets through.
   */
  checkDelayed() {
    if (this._checkDelayNoted) return
    this._checkDelayNoted = true
    toast({ kind: 'info', title: t('learn.checkBusy'), detail: t('learn.checkBusyDetail') })
  }

  /**
   * The class's answer to a paid goal's or question's check (classroom.js
   * 'judged': { pack, mission, body, answer }). A goal met stays met, kept
   * here as the class judged it; the class records it for the teacher.
   */
  async judged({ pack: packId, body, answer, refused }) {
    if (answer) this._checkDelayNoted = false
    // An answer the class would not judge: the student may pick it again.
    if (refused && Array.isArray(body?.answers)) {
      if (this.journey.running && this.journey.pack?.id === packId) return this.journey.unpick(body.item, body.answers)
      if (this.tutorial.pack?.id === packId) this.tutorial.unpick(body.item, body.answers)
      return
    }
    if (!answer || typeof answer.item !== 'string') return
    const pack = this.tutorial.pack?.id === packId ? this.tutorial.pack : await this.library.get(packId).catch(() => null)
    if (!pack) return
    if (Array.isArray(answer.right)) {
      if (this.journey.running && this.journey.pack?.id === packId) return this.journey.judged(answer, body?.answers)
      if (this.tutorial.pack?.id === packId) this.tutorial.judged(answer.item, body?.answers, answer.right, answer.done)
      return
    }
    if (!Array.isArray(answer.met)) return
    const w = this.watching
    if (w?.pack.id === packId && w.objective.id === answer.item) return this.watcher.judged(answer.met)
    if (this.journey.running && this.journey.pack?.id === packId && this.journey.steps?.some((s) => s.id === answer.item)) return this.journey.judged(answer)
    // Not on screen: kept, so the goal shows met when the student comes back to it.
    const item = pack.missions.flatMap((m) => m.flow).find((s) => s.id === answer.item)
    if (item?.type !== 'objective') return
    const before = await this.library.goals(packId, item.id)
    const goals = item.goals.map((_, i) => !!before[i] || answer.met[i] === true)
    await this.library.setGoals(packId, item.id, goals, { quiet: true })
  }

  /**
   * A class pack's paid missions changed (one came): the pack on show takes
   * them in, where the student is. A journey being played is never cut off:
   * the pack is taken in once it stops (the tutorial's next place). The
   * objective being worked keeps what the student did since it opened.
   */
  async missionsCame(packId) {
    if (this.packId !== packId) return
    if (this.journey.running) {
      this._missionsWaiting = packId
      return
    }
    this._missionsWaiting = null
    const pack = await this.library.get(packId).catch(() => null)
    if (!pack || this.packId !== packId || this.journey.running) return
    const place = this.tutorial.place
    const was = place && this.tutorial.pack.missions[place.mission]
    this.tutorial.finished = await this.library.finished(pack)
    this.tutorial.show(pack, place)
    // The mission on show may be the one that came: its seat is kept from now.
    this.seat()
    // A guided mission the student was waiting for begins now it is here.
    if (this.guided && was?.locked && !pack.missions[place.mission]?.locked) return this._beginMission(place.mission)
    const w = this.watching
    const now = this.tutorial.objective
    if (w && now?.id === w.objective.id) {
      // The same objective, read again: the watcher goes on, with what it has seen.
      w.pack = pack
      w.objective = now
      this.tutorial.setDone(w.done)
      return
    }
    this._watch()
  }

  async _goalsMet(done) {
    const watching = this.watching
    if (!watching) return
    watching.done = done
    this._hud()
    await this.library.setGoals(watching.pack.id, watching.objective.id, done)
    const finished = await this.library.finished(watching.pack)
    if (this.tutorial.objective === watching.objective) this.tutorial.setDone(done, finished)
  }

  /** The packs kept in this browser. */
  packs() {
    return this.library.list()
  }

  /**
   * The packs that come with the app, from learn/packs/index.json:
   * [{ id, file, title, brief, board }], or [] when it cannot be read.
   */
  async builtins() {
    try {
      const res = await fetch(new URL('learn/packs/index.json', document.baseURI))
      const list = res.ok ? await res.json() : []
      return Array.isArray(list) ? list.filter((p) => p && typeof p.id === 'string' && typeof p.file === 'string' && !/[/\\]/.test(p.file)).map((p) => named(p)) : []
    } catch {
      return []
    }
  }

  /**
   * Open a pack that comes with the app: kept afresh from the site (an
   * update replaces the copy kept before; progress and a second file opened
   * for it stay), then opened where the student left it. Offline, the copy
   * kept before opens.
   */
  async openBuiltin(entry) {
    if (!packOpens(entry.id)) return comingSoon()
    try {
      const res = await fetch(new URL(`learn/packs/${entry.file}`, document.baseURI))
      if (!res.ok) throw new Error(`${res.status}`)
      await this.library.add(await res.text())
    } catch (err) {
      console.warn(`learn: ${entry.file}`, err)
      if (!(await this.library.get(entry.id).catch(() => null))) {
        toast({ kind: 'error', title: t('learn.unreachable', { title: entry.title }) })
        return
      }
    }
    await this.open(entry.id)
  }

  /** Reopen the pack that was open before the page loaded, if any, its drawer out or away as it was. */
  async restore() {
    const saved = this._saved()
    if (saved.id) await this.open(saved.id, { quiet: true, drawer: saved.drawer !== false })
    // A journey under way when the page went: its coach comes back at the step the student was on (a guided pack's already has).
    if (saved.id && saved.journey && !this.guided && this.tutorial.objective?.type === 'journey') this._startJourney(null)
  }

  /** Open a kept pack where the student left it, with the drawer out unless `drawer` is false. */
  async open(id, { quiet = false, drawer = true, now = false } = {}) {
    // A pack not open in this build opens nothing, however it was reached; one kept as open is forgotten.
    if (!packOpens(id)) {
      if (!quiet) comingSoon()
      if (this._saved().id === id) this._save({ id: null })
      return
    }
    const pack = await this.library.get(id).catch(() => null)
    if (!pack) {
      if (!quiet) toast({ kind: 'error', title: t('learn.gone') })
      this._save({ id: null })
      return
    }
    await loadMarkdown()
    // The libraries its code and blocks use (blocks/libraries.js), and the way
    // from Python to blocks (convert/load.js), before any of it becomes blocks.
    await Promise.all([loadLibraries(librariesIn(JSON.stringify(pack))), loadConverter()])
    this.tutorial.finished = await this.library.finished(pack)
    this.tutorial.tools = new Tools(pack.toolbox || [])
    this.tutorial.collected = new Set((await this.library.goals(pack.id, TOOLBOX)).filter((id) => typeof id === 'string'))
    this._toolsFor = new WeakMap()
    this.toolbox.close()
    const place = await this.library.place(id)
    this.journey.stop()
    this.guided = isGuided(pack)
    this.tutorial.show(pack, place)
    this._save({ id })
    this._setOpen(true)
    // A guided pack has no drawer: the mission controller and its coach lead, from where the student left off.
    if (this.guided) {
      this._setDrawer(false)
      return this._beginMission(place?.mission ?? null, { now })
    }
    this._setDrawer(drawer)
    this._watch()
  }

  /** A pack file the student picked, kept in this browser: the pack, or null (and why) when it is not one. */
  async keepFile(file) {
    if (!file) return null
    try {
      return await this.library.add(await file.text())
    } catch (err) {
      const problems = err instanceof PackError ? err.problems : [err.message]
      console.warn(`${file.name}: not a pack ${BRAND.name} can open\n${problems.join('\n')}`)
      toast({ kind: 'error', title: t('learn.badPack', { name: file.name }), detail: problems.slice(0, 3).join('\n') })
      return null
    }
  }

  /** The id of the pack open now, or null. */
  get packId() {
    return this.isOpen ? (this.tutorial.pack?.id ?? null) : null
  }

  /** Whether the student has been in a pack before (a place in it, or a goal met). */
  begun(id) {
    return this.library.begun(id).catch(() => false)
  }

  /** Start a pack over from its beginning: its progress forgotten, the student's files kept. */
  async startOver(id) {
    if (this.packId === id) this.close()
    await this.library.forget(id)
  }

  close() {
    this.toolbox.close()
    this.journey.stop()
    this._save({ journey: false })
    this._save({ id: null })
    this._setOpen(false)
    this.guided = false
    this._watch()
    this._hud()
  }

  /**
   * The goals HUD over the simulator: a journey's chapter and its steps, or
   * an objective and its goals, while one is being worked; else nothing.
   */
  _hud() {
    const j = this.journey
    const mode = this.tutorial.mode
    const plain = (md) => {
      const div = document.createElement('div')
      div.innerHTML = this.tutorial.mdFor(md, mode)
      return div.textContent.trim()
    }
    if (j.running && !j.paused && j.steps?.length) {
      const c = j.chapter
      const here = j.steps[j.index]
      const goals = j.steps
        .filter((s) => s.chapter === c && !s.ask)
        .map((s) => {
          // A step's goal: its `goal`, or the first sentence of its words.
          const text = s.goal ? plain(s.goal) : plain(s.say).split(/(?<=[.!?])\s/)[0]
          return { text, html: esc(text), done: j.done.has(s.id), here: s === here }
        })
      return this.hud.show({ n: c + 1, title: j.item.chapters[c].title, goals })
    }
    const w = this.watching
    if (!this.isOpen || !w || w.objective !== this.tutorial.objective) return this.hud.show(null)
    const flow = this.tutorial.pack.missions[this.tutorial.place.mission].flow
    const n = flow.slice(0, this.tutorial.place.step + 1).filter((i) => i.type !== 'quiz').length
    this.hud.show({
      n,
      title: w.objective.title,
      goals: w.objective.goals.map((g, i) => ({ text: plain(g.md), html: this.tutorial.mdFor(g.md, mode), done: !!w.done?.[i] })),
    })
  }

  /** The simulator came on show, or gave way to a board on USB: the goals, and a step only the simulator can meet, follow. */
  sideChanged() {
    this.hud.refresh()
    this.journey.boardChanged()
  }

  /** 'blocks' or 'python': the tutorial shows that mode's text. A change is the `switched` event. */
  setMode(mode) {
    if (this.tutorial.mode !== mode) this.event('switched')
    this.tutorial.setMode(mode)
    this.journey.setMode(mode)
    this.toolbox.refresh()
    this._hud()
  }

  get isOpen() {
    return !this.pane.hidden
  }

  /** The rail's width, in pixels, while a pack is open: the drawer lies over the side and takes none. */
  get width() {
    return this.isOpen ? this.railEl.getBoundingClientRect().width : 0
  }

  _setOpen(open) {
    this.pane.hidden = !open
    this.railEl.hidden = !open
    this.workarea.dataset.learn = open ? 'open' : 'closed'
    this.workarea.dataset.guided = String(open && this.guided)
    if (!open) delete this.workarea.dataset.drawer
    this.onResize()
    // A guided pack has no drawer to close: the Learn button is the way out.
    this.onOpen(open && this.guided)
  }

  _saved() {
    try {
      return JSON.parse(localStorage.getItem(OPEN)) || {}
    } catch {
      return {}
    }
  }

  _save(change) {
    try {
      localStorage.setItem(OPEN, JSON.stringify({ ...this._saved(), ...change }))
    } catch {
      // Private browsing without storage: the pane just does not come back after a reload.
    }
  }
}

/** Said when a pack not open in this build is picked (open-packs.js). */
export function comingSoon() {
  toast({ kind: 'info', title: t('learn.comingSoon'), detail: t('learn.comingSoonDetail') })
}
