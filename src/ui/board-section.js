/**
 * "On the board": the folded section at the foot of the Files panel, while
 * a board or the simulator is connected. It lists main.py (the program Run
 * puts there) and the student's own files at the top of the board's drive
 * (files/board-files.js says which), read when the student unfolds it or
 * presses refresh, and again when a program ends. Each file can be opened or
 * copied into the student's files; the student's own can be renamed and
 * deleted. main.py is Run's, so it is only opened or copied, and a
 * MicroPython or CircuitPython board's files are its own: only copied.
 *
 * The board changes only on Rename or Delete, each a press; opening or
 * copying a file never changes it. While a program runs the board cannot be
 * read (its prompt is the program's), so the section says to stop it.
 *
 * A board with an SD card the page can read (the simulator's CodeAIR) lists
 * the card's files below the drive's: a text file or a picture opens, a
 * text file can be copied, and any can be deleted. Its paths are as a
 * program opens them, under /sd.
 *
 * "New library file" is here too: a library (files/board-files.js isLibrary)
 * is for advanced students, so it is made where they look, not in a
 * beginner's way.
 *
 * It shows and asks; the app copies into the student's files and keeps Run's
 * memory of the board true (actions below).
 */
import { t, tHtml } from '../i18n/index.js'
import { State } from '../device/device-target.js'
import { studentFiles, boardNameProblem } from '../files/board-files.js'

export class BoardSection {
  /**
   * @param {{ device: object,
   *           place: () => string,
   *           copyOff: (name: string, bytes: Uint8Array, open: boolean) => Promise<void>,
   *           view: (name: string, bytes: Uint8Array) => Promise<void>,
   *           picture: (name: string, bytes: Uint8Array) => Promise<void>,
   *           newLibrary: () => Promise<void>,
   *           confirmDelete: (name: string) => Promise<boolean>,
   *           listed: (names: string[]) => void,
   *           renamed: (from: string, to: string) => void,
   *           removed: (name: string) => void }} actions
   *   place: where a copy goes, by name ("This browser", a folder's name);
   *   copyOff: a Python file is copied and opened (open), any file copied;
   *   view: a file that is not a program (log.txt) shown as it is;
   *   picture: a picture (a BMP a program saved on the SD card) shown;
   *   listed, renamed, removed: what the board now holds, for Run's memory.
   */
  constructor(actions) {
    Object.assign(this, actions)
    this.open = false
    this.entries = null // the board's listing, once read
    this.sd = null // the SD card's ({ in, files }), once read, where the board has one the page can read
    this.reading = false
    this.failed = false
    this.form = null // { name } while a file is being renamed
    this.el = document.createElement('section')
    this.el.className = 'files-section files-board'
    this.el.addEventListener('click', (e) => this._click(e))
    this.el.addEventListener('submit', (e) => {
      e.preventDefault()
      this._submitRename()
    })
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.form) {
        e.stopPropagation()
        this._focusNext = { act: 'rename', name: this.form.name }
        this.form = null
        this.render()
      }
    })
    this._lastState = this.device.state
    this._lastBoard = null
    for (const type of ['state', 'device']) this.device.addEventListener(type, () => this._deviceChanged())
    this.render()
  }

  get _board() {
    return this.device.isConnected ? `${this.device.kind}:${this.device.targetId}` : null
  }

  get _running() {
    return this.device.state === State.RUNNING || this.device.state === State.LOADING
  }

  /** Its own files only: a MicroPython or CircuitPython board's are its own. */
  get _canChange() {
    return this.device.targetId !== 'generic'
  }

  _deviceChanged() {
    const board = this._board
    const was = this._lastState
    this._lastState = this.device.state
    if (board !== this._lastBoard) {
      // Another board, or none: what was read was the last one's.
      this._lastBoard = board
      this.entries = null
      this.sd = null
      this.form = null
    }
    // Read when the board comes to its prompt: connected, or a program ended
    // (it may have written or removed files). After the event, so what the
    // device does as it gets there (CodeBot's park) goes first.
    if (this.open && board && was !== State.READY && this.device.state === State.READY) setTimeout(() => this.refresh())
    this.render()
  }

  /** Read the board's listing again, and show it. A listing for a board no longer there is not shown. */
  async refresh() {
    if (!this._board || this.device.state !== State.READY) return this.render()
    if (this.reading) {
      this._again = true
      return
    }
    const board = this._board
    this.reading = true
    this.render()
    const listed = await this.device.listFiles().catch(() => null)
    const sd = listed && (await this.device.listSd?.().catch(() => null))
    this.reading = false
    if (board === this._board) {
      this.failed = !listed
      if (listed) {
        this.entries = listed
        this.sd = sd ?? null
        this.listed(listed.filter((e) => !e.dir).map((e) => e.name))
      }
    } else this._again = true
    this.render()
    if (this._again) {
      this._again = false
      if (this.open) await this.refresh()
    }
  }

  render() {
    const board = this._board
    this.el.hidden = !board
    if (!board) return
    // The button with the focus is drawn anew: the focus goes back to it, or its row, or the fold.
    const had = this.el.contains(document.activeElement) && document.activeElement.closest('[data-act]')
    const focus = this._focusNext ?? (had && { act: had.dataset.act, name: had.closest('li')?.querySelector('[data-name]')?.dataset.name })
    this._focusNext = null
    const name = this.device.target?.name || t('device.generic')
    const title = this.device.simulating ? t('boardFiles.simTitle', { device: name }) : t('boardFiles.title', { device: name })
    let body = ''
    if (this.open) {
      if (this._running) body = `<p class="files-note">${tHtml('boardFiles.running')}</p>`
      else if (this.reading && !this.entries) body = `<p class="files-note">${tHtml('boardFiles.reading')}</p>`
      else if (this.failed && !this.entries) body = `<p class="files-note">${tHtml('boardFiles.unread')}</p>`
      else if (this.entries) body = this._list() + this._sdList()
      // A library of the student's own functions: made here, where advanced students look.
      if (this._canChange) body += `<button type="button" class="btn btn-small btn-ghost files-board-new" data-act="new-library" title="${attr(t('boardFiles.newLibraryTitle'))}">📚 ${tHtml('boardFiles.newLibrary')}</button>`
      if (this.device.simulating) body = `<p class="files-note">${tHtml('boardFiles.simNote')}</p>${body}`
      else if (!this._canChange) body = `<p class="files-note">${tHtml('boardFiles.genericNote')}</p>${body}`
    }
    this.el.innerHTML = `
      <div class="files-head">
        <button type="button" class="files-folder files-board-toggle" data-act="toggle" aria-expanded="${this.open}">
          <span aria-hidden="true">${this.open ? '▾' : '▸'}</span> ${esc(title)}
        </button>
        ${this.open ? `<button type="button" class="btn-icon" data-act="refresh" title="${attr(t('boardFiles.refresh'))}" aria-label="${attr(t('boardFiles.refresh'))}"${this._running || this.reading ? ' aria-disabled="true"' : ''}>🔄</button>` : ''}
      </div>
      <div class="files-board-body"${this.open ? '' : ' hidden'}>${body}</div>`
    if (this.form) this._placeForm()
    else if (focus) this._focus(focus)
  }

  _focus({ act, name }) {
    const row = name && [...this.el.querySelectorAll('[data-name]')].find((b) => b.dataset.name === name)?.closest('li')
    const target =
      (row ? row.querySelector(`[data-act="${act}"]`) ?? row.querySelector('[data-name]') : this.el.querySelector(`.files-head [data-act="${act}"]`)) ??
      this.el.querySelector('[data-act="toggle"]')
    if (target?.disabled) this.el.querySelector('[data-act="toggle"]')?.focus()
    else target?.focus()
  }

  _list() {
    const { main, files } = studentFiles(this.entries)
    const place = this.place()
    const row = (e, own) => {
      const py = /\.py$/i.test(e.name)
      const a = (act, emoji, title, label) =>
        `<button type="button" class="btn-icon" data-act="${act}" title="${attr(title)}" aria-label="${attr(label)}">${emoji}</button>`
      const label = own ? esc(e.name) : tHtml('boardFiles.mainNote')
      return `<li>
        <div class="files-row">
          <button type="button" class="files-item${py ? '' : ' is-other'}" data-act="${py ? 'open' : 'view'}" data-name="${attr(e.name)}"
            title="${attr(py ? t('boardFiles.openNamed', { name: e.name, place }) : t('boardFiles.viewNamed', { name: e.name }))}">
            <span aria-hidden="true">${py ? '🐍' : '📄'}</span> ${label}</button>
          <span class="files-actions">
            ${a('copy', '📥', t('boardFiles.copyTo', { place }), t('boardFiles.copyNamed', { name: e.name, place }))}${
              own && this._canChange
                ? a('rename', '✏️', t('files.rename'), t('files.renameNamed', { name: e.name })) +
                  a('delete', '🗑️', t('files.delete'), t('files.deleteNamed', { name: e.name }))
                : ''
            }
          </span>
        </div>
      </li>`
    }
    const rows = [...(main ? [row(main, false)] : []), ...files.map((e) => row(e, true))]
    const none = files.length ? '' : `<li class="files-empty">${tHtml('boardFiles.none')}</li>`
    return `<ul class="files-tree" aria-label="${attr(t('boardFiles.listLabel'))}">${rows.join('')}${none}</ul>`
  }

  /** The SD card's files, under their own heading; nothing where the board has no card the page reads. */
  _sdList() {
    if (!this.sd) return ''
    const head = `<h3 class="files-board-sd">💾 ${tHtml('boardFiles.sdTitle')}</h3>`
    if (!this.sd.in) return `${head}<p class="files-note">${tHtml('boardFiles.sdOut')}</p>`
    const place = this.place()
    const a = (act, emoji, title, label) =>
      `<button type="button" class="btn-icon" data-act="${act}" title="${attr(title)}" aria-label="${attr(label)}">${emoji}</button>`
    const rows = this.sd.files.map((e) => {
      const path = `/sd/${e.name}`
      const pic = isPicture(e.name)
      return `<li>
        <div class="files-row">
          <button type="button" class="files-item is-other" data-act="sd-view" data-sd="${attr(e.name)}" title="${attr(t('boardFiles.viewNamed', { name: path }))}">
            <span aria-hidden="true">${pic ? '🖼️' : '📄'}</span> ${esc(e.name)}</button>
          <span class="files-actions">
            ${pic ? '' : a('sd-copy', '📥', t('boardFiles.copyTo', { place }), t('boardFiles.copyNamed', { name: path, place }))}${
              a('sd-delete', '🗑️', t('files.delete'), t('files.deleteNamed', { name: path }))
            }
          </span>
        </div>
      </li>`
    })
    const none = rows.length ? '' : `<li class="files-empty">${tHtml('boardFiles.sdNone')}</li>`
    return `${head}<ul class="files-tree" aria-label="${attr(t('boardFiles.sdLabel'))}">${rows.join('')}${none}</ul>`
  }

  async _sdClick(act, name) {
    const path = `/sd/${name}`
    if (act === 'sd-delete') {
      if (!(await this.confirmDelete(path))) return
      await this.device.deleteSd(name)
      return this.refresh()
    }
    const bytes = await this.device.readSd(name).catch(() => null)
    if (!bytes) return
    if (act === 'sd-view' && isPicture(name)) await this.picture(path, bytes)
    else if (act === 'sd-view') await this.view(path, bytes)
    else await this.copyOff(name.slice(name.lastIndexOf('/') + 1), bytes, false)
  }

  async _click(e) {
    const act = e.target.closest('[data-act]')?.dataset.act
    const sd = e.target.closest('li')?.querySelector('[data-sd]')?.dataset.sd
    if (sd != null && act?.startsWith('sd-')) return this._running ? undefined : this._sdClick(act, sd)
    const name = e.target.closest('li')?.querySelector('[data-name]')?.dataset.name
    if (act === 'toggle') {
      this.open = !this.open
      // Unfolded, it reads the board again: what was read before may be old.
      if (this.open) return this.refresh()
      return this.render()
    }
    if (act === 'refresh') return this.refresh()
    if (act === 'new-library') return this.newLibrary()
    if (act === 'cancel') {
      this._focusNext = { act: 'rename', name: this.form?.name }
      this.form = null
      return this.render()
    }
    if (!name || this._running) return
    if (act === 'open' || act === 'copy' || act === 'view') {
      const bytes = await this.device.readFile(name).catch(() => null)
      if (!bytes) return
      if (act === 'view') await this.view(name, bytes)
      else await this.copyOff(name, bytes, act === 'open')
      return
    }
    if (act === 'rename') {
      this.form = { name }
      return this._placeForm()
    }
    if (act === 'delete') {
      if (!(await this.confirmDelete(name))) return
      if (await this.device.deleteFile(name)) this.removed(name)
      return this.refresh()
    }
  }

  _placeForm() {
    const f = this.form
    this.el.querySelector('.files-form')?.remove()
    const row = [...this.el.querySelectorAll('[data-name]')].find((b) => b.dataset.name === f.name)
    if (!row) return
    const el = document.createElement('form')
    el.className = 'files-form'
    el.innerHTML = `
      <label class="files-form-label" for="board-file-name">${tHtml('files.renameLabel', { name: f.name })}</label>
      <input id="board-file-name" class="files-name" autocomplete="off" spellcheck="false" />
      <p class="files-error" role="alert"></p>
      <div class="files-form-actions">
        <button type="button" class="btn btn-small btn-ghost" data-act="cancel">${tHtml('files.cancel')}</button>
        <button type="submit" class="btn btn-small">${tHtml('files.renameDo')}</button>
      </div>`
    row.closest('.files-row').after(el)
    const input = el.querySelector('.files-name')
    input.value = f.name
    input.focus()
    input.setSelectionRange(0, f.name.replace(/\.[^.]*$/, '').length)
  }

  async _submitRename() {
    const f = this.form
    const el = this.el.querySelector('.files-form')
    if (!f || !el) return
    let to = el.querySelector('.files-name').value.trim()
    // A Python file's new name needs no ending.
    if (to && !to.includes('.') && /\.py$/i.test(f.name)) to += '.py'
    if (to === f.name) {
      this.form = null
      return this.render()
    }
    // Another file only: a change of capitals alone is the same file.
    const others = (this.entries ?? []).map((e) => e.name).filter((n) => n !== f.name)
    const problem = boardNameProblem(to, others)
    if (problem) {
      const taken = others.find((n) => n.toLowerCase() === to.toLowerCase())
      el.querySelector('.files-error').textContent = t(problem, { name: taken ?? to })
      return
    }
    const done = await this.device.renameFile(f.name, to)
    if (done) this.renamed(f.name, to)
    this._focusNext = { act: 'rename', name: done ? to : f.name }
    this.form = null
    await this.refresh()
  }
}

/** A picture the page can show: what a CodeAIR's camera saves (img_utils' BMP), and the usual kinds. */
const isPicture = (name) => /\.(bmp|png|jpe?g|gif|webp)$/i.test(name)

function esc(text) {
  return String(text).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
}

function attr(text) {
  return esc(text).replace(/"/g, '&quot;')
}
