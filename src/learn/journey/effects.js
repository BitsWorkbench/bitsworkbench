/**
 * A journey's effects (docs/mission-packs.md, "Journeys", `fx`): the motion
 * that shows a student what to do and answers what they did. Each is a short
 * moment, drawn in a layer of its own over the app that never takes a click.
 *
 *   ghost                   while a block step waits: the block flies from
 *                           the palette to where it goes (`to`), with a hand,
 *                           and a block dropped loose by its outline snaps in;
 *                           in Python, an arrow at the line where the card
 *                           goes (`pyTo`, else `to`), marked as a drop line
 *   beam <place> > <place>  once met: a line of light from one place to
 *                           another (to each part, for `part:`)
 *   zoom <place>            once met: a magnifier on the board's screen
 *   pulse <place>           once met: each part glows and sends out rings
 *   morph                   once met: each of the student's blocks lights in
 *                           turn, one line of the program each
 *
 * The opening sweeps a light over the simulator; the finish throws confetti.
 *
 * The rules (measured in the design study): animate transform and opacity
 * only, no filters on anything that moves, every effect a moment that ends.
 * Under reduced motion (`:root[data-motion=reduce]` or the system setting)
 * nothing moves: the ghost stands still where the block goes, the beam is a
 * still line, the parts glow without rings, the confetti stays away.
 */
import * as Blockly from 'blockly/core'

const WAITING = ['ghost'] // the effects shown while a step waits; the rest answer it
const BLOCKS_ONLY = ['ghost', 'morph'] // made of blocks: none in Python, where the coach's ring does the pointing
// How near the outline a loose drop snaps in, in pixels on screen.
const SNAP = 60
const name = (fx) => fx.split(' ')[0]
const arg = (fx) => fx.slice(fx.indexOf(' ') + 1).trim()
const centre = (b) => [b.x + b.w / 2, b.y + b.h / 2]

export class Effects {
  /** `places`: the journey's Places, for boxes on the page, the program and the board's screen. */
  constructor({ places }) {
    this.places = places
    this.layer = document.createElement('div')
    this.layer.className = 'journey-fx'
    this.layer.setAttribute('aria-hidden', 'true')
    document.body.append(this.layer)
    this.timers = []
  }

  get reduced() {
    return document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  /** Everything drawn goes, and anything waiting to be drawn. */
  clear() {
    for (const t of this.timers) clearTimeout(t)
    this.timers = []
    clearInterval(this.slotTimer)
    this.unsnap?.()
    this.unsnap = null
    this.layer.replaceChildren()
  }

  /** Does a step have a "Show me" (a ghost to play again)? */
  hasHelp(step) {
    return !this._python() && !!step?.fx?.some((f) => name(f) === 'ghost') && !!step.point && !!step.to
  }

  /** In Python, only the effects that are not made of blocks. */
  _python() {
    return !!this.places.python?.()
  }

  _plays(fx) {
    return !(this._python() && BLOCKS_ONLY.includes(name(fx)))
  }

  /** The student's program as Python, for the `compare` card. */
  programText() {
    return this.places.programText()
  }

  /** A step waits for the student: its waiting effects; `again`, played on request. */
  waiting(step, { again = false } = {}) {
    if (again) this.clear()
    // In Python a card goes where the program's text says: a drop line there, and an arrow at it.
    if (this._python() && step.fx?.some((f) => name(f) === 'ghost')) this.dropLine(step)
    for (const fx of step.fx || []) {
      if (!WAITING.includes(name(fx)) || !this._plays(fx)) continue
      if (name(fx) === 'ghost') this.slot(step)
      this._later(() => this[name(fx)](step), again ? 0 : 450)
    }
  }

  /**
   * Where a ghost's block goes, marked with a dashed outline for as long as the
   * step waits, following the spot as the blocks area slides.
   */
  slot(step) {
    if (!step.to) return
    this.slotType = null
    const el = this._add('div', 'journey-fx-slot', { x: 0, y: 0, w: 0, h: 0 })
    const place = () => {
      const to = this.places.resolve(step.to)?.box
      el.hidden = !to
      if (!to) return
      // As wide as the block that goes there, when the palette shows it.
      const from = this.places.resolve(step.point)
      if (from?.block) {
        this.slotSize = { w: from.box.w * 0.9, h: Math.max(from.box.h - 6, 24) }
        // The kind of block that goes there, for the snap (the palette may close before the drop).
        this.slotType = from.block.type
      }
      const size = this.slotSize ?? { w: 180, h: 36 }
      Object.assign(el.style, { left: `${to.x}px`, top: `${to.y}px`, width: `${size.w}px`, height: `${size.h}px` })
    }
    place()
    clearInterval(this.slotTimer)
    this.slotTimer = setInterval(() => (el.isConnected ? place() : clearInterval(this.slotTimer)), 250)
    this.snapNear(step, el)
  }

  /**
   * A block of the step's kind the student drops loose near the outline
   * (`slot`) goes in there, as if dropped on the spot: a near miss of the
   * outline is not a wrong move. Near: its top left corner within SNAP pixels
   * of the outline's. Only where Blockly's own drop would take it: never
   * around a stack it is part of, nor knocking the blocks after it loose.
   */
  snapNear(step, outline) {
    const ws = this.places.workspace
    if (!ws) return
    this.unsnap?.()
    const fits = (block, target) => !block.getDescendants(false).includes(target.getSourceBlock())
      && ws.connectionChecker.canConnect(block.previousConnection, target, true, Infinity)
    const listener = (e) => {
      if (e.type !== Blockly.Events.BLOCK_DRAG || e.isStart) return
      const block = ws.getBlockById(e.blockId)
      if (!block || block.getParent() || !block.previousConnection || block.isInFlyout) return
      if (!this.slotType || block.type !== this.slotType) return
      const target = this.slotConnection(step)
      if (!target || outline.hidden || !fits(block, target)) return
      const at = block.getSvgRoot()?.getBoundingClientRect()
      const spot = outline.getBoundingClientRect()
      if (!at || Math.hypot(at.left - spot.left, at.top - spot.top) > SNAP) return
      // After the drag's own events, so Blockly has settled the block first.
      this._later(() => {
        if (block.isDisposed() || block.getParent() || target.isDisposed?.() || !fits(block, target)) return
        target.connect(block.previousConnection)
      }, 0)
    }
    ws.addChangeListener(listener)
    this.unsnap = () => ws.removeChangeListener(listener)
  }

  /**
   * The connection a step's `to` names: under an `after:` block, the start block's first, or a
   * `block:`'s first empty statement slot (into an empty if).
   */
  slotConnection(step) {
    const kind = step.to.split(':')[0]
    const block = this.places.resolve(step.to)?.block
    if (!block) return null
    if (kind === 'after') return block.nextConnection
    if (kind === 'start') return block.getInput('DO')?.connection ?? null
    if (kind === 'block') return block.inputList.find((i) => i.connection?.type === Blockly.ConnectionType.NEXT_STATEMENT && !i.connection.targetBlock())?.connection ?? null
    return null
  }

  /**
   * Where a Python card goes: a dashed line between the program's lines, and
   * an arrow pointing at it from the left, for as long as the step waits,
   * following the line as the editor scrolls.
   */
  dropLine(step) {
    const where = step.pyTo || step.to
    if (!where) return
    const line = this._add('div', 'journey-fx-drop', { x: 0, y: 0, w: 0, h: 0 })
    const arrow = this._add('div', 'journey-fx-drop-arrow', { x: 0, y: 0, w: 0, h: 0 })
    arrow.textContent = '➜'
    const place = () => {
      const to = this.places.resolve(where)?.box
      line.hidden = arrow.hidden = !to
      if (!to) return
      // An open palette over the start of the line: the line starts past it, on the program,
      // where there is room (a phone's palette covers most of the editor: the line is drawn over it).
      const fly = document.querySelector('.py-flyout:not([hidden])')?.getBoundingClientRect()
      const over = fly && fly.width && fly.left <= to.x && fly.right > to.x && fly.top <= to.y && fly.bottom >= to.y
      const left = over && to.x + to.w - (fly.right + 34) >= 160 ? fly.right + 34 : to.x
      const width = Math.max(to.x + to.w - left, 120)
      Object.assign(line.style, { left: `${left}px`, top: `${to.y - 2}px`, width: `${width}px`, height: '4px' })
      Object.assign(arrow.style, { left: `${left - 30}px`, top: `${to.y - 14}px`, width: '26px', height: '26px' })
    }
    place()
    clearInterval(this.slotTimer)
    this.slotTimer = setInterval(() => (line.isConnected ? place() : clearInterval(this.slotTimer)), 250)
  }

  /** A step is met: the effects that answer it. */
  met(step) {
    this.clear()
    for (const fx of step.fx || []) {
      const n = name(fx)
      if (!WAITING.includes(n) && this[n] && this._plays(fx)) this._later(() => this[n](arg(fx)), 120)
    }
  }

  opening() {
    this.clear()
    if (this.reduced) return
    const sim = this.places.resolve('sim')?.box
    if (!sim) return
    const clip = this._add('div', 'journey-fx-clip', sim)
    const band = document.createElement('div')
    band.className = 'journey-fx-sweep'
    clip.append(band)
    band.animate([{ transform: 'translateX(-140px)' }, { transform: `translateX(${sim.w + 20}px)` }], { duration: 1600, easing: 'ease-in-out', fill: 'both' })
    this._later(() => clip.remove(), 1800)
  }

  finish() {
    this.clear()
    if (this.reduced) return
    const colours = ['#f4d038', '#2e7d32', '#e53935', '#1e88e5', '#8e24aa']
    const h = innerHeight
    for (let i = 0; i < 70; i++) {
      const c = this._add('i', 'journey-fx-confetti', { x: Math.random() * innerWidth, y: -20, w: 8, h: 12 })
      c.style.background = colours[i % colours.length]
      c.animate([{ transform: 'translateY(0) rotate(0)' }, { transform: `translateY(${h + 40}px) rotate(${540 + Math.random() * 360}deg)` }],
        { duration: 1800 + Math.random() * 1400, delay: Math.random() * 900, easing: 'linear', fill: 'both' })
    }
    this._later(() => this.clear(), 4200)
  }

  // ------------------------------------------------------------ the effects

  /** The block flies from the palette to where it goes; under reduced motion it stands there, faint. */
  ghost(step) {
    const from = this.places.resolve(step.point)
    const to = this.places.resolve(step.to)?.box
    if (!from?.block || !to) return
    const f = from.box
    const ghost = this._blockPicture(from.block, f)
    if (!ghost) return
    const dx = to.x - f.x
    const dy = to.y - f.y
    if (this.reduced) {
      ghost.style.transform = `translate(${dx}px, ${dy}px)`
      ghost.style.opacity = 0.5
      return
    }
    const path = [
      { transform: 'translate(0, 0) scale(1)', opacity: 0, offset: 0 },
      { transform: 'translate(0, 0) scale(1.04)', opacity: 0.9, offset: 0.12 },
      { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 40}px) rotate(-3deg)`, opacity: 0.9, offset: 0.55 },
      { transform: `translate(${dx}px, ${dy}px)`, opacity: 0.9, offset: 0.85 },
      { transform: `translate(${dx}px, ${dy}px)`, opacity: 0, offset: 1 },
    ]
    const timing = { duration: 2600, iterations: 2, easing: 'ease-in-out', fill: 'both' }
    ghost.animate(path, timing)
    const hand = this._add('div', 'journey-fx-hand', { x: f.x + Math.min(30, f.w / 2), y: f.y + f.h / 2, w: 30, h: 30 })
    hand.textContent = '👆'
    hand.animate(path.map((k) => ({ ...k, transform: k.transform.replace(/ scale\([^)]*\)| rotate\([^)]*\)/g, '') })), timing)
    this._later(() => { ghost.remove(); hand.remove() }, 2600 * 2 + 100)
  }

  /** A line of light from one place to another, or to each of several parts. */
  beam(text) {
    const [fromPlace, toPlace] = text.split(' > ').map((s) => s.trim())
    const from = this.places.boxes(fromPlace)[0]
    const ends = this.places.boxes(toPlace)
    if (!from || !ends.length) return
    const sx = from.x + from.w
    const sy = from.y + from.h / 2
    const paths = ends.map((b) => {
      const [ex, ey] = centre(b)
      const bend = Math.min(160, Math.abs(ex - sx) / 2)
      return `<path d="M${sx},${sy} C${sx + bend},${sy - 100} ${ex - bend},${ey + 60} ${ex},${ey}"/>`
    })
    const svg = this._svg(`<g class="journey-fx-beam">${paths.join('')}</g>`)
    if (!this.reduced) svg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'ease-out' })
    this._later(() => {
      if (this.reduced) return svg.remove()
      svg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 600, fill: 'forwards' }).finished.then(() => svg.remove(), () => {})
    }, 2800)
  }

  /** A magnifier on what the board's screen shows, beside it, joined to it by a dotted line. */
  zoom(place) {
    const at = this.places.boxes(place)[0]
    const view = this.places.sim()
    const sim = this.places.resolve('sim')?.box
    if (!at || !view?.screenImage || !sim) return
    // Beside the screen, inside the simulator: the left if it fits, else the side with more room.
    const roomL = at.x - sim.x - 16
    const roomR = sim.x + sim.w - (at.x + at.w) - 16
    const onLeft = roomL >= 110 || roomL > roomR
    const d = Math.max(90, Math.min(160, onLeft ? roomL : roomR, sim.h - 40))
    const left = onLeft ? at.x - d - 12 : at.x + at.w + 12
    const top = Math.max(sim.y + 30, Math.min(at.y + at.h / 2 - d / 2, sim.y + sim.h - d - 6))
    const [cx, cy] = centre(at)
    this._svg(`<line class="journey-fx-tether" x1="${onLeft ? left + d : left}" y1="${top + d / 2}" x2="${cx}" y2="${cy}"/>
      <rect class="journey-fx-tether" x="${at.x}" y="${at.y}" width="${at.w}" height="${at.h}" rx="4"/>`)
    const lens = this._add('div', 'journey-fx-lens', { x: left, y: top, w: d, h: d })
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 2 * d
    lens.append(canvas)
    const draw = () => magnify(view.screenImage(), canvas)
    draw()
    // The program may still be drawing: the lens follows the screen for a while.
    const live = setInterval(() => (lens.isConnected ? draw() : clearInterval(live)), 250)
    this._later(() => clearInterval(live), 6000)
    if (!this.reduced) lens.animate([{ transform: 'scale(0.6)', opacity: 0 }, { transform: 'scale(1.06)', opacity: 1, offset: 0.7 }, { transform: 'scale(1)', opacity: 1 }], { duration: 380, easing: 'ease-out' })
  }

  /** Each part glows; with motion, rings go out from it. */
  pulse(place) {
    for (const b of this.places.boxes(place)) {
      const [x, y] = centre(b)
      const r = Math.max(13, Math.min(b.w, b.h))
      this._add('div', 'journey-fx-glow', { x: x - r, y: y - r, w: r * 2, h: r * 2 })
      if (this.reduced) continue
      for (const delay of [0, 700]) {
        const wave = this._add('div', 'journey-fx-wave', { x: x - 7, y: y - 7, w: 14, h: 14 })
        wave.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(4.2)', opacity: 0 }], { duration: 1400, delay, iterations: 2, easing: 'ease-out', fill: 'both' })
      }
    }
    this._later(() => this.layer.querySelectorAll('.journey-fx-glow').forEach((g) => g.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: 'forwards' })), 3400)
  }

  /** Each of the student's blocks lights in turn: one block, one line of Python. */
  morph() {
    const blocks = this.places.programBlocks()
    blocks.forEach((block, i) => {
      const box = this._blockBox(block)
      if (!box) return
      const bar = this._add('div', 'journey-fx-morph', box)
      if (this.reduced) return
      bar.animate([{ transform: 'scaleX(0)', opacity: 1 }, { transform: 'scaleX(1)', opacity: 1, offset: 0.6 }, { transform: 'scaleX(1)', opacity: 0 }],
        { duration: 1400, delay: i * 350, easing: 'ease-out', fill: 'both' })
    })
  }

  // ------------------------------------------------------------ drawing

  _later(fn, ms) {
    this.timers.push(setTimeout(fn, ms))
  }

  _add(tag, cls, { x, y, w, h }) {
    const el = document.createElement(tag)
    el.className = cls
    Object.assign(el.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` })
    this.layer.append(el)
    return el
  }

  _svg(inner) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('class', 'journey-fx-svg')
    svg.setAttribute('width', innerWidth)
    svg.setAttribute('height', innerHeight)
    svg.innerHTML = inner
    this.layer.append(svg)
    return svg
  }

  /** A block's own row on the page (not the blocks after it). */
  _blockBox(block) {
    const r = block.getSvgRoot()?.getBoundingClientRect()
    if (!r || !r.width) return null
    const scale = block.workspace.scale || 1
    return { x: r.left, y: r.top, w: Math.min(r.width, block.width * scale + 4), h: Math.min(r.height, block.height * scale) }
  }

  /** A copy of a palette block's picture, over it, in the palette's own styles. */
  _blockPicture(block, box) {
    const root = block.getSvgRoot()
    const host = block.workspace.getInjectionDiv?.() ?? root.closest('.injectionDiv')
    if (!root) return null
    const wrap = this._add('div', `journey-fx-ghost ${host?.className ?? ''}`, box)
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('class', 'blocklySvg')
    svg.setAttribute('width', box.w)
    svg.setAttribute('height', box.h)
    svg.style.overflow = 'visible'
    const copy = root.cloneNode(true)
    // Where the block's picture starts within its own group, at the palette's scale.
    const bb = root.getBBox()
    const scale = block.workspace.scale || 1
    copy.setAttribute('transform', `scale(${scale}) translate(${-bb.x}, ${-bb.y})`)
    svg.append(copy)
    wrap.append(svg)
    return wrap
  }
}


/**
 * Draw the lit part of a screen's picture, as large as fits in a circle, into
 * `canvas`: a student's few words sit in a corner of a dark screen, and a
 * magnifier on the whole screen would show only the dark.
 */
function magnify(image, canvas) {
  const { width: W, height: H, data } = image
  let x0 = W, y0 = H, x1 = -1, y1 = -1
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4
      if (data[o] + data[o + 1] + data[o + 2] > 60) {
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
    }
  }
  // Nothing lit: the whole screen. Else a square centred on what is, with a margin.
  let side = W, sx = 0, sy = 0
  if (x1 >= 0) {
    side = Math.min(W, Math.max(48, x1 - x0 + 1, y1 - y0 + 1) * 1.15)
    sx = (x0 + x1) / 2 - side / 2
    sy = (y0 + y1) / 2 - side / 2
  }
  const src = document.createElement('canvas')
  src.width = W
  src.height = H
  src.getContext('2d').putImageData(image, 0, 0)
  const ctx = canvas.getContext('2d')
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  // The circle's inscribed square holds the picture, so no corner of it is cut off.
  const inner = canvas.width / Math.SQRT2
  const pad = (canvas.width - inner) / 2
  const k = inner / side
  ctx.drawImage(src, pad - sx * k, pad - sy * k, W * k, H * k)
}
