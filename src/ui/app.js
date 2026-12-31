/** Wires the workspace, the board and the chrome around them together. */
import { State, createDevice, deviceKindFromUrl } from '../device/device-target.js'
// Each import registers a kind of device. Add a simulator the same way.
import '../device/device-manager.js'
import '../device/loopback-device.js'
import { SUPPORTED_TARGETS, getTarget } from '../device/targets.js'
import { FLAVORS, flavorEvents, genericFlavor, setGenericFlavor } from '../device/flavor.js'
import * as Blockly from 'blockly/core'
import { BlockWorkspace, STARTER_PROJECTS, fileNameFor } from '../workspace/workspace.js'
import { generatePython, generateWithLines, savedBlocks, devicesUsed, boardOfPython } from '../blocks/index.js'
import { loading, typedOf, settle } from '../blocks/typed.js'
import { TerminalPanel } from './terminal.js'
import { DataPanel } from './data-panel.js'
import { toast, showModal, choose, notice } from './notify.js'
import { fliesWithNoBeep } from './take-off.js'
import { examplesFor, exampleProject, EXAMPLE_DEVICES } from '../examples/index.js'
import { t, tHtml, listOf, LANGUAGES, SOON_LANGUAGES, language, languageName, setLanguage } from '../i18n/index.js'
import { DeviceSwitch } from '../sim/device-switch.js'
import { SimDevice } from '../sim/sim-device.js'   // registers the 'sim' kind
import { SimPanel } from '../sim/sim-panel.js'
import { LazyPythonEditor } from '../editor/lazy-editor.js'
import { SnippetPalette } from '../editor/palette.js'
import { pythonToBlocks, loadConverter, converterLoaded, converterLoads } from '../convert/load.js'
import { createFileStores } from '../files/store.js'
import { companionsOf, CopiedFiles, copyable, importsOf, isPython } from '../files/companions.js'
import { programFiles } from '../files/program-files.js'
import { pdfDialog } from './pdf-dialog.js'
import { setModules } from '../blocks/modules.js'
import { copyName, earlierCopies, isLibrary, libraryName, boardNameProblem } from '../files/board-files.js'
import { createMyBlocksStore } from '../my-blocks/store.js'
import { installMyBlocks } from '../my-blocks/blocks.js'
import { FilesPanel } from './files-panel.js'
import { BoardSection } from './board-section.js'
import { isShared } from '../share/link.js'
import { Learn, DEMO_PACK, DEMO_BOARD, comingSoon } from '../learn/learn.js'
import { packOpens } from '../learn/open-packs.js'
import { fileOf } from '../learn/journey/journey.js'
import { installCodeTrek } from '../learn/trek-blocks.js'
import { PaletteChoice, installLibraries } from '../workspace/libraries.js'
import { librariesIn, loadLibraries, loadedLibrary, libraryOf } from '../blocks/libraries.js'
import { trekSnippets } from '../learn/trek.js'
import { installPaletteSize } from './palette-size.js'
import { HelpDrawer } from './help-drawer.js'
import { installValuePrompt } from './value-prompt.js'
import { esc } from '../learn/esc.js'
import { copyIntoFolder, projectAround } from './into-folder.js'
import { BANNER, HEADER_COMMENT } from '../blocks/generate.js'
import { CLASSROOM_URL } from '../classroom/config.js'
import { updaterOffered, canUpdate, firmwareList, newerFor, openUpdater } from '../updater/dialog.js'

const SEEN_WELCOME = 'opencodebot.welcomed.v1' // been here before: Welcome back
const GUIDE_LEFT = 'opencodebot.guideLeft.v1' // { 'store:path': the program the demo last left in that file }
const WELCOME = 'opencodebot.welcome.v1' // 'off': no welcome (tests, kiosks)
const DEMO_ASKED = 'opencodebot.demoAsked' // this tab chose Try a Demo! and the demo has not opened yet (a reload on the way keeps the choice)
const DEMO_ASKED_MS = 120_000
// Stepping blocks: lines with no block run on, at most this many in a row (_showLine).
const RUN_ON = 50
const PICKED_DEVICE = 'opencodebot.device.v1'
const TERMINAL_PANEL = 'opencodebot.terminalPanel.v1'
const DATA_SPLIT = 'opencodebot.dataSplit.v1' // 'on': the terminal and the data side by side, when there is room
const OPEN_FILE = 'opencodebot.openFile.v1'
const LAYOUTS = 'opencodebot.layouts.v1'
const FROM_LINKS = 'opencodebot.fromLinks.v1'
/** The panels as the student left them: { sim: was the simulator on, sideW / sideH: the side's width, or height on a narrow screen }. */
const PANELS = 'opencodebot.panels.v1'
/**
 * A student's first file. main.py is only the board's name for the program
 * Run sends; on the page a program is always a file of the student's own.
 * Files made before (main.py included) keep their names.
 */
const FIRST_FILE = 'my_program.py'
const TAB_LOCK = 'opencodebot.editing'
/** How many of a board's examples, easiest first, Learn shows as quick starts. */
const QUICK_STARTS = 2
/** This build: package.json's version and the commit, filled in by vite.config.js. */
const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev'
const APP_BUILD = typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'dev'

/** A path's last part: its file name. */
const baseName = (path) => path.split('/').pop()
const escHtml = (text) => String(text).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
const escAttr = (text) => escHtml(text).replace(/"/g, '&quot;')
/** A text file is shown up to this many characters (a long log's start). */
const VIEW_MAX = 100_000
/** A picture file's type, by its ending, for the browser to draw it. */
const pictureType = (name) => {
  const end = name.slice(name.lastIndexOf('.') + 1).toLowerCase()
  return end === 'jpg' ? 'image/jpeg' : `image/${end}`
}
/**
 * Are two programs the same, but for the header blocks write at a program's
 * top (the banner, the device), blank lines and spaces at line ends? Anything
 * else, a student's comment or note included, makes them different: a
 * program judged the same is replaced without being kept.
 */
const sameProgram = (a, b) => {
  const generated = (l) => l === BANNER || l.startsWith('# Device: ')
  const plain = (py) => py.split('\n').map((l) => l.trimEnd()).filter((l) => l && !generated(l)).join('\n')
  return plain(a) === plain(b)
}

/** Whether two programs are the same text, under whatever header the blocks wrote (a banner, a board's name in either language). */
const sameUnderHeader = (a, b) => {
  const under = (py) => py.replace(/\r\n/g, '\n').replace(/^(# (Made with|Device: )[^\n]*\n+)+/, '').trimEnd()
  return a === b || under(a) === under(b)
}

const $ = (id) => document.getElementById(id)

export class App {
  constructor() {
    // The kind the page was opened with (?device=) is the board; the simulator
    // sits beside it. ?device=sim opens in the simulator.
    const kind = deviceKindFromUrl()
    this.device = new DeviceSwitch(createDevice(kind === 'sim' ? 'serial' : kind), createDevice('sim'))
    // A program always has somewhere to run: the simulator, or a device on
    // USB. The tests' loopback board is the exception, so a test starts from
    // nothing connected and connects when it means to.
    this.alwaysOn = kind !== 'loopback'
    // The program's other .py files, as copied to the board before a run (_copyCompanions).
    this.copiedFiles = new CopiedFiles()
    this.simPanel = new SimPanel($('sim-host'), this.device.sim)
    this.pickedTarget = localStorage.getItem(PICKED_DEVICE) || null

    installValuePrompt()
    // The libraries both palettes show beyond the default, and their open "more" drawers.
    this.paletteChoice = new PaletteChoice()
    this.workspace = new BlockWorkspace($('blockly-root'), this.pickedTarget, { palette: (board) => this.paletteChoice.paletteFor(board) })
    installLibraries(this.workspace, this.paletteChoice)
    // The student's own saved Python blocks, in this browser, for every project.
    this.myBlocks = createMyBlocksStore()
    installMyBlocks(this.workspace.workspace, this.myBlocks, {
      saved: () => toast({ kind: 'info', title: t('myBlocks.saved'), detail: t('myBlocks.savedDetail') }),
    })
    this.terminal = new TerminalPanel($('terminal-host'), (data) => this.device.sendRaw(data))
    // Mission packs: the rail at the right of the work area, and the tutorial's drawer.
    this.learn = new Learn({
      pane: $('learn-pane'),
      rail: $('learn-rail'),
      workarea: document.querySelector('.workarea'),
      onResize: () => {
        // A pack's drawer lies over the side: a hidden side comes back with it.
        if (this.learn?.isOpen && this.sideOpen === false) this._setSideOpen(true)
        this._refitSide?.()
      },
      device: this.device,
      program: () => this._currentPython(),
      connectedProgram: () => this._connectedPython(),
      onTrek: (trek) => this._showTrek(trek),
      onPalette: (palette) => this.paletteChoice.setMission(palette, this.workspace.targetId),
      blocksFromPython: (python, board) => pythonToBlocks(python, board),
      toPython: () => this.workspace.mode === 'text' || this._toText(),
      blocks: this.workspace,
      simView: () => this.device.sim.view ?? null,
      // The Python view on show: the coach points into its editor and palette.
      pythonView: () => (this.view === 'python' ? { editor: this.pythonEditor, palette: this.palette } : null),
      useFile: (where) => this._missionFile(where),
      switchMode: (mode) => ((mode === 'python') !== (this.workspace.mode === 'text') ? this._toggleView() : null),
      prepare: (how) => this._prepareRun(how),
      stage: (step, how) => this._stage(step, how),
      startSim: (mission) => {
        const sim = this.device.sim
        // an SD card in a CodeAIR's slot, unless the mission has none in it
        // (`sim.sd`: false), with the files the mission puts on it
        sim.insertSd(mission?.sd !== false, mission?.sdFiles)
        // the board's files, if shown, read again: the card may have gone in or come out
        if (this.boardSection?.open) this.boardSection.refresh()
        if (!mission) return
        const { room, course, camera } = mission
        if (room) sim.setRoom(room)
        // a mission's course makes the room the mission's; one with none gives the student theirs back
        if (course !== undefined) sim.setCourse(course)
        else sim.ownRoom()
        if (camera) this._simCamera(camera)
      },
      simCamera: (camera) => this._simCamera(camera),
      onDemoDone: () => this._pointToLearn({ demoDone: true }),
      openStore: () => this._kindBeside(this.openFile),
      onOpen: (open) => {
        this._showLearnOpen(open)
        // the pack closed: the student's own props back in the room, and an SD card in the slot
        if (this.learn?.pane.hidden) {
          this.device.sim?.ownRoom?.()
          this.device.sim?.insertSd?.(true)
        }
      },
      simStage: () => ($('panel-sim').hidden ? null : document.querySelector('#sim-host .sim-stage')),
      goalsDock: () => $('goals-dock'),
      boardInstead: (board) => {
        const { isConnected, simulating, targetId } = this.device
        return isConnected && !simulating && SimDevice.canSimulate(board) ? getTarget(targetId)?.name || t('device.generic') : null
      },
      // The step says the board disconnects, and the student pressed its button: asked again only while a program runs or is being sent.
      useSim: async (board) => {
        await this._useSim({ agreed: this.device.state === State.READY })
        // The mission's board, where another one was on USB.
        if (this.device.simulating && this.device.targetId !== board) await this._pickTarget(board)
        return this.device.simulating && this.device.targetId === board
      },
    })
    // A class, where this build has a class service to join (classroom/config.js): loaded only then.
    this.classroom = null
    this._classReady = CLASSROOM_URL ? this._bindClassroom().catch((err) => console.warn('classroom', err)) : Promise.resolve()
    // What the demo leaves in its file, so the next demo replaces it without asking when the student has not changed it since.
    this.learn.journey.addEventListener('progress', () => this._keepGuideLeft())
    // A program held paused (stepping) belongs to the chapter it was run in: a new chapter starts with
    // Run to hand, not Resume, Step and Stop over a program that is no longer the one on show. Its
    // stop is not a run of the new chapter's: it meets no step there.
    this.learn.journey.addEventListener('chapter', () => {
      if (!this.device.simulating || !this.device.sim.paused) return
      this.learn.journey.watcher.forgetRun()
      this._stop()
    })
    // The open objective's CodeTrek, in the block palette (and the Python one, below).
    this.trek = null
    this.codeTrek = installCodeTrek(this.workspace, { used: () => this.learn.event('trek-used') })
    $('pack-input').addEventListener('change', (e) => {
      this._packFile(e.target.files?.[0])
      e.target.value = ''
    })

    this._bindDevice()
    this._bindFlavor()
    this._bindChrome()
    // A paused program's line, on its block and in the Python view.
    this.device.sim.addEventListener('line', (e) => this._showLine(e.detail.line))
    // A click on a part of the simulated board, for a mission's `pick` goal.
    this.device.sim.addEventListener('pick', (e) => this.learn.pick(e.detail))
    // A press of one of its buttons while the program runs, for a mission's `runs` check with `pressed`.
    this.device.sim.addEventListener('button', (e) => this.learn.pressed(e.detail))
    // What it shows (its NeoPixels' colors), for a mission's `pixel` check.
    this.device.sim.addEventListener('frame', (e) => this.learn.frame(e.detail))
    // Turning the simulator's camera, and opening a palette category: a journey's `orbit` and `palette` events.
    this.device.sim.addEventListener('orbit', () => this.learn.event('orbit'))
    // One of the simulator's own tools shown (CodeX's rotate, light and buttons, its screen alone): the `sim-tool` event.
    $('sim-host').addEventListener('sim-tool', (e) => this.learn.event('sim-tool', e.detail))
    // Making a variable (Create variable, or renaming one): a journey's `variable` event, named for it.
    // Its own step, since a variable no block sets yet writes no Python for a check to see.
    this.workspace.workspace.addChangeListener((e) => {
      if (e.type === Blockly.Events.VAR_CREATE) this.learn.event('variable', e.varName)
      else if (e.type === Blockly.Events.VAR_RENAME) this.learn.event('variable', e.newName)
    })
    this.workspace.workspace.addChangeListener((e) => {
      if (e.type !== Blockly.Events.TOOLBOX_ITEM_SELECT || !e.newItem) return
      // The event names the category by its words; a journey names it by its id (`lights`).
      const item = this.workspace.workspace.getToolbox()?.getToolboxItems().find((i) => i.getName?.() === e.newItem)
      this.learn.event('palette', item?.getId() ?? e.newItem)
    })
    this._bindWorkspace()
    this._bindTextMode()
    // Both palettes small or full, for small screens.
    installPaletteSize({ root: document.querySelector('.editor-main'), button: $('btn-palette-size'), onChange: () => this.workspace.resize() })

    // A saved program this version cannot open: kept, nothing written from this page, and the student told what to do.
    this.workspace.addEventListener('unopened', (e) => this._showUnopened(e.detail))
    this.workspace.addEventListener('notkept', ({ detail: { why, name } }) => toast({ kind: 'info', title: t('edit.undoneTitle'), detail: t(why === 'name' ? 'edit.undoneName' : 'edit.undoneProgram', { name }) }))
    this.workspace.addEventListener('toomuch', () => toast({ kind: 'info', title: t('text.tooMuchTitle'), detail: t('text.tooMuchDetail') }))
    this.workspace.addEventListener('notrenamed', ({ detail: { why, ...names } }) => toast({ kind: 'info', title: t('rename.keptTitle', names), detail: t(`rename.${why}Detail`, names) }))
    this.workspace.addEventListener('startover', () => {
      $('save-unopened').hidden = true
      this._refreshLock()
      if (!this.openFile) this._startFile()
      this.workspace.save()
    })
    // (A file open: a kept copy is never brought back over it, workspace restore.)
    const fileOpen = hasOpenFile()
    const restored = this.workspace.restore({ fileOpen })
    // Nothing saved, but a file open: the program is the file's, never the starter over it.
    const fromFile = !restored && fileOpen && !this.workspace.unopened
    const starter = () => this.pickedTarget && this.workspace.loadProject(STARTER_PROJECTS[this.pickedTarget] || { blocks: {} })
    if (!restored && !fromFile) starter()
    // After the restore: bringing back the saved project does not close the open file.
    this._bindFiles()
    if (fromFile) this._fileStarted = this._openFromFile(starter)
    else if (restored) {
      this._fileStarted = Promise.all([this._fileStarted, this._fromEarlier()])
    }
    // (Its own program found: from here on, what changes is the student's.)
    Promise.resolve(this._fileStarted).catch(() => {}).then(() => { this._started = true })
    this._secureUnopened()
    this._showMode()

    this._greet()
    this._renderDevicePicker()
    this._renderLanguages()
    this._refreshDeviceChip()
    this._checkBrowser()
    // A shared project's link, if the page was opened with one, is asked about in place of the
    // welcome. Else the welcome first; then the demo, or the mission pack the student was in, if any.
    this._openShared()
      .then(async (opened) => {
        if (opened) return
        const demo = await this._welcome()
        // A class pack reopens with its student's progress, not the computer's.
        await this._classReady
        if (!demo) {
          await this.learn.restore()
          const learning = this.learn.isOpen || $('learn-drawer').dataset.open === 'true'
          if (this._welcomedFirst && !learning && !this.classroom?.joined) this._pointToLearn()
          return
        }
        await this.learn.openDemo()
        try {
          sessionStorage.removeItem(DEMO_ASKED)
        } catch {
          // nothing was kept
        }
      })
      .catch((err) => console.warn('learn', err))
      // With the welcome answered, and the demo or the mission begun: nothing on USB means the simulator.
      .then(() => this._ensureConnection())

    // A link opened in a tab that is here already only changes the address.
    window.addEventListener('hashchange', () => this._openShared())

    // A board that is already plugged in and paired can just come back.
    this._autoConnecting = this.device.autoConnect().catch(() => false)
    // The simulator comes back if it was on when the page went (a board plugged in takes over, as ever).
    if (kind === 'sim' || (this.alwaysOn && panels().sim)) this._useSim({ show: kind === 'sim', quiet: true })
  }

  /** Nothing connected (a board on USB unplugged, or none paired): the simulator takes over. */
  async _ensureConnection() {
    if (!this.alwaysOn) return
    await this._autoConnecting
    if (this.device.isConnected || this._simStarting) return
    await this._useSim({ show: false, quiet: true })
  }

  /** The CodeTrek of the objective on show (null for none), in both palettes. */
  _showTrek(trek) {
    this.trek = trek
    this.codeTrek.set(trek)
    this.palette?.refresh()
  }

  _greet() {
    this.terminal.show(`\x1b[32m${t('term.greeting')}\x1b[0m\r\n\x1b[90m${t('term.greetingHint')}\x1b[0m\r\n`)
  }

  // ------------------------------------------------------------- device

  _bindDevice() {
    const device = this.device

    device.addEventListener('data', (e) => this.terminal.write(e.detail))
    this._bindData()

    device.addEventListener('state', (e) => {
      const { state, message, neverRan } = e.detail
      this._setStatus(state, message)
      // (A Step whose program never started has not landed.)
      if (neverRan) this._stepPending = false
      // A board on USB that goes (unplugged, or no longer answering): the simulator takes over.
      if (this.device.active === this.device.board) {
        const was = this._usbOn
        this._usbOn = state !== State.OFFLINE
        if (was && !this._usbOn && !this._leavingSim) this._ensureConnection()
      }
      // A Step that ran the program to its end has landed too; the next Step only says so (below).
      if (state === State.READY && this._stepPending) this._steppedToEnd = true
      if (state !== State.RUNNING) this._stepLanded()
      // The run is over once the board is ready again: an error after that (a
      // line typed at the prompt, the board's own main.py) is not its error.
      // A moment's grace, for a board whose traceback comes after its prompt.
      clearTimeout(this._ranEnds)
      if (state === State.READY && this._ran?.live) this._ranEnds = setTimeout(() => this._ran && (this._ran.live = false), 1000)
      keepPanels({ sim: this.device.simulating })
      this._refreshButtons()
      this._refreshDeviceChip()
      this._refreshSide()
    })

    device.addEventListener('device', (e) => {
      // Another board, or a new simulator: what was copied before may not be there.
      this.copiedFiles = new CopiedFiles()
      // Nor is a program stepped to its end there: Step starts one.
      this._steppedToEnd = false
      const { targetId, target, firmware } = e.detail
      const run = this._readying
      if (run && (run.kind !== this.device.kind || (run.targetId && run.targetId !== targetId))) this._readying = null
      if (targetId && target?.supported) {
        this._adoptConnectedTarget(targetId)
        if (firmware) {
          this.terminal.say(t('term.connected', { device: target.name, version: firmware.version, date: firmware.date }))
        }
      }
      this._refreshDeviceChip()
      this._refreshButtons()
    })

    device.addEventListener('notice', (e) => toast(e.detail))

    device.addEventListener('program-error', (e) => {
      const { name, message, line } = e.detail
      toast({
        kind: 'error',
        title: friendlyErrorTitle(name),
        detail: [message, line ? t('error.atLine', { line }) : ''].filter(Boolean).join(' '),
      })
      this._setStatus('error', t('status.programError', { name, message }))
      this._showError(line)
    })

    device.addEventListener('progress', (e) => {
      const pct = Math.round(e.detail * 100)
      this._setStatus(State.LOADING, t('status.sendingPct', { pct }))
    })
  }

  /**
   * The MicroPython / CircuitPython board's flavor changed (its banner said, or
   * the student chose in the device menu): its Pins blocks, both palettes and
   * its name in the chip follow.
   */
  _bindFlavor() {
    flavorEvents.addEventListener('change', (e) => {
      if (this.workspace.targetId !== 'generic') return
      this.workspace.refreshToolbox()
      this.palette?.refresh()
      this._renderDevicePicker()
      this._refreshDeviceChip()
      if (e.detail.from === 'board') {
        const name = getTarget('generic').name
        toast({ kind: 'info', title: t('flavor.followTitle', { flavor: name }), detail: t('flavor.followDetail', { flavor: name }) })
      }
    })
  }

  /** When a real board shows up, follow it — that is what the student has. */
  _adoptConnectedTarget(targetId) {
    if (this.workspace.targetId === targetId) return
    const used = devicesUsed(this.workspace.workspace)
    const conflicting = [...used].filter((id) => id !== targetId)
    this.workspace.setTarget(targetId)
    this.pickedTarget = targetId
    localStorage.setItem(PICKED_DEVICE, targetId)
    this._renderDevicePicker()

    const device = getTarget(targetId)?.name
    if (conflicting.length) {
      toast({
        kind: 'warn',
        title: t('switched.title', { device }),
        detail: t('switched.detail', { names: deviceNames(conflicting) }),
      })
    } else if (this.workspace.isEmpty) {
      this.workspace.loadProject(STARTER_PROJECTS[targetId] || { blocks: {} })
      toast({ kind: 'info', title: t('adopted.readyTitle', { device }), detail: t('adopted.readyDetail') })
    } else {
      toast({ kind: 'info', title: t('adopted.connectedTitle', { device }), detail: t('adopted.connectedDetail') })
    }
    // A program is judged for the board it is on: one opened under another board is judged now.
    this._beforeRun(this._judgeOpen())
  }

  /** Work a Run waits for, never long: an old starter giving way to today's, a take off with no beep being told. Resolves as `work` does. */
  _beforeRun(work) {
    this._opening = Promise.allSettled([this._opening, work])
    return work
  }

  /**
   * Run programs in the simulator (already there, nothing changes). Starting
   * it brings a hidden side back, since it is what the student came to see;
   * `show: false` leaves the side as it is and `quiet` says nothing of a board
   * that cannot be simulated, for the simulator coming back by itself (after
   * a reload, a board switch, or a board on USB unplugged). `agreed`: the
   * student has said already that a board on USB may give way.
   */
  _useSim({ show = true, quiet = false, agreed = false } = {}) {
    if (this.device.simulating) {
      if (show && this.sideOpen === false) this._setSideOpen(true)
      return Promise.resolve()
    }
    this._simStarting ??= this._startSim({ show, quiet, agreed }).finally(() => {
      this._simStarting = null
      this._refreshConnButton()
    })
    return this._simStarting
  }

  async _startSim({ show, quiet, agreed }) {
    if (show && this.sideOpen === false) this._setSideOpen(true)
    const target = this.pickedTarget || this.workspace.targetId || 'codebot'
    if (!SimDevice.canSimulate(target)) {
      if (quiet) return
      const [title, detail] = SimDevice.whyNot(target)
      toast({ kind: 'warn', title, detail })
      return
    }
    // A board on USB gives way to the simulator, once the student agrees.
    if (this.device.isConnected && !quiet && !agreed && !(await this._confirmLeave(t('leave.toSim')))) return
    this._roomForSim()
    await this.device.simulate(target)
  }

  /** Ask before leaving the board in use (on USB or in the simulator) for the other kind; its program stops. */
  _confirmLeave(confirmText) {
    const sim = this.device.simulating
    const device = getTarget(this.device.targetId)?.name || ''
    return showModal({
      title: t(sim ? 'leave.simTitle' : 'leave.boardTitle', { device }),
      bodyHtml: t(this.device.state === State.RUNNING ? 'leave.runningBodyHtml' : 'leave.bodyHtml', { device }),
      confirmText,
      cancelText: t(sim ? 'leave.keepSim' : 'leave.keepBoard', { device }),
    })
  }

  /**
   * The connection button names where programs run: Simulation (also while
   * the simulator is on its way, so the page never says it is unconnected),
   * or USB, with a dot for whether the device answers. Its menu checks the same.
   */
  _refreshConnButton() {
    const connected = this.device.isConnected
    const onSim = this.device.active === this.device.sim
    const sim = onSim || (!connected && this.alwaysOn && SimDevice.canSimulate(this.pickedTarget || this.workspace.targetId || 'codebot'))
    const b = $('btn-conn')
    b.dataset.mode = sim ? 'sim' : 'usb'
    b.dataset.connected = String(connected)
    $('conn-label').textContent = t(sim ? 'conn.sim' : 'conn.usb')
    b.querySelector('.sim-icon').hidden = !sim
    b.querySelector('.usb-icon').hidden = sim
    b.title = !sim && !connected ? t('conn.usbOff') : t('conn.title')
    $('btn-sim').setAttribute('aria-checked', String(sim))
    $('btn-connect').setAttribute('aria-checked', String(!sim && connected))
    this._refreshUpdateItem()
  }

  /**
   * The connection menu's "Update my CodeX": on a build that offers the updater, in a browser
   * that can update, for a board it has firmware for. Its second line says when the connected
   * board's firmware is older than that.
   */
  async _refreshUpdateItem() {
    const item = $('btn-update')
    const id = this.workspace.targetId || this.pickedTarget
    if (!updaterOffered() || !canUpdate()) return (item.hidden = true)
    const entry = (await firmwareList())[id]
    if (id !== (this.workspace.targetId || this.pickedTarget)) return // the board changed meanwhile; its own refresh follows
    item.hidden = !entry
    if (!entry) return
    const board = getTarget(id)?.name ?? id
    $('update-title').textContent = t('conn.update', { board })
    const real = this.device.isConnected && !this.device.simulating && this.device.targetId === id
    $('update-sub').textContent = real && (await newerFor(id, this.device.firmware)) ? t('conn.updateNewer') : t('conn.updateSub')
  }

  /** Open the firmware updater for the chosen board; once one is updated, connect to it again as usual. */
  async _updateFirmware() {
    const id = this.workspace.targetId || this.pickedTarget
    const real = this.device.isConnected && !this.device.simulating && this.device.targetId === id
    const updated = await openUpdater({ boardId: id, firmware: real ? this.device.firmware : null, link: this.device.board?.link ?? null })
    if (updated) this.device.autoConnect?.().catch(() => {})
  }

  /** Programs to a device on USB: the browser asks which; none chosen, the simulator stays. */
  async _useUsb() {
    if (this.device.isConnected && !this.device.simulating) {
      this.terminal.focus()
      return
    }
    // The simulator gives way to a board on USB, once the student agrees.
    if (this.device.simulating && !(await this._confirmLeave(t('leave.toBoard')))) return
    this._leavingSim = true
    let ok = false
    try {
      ok = await this.device.connect()
    } finally {
      this._leavingSim = false
    }
    this._refreshConnButton()
    if (ok) this.terminal.focus()
    else await this._ensureConnection()
  }

  /**
   * Run the program: one at a time. Getting it ready can take a while (a
   * simulator still starting, a class that is slow to give its files), and Run pressed again meanwhile
   * does nothing: the program would start, and a moment later start again.
   * Stop, Escape, and a board that goes or changes give up a Run still getting
   * ready. `stepFirst`: in the simulator, the program starts paused at its
   * first line (Step at rest).
   */
  async _run({ stepFirst = false } = {}) {
    if (this._readying) return
    this._steppedToEnd = false
    const mine = (this._readying = { long: false, kind: this.device.kind, targetId: this.device.targetId })
    this._refreshButtons()
    // Stop shows only once it takes a while: a second press of Run must not land on it.
    const long = setTimeout(() => ((mine.long = true), this._refreshButtons()), 1000)
    let program = null
    try {
      program = await this._readyRun(mine)
    } finally {
      clearTimeout(long)
      // (Stopped meanwhile, there may be a newer Run getting ready.)
      if (this._readying === mine) this._readying = null
      else program = null
      this._refreshButtons()
    }
    if (!program) return
    // A library is copied to the board, not run.
    if (program.library) return void (await this._copyLibrary())
    // `live` until the run is over (the 'state' listener): its error is shown where it is (_showError).
    // Its line endings as the editor has them, which marks a line only while it still holds this program.
    this._ran = { ...program, code: program.code.replace(/\r\n?/g, '\n'), importsEnd: importsEnd(program.code), live: true }
    // The last run's error (_showError) is lit no longer.
    this.workspace.workspace.highlightBlock?.(null)
    this.pythonEditor.showLine(null)
    this._runOn = 0
    // a new run clears a Step still pending; Step at rest's own run is one
    this._stepPending = stepFirst
    // The mission drawer gets out of the way of the simulator and the terminal; the rail brings it back.
    this.learn.collapse()
    // Run sends class work on: saved now, not after the usual pause.
    if (this.classroom && this.openFile?.store === 'class') this._save(false).then(() => this.classroom.flush())
    return this.device.run(program.code, stepFirst && this.device.simulating ? { stepFirst: true } : undefined)
  }

  /** What Run does before the program starts: { code, blockAt, text }, the files it imports on the board, or { library: true }; null if it is not to run. `mine`: which Run this is (`_readying`, until it is given up). */
  async _readyRun(mine) {
    // Not from a page that could not open the saved program: it would put another program on the board.
    if (this.workspace.unopened && !this._canWrite()) return null
    // Nor before a simulator still starting, or moving to another room, can take it: Stop and Escape reach the Run while it waits.
    // It runs the program as it is then, edits and all; another file opened meanwhile was not asked to run.
    await this._opening
    mine.file = this.openFile // (renamed meanwhile, it is still the one asked for: _renameEntry)
    if (this.device.simulating && !(await this.device.sim.whenUp())) return null
    if (mine.file && (mine.file.store !== this.openFile?.store || mine.file.path !== this.openFile.path)) return null
    // Nor an old starter still giving way to today's (_beforeRun).
    await this._opening
    await this.workspace.finish()
    // Nor before a take off is told of, if its files could not be read as it opened.
    this._warnUnread()
    await this._opening
    if (this._readying !== mine) return null
    // A run is to be watched: the side comes back if it was hidden.
    if (this.sideOpen === false) this._setSideOpen(true)
    // (A library is copied to the board, not run.)
    if (this._library) return { library: true }
    const textMode = this.workspace.mode === 'text'
    if (textMode ? !this.workspace.pythonText.trim() : this.workspace.isEmpty) {
      toast({
        kind: 'warn',
        title: t('run.emptyTitle'),
        detail: t(textMode ? 'run.emptyTextDetail' : 'run.emptyDetail'),
      })
      return null
    }
    const target = this.device.targetId
    const used = textMode ? new Set() : devicesUsed(this.workspace.workspace)
    const wrong = [...used].filter((id) => id !== target)
    if (target && wrong.length) {
      toast({
        kind: 'warn',
        title: t('run.wrongTitle'),
        detail: t('run.wrongDetail', { names: deviceNames(wrong), device: getTarget(target)?.name }),
      })
      return null
    }

    // A MicroPython / CircuitPython board says which it is before its program is written.
    if (!this.device.simulating) await this.device.board.identify?.()
    if (this._readying !== mine) return null
    // Typed Python runs as typed, with no blocks behind its lines (line n is
    // the editor's line n); the blocks' Python knows which block made each line.
    const { code, blockAt } = textMode
      ? { code: this.workspace.pythonText, blockAt: {} }
      : generateWithLines(this.workspace.workspace, this.workspace.targetId)
    return (await this._copyCompanions(code, mine)) ? { code, blockAt, text: textMode } : null
  }

  /**
   * The open program's companion files (files/companions.js) onto the board
   * or the simulator's drive, before it runs: the other .py files in its
   * folder that `code` imports, the ones changed since they were last copied
   * there. Says what it copied and what it would not. False if a copy failed
   * (the run waits), or the Run `mine` was given up meanwhile. Nothing else
   * copies files to a board.
   */
  async _copyCompanions(code, mine) {
    const givenUp = () => this._readying !== mine
    const f = this.openFile
    const store = f && this.stores[f.store]
    // With no board, Run itself says so.
    if (!store || !this.device.isConnected) return true
    // A MicroPython / CircuitPython board's files are the student's own (a
    // driver, a config.py), and a CircuitPython drive is read-only to code
    // anyway: nothing is copied there. Say so once, if there was anything to copy.
    if (this.device.targetId === 'generic') {
      if (!this._saidNoCopy) {
        const { files } = await companionsOf(store, f.path, code).catch(() => ({ files: [] }))
        if (files.length) {
          this._saidNoCopy = true
          toast({ kind: 'info', title: t('run.genericNoCopyTitle'), detail: t('run.genericNoCopyDetail', { files: files.map((x) => x.name).join(', ') }) })
        }
      }
      return true
    }
    let found
    try {
      found = await companionsOf(store, f.path, code)
    } catch (err) {
      if (givenUp()) return false
      // The folder cannot be read (a folder on the computer not allowed again yet): the
      // program runs, but say its other files were not copied.
      console.warn('companions', err)
      toast({ kind: 'warn', title: t('run.folderUnreadTitle'), detail: t('run.folderUnreadDetail') })
      return true
    }
    if (givenUp()) return false
    // One it imports could not be read, or may be in the class, which did not answer; or it may have changed there.
    if (found.missing || found.old) toast({ kind: 'warn', title: t('run.someUnreadTitle'), detail: t('run.someUnreadDetail') })
    if (found.refused.length) {
      toast({ kind: 'warn', title: t('run.notCopiedTitle'), detail: t('run.notCopiedDetail', { files: found.refused.join(', ') }) })
    }
    const board = `${this.device.kind}:${this.device.targetId}`
    const changed = this.copiedFiles.changed(board, found.files)
    for (const file of changed) {
      const written = await this.device.writeFile(file.name, file.text)
      if (givenUp()) return false
      if (!written) {
        toast({ kind: 'error', title: t('run.copyFailedTitle', { file: file.name }), detail: t('run.copyFailedDetail') })
        return false
      }
      this.copiedFiles.copied(board, [file])
    }
    if (changed.length) this.terminal.say(t('run.copied', { files: changed.map((x) => x.name).join(', ') }), { now: true })
    return true
  }

  // Mark the line a paused program is at (null: none): typed Python's line in
  // the editor, while it still holds the program that runs; else on its block.
  // A program from blocks is stepped by block: a line no block made (the
  // import, a forever loop's own line) runs on to the next, so a step stops
  // on a block, as the status line's "Paused at line" and the lit block
  // agree. Typed Python is stepped by line, but its opening imports run on
  // too: stepping an import shows nothing. A loop with no block in it (an empty forever) would run on without
  // end: after RUN_ON lines in a row it stays paused where it is.
  _showLine(line) {
    const ws = this.workspace.workspace
    const ran = this._ran
    const plumbing = ran && (ran.text ? line <= ran.importsEnd : !ran.blockAt[line] && ran.blockAt.some(Boolean))
    if (line && plumbing && (this._runOn ?? 0) < RUN_ON) {
      this._runOn = (this._runOn ?? 0) + 1
      this.device.sim.stepLine()
      return
    }
    if (line) this._runOn = 0
    const id = line && ran?.blockAt[line]
    ws.highlightBlock?.(id && ws.getBlockById(id) ? id : null)
    if (ran?.text) {
      const editor = this.pythonEditor
      editor.showLine(line && editor.value === ran.code ? line : null)
    }
    if (line) this._stepLanded()
  }

  /**
   * The program stopped with an error at `line` (the program's line that
   * ran, or null): the terminal opens on its traceback, and the line's block
   * lights, or in typed Python the line is marked, until the next run.
   */
  _showError(line) {
    if (!this.termOpen && !$('btn-term-toggle').hidden) this._setTermOpen(true)
    const ran = this._ran
    if (!ran?.live || !line) return
    ran.live = false
    // The Python on show is the program that ran: typed, or the blocks' own.
    if (this.pythonEditor.value === ran.code) this.pythonEditor.showLine(line, { select: false })
    const ws = this.workspace.workspace
    const id = !ran.text && ran.blockAt[line]
    if (id && ws.getBlockById(id)) ws.highlightBlock(id)
  }

  async _stop() {
    // a Step stopped before it landed is not met
    this._stepPending = false
    this._readying = null
    this._refreshButtons()
    await this.device.stop()
  }

  // Pause and Step are the simulator's: a real board cannot hold a program
  // still. Step runs the program on to its next line and pauses there; at
  // rest, it starts the program paused at its first line.
  _togglePause() {
    const sim = this.device.sim
    if (!this.device.simulating || this.device.state !== State.RUNNING) return
    if (sim.paused) sim.resume()
    else sim.pause()
  }

  // At rest, Step starts the program paused at its first line (Step at
  // rest). A journey's `stepped` is met once the step has landed (paused on
  // the next block or line, or the program over), not at the press: a step
  // that says "press Step, then look" is met with the change there to see.
  async _step() {
    if (!this.device.simulating || !this.device.isConnected) return
    if (this.device.state === State.RUNNING) {
      this._stepPending = true
      this.device.sim.stepLine()
    } else if (this.device.state === State.READY && this._steppedToEnd) {
      // The program a Step ran to its end: one Step more says it is over, not starts it again at
      // the top (Light Show's review: a student stepping along found the program back at its start).
      this._steppedToEnd = false
      this._setStatus(State.READY, t('status.stepAgain'))
    } else if (this.device.state === State.READY && !(await this._run({ stepFirst: true }))) {
      this._stepPending = false
    }
  }

  // A click on Run, Step or Resume hands the keyboard to the simulated board,
  // so its keys (CodeX's A and B) work at once, not on the button. Pressed
  // from the keyboard (a click with no detail) the focus stays on the button:
  // Enter again steps again, and a screen reader stays where it was.
  _boardFocus(e) {
    const view = this.device.simulating && this.device.sim.view
    if (!e.detail || !view) return
    view.focusEl.focus({ preventScroll: true })
    if (document.activeElement === view.focusEl) view.keysInUse(true)
  }

  _stepLanded() {
    if (!this._stepPending) return
    this._stepPending = false
    this.learn.event('stepped')
  }

  // ------------------------------------------------------------ chrome

  _bindChrome() {
    this.help = new HelpDrawer({ opener: $('btn-menu') })
    // While a mission pack is open, Learn is the way out of it.
    $('btn-learn').addEventListener('click', () => {
      if (this.learn.isOpen && this.learn.guided) return this.learn.close()
      if (!$('learn-drawer').hidden && $('learn-drawer').dataset.open === 'true') return this._setLearnDrawer(false)
      this._openLearn()
    })
    $('btn-learn-close').addEventListener('click', () => this._setLearnDrawer(false))
    $('learn-scrim').addEventListener('click', () => this._setLearnDrawer(false))
    $('learn-drawer-body').addEventListener('click', (e) => this._learnClick(e))
    // Escape puts Learn away, wherever the keyboard is (a dialog over it closes first).
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || $('learn-drawer').dataset.open !== 'true' || $('modal').open) return
      e.stopImmediatePropagation()
      this._setLearnDrawer(false)
    })
    const conn = $('btn-conn')
    const connMenu = $('conn-menu')
    conn.addEventListener('click', () => {
      this._togglePopover(conn, connMenu)
      this._refreshUpdateItem() // the firmware list may not have come yet: the page opened offline
    })
    $('btn-connect').addEventListener('click', () => {
      this._togglePopover(conn, connMenu, false)
      this._useUsb()
    })
    $('btn-sim').addEventListener('click', () => {
      this._togglePopover(conn, connMenu, false)
      this._useSim()
    })
    $('btn-update').addEventListener('click', () => {
      this._togglePopover(conn, connMenu, false)
      this._updateFirmware()
    })
    $('btn-run').addEventListener('click', (e) => { this._boardFocus(e); this._run() })
    $('btn-stop').addEventListener('click', () => this._stop())
    $('btn-pause').addEventListener('click', (e) => {
      if (this.device.sim.paused) this._boardFocus(e)
      this._togglePause()
    })
    $('btn-step').addEventListener('click', (e) => { this._boardFocus(e); this._step() })
    $('btn-clear-term').addEventListener('click', () => {
      if (this._dataOnly()) this.data.clear()
      else this.terminal.clear()
    })
    $('btn-copy-term').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(this.terminal.text())
        toast({ kind: 'info', title: t('term.copied') })
      } catch {
        toast({ kind: 'warn', title: t('term.copyFailed') })
      }
    })
    $('btn-side').addEventListener('click', () => this._setSideOpen(!this.sideOpen))
    $('btn-term-toggle').addEventListener('click', () => this._setTermOpen(!this.termOpen))
    // The terminal's own name and icon open and close it too (with no simulator it fills the side: the keyboard goes to it).
    $('btn-term-title').addEventListener('click', () => this._termTitleClicked())
    // The browser tab shows the program's file.
    this.workspace.addEventListener('rename', () => {
      document.title = t('project.pageTitle', { name: this.workspace.name })
    })

    // Device picker
    const chip = $('device-chip')
    const menu = $('device-menu')
    chip.addEventListener('click', () => this._togglePopover(chip, menu))

    // Overflow menu
    const menuBtn = $('btn-menu')
    const appMenu = $('app-menu')
    menuBtn.addEventListener('click', () => this._togglePopover(menuBtn, appMenu))
    appMenu.addEventListener('click', (e) => {
      const action = e.target.closest('[data-action]')?.dataset.action
      if (!action) return
      this._togglePopover(menuBtn, appMenu, false)
      this._menuAction(action)
    })

    document.addEventListener('click', (e) => {
      if (!chip.contains(e.target) && !menu.contains(e.target)) this._togglePopover(chip, menu, false)
      if (!menuBtn.contains(e.target) && !appMenu.contains(e.target)) {
        this._togglePopover(menuBtn, appMenu, false)
      }
      if (!conn.contains(e.target) && !connMenu.contains(e.target)) this._togglePopover(conn, connMenu, false)
    })

    $('file-input').addEventListener('change', (e) => this._importFile(e.target.files?.[0]))

    // Escape closes an open menu and returns focus to the button that opened it.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return
      for (const [button, panel] of [
        [chip, menu],
        [menuBtn, appMenu],
        [conn, connMenu],
      ]) {
        if (!panel.hidden) {
          this._togglePopover(button, panel, false)
          button.focus()
          e.stopImmediatePropagation()
        }
      }
    })

    // Run and Save work from anywhere, the terminal included: caught on the
    // way down, before the terminal takes the keys for itself.
    document.addEventListener(
      'keydown',
      (e) => {
        const meta = e.ctrlKey || e.metaKey
        if (meta && e.key === 'Enter') {
          e.preventDefault()
          e.stopPropagation()
          this._run()
        } else if (meta && e.key.toLowerCase() === 's') {
          e.preventDefault()
          e.stopPropagation()
          this._saveNow()
        }
      },
      true,
    )
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && (this._readying || this.device.state === State.RUNNING) && !$('python-editor').contains(e.target)) {
        this._stop()
      }
    })

    this._bindSplitter()
    this._bindTermSplitter()
    window.addEventListener('resize', () => {
      this.workspace.resize()
      this._fitTerm()
      this.terminal.resize()
    })
  }

  /** The Learn button says Exit tutorial while a guided mission pack is open, so it is plain the student is in one, and how to leave. */
  _showLearnOpen(open) {
    const b = $('btn-learn')
    b.dataset.open = String(open)
    b.querySelector('.btn-text').textContent = t(open ? 'btn.exitTutorial' : 'btn.learn')
    b.querySelector('.btn-emoji').textContent = open ? '🚪' : '🧭'
    b.title = t(open ? 'btn.exitTutorialTitle' : 'btn.learnTitle')
  }

  /**
   * A guided mission's board, as the student chose to run it: `runOn` 'sim',
   * the mission's board in the simulator (a board already on USB is left as
   * it is: it is what the student has); 'usb', their board connected. False
   * when the board on USB did not connect.
   */
  async _prepareRun({ board, runOn }) {
    if (runOn === 'usb') {
      if (this.device.isConnected && !this.device.simulating) return true
      this._leavingSim = true
      let ok = false
      try {
        ok = await this.device.connect()
      } finally {
        this._leavingSim = false
      }
      this._refreshConnButton()
      if (!ok) this._ensureConnection()
      return ok
    }
    if (this.device.isConnected && !this.device.simulating) return true
    // The mission's board, in the blocks and in the simulator (one already on its way finishes first).
    if (this._simStarting) await this._simStarting
    if (board && (this.workspace.targetId !== board || (this.device.simulating && this.device.targetId !== board))) await this._pickTarget(board)
    await this._useSim()
    return this.device.simulating
  }

  /** A pack's camera ({ mode, turn, height, distance }, src/learn/pack.js) on the simulator. */
  _simCamera({ mode, turn, height, distance }) {
    this.device.sim?.setCamera(mode, { turn: turn ?? null, height: height ?? null, distance: distance ?? null })
  }

  /**
   * Before a guided step: what it points at, on screen. The files panel and
   * menus shut; the simulator back if the student chose it and it went; the
   * side wide enough to see it; the terminal open when the step is about it.
   * `step` null is a card over the simulator.
   */
  _stage(step, { board, runOn }) {
    if (!$('files-panel').hidden) this._toggleFiles(false)
    this._togglePopover($('device-chip'), $('device-menu'), false)
    this._togglePopover($('btn-menu'), $('app-menu'), false)
    const usb = this.device.isConnected && !this.device.simulating
    if (runOn === 'sim' && !usb && !this._staging && (!this.device.simulating || this.device.targetId !== board)) {
      this._staging = this._prepareRun({ board, runOn }).finally(() => (this._staging = null))
    }
    const kind = (step?.point || 'sim').split(':')[0]
    if (['sim', 'part', 'terminal'].includes(kind)) this._roomForSide(kind)
    if (kind === 'terminal' && !this.termOpen) this._setTermOpen(true)
    // On a phone Step at rest shows only when a step is about it (styles: .btn-step[data-wanted]).
    $('btn-step').toggleAttribute('data-wanted', kind === 'step')
  }

  _togglePopover(button, panel, force) {
    const open = force ?? panel.hidden
    panel.hidden = !open
    button.setAttribute('aria-expanded', String(open))
  }

  // ------------------------------------------------------------ side pane

  /**
   * The side: the simulator on top while it is on (starting included), the
   * terminal panel under it. With no simulator the terminal fills the side
   * and cannot be closed; with one, it can be closed to its header or resized.
   */
  _refreshSide() {
    const sim = this.device.active === this.device.sim && this.device.sim.state !== State.OFFLINE
    const side = $('side-pane')
    side.dataset.sim = String(sim)
    side.dataset.term = this.termOpen ? 'open' : 'closed'
    $('panel-sim').hidden = !sim
    $('term-splitter').hidden = !sim || !this.termOpen
    $('term-body').hidden = sim && !this.termOpen
    const toggle = $('btn-term-toggle')
    toggle.hidden = !sim
    toggle.textContent = this.termOpen ? '▾' : '▴'
    toggle.setAttribute('aria-expanded', String(this.termOpen))
    const label = t(this.termOpen ? 'term.hide' : 'term.show')
    toggle.title = label
    toggle.setAttribute('aria-label', label)
    const title = $('btn-term-title')
    title.setAttribute('aria-expanded', String(!sim || this.termOpen))
    title.title = sim ? label : ''
    this.learn?.sideChanged()
    // After the simulator's own panel has caught up (its bar shows once it is ready).
    requestAnimationFrame(() => this._fitTerm())
  }

  // The terminal's name (or its tab, already chosen) opens and closes the panel; with no simulator it fills the side, and the keyboard goes to it.
  _termTitleClicked() {
    if ($('btn-term-toggle').hidden) this.terminal.focus()
    else this._setTermOpen(!this.termOpen)
  }

  // ---------------------------------------------------------- data panel

  /**
   * What the program sends through the embedded data pipe (charts, pictures,
   * messages) goes to the data panel. Its tab appears beside the terminal's
   * the first time data comes; that first time it is shown, the panel opened
   * if it was closed. After that a dot on the tab says new data came.
   */
  _bindData() {
    this.data = new DataPanel($('data-host'), { onActivity: () => this._dataArrived() })
    this.dataView = 'terminal'
    try { this.dataSplit = localStorage.getItem(DATA_SPLIT) === 'on' } catch { this.dataSplit = false }
    this.device.addEventListener('pipe', (e) => this.data.add(e.detail))
    this.device.addEventListener('pipe-progress', (e) => {
      this.data.progress(e.detail)
      this._dataArrived()
    })
    const tab = (view) => () => {
      if (this.dataView === view && !this._splitNow()) this._termTitleClicked()
      else this._showView(view)
    }
    $('tab-terminal').addEventListener('click', tab('terminal'))
    $('tab-data').addEventListener('click', tab('data'))
    $('btn-split-data').addEventListener('click', () => {
      this.dataSplit = !this.dataSplit
      try { localStorage.setItem(DATA_SPLIT, this.dataSplit ? 'on' : 'off') } catch {}
      this._refreshData()
    })
    // Side by side only where both halves are still wide enough to read.
    new ResizeObserver(() => this._refreshData()).observe($('panel-terminal'))
  }

  _dataArrived() {
    if (!this._dataSeen) {
      this._dataSeen = true
      // Room for a chart or a picture: at least half the side, unless the student made it taller.
      if (!this.termOpen || this.termHeight < 320) {
        this.termHeight = Math.max(this.termHeight, Math.round($('side-pane').getBoundingClientRect().height / 2))
        this.termOpen = true
        this._refreshSide()
      }
      this._showView('data')
    } else if (this.dataView !== 'data' && !this._splitNow()) {
      this._dataNew = true
      this._refreshData()
    }
  }

  _showView(view) {
    this.dataView = view
    if (view === 'data') this._dataNew = false
    if (!this.termOpen && $('btn-term-toggle').hidden === false) this._setTermOpen(true)
    this._refreshData()
    if (view === 'terminal') requestAnimationFrame(() => this.terminal.resize())
  }

  _splitNow() {
    return !!this._dataSeen && this.dataSplit && $('panel-terminal').getBoundingClientRect().width >= 640
  }

  /** Only the data on show (its tab chosen, not side by side): Clear clears it. */
  _dataOnly() {
    return !!this._dataSeen && this.dataView === 'data' && !this._splitNow()
  }

  _refreshData() {
    const seen = !!this._dataSeen
    const split = this._splitNow()
    const dataOnly = this._dataOnly()
    $('term-title').hidden = seen
    $('term-tabs').hidden = !seen
    $('panel-terminal').dataset.split = String(split)
    $('term-tabs').setAttribute('aria-multiselectable', String(split))
    for (const [id, view] of [['tab-terminal', 'terminal'], ['tab-data', 'data']]) {
      $(id).setAttribute('aria-selected', String(split || this.dataView === view))
    }
    $('terminal-host').hidden = dataOnly
    $('data-host').hidden = !seen || (!split && this.dataView !== 'data')
    $('terminal-foot').hidden = dataOnly
    $('btn-copy-term').hidden = dataOnly
    const clear = t(dataOnly ? 'data.clear' : 'term.clear')
    $('btn-clear-term').title = clear
    $('btn-clear-term').setAttribute('aria-label', clear)
    const dot = !!this._dataNew && !split && this.dataView !== 'data'
    $('data-dot').hidden = !dot
    $('data-dot-label').hidden = !dot
    const splitBtn = $('btn-split-data')
    splitBtn.hidden = !seen || $('panel-terminal').getBoundingClientRect().width < 640
    splitBtn.setAttribute('aria-pressed', String(this.dataSplit))
    const label = t(this.dataSplit ? 'data.unsplit' : 'data.split')
    splitBtn.title = label
    splitBtn.setAttribute('aria-label', label)
  }

  _setTermOpen(open) {
    this.termOpen = open
    this._saveTerm()
    this._refreshSide()
    requestAnimationFrame(() => this._fitTerm())
  }

  _saveTerm() {
    try {
      localStorage.setItem(TERMINAL_PANEL, JSON.stringify({ open: this.termOpen, height: this.termHeight }))
    } catch {}
  }

  /** Clamp the terminal's height to the side as it is now, and resize what is in it. */
  _fitTerm() {
    const side = $('side-pane')
    const room = side.getBoundingClientRect().height
    const head = document.querySelector('.term-head').getBoundingClientRect().height
    // The simulator keeps its bar and at least 120 px of view above the divider.
    const simBar = document.querySelector('.sim-bar')?.getBoundingClientRect().height || 0
    const least = head + 60
    const height = Math.round(Math.min(Math.max(this.termHeight, least), Math.max(least, room - 6 - simBar - 120)))
    side.style.setProperty('--term-h', `${height}px`)
    if (room > 0) {
      $('term-splitter').setAttribute('aria-valuenow', String(Math.round(100 - (height / room) * 100)))
    }
    this.device.sim.view?.resize()
    this.terminal.resize()
    return height
  }

  _bindTermSplitter() {
    try {
      // Closed to its header at first, under the simulator; as the student left it after that.
      const saved = JSON.parse(localStorage.getItem(TERMINAL_PANEL) || '{}')
      this.termOpen = saved.open === true
      this.termHeight = Number(saved.height) || 220
    } catch {
      this.termOpen = false
      this.termHeight = 220
    }
    this._refreshSide()

    const splitter = $('term-splitter')
    const set = (px) => {
      this.termHeight = px
      this.termHeight = this._fitTerm()
      this._saveTerm()
    }
    let dragging = false
    splitter.addEventListener('pointerdown', (e) => {
      dragging = true
      splitter.setPointerCapture(e.pointerId)
    })
    splitter.addEventListener('pointermove', (e) => {
      if (dragging) set($('side-pane').getBoundingClientRect().bottom - e.clientY)
    })
    splitter.addEventListener('pointerup', () => {
      dragging = false
    })
    // Up makes the terminal taller, Down shorter; Shift moves further.
    splitter.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 120 : 40
      const grow = { ArrowUp: step, ArrowDown: -step }[e.key]
      if (!grow) return
      e.preventDefault()
      set(this.termHeight + grow)
    })
  }

  /**
   * Show or hide the whole side (the simulator and the terminal), so a small
   * screen can give the program all the room. `keep`: remember it for the next visit.
   */
  _setSideOpen(open, { keep = true } = {}) {
    this.sideOpen = open
    document.querySelector('.workarea').dataset.side = open ? 'open' : 'closed'
    const button = $('btn-side')
    button.setAttribute('aria-expanded', String(open))
    const label = t(open ? 'side.hide' : 'side.show')
    button.title = label
    button.setAttribute('aria-label', label)
    if (keep) keepPanels({ sideClosed: !open })
    requestAnimationFrame(() => {
      this.workspace.resize()
      if (open) {
        this._refitSide?.()
        this.terminal.resize()
      }
    })
  }

  _bindSplitter() {
    const splitter = $('splitter')
    const workarea = document.querySelector('.workarea')
    let dragging = false
    const vertical = () => window.matchMedia('(max-width: 880px)').matches

    /** Size the side pane in pixels, clamped, and report it as a percentage. */
    const setSide = (px) => {
      const rect = workarea.getBoundingClientRect()
      let pct
      if (vertical()) {
        const height = Math.min(Math.max(px, 120), rect.height - 140)
        workarea.style.gridTemplateRows = `1fr 6px ${height}px`
        pct = 100 - (height / rect.height) * 100
      } else {
        const width = Math.min(Math.max(px, 220), rect.width - 280 - this.learn.width)
        workarea.style.setProperty('--side-w', `${width}px`)
        pct = 100 - (width / rect.width) * 100
      }
      // The value is the blocks area's share, which is what moving it changes.
      splitter.setAttribute('aria-valuenow', String(Math.round(pct)))
      this.workspace.resize()
      this.terminal.resize()
    }
    const sideNow = () => {
      const side = $('side-pane').getBoundingClientRect()
      return vertical() ? side.height : side.width
    }

    splitter.addEventListener('pointerdown', (e) => {
      dragging = true
      splitter.setPointerCapture(e.pointerId)
    })
    // The size the student chose is kept, for the next visit.
    const chosen = (px) => {
      setSide(px)
      keepPanels({ [vertical() ? 'sideH' : 'sideW']: Math.round(sideNow()) })
    }
    splitter.addEventListener('pointermove', (e) => {
      if (!dragging) return
      const rect = workarea.getBoundingClientRect()
      chosen(vertical() ? rect.bottom - e.clientY : rect.right - e.clientX)
    })
    splitter.addEventListener('pointerup', () => {
      dragging = false
    })

    // Arrow keys move the divider, so it works without a mouse.
    splitter.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 120 : 40
      const grow = vertical() ? { ArrowUp: step, ArrowDown: -step } : { ArrowLeft: step, ArrowRight: -step }
      if (!(e.key in grow)) return
      e.preventDefault()
      chosen(sideNow() + grow[e.key])
    })
    requestAnimationFrame(() => setSide(panels()[vertical() ? 'sideH' : 'sideW'] || sideNow() || 420))
    // The mission rail came or went: the side fits again (while it shows).
    this._refitSide = () => this.sideOpen !== false && setSide(sideNow())
    // Hidden on the last visit: hidden again.
    this._setSideOpen(!panels().sideClosed, { keep: false })

    // On a narrow screen the side is a strip under the blocks: the simulator
    // and the terminal both need more of it, so starting the simulator grows it
    // (half the height with the terminal closed to its header, more with it open).
    this._roomForSim = () => {
      if (!vertical()) return
      const want = workarea.getBoundingClientRect().height * (this.termOpen ? 0.6 : 0.5)
      if (sideNow() < want) setSide(want)
    }

    // A guided step about the simulator or the terminal: the side wide enough
    // to see them (not kept as the student's choice), and the simulator at least
    // as tall as the terminal when the step is about the board.
    this._roomForSide = (kind) => {
      const rect = workarea.getBoundingClientRect()
      if (vertical()) this._roomForSim()
      else if (sideNow() < Math.max(380, rect.width * 0.34)) setSide(Math.max(380, rect.width * 0.34))
      if (kind !== 'terminal' && this.termOpen && this.device.simulating) {
        const room = $('side-pane').getBoundingClientRect().height
        if (this.termHeight > room * 0.45) {
          this.termHeight = Math.round(room * 0.4)
          this._fitTerm()
        }
      }
    }
  }

  // -------------------------------------------------------- device chip

  _renderDevicePicker() {
    const menu = $('device-menu')
    menu.innerHTML = '<div class="dm-head"></div>'
    menu.firstChild.textContent = t('chip.menuHead')
    for (const target of SUPPORTED_TARGETS) {
      const item = document.createElement('button')
      item.type = 'button'
      item.setAttribute('role', 'option')
      item.setAttribute('aria-selected', String(target.id === this.workspace.targetId))
      item.innerHTML = `
        <img src="./icons/${target.icon}" alt="" width="26" height="26" />
        <span>
          <span class="dm-title"></span>
          <span class="dm-sub"></span>
        </span>`
      item.querySelector('.dm-title').textContent = target.fullName
      item.querySelector('.dm-sub').textContent = target.tagline
      item.addEventListener('click', () => {
        this._pickTarget(target.id)
        this._togglePopover($('device-chip'), menu, false)
      })
      menu.appendChild(item)
      if (target.id === 'generic' && this.workspace.targetId === 'generic') menu.appendChild(this._flavorSwitch())
    }
  }

  /**
   * MicroPython or CircuitPython, for the board picked: set by hand before a
   * board is connected (a connected board's banner sets it, flavor.js).
   */
  _flavorSwitch() {
    const row = document.createElement('div')
    row.className = 'dm-flavor'
    row.setAttribute('role', 'group')
    row.setAttribute('aria-label', t('flavor.label'))
    row.innerHTML = '<span class="dm-flavor-label"></span>'
    row.firstChild.textContent = t('flavor.label')
    for (const flavor of FLAVORS) {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = t(`flavor.${flavor}`)
      b.setAttribute('aria-pressed', String(genericFlavor() === flavor))
      b.addEventListener('click', () => setGenericFlavor(flavor, 'student'))
      row.appendChild(b)
    }
    return row
  }

  async _pickTarget(targetId) {
    await this.workspace.finish()
    // A simulator on its way finishes loading first, so the swap below sees it.
    if (this._simStarting) await this._simStarting
    // In the simulator another board just takes the place of the one loaded
    // (its program stops). Only a real board plugged in cannot be swapped here.
    const resimulate = this.device.simulating && this.device.targetId !== targetId
    if (resimulate) await this.device.disconnect()
    else if (this.device.isConnected && this.device.targetId && this.device.targetId !== targetId) {
      toast({
        kind: 'warn',
        title: t('pick.otherTitle'),
        detail: t('pick.otherDetail', { device: getTarget(this.device.targetId)?.name }),
      })
      return
    }

    // Nothing asks, and nothing of the student's is thrown away: an empty
    // canvas, or the old board's starter just as it came, becomes the new
    // board's starter; any other program stays as it is (saved in this
    // browser), for the student to keep or to swap for another file. Blocks
    // the new board cannot run are named in a toast. (In text mode Run sends
    // the typed Python, so blocks for another board do not matter.)
    const startFresh = this.workspace.isEmpty || this.workspace.isStarter
    const strays =
      startFresh || this.workspace.mode === 'text'
        ? []
        : [...devicesUsed(this.workspace.workspace)].filter((id) => id !== targetId)

    this.pickedTarget = targetId
    localStorage.setItem(PICKED_DEVICE, targetId)
    this.workspace.setTarget(targetId)
    if (startFresh) {
      this.workspace.clear()
      this.workspace.loadProject(STARTER_PROJECTS[targetId] || { blocks: {} })
    } else if (strays.length) {
      toast({
        kind: 'info',
        title: t('switched.title', { device: getTarget(targetId)?.name }),
        detail: t('switched.detail', { names: deviceNames(strays) }),
      })
    }
    if (startFresh) this._newOpen()
    else this._beforeRun(this._judgeOpen()) // opened under another board, judged for this one now
    this._renderDevicePicker()
    this._refreshDeviceChip()
    // The simulator loads the new board; with nothing connected it starts, if it can.
    if (resimulate) await this._useSim({ show: false })
    else if (this.alwaysOn && !this.device.isConnected) await this._useSim({ show: false, quiet: true })
    else this._refreshConnButton()
  }

  _refreshDeviceChip() {
    this._refreshUpdateItem()
    const chip = $('device-chip')
    const connected = this.device.isConnected
    const target = getTarget(this.device.targetId || this.workspace.targetId)
    const dot = chip.querySelector('.device-chip-dot')

    chip.dataset.connected = String(connected)
    dot.dataset.state = connected
      ? this.device.state === State.LOADING
        ? 'busy'
        : 'on'
      : 'off'
    $('device-chip-label').textContent = target ? target.name : t('chip.pick')
    $('device-chip-icon').src = `./icons/${target?.icon || 'dev-any.svg'}`

    this._refreshConnButton()
  }

  /**
   * At rest Run shows, and in the simulator Step, which starts the program
   * paused at its first line; and Stop beside them while a Run is long getting
   * ready. Running: Stop, and in the simulator Pause. Once
   * paused, Pause says Resume and Step shows too; both stay until the
   * program stops. A button that hides while it has the keyboard hands it to
   * the one now in its place.
   */
  _refreshButtons() {
    const connected = this.device.isConnected
    const running = connected && this.device.state === State.RUNNING
    const sim = running && this.device.simulating
    const paused = sim && this.device.sim.paused
    const restSim = connected && this.device.simulating && this.device.state === State.READY
    if (paused) this._stepping = true
    if (!running) this._stepping = false

    const had = document.activeElement
    const run = $('btn-run')
    const stop = $('btn-stop')
    const pause = $('btn-pause')
    const step = $('btn-step')
    run.hidden = running
    run.disabled = !connected || this.device.state === State.LOADING
    // A library open: Run copies it to the board, and nothing runs to step.
    const library = this._library
    run.querySelector('.btn-emoji').hidden = library
    run.querySelector('.btn-text').textContent = !library
      ? t('btn.run')
      : this.device.simulating
        ? t('libfile.copyToSim')
        : t('libfile.copyButton', { device: this._boardName() })
    if (library) run.title = t('libfile.copyTitle', { where: this._libraryWhere() })
    else run.removeAttribute('title')
    this._libraryNote()
    // (Not disabled, which would take the keyboard off it.)
    run.setAttribute('aria-disabled', String(!!this._readying))
    stop.hidden = !(running || this._readying?.long)
    pause.hidden = !sim
    step.hidden = library || !((sim && this._stepping) || restSim)
    step.title = t(restSim ? 'btn.stepStartTitle' : 'btn.stepTitle')
    // At rest on a phone it shows its arrow alone: its name stays for a screen reader.
    step.toggleAttribute('data-rest', restSim)
    step.setAttribute('aria-label', t('btn.step'))
    pause.querySelector('.btn-emoji').textContent = paused ? '▶' : '⏸'
    pause.querySelector('.btn-text').textContent = t(paused ? 'btn.resume' : 'btn.pause')

    if ([run, stop, pause, step].includes(had) && had.hidden) {
      ;(running ? (paused ? step : stop) : run).focus()
    }
  }

  _setStatus(state, message) {
    const chip = $('status-chip')
    // A program the simulator holds (paused, or stepping) is running, but stands still: the chip says so.
    const paused = state === State.RUNNING && !!this.device.active?.paused
    const known = [State.OFFLINE, State.CONNECTING, State.READY, State.LOADING, State.RUNNING, 'error']
    chip.textContent = paused ? t('status.paused') : t(`status.${known.includes(state) ? state : State.READY}`)
    chip.dataset.state = paused
      ? 'paused'
      : { [State.READY]: 'ready', [State.LOADING]: 'busy', [State.RUNNING]: 'running', error: 'error' }[state] || 'idle'
    $('status-msg').textContent = message || ''
  }

  // ---------------------------------------------------------- workspace

  _bindWorkspace() {
    let timer
    // The MicroPython / CircuitPython board opens any serial port; the others only theirs.
    this.device.board.setPick?.(this.workspace.targetId)
    this.workspace.addEventListener('change', () => {
      // A program changed is not the one a Step ran to its end: Step starts it.
      this._steppedToEnd = false
      this.device.board.setPick?.(this.workspace.targetId)
      this._refreshHint()
      this._refreshLibrary()
      // Another board, another palette (rebuilt only when the board changed).
      if (this.view === 'python') this.palette.render(this.workspace.targetId)
      clearTimeout(timer)
      this._saveSoon = () => {
        clearTimeout(timer)
        this._saveSoon = null
        this.workspace.save()
        this._fileChanged()
      }
      timer = setTimeout(this._saveSoon, 250)
    })
  }

  /**
   * The program as Python, as its file keeps it: typed Python in text mode;
   * else the blocks', except that Python turned into blocks and only looked
   * at stays exactly as it was typed.
   */
  _currentPython() {
    if (this.workspace.mode === 'text') return this.workspace.pythonText
    const python = this._blocksPython()
    const back = this._typedBack
    return back && back.python === python ? back.text : python
  }

  /**
   * The program a guide's step checks: in blocks, only the blocks snapped
   * into it. A stack that hangs from no hat block (the program's start, a
   * function, an event) is not in the program yet: a block being dragged in,
   * or one dropped loose beside it. With no hat block at all, every block is.
   */
  _connectedPython() {
    if (this.workspace.mode === 'text') return this._currentPython()
    const ws = this.workspace.workspace
    const tops = ws.getTopBlocks(false)
    const loose = new Set(tops.filter((b) => b.previousConnection || b.outputConnection).map((b) => b.id))
    if (!loose.size || loose.size === tops.length) return this._currentPython()
    const state = savedBlocks(ws)
    state.blocks.blocks = state.blocks.blocks.filter((b) => !loose.has(b.id))
    const scratch = new Blockly.Workspace()
    try {
      loading(() => Blockly.serialization.workspaces.load(state, scratch, { recordUndo: false }))
      return generatePython(scratch, this.workspace.targetId)
    } catch {
      return this._currentPython()
    } finally {
      scratch.dispose()
    }
  }

  _blocksPython() {
    return generatePython(this.workspace.workspace, this.workspace.targetId)
  }

  _refreshHint() {
    $('blocks-hint').hidden = !this.workspace.hasNoBlocks || this.view === 'python'
  }

  // ------------------------------------------------------- blocks or text

  _bindTextMode() {
    // CodeMirror comes in the first time Python is shown (_showMode).
    this.pythonEditor = new LazyPythonEditor($('python-editor'), {
      label: t('text.editorLabel'),
      describedBy: 'python-editor-help',
      onChange: (text) => this.workspace.setPythonText(text),
      // Lines that would become grey Python blocks; none while the code does
      // not parse, or the converter is not in yet (they are marked once it is).
      noBlockLines: (text) => {
        const result = this.blocksFromPython(text)
        return result.ok ? result.pythonLines : []
      },
    })
    converterLoads.addEventListener('load', () => this.pythonEditor.markAgain())
    this.palette = new SnippetPalette($('py-palette'), {
      editor: () => this.pythonEditor,
      beforeUse: () => {},
      myBlocks: () => this.myBlocks.list(),
      trek: () => (this.trek ? trekSnippets(this.trek) : []),
      used: (snippet) => snippet.trek && this.learn.event('trek-used'),
      opened: (id) => this.learn.event('palette', id),
      choice: this.paletteChoice,
    })
    this.myBlocks.addEventListener('change', () => this.palette.refresh())
    this.paletteChoice.addEventListener('change', () => this.palette.refresh())
    // A library added while its part cannot load (offline): it is not kept, and the student is told.
    this.paletteChoice.addEventListener('unavailable', (e) => {
      const name = t(libraryOf(this.workspace.targetId, e.detail)?.name || e.detail)
      toast({ kind: 'error', title: t('library.unavailableTitle', { name }), detail: t('library.unavailableDetail') })
    })
    $('btn-view').addEventListener('click', () => this._toggleView())
    this.workspace.addEventListener('mode', () => this._showMode())
  }

  /** The Python view: the program as Python, there to edit, once what is being typed on a block is typed. */
  _toText() {
    if (!this.workspace.check.isDone) return this.workspace.finish().then(() => this.workspace.mode === 'text' || this._converterWaits || this._showText())
    return this._showText()
  }

  _showText() {
    // Python that came to blocks and was only looked at comes back exactly
    // as it was typed; once the blocks change, the blocks' Python it is.
    const back = this._typedBack
    const python = this._blocksPython()
    this.workspace.setMode('text', back && back.python === python ? back.text : python)
    this._typedBack = null
    this.pythonEditor.focus()
  }

  /**
   * Work in a journey's file (journey.js, fileOf): `folder`/`file` in the
   * store the student works in (their folder on the computer, else this
   * browser), opened, the file before it saved first. A new file is made from
   * `code`, or with none from the program on show when `carry`. A file there
   * already opens as the student left it, unless `code` is given and the file
   * holds something else: then they choose to save theirs under another name
   * (offered, and theirs to change) or replace it with `code`. Nothing of
   * theirs is lost without that choice. True once the file is open.
   */
  _missionFile(where) {
    // One at a time: a second (a quick click on the rail) waits for the first, so each sees the file open as it is.
    const run = (this._missionTurn || Promise.resolve()).then(() => this._missionFileNow(where))
    this._missionTurn = run.catch(() => {})
    return run
  }

  async _missionFileNow({ folder, file, code = null, ours = [], carry = false }) {
    if (!this._canWrite()) return false
    await this.workspace.finish()
    if (code !== null) await Promise.all([this._librariesFor(code), loadConverter()])
    // A program blocks cannot show (or with no way to blocks, offline) is not loaded in blocks: nothing changes.
    if (code !== null && this.workspace.mode !== 'text') {
      const result = this.blocksFromPython(code)
      if (result.unavailable) {
        toast({ kind: 'error', title: t('text.noConverterTitle'), detail: t('library.unavailableDetail') })
        return false
      }
      if (!result.ok && !result.differs) { // (one that differs opens as its Python)
        toast({ kind: 'error', title: t('missionFile.failed', { name: file }) })
        return false
      }
    }
    const f = this.openFile
    const kind = this._kindBeside(f)
    const store = this.stores[kind]
    const path = `${folder}/${file}`
    const open = f?.store === kind && f.path === path
    const fail = (err) => {
      toast({ kind: 'error', title: t('missionFile.failed', { name: file }), detail: err?.message })
      return false
    }
    let text = open ? this._currentPython() : null
    if (!open) {
      try {
        text = await this._inTurn(async () => ((await store.exists(path)) ? store.read(path) : null))
      } catch (err) {
        return fail(err)
      }
    }
    if (text === null) {
      const start = code ?? (carry ? this._currentPython() : '')
      const made = await this._inTurn(async () => {
        try {
          if (!(await store.exists(folder))) await store.mkdir(folder)
          await store.write(path, start)
          return true
        } catch (err) {
          return fail(err)
        }
      })
      return made && this._openFile(kind, path, start)
    }
    if (code === null || sameProgram(text, code)) return open || this._openFile(kind, path, text)

    // A file of that name holds something else: the student's choice, unless it is only what the demo left
    // there, the chapter's own program as it starts in the other mode, or nothing at all (a file the
    // mission had the student make for it): nothing of theirs to lose.
    const other = await this._freeName(store, folder, file)
    const left = this.learn.journey.pack?.id === DEMO_PACK ? guideLeft()[this._guideKey(kind, path)] : null
    const theirs = !!text.trim() && !(left != null && sameProgram(text, left)) && !ours.some((p) => sameProgram(text, p))
    const how = !theirs ? 'replace' : await choose({
      title: t('missionFile.title', { name: file }),
      bodyHtml: `${t('missionFile.bodyHtml', { name: esc(file) })}
        <label class="save-as"><span>${esc(t('missionFile.newName'))}</span> <input id="mission-save-as" type="text" value="${esc(other)}" spellcheck="false" autocomplete="off"></label>`,
      choices: [
        { value: 'save', label: t('missionFile.saveAs'), primary: true },
        { value: 'replace', label: t('missionFile.replace') },
      ],
    })
    if (!how) return false
    if (how === 'save') {
      const typed = document.getElementById('mission-save-as')?.value ?? ''
      let name = pythonName(typed) || other
      if (name === file || (await store.exists(`${folder}/${name}`))) name = other
      // Theirs moves to its new name, open or not, with its blocks' layout; then the name is free.
      const moved = await this._renameEntry(kind, path, `${folder}/${name}`)
      if (moved) return fail({ message: moved })
      toast({ kind: 'info', title: t('missionFile.savedTitle', { name }), detail: t('missionFile.savedBody', { folder }) })
      if (this.openFile?.store === kind && this.openFile.path === `${folder}/${name}`) {
        // It was the open one: the mission's code goes into a new file of the old name, and that opens.
        const made = await this._inTurn(async () => {
          try {
            await store.write(path, code)
            return true
          } catch (err) {
            return fail(err)
          }
        })
        return made && this._openFile(kind, path, code)
      }
    } else if (this.openFile?.store === kind && this.openFile.path === path) {
      // Replaced, as they chose: the open file (still this one, checked after the question) takes the mission's program and saves itself.
      return this._loadProgram(code)
    }
    const written = await this._inTurn(async () => {
      try {
        await store.write(path, code)
        return true
      } catch (err) {
        return fail(err)
      }
    })
    return written && this._openFile(kind, path, code)
  }

  /**
   * The demo met a step: what is in its file now is the demo's, not the
   * student's own. (A mission's file is theirs, done with the guide or not:
   * only the demo, always played from its start, is replaced unasked.)
   */
  _keepGuideLeft() {
    const f = this.openFile
    const j = this.learn.journey
    if (!f || !j.running || j.pack?.id !== DEMO_PACK) return
    // Only the demo's own file: another file opened mid-demo stays the student's.
    const { folder, file } = fileOf(j.item, j.chapter)
    if (f.path !== `${folder}/${file}`) return
    try {
      localStorage.setItem(GUIDE_LEFT, JSON.stringify({ [this._guideKey(f.store, f.path)]: this._currentPython() }))
    } catch {
      // not kept: starting again asks, as before
    }
  }

  /** Where a file is, for the demo's record: its store, the folder's name for one on the computer, and its path. */
  _guideKey(kind, path) {
    return `${kind}:${kind === 'folder' ? `${this.stores.folder?.name}:` : ''}${path}`
  }

  /** Open a file whose text is known, the open one saved first; true once it is open. */
  async _openFile(kind, path, text) {
    const ok = await this._openRef({ store: kind, path }, { text })
    if (!$('files-panel').hidden) await this._renderFiles()
    return ok
  }

  /** A name like `file` not yet taken in `folder`, still one Python can import: light_show_2.py. */
  async _freeName(store, folder, file) {
    const stem = file.replace(/\.py$/i, '')
    for (let n = 2; ; n++) {
      const name = `${stem}_${n}.py`
      if (!(await store.exists(`${folder}/${name}`))) return name
    }
  }

  /** Replace the program with `python`, in the mode the student is in; false when blocks cannot show it (nothing changes). */
  _loadProgram(python) {
    if (this.workspace.mode === 'text') {
      this.workspace.setPythonText(python)
      this.pythonEditor.value = python
    } else {
      const result = this.blocksFromPython(python)
      if (!result.ok && !result.differs) return false
      if (result.differs) this._showPython(python)
      else this.workspace.replaceBlocks(result.state)
    }
    this._fileChanged?.()
    this._newOpen()
    this._beforeRun(this._warnTakeOff())
    return true
  }

  /**
   * Load the libraries a program or a project needs (its Python's imports, a
   * project's blocks) before it becomes blocks: a library's blocks and their
   * way back from Python come with its part (blocks/libraries.js).
   */
  _librariesFor(text) {
    // Resolves to the ids of those that could not load.
    return loadLibraries(librariesIn(text))
  }

  /**
   * Python as blocks for the picked board: { ok, state } or { ok: false, line },
   * or { ok: false, differs: true } for a program blocks cannot say,
   * or { ok: false, unavailable: true } until the converter is in (loadConverter),
   * or { ok: false, tooMuch: true } for a file from a link with a lot to draw.
   * Anyone can make a link, so its files are held to that until they have been
   * on show as blocks once; then they are the student's own, at any length.
   */
  blocksFromPython(text) {
    const board = this.workspace.targetId
    if (!this._isFromLink(this.openFile)) return pythonToBlocks(text, board)
    if (text.length > LINKED_LENGTH) return { ok: false, tooMuch: true }
    try {
      return pythonToBlocks(text, board, { most: LINKED_COST })
    } catch (err) {
      console.warn('blocks', err)
      return { ok: false, tooMuch: true } // nested deeper than the page can follow
    }
  }

  /** A program no blocks say, on show as the Python it is. */
  _showPython(text) {
    this._typedBack = null
    this.workspace.emptyCanvas()
    this.workspace.setMode('text', text)
    this.pythonEditor.value = text
    toast({ kind: 'info', title: t('text.differsTitle'), detail: t('text.differsDetail') })
  }

  /** The open file is on show as blocks: from a link or not, it is the student's own from here on. */
  _drawn() {
    if (this._isFromLink(this.openFile)) this._changeFromLinks((marks) => marks.delete(this._layoutKey(this.openFile)))
  }

  /** Bring the converter in (convert/load.js): true once it is, false when it cannot load. */
  loadConverter() {
    return loadConverter()
  }

  /**
   * loadConverter, with a quiet sign over the blocks while the student waits
   * for it, and the blocks read-only and the switch to Python off meanwhile:
   * what is on show may be about to give way to a file's program, and a block
   * added or Python typed now would be lost.
   */
  async _converterIn() {
    return converterLoaded() || this._locked(() => loadConverter())
  }

  /** `job` done with the blocks read-only and the switch to Python off, and the sign over the blocks. */
  async _locked(job) {
    const sign = $('blocks-loading')
    const ws = this.workspace.workspace
    if (!this._converterWaits) {
      this._wasReadOnly = ws.isReadOnly()
      ws.setIsReadOnly(true)
      sign.hidden = false
    }
    this._converterWaits = (this._converterWaits || 0) + 1
    this._refreshLock()
    try {
      return await job()
    } finally {
      if (--this._converterWaits === 0) {
        ws.setIsReadOnly(this._wasReadOnly)
        sign.hidden = true
        this._refreshLock()
      }
    }
  }

  /**
   * The typed Python, turned into blocks. Untouched Python keeps the blocks
   * it came from, as they were; code that does not parse stays Python, with
   * the cursor on the line to fix.
   */
  _toBlocks() {
    const typed = this.workspace.pythonText
    if (typed.trim() !== this._blocksPython().trim()) {
      const result = this.blocksFromPython(typed)
      if (result.unavailable) {
        // No way to blocks (offline, the part not in yet): the Python stays, as typed.
        toast({ kind: 'error', title: t('text.noConverterTitle'), detail: t('text.noConverterDetail') })
        return false
      }
      if (result.differs) {
        toast({ kind: 'info', title: t('text.differsTitle'), detail: t('text.differsDetail') })
        return false
      }
      if (result.tooMuch) {
        toast({ kind: 'info', title: t('text.tooMuchTitle'), detail: t('text.tooMuchDetail') })
        return false
      }
      if (!result.ok) {
        this.pythonEditor.showLine(result.line)
        this.pythonEditor.focus()
        toast({
          kind: 'error',
          title: t('text.notParsedTitle'),
          detail: t('text.notParsedDetail', { line: result.line }),
        })
        return false
      }
      try {
        this.workspace.replaceBlocks(result.state)
        this._typedBack = { text: typed, python: this._blocksPython() }
      } catch (err) {
        if (!this._isFromLink(this.openFile)) throw err
        console.warn('blocks', err)
        this._typedBack = null
        this.workspace.emptyCanvas()
        toast({ kind: 'info', title: t('text.tooMuchTitle'), detail: t('text.tooMuchDetail') })
        return false
      }
      this._drawn()
    }
    this.workspace.setMode('blocks')
    return true
  }

  /**
   * The editor area shows the blocks or the Python, never both, and the
   * Python is always there to edit: the switch turns the blocks into Python,
   * or the Python back into blocks (staying in Python at a line that does
   * not parse).
   */
  _toggleView() {
    if (this._converterWaits || this._library) return // the switch is off meanwhile (_refreshLock)
    if (this.workspace.mode !== 'text') return this._toText()
    // The converter, or a library the Python imports, still on its way: blocks once they are in.
    const needed = librariesIn(this.workspace.pythonText).filter((id) => !loadedLibrary(id))
    if (!needed.length && converterLoaded()) return this._toBlocks()
    // Typed on meanwhile, the student has stayed in Python: the view does not flip under them.
    const asked = this.workspace.pythonText
    return Promise.all([loadLibraries(needed), this._converterIn()]).then(() => this.workspace.mode === 'text' && this.workspace.pythonText === asked && this._toBlocks())
  }

  /** Make the screen match the mode: Python is the Python view, blocks the blocks. */
  _showMode() {
    const python = this.workspace.mode === 'text'
    if (python && this.pythonEditor.value !== this.workspace.pythonText) this.pythonEditor.value = this.workspace.pythonText
    if (python) this.pythonEditor.load()
    // Python on show may become blocks: its way back comes in now, and marks the lines with no block.
    if (python) loadConverter()
    this.view = python ? 'python' : 'blocks'
    $('code-pane').hidden = !python
    $('blockly-root').hidden = python
    if (python) this.palette.render(this.workspace.targetId)
    $('blocks-pane').classList.toggle('is-python', python)
    $('btn-view').setAttribute('aria-checked', String(python))
    this.learn.setMode(python ? 'python' : 'blocks')
    if (!python) this.workspace.resize()
    this._refreshHint()
    this._refreshLibrary()
  }

  /** Whether the open program is a library (files/board-files.js isLibrary): typed Python whose first line is `# library`. */
  get _library() {
    return this.workspace.mode === 'text' && isLibrary(this.workspace.pythonText)
  }

  /** A library open, or not: the note over it, the Run button's words and the view switch follow. */
  _refreshLibrary() {
    const library = this._library
    this._libraryNote()
    if (library !== this._wasLibrary) {
      this._wasLibrary = library
      this._refreshButtons()
      this._refreshLock()
    }
  }

  /** The connected board's name (CodeBot), from its id, as every kind of device has one. */
  _boardName() {
    return getTarget(this.device.targetId)?.name || t('device.board')
  }

  /** Where a library goes, in words: "your CodeBot", or "the simulator". */
  _libraryWhere() {
    return this.device.simulating ? t('libfile.theSim') : t('libfile.yourBoard', { device: this._boardName() })
  }

  /** The note over a library: shown while one is open, naming the board and the open file as they are now. */
  _libraryNote() {
    const note = $('library-note')
    if (!note) return
    const library = this._library
    note.hidden = !library
    if (library) {
      const module = baseName(this.openFile?.path || 'my_library.py').replace(/\.py$/i, '')
      note.textContent = t('libfile.note', { where: this._libraryWhere(), module })
    }
  }

  // ------------------------------------------------------------- files

  /**
   * The program is always a file: in this browser's own storage, or in a
   * folder on the computer. The open file is { store, folder, path, saved }:
   * which store ('browser' or 'folder'), the folder's name, where in it, and
   * the text last read or written there. Work saves itself to it a moment
   * after each change, and before another file opens or the board changes;
   * the bar's dot shows while a save is waiting, or has failed.
   */
  _bindFiles() {
    this.stores = createFileStores()
    this.openFile = null
    try {
      const f = JSON.parse(localStorage.getItem(OPEN_FILE)) || null
      // Remembered before there were two stores: a file in a folder.
      this.openFile = f && !f.store ? { ...f, store: 'folder' } : f
    } catch {
      // nothing remembered
    }
    this.filesPanel = new FilesPanel($('files-panel'), {
      stores: this.stores,
      open: (ref) => this._openRef(ref),
      view: (ref) => this._viewEntry(ref),
      create: (store, path, kind) => this._createEntry(store, path, kind),
      rename: (store, from, to) => this._renameEntry(store, from, to),
      remove: (store, path, kind) => this._removeEntry(store, path, kind),
      attach: () => this._attachFolder(false),
      reopen: () => this._attachFolder(true),
      download: (store, path) => this._downloadEntry(store, path),
      importFile: () => $('file-input').click(),
      joinClass: () => this.classUi?.join().then((ok) => ok && this._classRefresh()),
      board: this._boardSection(),
    })
    $('btn-files').addEventListener('click', () => this._toggleFiles())
    $('btn-share').addEventListener('click', () => this._share())
    $('btn-save-again').addEventListener('click', async () => {
      // A class file whose session ended: join again, then save.
      if (this.openFile?.store === 'class' && this.classroom && !this._classStore(this.openFile) && !(await this.classUi.join())) return
      this._saveNow()
    })
    // Leaving the page: the open file saved, and class work sent while the page can still send it.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'hidden') return
      // (A change a moment ago, at once: the page may be gone before a file is written. Not while the page is still finding the program there was.)
      if (this._started) this._saveSoon?.()
      const saved = this.openFile && !this._blocked() ? this._save(false) : Promise.resolve()
      saved.then(() => this.classroom?.flush({ keepalive: true }))
    })
    $('btn-use-tab').addEventListener('click', () => this._claimTab(true))
    if (!this.openFile) {
      if (!this.workspace.unopened) this._fileStarted = this._startFile()
    } else this._setOpenFile(this.openFile)
    this._claimTab()
  }

  /**
   * The Files panel's On the board section: a copy off the board goes in the
   * open file's folder (where Run's companions find it), or this browser's
   * files with none open; and what the board holds keeps Run's memory true.
   */
  _boardSection() {
    const board = () => `${this.device.kind}:${this.device.targetId}`
    this.boardSection = new BoardSection({
      device: this.device,
      newLibrary: () => this._newLibrary(),
      place: () => (this.openFile ? this._placeName(this.openFile) : t('files.thisBrowser')),
      copyOff: (name, bytes, open) => this._copyFromBoard(name, bytes, open),
      view: (name, bytes) => this._viewBoardFile(name, bytes),
      picture: (name, bytes) => this._showPicture(name, bytes),
      confirmDelete: (name) =>
        showModal({
          title: t('boardFiles.deleteTitle', { name, device: this.device.target?.name || t('device.generic') }),
          // a file on the SD card (/sd/...) is no module a program imports
          bodyHtml: t(isPython(name) && !name.startsWith('/sd/') ? 'boardFiles.deleteBodyHtml' : 'boardFiles.deleteOtherBodyHtml', { name, module: name.replace(/\.py$/i, '') }),
          confirmText: t('files.deleteConfirm'),
          cancelText: t('files.cancel'),
        }),
      listed: (names) => this.copiedFiles.present(board(), names),
      renamed: (from, to) => this.copiedFiles.renamed(board(), from, to),
      removed: (name) => this.copiedFiles.removed(board(), [name]),
    })
    return this.boardSection
  }

  /**
   * Run, for a library: the file copied to the board under its own name,
   * with the files it imports from its folder (as a program's companions),
   * and nothing run. Refused, saying why, for a name a program could not
   * import, one the board needs, one already on the board in other capitals,
   * and on a MicroPython or CircuitPython board, whose files are its own.
   */
  async _copyLibrary() {
    // One at a time: a second press while it copies does nothing.
    if (this._copying) return
    this._copying = true
    try {
      await this._copyLibraryNow()
    } finally {
      this._copying = false
    }
  }

  async _copyLibraryNow() {
    const f = this.openFile
    const name = baseName(f?.path || '')
    if (!this.device.isConnected) {
      toast({ kind: 'warn', title: t('usb.notConnectedTitle'), detail: t('usb.notConnectedDetail') })
      return
    }
    const notCopied = (detail) => toast({ kind: 'warn', title: t('libfile.notCopiedTitle', { file: name }), detail })
    if (this.device.targetId === 'generic') return notCopied(t('libfile.genericDetail'))
    // Only with the board at rest (Ctrl+Enter still reaches here while a program runs): nothing is stopped behind the student's back.
    if (this.device.state !== State.READY) return notCopied(t('libfile.busyDetail'))
    const store = f && (await this._storeFor(f, true))
    if (!store) return notCopied(t(f?.store === 'class' ? 'classroom.joinAgainToSave' : 'files.reopenDetail', { folder: f?.folder }))
    const code = this.workspace.pythonText
    const board = `${this.device.kind}:${this.device.targetId}`
    // The names on the board, to check this one against; unknown, nothing is written.
    const listed = await this.device.listFiles().catch(() => null)
    if (!listed) return notCopied(t('libfile.unreadDetail'))
    const onBoard = listed.filter((e) => !e.dir).map((e) => e.name)
    this.copiedFiles.present(board, onBoard)
    const problem = boardNameProblem(name, onBoard.filter((n) => n !== name))
    if (problem) {
      const taken = onBoard.find((n) => n !== name && n.toLowerCase() === name.toLowerCase())
      return notCopied(t(problem, { name: taken ?? name }))
    }
    let found
    try {
      found = await companionsOf(store, f.path, code)
      if (found.missing) throw new Error('a file it imports could not be read')
    } catch (err) {
      console.warn('companions', err)
      toast({ kind: 'warn', title: t('run.folderUnreadTitle'), detail: t('libfile.folderUnreadDetail') })
      found = { files: [], refused: [] }
    }
    if (found.refused.length) {
      toast({ kind: 'warn', title: t('run.notCopiedTitle'), detail: t('run.notCopiedDetail', { files: found.refused.join(', ') }) })
    }
    // The library itself always (Copy is asked for); what it imports when changed, as Run does.
    const files = [...this.copiedFiles.changed(board, found.files), { name, text: code }]
    for (const file of files) {
      if (!(await this.device.writeFile(file.name, file.text))) {
        toast({ kind: 'error', title: t('run.copyFailedTitle', { file: file.name }), detail: t('libfile.copyFailedDetail') })
        return
      }
      this.copiedFiles.copied(board, [file])
    }
    const said = t('libfile.copied', { file: name, where: this._libraryWhere(), module: name.replace(/\.py$/i, '') })
    this._setStatus(State.READY, said)
    this.terminal.say(said)
    if (this.boardSection?.open) this.boardSection.refresh()
  }

  /** A new library in the open file's folder (or this browser's files), opened in Python. */
  async _newLibrary() {
    if (!this._canWrite()) return
    const f = this.openFile
    const there = f && (await this._storeFor(f, true))
    // Beside the open file, or nowhere: never quietly somewhere else.
    if (f && !there) {
      toast({ kind: 'warn', title: t('libfile.newFailed'), detail: t(f.store === 'class' ? 'classroom.joinAgainToSave' : 'files.reopenDetail', { folder: f.folder }) })
      return
    }
    const store = there || this.stores.browser
    const storeKind = there ? f.store : 'browser'
    const dir = there && f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''
    const device = this._boardName()
    try {
      const path = await this._inTurn(async () => {
        const name = libraryName((await store.list(dir)).map((e) => e.name))
        const module = name.replace(/\.py$/, '')
        const path = dir ? `${dir}/${name}` : name
        // The words are the student's language; the code around them is Python.
        const words = { device, module }
        const hello = JSON.stringify(t('libfile.templateHello', words))
        await store.write(path, `# library\n# ${t('libfile.templateWhat', words)}\n# ${t('libfile.templateHow', words)}\n\n\ndef hello():\n    print(${hello})\n`)
        return path
      })
      if (!$('files-panel').hidden) await this._renderFiles()
      await this._openRef({ store: storeKind, path })
    } catch (err) {
      toast({ kind: 'error', title: t('libfile.newFailed'), detail: err.message })
    }
  }

  /** A file off the board, into the student's files under a free name; opened too, for a program. */
  /** A board's file as text, or null (said in a toast) when it is not text. */
  _boardText(name, bytes) {
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      toast({ kind: 'warn', title: t('boardFiles.notTextTitle', { name }), detail: t('boardFiles.notTextDetail') })
      return null
    }
  }

  /**
   * A file that is not a program (a log a program wrote) shown as it is, with
   * a way to copy it. `copy` is the place a copy would go, or none to offer.
   * Resolves true when the student chose to copy it.
   */
  _showFileText(name, text, place) {
    const cut = text.length > VIEW_MAX
    const body = text
      ? `${cut ? `<p>${tHtml('fileView.cut', { name })}</p>` : ''}<pre class="file-view">${escHtml(cut ? text.slice(0, VIEW_MAX) : text)}</pre>`
      : `<p>${tHtml('fileView.empty', { name })}</p>`
    return showModal({
      title: name,
      bodyHtml: body,
      confirmText: place ? t('fileView.copy', { place }) : t('fileView.close'),
      cancelText: place ? t('fileView.close') : undefined,
    }).then((ok) => !!place && ok)
  }

  async _viewBoardFile(name, bytes) {
    const text = this._boardText(name, bytes)
    if (text === null) return
    // Where a copy would go, by name only: no folder is asked for until one is made.
    const f = this.openFile
    const there = f && f.store !== 'browser' && this.stores[f.store]
    const place = this._placeName({ store: there ? f.store : 'browser', folder: there ? f.folder : null })
    // (a file on the SD card, /sd/log.txt, is copied by its own name)
    if (await this._showFileText(name, text, place)) await this._copyFromBoard(baseName(name), bytes, false)
  }

  /** A picture from the board (a BMP a program saved on the SD card), shown, with a way to download it. */
  async _showPicture(name, bytes) {
    const url = URL.createObjectURL(new Blob([bytes], { type: pictureType(name) }))
    try {
      await showModal({
        title: name,
        bodyHtml: `<img class="file-picture" src="${url}" alt="${escAttr(t('fileView.pictureAlt', { name }))}" />
          <p><a class="btn btn-small btn-ghost" href="${url}" download="${escAttr(baseName(name))}">${tHtml('fileView.download')}</a></p>`,
        confirmText: t('fileView.close'),
      })
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  async _viewEntry({ store, path }) {
    try {
      const text = await this._inTurn(() => this.stores[store].read(path))
      await this._showFileText(baseName(path), text, null)
    } catch (err) {
      toast({ kind: 'error', title: t('files.openFailed', { file: baseName(path) }), detail: err.message })
    }
  }

  async _copyFromBoard(name, bytes, open) {
    if (!this._canWrite()) return
    const text = this._boardText(name, bytes)
    if (text === null) return
    const f = this.openFile
    const there = f && (await this._storeFor(f, true))
    const store = there || this.stores.browser
    const storeKind = there ? f.store : 'browser'
    const dir = there && f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''
    try {
      const at = (n) => (dir ? `${dir}/${n}` : n)
      const { path, same } = await this._inTurn(async () => {
        const entries = (await store.list(dir)).filter((e) => e.kind === 'file')
        const taken = entries.map((e) => e.name)
        // A copy made before and not changed since is this copy: each click
        // does not make another (log_codebot2.txt, log_codebot3.txt ...).
        // (Not in a class: each read there is a request, and marks the file seen.)
        for (const n of storeKind === 'class' ? [] : earlierCopies(name, this.device.targetId, taken)) {
          if ((await store.read(at(n)).catch(() => null)) === text) return { path: at(n), same: true }
        }
        const path = at(copyName(name, this.device.targetId, taken))
        await store.write(path, text)
        return { path, same: false }
      })
      if (!$('files-panel').hidden) await this._renderFiles()
      const place = this._placeName({ store: storeKind, folder: there ? f.folder : null })
      if (open && isPython(path)) await this._openRef({ store: storeKind, path })
      else if (same) toast({ kind: 'info', title: t('boardFiles.sameTitle', { file: baseName(path) }), detail: t('boardFiles.sameDetail', { file: baseName(path), name, place }) })
      else toast({ kind: 'info', title: t('boardFiles.copiedTitle', { file: baseName(path) }), detail: t('boardFiles.copiedDetail', { file: baseName(path), place }) })
    } catch (err) {
      toast({ kind: 'error', title: t('boardFiles.copyFailed', { name }), detail: err.message })
    }
  }

  /** The first time: the program as it is becomes my_program.py in this browser. */
  async _startFile() {
    const path = await this._freePath(this.stores.browser, '', FIRST_FILE)
    const text = this._currentPython()
    let saved
    try {
      await this.stores.browser.write(path, text)
      saved = text
    } catch {
      // not written: the dot shows, and the next save tries again
    }
    this._setOpenFile({ store: 'browser', folder: null, path, saved })
  }

  /**
   * One file operation at a time, in order: saves, renames and deletes never
   * overlap, so a save cannot land in the middle of a rename or a delete.
   * Resolves with what `job` gives.
   */
  _inTurn(job) {
    const run = (this._fileQueue || Promise.resolve()).then(job, job)
    this._fileQueue = run.catch(() => {})
    return run
  }

  /** The store a file is in, open and allowed (a folder after a reload is allowed again from a click); null if not. */
  async _storeFor(f, ask) {
    if (f.store === 'browser') return this.stores.browser
    if (f.store === 'class') return this._classStore(f)
    const folder = this.stores.folder
    if (!folder) return null
    if (folder.name === f.folder) return folder
    if (!ask || (await folder.remembered()) !== f.folder || (await folder.reopen()) !== f.folder) return null
    this._warnUnread()
    return folder
  }

  /** The program changed: save it to its file a moment later. */
  _fileChanged() {
    this._refreshFile()
    this.learn.programChanged()
    if (this._blocked()) return
    clearTimeout(this._saveTimer)
    this._saveTimer = setTimeout(() => this._save(false), 750)
  }

  /**
   * Save the program to its file, if it differs from what is there, in turn
   * with other file operations. `ask` (from a click or a key) may ask to
   * allow the folder again. A save that fails says so in the bar, loudly,
   * until one works. Resolves true once the file holds the program.
   */
  _save(ask) {
    clearTimeout(this._saveTimer)
    return this._inTurn(() => this._write(ask))
  }

  /** _save's work, for a job already in turn. */
  async _write(ask) {
    // (Nor from a page that could not open the saved project: its file holds that program, kept.)
    if (this._blocked()) return false
    // The open file's program is still on its way to the screen (_openRef): nothing is written over it.
    if (this._holdSaves || this.workspace.holdsSave) return false
    const f = this.openFile
    if (!f) return true
    // Half typed, and the student saves or leaves: it is typed.
    if (ask) {
      await this.workspace.finish()
      if (this.openFile !== f) return false
    }
    // (In the middle of a change, a drag or a name half typed, what was done before it is saved, and the change once it is done.)
    const text = this._currentPython()
    this._rememberLayout(f, text)
    if (text === f.saved && !this._saveFailed) return this.workspace.inFile(), true
    const store = await this._storeFor(f, ask)
    let problem = store ? null : f.store === 'class' ? t('classroom.joinAgainToSave') : t('files.reopenDetail', { folder: f.folder })
    if (store) {
      try {
        await store.write(f.path, text)
      } catch (err) {
        problem = err.message
      }
    }
    if (this.openFile !== f) return !problem // another file opened meanwhile
    if (problem) {
      if (!this._saveFailed || ask) toast({ kind: 'error', title: t('files.saveFailed', { file: baseName(f.path) }), detail: problem })
      this._saveFailed = true
    } else {
      this._saveFailed = false
      this._setOpenFile({ ...f, saved: text })
      this.workspace.inFile()
    }
    this._refreshFile()
    return !problem
  }

  /**
   * Before another file takes the open one's place: save it. If it cannot be
   * saved, stay, unless the student chooses to leave its changes behind.
   */
  async _leaveFile() {
    if (!this._canWrite()) return false
    if (await this._save(true)) return true
    const f = this.openFile
    return showModal({
      title: t('files.unsavedTitle', { file: baseName(f.path) }),
      bodyHtml: t('files.unsavedBodyHtml', { file: baseName(f.path) }),
      confirmText: t('files.leaveAnyway'),
      cancelText: t('files.stay'),
    })
  }

  /**
   * Before the page reloads onto a new version: save the open file, and say,
   * a sentence each, what a reload would still cost (none: nothing).
   */
  async reloadCosts() {
    const costs = []
    await this.workspace.finish()
    const d = this.device
    if (d.isConnected && d.state === State.RUNNING) costs.push(t('update.costRunning'))
    if (d.isConnected && !d.simulating) costs.push(t('update.costBoard', { device: getTarget(d.targetId)?.name ?? t('update.board') }))
    if (this.openFile && !this._blocked() && !(await this._save(false).catch(() => false))) costs.push(t('update.costFile', { file: baseName(this.openFile.path) }))
    return costs
  }

  /** A copy of a file, to the computer's Downloads: the open one as it is now, saved first. */
  async _downloadEntry(store, path) {
    if (this.openFile?.store === store && this.openFile.path === path) await this._save(true)
    try {
      download(baseName(path), await this.stores[store].read(path), /\.py$/i.test(path) ? 'text/x-python' : 'text/plain')
    } catch (err) {
      toast({ kind: 'error', title: t('files.openFailed', { file: baseName(path) }), detail: err.message })
    }
  }

  /** Ctrl+S, or the bar's button after a failed save: save now, and say so. */
  async _saveNow() {
    if (await this._save(true)) {
      const f = this.openFile
      toast({ kind: 'info', title: t('files.savedTitle'), detail: t('files.savedDetail', { file: f.path, folder: this._placeName(f) }) })
    }
  }

  /** Share: a panel with a link that holds the program and the files it imports (share-panel.js). */
  async _share() {
    try {
      await this.workspace.finish()
      const { sharePanel } = await import('./share-panel.js')
      await sharePanel(this)
    } catch (err) {
      console.warn('share', err)
      toast({ kind: 'error', title: t('share.failedTitle'), detail: t('share.failedDetail') })
    }
  }

  /**
   * A shared project, where the address holds one: shown, and opened as a new
   * copy if the student says so (share-panel.js). True once it is open.
   * One at a time, and only once the page's own file is on show.
   */
  _openShared() {
    if (!isShared(location.hash)) return Promise.resolve(false)
    const run = (this._sharing || Promise.resolve()).then(async () => {
      if (!isShared(location.hash)) return false
      try {
        await Promise.allSettled([this._fileStarted, this._tabKnown, this._classReady])
        const { openShared } = await import('./share-panel.js')
        return await openShared(this)
      } catch (err) {
        console.warn('shared', err)
        toast({ kind: 'error', title: t('shared.failedTitle'), detail: t('shared.failedDetail') })
        return false
      }
    })
    this._sharing = run
    return run
  }

  _placeName(f) {
    return f.store === 'browser' ? t('files.thisBrowser') : f.store === 'class' ? t('classroom.myClass') : f.folder
  }

  /** The class store, for a file of the student signed in (or whose session lapsed) here; else null. */
  _classStore(f) {
    return this.classroom?.who && this.classroom.who === f.folder ? this.stores.class : null
  }

  /** The store new files go in, beside the open file: its own, where it is open here, else this browser's. */
  _kindBeside(f) {
    if (f?.store === 'folder' && this.stores.folder?.name === f.folder) return 'folder'
    if (f?.store === 'class' && this._classStore(f)) return 'class'
    return 'browser'
  }

  /**
   * One tab of this browser edits at a time: they share the saved program
   * and the open file, so two would write over each other. The first holds
   * a lock; another only shows the program, with a button to edit there
   * instead, which takes the lock (the first tab then only shows).
   */
  _claimTab(take = false) {
    // Settled once it is known whether this tab is the one editing.
    let known
    this._tabKnown = new Promise((resolve) => (known = resolve))
    // An old starter gives way in either tab, and before a Run: the one that only shows runs programs too.
    let opened
    this._beforeRun(new Promise((resolve) => (opened = resolve)))
    const renew = () => this._judgeOpen().finally(opened)
    if (!navigator.locks) {
      known()
      return renew().then(() => this._settleCopies())
    }
    navigator.locks
      .request(TAB_LOCK, take ? { steal: true } : { ifAvailable: true }, (lock) => {
        if (!lock) {
          this._setReadOnly(true)
          known()
          renew()
          return
        }
        // Taken from another tab: start again from what that tab saved.
        if (take) location.reload()
        else {
          this._setReadOnly(false)
          known()
          renew().then(() => this._settleCopies())
        }
        return new Promise(() => {}) // held while this tab is open
      })
      .catch(() => {
        this._setReadOnly(true) // another tab took it
        known()
        opened()
      })
  }

  /**
   * Nothing may be written from this page: another tab is the one editing, or
   * the saved program could not be opened here (workspace restore).
   */
  _blocked() {
    return this._readOnly || !!this.workspace.unopened
  }

  /** False, and says why, where nothing may be written from this page. */
  _canWrite() {
    if (this.workspace.unopened) {
      toast({ kind: 'warn', title: t('unopened.offTitle'), detail: t({ newer: 'unopened.newerOff', missing: 'unopened.missingOff' }[this.workspace.unopened] || 'unopened.brokenOff') })
      return false
    }
    if (!this._readOnly) return true
    toast({ kind: 'warn', title: t('tabs.elsewhereTitle'), detail: t('tabs.elsewhereBody') })
    return false
  }

  _setReadOnly(on) {
    this._readOnly = on
    this.workspace.readOnly = on
    $('tab-elsewhere').hidden = !on
    this._refreshLock()
  }

  /**
   * The files and the view are out of reach while nothing may be written; the
   * view too while the blocks get ready (_converterIn).
   */
  _refreshLock() {
    const on = this._blocked()
    if (on) clearTimeout(this._saveTimer)
    $('btn-files').disabled = on
    $('btn-view').disabled = on || !!this._converterWaits || this._library
    // Why the switch is off for a library.
    if (this._library) $('btn-view').title = t('libfile.noBlocks')
    else $('btn-view').removeAttribute('title')
    if (on && this.filesPanel) this._toggleFiles(false)
  }

  /**
   * The saved program could not be opened here: a card over the program says
   * so and stays. Saved by a newer version: reload (offline, once back online).
   * A part of the app it needs did not load: check the connection and reload.
   * Opened by no version: start over, its copy kept.
   */
  _showUnopened(why) {
    if (why === 'newer') {
      this._unopenedCard('unopened.title', t('unopened.detail'), { label: t('unopened.reload'), run: () => location.reload() })
    } else if (why === 'missing') {
      this._unopenedCard('unopened.missingTitle', t('unopened.missingDetail'), { label: t('unopened.reload'), run: () => location.reload() })
    } else if (this.workspace.copyKept) {
      this._unopenedCard('unopened.brokenTitle', t('unopened.brokenDetail'), this._startOverAction())
    } else {
      // No copy could be kept (storage full, or too many): Start over waits until the text is safe (_secureUnopened).
      this._unopenedCard('unopened.brokenTitle', t('unopened.keeping'), null)
    }
    this._refreshLock()
  }

  /**
   * Nothing saved, but a file open from the last visit: the program is that
   * file's. A file with nothing of the student's in it (blankProgram) gets the starter, as before. A
   * file that cannot be read now (its folder not allowed again yet, its class
   * not joined) is not kept open under the starter, which a later save would
   * put over it: a new file in this browser holds the starter instead, and the
   * real one opens from Files once it can be read.
   */
  async _openFromFile(starter) {
    const f = this.openFile
    let text = null
    try {
      const store = f && (await this._storeFor(f, false))
      if (store) text = await this._inTurn(() => store.read(f.path))
    } catch {
      text = null
    }
    if (typeof text === 'string' && !blankProgram(text) && (await this._openRef(f, { text, left: true }).catch(() => false))) return
    starter()
    if (typeof text === 'string' && blankProgram(text)) return // blank: the starter is its program
    await this._startFile()
  }

  /**
   * The first visit after a version that kept only the blocks of a typed file:
   * they may say something else than it does. The file is then the program, as
   * it was last saved, and blocks changed since are kept as a file beside it.
   * Until that is written and read back nothing else is, and where it cannot
   * be, the blocks stay the program, as that version had them. All of it is one
   * job in turn: a save, or a file opened, asked for meanwhile comes after it.
   */
  async _fromEarlier() {
    const ws = this.workspace
    const f = this.openFile
    if (!ws.fromEarlier || ws.mode === 'text' || !f || typeof f.saved !== 'string' || blankProgram(f.saved) || this._blocked()) return
    if (sameUnderHeader(this._blocksPython(), f.saved)) return
    ws.holdsSave = true
    return this._inTurn(() => this._settleEarlier(f))
  }

  /** _fromEarlier's work, for a job already in turn. */
  async _settleEarlier(f) {
    const ws = this.workspace
    try {
      // (The switch to Python is off meanwhile: it would leave the blocks' program to be saved over the file.)
      if (!(await this._locked(() => this._fileWins(f)))) return
      ws.emptyCanvas()
      ws.setMode('text', f.saved)
      await this._toggleView()
    } catch (err) {
      console.warn('blocks', err)
    } finally {
      ws.holdsSave = false
      ws.save()
    }
  }

  /** Whether the open file is the program, and not the blocks an earlier version left on show: with what only those say kept beside it. */
  async _fileWins(f) {
    const ws = this.workspace
    // A file blocks wrote: those on show are the same program, worked on since.
    // (Only blocks that version kept say what it knew: this one's own are made from the file.)
    const kept = this._layouts()[this._layoutKey(f)]
    const layout = kept?.python === f.saved ? this._pythonOf(kept.blocks) : null
    if (layout !== null && sameUnderHeader(layout, f.saved)) return false
    if (!(await loadConverter().then(() => converterLoaded(), () => false))) {
      // No way to blocks from the file (offline): the blocks stay, and the file as it was typed is kept.
      await this._keepBeside(f, f.saved, 'files.typedKept')
      return false
    }
    const file = this.blocksFromPython(f.saved)
    if (file.ok && (!file.state.typedProgram || this._blocksWrote(f.saved, file.state))) return false
    for (let theirs = null; theirs !== this._blocksPython(); ) {
      // (Changed while it was being kept: kept again.)
      theirs = this._blocksPython()
      if (layout !== this._pythonOf(Blockly.serialization.workspaces.save(ws.workspace)) && !(await this._keepBeside(f, theirs))) return false
      if (this.openFile?.path !== f.path || ws.mode === 'text') return false
    }
    return true
  }

  /** Whether blocks wrote a file, all but its blank lines: with a stack loose on the canvas, its blocks are not laid out as those they come back as. */
  _blocksWrote(python, { typedProgram, ...state }) {
    const lines = (text) => text.split(/\r?\n/).map((line) => line.trimEnd()).filter(Boolean).join('\n')
    const made = HEADER_COMMENT(python.split(/\r?\n/, 1)[0].replace(/^#\s?/, '')) ? this._pythonOf(state) : null
    return made !== null && sameUnderHeader(lines(made), lines(python))
  }

  /** The Python a file's kept blocks write once on show (typed.js settle), or null where they do not load. */
  _pythonOf(state) {
    const ws = new Blockly.Workspace()
    try {
      loading(() => Blockly.serialization.workspaces.load(state, ws))
      settle(ws)
      return generatePython(ws, this.workspace.targetId)
    } catch {
      return null
    } finally {
      ws.dispose()
    }
  }

  /** `python` as a file of its own in this browser, for the student to compare with the open one: true once it is there. For a job already in turn. */
  async _keepBeside(f, python, said = 'files.blocksKept') {
    const { browser } = this.stores
    const name = fileNameFor(t('unopened.recoveredName', { name: baseName(f.path).replace(/\.py$/i, '') }), 'py')
    const read = (path) => browser.read(path).catch(() => null)
    let over = false
    const keep = async () => {
      // (There already, from a visit that ended before this was settled.)
      if ((await read(name)) === python) return name
      const path = await this._freePath(browser, '', name)
      if (over) return null // no longer in turn: the name may be another file's by now
      await browser.write(path, python)
      return (await read(path)) === python ? path : null
    }
    // A write that never answers (storage in trouble) counts as not written.
    const path = await Promise.race([keep().catch(() => null), new Promise((no) => setTimeout(() => no(null), 5000))])
    over = true
    if (path) toast({ kind: 'info', title: t(`${said}Title`), detail: t(`${said}Detail`, { name: baseName(f.path), file: path }) })
    return !!path
  }

  /**
   * The card over the program: a title, words, its actions (one, two, or a
   * single one or none), and, given `text`, that text in a box to copy by hand.
   */
  _unopenedCard(title, detail, action, { second = null, text = null } = {}) {
    const card = $('save-unopened')
    card.querySelector('h2').textContent = t(title)
    card.querySelector('p').textContent = detail
    const box = card.querySelector('textarea')
    box.hidden = text === null
    if (text !== null) box.value = text
    const [first, other] = card.querySelectorAll('button')
    for (const [button, a] of [[first, action], [other, second]]) {
      button.hidden = !a
      if (a) {
        button.textContent = a.label
        button.onclick = a.run
      }
    }
    card.hidden = false
  }

  _startOverAction() {
    return { label: t('unopened.startOver'), run: () => this.workspace.startOver() }
  }

  /**
   * A saved program no version opens, of which no copy could be kept: before
   * Start over may write over it, its text goes into a file in this browser,
   * or failing that to the student as a download. Until one of them is done,
   * the page stays as it is, writing nothing.
   */
  async _secureUnopened() {
    const ws = this.workspace
    if (ws.unopened !== 'broken' || ws.copyKept) return
    const raw = ws.unopenedRaw
    try {
      // (Not in turn with saves: none run while the page is blocked, and a write
      // that never answers must not hold up every save after Start over.)
      const kept = (async () => {
        const path = await this._freePath(this.stores.browser, '', t('unopened.damagedFile'))
        await this.stores.browser.write(path, raw)
        if ((await this.stores.browser.read(path)) !== raw) throw new Error('not written')
        return path
      })()
      // A write that never answers (storage in trouble) counts as not written.
      const path = await Promise.race([kept, new Promise((_, no) => setTimeout(() => no(new Error('no answer')), 5000))])
      ws.copyKept = true
      this._unopenedCard('unopened.brokenTitle', t('unopened.keptAsFile', { file: path }), this._startOverAction())
    } catch {
      this._offerDownload(raw)
    }
  }

  /**
   * The damaged save's text, to download: Start over only once the student
   * says the file saved (a save dialog can be cancelled, or a school's
   * Chromebook may not allow downloads). Until then, its text is on the card
   * to copy by hand.
   */
  _offerDownload(raw, again = false) {
    const file = t('unopened.damagedFile')
    const ask = () =>
      this._unopenedCard('unopened.brokenTitle', t('unopened.didItSave', { file }), {
        label: t('unopened.savedYes'),
        run: () => {
          this.workspace.copyKept = true
          this._unopenedCard('unopened.brokenTitle', t('unopened.downloaded', { file }), this._startOverAction())
        },
      }, { second: { label: t('unopened.savedNo'), run: () => this._offerDownload(raw, true) } })
    this._unopenedCard('unopened.brokenTitle', t(again ? 'unopened.notSaved' : 'unopened.noRoom'), {
      label: t('unopened.download'),
      run: () => {
        download(file, raw, 'text/plain')
        ask()
      },
    }, again ? { text: raw } : {})
  }

  /**
   * Saved programs an older visit could not open (workspace copies), settled
   * once this tab is the one editing: the copy brought back into an empty
   * browser is saved again; one the saved program already is goes; any other
   * this version opens becomes a file of its own in this browser, never put
   * over anything. A copy no version here opens yet stays.
   */
  async _settleCopies() {
    const ws = this.workspace
    if (this._blocked()) return
    if (ws.restoredCopy) {
      ws.save()
      if (ws.isSaved()) ws.dropCopy(ws.restoredCopy)
      ws.restoredCopy = null
    }
    for (const copy of ws.copies()) {
      if (copy.raw === ws.openedRaw) {
        ws.dropCopy(copy.key)
        continue
      }
      const got = ws.pythonOfCopy(copy.raw)
      if (!got) continue
      try {
        const path = await this._inTurn(async () => {
          const path = await this._freePath(this.stores.browser, '', fileNameFor(t('unopened.recoveredName', { name: got.name }), 'py'))
          await this.stores.browser.write(path, got.python)
          if ((await this.stores.browser.read(path)) !== got.python) throw new Error('not written')
          return path
        })
        ws.dropCopy(copy.key)
        if (!$('files-panel').hidden) this.filesPanel.render()
        toast({ kind: 'info', title: t('unopened.recoveredTitle'), detail: t('unopened.recoveredDetail', { file: path }) })
      } catch {
        // not written: the copy stays, and is tried again next time
      }
    }
  }

  _setOpenFile(file, { remember = true } = {}) {
    this.openFile = file
    // The offer to save a shared project in a folder is about the one on show (share-panel.js).
    const shared = this.sharedOffer
    if (shared && !(file?.store === 'browser' && (file.path === shared.top || file.path.startsWith(`${shared.top}/`)))) {
      shared.close()
      this.sharedOffer = null
    }
    if (this._blocked()) return this._refreshFile()
    if (remember) this._rememberOpenFile()
    if (file) this.workspace.rename(baseName(file.path).replace(/\.py$/i, ''))
    this.filesPanel.setCurrent(file)
    this._refreshFile()
    this._libraryNote()
    this._refreshModules()
  }

  /** The next visit begins with the open file. */
  _rememberOpenFile() {
    if (this._blocked()) return
    try {
      if (this.openFile) localStorage.setItem(OPEN_FILE, JSON.stringify(this.openFile))
      else localStorage.removeItem(OPEN_FILE)
    } catch {
      // storage blocked: the file is forgotten on reload, nothing worse
    }
  }

  /** The open file's name in the bar, with a dot while the program differs from it, and a loud button while saving fails. */
  _refreshFile() {
    const f = this.openFile
    $('file-name').textContent = f ? baseName(f.path) : ''
    $('btn-files').title = f ? t('files.buttonTitle', { place: `${this._placeName(f)}/${f.path}` }) : t('files.label')
    $('btn-files').setAttribute('aria-label', f ? t('files.buttonLabel', { file: baseName(f.path) }) : t('files.label'))
    $('file-dirty').hidden = !f || (!this._saveFailed && this._currentPython() === f.saved)
    const again = $('btn-save-again')
    again.hidden = !this._saveFailed
    again.textContent = f?.store === 'folder' ? t('files.allowAgain', { folder: f.folder }) : f?.store === 'class' && !this.classroom?.joined ? t('classroom.rejoin') : t('files.saveAgain')
    $('editor-bar').classList.toggle('is-failed', !!this._saveFailed)
  }

  async _toggleFiles(show = $('files-panel').hidden) {
    $('files-panel').hidden = !show
    $('btn-files').setAttribute('aria-expanded', String(show))
    this.workspace.resize()
    if (show) await this._renderFiles()
  }

  async _renderFiles() {
    await this.filesPanel.render()
    this._refreshModules()
  }

  /**
   * The functions of the other Python files beside the open program
   * (blocks/modules.js), for the Functions category and for Python back to
   * blocks: the ones a program could import (safety.py, not main.py or a
   * name the board keeps for itself). None with no file open, or when the
   * folder cannot be read.
   */
  _refreshModules(f = this._modulesFile ?? this.openFile, store = f && this.stores[f.store]) {
    const done = this._readModules(f, store).finally(() => {
      if (this._modulesPending === done) this._modulesPending = null
    })
    this._modulesPending = done
    return done
  }

  /** _refreshModules's work: the folder's files read, and the newest ask's given to blocks/modules.js. */
  async _readModules(f, store) {
    const asked = (this._modulesAsked = (this._modulesAsked || 0) + 1)
    let files = []
    try {
      if (f && store) {
        const dir = f.path.includes('/') ? f.path.slice(0, f.path.lastIndexOf('/')) : ''
        const own = baseName(f.path)
        // A class's files: only what this computer has already, since a read there marks the file seen; so its list is not asked for again.
        const entries = (await store.list(dir, { kept: true })).filter((e) => e.kind === 'file' && copyable(e.name) && e.name !== own)
        const text = (e) => (store.peek ? store.peek(e.path) : store.read(e.path))
        files = (await Promise.all(entries.map(async (e) => ({ name: e.name, text: await text(e) })))).filter((x) => typeof x.text === 'string')
      }
    } catch (err) {
      console.warn('modules', err)
    }
    // A later ask (another file opened meanwhile) has the last word.
    if (asked === this._modulesAsked) setModules(files)
  }

  /** A name like `name` that is not yet taken in `dir`: blink.py, then blink-2.py. */
  async _freePath(store, dir, name) {
    const [stem, ext] = name.match(/^(.*?)(\.[^.]*)?$/).slice(1)
    for (let n = 1; ; n++) {
      const path = `${dir ? `${dir}/` : ''}${n === 1 ? stem : `${stem}-${n}`}${ext || ''}`
      if (!(await store.exists(path))) return path
    }
  }

  /**
   * Work on another file: this one is saved first; the other opens in the
   * view the student is in (as blocks, the way it was left when its Python is
   * unchanged; else from its Python, which stays Python at a line that does
   * not parse). A file whose imports name another board switches to it, and
   * one that names none to the board on USB (_followBoard). `view`: open it in
   * that view instead ('blocks' or 'python'); `board`: the board it is for,
   * where its imports name none.
   */
  async _openRef(ref, options = {}) {
    // The page already names this file as open (the last visit's), but its
    // program is not on show yet: until it is, no save may reach it, or the
    // canvas as it is would be written over the file.
    const ahead = options.left && this.openFile?.store === ref.store && this.openFile?.path === ref.path
    if (ahead) this._holdSaves = (this._holdSaves || 0) + 1
    try {
      return await this._openRefNow(ref, options)
    } finally {
      if (ahead) this._holdSaves--
      // (Whatever went wrong on the way, the file open is the one the next visit begins with.)
      this._rememberOpenFile()
    }
  }

  async _openRefNow(ref, { text, left = false, view = null, board = null } = {}) {
    if (!this._canWrite()) return false
    const f = { store: ref.store, folder: ref.store === 'browser' ? null : (this.stores[ref.store]?.name ?? null), path: ref.path }
    // In blocks, the file may become blocks from its Python: the way back comes
    // in before the open file is left, never between leaving it and the swap,
    // where edits made meanwhile would miss its save (offline, it opens as
    // Python). An empty file needs none.
    // In blocks, or in a library opened from blocks (Python only for it): the file opens as blocks.
    const wantBlocks = view ? view !== 'python' : this.view !== 'python' || !!this._libraryLeftBlocks
    if (wantBlocks && !(typeof text === 'string' && !text.trim()) && !isLibrary(text)) {
      await this._converterIn()
      // Left already by the caller: what changed in the open file during the wait is saved to it.
      if (left && this.openFile && (this.openFile.store !== f.store || this.openFile.path !== f.path)) await this._save(false)
    }
    if (!left && !(await this._leaveFile())) return false
    const store = await this._storeFor(f, true)
    try {
      // In turn with saves: a file is never read while it is being written.
      if (text === undefined) text = await this._inTurn(() => store.read(f.path))
    } catch (err) {
      toast({ kind: 'error', title: t('files.openFailed', { file: baseName(f.path) }), detail: err.message })
      return false
    }
    const followed = this._followBoard(text, board)
    this._typedBack = null
    this._saveFailed = false
    const ws = this.workspace
    const kept = this._layoutFor(f, text)
    const missing = await this._librariesFor(`${text}\n${JSON.stringify(kept || null)}`)
    // Its folder's other files first, so a call of one of their functions comes back as its block.
    // (A refresh meanwhile, from the files list, reads this file's folder too.)
    this._modulesFile = f
    try {
      await this._refreshModules(f, store)
      while (this._modulesPending) await this._modulesPending
    } finally {
      if (this._modulesFile === f) this._modulesFile = null
    }
    // Blocks of a library whose part did not load cannot be laid out: the file opens from its Python instead.
    let layout = kept && !librariesIn(JSON.stringify(kept)).some((id) => missing.includes(id)) ? kept : null
    // The blocks as the file was left; on a layout that will not load, none: never a half-loaded canvas under an open file.
    const laidOut = () => {
      try {
        loading(() => Blockly.serialization.workspaces.load(layout, ws.workspace))
        // (Blocks an earlier version kept for a typed file may say something else than it does.)
        if (sameUnderHeader(this._blocksPython(), text)) {
          ws.check.start()
          return true
        }
      } catch (err) {
        console.warn('layout', err)
      }
      ws.emptyCanvas()
      layout = null
      return false
    }
    // Kept for the next visit only once it is on show: one the page could not open must not meet it again.
    this._setOpenFile({ ...f, saved: text }, { remember: false })
    // A library is always Python: as blocks its first line would go (libfile.noBlocks).
    this._libraryLeftBlocks = isLibrary(text) && wantBlocks
    if (!wantBlocks || isLibrary(text)) {
      // The blocks behind it, for the way back: as it was left, or none yet.
      if (!layout || !laidOut()) ws.emptyCanvas()
      ws.setMode('text', text)
      this.pythonEditor.value = text
      this.pythonEditor.focus()
    } else if (layout && laidOut()) {
      ws.setMode('blocks')
      this._typedBack = { text, python: this._blocksPython() }
    } else {
      let result
      try {
        // An empty file needs no converter to be no blocks.
        result = text.trim() || converterLoaded() ? this.blocksFromPython(text) : { ok: true, state: { blocks: { languageVersion: 0, blocks: [] } } }
        if (result.ok) {
          ws.setMode('blocks')
          ws.emptyCanvas()
          ws.replaceBlocks(result.state)
          ws.workspace.cleanUp()
          this._typedBack = { text, python: this._blocksPython() }
          this._drawn()
        }
      } catch (err) {
        // The file is the open one by now: its own program is shown, whatever went wrong, never the last one's.
        console.warn('blocks', err)
        result = { ok: false, tooMuch: true }
      }
      if (result.ok) {
        // as blocks
      } else if (result.differs) {
        this._showPython(text)
      } else if (result.tooMuch) {
        this._typedBack = null
        ws.emptyCanvas()
        ws.setMode('text', text)
        this.pythonEditor.value = text
        toast({ kind: 'info', title: t('text.tooMuchTitle'), detail: t('text.tooMuchDetail') })
      } else if (result.unavailable) {
        // No way to blocks (offline): the file opens as its Python, as it is.
        ws.emptyCanvas()
        ws.setMode('text', text)
        this.pythonEditor.value = text
        toast({ kind: 'info', title: t('text.noConverterTitle'), detail: t('files.openedAsPython') })
      } else {
        ws.setMode('text', text)
        this.pythonEditor.showLine(result.line)
        toast({ kind: 'error', title: t('text.notParsedTitle'), detail: t('text.notParsedDetail', { line: result.line }) })
      }
    }
    this._rememberOpenFile()
    this._newOpen()
    if (!this._renewStarter(text)) this._beforeRun(this._warnTakeOff())
    ws.save()
    this._refreshFile()
    // The simulator loads the file's board, now that its program is in.
    if (followed) await this._simFollowsBoard()
    return true
  }

  /** The program on show, as this visit began or once its board is the one: an old starter gives way, or its take off is told. */
  async _judgeOpen() {
    if (!(await this._renewOpenStarter())) await this._warnTakeOff()
  }

  /** Another program is open: what was said of the last one goes, and this one may be told of once. */
  _newOpen() {
    this.takeOffNotice?.close()
    this.takeOffNotice = null
    this._opened = { told: false }
  }

  /**
   * A CodeAIR program that can start the propellers and has no beep in it
   * (take-off.js), wherever its file is: said once each time it opens, before
   * a Run, and nothing of it is changed. Its own files that it imports are
   * read too, as Run would copy them; a Run waits a second for them at the
   * most, since a folder can be slow. While one it imports cannot be read (after
   * a reload, a folder not allowed again, or a class not loaded, not joined or
   * out of reach), nothing is said: it is looked at again once they are back,
   * and at a Run (_warnUnread).
   */
  async _warnTakeOff() {
    const opened = (this._opened ??= { told: false })
    const look = async () => {
      const code = this._currentPython()
      const f = this.openFile
      let files = []
      let unread = false
      try {
        if (f) {
          const found = await companionsOf(await this._storeFor(f, false), f.path, code)
          files = found.files
          unread = found.missing || found.old
        }
      } catch {
        unread = [...importsOf(code)].some((name) => copyable(`${name}.py`)) // one may be the student's own
      }
      // Another program meanwhile, or told already: nothing to say of this one.
      if (opened !== this._opened || opened.told || this.workspace.targetId !== 'codeair') return
      opened.unread = unread
      if (unread || !fliesWithNoBeep(this._currentPython(), ...files.map((x) => x.text))) return
      opened.told = true
      this.takeOffNotice = notice({ kind: 'warn', title: t('takeOff.noBeepTitle'), detail: t('takeOff.noBeepDetail'), actions: [{ label: t('modal.ok') }] })
    }
    if (this.workspace.targetId !== 'codeair') this.takeOffNotice?.close()
    if (this.workspace.targetId !== 'codeair' || this.workspace.unopened || opened.told) return
    const looked = look().catch((err) => console.warn('take off', err)) // never in the way of the program
    await Promise.race([looked, new Promise((resolve) => setTimeout(resolve, 1000))])
  }

  /** The open program's folder or class is back, or it is about to run: its take off is looked at again, if its files could not be read. */
  _warnUnread() {
    if (this._opened?.unread) this._beforeRun(this._warnTakeOff())
  }

  /** The same, for the program this visit began with: judged with its file's own text, and left alone if that cannot be read. True if it was replaced. */
  async _renewOpenStarter() {
    const f = this.openFile
    if (!f) return this._renewStarter()
    if (f.store !== 'browser') return false
    try {
      const text = await this._inTurn(() => this.stores.browser.read(f.path))
      if (typeof text === 'string' && this.openFile?.path === f.path && this.openFile.store === f.store) return this._renewStarter(text)
    } catch {
      // not read: the program stays as it is
    }
    return false
  }

  /**
   * A starter program from before starters waited for button 0, untouched, gives
   * way to today's, and the student is told (workspace renewStarter). Only in
   * this browser's own files: one in a folder on the computer or in a class is
   * left as it is. In a tab that only shows, the program on show is replaced and
   * nothing is written. `fileText`: what the open file holds, a new one having none.
   * True if it was replaced.
   */
  _renewStarter(fileText = null) {
    if (this.workspace.unopened || (this.openFile && this.openFile.store !== 'browser')) return false
    if (!this.workspace.renewStarter(fileText)) return false
    if (this.workspace.mode === 'text') this.pythonEditor.value = this.workspace.pythonText
    this._typedBack = null
    // It stays until read: a page still loading its simulator would outlast a toast.
    this.starterNotice?.close()
    this.starterNotice = notice({
      kind: 'info',
      title: t('starter.renewedTitle'),
      detail: t('starter.renewedDetail', { device: getTarget(this.workspace.targetId)?.name }),
      actions: [{ label: t('modal.ok') }],
    })
    return true
  }

  /**
   * The simulator swapped to the board picked, when it is running another.
   * Only the simulator: the program on show stays as it is (the device menu's
   * switch would put a board's starter on an empty canvas, and an open file
   * can have no blocks). The board is read after any wait, so a file opened
   * meanwhile sets the board the simulator ends on.
   */
  async _simFollowsBoard() {
    if (this._simStarting) await this._simStarting
    const board = this.pickedTarget || this.workspace.targetId
    if (!this.device.simulating || this.device.targetId === board) return
    await this.device.disconnect()
    await this._useSim({ show: false })
  }

  /** The board on USB, which is the one a Run goes to; null with none, on the simulator, or for one the editor has no blocks for. */
  _boardOnUsb() {
    const id = this.device.isConnected && !this.device.simulating && this.device.targetId
    return id && getTarget(id)?.supported ? id : null
  }

  /**
   * The board a program's imports name, or else `said` (a shared project's own), or else the one on USB, if
   * it is not the one picked: switch to it (not while another board is on USB).
   * Returns the board switched to, for the simulator to load once the file is
   * open; else null.
   */
  _followBoard(text, said = null) {
    const named = boardOfPython(text) || said
    const usb = this._boardOnUsb()
    const board = named || usb
    if (!board || board === this.workspace.targetId) return null
    const name = getTarget(board)?.name
    if (usb && usb !== board) {
      toast({ kind: 'warn', title: t('files.otherBoardTitle', { device: name }), detail: t('pick.otherDetail', { device: getTarget(this.device.targetId)?.name }) })
      return null
    }
    this.pickedTarget = board
    localStorage.setItem(PICKED_DEVICE, board)
    this.workspace.setTarget(board)
    this._renderDevicePicker()
    this._refreshDeviceChip()
    toast({ kind: 'info', title: t('switched.title', { device: name }), detail: named ? t('files.boardFromFile', { device: name }) : undefined })
    return board
  }

  /** Make a file (empty, and open it) or a folder; null, or what went wrong. */
  async _createEntry(storeKind, path, kind) {
    if (!this._canWrite()) return t('tabs.elsewhereTitle')
    const store = this.stores[storeKind]
    // A file the running mission works in is made in the mission's folder, wherever it was asked for,
    // so its chapter takes the student's file (and the one already there is opened, not made again).
    const mission = kind === 'file' ? this.learn.journey.fileFor?.(baseName(path)) : null
    if (mission && mission !== path) {
      if (!(await this._leaveFile())) return t('files.notLeft')
      try {
        if (!(await store.exists(mission))) {
          const folder = mission.slice(0, mission.lastIndexOf('/'))
          if (!(await store.exists(folder))) await store.mkdir(folder)
          await store.write(mission, '')
        }
      } catch (err) {
        return err.message
      }
      await this._openRef({ store: storeKind, path: mission }, { left: true })
      this.learn.event('file-created', baseName(mission))
      return null
    }
    if (await store.exists(path)) return t('files.exists', { name: baseName(path) })
    // A new file opens at once: the open one is saved first (or left by choice).
    if (kind === 'file' && !(await this._leaveFile())) return t('files.notLeft')
    try {
      if (kind === 'dir') await store.mkdir(path)
      else await store.write(path, '')
    } catch (err) {
      return err.message
    }
    if (kind === 'file') {
      await this._openRef({ store: storeKind, path }, { text: '', left: true })
      this.learn.event('file-created', baseName(path))
    }
    return null
  }

  /** Rename a file or folder, in turn with saves, the open file following it; null, or what went wrong. */
  _renameEntry(storeKind, from, to) {
    if (!this._canWrite()) return Promise.resolve(t('tabs.elsewhereTitle'))
    const store = this.stores[storeKind]
    clearTimeout(this._saveTimer)
    return this._inTurn(async () => {
      await this._write(true)
      try {
        await store.rename(from, to)
      } catch (err) {
        return err.taken ? t('files.exists', { name: baseName(to) }) : err.message
      }
      const f = this.openFile
      if (f?.store === storeKind && (f.path === from || f.path.startsWith(`${from}/`))) {
        const path = to + f.path.slice(from.length)
        this._moveLayout(f, { ...f, path })
        this._setOpenFile({ ...f, path })
        const run = this._readying
        if (run?.file?.store === storeKind && run.file.path === f.path) run.file = this.openFile
      }
      this._moveFromLink(this._refIn(storeKind, from), this._refIn(storeKind, to))
      return null
    })
  }

  async _removeEntry(storeKind, path, kind) {
    if (!this._canWrite()) return
    const ok = await showModal({
      title: t(kind === 'dir' ? 'files.deleteFolderTitle' : 'files.deleteTitle', { name: baseName(path) }),
      bodyHtml: t(kind === 'dir' ? 'files.deleteFolderBodyHtml' : 'files.deleteBodyHtml', { name: baseName(path) }),
      confirmText: t('files.deleteConfirm'),
      cancelText: t('files.cancel'),
    })
    if (!ok) return
    const store = this.stores[storeKind]
    clearTimeout(this._saveTimer)
    // In turn with saves: none waiting can write the open file back after it is gone.
    const gone = await this._inTurn(async () => {
      try {
        await store.remove(path)
      } catch (err) {
        toast({ kind: 'error', title: t('files.deleteFailed', { name: baseName(path) }), detail: err.message })
        return false
      }
      this._moveFromLink(this._refIn(storeKind, path), null)
      const f = this.openFile
      const open = f?.store === storeKind && (f.path === path || f.path.startsWith(`${path}/`))
      if (open) {
        this._saveFailed = false
        this._setOpenFile(null)
      }
      return open
    })
    if (gone) {
      // The open file went: work on another Python file there, or a new my_program.py.
      const next = (await store.list('')).find((e) => e.kind === 'file' && /\.py$/i.test(e.name))
      if (next) await this._openRef({ store: storeKind, path: next.path })
      else await this._createEntry(storeKind, await this._freePath(store, '', FIRST_FILE), 'file')
    }
    await this._renderFiles()
  }

  /**
   * Use a folder on the computer (or the one used before, allowed again).
   * The project open in this browser can be copied into it, whole, to go on there.
   */
  async _attachFolder(again) {
    if (!this._canWrite()) return
    const folder = this.stores.folder
    const name = again ? await folder.reopen() : await folder.pickFolder()
    if (!name) return
    this.sharedOffer?.draw()
    this._warnUnread()
    if (this.openFile?.store === 'browser') {
      // The program is still on its way to the screen (_openRef): what is on show is not yet it.
      const opening = () => this._holdSaves || this.workspace.holdsSave
      for (let i = 0; opening() && i < 50; i++) await new Promise((r) => setTimeout(r, 100))
      if (opening()) {
        toast({ kind: 'warn', title: t('files.saveFailed', { file: baseName(this.openFile?.path ?? '') }), detail: t('files.stillOpening') })
        return this._renderFiles()
      }
    }
    // (Another file may be the open one by now.)
    const f = this.openFile
    if (f?.store === 'browser') {
      const file = baseName(f.path)
      const project = await projectAround(this)
      const others = project.files.filter((x) => x.path !== f.path).map((x) => x.as)
      const more = project.unread ? tHtml('files.onlyThis') : !others.length ? '' : f.path.includes('/') ? tHtml('files.copyWhole', { dir: project.name }) : tHtml('share.files', { files: listOf(others) })
      const copy = await showModal({
        title: t('files.copyTitle', { file, folder: name }),
        bodyHtml: t('files.copyBodyHtml', { file, folder: name }) + (more && `<p>${more}</p>`),
        confirmText: t('files.copyConfirm'),
        cancelText: t('files.copyKeep'),
      })
      if (copy) {
        clearTimeout(this._saveTimer)
        await this._inTurn(async () => {
          await this._write(true)
          // (Another tab became the one that edits, which _canWrite says, or another file opened, meanwhile.)
          if (!this._canWrite()) return
          if (this.openFile?.store === 'browser' && this.openFile.path === f.path) await copyIntoFolder(this, project)
          else toast({ kind: 'warn', title: t('files.notCopiedTitle', { file }), detail: t('files.notCopiedDetail', { file }) })
        })
      }
    } else if (f?.store === 'folder' && f.folder === name && this._saveFailed) {
      await this._save(true)
    }
    await this._renderFiles()
  }

  // Each file's blocks, as they were last laid out, kept in this browser
  // while the file's Python is still what they make: a file made in blocks
  // opens again just as it was left.
  _layoutKey(f) {
    return `${f.store}:${f.folder ?? ''}:${f.path}`
  }

  _layouts() {
    try {
      return JSON.parse(localStorage.getItem(LAYOUTS)) || {}
    } catch {
      return {}
    }
  }

  _keepLayouts(all) {
    // The 40 files most recently worked on.
    const kept = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 40)
    try {
      localStorage.setItem(LAYOUTS, JSON.stringify(Object.fromEntries(kept)))
    } catch {
      // storage full or blocked: files open from their Python instead
    }
  }

  _rememberLayout(f, text) {
    if (this.workspace.mode === 'text' || this.workspace.hasNoBlocks) return
    const all = this._layouts()
    // (Typed Python's blocks under a name of their own: a version that does not know what they keep makes its own from the file.)
    const typed = typedOf(this.workspace.workspace)
    all[this._layoutKey(f)] = { [typed ? 'typed' : 'python']: text, blocks: savedBlocks(this.workspace.workspace), at: Date.now() }
    this._keepLayouts(all)
  }

  _layoutFor(f, text) {
    const kept = this._layouts()[this._layoutKey(f)]
    return kept && (kept.python === text || kept.typed === text) ? kept.blocks : null
  }

  _refIn(store, path) {
    return { store, folder: store === 'browser' ? null : (this.stores[store]?.name ?? null), path }
  }

  // The files a link brought that have not yet been shown to be quick to draw
  // as blocks (blocksFromPython), by their layout's key.
  _fromLinks() {
    if (this._linkMarks) return this._linkMarks
    try {
      return new Set(JSON.parse(localStorage.getItem(FROM_LINKS)) || [])
    } catch {
      return new Set()
    }
  }

  _isFromLink(f) {
    return !!f && this._fromLinks().has(this._layoutKey(f))
  }

  _changeFromLinks(change) {
    const marks = this._fromLinks()
    change(marks)
    try {
      localStorage.setItem(FROM_LINKS, JSON.stringify([...marks]))
    } catch {
      this._linkMarks = marks // storage blocked: for this visit
    }
  }

  /** These files come from a link: said before they are written. */
  markFromLink(refs) {
    this._changeFromLinks((marks) => refs.forEach((f) => marks.add(this._layoutKey(f))))
  }

  /** A file, or a folder and all in it, is at `to` now, or (null) gone. */
  _moveFromLink(from, to, copy = false) {
    const at = this._layoutKey(from)
    this._changeFromLinks((marks) => {
      for (const key of [...marks]) {
        if (key !== at && !key.startsWith(`${at}/`)) continue
        if (!copy) marks.delete(key)
        if (to) marks.add(this._layoutKey(to) + key.slice(at.length))
      }
    })
  }

  _moveLayout(from, to, copy = false) {
    if (this._isFromLink(from)) this._moveFromLink(from, to, copy)
    const all = this._layouts()
    const kept = all[this._layoutKey(from)]
    if (!kept) return
    all[this._layoutKey(to)] = kept
    if (!copy) delete all[this._layoutKey(from)]
    this._keepLayouts(all)
  }

  // -------------------------------------------------------------- menu

  async _menuAction(action) {
    switch (action) {
      case 'pdf':
        this._savePdf()
        break
      case 'help':
        this.help.open()
        break
      case 'about':
        showModal({
          title: t('about.title'),
          bodyHtml: t('about.bodyHtml') + t('about.reportHtml') + t('about.privacyHtml') + t('about.legalHtml') + t('about.versionHtml', { version: APP_VERSION, build: APP_BUILD }),
        })
        break
      default:
        if (action.startsWith('lang:') && action.slice(5) !== language) setLanguage(action.slice(5))
    }
  }

  /**
   * Save code as PDF (the ⋯ menu): the open program and the files it imports
   * (files/program-files.js), with any other file of its folder the student
   * ticks, as one PDF (files/code-pdf.js, loaded now), made in this page and
   * sent nowhere. A program with an error still prints, and says so.
   */
  async _savePdf() {
    const f = this.openFile
    const path = f?.path || FIRST_FILE
    const code = this._currentPython()
    const store = f && this.stores[f.store]
    const alone = { files: [{ path, name: baseName(path), text: code }], others: [] }
    const found = store ? await programFiles(store, path, code).catch(() => alone) : alone
    const choice = await pdfDialog(found)
    if (!choice) return
    let made
    try {
      const extra = await Promise.all(choice.extra.map(async (e) => ({ path: e.path, text: await store.read(e.path) })))
      const files = [...found.files, ...extra]
      const [{ codePdf, paperFor, pdfName, readable }, { pdfFonts }, { tree }] = await Promise.all([import('../files/code-pdf.js'), import('../files/pdf-fonts.js'), import('../convert/tree.js')])
      const { bytes, missing, offline } = await codePdf(files, pdfFonts(), {
        size: choice.size,
        numbers: choice.numbers,
        paper: paperFor(navigator.language),
        title: baseName(path),
        pageOf: (n, m) => t('pdf.pageOf', { n, m }),
        empty: t('pdf.empty'),
      })
      const lines = files.reduce((sum, file) => sum + (file.text ? file.text.replace(/\n$/, '').split('\n').length : 0), 0)
      const broken = files.filter((file) => isPython(file.path)).map((file) => ({ file, error: tree(file.text).root.error })).find((x) => x.error)
      made = { name: pdfName(baseName(path)), bytes, missing, offline, lines, broken, readable }
    } catch (err) {
      console.warn('pdf', err)
      toast({ kind: 'error', title: t('pdf.failedTitle'), detail: t('pdf.failedDetail') })
      return
    }
    const { name } = made
    download(name, made.bytes, 'application/pdf')
    toast({ kind: 'info', title: t('pdf.savedTitle'), detail: [t('saved.detail', { file: name }), made.lines > 2000 ? t('pdf.long', { lines: made.lines }) : ''].join(' ').trim() })
    if (made.missing.length) {
      const first = made.missing[0]
      const detail = t(first.line == null ? 'pdf.missingNameDetail' : 'pdf.missingDetail', { file: made.readable(baseName(first.path)), path: made.readable(first.path), line: first.line, chars: first.chars, count: made.missing.length })
      toast({ kind: 'warn', title: t('pdf.missingTitle'), detail: made.offline ? `${detail} ${t('pdf.missingOffline')}` : detail })
    }
    if (made.broken) toast({ kind: 'warn', title: t('pdf.errorTitle'), detail: t('pdf.errorDetail', { file: made.readable(baseName(made.broken.file.path)), line: made.broken.error.line }) })
  }

  /** One item per language in the ⋯ menu, each named in its own language. */
  _renderLanguages() {
    const group = $('lang-menu')
    for (const lang of LANGUAGES) {
      const item = document.createElement('button')
      item.setAttribute('role', 'menuitemradio')
      item.setAttribute('aria-checked', String(lang === language))
      item.dataset.action = `lang:${lang}`
      item.lang = lang
      item.textContent = languageName(lang)
      group.append(item)
    }
  }

  // ------------------------------------------------------------- class

  /**
   * Classroom (classroom/): joining a class, My class in Learn and the files
   * panel, the class's own file store, and its packs' progress kept in step.
   * Loaded only in a build with a class service.
   */
  async _bindClassroom() {
    const [{ Classroom }, { ClassroomUi, classError }, { ClassStore }] = await Promise.all([
      import('../classroom/classroom.js'),
      import('../classroom/ui.js'),
      import('../files/class-store.js'),
    ])
    const c = new Classroom({ base: CLASSROOM_URL, library: this.learn.library })
    this.classroom = c
    this.stores.class = new ClassStore(c)
    this._classError = classError
    this.classUi = new ClassroomUi({
      classroom: c,
      openAssignment: (a) => this._openAssignment(a),
      context: (rows) => {
        const packId = this.learn.packId
        return { assignmentId: rows.find((r) => r.pack_id === packId)?.id ?? null, itemId: packId ? (this.learn.tutorial.objective?.id ?? null) : null }
      },
      // What is typed is in the class's outbox before the student leaves.
      beforeLeave: () => (this.openFile?.store === 'class' ? this._save(false) : null),
      refresh: () => this._classRefresh(),
    })
    let lapsed = c.lapsed
    let was = { who: c.who, packs: c.session?.packs ?? [] }
    c.addEventListener('change', () => {
      if (c.lapsed && !lapsed) toast({ kind: 'warn', title: t('classroom.lapsed') })
      lapsed = c.lapsed
      // Another student joined in place of one whose session lapsed: the first one's work leaves the screen.
      if (was.who && c.who && c.who !== was.who) {
        if (c.shared) this.learn.library.forgetScope(`@class/${was.who}/`)
        this._leftClass({ who: was.who, shared: c.shared, packs: was.packs })
      }
      was = { who: c.who, packs: c.session?.packs ?? [] }
      this._classRefresh()
    })
    c.addEventListener('left', (e) => this._leftClass(e.detail))
    // A class pack's paid missions: judged by the class, and each one coming as it opens to the student.
    this.learn.paid = { judge: (pack, mission, body) => c.judge(pack, mission, body), open: (pack, mission) => c.openMission(pack, mission), on: (pack, mission) => c.onMission(pack, mission) }
    // A paid mission already on show when the class came: its seat is kept from now.
    this.learn.seat()
    c.addEventListener('judged', (e) => this.learn.judged(e.detail).catch((err) => console.warn('classroom: judged', err)))
    c.addEventListener('checkDelayed', () => this.learn.checkDelayed())
    c.addEventListener('missions', (e) => this.learn.missionsCame(e.detail.pack).catch((err) => console.warn('classroom: missions', err)))
    c.addEventListener('refused', () => toast({ kind: 'warn', title: t('classroom.refused') }))
    // Newer work saved on another computer: this computer's went beside it, and the student goes on in that copy.
    c.addEventListener('kept-both', (e) => {
      const { path, copy } = e.detail
      const f = this.openFile
      if (f?.store === 'class' && f.folder === c.who && f.path === path) {
        clearTimeout(this._saveTimer)
        this._moveLayout(f, { ...f, path: copy }, true)
        this._setOpenFile({ ...f, path: copy })
        this._save(false)
      }
      toast({ kind: 'warn', title: t('classroom.keptBoth', { copy: copy.split('/').pop() }), detail: t('classroom.keptBothDetail', { file: path.split('/').pop() }) })
      if (!$('files-panel').hidden) this._renderFiles()
    })
    // A shared computer, a new tab: the last student's class file does not stay on screen.
    const f = this.openFile
    if (f?.store === 'class' && !this._classStore(f) && c.shared) await this._dropClassFile(f.folder)
    this._classRefresh()
  }

  /** Forget the blocks' layouts kept for a class student's files (they hold the student's program). */
  _forgetLayouts(who) {
    this._keepLayouts(Object.fromEntries(Object.entries(this._layouts()).filter(([k]) => !k.startsWith(`class:${who}:`))))
    this._changeFromLinks((marks) => marks.forEach((k) => k.startsWith(`class:${who}:`) && marks.delete(k)))
  }

  /** Draw again what shows the class: My class in Learn, the files panel, the file's bar. */
  _classRefresh() {
    if (this._learnOn && $('learn-drawer').dataset.open === 'true') this._renderLearn(!!$('learn-drawer-body').querySelector('.ex-more')?.open)
    if (!$('files-panel').hidden) this._renderFiles()
    this._refreshFile()
    this._warnUnread()
  }

  /** An assignment from My class: its pack, at its mission, with the student's progress in it. */
  async _openAssignment(a) {
    this._setLearnDrawer(false)
    try {
      await this.learn.open(await this.classroom.openAssignment(a))
    } catch (err) {
      toast({ kind: 'error', title: t('classroom.openFailed', { title: a.title || a.pack_id }), detail: this._classError(err) })
    }
  }

  /** A student left the class: their class pack and class file close; on a shared computer, nothing of theirs stays on screen. */
  async _leftClass({ who, shared, packs }) {
    if (this.learn.packId && packs.includes(this.learn.packId)) this.learn.close()
    if (this.openFile?.store === 'class' && this.openFile.folder === who) await this._dropClassFile(who, shared)
    else if (shared) this._forgetLayouts(who)
    this._classRefresh()
  }

  /**
   * Put a class file away: a new empty file in this browser takes its place
   * (its work is the class's). `forget`: the blocks' layouts kept for that
   * student's class files go too, and nothing of theirs can be undone back.
   */
  async _dropClassFile(who, forget = true) {
    clearTimeout(this._saveTimer)
    if (forget) this._forgetLayouts(who)
    const path = await this._freePath(this.stores.browser, '', FIRST_FILE)
    try {
      await this.stores.browser.write(path, '')
    } catch {
      // not written: the next save tries again
    }
    await this._openRef({ store: 'browser', path }, { text: '', left: true })
    if (forget) this.workspace.workspace.clearUndo()
  }

  // ------------------------------------------------------------- examples

  /**
   * The Learn drawer: a board switch, then the guided demo (for its board, the
   * same demo as the welcome's), that board's quick starts (its two easiest
   * examples) and, folded away, the rest of its examples; then its
   * mission packs, each with its picture: those that come with the app and
   * those kept in this browser from a file (marked so, and `fresh` marked as
   * just added), and a button to open a pack file.
   */
  _learnHtml(device, moreOpen, { kept, builtins }, fresh = null) {
    const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
    const name = getTarget(device)?.name || device
    const boards = EXAMPLE_DEVICES.map(
      (id) =>
        `<button type="button" class="ex-board" data-ex-device="${id}" aria-pressed="${id === device}">${esc(getTarget(id)?.name || id)}</button>`,
    ).join('')
    const item = (ex, i) =>
      `<li><button type="button" class="ex-item" data-example="${ex.id}"><span class="ex-num" aria-hidden="true">${i + 1}</span><span class="ex-text"><span class="ex-title">${esc(ex.title)}</span><span class="ex-goal">${esc(ex.goal)}</span></span></button></li>`
    const all = examplesFor(device)
    const quick = all.slice(0, QUICK_STARTS).map(item).join('')
    const more = all.slice(QUICK_STARTS).map((ex, i) => item(ex, QUICK_STARTS + i)).join('')
    const ours = new Set(builtins.map((p) => p.id))
    // A pack's picture: a built-in one's beside its list, a kept one's from its own assets; else a book.
    const picture = (src) =>
      src ? `<img class="pack-avatar" src="${esc(src)}" alt="" width="44" height="44" loading="lazy">` : '<span class="pack-avatar pack-avatar-none" aria-hidden="true">📘</span>'
    const builtinSrc = (p) => (typeof p.avatar === 'string' && /^avatars\/[\w-]+\.(png|jpg|svg)$/.test(p.avatar) ? `learn/packs/${p.avatar}` : '')
    // A pack not open in this build stays listed, marked Coming soon (learn/open-packs.js).
    const soonBadge = ` <span class="pack-badge is-soon">${esc(t('learn.comingSoon'))}</span>`
    const card = (attr, p, src, local) => {
      const soon = !packOpens(p.id)
      return `<li><button type="button" class="ex-item pack-card${p.id === fresh ? ' is-fresh' : ''}${soon ? ' is-soon' : ''}" ${attr}="${esc(p.id)}"${soon ? ' aria-disabled="true"' : ''}>${picture(src)}<span class="ex-text"><span class="ex-title">${esc(p.title)}${local ? ` <span class="pack-badge">${esc(t('learn.localBadge'))}</span>` : ''}${soon ? soonBadge : ''}</span><span class="ex-goal">${esc(p.brief || '')}</span></span></button></li>`
    }
    const cards = [
      ...builtins.filter((p) => p.board === device).map((p) => card('data-builtin', p, builtinSrc(p), false)),
      // (The demo is kept as a pack too; Try a Demo! above is its way in.)
      ...kept.filter((p) => !ours.has(p.id) && p.id !== DEMO_PACK && p.board === device).map((p) => card('data-pack', p, p.assets?.[p.avatar] || '', true)),
    ]
    return `<h3 class="learn-head">${esc(t('learn.boardTitle'))}</h3>
      <div class="ex-boards" role="group" aria-label="${esc(t('examples.boards'))}">${boards}</div>
      ${device === DEMO_BOARD ? `<button type="button" class="ex-item demo-card" data-demo><span class="demo-icon" aria-hidden="true">▶</span><span class="ex-text"><span class="ex-title">${esc(t('welcome.demo'))}</span><span class="ex-goal">${esc(t('learn.demoGoal'))}</span></span></button>` : ''}
      <h3 class="learn-head">${esc(t('learn.quickTitle'))}</h3>
      <p>${esc(t('learn.quickIntro'))}</p>
      <ol class="ex-list" aria-label="${esc(t('learn.quickLabel', { device: name }))}">${quick}</ol>
      ${more ? `<details class="ex-more"${moreOpen ? ' open' : ''}><summary>${esc(t('learn.more', { device: name }))}</summary>
      <ol class="ex-list" start="${QUICK_STARTS + 1}" aria-label="${esc(t('examples.listLabel', { device: name }))}">${more}</ol></details>` : ''}
      <section class="learn-packs" aria-labelledby="learn-packs-title">
        <h3 class="learn-packs-title" id="learn-packs-title"><span class="learn-packs-icon" aria-hidden="true">🎓</span> ${esc(t('learn.packsTitle'))}</h3>
        <p>${esc(t('learn.packsIntro'))}</p>
        ${cards.length ? `<ul class="ex-list" aria-label="${esc(t('learn.packsFor', { device: name }))}">${cards.join('')}</ul>` : `<p class="learn-packs-none">${esc(t('learn.packsNone', { device: name }))}</p>`}
        <button type="button" class="btn btn-small btn-quiet learn-open-file" data-pack-file>${esc(t('learn.openFile'))}</button>
      </section>`
  }

  /**
   * Learn: a drawer that flies out from the right, half the screen or more.
   * The board first, then its quick starts and examples, then its mission
   * packs. A picked example opens as a new file beside the open one; a picked
   * pack opens in the tutorial pane. `device` and `fresh` (a pack just opened
   * from a file, marked in the list) say where to open it.
   */
  async _openLearn({ device = null, fresh = null } = {}) {
    this._learnHint?.close()
    this._learnHint = null
    device ??= this.workspace.targetId || this.pickedTarget
    if (!EXAMPLE_DEVICES.includes(device)) device = EXAMPLE_DEVICES[0]
    const [kept, builtins] = await Promise.all([this.learn.packs().catch((err) => (console.warn('learn', err), [])), this.learn.builtins()])
    this._learnOn = { device, packs: { kept, builtins }, fresh }
    this._renderLearn(false)
    this._setLearnDrawer(true)
  }

  _renderLearn(moreOpen) {
    const { device, packs, fresh } = this._learnOn
    // My class first, where this build has a class service.
    $('learn-drawer-body').innerHTML = (this.classUi?.sectionHtml() ?? '') + this._learnHtml(device, moreOpen, packs, fresh)
    this.classUi?.fill()
  }

  /** The Learn drawer out or away; away, the keyboard goes back to the Learn button. */
  _setLearnDrawer(open) {
    const drawer = $('learn-drawer')
    if (open === !drawer.hidden && open === (drawer.dataset.open === 'true')) return
    $('btn-learn').setAttribute('aria-expanded', String(open))
    // The page under the drawer is out of reach of the keyboard and screen readers while it is out.
    $('app').inert = open
    if (open) {
      drawer.hidden = false
      $('learn-scrim').hidden = false
      // On the next frame, so it slides in from the edge.
      requestAnimationFrame(() => {
        drawer.dataset.open = 'true'
        $('learn-scrim').dataset.open = 'true'
        drawer.querySelector('[data-ex-device][aria-pressed="true"]')?.focus({ preventScroll: true })
      })
      return
    }
    drawer.dataset.open = 'false'
    $('learn-scrim').dataset.open = 'false'
    clearTimeout(this._learnHideTimer)
    this._learnHideTimer = setTimeout(() => {
      if (drawer.dataset.open === 'true') return
      drawer.hidden = true
      $('learn-scrim').hidden = true
    }, 250)
    if (drawer.contains(document.activeElement)) $('btn-learn').focus()
  }

  /** A click in the Learn drawer: a board, the demo, an example, a pack, or a pack file. */
  _learnClick(e) {
    if (this.classUi?.click(e)) return
    if (e.target.closest('[data-demo]')) {
      this._setLearnDrawer(false)
      this.learn.openDemo().catch((err) => console.warn('learn: demo', err))
      return
    }
    const board = e.target.closest('[data-ex-device]')
    if (board) {
      this._learnOn.device = board.dataset.exDevice
      this._renderLearn(!!$('learn-drawer-body').querySelector('.ex-more')?.open)
      $('learn-drawer-body').querySelector(`[data-ex-device="${this._learnOn.device}"]`).focus()
      return
    }
    if (e.target.closest('[data-pack-file]')) {
      // Within the click, so the browser lets the file picker open; the drawer stays, to show the pack once it is in.
      $('pack-input').click()
      return
    }
    const item = e.target.closest('[data-example]')
    const kept = e.target.closest('[data-pack]')
    const ours = e.target.closest('[data-builtin]')
    if (!item && !kept && !ours) return
    // A pack not open in this build says so, and the drawer stays.
    if (!item && !packOpens((kept ?? ours).dataset[kept ? 'pack' : 'builtin'])) return comingSoon()
    this._setLearnDrawer(false)
    if (item) return this._openExample(this._learnOn.device, item.dataset.example)
    if (kept) return this._startPack(kept.dataset.pack)
    const builtin = this._learnOn.packs.builtins.find((p) => p.id === ours.dataset.builtin)
    if (builtin) return this._startPack(builtin.id, builtin)
  }

  /**
   * A pack picked in Learn. One the student has been in before offers to
   * Resume, or to Start over (after a word that its progress goes and their
   * code stays); one never begun just opens.
   */
  async _startPack(id, builtin = null) {
    if (await this.learn.begun(id)) {
      const title = builtin?.title ?? this._learnOn?.packs.kept.find((p) => p.id === id)?.title ?? id
      const how = await choose({
        title: t('learn.resumeTitle', { title }),
        bodyHtml: t('learn.resumeBodyHtml'),
        choices: [
          { value: 'over', label: t('learn.startOver') },
          { value: 'resume', label: t('learn.resume'), primary: true },
        ],
      })
      if (!how) return
      if (how === 'over') {
        const sure = await showModal({
          title: t('learn.startOverTitle', { title }),
          bodyHtml: t('learn.startOverBodyHtml'),
          confirmText: t('learn.startOver'),
          cancelText: t('learn.keepProgress'),
        })
        if (!sure) return
        await this.learn.startOver(id)
      }
    }
    return builtin ? this.learn.openBuiltin(builtin) : this.learn.open(id)
  }

  /**
   * A pack file the student picked: kept, then shown in Learn, marked as from
   * a file, for them to start. The rest of the pack open now (its second file)
   * just reopens it where they are.
   */
  async _packFile(file) {
    const pack = await this.learn.keepFile(file)
    if (!pack) return
    if (this.learn.packId === pack.id) {
      this._setLearnDrawer(false)
      await this.learn.open(pack.id)
      toast({ kind: 'info', title: t('learn.opened', { title: pack.title }) })
      return
    }
    toast({ kind: 'info', title: t('learn.added', { title: pack.title }) })
    await this._openLearn({ device: pack.board, fresh: pack.id })
  }

  /** An example, as a new file beside the open one. */
  async _openExample(device, chosen) {
    if (!this._canWrite()) return
    const project = exampleProject(device, chosen)
    const goal = t(`example.${device}.${chosen}.goal`)
    if (!(await this._openAsNewFile(project, fileNameFor(project.name, 'py')))) return
    // The example's board is the one picked, and the simulator loads it, as the device menu does.
    await this._pickTarget(device)
    toast({ kind: 'info', title: t('opened.title'), detail: goal })
  }

  /**
   * A project of blocks (an example, or an old project file) as a new file,
   * beside the open one, which is saved and kept: named `name`, or name-2 if
   * that is taken, in the store the open file is in.
   */
  async _openAsNewFile(project, name) {
    await this._librariesFor(JSON.stringify(project))
    if (!(await this._leaveFile())) return false
    const ws = this.workspace
    const f = this.openFile
    const kind = this._kindBeside(f)
    const store = this.stores[kind]
    const dir = f && f.store === kind ? f.path.split('/').slice(0, -1).join('/') : ''
    const path = await this._freePath(store, dir, name)
    // The new file is the open one before its program goes in, with no wait
    // between: a save waiting its turn writes the new program to the new file,
    // never over the one just left.
    clearTimeout(this._saveTimer)
    this._saveFailed = false
    this._typedBack = null
    this._setOpenFile({ store: kind, folder: kind === 'browser' ? null : store.name, path })
    this._newOpen()
    ws.loadProject({ ...project, name: undefined, mode: undefined, python: undefined })
    ws.workspace.cleanUp()
    if (this.view === 'python') ws.setMode('text', this._blocksPython())
    await this._save(true)
    if (!$('files-panel').hidden) await this._renderFiles()
    return true
  }

  /** A project file's program as a new file, an old starter given way to today's; false if the open file was not left. */
  async _openProject(project, name) {
    if (!(await this._openAsNewFile(project, name))) return false
    // A board on USB is the one it will run on, whatever board the file was saved for.
    const board = this._boardOnUsb() || project.device
    if (board) {
      const strays = [...devicesUsed(this.workspace.workspace)].filter((id) => id !== board)
      if (board !== this.workspace.targetId && strays.length && project.mode !== 'text')
        toast({ kind: 'info', title: t('switched.title', { device: getTarget(board)?.name }), detail: t('switched.detail', { names: deviceNames(strays) }) })
      this.workspace.setTarget(board)
      this.pickedTarget = board
      localStorage.setItem(PICKED_DEVICE, board)
    }
    if (project.mode === 'text' && typeof project.python === 'string') {
      this.workspace.setMode('text', project.python)
      this._fileChanged()
    }
    // With the project's own Python in place, if it had any: that is what is judged.
    if (this._renewStarter()) await this._save(true)
    else await this._warnTakeOff()
    return true
  }

  /** ⋯ Open a file: a Python file, or a project file from before files were Python, as a new file. */
  async _importFile(file) {
    if (!file) return
    if (!this._canWrite()) {
      $('file-input').value = ''
      return
    }
    try {
      const text = await file.text()
      if (/\.py$/i.test(file.name)) {
        if (!(await this._leaveFile())) return
        const f = this.openFile
        const kind = this._kindBeside(f)
        const path = await this._freePath(this.stores[kind], '', file.name)
        await this.stores[kind].write(path, text)
        await this._openRef({ store: kind, path }, { text, left: true })
      } else {
        const project = JSON.parse(text)
        if (!project?.blocks) throw new Error(t('openFailed.notProject'))
        if (!(await this._beforeRun(this._openProject(project, fileNameFor(project.name || file.name.replace(/\.\w+$/, ''), 'py'))))) return
        this._renderDevicePicker()
        this._refreshDeviceChip()
      }
      if (!$('files-panel').hidden) await this._renderFiles()
      toast({ kind: 'info', title: t('opened.title') })
    } catch (err) {
      toast({ kind: 'error', title: t('openFailed.title'), detail: err.message })
    } finally {
      $('file-input').value = ''
    }
  }

  // ------------------------------------------------------------- first run

  _checkBrowser() {
    if (this.device.supported) return
    $('browser-note').textContent = t('browser.note')
    $('btn-connect').disabled = true
    this.terminal.warn(`${t('browser.noSerial')}\r\n${t('browser.noSerialHintSim')}`)
  }

  /**
   * The welcome, on every visit: Welcome, or Welcome back with Resume for one
   * who has been here before, and always Try a Demo!. Resolves true when the
   * demo was chosen. `opencodebot.welcome.v1` set to `off` leaves it out (for
   * automated tests, and a kiosk that opens straight to work).
   */
  async _welcome() {
    let back = false
    try {
      if (localStorage.getItem(WELCOME) === 'off') return false
      // Chosen just now, and the page reloaded on its way to the demo (onto a new build, new-build.js): straight in.
      if (Date.now() - Number(sessionStorage.getItem(DEMO_ASKED) || 0) < DEMO_ASKED_MS) return true
      back = !!localStorage.getItem(SEEN_WELCOME)
      localStorage.setItem(SEEN_WELCOME, '1')
    } catch {
      // storage blocked: every visit is a first one
    }
    const asked = choose({
      title: t(back ? 'welcome.backTitle' : 'welcome.title'),
      bodyHtml: t('welcome.bodyHtml'),
      cornerHtml: welcomeLanguages(),
      choices: [
        { value: 'go', label: t(back ? 'welcome.resume' : 'welcome.confirm'), primary: true },
        { value: 'demo', label: t('welcome.demo') },
      ],
    })
    languageMenu(document.querySelector('#modal .welcome-lang'))
    const how = await asked
    // Another language: the page reloads into it and welcomes again, still as a first visit.
    if (how?.startsWith('lang:')) {
      try {
        if (!back) localStorage.removeItem(SEEN_WELCOME)
      } catch {
        // storage blocked: every visit is a first one
      }
      setLanguage(how.slice(5))
      return new Promise(() => {})
    }
    this._welcomedFirst = !back && how === 'go'
    if (how === 'demo') {
      try {
        sessionStorage.setItem(DEMO_ASKED, String(Date.now()))
      } catch {
        // storage blocked: a reload on the way asks again
      }
    }
    return how === 'demo'
  }

  /**
   * After Let's go! on a first visit, with no mission pack open: a notice that
   * stays until the student picks one, pointing at Learn and the demo, so a
   * beginner is never left with a program and nothing saying what to do.
   * Learn opened any way puts it away.
   */
  _pointToLearn({ demoDone = false } = {}) {
    this._learnHint?.close()
    this._learnHint = notice({
      kind: 'info',
      title: t(demoDone ? 'demo.nextTitle' : 'welcome.nextTitle'),
      detail: t(demoDone ? 'demo.nextDetail' : 'welcome.nextDetail'),
      actions: [
        { label: t('welcome.nextLearn'), primary: true, run: () => this._openLearn() },
        ...(demoDone ? [] : [{ label: t('welcome.demo'), run: () => this.learn.openDemo() }]),
        { label: t('welcome.nextLater') },
      ],
    })
  }
}

const GLOBE = '<svg class="welcome-lang-globe" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18M4.6 7.5h14.8M4.6 16.5h14.8"/></svg>'

/**
 * The welcome's language menu, small in its lower left, so a student can
 * switch before the demo: a globe and the language in use, opening a list of
 * every language named in its own, those on the way greyed out. Another one
 * closes the welcome with `lang:<code>` (choose() in notify.js).
 */
function welcomeLanguages() {
  const item = (lang) => {
    const name = esc(languageName(lang))
    if (lang === language) return `<button type="button" role="menuitemradio" aria-checked="true" class="welcome-lang-item" lang="${lang}">${name}<span class="welcome-lang-check" aria-hidden="true">✓</span></button>`
    if (LANGUAGES.includes(lang)) return `<button value="choice:lang:${lang}" role="menuitemradio" aria-checked="false" class="welcome-lang-item" lang="${lang}">${name}</button>`
    return `<button type="button" role="menuitemradio" aria-checked="false" aria-disabled="true" disabled class="welcome-lang-item" lang="${lang}">${name}<span class="welcome-lang-soon">${esc(t('menu.languageSoon'))}</span></button>`
  }
  // The pseudo-language for testing (i18n/index.js) is English underneath.
  const shown = LANGUAGES.includes(language) ? language : 'en'
  return `<div class="welcome-lang">
    <button type="button" class="welcome-lang-toggle" aria-haspopup="menu" aria-expanded="false" aria-controls="welcome-lang-list" title="${esc(t('menu.language'))}">${GLOBE}<span lang="${shown}">${esc(languageName(shown))}</span><span class="welcome-lang-caret" aria-hidden="true">▾</span></button>
    <div class="welcome-lang-list" id="welcome-lang-list" role="menu" aria-label="${esc(t('menu.language'))}" hidden>${[...LANGUAGES, ...SOON_LANGUAGES].map(item).join('')}</div>
  </div>`
}

/**
 * The welcome's language menu, opened and closed: by its button, Escape (the
 * menu, not the welcome), or a click elsewhere; the arrow keys move through
 * the languages that can be picked.
 */
function languageMenu(root) {
  if (!root) return
  const toggle = root.querySelector('.welcome-lang-toggle')
  const list = root.querySelector('.welcome-lang-list')
  const items = () => [...list.querySelectorAll('.welcome-lang-item:not([disabled])')]
  const open = (on) => {
    if (on) {
      // Above its button, from its left edge; below it when there is more room there.
      const r = toggle.getBoundingClientRect()
      const up = r.top > innerHeight - r.bottom
      Object.assign(list.style, { left: `${r.left}px`, top: up ? '' : `${r.bottom + 6}px`, bottom: up ? `${innerHeight - r.top + 6}px` : '', maxHeight: `${(up ? r.top : innerHeight - r.bottom) - 14}px` })
    }
    list.hidden = !on
    toggle.setAttribute('aria-expanded', String(on))
    if (on) (list.querySelector('[aria-checked="true"]') || items()[0])?.focus()
  }
  toggle.addEventListener('click', () => open(list.hidden))
  // The language in use: nothing to change, the menu closes.
  list.addEventListener('click', (e) => {
    if (e.target.closest('.welcome-lang-item[type="button"]:not([disabled])')) {
      open(false)
      toggle.focus()
    }
  })
  root.addEventListener('keydown', (e) => {
    if (list.hidden) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      open(false)
      toggle.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const all = items()
      const at = all.indexOf(document.activeElement)
      all[(at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus()
    }
  })
  // The dialog is the app's one modal, used again after the welcome: this listener goes with the welcome.
  const dialog = root.closest('dialog')
  const done = new AbortController()
  dialog?.addEventListener('close', () => done.abort(), { once: true })
  dialog?.addEventListener('click', (e) => {
    if (!list.hidden && !root.contains(e.target)) open(false)
  }, { signal: done.signal })
}

function guideLeft() {
  try {
    return JSON.parse(localStorage.getItem(GUIDE_LEFT)) || {}
  } catch {
    return {}
  }
}

function panels() {
  try {
    return JSON.parse(localStorage.getItem(PANELS)) || {}
  } catch {
    return {}
  }
}

function keepPanels(change) {
  try {
    localStorage.setItem(PANELS, JSON.stringify({ ...panels(), ...change }))
  } catch {
    // storage blocked: the panels start as new next time
  }
}

/** What a student typed as a file's name, as one Python can import and Run may copy ("my game" is my_game.py); '' if none is left. */
function pythonName(typed) {
  const stem = typed.trim().replace(/\.py$/i, '').replace(/\W+/g, '_').replace(/^_+|_+$/g, '')
  const name = stem && `${/^\d/.test(stem) ? `_${stem}` : stem}.py`
  return name && copyable(name) ? name : ''
}

/** Boards' names as a list: "CodeX and CodeAIR". */
function deviceNames(ids) {
  return listOf(ids.map((id) => getTarget(id)?.name))
}

/**
 * A program file with nothing of the student's in it: blank, or only the
 * comments the blocks write themselves (the banner, "Add some blocks"). A
 * comment of their own is theirs.
 */
function blankProgram(text) {
  return text.split('\n').every((line) => !line.trim() || (/^#/.test(line.trim()) && HEADER_COMMENT(line.trim().replace(/^#\s?/, ''))))
}

/** A file from a link becomes blocks up to this long, and this much to draw (convert/to-blocks.js, costOf): tests/share-dense.mjs measures the slowest that do. */
const LINKED_LENGTH = 20_000
const LINKED_COST = 2_500

/** Whether a file is open (remembered from the last visit): the program is saved into it. */
function hasOpenFile() {
  try {
    return !!JSON.parse(localStorage.getItem(OPEN_FILE))
  } catch {
    return false
  }
}

export function download(filename, contents, type) {
  const url = URL.createObjectURL(new Blob([contents], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const KNOWN_ERRORS = ['NameError', 'SyntaxError', 'TypeError', 'ValueError', 'ZeroDivisionError', 'MemoryError', 'ImportError', 'OSError']

function friendlyErrorTitle(name) {
  return KNOWN_ERRORS.includes(name) ? t(`pyerr.${name}`) : t('pyerr.other', { name })
}

/**
 * The last line of a program's opening imports (with the blank lines and
 * comments among them), 0 for none, or none with code after them.
 */
export function importsEnd(code) {
  let end = 0, open = 0
  const lines = code.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i].trim()
    if (open > 0 || /^(import|from)\s/.test(text)) {
      open = Math.max(0, open + (text.match(/\(/g)?.length ?? 0) - (text.match(/\)/g)?.length ?? 0))
      end = i + 1
    } else if (text && !text.startsWith('#')) return end
  }
  return 0
}
