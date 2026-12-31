// The simulator's panel: the 3D view and its controls (camera, room, speed,
// the board's buttons). Pause and Step are the app's run controls, in the top
// bar. It builds its own DOM inside `host`.
import './sim.css'
import { KINDS, ROOMS, CAMERA_MODES } from './kinds.js'
import { holdButton } from './hold-button.js'
import { SettingsPanel } from './settings-panel.js'
import { settings } from './settings.js'
import { PropsPanel } from './props-panel.js'
import { AXIS_COLORS } from './view/axis-colors.js'
import { t, tHtml } from '../i18n/index.js'

const SPEEDS = [0.5, 1, 2, 4]
// The simulation speed control: left out of every board's bar for now;
// true puts it back (its menu and what it sets are kept, below).
const SPEED_IN_BAR = false
// A phone's width, where the bar folds to its first line (the app's own breakpoint).
const PHONE = '(max-width: 600px)'

// CodeSpace's icons for the room, the camera and centring it (Material Icons,
// Apache License 2.0: filter_hdr, videocam, center_focus_strong).
const icon = (d) => `<svg class="sim-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${d}"/></svg>`
const ROOM_ICON = icon('M14 6l-3.75 5 2.85 3.8-1.6 1.2C9.81 13.75 7 10 7 10l-6 8h22L14 6z')
const CAMERA_ICON = icon('M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z')
// CodeAIR's camera view (Material Icons, Apache License 2.0: photo_camera).
const PHOTO_ICON = icon('M12 8.8a3.2 3.2 0 1 0 0 6.4 3.2 3.2 0 1 0 0-6.4zM9 2L7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5z')
// CodeAIR in a hand, and its ranger card (Material Icons, Apache License 2.0: open_with, crop_landscape).
const MOVE_ICON = icon('M10 9h4V6h3l-5-5-5 5h3v3zm-1 1H6V7l-5 5 5 5v-3h3v-4zm14 2l-5-5v3h-3v4h3v3l5-5zm-9 3h-4v3H7l5 5 5-5h-3v-3z')
const CARD_ICON = icon('M19 5H5c-1.1 0-2 .9-2 2v10c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 12H5V7h14v10z')
// The props panel (Material Icons, Apache License 2.0: category).
const PROPS_ICON = icon('M12 2l-5.5 9h11L12 2zm0 3.84L13.93 9h-3.87L12 5.84zM17.5 13c-2.49 0-4.5 2.01-4.5 4.5s2.01 4.5 4.5 4.5 4.5-2.01 4.5-4.5-2.01-4.5-4.5-4.5zm0 7c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5zM3 21.5h8v-8H3v8zm2-6h4v4H5v-4z')
const CENTER_ICON = icon('M12 8c-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4-1.79-4-4-4zm-7 7H3v4c0 1.1.9 2 2 2h4v-2H5v-4zM5 5h4V3H5c-1.1 0-2 .9-2 2v4h2V5zm14-2h-4v2h4v4h2V5c0-1.1-.9-2-2-2zm0 16h-4v2h4c1.1 0 2-.9 2-2v-4h-2v4z')
// CodeX's overlays (rotation, ambient light, its buttons) and its screen alone
// (Material Icons, Apache License 2.0: 360, wb_sunny, gamepad, desktop_windows).
const ROTATE_ICON = icon('M12 7C6.48 7 2 9.24 2 12c0 2.24 2.94 4.13 7 4.77V20l4-4-4-4v2.73c-3.15-.56-5-1.9-5-2.73 0-1.06 3.04-3 8-3s8 1.94 8 3c0 .73-1.46 1.89-4 2.53v2.05c3.53-.77 6-2.53 6-4.58 0-2.76-4.48-5-10-5z')
const LIGHT_ICON = icon('M6.76 4.84l-1.8-1.79-1.41 1.41 1.79 1.79 1.42-1.41zM4 10.5H1v2h3v-2zm9-9.95h-2V3.5h2V.55zm7.45 3.91l-1.41-1.41-1.79 1.79 1.41 1.41 1.79-1.79zm-3.21 13.7l1.79 1.8 1.41-1.41-1.8-1.79-1.4 1.4zM20 10.5v2h3v-2h-3zm-8-5c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6-2.69-6-6-6zm-1 16.95h2V19.5h-2v2.95zm-7.45-3.91l1.41 1.41 1.79-1.8-1.41-1.41-1.79 1.8z')
const PAD_ICON = icon('M15 7.5V2H9v5.5l3 3 3-3zM7.5 9H2v6h5.5l3-3-3-3zM9 16.5V22h6v-5.5l-3-3-3 3zM16.5 9l-3 3 3 3H22V9h-5.5z')
const DISPLAY_ICON = icon('M21 2H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h7v2H8v2h8v-2h-2v-2h7c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H3V4h18v12z')

// The light on the sensor as CodeX starts (world/codex.js lux).
const ROOM_LUX = 250
// The overlays CodeX's view opens with: none, the board in clear view (its
// buttons are a click away, and on the keyboard).
const OVERLAYS_SHOWN = []
// Degrees as the rotation overlay shows them: to tenths.
const deg = (v) => (Math.round(Number(v) * 10) / 10 || 0).toFixed(1)

// A board's two buttons (BTN 0 and 1), as the panel and the boards page show them.
export function boardButtonsHtml() {
  return [0, 1].map((n) => `<button type="button" class="sim-board-btn" data-n="${n}" title="${tHtml('simPanel.buttonTitle', { n })}">${tHtml('simPanel.buttonFace', { n })}</button>`).join('\n')
}

// CodeX's keys (BTN_U .. BTN_B = 0 .. 5): its direction pad, then B and A,
// as the panel and the boards page show them.
export function codexButtonsHtml() {
  const key = (b, n, face, label) => `<button type="button" class="cx-btn cx-${b}" data-b="${n}" title="${tHtml(label)}" aria-label="${tHtml(label)}"><span aria-hidden="true">${face}</span></button>`
  return `<span class="cx-pad" role="group" aria-label="${tHtml('codex.pad')}">${key('L', 3, '◀', 'codex.left')}${key('U', 0, '▲', 'codex.up')}${key('D', 2, '▼', 'codex.down')}${key('R', 1, '▶', 'codex.right')}</span>`
    + `${key('B', 5, 'B', 'codex.buttonB')}${key('A', 4, 'A', 'codex.buttonA')}`
}

export class SimPanel {
  constructor(host, sim) {
    this.sim = sim
    // title and aria-label from one key
    const both = (key) => `title="${tHtml(key)}" aria-label="${tHtml(key)}"`
    const axisRow = (a) => `<div class="sim-rot-row">
            <span class="sim-rot-axis" style="color:${AXIS_COLORS[a]}" aria-hidden="true">${a}</span>
            <input type="range" class="sim-rot-range" data-axis="${a}" min="-180" max="180" step="0.1" value="0" aria-label="${tHtml('sim.rotate.slider', { axis: a })}">
            <input type="number" class="sim-rot-num" data-axis="${a}" min="-180" max="180" step="0.1" value="0.0" aria-label="${tHtml('sim.rotate.degrees', { axis: a })}"><span class="sim-rot-unit" aria-hidden="true">°</span>
          </div>`
    host.innerHTML = `
      <div class="sim-stage" data-off="true">
        <p class="sim-sound" aria-hidden="true" hidden></p>
        <div class="sim-view">
        <div class="sim-ovs" data-for="codex" hidden>
        <div class="sim-ov sim-ov-rotate" data-ov="rotate" role="group" aria-label="${tHtml('sim.rotate.label')}" hidden>
          <div class="sim-ov-title">${tHtml('sim.rotate.title')}</div>
          ${['X', 'Y', 'Z'].map(axisRow).join('')}
          <button type="button" class="sim-chip sim-rotate-reset">${tHtml('sim.rotate.reset')}</button>
        </div>
        <div class="sim-ov sim-ov-light" data-ov="light" role="group" aria-label="${tHtml('sim.light.title')}" hidden>
          <div class="sim-ov-title">${tHtml('sim.light.title')}</div>
          <div class="sim-light-row">
            <input type="range" class="sim-light" min="0" max="1000" value="${ROOM_LUX}" aria-label="${tHtml('simPanel.light')}">
            <output class="sim-light-out">${tHtml('sim.light.value', { lux: ROOM_LUX })}</output>
          </div>
        </div>
        <div class="sim-ov sim-ov-buttons" data-ov="buttons" role="group" aria-label="${tHtml('simPanel.buttons')}" hidden>
          <div class="sim-ov-keys">${codexButtonsHtml()}</div>
          <p class="sim-ov-note">${tHtml('sim.pad.note')}</p>
        </div>
        </div>
        </div>
      </div>
      <div class="sim-bar" role="toolbar" aria-label="${tHtml('simPanel.bar')}" hidden>
        <span class="sim-group" data-for="codebot codeair">
          <label class="sim-pick" title="${tHtml('simPanel.roomTitle')}">${ROOM_ICON}<select class="sim-room" aria-label="${tHtml('simPanel.room')}"></select></label>
        </span>
        <span class="sim-group" data-for="codebot codeair">
          <label class="sim-pick">${CAMERA_ICON}<select class="sim-camera" aria-label="${tHtml('simPanel.camera')}"></select></label>
          <button type="button" class="icon-btn sim-center" ${both('simPanel.center')}>${CENTER_ICON}</button>
        </span>
        <span class="sim-group sim-camgroup" data-for="codeair">
          <button type="button" class="icon-btn sim-camview" aria-pressed="false" ${both('simPanel.cameraView')}>${PHOTO_ICON}</button>
          <button type="button" class="icon-btn sim-hands" aria-pressed="false" ${both('simPanel.handsShow')}>${MOVE_ICON}</button>
          <button type="button" class="icon-btn sim-cardtog" aria-pressed="false" ${both('simPanel.cardShow')}>${CARD_ICON}</button>
        </span>
        <span class="sim-group" data-for="codebot codeair">
          <button type="button" class="sim-chip sim-props-btn" aria-pressed="false" title="${tHtml('simPanel.propsTitle')}">${PROPS_ICON}<span>${tHtml('simPanel.props')}</span></button>
        </span>
        <span class="sim-group sim-toggles" data-for="codex">
          <button type="button" class="icon-btn sim-tog" data-ov="rotate" aria-pressed="false" ${both('simPanel.rotateShow')}>${ROTATE_ICON}</button>
          <button type="button" class="icon-btn sim-tog" data-ov="light" aria-pressed="false" ${both('simPanel.lightShow')}>${LIGHT_ICON}</button>
          <button type="button" class="icon-btn sim-tog" data-ov="buttons" aria-pressed="false" ${both('simPanel.buttonsShow')}>${PAD_ICON}</button>
          <button type="button" class="icon-btn sim-full" aria-pressed="false" ${both('codex.fullTitle')}>${DISPLAY_ICON}</button>
        </span>
        ${SPEED_IN_BAR ? `<span class="sim-group">
          <select class="sim-speed" ${both('simPanel.speed')}></select>
        </span>` : ''}
        <span class="sim-group sim-buttons" data-for="codebot codeair" role="group" aria-label="${tHtml('simPanel.buttons')}">
          ${boardButtonsHtml()}
        </span>
        <a class="sim-chip sim-boards" data-for="codex codeair" href="./boards.html" target="_blank" rel="noopener" title="${tHtml('simPanel.moreBoardsTitle')}">${tHtml('simPanel.moreBoards')}</a>
        <button type="button" class="sim-chip sim-reset" data-for="codebot codeair" title="${tHtml('simPanel.reset')}"><span aria-hidden="true">↺</span> ${tHtml('simPanel.resetShort')}</button>
        <button type="button" class="icon-btn sim-gear" ${both('settings.open')}>⚙️</button>
        <button type="button" class="icon-btn sim-more" aria-expanded="false" hidden></button>
      </div>`
    const q = (s) => host.querySelector(s)
    this.stage = q('.sim-stage')
    this.bar = q('.sim-bar')
    sim.attachView(q('.sim-view'))
    this.settings = new SettingsPanel(this.stage, q('.sim-gear'), sim)
    this.props = new PropsPanel(this.stage, q('.sim-props-btn'), sim)

    // the camera menu; its title says how the one chosen moves
    const camera = (this.cameraSelect = q('.sim-camera'))
    for (const mode of CAMERA_MODES) camera.add(new Option(t(`simPanel.cam.${mode}`), mode))
    const shown = (mode) => {
      camera.value = mode
      camera.title = t(`simPanel.camHelp.${mode}`)
    }
    camera.addEventListener('change', () => sim.setCamera(camera.value))
    sim.addEventListener('camera', (e) => shown(e.detail))
    shown(sim.cameraMode)
    q('.sim-center').addEventListener('click', () => sim.setCamera(sim.cameraMode))

    const room = (this.roomSelect = q('.sim-room'))
    for (const [id, name] of Object.entries(ROOMS)) room.add(new Option(name, id))
    room.addEventListener('change', () => sim.setRoom(room.value))
    sim.addEventListener('place', () => this.showPlace())

    const speed = SPEED_IN_BAR && q('.sim-speed')
    if (speed) {
      for (const v of SPEEDS) speed.add(new Option(t('simPanel.speedValue', { speed: v === 0.5 ? '½' : v }), v, v === 1, v === 1))
      speed.addEventListener('change', () => sim.setSpeed(Number(speed.value)))
    }

    q('.sim-reset').addEventListener('click', () => sim.reset())

    // CodeX's overlays over the view, each shown and hidden by its button in the bar
    // Shown by the student's hand, it is a mission's `sim-tool` event (the screen's button is `screen`).
    const used = (name) => host.dispatchEvent(new CustomEvent('sim-tool', { detail: name }))
    for (const b of host.querySelectorAll('.sim-tog')) {
      b.addEventListener('click', () => {
        const on = b.getAttribute('aria-pressed') !== 'true'
        this.showOverlay(b.dataset.ov, on)
        if (on) used(b.dataset.ov)
      })
    }
    q('.sim-full').addEventListener('click', () => used('screen'))
    for (const name of OVERLAYS_SHOWN) this.showOverlay(name, true)

    // The ambient light: what the sensor reads, and the scene lit to match.
    const light = q('.sim-light')
    light.addEventListener('input', () => this.setLight(Number(light.value)))

    // Rotation: a slider and a number for each of CodeX's own axes, turning it
    // from upright; the keys, and Upright, turn it too and the overlay follows.
    const rot = q('.sim-ov-rotate')
    const field = (cls, a) => rot.querySelector(`.${cls}[data-axis="${a}"]`)
    const turn = () => sim.view?.setAngles?.(Object.fromEntries(['X', 'Y', 'Z'].map((a) => [a, Number(field('sim-rot-range', a).value)])))
    rot.addEventListener('input', (e) => {
      const a = e.target.dataset.axis
      if (!a) return
      if (e.target.classList.contains('sim-rot-range')) field('sim-rot-num', a).value = deg(e.target.value)
      else {
        // a number being typed turns it as soon as it reads as one, in range
        const v = Number(e.target.value)
        if (e.target.value === '' || !Number.isFinite(v) || v < -180 || v > 180) return
        field('sim-rot-range', a).value = v
      }
      turn()
    })
    rot.addEventListener('change', (e) => {
      if (!e.target.classList.contains('sim-rot-num')) return
      const a = e.target.dataset.axis
      const v = Number(e.target.value)
      const ok = e.target.value !== '' && Number.isFinite(v)
      const to = ok ? Math.min(180, Math.max(-180, v)) : Number(field('sim-rot-range', a).value)
      field('sim-rot-range', a).value = to
      e.target.value = deg(to)
      turn()
    })
    q('.sim-rotate-reset').addEventListener('click', () => sim.view?.resetOrient?.())
    this.stage.addEventListener('boardorient', (e) => this.showAngles(e.detail))
    this.rotFields = (a) => [field('sim-rot-range', a), field('sim-rot-num', a)]
    // What CodeAIR's camera sees, in a corner of the view: shown and hidden
    // here, and kept as the student left it for the next drone.
    this.cameraView = false
    const camview = q('.sim-camview')
    camview.addEventListener('click', () => {
      this.cameraView = !this.cameraView
      camview.setAttribute('aria-pressed', String(this.cameraView))
      this.showCameraView()
    })

    // CodeAIR in the student's hand: move arrows and rotation rings over it,
    // and the ranger card its rangefinders see. Each kept as the student left
    // it for the next drone.
    this.hands = false
    this.card = false
    for (const [cls, key] of [['.sim-hands', 'hands'], ['.sim-cardtog', 'card']]) {
      const b = q(cls)
      b.addEventListener('click', () => {
        this[key] = !this[key]
        b.setAttribute('aria-pressed', String(this[key]))
        this.showHands()
      })
    }

    for (const b of host.querySelectorAll('.sim-board-btn')) {
      const n = Number(b.dataset.n)
      holdButton(b, (down) => sim.press(n, down))
    }
    for (const b of host.querySelectorAll('.cx-btn')) {
      const n = Number(b.dataset.b)
      holdButton(b, (down) => sim.press(n, down))
    }
    // the CodeX's screen alone, filling the view (view.js lcdView), and back
    q('.sim-full').addEventListener('click', () => sim.view?.lcdView?.())
    this.stage.addEventListener('lcdview', (e) => q('.sim-full').setAttribute('aria-pressed', String(e.detail)))

    // While the board's speaker sounds, a note says so: a sound the student can't hear (the
    // speaker's slider at 0, a laptop's volume down) is still seen to play (Micro Musician's review).
    // A sight only, not read out: it comes and goes with each beep, and the sound itself is heard.
    this.soundNote = q('.sim-sound')
    const playing = () => this.showSound(this.soundOn && !sim.paused ? (settings.gain('speaker') > 0 ? 'on' : 'muted') : '')
    sim.addEventListener('frame', (e) => {
      const d = e.detail?.devices?.[0]
      // A recording counts while the speaker plays it (one played to its end stays listed until the program asks).
      const clips = !!d?.clips?.length && (sim.speaker ? sim.speaker.clipSounding() : d.clips.some((c) => c.level > 0))
      this.soundOn = sim.state === 'running' && !!d && (!!d.tone || clips || !!d.sound?.some((v) => v.level > 0))
      playing()
    })
    sim.addEventListener('state', () => {
      if (sim.state !== 'running') this.soundOn = false
      playing()
    })
    settings.addEventListener('change', playing)
    sim.addEventListener('state', () => this.refresh())
    sim.addEventListener('device', () => {
      this.newBoard()
      this.refresh()
    })

    // A bar too long for one line (a phone) shows its first, and a button for the rest.
    this.more = q('.sim-more')
    this.more.addEventListener('click', () => {
      this.barOpen = !this.barOpen
      this.fold()
    })
    // The keyboard (or a click from a script) reaching a control past the first line opens the rest.
    this.bar.addEventListener('focusin', (e) => {
      if (this.bar.dataset.fold !== 'folded') return
      const items = [...this.bar.children]
      const item = items.find((el) => el.contains(e.target))
      const top = Math.min(...items.filter((el) => el !== this.more && el.offsetParent !== null).map((el) => el.offsetTop))
      if (item && item !== this.more && item.offsetTop > top + 4) {
        this.barOpen = true
        this.fold()
      }
    })
    // Folding changes the bar's height, never its width: only a new width is a reason to measure again.
    new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width)
      if (w === this.barWidth) return
      this.barWidth = w
      requestAnimationFrame(() => this.fold())
    }).observe(this.bar)
  }

  /** The sound note: 'on', 'muted', or '' (none playing). */
  showSound(state) {
    const note = this.soundNote
    if ((note.dataset.state ?? '') === state) return
    note.dataset.state = state
    note.hidden = !state
    note.textContent = state ? t(state === 'on' ? 'simPanel.soundOn' : 'simPanel.soundMuted') : ''
  }

  /** Show or hide one of CodeX's overlays ('rotate', 'light' or 'buttons'); CodeX's own axes show with rotation. */
  showOverlay(name, on) {
    this.stage.querySelector(`.sim-ov-${name}`).hidden = !on
    this.bar.querySelector(`.sim-tog[data-ov="${name}"]`).setAttribute('aria-pressed', String(on))
    if (name !== 'rotate') return
    this.sim.view?.showAxes?.(on)
    if (on && this.sim.view?.angles) this.showAngles(this.sim.view.angles())
  }

  /** The rotation overlay showing angles (degrees, { X, Y, Z }); a number being typed in is left as it is. */
  showAngles(angles) {
    for (const [a, v] of Object.entries(angles)) {
      const [range, num] = this.rotFields(a)
      range.value = v
      if (document.activeElement !== num) num.value = deg(v)
    }
  }

  /** The light on CodeX's sensor, in lux, and its overlay showing it. */
  setLight(lux) {
    this.sim.setLight(lux)
    this.stage.querySelector('.sim-light').value = lux
    this.stage.querySelector('.sim-light-out').textContent = t('sim.light.value', { lux })
  }

  /** A board started afresh: upright in the room's light, the overlays as the student left them. */
  newBoard() {
    if (this.sim.targetId !== 'codex') return
    this.stage.querySelector('.sim-light').value = ROOM_LUX
    this.stage.querySelector('.sim-light-out').textContent = t('sim.light.value', { lux: ROOM_LUX })
    this.showAngles({ X: 0, Y: 0, Z: 0 })
    this.sim.view?.showAxes?.(!this.stage.querySelector('.sim-ov-rotate').hidden)
  }

  /** On a phone, one line of the bar or all of it: folded when it wraps, unless the student opened it. */
  fold() {
    const bar = this.bar
    if (bar.hidden) return
    // Measured with room kept for the button, so showing it does not change the answer.
    const phone = matchMedia(PHONE).matches
    bar.dataset.fold = phone ? 'measure' : ''
    const shown = [...bar.children].filter((el) => el !== this.more && el.offsetParent !== null)
    // (the first line on screen: on a phone the board's buttons are ordered first)
    const top = shown.length ? Math.min(...shown.map((el) => el.offsetTop)) : 0
    const wraps = phone && shown.some((el) => el.offsetTop > top + 4)
    const first = shown.filter((el) => el.offsetTop <= top + 4).map((el) => el.offsetHeight)
    bar.style.setProperty('--sim-row', `${first.length ? Math.max(...first) : 30}px`)
    bar.dataset.fold = !wraps ? '' : this.barOpen ? 'open' : 'folded'
    bar.scrollTop = 0
    this.more.hidden = !wraps
    const label = t(this.barOpen ? 'simPanel.fewer' : 'simPanel.more')
    this.more.textContent = this.barOpen ? '⌃' : '⌄'
    this.more.title = label
    this.more.setAttribute('aria-label', label)
    this.more.setAttribute('aria-expanded', String(!!this.barOpen))
  }

  // The room the board is in, as its dropdown shows it (a line course is a
  // prop, shown in the props panel).
  showPlace() {
    this.roomSelect.value = this.sim.room ?? KINDS[this.sim.targetId]?.env
  }

  refresh() {
    const on = this.sim.isConnected
    this.stage.dataset.off = String(!on)
    this.bar.hidden = !on
    for (const el of [...this.bar.querySelectorAll('[data-for]'), this.stage.querySelector('.sim-ovs')]) el.hidden = !el.dataset.for.split(' ').includes(this.sim.targetId)
    this.roomSelect.disabled = this.sim.state === 'running'
    if (on) this.showPlace()
    if (!on) this.settings.close({ focus: false })
    // props are a 3D room's: gone with it
    if (!on || !['codebot', 'codeair'].includes(this.sim.targetId)) this.props.close({ focus: false })
    else if (this.props.isOpen) this.sim.placeProps(true, this.props.picked)
    this.settings.refresh()
    this.showCameraView()
    this.showHands()
    requestAnimationFrame(() => this.fold())
  }

  /** CodeAIR's camera view as the bar's button has it (a view made since picks it up here too). */
  showCameraView() {
    this.sim.view?.showCameraView?.(this.cameraView && this.sim.targetId === 'codeair')
  }

  /** CodeAIR's handles and ranger card as the bar's buttons have them (a view made since picks them up here too). */
  showHands() {
    const air = this.sim.targetId === 'codeair'
    this.sim.view?.showHandles?.(this.hands && air)
    this.sim.view?.showCard?.(this.card && air)
  }
}
