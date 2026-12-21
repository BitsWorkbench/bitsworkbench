/**
 * A pack's Markdown as HTML, for the tutorial pane. A pack comes from outside,
 * so no HTML of its own gets through: markdown-it escapes it, links go only
 * to http(s) and open in a new tab, and an image is only one of the pack's
 * own, by name. A demo (--Demo name={threshold}/--) is one of the app's own
 * (demos/index.js): a pack names it and carries no code. On top of Markdown, the format's sections
 * (docs/mission-packs.md): --Blocks-- and --Python-- keep what is for the
 * mode the student is in; the others become panels.
 */
import MarkdownIt from 'markdown-it'
import { BRAND } from '../brand.js'
import { esc } from './esc.js'
import { DEMOS, demoHtml, watch } from './demos/index.js'

// A demo's placeholder is filled where it lands on the page (demos/index.js).
if (typeof document !== 'undefined') watch(document)

// The tutorial loads this module when a pack first opens (tutorial.js
// loadMarkdown); anything needed before then imports esc from esc.js.
export { esc }

const md = new MarkdownIt({ html: false, linkify: false, typographer: false })

md.validateLink = (url) => /^https?:\/\//i.test(url) || /^[\w.-]+$/.test(url)
md.renderer.rules.link_open = (tokens, i, options, env, self) => {
  const token = tokens[i]
  if (!/^https?:\/\//i.test(token.attrGet('href') || '')) return '<a>'
  token.attrSet('target', '_blank')
  token.attrSet('rel', 'noopener noreferrer')
  return self.renderToken(tokens, i, options)
}
md.renderer.rules.image = (tokens, i, options, env) => {
  const token = tokens[i]
  const src = env.assets?.[token.attrGet('src')]
  if (!src) return ''
  return `<img src="${esc(src)}" alt="${esc(token.content)}">`
}

// `code` in a pack's words: a chip of its own, so it reads as code (Jill's review: a mono font alone did not).
md.renderer.rules.code_inline = (tokens, i) => `<code class="md-code">${esc(tokens[i].content)}</code>`

// **▶ Run**, **📄+**, **✨ Lights**: bold words that start with a symbol name a button on screen, and look
// like one (Jill's review: 📄+ read as text, not as something to press).
md.renderer.rules.strong_open = (tokens, i, options, env, self) => {
  const next = tokens[i + 1]
  if (next?.type === 'text' && /^[^\p{L}\p{N}\s"'“”‘’«»¡¿\-+.,:;!?(@{[*_`]/u.test(next.content)) return '<strong class="md-ui">'
  return self.renderToken(tokens, i, options)
}

// ==a term== names a tool of the pack's toolbox (toolbox.js): a chip that opens it, or
// marked words when the pack has no such tool.
md.inline.ruler.before('emphasis', 'tool', (state, silent) => {
  const { src, pos } = state
  if (src.charCodeAt(pos) !== 0x3d || src.charCodeAt(pos + 1) !== 0x3d) return false
  const end = src.indexOf('==', pos + 2)
  const term = end > pos + 2 ? src.slice(pos + 2, end) : ''
  if (!term.trim() || term.includes('\n') || term.includes('=')) return false
  if (!silent) state.push('tool', '', 0).content = term
  state.pos = end + 2
  return true
})
md.renderer.rules.tool = (tokens, i, options, env) => {
  const term = tokens[i].content
  const tool = env.tools?.find?.(term)
  if (!tool) return `<mark>${esc(term)}</mark>`
  const have = !!env.collected?.has?.(tool.id)
  return `<button type="button" class="tool-chip" data-tool="${esc(tool.id)}" data-have="${have}" title="${esc(tool.brief || tool.name)}"><span class="tool-chip-icon" aria-hidden="true">🔧</span>${esc(term)}</button>`
}

const MARKER = /--(\/?)([A-Za-z]+)([^\n]*?)(\/?)--/g

/**
 * HTML for `text`. `mode` is 'blocks' or 'python'; `assets` the pack's images
 * by name; `label(name, title)` the words for a section's heading (a File
 * section's is the whole sentence, with the file's name as `title`); `tools`
 * the pack's toolbox (toolbox.js Tools) and `collected` the ids of the tools
 * the student has, for ==a term==.
 */
export function renderMarkdown(text, { mode, assets = {}, label = (name) => name, tools = null, collected = null }) {
  const env = { assets, tools, collected }
  // {app} is the product's name (src/brand.js), so a pack never writes it.
  const shown = forMode(text, mode).replaceAll('{app}', BRAND.name)
  let html = ''
  let rest = shown
  // Sections are block-level: the Markdown between them renders on its own.
  for (;;) {
    MARKER.lastIndex = 0
    const m = MARKER.exec(rest)
    if (!m) break
    html += md.render(rest.slice(0, m.index), env)
    const [whole, close, name, args] = m
    rest = rest.slice(m.index + whole.length)
    if (close) continue // a stray close: the reader refuses these, so nothing to show
    if (name === 'Demo') {
      const demo = /name=\{([^}]+)\}/.exec(args)?.[1]
      if (demo && Object.hasOwn(DEMOS, demo)) html += demoHtml(demo)
      continue
    }
    if (name === 'File') {
      const title = /title=\{([^}]+)\}/.exec(args)?.[1] ?? ''
      html += `<p class="lsec lsec-file"><span aria-hidden="true">📄</span> ${esc(label('File', title))}</p>`
      continue
    }
    const end = findClose(rest, name)
    const inner = end ? rest.slice(0, end.index) : rest
    rest = end ? rest.slice(end.index + end.length) : ''
    const body = renderMarkdown(inner, { mode, assets, label, tools, collected })
    const kind = name.toLowerCase()
    html +=
      name === 'Peek'
        ? `<details class="lsec lsec-peek"><summary>${esc(label(name))}</summary>${body}</details>`
        : `<div class="lsec lsec-${kind}"><p class="lsec-label">${esc(label(name))}</p>${body}</div>`
  }
  return html + md.render(rest, env)
}

/** The text with the other mode's sections taken out and this mode's opened up, inline or not. */
function forMode(text, mode) {
  const keep = mode === 'blocks' ? 'Blocks' : 'Python'
  const drop = keep === 'Blocks' ? 'Python' : 'Blocks'
  return text.replace(new RegExp(`--${drop}--[\\s\\S]*?--/${drop}--`, 'g'), '').replace(new RegExp(`--/?${keep}--`, 'g'), '')
}

/** Where the section `name` that opened just before `text` closes, minding sections of the same name inside it. */
function findClose(text, name) {
  const re = new RegExp(`--(/?)${name}--`, 'g')
  let depth = 0
  for (let m; (m = re.exec(text)); ) {
    if (!m[1]) depth++
    else if (depth-- === 0) return { index: m.index, length: m[0].length }
  }
  return null
}
