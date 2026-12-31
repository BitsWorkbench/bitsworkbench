/**
 * A journey step's named places (docs/mission-packs.md, "Journeys"), found in
 * the app as it is now: the box on the page, and the element, if one, that a
 * student would press. Authors name places, never selectors, so the app can
 * change its markup without breaking a pack:
 *
 *   run, stop, pause, step, switch, sim,     the app's own controls (step
 *   terminal                                 shows once a run is paused)
 *   program                                  the student's blocks, all of them
 *   palette:lights                           a palette category, by its id
 *   palette-item:pixels.fill(...)            the block in the open category whose code matches
 *   block:display.show(...)                  the student's block whose code matches
 *   field:display.show(...)                  that block's first text or number field
 *   field:2:pixels.set(...)                  its second (counted left to right, from 1)
 *   after:display.show(...)                  just under that block, where the next one goes
 *   start                                    the program's first slot, under "when program
 *                                            starts" (blocks only), where a block goes above the rest
 *   part:^Neo_0$                             a part of the simulated board, by its CAD name
 *   connect, files                           the connection button, the open file's button
 *                                            (with Files open, its 📄+ New file; with the name
 *                                            box open, that box and Create: the ring moves on)
 *   toolbox, rail, goals                     the rail's toolbox, its objectives, the goals HUD
 *   sim-tool:rotate                          one of the simulator's own tools (rotate, light,
 *                                            buttons, screen)
 *
 * A place that is not on screen now (a closed category, a block not yet
 * made) resolves to null, and the coach falls back to the step's words.
 *
 * The same places work in Python, so a step is written once: there `palette:`
 * is the Python palette's category, `palette-item:` its card, `block:` the
 * editor's line whose statement matches, `field:` the first string or number
 * in it (`field:2:` the second), and `after:` the line under it. `end` is Python's only: the line
 * under the program's last, where a card dropped at the end goes.
 */
import * as Blockly from 'blockly/core'
import { generatePython, generateWithLines } from '../../blocks/generate.js'
import { lineAt } from '../../convert/tree.js'
import { find } from '../checks.js'

const CONTROLS = {
  run: '#btn-run',
  stop: '#btn-stop',
  pause: '#btn-pause',
  step: '#btn-step',
  switch: '#btn-view',
  terminal: '#panel-terminal',
  connect: '#btn-conn',
  files: '#btn-files',
  toolbox: '#learn-rail .rail-toolbox',
  rail: '#learn-rail .rail-steps',
  goals: '.goals-hud',
}
// The least room an open category may leave for a place to count as clear of it (clearArea), in pixels.
export const MIN_CLEAR = 160

/** The simulator's own tools, by the name a `sim-tool:` place gives them. */
const SIM_TOOLS = { rotate: '.sim-tog[data-ov="rotate"]', light: '.sim-tog[data-ov="light"]', buttons: '.sim-tog[data-ov="buttons"]', screen: '.sim-full' }

/** A DOMRect-like box, or null when the element is missing or hidden. */
function boxOf(el) {
  if (!el || el.hidden || !el.isConnected) return null
  const r = el.getBoundingClientRect()
  return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null
}

/** The places that are the editor's or the Python palette's in Python. */
const PY_KINDS = new Set(['palette', 'palette-item', 'block', 'field', 'after', 'program', 'end'])
/** A string or a number in a line of Python: what `field:` points at there. */
const LITERAL = /(["'])(?:\\.|(?!\1).)*\1|(?<![\w.])\d+(?:\.\d+)?\b/g

/** A place's kind, what it names, and for `field:` which value (`field:2:...`, from 1; else the first). */
export function placeParts(place) {
  const [kind, rest] = (place || '').split(/:(.*)/s)
  const m = ['field', 'block', 'after'].includes(kind) && /^(\d+):(.*)$/s.exec(rest ?? '')
  if (!m) return { kind, arg: rest, nth: 1, which: 1 }
  // field:2: is the block's second value; block:2: and after:2: the second block that matches.
  return kind === 'field' ? { kind, arg: m[2], nth: Number(m[1]), which: 1 } : { kind, arg: m[2], nth: 1, which: Number(m[1]) }
}

/** Is a box's middle (or the point across it at `x`) inside an area (none: not on screen)? */
function within(box, area, x = box.x + box.w / 2) {
  if (!area) return false
  const y = box.y + Math.min(box.h, 40) / 2
  return x >= area.x && x <= area.x + area.w && y >= area.y && y <= area.y + area.h
}

/** Is a box whole inside an area, to a pixel (a palette's row half under its fold is not)? */
function inside(box, area) {
  return !!area && box.y >= area.y - 1 && box.y + box.h <= area.y + area.h + 1
}

/**
 * Scroll the pane an element scrolls in (the palette's categories, Python's
 * cards) just enough that the element is whole in sight, with a margin.
 */
function scrollInto(el) {
  let pane = el?.parentElement
  while (pane && !(pane.scrollHeight > pane.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(pane).overflowY))) pane = pane.parentElement
  if (!pane) return
  const r = el.getBoundingClientRect(), p = clearOfFoot(pane)
  if (r.top < p.y) pane.scrollTop -= p.y - r.top + 8
  else if (r.bottom > p.y + p.h) pane.scrollTop += Math.min(r.bottom - (p.y + p.h) + 8, r.top - p.y - 8)
}

/**
 * A scrolling list's box less its padded foot: the categories leave their foot
 * for the palette's size button and the blocks/Python button, which a category
 * there is under (app.css, .blocklyToolboxDiv and .py-cats).
 */
function clearOfFoot(el) {
  const box = boxOf(el)
  if (!box) return null
  const foot = parseFloat(getComputedStyle(el).paddingBottom) || 0
  return { ...box, h: Math.max(0, box.h - foot) }
}

/** The smallest box holding every box (null for none). */
function union(boxes) {
  if (!boxes.length) return null
  const x = Math.min(...boxes.map((b) => b.x))
  const y = Math.min(...boxes.map((b) => b.y))
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y }
}

/** The part of a box inside an area (null when none of it is). */
function clip(box, area) {
  if (!box) return null
  const x = Math.max(box.x, area.x)
  const y = Math.max(box.y, area.y)
  const w = Math.min(box.x + box.w, area.x + area.w) - x
  const h = Math.min(box.y + box.h, area.y + area.h) - y
  return w > 0 && h > 0 ? { x, y, w, h } : null
}

export class Places {
  /**
   * `blocks`, the app's BlockWorkspace; `sim()`, the simulator's view while
   * it is open (for its canvas and `partBox`), else null; `python()`, while
   * the Python view is on show, { editor, palette } (the LazyPythonEditor and
   * the SnippetPalette), else null.
   */
  /** `openStore()`: the files the open file is kept with ('browser', 'folder', 'class'), where a mission's file goes. */
  constructor({ blocks, sim, python = () => null, openStore = () => null }) {
    this.openStore = openStore
    this.blocks = blocks
    this.sim = sim
    this.python = python
    this.pythonOf = new WeakMap() // flyout block: its code, made once
  }

  get workspace() {
    return this.blocks.workspace
  }

  /** The names of the variables made in the blocks (Create variable), used by a block or not. */
  variables() {
    return this.workspace?.getVariableMap?.().getAllVariables().map((v) => v.getName()) ?? []
  }

  /** { box, el } for a place, or null when it is not on screen. */
  resolve(place) {
    if (!place) return null
    const { kind, arg, nth, which } = placeParts(place)
    if (CONTROLS[kind]) {
      let el = document.querySelector(CONTROLS[kind])
      // Run is hidden while a program runs, Stop in its place: pressed first, so it is pointed at.
      if (kind === 'run' && el?.hidden) el = document.querySelector(CONTROLS.stop)
      // Making a file is three presses: the file's name, then 📄+, then the name box and Create, each ringed in turn (📄+ named in the words alone is easy to miss).
      // (The 📄+ of the section beside the open file, where the mission's file is kept, before any other.)
      if (kind === 'files') {
        const store = this.openStore?.()
        const beside = store ? `#files-panel .files-section[data-store="${CSS.escape(store)}"] [data-act="new-file"]` : null
        el = ['#files-panel .files-form', beside, '#files-panel [data-act="new-file"]'].filter(Boolean).map((q) => [...document.querySelectorAll(q)].find(boxOf)).find(Boolean) || el
      }
      const box = boxOf(el)
      return box && { box, el }
    }
    const py = this.python()
    if (py && PY_KINDS.has(kind)) return this._inPython(py, kind, arg, nth, which)
    switch (kind) {
      case 'program': {
        // Every block of the program, as one box, within the part of the blocks area in sight.
        const area = this.blocksArea()
        const boxes = this.workspace.getTopBlocks(false).map((b) => boxOf(b.getSvgRoot())).filter(Boolean)
        const box = area && clip(union(boxes), area)
        return box && { box, el: this.workspace.getParentSvg(), side: 'right' }
      }
      case 'sim': {
        const el = this.sim()?.renderer?.domElement
        const box = boxOf(el)
        // To its left, pointing in, clear of its buttons and the terminal under it.
        return box && { box, el, side: 'left' }
      }
      case 'palette': {
        const item = this.workspace.getToolbox()?.getToolboxItemById(arg)
        const el = item?.getDiv?.()?.querySelector('.blocklyToolboxCategory, .blocklyTreeRow') || item?.getDiv?.()
        const box = item?.isVisible?.() !== false ? boxOf(el) : null
        // On a phone the categories scroll: one under their fold is not on screen (reveal scrolls it up).
        const shown = box && inside(box, clearOfFoot(this.workspace.getToolbox().HtmlDiv))
        // To its right, pointing in, so the categories under it stay in sight.
        return shown ? { box, el, side: 'right' } : null
      }
      case 'palette-item': {
        const block = this.flyoutBlock(arg)
        const box = block && boxOf(block.getSvgRoot())
        // Below the open category's fold (on a phone, most of Loops) it is not on screen: reveal scrolls it up.
        return box && within(box, this.flyoutBox()) ? { box, el: block.getSvgRoot(), block } : null
      }
      case 'start': {
        // Under the start block's own row: a block dropped there goes in above the program's first.
        const hat = this.workspace.getTopBlocks(true).find((b) => b.getInput('DO') && !b.previousConnection && !b.outputConnection)
        const whole = hat && boxOf(hat.getSvgRoot())
        if (!whole) return null
        const top = whole.y + (hat.getInput('DO').connection.getOffsetInBlock?.().y ?? 40) * this.workspace.scale
        const box = { x: whole.x + 16, y: top - 4, w: Math.max(whole.w - 16, 160), h: 36 }
        return within(box, this.blocksArea(), box.x) ? { box, el: null, block: hat } : null
      }
      case 'block':
      case 'field':
      case 'after': {
        const block = this.programBlock(arg, which)
        if (!block) return null
        const svg = block.getSvgRoot()
        const whole = boxOf(svg)
        if (!whole) return null
        // The block's own row, not the blocks inside it or after it.
        const own = { ...whole, h: Math.min(whole.h, block.height * this.workspace.scale || whole.h) }
        // Scrolled out of the blocks area, or under the palette's categories (on a phone they cover a
        // third of it), it is not on screen: reveal brings it back. A block goes in under another at
        // its left edge, so for `after:` that is what must be in sight.
        // For `field:` the block's own text or number fields, and those of blocks plugged into it (a
        // text value is a block of its own), in reading order on screen: the nth of them (_fieldOf). A
        // field is judged by itself: its block's start may lie under the categories once a long block
        // slid left to bring the field in sight.
        const field = kind === 'field' ? this._fieldOf(block, nth) : null
        if (!within(field ? boxOf(field.getSvgRoot()) : own, this.clearArea(), kind === 'after' ? own.x + 16 : undefined)) return null
        if (kind === 'block') return { box: own, el: svg, block }
        if (kind === 'after') return { box: { x: own.x, y: own.y + own.h - 4, w: Math.max(own.w, 160), h: Math.max(own.h, 36) }, el: null, block }
        // None that many: the block itself, as in Python the line.
        const fbox = field && boxOf(field.getSvgRoot())
        // Past the blocks area's right side, or under the trash or the zoom buttons (the end of a long
        // block on a phone), a tap on it reaches something else: not on screen, and reveal slides it clear.
        if (fbox && !this._reachable(field.getSvgRoot(), fbox)) return null
        return fbox ? { box: fbox, el: field.getSvgRoot(), block, field } : { box: own, el: svg, block }
      }
      case 'sim-tool': {
        const el = SIM_TOOLS[arg] && document.querySelector(`#sim-host ${SIM_TOOLS[arg]}`)
        const box = boxOf(el)
        return box && { box, el }
      }
      case 'part': {
        const view = this.sim()
        const box = view?.partBox?.(new RegExp(arg))
        return box && { box, el: view.renderer?.domElement }
      }
      default:
        return null
    }
  }

  /** A place in the Python view: the palette's category or card, or the editor's line, literal or the line under it. */
  _inPython({ editor, palette }, kind, arg, nth = 1, which = 1) {
    if (kind === 'palette') {
      const el = palette.root?.querySelector(`.py-cat[data-id="${CSS.escape(arg)}"]`)
      const box = boxOf(el)
      // Under the categories' fold (a phone), not on screen: reveal scrolls it up.
      return box && inside(box, clearOfFoot(el.closest('.py-cats'))) ? { box, el, side: 'right' } : null
    }
    if (kind === 'palette-item') {
      const cat = palette.categories?.[palette.open]
      if (!cat?.snippets) return null
      const j = closestFit(cat.snippets.map((s) => s.code), arg)
      const el = j >= 0 ? palette.root?.querySelector(`.py-snippets .snippet[data-j="${j}"]`) : null
      const box = boxOf(el)
      return box && within(box, boxOf(el.closest('.py-flyout'))) ? { box, el } : null
    }
    const view = editor.view
    if (kind === 'program') {
      // The program's lines, as one box, within the editor.
      const doc = view?.state.doc
      const first = doc && view.coordsAtPos(0)
      const last = doc && view.coordsAtPos(doc.length)
      const area = view && boxOf(view.scrollDOM)
      if (!first || !last || !area) return null
      let right = first.right
      for (let n = 1; n <= doc.lines; n++) right = Math.max(right, view.coordsAtPos(doc.line(n).to)?.right ?? 0)
      const box = clip({ x: first.left, y: first.top, w: right - first.left, h: last.bottom - first.top }, area)
      return box && { box, el: view.contentDOM, side: 'right' }
    }
    if (kind === 'end') {
      // The line under the program's last line of code, where a card dropped at the end goes.
      const doc = view?.state.doc
      if (!doc) return null
      let n = doc.lines
      while (n > 1 && !doc.line(n).text.trim()) n--
      const last = view.coordsAtPos(doc.line(n).from)
      if (!last) return null
      // As wide as the editor, from the line's start to its right edge.
      const area = boxOf(view.scrollDOM)
      const box = { x: last.left, y: last.bottom, w: Math.max(160, (area ? area.x + area.w : 0) - last.left - 8), h: last.bottom - last.top }
      return within(box, area, box.x) ? { box, el: null, side: 'right' } : null
    }
    const at = view && this._pyStatement(view, arg, which)
    if (!at) return null
    const doc = view.state.doc
    const row = doc.lineAt(at.from)
    const indent = row.text.length - row.text.trimStart().length
    const start = view.coordsAtPos(row.from + indent)
    const end = view.coordsAtPos(row.to)
    if (!start || !end) return null
    const own = { x: start.left, y: start.top, w: Math.max(end.right - start.left, 40), h: start.bottom - start.top }
    if (!within(own, boxOf(view.scrollDOM))) return null
    // The bubble goes to the right of a line, so the lines around it stay in sight.
    // Clear of the lines around it too: past the widest of the six above and below.
    let right = own.x + own.w
    for (let n = Math.max(1, row.number - 6); n <= Math.min(doc.lines, row.number + 6); n++) right = Math.max(right, view.coordsAtPos(doc.line(n).to)?.right ?? 0)
    const beside = { ...own, w: right - own.x }
    const line = (box) => ({ box, el: view.contentDOM, side: 'right', beside })
    if (kind === 'block') return line(own)
    if (kind === 'after') return { ...line({ x: own.x, y: own.y + own.h, w: Math.max(own.w, 160), h: own.h }), el: null }
    // field: the nth string or number in the statement.
    const m = [...doc.sliceString(at.from, at.to).matchAll(LITERAL)][nth - 1]
    if (!m) return line(own)
    const a = view.coordsAtPos(at.from + m.index)
    const b = view.coordsAtPos(at.from + m.index + m[0].length)
    return a && b ? line({ x: a.left, y: a.top, w: Math.max(b.right - a.left, 12), h: a.bottom - a.top }) : line(own)
  }

  /** The first statement of the editor's text matching a pattern (the `which`th): { from, to }, or null. */
  _pyStatement(view, pattern, which = 1) {
    const code = view.state.doc.toString()
    // Not a declaration blocks wrote (`delay = None`), as programBlock skips them, unless the place names None.
    const said = /\bNone\b/.test(pattern)
    const node = find(code, pattern).filter((n) => said || !/^\w+ = None$/.test(code.slice(n.from, n.to)))[which - 1]
    return node ? { from: node.from, to: node.to } : null
  }

  /**
   * Bring a place into view where the controller can: the student's block,
   * scrolled to the middle of the blocks area; a palette's category or a block
   * in its open category, scrolled up from under the fold.
   */
  reveal(place) {
    const { kind, arg, nth, which } = placeParts(place)
    if (!['block', 'field', 'after', 'palette', 'palette-item'].includes(kind) || this.resolve(place)) return
    const py = this.python()
    if (kind === 'palette' || kind === 'palette-item') return this._revealPalette(py, kind, arg)
    if (py) {
      // The editor scrolls the line to its middle.
      const view = py.editor.view
      const at = view && this._pyStatement(view, arg, which)
      if (at) view.dispatch({ effects: view.constructor.scrollIntoView(at.from, { y: 'center' }) })
      return
    }
    const block = this.programBlock(arg, which)
    if (!block || !this.blocksArea()) return
    // Its top left in sight, clear of the categories, with room under it for a block to go in
    // (a block wider than the area shows from its left edge, where blocks join).
    const ws = this.workspace
    if (ws.scrollBoundsIntoView) {
      const r = block.getBoundingRectangle()
      const room = kind === 'after' ? 48 : 0
      // Blockly scrolls within the view right of the categories; an open category's blocks lie over
      // it (the workspace lets the program scroll that much further: ClearOfFlyout, workspace.js).
      const area = this.blocksArea(), clear = this.clearArea()
      const under = area && clear ? (clear.x - area.x) / (ws.scale || 1) : 0
      ws.scrollBoundsIntoView(new Blockly.utils.Rect(r.top, Math.min(r.bottom, r.top + block.height) + room, r.left - under, Math.min(r.right, r.left + 240)), 16)
      // A field under the trash or the zoom buttons: the blocks slide left until it is clear of them.
      // A field past the area's right side or under the trash or the zoom buttons: the blocks slide
      // left until it is clear of them (its block's start may go under the categories: the field is
      // what the step is about).
      const field = kind === 'field' && this._fieldOf(block, nth)
      const box = field && boxOf(field.getSvgRoot())
      if (box && !this._reachable(field.getSvgRoot(), box)) {
        const clear = this.clearArea(), c = this._controlsBox()
        let right = clear ? clear.x + clear.w : box.x + box.w
        if (c && box.y < c.y + c.h && box.y + box.h > c.y) right = Math.min(right, c.x)
        const dx = box.x + box.w + 16 - right
        if (dx > 0) ws.scroll(ws.scrollX - dx, ws.scrollY)
      }
    } else ws.centerOnBlock?.(block.id)
  }

  /**
   * A block's nth text or number field, counting those of the values plugged into it, in reading order
   * on screen (Blockly lists a block's own fields before those of the blocks plugged into it, so the
   * order comes from where each is drawn), or null. Only its own inputs and the values plugged into
   * them: not the statements after it or inside it.
   */
  _fieldOf(block, nth) {
    const valuesOf = (b) => b.inputList.flatMap((i) => [...i.fieldRow, ...(i.connection?.type === Blockly.ConnectionType.INPUT_VALUE && i.connection.targetBlock() ? valuesOf(i.connection.targetBlock()) : [])])
    const fields = valuesOf(block).filter((f) => (f instanceof Blockly.FieldTextInput || f instanceof Blockly.FieldNumber) && f.isVisible())
    return fields.map((f) => ({ f, r: f.getSvgRoot().getBoundingClientRect() })).sort((a, b) => {
      const dy = (a.r.top + a.r.bottom - b.r.top - b.r.bottom) / 2
      return Math.abs(dy) < Math.min(a.r.height, b.r.height) / 2 ? a.r.left - b.r.left : dy
    })[nth - 1]?.f ?? null
  }

  /** The box around Blockly's trash and zoom buttons, on screen, or null. */
  _controlsBox() {
    const div = this.workspace.getInjectionDiv?.()
    return union([...(div?.querySelectorAll('.blocklyTrash, .blocklyZoom') ?? [])].map(boxOf).filter((b) => b && b.w && b.h))
  }

  /**
   * Does a tap at the middle of an element of the blocks reach it? Not when the trash, the zoom
   * buttons or something beside the blocks area (the objectives' rail) is over it there. The guide's
   * own bubble and rings do not count: they move out of its way; nor does an open category's blocks,
   * which close as soon as a block is lifted out of them (a drop onto a field happens with them shut);
   * nor the field's own editor, a menu or a tooltip open over it (the student is typing into it), nor
   * the blocks area's scrollbars.
   */
  _reachable(el, box) {
    const hit = document.elementFromPoint(box.x + box.w / 2, box.y + box.h / 2)
    if (!hit || el.contains(hit)) return !!hit
    if (hit.closest('.blocklyTrash, .blocklyZoom')) return false
    if (hit.closest('[class*="journey"], .blocklyFlyout, .blocklyWidgetDiv, .blocklyDropDownDiv, .blocklyTooltipDiv, dialog[open], .blocklyScrollbarHorizontal, .blocklyScrollbarVertical')) return true
    return !!this.workspace.getParentSvg?.()?.contains(hit)
  }

  /** A category, or a block or card in the open one, scrolled into sight within the palette. */
  _revealPalette(py, kind, arg) {
    if (py) {
      const { palette } = py
      if (kind === 'palette') return scrollInto(palette.root?.querySelector(`.py-cat[data-id="${CSS.escape(arg)}"]`))
      const j = closestFit(palette.categories?.[palette.open]?.snippets?.map((s) => s.code) ?? [], arg)
      return j >= 0 && scrollInto(palette.root?.querySelector(`.py-snippets .snippet[data-j="${j}"]`))
    }
    if (kind === 'palette') {
      const item = this.workspace.getToolbox()?.getToolboxItemById(arg)
      return scrollInto(item?.getDiv?.()?.querySelector('.blocklyToolboxCategory, .blocklyTreeRow') || item?.getDiv?.())
    }
    // Blockly scrolls a category's blocks by its own scrollbar, in pixels: the block's top a little under the top.
    const block = this.flyoutBlock(arg)
    const fw = this.workspace.getFlyout?.()?.getWorkspace?.()
    const box = block && boxOf(block.getSvgRoot()), area = this.flyoutBox()
    if (!box || !area || !fw?.scrollbar) return
    fw.scrollbar.set(0, -fw.scrollY + box.y - area.y - 16)
  }

  /** The part of the blocks area the student can see and reach: right of the palette's categories. */
  blocksArea() {
    const area = boxOf(this.workspace.getParentSvg?.())
    const toolbox = this.workspace.getToolbox?.()
    const left = toolbox?.isVisible?.() !== false ? (toolbox?.getWidth?.() ?? 0) : 0
    return area && left < area.w ? { ...area, x: area.x + left, w: area.w - left } : area
  }

  /**
   * The blocks area clear of an open category's blocks, where a block the
   * student drags out can be seen to go (Screen's reach most of the way across
   * a Chromebook's). Where they leave too little (a phone), the blocks area:
   * the category closes as a drag starts, and what was under it shows.
   */
  clearArea() {
    const area = this.blocksArea()
    const under = this.flyoutWidth()
    return area && under && area.w - under >= MIN_CLEAR ? { ...area, x: area.x + under, w: area.w - under } : area
  }

  /** How far the open category's blocks reach over the blocks area, in pixels: 0 with none open. */
  flyoutWidth() {
    const flyout = this.workspace.getFlyout?.()
    return flyout?.isVisible?.() ? (flyout.getWidth?.() ?? 0) : 0
  }

  /** Every box a place names: each part on its own for `part:`, else the one box (or none). */
  boxes(place) {
    if (place?.startsWith('part:')) return this.sim()?.partBoxes?.(new RegExp(place.slice(5))) ?? []
    const found = this.resolve(place)
    return found ? [found.box] : []
  }

  /** The student's statement blocks, in program order (one per line of code). */
  programBlocks() {
    const { blockAt } = generateWithLines(this.workspace, this.blocks.targetId, { now: true })
    const seen = new Set()
    return Object.keys(blockAt).map(Number).sort((a, b) => a - b).map((n) => blockAt[n])
      .filter((id) => id && !seen.has(id) && seen.add(id)).map((id) => this.workspace.getBlockById(id)).filter(Boolean)
  }

  /**
   * Where the statement block in hand lies, when it is loose beside the program: a copy just made with
   * Duplicate, which Blockly selects and drops near the block it copies. Null for any other.
   */
  looseBox() {
    if (this.python()) return null
    const root = Blockly.getSelected()?.getRootBlock?.()
    return root?.workspace === this.workspace && root.previousConnection ? boxOf(root.getSvgRoot()) : null
  }

  /**
   * The student's program as Python: in Python, the editor's text (the blocks
   * behind it may be none); in blocks, the Python the blocks make.
   */
  programText() {
    const py = this.python()
    if (py) return py.editor.value
    return generatePython(this.workspace, this.blocks.targetId)
  }

  /** Open a palette category (a step pointing into it, after a click elsewhere closed it). */
  openPalette(id) {
    const py = this.python()
    if (py) {
      const i = py.palette.categories?.findIndex((c) => c.id === id) ?? -1
      if (i >= 0 && py.palette.open !== i) py.palette.show(i)
      return
    }
    const toolbox = this.workspace.getToolbox()
    const item = toolbox?.getToolboxItemById(id)
    if (item && toolbox.getSelectedItem() !== item) toolbox.setSelectedItem(item)
  }

  /**
   * Is one of Blockly's menus open: a field's dropdown, or a block's or the
   * blocks area's right-click menu (not a text field being typed in, which
   * shares the right-click menu's holder)?
   */
  menuOpen() {
    return Blockly.DropDownDiv.isVisible() || (Blockly.WidgetDiv.isVisible() && !!document.querySelector('.blocklyWidgetDiv .blocklyMenu'))
  }

  /** The palette's open flyout (a category's blocks, or in Python its cards), on screen; null while closed. */
  flyoutBox() {
    if (this.python()) return boxOf(document.getElementById('py-flyout'))
    if (!this.workspace.getFlyout?.()?.isVisible?.()) return null
    // The toolbox's own flyout, not the trashcan's
    return boxOf(this.workspace.getParentSvg?.()?.parentNode?.querySelector('.blocklyToolboxFlyout'))
  }

  /** The block in the palette's open flyout whose code matches a pattern. */
  flyoutBlock(pattern) {
    const flyout = this.workspace.getFlyout?.()
    if (!flyout?.isVisible?.()) return null
    const blocks = flyout.getWorkspace().getTopBlocks(true)
    for (const block of blocks) if (!this.pythonOf.has(block)) this.pythonOf.set(block, this._python(block))
    return blocks[closestFit(blocks.map((b) => this.pythonOf.get(b)), pattern)] ?? null
  }

  /** One block's code, made on a scratch workspace, with the imports it needs. */
  _python(block) {
    const scratch = new Blockly.Workspace()
    try {
      Blockly.serialization.blocks.append(Blockly.serialization.blocks.save(block), scratch)
      let code = generatePython(scratch, this.blocks.targetId)
      // Not the declaration Blockly writes first for each variable used (`delay = None`): the
      // round **delay** block would match `delay = ...`, the pattern of **set delay to**.
      for (const v of scratch.getVariableMap().getAllVariables()) code = code.replace(`\n${v.getName()} = None\n`, '\n')
      return code
    } catch {
      return ''
    } finally {
      scratch.dispose()
    }
  }

  /** A block the student dropped loose in the blocks area, joined to nothing, whose code matches a pattern. */
  looseBlock(pattern) {
    for (const block of this.workspace.getTopBlocks(false)) {
      if (!block.previousConnection || block.isInFlyout || block.isDragging?.()) continue
      if (!this.pythonOf.has(block)) this.pythonOf.set(block, this._python(block))
      if (find(this.pythonOf.get(block), pattern).length) return block
    }
    return null
  }

  /** The student's block whose statement matches a pattern: the first one, in program order. */
  programBlock(pattern, which = 1) {
    const { code, blockAt } = generateWithLines(this.workspace, this.blocks.targetId, { now: true })
    // The matches blocks made: blocks declare their variables first (`delay = None`), on lines no block owns.
    let left = which
    for (const node of find(code, pattern)) {
      const id = blockAt[lineAt(code, node.from)]
      const block = id && this.workspace.getBlockById(id)
      if (block && --left === 0) return block
    }
    return null
  }
}

/**
 * Of a palette's codes, the index of the closest fit to a pattern, or -1: of
 * those that match, the one with the least of its own code beyond the match
 * (not its imports, comments or blanks), the first on a tie. `motors.run(...)`
 * is the one-motor block, not the drive block that runs both; `motors.enable(...)`
 * the enable block, not one that enables before it runs.
 */
function closestFit(codes, pattern) {
  let best = -1
  let spare = Infinity
  codes.forEach((code, i) => {
    const found = find(code, pattern)
    if (!found.length) return
    // The match measured as the code is: no indents, line breaks or comment lines.
    const left = squash(code).length - Math.max(...found.map((n) => squash(code.slice(n.from, n.to)).length))
    if (left < spare) {
      best = i
      spare = left
    }
  })
  return best
}

/** Code without its imports, comment lines, blank lines, indents and line breaks: how much of it there is. */
function squash(code) {
  return code.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && !/^(import|from)\s/.test(l)).join('')
}
