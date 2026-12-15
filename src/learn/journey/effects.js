/**
 * A journey's effects (docs/mission-packs.md, "Journeys", `fx`): the motion
 * that shows a student what to do and answers what they did. Each is a short
 * moment, drawn in a layer of its own over the app that never takes a click.
 *
 *   ghost                   while a block step waits: the block flies from
 *                           the palette to where it goes (`to`), with a hand;
 *                           in Python, an arrow at the line where the card
 *                           goes (`pyTo`, else `to`), marked as a drop line
 *   beam <place> > <place>  once met: a line of light from one place to
 *                           another (to each part, for `part:`, which is
 *                           marked in the 3D world too)
 *   zoom <place>            once met: a marker in the 3D world on the
 *                           board's screen (the student comes close to read)
 *   pulse <place>           once met: a marker in the 3D world on each part
 *
 * A step that points at a part (`part:`) marks it in the 3D world too, from
 * the step's start until the next: the simulator's own marker (sim/view/
 * marker.js), on the part however the camera turns, never a box drawn over
 * the picture.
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
const WAITING = ['ghost'] // the effects shown while a step waits; the rest answer it
const BLOCKS_ONLY = ['ghost', 'morph'] // made of blocks: none in Python, where the coach's ring does the pointing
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
    this.marked = []
  }

  get reduced() {
    return document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  /** Everything drawn goes, and anything waiting to be drawn; the marks in the 3D world too, unless `marks` is false. */
  clear({ marks = true } = {}) {
    for (const t of this.timers) clearTimeout(t)
    this.timers = []
    clearInterval(this.slotTimer)
    this.layer.replaceChildren()
    if (marks) this.mark(null)
  }

  /**
   * Mark the parts a `part:` place names in the 3D world, beside any marked
   * already for this step; null takes every mark away.
   */
  mark(place) {
    if (!place) this.marked = []
    else if (place.startsWith('part:') && !this.marked.includes(place.slice(5))) this.marked = [...this.marked, place.slice(5)]
    else return
    this.keepMarks()
  }

  /** The simulator's marks as this step's: cheap when they are already. */
  keepMarks() {
    this.places.sim()?.mark?.(this.marked.length ? new RegExp(this.marked.map((r) => `(?:${r})`).join('|')) : null)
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
    const el = this._add('div', 'journey-fx-slot', { x: 0, y: 0, w: 0, h: 0 })
    const place = () => {
      const to = this.places.resolve(step.to)?.box
      el.hidden = !to
      if (!to) return
      // As wide as the block that goes there, when the palette shows it.
      const from = this.places.resolve(step.point)
      if (from?.block) this.slotSize = { w: from.box.w * 0.9, h: Math.max(from.box.h - 6, 24) }
      const size = this.slotSize ?? { w: 180, h: 36 }
      Object.assign(el.style, { left: `${to.x}px`, top: `${to.y}px`, width: `${size.w}px`, height: `${size.h}px` })
    }
    place()
    clearInterval(this.slotTimer)
    this.slotTimer = setInterval(() => (el.isConnected ? place() : clearInterval(this.slotTimer)), 250)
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
    this.clear({ marks: false })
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
    // A part it lands on is marked in the 3D world, where the student looks once the light has gone.
    this.mark(toPlace)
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

  /** The board's screen, marked in the 3D world: the student looks there, and comes close to read it. */
  zoom(place) {
    this.mark(place)
  }

  /** Each part, marked in the 3D world. */
  pulse(place) {
    this.mark(place)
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


