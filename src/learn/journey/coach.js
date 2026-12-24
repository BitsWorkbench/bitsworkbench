/**
 * The journey's coach on screen: a gold ring on the place a step points at, a
 * moment's dimming around it, a bubble beside it with the step's words, a
 * strip of dots over the simulator for where the student is, cards beside the
 * simulator to explain, and the opening and finishing cards.
 *
 * It lies over the app in a layer of its own; only its bubble and cards take
 * clicks, so the student works the real app underneath. Places move (the
 * palette scrolls, a block is dragged, the window resizes), so while a step is
 * up the coach looks again a few times a second.
 *
 * The bubble must never stop the student doing the step. It sits clear of the
 * place and of what the step names to keep clear (where a block is dropped),
 * on whatever side has room. Its − button folds it to a small chip (one tap
 * brings it back), and while anything is dragged it fades and lets the pointer
 * through, holding still, so even where there is no room it cannot block a
 * drop. Folding was chosen over moving it by hand: one tap works the same by
 * mouse, touch and keyboard, needs no aim on a phone, and the bubble then
 * never sits where a student left it, over the next step's place.
 *
 * Keyboard and screen readers: the bubble is a labelled region whose words are
 * announced when a step opens and when it is met; when it is met, focus moves
 * to Next, unless the student is typing (in the code, a block's comment or
 * field) or at the board's keys: a space typed there would press Next and
 * lose the rest, and the board's keys would stop working. Nothing
 * moves on its own; Escape folds the bubble, as − does.
 */
import { t } from '../../i18n/index.js'
import { esc } from '../esc.js'

/**
 * Whether the student is typing: focus in a text box or editable text (the
 * code, a block's comment or field), or at the simulated board's keys
 * (CodeX's A and B; SimView.keysInUse). A drag that turns the camera
 * focuses the board too, and leaves Next to take the focus.
 */
const typing = () => {
  const el = document.activeElement
  return !!el && (el.isContentEditable || el.hasAttribute('data-keys-in-use') || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(button|checkbox|radio|range|submit|reset|file|color)$/i.test(el.type)) || el.tagName === 'SELECT')
}

const FOLLOW_MS = 250
const DRAG_PX = 6 // a press that moves this far is a drag: the bubble lets it through
const KEEP_MARGIN = 16 // around a place the bubble keeps clear of: room for a fingertip

/** The area two boxes share (0 when they do not meet). */
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
const grow = (b, m) => ({ x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m })

export class Coach extends EventTarget {
  /**
   * `md(text)`: Markdown to HTML, in the student's mode; `menuOpen()`: is a
   * menu of the blocks area open (one the bubble then makes way for)?
   */
  constructor({ md, menuOpen = () => false }) {
    super()
    this.md = md
    this.menuOpen = menuOpen
    this.layer = document.createElement('div')
    this.layer.className = 'journey-layer'
    this.layer.innerHTML = `<div class="journey-ring" aria-hidden="true"></div><div class="journey-also" aria-hidden="true"></div>
      <div class="journey-strip" role="status"></div>
      <section class="journey-bubble" role="region" aria-label="${esc(t('journey.guide'))}" tabindex="-1" hidden><span class="journey-arrow" aria-hidden="true"></span>
        <button type="button" class="journey-fold" data-journey="fold" aria-label="${esc(t('journey.hide'))}" title="${esc(t('journey.hide'))}"><span aria-hidden="true">−</span></button>
        <button type="button" class="journey-chip" data-journey="unfold"><span class="journey-chip-n"></span><span class="journey-chip-open">${esc(t('journey.unhide'))}</span></button>
        <div class="journey-body"></div></section>
      <aside class="journey-card" hidden></aside>
      <section class="journey-centre" role="dialog" aria-modal="false" hidden></section>
      <div class="journey-live sr-only" aria-live="polite"></div>`
    document.body.append(this.layer)
    // While there is a strip, the goals' row makes room for it (app.css, .goals-dock).
    document.documentElement.dataset.journeyStrip = ''
    this.$ = (s) => this.layer.querySelector(s)
    this.layer.addEventListener('click', (e) => {
      const b = e.target.closest('[data-journey]')
      if (b) this.dispatchEvent(new CustomEvent('action', { detail: { action: b.dataset.journey, value: b.dataset.value } }))
    })
    this.layer.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.$('.journey-bubble').contains(e.target)) {
        // Only the fold: not the page's Escape too, which stops a running program.
        e.preventDefault()
        e.stopPropagation()
        this.dispatchEvent(new CustomEvent('action', { detail: { action: 'fold' } }))
      }
    })
    this._resize = () => {
      this.follow()
      this._cardFit?.()
      this._centreFit?.()
    }
    addEventListener('resize', this._resize)
    this._watchDrags()
    this._watchMenus()
  }

  /**
   * While one of the blocks area's menus is open (a field's dropdown, a
   * right-click menu), the bubble makes way: Blockly draws its menus inside
   * the blocks area, under the layer the bubble is in, so the bubble would
   * cover them. Looked at as the student presses, taps or types, and with
   * the bubble's own following (a menu that closes by itself).
   */
  _watchMenus() {
    const look = () => setTimeout(() => this._menus(), 30)
    this._menuEvents = { pointerup: look, contextmenu: look, keyup: look }
    for (const [type, fn] of Object.entries(this._menuEvents)) document.addEventListener(type, fn, true)
  }

  _menus() {
    const open = !!this.menuOpen()
    this.layer.classList.toggle('menu-open', open)
    // Open, it is looked at again until it closes: a menu can close by fading, with no event after (a tap
    // outside the blocks area), and a question step has no following to catch it.
    clearTimeout(this._menuLater)
    if (open) this._menuLater = setTimeout(() => this._menus(), 300)
  }

  /**
   * Any drag on the page (a block from the palette, the blocks area, the
   * simulator's view, a Python card) fades the bubble and lets the pointer
   * through until it ends. Listened for in the capture phase, before Blockly
   * or the simulator see the press.
   */
  _watchDrags() {
    let press = null
    let html = false // an HTML drag (a Python card): it ends with dragend, not the pointer
    const end = () => {
      press = null
      if (this.passing && !html) this.pass(false)
    }
    this._drags = {
      pointerdown: (e) => (press = this.layer.contains(e.target) ? null : { x: e.clientX, y: e.clientY }),
      pointermove: (e) => press && !this.passing && Math.hypot(e.clientX - press.x, e.clientY - press.y) > DRAG_PX && this.pass(true),
      pointerup: end,
      pointercancel: end,
      dragstart: () => {
        html = true
        this.pass(true)
      },
      dragend: () => {
        html = false
        end()
      },
    }
    for (const [type, fn] of Object.entries(this._drags)) document.addEventListener(type, fn, true)
  }

  /** While something is dragged: the bubble faint, the pointer through it, and it holds still. */
  pass(on) {
    this.passing = on
    this.layer.classList.toggle('passing', on)
    if (!on) this.follow()
  }

  get reduced() {
    return document.documentElement.dataset.motion === 'reduce' || matchMedia('(prefers-reduced-motion: reduce)').matches
  }

  announce(text) {
    const live = this.$('.journey-live')
    live.textContent = ''
    setTimeout(() => (live.textContent = text), 60)
  }

  /** The strip over the simulator, or heading the goals' row while there is none: the journey's title, a dot per step, and the objective the step serves. */
  strip({ title, index, count, done, over, where = '' }) {
    const s = this.$('.journey-strip')
    s.hidden = !over
    if (!over) return
    Object.assign(s.style, { left: `${over.x}px`, top: `${over.y}px`, width: `${over.w}px` })
    const dots = Array.from({ length: count }, (_, i) => `<i class="${done.has(i) ? 'done' : i === index ? 'here' : ''}"></i>`).join('')
    s.innerHTML = `<span class="journey-strip-title">${esc(title)}</span><span class="journey-dots" aria-hidden="true">${dots}</span><span class="journey-strip-where">${index >= 0 && index < count ? esc(where) : ''}</span>`
    // As tall as its dots need (a long mission's wrap): the goals' row leaves it this much (app.css, .goals-dock).
    document.documentElement.style.setProperty('--strip-h', `${s.offsetHeight}px`)
  }

  /** The bubble shown, unfolded, its chip naming the objective the step serves (`chip`). */
  _open(chip) {
    const b = this.$('.journey-bubble')
    b.hidden = false
    this.folded = false
    b.classList.remove('folded')
    b.querySelector('.journey-chip-n').textContent = `💬 ${chip}`
    return b
  }

  /**
   * A step: its words in the bubble beside `locate()`'s place (a function, as
   * the place moves), the ring on it, and buttons for help. `also()` gives
   * the boxes of more places to ring with it (both wheels' speeds), the
   * bubble staying by the first; `avoid()` the boxes the bubble must keep
   * clear of besides the place (where the step's block is dropped); `over()`
   * the simulator's box, where the bubble goes when no room beside the place
   * is clear; `tip`, a line of help under the words. `where` heads the
   * bubble with the objective the step serves ("Objective 4: Name that
   * number"), and `chip` says it short on the folded bubble. `toSim`, for a
   * step a board on USB cannot meet: why, over a button to the simulator.
   */
  step({ index, where, chip, html, locate, also = null, avoid = null, over = null, tip = '', toSim = null, hints = 0, hintShown = null, skippable = false, showMe = false, read = false, fresh = true, doneBefore = false }) {
    this.locate = locate
    this.also = also
    this.avoid = avoid
    this.over = over
    this.lastBox = null
    this.good = false
    const b = this._open(chip)
    b.classList.remove('good')
    b.classList.toggle('pop', fresh && !this.reduced)
    this._body(b, index, `<p class="journey-n">${esc(where)}</p>
      <div class="journey-say">${html}</div>
      ${toSim ? `<div class="journey-to-sim"><p>${esc(toSim)}</p><button type="button" class="btn btn-small" data-journey="to-sim">${esc(t('leave.toSim'))}</button></div>` : ''}
      ${tip ? `<p class="journey-tip">${tip}</p>` : ''}
      ${hintShown ? `<div class="journey-hint">💡 ${hintShown}</div>` : ''}
      <div class="journey-row">
        ${this._back()}
        ${showMe ? `<button type="button" class="btn-plain journey-link" data-journey="show-me">${esc(t('journey.showMe'))}</button>` : ''}
        ${hints && !hintShown ? `<button type="button" class="btn-plain journey-link" data-journey="hint">${esc(t('journey.hint'))}</button>` : ''}
        ${skippable && !doneBefore ? `<button type="button" class="btn-plain journey-link" data-journey="skip">${esc(t('journey.skip'))}</button>` : ''}
        ${doneBefore && !read ? `<span class="journey-before">✓ ${esc(t('journey.doneBefore'))}</span>` : ''}
        ${doneBefore || read ? `<button type="button" class="btn btn-small journey-next" data-journey="next">${esc(t('journey.next'))}</button>` : ''}
      </div>`)
    this.$('.journey-centre').hidden = true
    if (fresh) this.dim()
    this.follow()
    this._following()
  }

  /** The step is met: the bubble turns green with the cheer, and Next takes the focus (not from typing). */
  met({ html }) {
    this.good = true
    const b = this.$('.journey-bubble')
    // Folded or not, the cheer and Next show: the student has something new to press.
    this.folded = false
    b.classList.remove('folded')
    b.classList.add('good')
    this._body(b, this._bodyAt, `<p class="journey-n">✓ ${esc(t('journey.done'))}</p>
      <div class="journey-say">${html || ''}</div>
      <div class="journey-row">${this._back()}<button type="button" class="btn btn-small journey-next" data-journey="next">${esc(t('journey.next'))}</button></div>`)
    this.$('.journey-ring').hidden = true
    this.$('.journey-ring').classList.remove('dim')
    this.follow()
    if (!typing()) b.querySelector('.journey-next').focus({ preventScroll: true })
  }

  /**
   * A question in the bubble, over the simulator; `picked`, the answers
   * picked. Each answer's `correct` is true, false, or for a paid question
   * not judged yet, undefined (shown waiting); `solved` says when a paid
   * question is answered (else: once a correct one is picked). `order`, the
   * answers' indexes in the order shown; each answer keeps its own index.
   */
  ask({ index, where, chip, html, answers, picked, over, cheer, solved = undefined, order = answers.map((_, i) => i) }) {
    this.locate = () => over && { box: { x: over.x + over.w / 2 - 1, y: over.y + 40, w: 2, h: 2 } }
    this.also = null
    this.avoid = null
    this.over = null
    // Solved once every right answer is picked: with several, the student finds them all.
    solved ??= answers.some((a) => a.correct === true) && answers.every((a, i) => a.correct !== true || picked.has(i))
    // What the last pick says, while it is not solved: try again, or right and there are more.
    const last = answers[[...picked].at(-1)]
    this.good = solved
    const b = this._open(chip)
    b.classList.toggle('good', solved)
    const mark = (a) => (a.correct === true ? 'data-right' : a.correct === false ? 'data-wrong' : 'data-waiting')
    this._body(b, index, `<p class="journey-n">${esc(where)}</p>
      <div class="journey-say">${html}</div>
      <div class="journey-answers">${order.map((i) => [answers[i], i]).map(([a, i]) => `<button type="button" data-journey="answer" data-value="${i}" ${picked.has(i) ? mark(a) : ''} ${solved ? 'disabled' : ''}>${a.html}</button>`).join('')}</div>
      ${!solved && last?.correct === false ? `<p class="journey-again" role="status">${esc(t('journey.wrong'))}</p>` : ''}
      ${!solved && last?.correct === true ? `<p class="journey-more" role="status">${esc(t('journey.more'))}</p>` : ''}
      ${solved ? `<div class="journey-say">${cheer || ''}</div><div class="journey-row">${this._back()}<button type="button" class="btn btn-small journey-next" data-journey="next">${esc(t('journey.next'))}</button></div>` : this.back ? `<div class="journey-row">${this._back()}</div>` : ''}`)
    this.$('.journey-ring').hidden = true
    this.$('.journey-centre').hidden = true
    this.follow()
    if (solved && !typing()) b.querySelector('.journey-next').focus({ preventScroll: true })
  }

  /** Is the focus in the bubble? */
  get focused() {
    return this.$('.journey-bubble').contains(document.activeElement)
  }

  /** The bubble itself takes the focus. */
  focus() {
    this.$('.journey-bubble').focus({ preventScroll: true })
  }

  /** Next takes the focus, if the bubble has one (not from typing). */
  focusNext() {
    if (!typing()) this.$('.journey-bubble:not([hidden]) .journey-next')?.focus({ preventScroll: true })
  }

  /**
   * ‹ Back, to the step before, while there is one in the same chapter (the
   * journey sets `back` for each step it shows): to read it again, done, with Next.
   */
  _back() {
    return this.back ? `<button type="button" class="btn-plain journey-link journey-back" data-journey="back">${esc(t('journey.back'))}</button>` : ''
  }

  /**
   * The bubble's contents for step `index`. A `more` the student opened stays
   * open when the same step is drawn again (a hint, an answer picked, met).
   */
  _body(b, index, html) {
    const body = b.querySelector('.journey-body')
    const open = this._bodyAt === index && !!body.querySelector('.journey-more-read[open]')
    body.innerHTML = html
    this._bodyAt = index
    if (open) body.querySelector('.journey-more-read')?.setAttribute('open', '')
  }

  /** A card beside the simulator, over the terminal: `html`, or null to take it away. */
  card(html, under) {
    const c = this.$('.journey-card')
    c.hidden = !html || !under
    if (c.hidden) return
    c.innerHTML = html
    // Over the terminal where it has room, but always inside the window (a
    // short or folded terminal, a phone's narrow side), scrolling when taller.
    // Fitted again when the window changes and when a picture in it loads.
    const fit = () => {
      if (this._cardFit !== fit || c.hidden) return
      const w = Math.min(Math.max(under.w - 16, 220), innerWidth - 24)
      c.style.width = `${w}px`
      c.style.maxHeight = `${Math.max(120, innerHeight - 24)}px`
      c.style.left = `${Math.max(12, Math.min(under.x + 8, innerWidth - w - 12))}px`
      c.style.top = `${Math.max(12, Math.min(under.y + 8, innerHeight - c.offsetHeight - 12))}px`
    }
    this._cardFit = fit
    fit()
    for (const img of c.querySelectorAll('img')) if (!img.complete) img.addEventListener('load', fit, { once: true })
  }

  /** The opening, the finish and the pause: a card over the simulator, with buttons. */
  centre(html, over, { focus = true } = {}) {
    this.locate = null
    this.$('.journey-bubble').hidden = true
    this.$('.journey-ring').hidden = true
    this.$('.journey-ring').classList.remove('dim')
    const c = this.$('.journey-centre')
    c.hidden = false
    c.innerHTML = html
    // Never taller than the window, and moved up as far as it must be, so its
    // buttons are always on screen; what does not fit scrolls inside it, the
    // buttons staying in sight (app.css). Fitted again when the window changes
    // (a phone turned, a zoom) and when a picture in it loads.
    // `over` is the area it goes over, or a function that measures it, so a resize fits it to the area as it is now.
    const fit = () => {
      if (this._centreFit !== fit || c.hidden) return
      const at = typeof over === 'function' ? over() : over
      const want = at ? at.y + Math.min(48, at.h / 6) : 80
      // Inside the area it is over (the simulator), so it leaves the mission bar beside it clear,
      // unless that is too narrow for it: then inside the window.
      let [from, to] = [Math.max(0, at?.x ?? 0), Math.min(innerWidth, at ? at.x + at.w : innerWidth)]
      if (to - from < 244) [from, to] = [0, innerWidth]
      const w = Math.min(360, to - from - 24)
      c.style.width = `${w}px`
      c.style.left = `${Math.max(from + 12, Math.min((from + to) / 2 - w / 2, to - w - 12))}px`
      c.style.maxHeight = `${Math.max(120, innerHeight - 24)}px`
      c.style.top = `${Math.max(12, Math.min(want, innerHeight - c.offsetHeight - 12))}px`
      c.toggleAttribute('data-scrolls', c.scrollHeight > c.clientHeight + 1)
    }
    this._centreFit = fit
    fit()
    for (const img of c.querySelectorAll('img')) if (!img.complete) img.addEventListener('load', fit, { once: true })
    clearInterval(this.timer)
    if (focus) (c.querySelector('h2') || c.querySelector('button'))?.focus({ preventScroll: true })
  }

  /**
   * Fold the bubble (−, or Escape) to a chip that says the step and brings it
   * back, placed clear of the step's places like the bubble; the ring stays on
   * the place. (The chip is the way back: the strip over the simulator, short of room on a
   * phone, gets no button of its own.)
   */
  fold(folded) {
    const b = this.$('.journey-bubble')
    if (b.hidden) return
    this.folded = folded
    b.classList.toggle('folded', folded)
    this.follow()
    // Unfolded, the bubble itself: on − an Enter (a phone's, the next key) would fold it straight back.
    // Escape still folds it, and Tab reaches − next.
    ;(folded ? b.querySelector('.journey-chip') : b).focus({ preventScroll: true })
  }

  hide() {
    clearInterval(this.timer)
    this.locate = null
    for (const s of ['.journey-bubble', '.journey-card', '.journey-centre', '.journey-strip']) this.$(s).hidden = true
    this.$('.journey-ring').hidden = true
    this.$('.journey-ring').classList.remove('dim')
  }

  /** Dim all but the place for a moment, so the eye finds it. */
  dim() {
    const d = this.$('.journey-ring')
    d.classList.add('dim')
    clearTimeout(this.dimTimer)
    this.dimTimer = setTimeout(() => d.classList.remove('dim'), this.reduced ? 2400 : 1300)
  }

  _following() {
    clearInterval(this.timer)
    this.timer = setInterval(() => this.follow(), FOLLOW_MS)
  }

  /** Put the ring on the place and the bubble beside it, where there is room. */
  follow() {
    this._menus()
    if (!this.locate) return
    const b = this.$('.journey-bubble')
    const ring = this.$('.journey-ring')
    let found = this.locate()
    // Never a ring on what is off the screen: the bubble waits, unanchored, for the controller to bring it back.
    const b0 = found?.box
    if (b0 && (b0.x + b0.w / 2 < 0 || b0.y + b0.h / 2 < 0 || b0.x + b0.w / 2 > innerWidth || b0.y + b0.h / 2 > innerHeight)) found = null
    // A met step's place can go (the block the student changed no longer matches): the bubble stays where it was.
    const box = found?.box ?? (this.good ? this.lastBox : null)
    if (found?.box) this.lastBox = found.box
    ring.hidden = !found?.box || this.good
    if (box) {
      Object.assign(ring.style, { left: `${box.x - 5}px`, top: `${box.y - 5}px`, width: `${box.w + 10}px`, height: `${box.h + 10}px` })
    }
    this._alsoRings(found?.box)
    // While something is dragged the bubble holds still (faint, the pointer through it): no jumping under the hand.
    if (b.hidden || this.passing) return
    const W = this.folded ? 0 : Math.min(290, innerWidth - 16)
    b.style.width = W ? `${W}px` : ''
    const w = W || b.offsetWidth || 150
    const H = b.offsetHeight || (this.folded ? 44 : 140)
    const at = box || { x: innerWidth / 2, y: 70, w: 0, h: 0 }
    // A place may ask for a side (a line of code: to its right, past the line's end, so the code stays in sight).
    if (found) this.lastSide = found.side ? { side: found.side, beside: found.beside ?? found.box } : null
    const prefer = box && this.lastSide
    const by = prefer?.beside ?? at
    // Each side slides along its edge to stay on screen (a place at the screen's edge, like Run, keeps its
    // bubble beside it, the arrow moving to point at it), so only the distance from the place can fail to fit.
    const slideX = (l) => Math.max(6, Math.min(l, innerWidth - w - 6))
    const slideY = (tp) => Math.max(6, Math.min(tp, innerHeight - H - 6))
    const around = (a, beside = a) => [
      ['below', slideX(a.x + a.w / 2 - w / 2), a.y + a.h + 14],
      ['above', slideX(a.x + a.w / 2 - w / 2), a.y - H - 14],
      ['right', beside.x + beside.w + 14, slideY(a.y + a.h / 2 - H / 2)],
      ['left', a.x - w - 14, slideY(a.y + a.h / 2 - H / 2)],
    ]
    const sides = around(at, by)
    if (prefer) sides.sort((a, b) => (b[0] === prefer.side) - (a[0] === prefer.side))
    // What the bubble must not cover: the place itself, and what the step keeps clear (where its block goes).
    // (Beside the place the bubble sits 14px off it, its arrow between; around the rest, a fingertip's room.)
    // The place and the step's other ringed places come first: covering them hides what the step is about.
    const mine = [box, ...(box && this.also ? this.also() : [])].filter(Boolean)
    const kept = (this.avoid?.() ?? []).map((k) => grow(k, KEEP_MARGIN))
    // Beside the place first, the arrow pointing at it; else over the simulator (on a phone the blocks area
    // can be too short for room clear of both the place and the drop under it), at its top, middle or
    // bottom; else beside what is kept clear, on its far side from the place, or in a corner of the screen.
    // Those point at nothing.
    const sim = this.over?.()
    const overSim = sim ? [sim.y + 8, sim.y + (sim.h - H) / 2, sim.y + sim.h - H - 8].map((tp) => ['none', sim.x + (sim.w - w) / 2, tp]) : []
    const away = kept.flatMap((k) => around(k).map(([, l, tp]) => ['none', l, tp]))
    const corners = [[6, 6], [innerWidth - w - 6, 6], [6, innerHeight - H - 6], [innerWidth - w - 6, innerHeight - H - 6]].map(([l, tp]) => ['none', l, tp])
    const fits = ([, l, tp]) => l >= 6 && tp >= 6 && l + w <= innerWidth - 6 && tp + H <= innerHeight - 6
    const inside = ([side, l, tp]) => [side, Math.max(6, Math.min(l, innerWidth - w - 6)), Math.max(6, Math.min(tp, innerHeight - H - 6))]
    // Clear of the card beside the simulator when it can be: the card must not cover the bubble's Next.
    const card = this.$('.journey-card')
    const cr = card.hidden ? null : card.getBoundingClientRect()
    const c = cr && { x: cr.left, y: cr.top, w: cr.width, h: cr.height }
    // Best: covering none of the step's places, then nothing kept, then fitting where it was put, then clear
    // of the card, then in order.
    const covers = (me, boxes) => boxes.reduce((sum, k) => sum + overlap(me, k), 0)
    const score = (s, i) => {
      const [, l, tp] = inside(s)
      const me = { x: l, y: tp, w, h: H }
      return [covers(me, mine), covers(me, kept), fits(s) ? 0 : 1, c ? overlap(me, c) : 0, i]
    }
    const ranked = [...sides, ...overSim, ...away, ...corners].map((s, i) => ({ s, key: score(s, i) }))
    ranked.sort((a, b) => {
      const k = a.key.findIndex((v, j) => v !== b.key[j])
      return k < 0 ? 0 : a.key[k] - b.key[k]
    })
    const [side, l, tp] = inside(ranked[0].s)
    Object.assign(b.style, { left: `${l}px`, top: `${tp}px` })
    b.dataset.side = box && !this.folded ? side : 'none'
    const arrow = b.querySelector('.journey-arrow')
    arrow.style.setProperty('--ax', `${Math.max(14, Math.min(at.x + at.w / 2 - l - 8, w - 30))}px`)
    arrow.style.setProperty('--ay', `${Math.max(14, Math.min(at.y + at.h / 2 - tp - 8, H - 30))}px`)
  }

  /**
   * A ring on each of the step's other places, beside the one on `main`:
   * none on what is off the screen or is the main place itself (in blocks
   * both wheels' speeds can be the one field). They show and hide with it.
   */
  _alsoRings(main) {
    const holder = this.$('.journey-also')
    const onScreen = (b) => b.x + b.w / 2 >= 0 && b.y + b.h / 2 >= 0 && b.x + b.w / 2 <= innerWidth && b.y + b.h / 2 <= innerHeight
    const boxes = main && this.also ? this.also().filter((b) => onScreen(b) && overlap(b, main) < (b.w * b.h) / 2) : []
    while (holder.children.length > boxes.length) holder.lastChild.remove()
    while (holder.children.length < boxes.length) holder.append(Object.assign(document.createElement('div'), { className: 'journey-ring-also' }))
    boxes.forEach((b, i) => Object.assign(holder.children[i].style, { left: `${b.x - 5}px`, top: `${b.y - 5}px`, width: `${b.w + 10}px`, height: `${b.h + 10}px` }))
  }

  dispose() {
    clearInterval(this.timer)
    removeEventListener('resize', this._resize)
    for (const [type, fn] of Object.entries(this._drags)) document.removeEventListener(type, fn, true)
    for (const [type, fn] of Object.entries(this._menuEvents)) document.removeEventListener(type, fn, true)
    clearTimeout(this._menuLater)
    this.layer.remove()
    delete document.documentElement.dataset.journeyStrip
  }
}
