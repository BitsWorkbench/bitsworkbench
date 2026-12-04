/**
 * The palette beside the Python: the blocks' categories, and in each the
 * Python its blocks make, on a card in the category's colour. A card can be
 * dragged into the editor (mouse, pen or touch: one pointer path for all),
 * or clicked, or chosen with Enter, which puts it in at the cursor.
 *
 * The palette owns no editing: it asks the editor to preview, drop and
 * insert. `beforeUse` runs first, so the app can make the Python editable.
 */
import { snippetsFor } from './snippets.js'
import { highlightPython } from '../blocks/index.js'
import { t } from '../i18n/index.js'
import { libraryRows } from '../workspace/libraries.js'

const DRAG_START_PX = 6

export class SnippetPalette {
  /**
   * @param {HTMLElement} host the palette's element
   * @param {{ editor: () => import('./lazy-editor.js').LazyPythonEditor, beforeUse: () => void,
   *   myBlocks?: () => Array<{ name: string, code: string, value: boolean }>,
   *   trek?: () => Array<object>, used?: (snippet: object) => void,
   *   choice?: import('../workspace/libraries.js').PaletteChoice }} options
   *   myBlocks gives the student's saved blocks, for the My blocks category;
   *   trek the open objective's CodeTrek snippets; used runs after a snippet goes in;
   *   choice the libraries switched on and the drawers open, as the blocks' palette has them
   */
  constructor(host, { editor, beforeUse, myBlocks, trek, used, opened, choice }) {
    this.host = host
    this.root = host
    // A category opened, by its id (lights): the journey's `palette` event, as Blockly's toolbox gives it.
    this.opened = opened || (() => {})
    this.myBlocks = myBlocks || (() => [])
    this.trek = trek || (() => [])
    this.used = used || (() => {})
    this.choice = choice || null
    this.editor = editor
    this.beforeUse = beforeUse
    this.targetId = undefined
    this.categories = []
    this.open = -1

    host.innerHTML = `
      <div class="py-cats" role="group"></div>
      <div class="py-flyout" id="py-flyout" role="region" hidden>
        <p class="sr-only" id="py-flyout-hint">${t('palette.hint')}</p>
        <ul class="py-snippets"></ul>
      </div>`
    host.setAttribute('aria-label', t('palette.label'))
    this.cats = host.querySelector('.py-cats')
    this.flyout = host.querySelector('.py-flyout')
    this.list = host.querySelector('.py-snippets')

    this.cats.addEventListener('click', (e) => {
      const button = e.target.closest('.py-cat')
      if (!button) return
      const i = Number(button.dataset.i)
      // From the keyboard, go straight to the first snippet, as Blockly does.
      this.show(this.open === i ? -1 : i, { focus: e.detail === 0 })
      if (this.open === i) this.opened(this.categories[i]?.id)
    })
    this.list.addEventListener('click', (e) => {
      // A "more" drawer opened or closed, a library added or removed: the choice
      // changes, and the app draws the palette again from it (refresh).
      const more = e.target.closest('.py-more')
      if (more) return this._keepFocus('.py-more', () => this.choice?.toggleMore(this.targetId, this.categories[this.open].id))
      const lib = e.target.closest('.py-lib')
      if (lib) return this._keepFocus(`.py-lib[data-lib="${lib.dataset.lib}"]`, () => this.choice?.[lib.dataset.do](this.targetId, lib.dataset.lib))
      const card = e.target.closest('.snippet')
      // The pointer's click that ends a drag is not a click on the card; a
      // key's click (detail 0) always is, however soon after a drag it comes.
      if (!card || (this.justDragged && e.detail !== 0)) return
      this.use(this.snippetOf(card))
    })
    this.list.addEventListener('keydown', (e) => this.listKeys(e))
    // Escape anywhere in the palette (a card or a category) closes the flyout.
    host.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || this.open < 0) return
      e.stopPropagation()
      const button = this.cats.querySelector(`.py-cat[data-i="${this.open}"]`)
      this.show(-1)
      button?.focus()
    })
    // A press anywhere else closes the flyout, as Blockly's does.
    document.addEventListener('pointerdown', (e) => {
      if (this.open >= 0 && !host.contains(e.target)) this.show(-1)
    })
    this.list.addEventListener('pointerdown', (e) => this.pointerDown(e))
  }

  /** Build the palette for a board (again only when the board changed). */
  render(targetId) {
    if (targetId === this.targetId) return
    this.targetId = targetId
    this.categories = snippetsFor(targetId, this.myBlocks(), this.trek(), this.choice?.paletteFor(targetId))
    this.cats.innerHTML = this.categories
      .map((c, i) =>
        c.kind === 'sep'
          ? '<div class="py-sep" role="separator"></div>'
          : c.hidden
            ? ''
            : `<button type="button" class="py-cat" data-i="${i}" data-id="${esc(c.id ?? '')}" style="--c: ${c.colour}" aria-expanded="false" aria-controls="py-flyout">${esc(c.name)}</button>`,
      )
      .join('')
    this.show(-1)
  }

  /** Draw it again (the saved blocks or the libraries changed), keeping the open category. */
  refresh() {
    const { targetId } = this
    if (targetId === undefined) return
    const id = this.categories[this.open]?.id
    this.targetId = undefined
    this.render(targetId)
    const open = id === undefined ? -1 : this.categories.findIndex((c) => c.id === id && !c.hidden)
    if (open >= 0) this.show(open)
  }

  /** Do something that draws the palette again, then give the focus back to the same control. */
  async _keepFocus(selector, act) {
    // (Adding a library waits for its part: the palette is drawn again once it is in.)
    await act()
    this.list.querySelector(selector)?.focus()
  }

  /** Open category i's flyout (-1 closes it). */
  show(i, { focus = false } = {}) {
    this.open = i
    for (const b of this.cats.querySelectorAll('.py-cat')) {
      const on = Number(b.dataset.i) === i
      b.classList.toggle('is-open', on)
      b.setAttribute('aria-expanded', String(on))
    }
    const cat = this.categories[i]
    this.flyout.hidden = !cat
    if (!cat) return
    this.flyout.setAttribute('aria-label', cat.name)
    const cards = cat.snippets.map(
      (s, j) =>
        `<li>${s.name ? `<span class="snippet-name" id="py-name-${j}">${esc(s.name)}</span>` : ''}<button type="button" class="snippet${s.line ? '' : ' is-value'}" data-j="${j}" style="--c: ${cat.colour}" aria-describedby="py-flyout-hint${s.name ? ` py-name-${j}` : ''}"><code>${highlightPython(s.code)}</code></button></li>`,
    )
    // A "more" drawer: its button after the category's own cards, and its cards after that while open.
    if (cat.drawer) cards.splice(cat.base, 0, `<li><button type="button" class="py-more" aria-expanded="${cat.moreOpen}">${esc(t(cat.moreOpen ? 'palette.fewer' : 'palette.more'))}</button></li>`)
    this.list.innerHTML = cat.hint ? `<li class="py-hint">${esc(cat.hint)}</li>` : cat.libraries ? this._libraryList() : cards.join('')
    this.list.scrollTop = 0
    if (focus) this.list.querySelector('.snippet')?.focus()
  }

  /** The board's libraries, each with a button to add or remove it, or a word on why it stays. */
  _libraryList() {
    const rows = this.choice ? libraryRows(this.choice, this.targetId) : []
    if (!rows.length) return `<li class="py-hint">${esc(t('library.none'))}</li>`
    return rows
      .map((row) => {
        const action = row.action
          ? `<button type="button" class="py-lib${row.action === 'add' ? ' is-add' : ''}" data-lib="${esc(row.id)}" data-do="${row.action}">${esc(row.text)}</button>`
          : `<span class="py-lib-why">${esc(row.text)}</span>`
        return `<li class="py-library"><span class="py-lib-name">${esc(row.name)}</span><span class="py-lib-about">${esc(row.about)}</span>${action}</li>`
      })
      .join('')
  }

  snippetOf(card) {
    return this.categories[this.open].snippets[Number(card.dataset.j)]
  }

  /** Put a snippet in at the cursor. */
  use(snippet) {
    this.beforeUse()
    this.show(-1)
    this.editor().insert(snippet)
    this.used(snippet)
  }

  /** Up and down move between the cards. */
  listKeys(e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    const cards = [...this.list.querySelectorAll('.snippet')]
    const at = cards.indexOf(document.activeElement)
    const next = cards[Math.max(0, Math.min(cards.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))]
    if (next) {
      e.preventDefault()
      next.focus()
    }
  }

  // ---------------------------------------------------------------- drag

  pointerDown(e) {
    this.justDragged = false
    const card = e.target.closest('.snippet')
    if (!card || e.button !== 0) return
    const snippet = this.snippetOf(card)
    const rect = card.getBoundingClientRect()
    const grab = { x: e.clientX - rect.left, y: e.clientY - rect.top }
    const start = { x: e.clientX, y: e.clientY }
    let ghost = null

    // Where the card's first line would sit, and its bottom edge (how far
    // its shape reaches down over the code): what the editor places by.
    const at = (ev) => ({ x: ev.clientX - grab.x, y: ev.clientY - grab.y + 14, bottom: ev.clientY - grab.y + rect.height })

    const move = (ev) => {
      if (!ghost) {
        const dx = ev.clientX - start.x
        const dy = ev.clientY - start.y
        if (Math.hypot(dx, dy) < DRAG_START_PX) return
        // On touch, an upward or downward swipe scrolls the list instead.
        if (ev.pointerType !== 'mouse' && Math.abs(dy) > Math.abs(dx)) return end()
        this.beforeUse()
        ghost = card.cloneNode(true)
        ghost.classList.add('snippet-dragging')
        ghost.removeAttribute('aria-describedby')
        ghost.style.width = `${rect.width}px`
        document.body.append(ghost)
        this.show(-1)
      }
      ev.preventDefault()
      ghost.style.transform = `translate(${ev.clientX - grab.x}px, ${ev.clientY - grab.y}px)`
      const p = at(ev)
      this.editor().previewDrop(snippet, p.x, p.y, p.bottom)
    }
    const up = (ev) => {
      if (ghost) {
        const p = at(ev)
        if (this.editor().drop(snippet, p.x, p.y, p.bottom)) this.used(snippet)
        // The click that follows a drag is not a click on the card (until the
        // next press: a timer here lost to a quick tap, since the browser
        // takes input ahead of timers when it is busy).
        this.justDragged = true
      }
      end()
    }
    const cancel = () => {
      if (ghost) this.editor().clearPreview()
      end()
    }
    const end = () => {
      ghost?.remove()
      ghost = null
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
  }
}

function esc(text) {
  return String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
}
