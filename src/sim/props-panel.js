// The props panel: a CodeBot's or a CodeAIR's room, built by the student.
// Opened from the Props button on the simulator's bar, over the view's left
// side (on a phone, along its foot). Its tabs hold the props to add (line
// courses and mats, drone props, shapes, objects) and the student's saved
// environments; a prop picked shows its sizes, its turn and its color.
// While it is open, the props in the view are the student's to pick, drag,
// turn and size (view/prop-handles.js).
import { PROP_KINDS, PROP_TILES, PROP_GROUPS, PROP_COLORS, DIM_INDEX, MASS_RANGE, newProp, startsBoard, propMass, propMoves } from './props.js'
import { CARD_FONTS, CARD_PRESETS, PICTURE_PRESETS, cardPreset, imageForCard } from './cards.js'
import { ROOMS, KINDS } from './kinds.js'
import { listSaved, saveNamed, deleteNamed, layoutFile, readLayoutFile, fileName } from './props-store.js'
import { t, tHtml, fixed } from '../i18n/index.js'

let made = 0
const deg = (r) => Math.round((r * 180) / Math.PI)
const cm = (m) => Math.round(m * 1000) / 10
// a layout file: room for every card's picture (cards.js MAX_IMAGE)
const MAX_FILE = 25e6
// a phone's width (sim.css): the panel over the editor
const PHONE = '(max-width: 600px)'

export class PropsPanel {
  // stage: the element the panel sits over; button: the bar's Props button; sim: the SimDevice
  constructor(stage, button, sim) {
    this.sim = sim
    this.button = button
    this.stage = stage
    this.tab = 'lines'
    this.picked = null
    const id = (this.id = `sim-props-${++made}`)
    const el = (this.el = document.createElement('div'))
    el.className = 'sim-props'
    el.id = id
    el.hidden = true
    el.setAttribute('role', 'dialog')
    el.setAttribute('aria-labelledby', `${id}-title`)
    const tab = (g) => `<button type="button" role="tab" class="sim-chip sim-props-tab" data-tab="${g}" aria-selected="false" aria-controls="${id}-${g === 'saved' ? 'saved' : 'add'}">${tHtml(`props.group.${g}`)}</button>`
    el.innerHTML = `
      <div class="sim-props-head">
        <h2 id="${id}-title">${tHtml('props.title')}</h2>
        <span class="sim-props-count"></span>
        <button type="button" class="icon-btn sim-props-close" title="${tHtml('props.close')}" aria-label="${tHtml('props.close')}">✕</button>
      </div>
      <p class="sim-props-status" role="status" hidden></p>
      <div class="sim-props-body">
      <div class="sim-props-tabs" role="tablist" aria-label="${tHtml('props.kinds')}">${[...PROP_GROUPS, 'saved'].map(tab).join('')}</div>
      <div class="sim-props-add" id="${id}-add" role="tabpanel"></div>
      <div class="sim-props-saved" id="${id}-saved" role="tabpanel" hidden>
        <form class="sim-props-save">
          <label for="${id}-name">${tHtml('props.saveAs')}</label>
          <div class="sim-props-row">
            <input id="${id}-name" class="sim-props-name" maxlength="60" autocomplete="off" placeholder="${tHtml('props.namePlaceholder')}">
            <button type="submit" class="sim-chip">${tHtml('props.save')}</button>
          </div>
        </form>
        <ul class="sim-props-list" aria-label="${tHtml('props.savedList')}"></ul>
        <div class="sim-props-row sim-props-files">
          <button type="button" class="sim-chip sim-props-export">${tHtml('props.export')}</button>
          <label class="sim-chip sim-props-import">${tHtml('props.import')}<input type="file" accept=".json,application/json" hidden></label>
          <button type="button" class="sim-chip sim-props-clear">${tHtml('props.clear')}</button>
        </div>
        <p class="sim-props-note">${tHtml('props.savedNote')}</p>
      </div>
      <div class="sim-props-edit" hidden>
        <div class="sim-props-row sim-props-picked">
          <span class="sim-props-icon" aria-hidden="true"></span>
          <strong class="sim-props-what"></strong>
        </div>
        <div class="sim-props-dims"></div>
        <div class="sim-props-row sim-props-turn">
          <label for="${id}-yaw">${tHtml('props.turn')}</label>
          <button type="button" class="icon-btn sim-props-left" title="${tHtml('props.turnLeft')}" aria-label="${tHtml('props.turnLeft')}">⟲</button>
          <input id="${id}-yaw" type="number" class="sim-props-yaw" step="15" min="-180" max="180"><span aria-hidden="true">°</span>
          <button type="button" class="icon-btn sim-props-right" title="${tHtml('props.turnRight')}" aria-label="${tHtml('props.turnRight')}">⟳</button>
        </div>
        <div class="sim-props-row sim-props-mass">
          <label for="${id}-mass">${tHtml('props.mass')}</label>
          <input id="${id}-mass" type="number" class="sim-props-massn" min="${MASS_RANGE[0] * 1000}" max="${MASS_RANGE[1] * 1000}" step="any"><span aria-hidden="true">g</span>
          <label class="sim-props-fixed"><input type="checkbox" class="sim-props-immovable"> ${tHtml('props.immovable')}</label>
        </div>
        <div class="sim-props-row sim-props-colors">
          <label for="${id}-color">${tHtml('props.color')}</label>
          <input type="color" id="${id}-color" class="sim-props-color" data-field="color">
          <span class="sim-props-swatches" role="group" aria-label="${tHtml('props.colorQuick')}">${swatches(PROP_COLORS)}</span>
        </div>
        <div class="sim-props-card">
          <div class="sim-props-row">
            <span>${tHtml('props.lay')}</span>
            <button type="button" class="sim-chip sim-props-tilt" data-tilt="0">${tHtml('props.flat')}</button>
            <button type="button" class="sim-chip sim-props-tilt" data-tilt="90">${tHtml('props.standing')}</button>
            <label class="sim-props-dim"><span class="sr-only">${tHtml('props.tilt')}</span><input type="number" class="sim-props-tiltn" min="0" max="90" step="15" aria-label="${tHtml('props.tilt')}"><span aria-hidden="true">°</span></label>
          </div>
          <div class="sim-props-row">
            <span>${tHtml('props.picture')}</span>
            <label class="sim-chip">${tHtml('props.pictureFile')}<input type="file" class="sim-props-imgfile" accept="image/*" hidden></label>
            <button type="button" class="sim-chip sim-props-paste">${tHtml('props.paste')}</button>
            <select class="sim-props-preset" aria-label="${tHtml('props.preset')}">
              <option value="">${tHtml('props.presetNone')}</option>
              ${CARD_PRESETS.map((n) => `<option value="preset:${n}">${tHtml(`props.preset.${n}`)}</option>`).join('')}
            </select>
          </div>
          <label class="sim-props-textrow">${tHtml('props.text')}
            <textarea class="sim-props-text" rows="2" maxlength="80" data-field="text"></textarea>
          </label>
          <div class="sim-props-row">
            <select class="sim-props-font" data-field="font" aria-label="${tHtml('props.font')}">${CARD_FONTS.map((f) => `<option value="${f}" style="font-family:${f}">${tHtml(`props.font.${f}`)}</option>`).join('')}</select>
            <label>${tHtml('props.textColor')} <input type="color" class="sim-props-color" data-field="textColor"></label>
            <label>${tHtml('props.textBg')} <input type="checkbox" class="sim-props-textbg-on"> <input type="color" class="sim-props-color" data-field="textBg"></label>
          </div>
        </div>
        <div class="sim-props-row">
          <button type="button" class="sim-chip sim-props-dup">${tHtml('props.duplicate')}</button>
          <button type="button" class="sim-chip sim-props-del">${tHtml('props.delete')}</button>
          <button type="button" class="sim-chip sim-props-done">${tHtml('props.done')}</button>
        </div>
      </div>
      </div>
      <p class="sim-props-hint">${tHtml('props.hint')}</p>`
    stage.appendChild(el)
    const q = (s) => el.querySelector(s)

    // (a tab chosen lets the picked prop go: its props to add take the place of its controls)
    for (const b of el.querySelectorAll('.sim-props-tab')) b.addEventListener('click', () => { this.pick(null); this.showTab(b.dataset.tab) })
    el.querySelector('.sim-props-tabs').addEventListener('keydown', (e) => {
      // the arrow keys go from tab to tab
      const tabs = [...el.querySelectorAll('.sim-props-tab')]
      const i = tabs.indexOf(document.activeElement)
      if (i < 0 || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return
      e.preventDefault()
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
      next.focus()
      this.showTab(next.dataset.tab)
    })
    q('.sim-props-add').addEventListener('click', (e) => {
      const b = e.target.closest('[data-kind]')
      if (!b) return
      const p = this.sim.addProp(b.dataset.kind)
      if (!p) return
      this.pick(p.id)
      // a picture card asks for its picture at once
      if (PROP_TILES[b.dataset.kind].askImage) q('.sim-props-imgfile').click()
    })
    q('.sim-props-close').addEventListener('click', () => this.close())
    q('.sim-props-done').addEventListener('click', () => this.pick(null))
    q('.sim-props-del').addEventListener('click', () => this.picked && this.sim.removeProp(this.picked))
    q('.sim-props-dup').addEventListener('click', () => {
      const p = this.picked && this.sim.duplicateProp(this.picked)
      if (p) this.pick(p.id)
    })
    const turnBy = (d) => {
      const p = this._prop()
      if (p) this.sim.updateProp(p.id, { yaw: Math.atan2(Math.sin(p.yaw + d), Math.cos(p.yaw + d)) })
    }
    q('.sim-props-left').addEventListener('click', () => turnBy(Math.PI / 12))
    q('.sim-props-right').addEventListener('click', () => turnBy(-Math.PI / 12))
    q('.sim-props-yaw').addEventListener('change', (e) => {
      const v = Number(e.target.value)
      const p = this._prop()
      if (p && e.target.value !== '' && Number.isFinite(v)) this.sim.updateProp(p.id, { yaw: Math.atan2(Math.sin((v * Math.PI) / 180), Math.cos((v * Math.PI) / 180)) })
    })
    q('.sim-props-dims').addEventListener('change', (e) => {
      const what = e.target.dataset.dim
      const p = this._prop()
      const v = Number(e.target.value)
      if (!what || !p || e.target.value === '' || !Number.isFinite(v)) return
      const size = [...p.size]
      // centimetres, or a scale's percent: hundredths either way
      size[DIM_INDEX[what]] = v / 100
      if (['cylinder', 'sphere'].includes(p.kind)) size[1] = size[0]
      if (p.kind === 'sphere') size[2] = size[0]
      this.sim.updateProp(p.id, { size })
    })
    // grams as shown; cleared, its kind's own again
    q('.sim-props-massn').addEventListener('change', (e) => {
      const p = this._prop()
      const v = Number(e.target.value)
      if (!p) return
      if (e.target.value === '') this.sim.updateProp(p.id, { mass: null })
      else if (Number.isFinite(v) && v > 0) this.sim.updateProp(p.id, { mass: v / 1000 })
    })
    q('.sim-props-immovable').addEventListener('change', (e) => {
      if (this.picked) this.sim.updateProp(this.picked, { immovable: e.target.checked })
    })
    q('.sim-props-colors').addEventListener('click', (e) => {
      const c = e.target.dataset.color
      if (c && this.picked) this.sim.updateProp(this.picked, { color: c })
    })
    // a color picked, words typed, a font: each as it changes
    el.addEventListener('input', (e) => {
      const f = e.target.dataset.field
      if (!f || !this.picked) return
      if (f === 'textBg' && !q('.sim-props-textbg-on').checked) q('.sim-props-textbg-on').checked = true
      this.sim.updateProp(this.picked, { [f]: e.target.value }, { done: e.type === 'change' })
    })
    el.addEventListener('change', (e) => {
      const f = e.target.dataset.field
      if (f && this.picked) this.sim.updateProp(this.picked, { [f]: e.target.value })
    })
    q('.sim-props-textbg-on').addEventListener('change', (e) => {
      if (this.picked) this.sim.updateProp(this.picked, { textBg: e.target.checked ? q('[data-field="textBg"]').value : '' })
    })
    for (const b of el.querySelectorAll('.sim-props-tilt')) b.addEventListener('click', () => this._tilt(Number(b.dataset.tilt)))
    q('.sim-props-tiltn').addEventListener('change', (e) => {
      const v = Number(e.target.value)
      if (e.target.value !== '' && Number.isFinite(v)) this._tilt(v)
    })
    q('.sim-props-preset').addEventListener('change', (e) => {
      const p = this._prop()
      if (!p) return
      // a printed card's picture: the card as printed, at its height still
      const printed = PICTURE_PRESETS[e.target.value.replace(/^preset:/, '')]
      this.sim.updateProp(p.id, { image: e.target.value, ...(printed ? { size: [...printed.size, p.size[2]] } : {}) })
    })
    const imgFile = q('.sim-props-imgfile')
    imgFile.addEventListener('change', async () => {
      const f = imgFile.files?.[0]
      imgFile.value = ''
      if (f) await this.setImage(f)
    })
    q('.sim-props-paste').addEventListener('click', () => this.pasteImage())
    // a picture pasted anywhere in the panel, with a card picked
    el.addEventListener('paste', (e) => {
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))
      if (!item || !this._prop() || !PROP_KINDS[this._prop().kind].card) return
      e.preventDefault()
      this.setImage(item.getAsFile())
    })

    // saved environments, and files
    q('.sim-props-save').addEventListener('submit', (e) => {
      e.preventDefault()
      const name = q('.sim-props-name').value.trim() || t('props.defaultName')
      const ok = saveNamed({ name, room: this._room(), board: this.sim.targetId, props: this.sim.props })
      this._say(ok ? t('props.savedAs', { name }) : t('props.notSaved'))
      this.refreshSaved()
    })
    q('.sim-props-list').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]')
      if (!b) return
      const env = listSaved().find((s) => s.name === b.dataset.name)
      if (!env) return
      if (b.dataset.act === 'load') this.load(env)
      else if (b.dataset.act === 'export') this.download(env)
      else if (b.dataset.act === 'delete' && confirm(t('props.deleteConfirm', { name: env.name }))) {
        deleteNamed(env.name)
        this.refreshSaved()
      }
    })
    q('.sim-props-export').addEventListener('click', () => this.download({ name: q('.sim-props-name').value.trim() || t('props.defaultName'), room: this._room(), board: this.sim.targetId, props: this.sim.props }))
    const file = q('.sim-props-import input')
    file.addEventListener('change', async () => {
      const f = file.files?.[0]
      file.value = ''
      if (!f) return
      const layout = f.size < MAX_FILE ? readLayoutFile(await f.text()) : null
      if (!layout) return this._say(t('props.badFile'))
      if (this.load(layout) && layout.name) q('.sim-props-name').value = layout.name
    })
    q('.sim-props-clear').addEventListener('click', () => {
      if (this.sim.props.length && confirm(t('props.clearConfirm'))) {
        this.pick(null)
        this.sim.mission = false
        this.sim.setProps([], { restart: true })
      }
    })

    el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); this.close() }
    })
    button.setAttribute('aria-haspopup', 'dialog')
    button.setAttribute('aria-expanded', 'false')
    button.setAttribute('aria-controls', id)
    button.addEventListener('click', () => (el.hidden ? this.open() : this.close()))
    addEventListener('resize', () => this.isOpen && this._fit())

    sim.addEventListener('props', () => this.refresh())
    sim.addEventListener('props-placed', () => this.refresh())
    // the camera went back to the robot's start: out again to see the props
    sim.addEventListener('restarted', () => this.isOpen && this.sim.view?.overview?.())
    sim.addEventListener('props-unsaved', () => this._say(t('props.roomNotKept')))
    sim.addEventListener('prop-picked', (e) => this.pick(e.detail, { fromView: true }))
    this.showTab(this.tab)
  }

  open() {
    this.el.hidden = false
    // a mission's room: what is placed here is not kept
    if (this.sim.mission) this._say(t('props.missionRoom'), { stay: true })
    else this.el.querySelector('.sim-props-status').hidden = true
    this._fit()
    this.button.setAttribute('aria-expanded', 'true')
    this.button.setAttribute('aria-pressed', 'true')
    this.sim.placeProps(true, this.picked)
    this.sim.view?.overview?.()
    this.refresh()
    this.refreshSaved()
    this.el.querySelector('.sim-props-tab[aria-selected="true"]')?.focus()
  }

  // focus: back to the button (not when the simulator closes under it)
  close({ focus = true } = {}) {
    if (this.el.hidden) return
    this.el.hidden = true
    this.button.setAttribute('aria-expanded', 'false')
    this.button.setAttribute('aria-pressed', 'false')
    this.sim.placeProps(false)
    if (focus) this.button.focus()
  }

  // On a phone the view is a strip under the editor: the panel sits over
  // the editor, from the top of the page's work area down to the view.
  _fit() {
    const phone = matchMedia(PHONE).matches
    const area = phone && this.stage.closest('.workarea')
    if (!area) { this.el.style.top = this.el.style.maxHeight = ''; return }
    const top = area.getBoundingClientRect().top + 8
    const room = this.stage.getBoundingClientRect().top - 8 - top
    this.el.style.top = `${Math.max(8, top)}px`
    this.el.style.maxHeight = `${Math.max(220, room)}px`
  }

  get isOpen() {
    return !this.el.hidden
  }

  showTab(tab) {
    this.tab = tab
    for (const b of this.el.querySelectorAll('.sim-props-tab')) b.setAttribute('aria-selected', String(b.dataset.tab === tab))
    const add = this.el.querySelector('.sim-props-add')
    const saved = tab === 'saved'
    this.el.querySelector('.sim-props-saved').hidden = !saved
    add.hidden = saved
    if (!saved) {
      const board = this.sim.targetId
      add.innerHTML = Object.entries(PROP_TILES).filter(([, k]) => k.group === tab).map(([tile, k]) => {
        // a CodeAIR's helipad and a CodeBot's course say they start it there
        const starts = startsBoard(newProp(tile)) === board ? ` title="${tHtml('props.startsHere')}"` : ''
        return `<button type="button" class="sim-props-tile" data-kind="${tile}"${starts}><span class="sim-props-tile-icon" aria-hidden="true">${k.icon}</span><span>${tHtml(`props.kind.${tile}`)}</span></button>`
      }).join('')
    } else this.refreshSaved()
  }

  /** Pick a prop (its id; null: none): its controls in the panel, its handles in the view. */
  pick(id, { fromView = false } = {}) {
    if (id && !this.sim.props.some((p) => p.id === id)) id = null
    this.picked = id
    if (!fromView) this.sim.placeProps(this.isOpen, id)
    this.refresh()
  }

  // A card laid flat, stood up, or tilted between (degrees).
  _tilt(degrees) {
    const p = this._prop()
    if (!p) return
    const tilt = (Math.min(90, Math.max(0, degrees)) * Math.PI) / 180
    // lying flat it goes down to the floor; stood up, its foot on it
    const size = [...p.size]
    if (degrees === 0) size[2] = 0
    else if (p.size[2] < 0.01) size[2] = (Math.sin(tilt) * p.size[1]) / 2
    this.sim.updateProp(p.id, { tilt, size })
  }

  /** A picture (a file or a pasted image) on the picked card, made small enough to keep. */
  async setImage(blob) {
    const p = this._prop()
    if (!p || !PROP_KINDS[p.kind].card) return
    const url = await imageForCard(blob).catch(() => null)
    if (!url) return this._say(t('props.badImage'))
    this.sim.updateProp(p.id, { image: url })
  }

  /** The clipboard's picture on the picked card (the browser asks first). */
  async pasteImage() {
    try {
      for (const item of await navigator.clipboard.read()) {
        const type = item.types.find((ty) => ty.startsWith('image/'))
        if (type) return this.setImage(await item.getType(type))
      }
      this._say(t('props.noPaste'))
    } catch {
      this._say(t('props.noPaste'))
    }
  }

  _prop() {
    return this.sim.props.find((p) => p.id === this.picked) ?? null
  }

  _room() {
    return this.sim.room ?? KINDS[this.sim.targetId]?.env ?? null
  }

  /** Show the props laid, and the picked one's sizes, turn and color. */
  refresh() {
    const n = this.sim.props.length
    this.el.querySelector('.sim-props-count').textContent = n ? t('props.count', { count: n }) : ''
    this.el.querySelector('.sim-props-clear').disabled = !n
    const p = this._prop()
    if (!p && this.picked) this.picked = null
    const edit = this.el.querySelector('.sim-props-edit')
    edit.hidden = !p
    this.el.classList.toggle('has-pick', !!p)
    if (!p) return
    const k = PROP_KINDS[p.kind]
    // a printed card goes by its own name (the tile's that makes it)
    const printed = PICTURE_PRESETS[cardPreset(p)] && PROP_TILES[cardPreset(p)]
    edit.querySelector('.sim-props-icon').textContent = printed ? printed.icon : k.icon
    edit.querySelector('.sim-props-what').textContent = t(`props.kind.${printed ? cardPreset(p) : p.kind}`)
    const dims = edit.querySelector('.sim-props-dims')
    const want = k.dims.map(([w]) => w).join()
    if (dims.dataset.for !== `${p.kind}:${want}`) {
      dims.dataset.for = `${p.kind}:${want}`
      dims.innerHTML = k.dims.map(([what, lo, hi]) => {
        const label = k.card ? { w: 'w', d: 'cardH', h: 'lift' }[what] : p.kind === 'hoop' && what === 'h' ? 'middle' : what
        const scale = what === 'scale'
        return `<label class="sim-props-dim">${tHtml(`props.dim.${label}`)}
          <input type="number" data-dim="${what}" min="${scale ? lo * 100 : cm(lo)}" max="${scale ? hi * 100 : cm(hi)}" step="${scale ? 5 : 1}">
          <span aria-hidden="true">${scale ? '%' : 'cm'}</span></label>`
      }).join('')
    }
    for (const input of dims.querySelectorAll('input')) {
      if (document.activeElement === input) continue
      const v = p.size[DIM_INDEX[input.dataset.dim]]
      input.value = input.dataset.dim === 'scale' ? Math.round(v * 100) : fixed(cm(v), 1)
    }
    const set = (sel, v) => { const i = edit.querySelector(sel); if (document.activeElement !== i) i.value = v }
    const yaw = edit.querySelector('.sim-props-yaw')
    if (document.activeElement !== yaw) yaw.value = deg(p.yaw)
    const mass = edit.querySelector('.sim-props-mass')
    mass.hidden = !k.moves
    if (k.moves) {
      const g = propMass(p) * 1000
      set('.sim-props-massn', fixed(g, g < 10 ? 1 : 0))
      edit.querySelector('.sim-props-immovable').checked = !propMoves(p)
    }
    const colors = edit.querySelector('.sim-props-colors')
    colors.hidden = !k.color
    const quick = colors.querySelector('.sim-props-swatches')
    const offered = (k.colors ?? PROP_COLORS).join()
    if (quick.dataset.for !== offered) { quick.dataset.for = offered; quick.innerHTML = swatches(k.colors ?? PROP_COLORS) }
    for (const s of colors.querySelectorAll('.sim-props-swatch')) s.setAttribute('aria-pressed', String(s.dataset.color === p.color))
    set('.sim-props-color[data-field="color"]', p.color ?? '#ffffff')
    const card = edit.querySelector('.sim-props-card')
    card.hidden = !k.card
    if (k.card) {
      set('.sim-props-tiltn', deg(p.tilt ?? 0))
      set('.sim-props-text', p.text ?? '')
      set('.sim-props-font', p.font ?? 'sans-serif')
      set('[data-field="textColor"]', p.textColor ?? '#111111')
      set('[data-field="textBg"]', p.textBg ?? '#ffffff')
      edit.querySelector('.sim-props-textbg-on').checked = !!p.textBg
      set('.sim-props-preset', p.image?.startsWith('preset:') ? p.image : '')
    }
  }

  refreshSaved() {
    const list = this.el.querySelector('.sim-props-list')
    const all = listSaved()
    list.innerHTML = all.length ? all.map((e) => {
      const name = escape(e.name)
      const where = [e.room && ROOMS[e.room], t('props.propCount', { count: e.props.length })].filter(Boolean).join(' · ')
      return `<li><span class="sim-props-env"><strong>${name}</strong><small>${escape(where)}</small></span>
        <button type="button" class="sim-chip" data-act="load" data-name="${name}">${tHtml('props.load')}</button>
        <button type="button" class="icon-btn" data-act="export" data-name="${name}" title="${tHtml('props.exportOne', { name: e.name })}" aria-label="${tHtml('props.exportOne', { name: e.name })}">⬇</button>
        <button type="button" class="icon-btn" data-act="delete" data-name="${name}" title="${tHtml('props.deleteOne', { name: e.name })}" aria-label="${tHtml('props.deleteOne', { name: e.name })}">🗑</button></li>`
    }).join('') : `<li class="sim-props-none">${tHtml('props.noneSaved')}</li>`
  }

  /**
   * Lay a saved or imported environment: its room, if this board can be in
   * it, and its props. One in another room waits for Stop, as the bar's room
   * menu does: the robot cannot leave its room while its program runs. False
   * if it was not laid.
   */
  load(layout) {
    const name = layout.name || t('props.defaultName')
    const moves = layout.room && ROOMS[layout.room] && layout.room !== this._room()
    if (moves && this.sim.state === 'running') {
      this._say(t('props.stopFirst', { name }))
      return false
    }
    this.pick(null)
    // a saved room in place of a mission's: the student's own from here
    this.sim.mission = false
    if (moves) this.sim.setRoom(layout.room)
    this.sim.setProps(layout.props, { restart: true })
    this._say(t('props.loaded', { name }))
    return true
  }

  download(layout) {
    const blob = new Blob([layoutFile(layout)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = fileName(layout.name)
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  // A word in the panel's note, for a moment, and to a screen reader.
  // A word under the head, for a few seconds (`stay`: until the panel closes).
  _say(text, { stay = false } = {}) {
    const line = this.el.querySelector('.sim-props-status')
    line.textContent = text
    line.hidden = false
    clearTimeout(this._sayTimer)
    if (!stay) this._sayTimer = setTimeout(() => { line.hidden = true }, 5000)
  }
}

function escape(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

// The quick color buttons for a list of colors.
function swatches(colors) {
  return colors.map((c, i) => `<button type="button" class="sim-props-swatch" data-color="${c}" style="background:${c}" aria-pressed="false" aria-label="${tHtml('props.colorN', { n: i + 1 })}"></button>`).join('')
}
