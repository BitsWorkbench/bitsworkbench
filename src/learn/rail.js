/**
 * The mission rail: a narrow strip at the right edge while a mission pack is
 * open. It opens and closes the mission drawer, and shows where the student
 * is without opening it: the mission, one button per step (an objective
 * turns green once its goals are all met), and the step on show.
 *
 * It fires `toggle` to open or close the drawer, and `go` with a place
 * (tutorial.js) when the student picks a step.
 */
import { t } from '../i18n/index.js'
import { esc } from './esc.js'

export class Rail extends EventTarget {
  /** `root`, the rail's element; `controls`, the id of the drawer it opens. */
  constructor(root, { controls }) {
    super()
    this.root = root
    this.controls = controls
    this.place = null
    this.open = false
    root.addEventListener('click', (e) => this._click(e))
  }

  /** Draw the rail for a pack at a place, `finished` its finished objectives by id, `open` the drawer's state, `toolbox` its button's (toolboxButton). */
  render({ pack, place, finished, open, toolbox = null }) {
    this.guided = false
    this.place = place
    this.open = open
    const label = esc(t(open ? 'learn.hideMission' : 'learn.showMission'))
    const toggle = (cls, text, attrs = '') =>
      `<button type="button" class="${cls}" data-rail="toggle" aria-controls="${this.controls}" aria-expanded="${open}" title="${label}" ${attrs}>${text}</button>`
    let steps = ''
    if (place) {
      const mission = pack.missions[place.mission]
      const count = mission.flow.length
      const buttons = mission.flow
        .map((item, i) => {
          const done = item.type !== 'quiz' && finished.has(item.id)
          const here = i === place.step
          const name = t('learn.railStep', { step: i + 1, count, title: item.title }) + (done ? ` ${t('learn.railDone')}` : '')
          return `<li><button type="button" class="rail-step" data-rail-step="${i}" data-done="${done}" title="${esc(name)}" aria-label="${esc(name)}"${here ? ' aria-current="step"' : ''}>${item.type === 'quiz' ? '?' : i + 1}</button></li>`
        })
        .join('')
      const n = place.mission + 1
      steps = `<button type="button" class="rail-mission" data-rail-step="-1" title="${esc(t('learn.railIntro', { n }))}" aria-label="${esc(t('learn.railIntro', { n }))}"${place.step === -1 ? ' aria-current="step"' : ''}>${esc(t('learn.missionN', { n }))}</button>
        <ol class="rail-steps">${buttons}</ol>`
    }
    this.root.innerHTML = `${toggle('rail-toggle', '<span aria-hidden="true">🧭</span>', `aria-label="${label}"`)}
      ${steps}
      <span class="rail-spacer"></span>
      ${toolboxButton(toolbox)}
      ${toggle('rail-chevron', open ? '›' : '‹', 'tabindex="-1" aria-hidden="true"')}`
    this.root.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' })
  }

  /**
   * The rail of a guided pack (guide.js), as CodeSpace's: the pack's button
   * (its missions), the mission's, and the mission's chapters as numbered
   * objectives, each 'done' (a green check in its corner), 'open' or
   * 'locked' (grey, a lock in its corner), with `current` the one being
   * played. Each says only its name when the pointer rests on it (the screen
   * reader hears what it does too). Fires `missions`, and `chapter` with a
   * chapter's index.
   */
  renderGuided({ pack, mission, chapters, states, current, toolbox = null }) {
    this.guided = true
    const n = mission + 1
    const count = chapters.length
    const buttons = chapters
      .map((c, i) => {
        const s = states[i]
        const name = t('guide.railObjective', { step: i + 1, count, title: c.title }) + (s === 'done' ? ` ${t('learn.railDone')}` : s === 'locked' ? ` ${t('guide.locked')}` : '')
        const badge = s === 'done' ? '<span class="rail-badge rail-badge-done" aria-hidden="true">✓</span>' : s === 'locked' ? '<span class="rail-badge rail-badge-locked" aria-hidden="true">🔒</span>' : ''
        return `<li><button type="button" class="rail-step" data-rail-chapter="${i}" data-done="${s === 'done'}" data-locked="${s === 'locked'}" title="${esc(c.title)}" aria-label="${esc(name)}"${i === current ? ' aria-current="step"' : ''}>${i + 1}${badge}</button></li>`
      })
      .join('')
    const m = pack.missions[mission]
    // The pack's and the mission's own pictures (their `avatar`), where they have them; the mission's number where it has none.
    const picture = (name) => (name && pack.assets?.[name] ? `<img class="rail-avatar" src="${esc(pack.assets[name])}" alt="">` : '')
    const packIcon = picture(pack.avatar) || '<span aria-hidden="true">🧭</span>'
    const missionIcon = picture(m.avatar) || `<span>${esc(t('learn.missionN', { n }))}</span>`
    this.root.innerHTML = `<button type="button" class="rail-toggle${pack.avatar && packIcon.startsWith('<img') ? ' rail-pack-avatar' : ''}" data-rail="missions" title="${esc(pack.title)}" aria-label="${esc(t('guide.packButton', { title: pack.title }))}">${packIcon}</button>
      <button type="button" class="rail-mission" data-rail="missions" title="${esc(m.title)}" aria-label="${esc(t('guide.missionButton', { n, title: m.title }))}">${missionIcon}</button>
      <ol class="rail-steps" aria-label="${esc(t('guide.objectives'))}">${buttons}</ol>
      <span class="rail-spacer"></span>
      ${toolboxButton(toolbox)}`
    this.root.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' })
  }

  /** The button that opens and closes the drawer, for focus to come back to. */
  get toggleButton() {
    return this.root.querySelector('.rail-toggle')
  }

  _click(e) {
    const chapter = e.target.closest('[data-rail-chapter]')
    if (chapter) return this.dispatchEvent(new CustomEvent('chapter', { detail: Number(chapter.dataset.railChapter) }))
    if (e.target.closest('[data-rail="missions"]')) return this.dispatchEvent(new Event('missions'))
    if (e.target.closest('[data-rail="toolbox"]')) return this.dispatchEvent(new Event('toolbox'))
    const el = e.target.closest('[data-rail], [data-rail-step]')
    if (!el) return
    if (el.dataset.rail === 'toggle') return this.dispatchEvent(new Event('toggle'))
    const step = Number(el.dataset.railStep)
    // The step on show, with the drawer open: the student wants it out of the way.
    if (this.open && this.place && step === this.place.step) return this.dispatchEvent(new Event('toggle'))
    this.dispatchEvent(new CustomEvent('go', { detail: { mission: this.place.mission, step } }))
  }
}

/** The toolbox's button at the foot of the rail (toolbox.js): `{ have, open }`, the tools the student has; none for a pack with no toolbox. */
function toolboxButton(toolbox) {
  if (!toolbox) return ''
  const label = esc(t('toolbox.button', { n: toolbox.have }))
  return `<button type="button" class="rail-toolbox" data-rail="toolbox" aria-controls="toolbox-pane" aria-expanded="${!!toolbox.open}" title="${label}" aria-label="${label}"><span aria-hidden="true">🧰</span><span class="rail-toolbox-count" aria-hidden="true">${toolbox.have}</span></button>`
}
