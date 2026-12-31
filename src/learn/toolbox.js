/**
 * The toolbox (docs/mission-packs.md, "The toolbox"): a pack's short
 * references, one per idea a mission teaches (the screen, a CPU, a loop),
 * each written for blocks and for Python. A pack's words name a tool as
 * ==a term==, which shows as a chip; clicking it opens the tool and adds it
 * to the student's toolbox, which they open again from the rail. The tools a
 * mission names come first, so the toolbox is the mission's reference, and
 * every tool the student has found is there for the missions after.
 *
 * In blocks, a tool's Python examples show as the blocks that make them, with
 * the Python folded under them; in Python, as the Python.
 */
import * as Blockly from 'blockly/core'
import { t } from '../i18n/index.js'
import { esc } from './esc.js'
import { cuteTheme } from '../blocks/theme.js'
import { getTarget } from '../device/targets.js'
import { Tools } from './tools.js'

/** The headings of the toolbox, in order (pack.js TOOL_KINDS). */
const KINDS = ['board', 'python', 'computing', 'app']

/**
 * The toolbox's panel: the tools of the mission on show and the student's
 * other tools, by kind, and one tool open at a time. `md(text)` is Markdown
 * to HTML in the student's mode, `mode()` that mode, `blocksFromPython(py)`
 * the app's way to blocks ({ ok, state }). Fires `opened` (by its own button,
 * `detail.by`: 'rail' or 'tool'), `tool` (a tool opened, its id) and `closed`.
 */
export class ToolboxPanel extends EventTarget {
  constructor(root, { md, mode, blocksFromPython }) {
    super()
    this.root = root
    this.md = md
    this.mode = mode
    this.blocksFromPython = blocksFromPython
    this.tools = new Tools()
    this.collected = new Set()
    this.mission = []
    this.board = null
    this.shown = null // the open tool's id, or null for the list
    this.pictures = [] // the read-only blocks areas on show, disposed when they go
    root.addEventListener('click', (e) => this._click(e))
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      e.preventDefault()
      this.close()
    })
  }

  get isOpen() {
    return !this.root.hidden
  }

  /** The pack's tools and what the student has collected; `mission`, the tools the mission on show names. */
  set({ tools, collected, mission = [], board = null }) {
    this.tools = tools
    this.collected = collected
    this.mission = mission
    this.board = board
    if (this.isOpen) this._render()
  }

  /** Open the toolbox: at a tool (its id), else its list. */
  open(id = null, { by = 'rail' } = {}) {
    const tool = id && this.tools.byId(id)
    this.shown = tool ? tool.id : null
    const was = this.isOpen
    this.root.hidden = false
    this._render()
    this.root.querySelector(tool ? '.toolbox-title' : '.toolbox-head h2')?.focus({ preventScroll: true })
    if (!was && by === 'rail') this.dispatchEvent(new CustomEvent('opened', { detail: { by } }))
    if (tool) this.dispatchEvent(new CustomEvent('tool', { detail: tool.id }))
  }

  close() {
    if (!this.isOpen) return
    this._dispose()
    this.root.hidden = true
    this.dispatchEvent(new Event('closed'))
  }

  /** Draw again in the student's mode (they switched). */
  refresh() {
    if (this.isOpen) this._render()
  }

  _click(e) {
    const el = e.target.closest('[data-toolbox], [data-tool]')
    if (!el || !this.root.contains(el)) return
    if (el.dataset.tool) return this.open(el.dataset.tool, { by: 'tool' })
    if (el.dataset.toolbox === 'close') return this.close()
    if (el.dataset.toolbox === 'list') {
      this.shown = null
      this._render()
      this.root.querySelector('.toolbox-head h2')?.focus({ preventScroll: true })
    }
  }

  _dispose() {
    for (const ws of this.pictures) ws.dispose()
    this.pictures = []
  }

  _render() {
    this._dispose()
    const tool = this.shown && this.tools.byId(this.shown)
    const head = `<div class="toolbox-head">
        ${tool ? `<button type="button" class="btn-plain toolbox-back" data-toolbox="list">‹ ${esc(t('toolbox.all'))}</button>` : `<h2 tabindex="-1"><span aria-hidden="true">🧰</span> ${esc(t('toolbox.title'))}</h2>`}
        <button type="button" class="btn-plain toolbox-close" data-toolbox="close" aria-label="${esc(t('toolbox.close'))}" title="${esc(t('toolbox.close'))}">✕</button>
      </div>`
    this.root.innerHTML = `${head}<div class="toolbox-body">${tool ? this._tool(tool) : this._list()}</div>`
    if (tool && this.mode() === 'blocks') this._blocks()
  }

  _chip(tool) {
    return `<button type="button" class="toolbox-item" data-tool="${esc(tool.id)}"><span class="toolbox-item-name">${esc(tool.name)}</span>${tool.brief ? `<span class="toolbox-item-brief">${esc(tool.brief)}</span>` : ''}</button>`
  }

  _kindName(kind) {
    if (kind === 'board') return getTarget(this.board)?.name || t('toolbox.kind.board')
    return t(`toolbox.kind.${kind}`)
  }

  _list() {
    const have = this.tools.list.filter((tool) => this.collected.has(tool.id))
    const here = this.mission.filter((tool) => this.collected.has(tool.id))
    const toFind = this.mission.length - here.length
    let html = `<p class="toolbox-intro">${esc(t(have.length ? 'toolbox.intro' : 'toolbox.empty'))}</p>`
    if (this.mission.length) {
      html += `<section class="toolbox-group toolbox-mission"><h3>${esc(t('toolbox.mission'))}</h3>
        ${here.length ? `<div class="toolbox-items">${here.map((tool) => this._chip(tool)).join('')}</div>` : ''}
        ${toFind ? `<p class="toolbox-tofind">${esc(t('toolbox.toFind', { n: toFind }))}</p>` : ''}</section>`
    }
    const others = have.filter((tool) => !here.includes(tool))
    for (const kind of KINDS) {
      const of = others.filter((tool) => tool.kind === kind).sort((a, b) => a.name.localeCompare(b.name))
      if (of.length) html += `<section class="toolbox-group"><h3>${esc(this._kindName(kind))}</h3><div class="toolbox-items">${of.map((tool) => this._chip(tool)).join('')}</div></section>`
    }
    return html
  }

  _tool(tool) {
    return `<article class="toolbox-tool">
        <p class="toolbox-kind">${esc(this._kindName(tool.kind))}</p>
        <h2 class="toolbox-title" tabindex="-1">${esc(tool.name)}</h2>
        ${tool.brief ? `<p class="toolbox-brief">${esc(tool.brief)}</p>` : ''}
        <div class="toolbox-md">${this.md(tool.md)}</div>
      </article>`
  }

  /**
   * In blocks, each Python example as the blocks that make it, read-only,
   * with its Python folded under them. One blocks cannot show stays Python.
   */
  _blocks() {
    for (const pre of this.root.querySelectorAll('.toolbox-md pre')) {
      const python = pre.textContent
      const made = this.blocksFromPython(python)
      if (!made?.ok || !made.state?.blocks?.blocks?.length) continue
      const picture = document.createElement('div')
      picture.className = 'toolbox-blocks'
      picture.setAttribute('role', 'img')
      picture.setAttribute('aria-label', t('toolbox.blocksOf', { python: python.trim() }))
      const fold = document.createElement('details')
      fold.className = 'toolbox-python'
      fold.innerHTML = `<summary>${esc(t('toolbox.inPython'))}</summary>`
      pre.replaceWith(picture)
      picture.after(fold)
      fold.append(pre)
      this._picture(picture, made.state)
    }
  }

  _picture(host, state) {
    const ws = Blockly.inject(host, {
      readOnly: true,
      theme: cuteTheme,
      renderer: 'zelos',
      media: './blockly-media/',
      sounds: false,
      trashcan: false,
      zoom: { controls: false, wheel: false, startScale: 0.7 },
      move: { scrollbars: false, drag: false, wheel: false },
    })
    this.pictures.push(ws)
    Blockly.serialization.workspaces.load(state, ws)
    const box = ws.getBlocksBoundingBox()
    const s = ws.scale
    const pad = 8
    host.style.height = `${Math.ceil((box.bottom - box.top) * s) + pad * 2}px`
    Blockly.svgResize(ws)
    ws.translate(-box.left * s + pad, -box.top * s + pad)
  }
}
