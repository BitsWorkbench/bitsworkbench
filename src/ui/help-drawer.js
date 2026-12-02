// Help: a quick-start sheet in a drawer from the right, as Learn's is, with a
// tab for each topic along its left side (along its top on a phone). Clicking
// away, ✕ or Esc puts it away, and the keyboard goes back to the ⋯ menu.
import { t } from '../i18n/index.js'

/** The topics, in order: each has a tab (`help.tab.<id>`) and a page (`help.<id>Html`). */
export const HELP_TOPICS = ['start', 'code', 'sim', 'usb', 'keys']
const LAST = 'opencodebot.help.v1' // the topic last read, for the next time

const $ = (id) => document.getElementById(id)

export class HelpDrawer {
  /** `opener`: the button the keyboard goes back to when the drawer is put away. */
  constructor({ opener }) {
    this.opener = opener
    this.drawer = $('help-drawer')
    this.scrim = $('help-scrim')
    this.body = $('help-drawer-body')
    $('btn-help-close').addEventListener('click', () => this.close())
    this.scrim.addEventListener('click', () => this.close())
    this.body.addEventListener('click', (e) => {
      const tab = e.target.closest('[role="tab"]')
      if (tab) this.show(tab.dataset.topic, { focus: true })
    })
    this.body.addEventListener('keydown', (e) => this._keys(e))
    // Escape puts Help away, wherever the keyboard is (a dialog over it closes first).
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.isOpen || $('modal').open) return
      e.stopImmediatePropagation()
      this.close()
    })
  }

  get isOpen() {
    return this.drawer.dataset.open === 'true'
  }

  open() {
    let topic = HELP_TOPICS[0]
    try {
      const last = localStorage.getItem(LAST)
      if (HELP_TOPICS.includes(last)) topic = last
    } catch {
      // No storage (a private window): Start, each time.
    }
    this._render()
    this.show(topic)
    // The page under the drawer is out of reach of the keyboard and screen readers while it is out.
    $('app').inert = true
    clearTimeout(this.hideTimer)
    this.drawer.hidden = false
    this.scrim.hidden = false
    // On the next frame, so it slides in from the edge.
    requestAnimationFrame(() => {
      this.drawer.dataset.open = 'true'
      this.scrim.dataset.open = 'true'
      this.body.querySelector('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true })
    })
  }

  close() {
    if (this.drawer.hidden) return
    $('app').inert = false
    this.drawer.dataset.open = 'false'
    this.scrim.dataset.open = 'false'
    clearTimeout(this.hideTimer)
    this.hideTimer = setTimeout(() => {
      if (this.isOpen) return
      this.drawer.hidden = true
      this.scrim.hidden = true
    }, 250)
    this.opener?.focus()
  }

  /** One topic's page, its tab marked as the one chosen. */
  show(topic, { focus = false } = {}) {
    for (const tab of this.body.querySelectorAll('[role="tab"]')) {
      const on = tab.dataset.topic === topic
      tab.setAttribute('aria-selected', String(on))
      tab.tabIndex = on ? 0 : -1
      if (on && focus) tab.focus()
    }
    for (const page of this.body.querySelectorAll('[role="tabpanel"]')) page.hidden = page.dataset.topic !== topic
    this.body.querySelector('.help-pages').scrollTop = 0
    try {
      localStorage.setItem(LAST, topic)
    } catch {}
  }

  _render() {
    const tabs = HELP_TOPICS.map(
      (id) =>
        `<button type="button" role="tab" class="help-tab" id="help-tab-${id}" data-topic="${id}" aria-controls="help-page-${id}" aria-selected="false" tabindex="-1">${t(`help.tab.${id}`)}</button>`,
    ).join('')
    const pages = HELP_TOPICS.map(
      (id) =>
        `<section role="tabpanel" class="help-page" id="help-page-${id}" data-topic="${id}" aria-labelledby="help-tab-${id}" tabindex="0" hidden>${t(`help.${id}Html`)}</section>`,
    ).join('')
    // Down the side, or across the top on a phone (app.css).
    const across = matchMedia('(max-width: 600px)').matches
    this.body.innerHTML = `<div class="help-tabs" role="tablist" aria-orientation="${across ? 'horizontal' : 'vertical'}" aria-label="${t('help.tabs')}">${tabs}</div><div class="help-pages">${pages}</div>`
  }

  /** The tabs' keys: up and down (left and right too) move to the next topic, Home and End to the ends. */
  _keys(e) {
    const tab = e.target.closest('[role="tab"]')
    if (!tab) return
    const at = HELP_TOPICS.indexOf(tab.dataset.topic)
    const to = { ArrowDown: at + 1, ArrowRight: at + 1, ArrowUp: at - 1, ArrowLeft: at - 1, Home: 0, End: HELP_TOPICS.length - 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    this.show(HELP_TOPICS[(to + HELP_TOPICS.length) % HELP_TOPICS.length], { focus: true })
  }
}
