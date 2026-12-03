/**
 * The class on screen: Join a class (the code, then the student's name, then
 * their PIN when the class asks for one), and My class at the top of Learn:
 * the assignments, the teacher's returned feedback, Raise hand, and Leave
 * class. Every refusal from the class is said in the student's words
 * (`classError`).
 */
import { t, language } from '../i18n/index.js'
import { esc } from '../learn/esc.js'
import { toast, showModal } from '../ui/notify.js'

/** Refusals the class service names, each with its own words (classroom.error.<code>). */
export const ERROR_CODES = [
  'door_closed', 'not_found', 'rate_limited', 'not_on_roster', 'pin_required', 'pin_wrong', 'session_expired',
  'offline', 'unavailable', 'statement_timeout', 'invalid_request', 'invalid_params', 'not_allowed',
  'no_such_endpoint', 'no_such_pack', 'not_open', 'endpoint_failed', 'too_large', 'path_too_long', 'bad_pack', 'other',
]

/** What went wrong, for the student. */
export function classError(err) {
  // A pack the strict reader refused (learn/pack.js, PackError).
  if (Array.isArray(err?.problems)) return t('classroom.error.bad_pack')
  return t(`classroom.error.${ERROR_CODES.includes(err?.code) ? err.code : 'other'}`)
}

/** A PIN: 4 to 6 digits. */
export const PIN = /^\d{4,6}$/

export class ClassroomUi {
  /**
   * `classroom`: the Classroom. `openAssignment(a)`: open an assignment's
   * pack. `context()`: { packId, itemId } of what the student is working on,
   * for a raised hand. `beforeLeave()`: the open class file saved before the
   * student leaves. `refresh()`: draw again what shows the class (Learn,
   * the files panel).
   */
  constructor({ classroom, openAssignment, context = () => ({}), beforeLeave = () => null, refresh = () => {} }) {
    this.classroom = classroom
    this.beforeLeave = beforeLeave
    this.openAssignment = openAssignment
    this.context = context
    this.refresh = refresh
    this.rows = [] // the assignments last shown
    classroom.addEventListener('pending', () => this._showWaiting())
  }

  // ------------------------------------------------------------ My class, in Learn

  /** My class, at the top of Learn: the way to join, or the class. Filled in by fill(). */
  sectionHtml() {
    const c = this.classroom
    const head = `<h3 class="learn-packs-title" id="class-title"><span class="learn-packs-icon" aria-hidden="true">🏫</span> ${esc(c.session?.className || t('classroom.myClass'))}</h3>`
    if (!c.session) {
      const again = c.device.code
        ? `<button type="button" class="btn btn-small" data-class-join="again">${esc(t('classroom.joinAgain', { class: c.device.className || c.device.code }))}</button>
           <button type="button" class="btn btn-small btn-quiet" data-class-join="new">${esc(t('classroom.joinOther'))}</button>`
        : `<button type="button" class="btn btn-small" data-class-join="new">${esc(t('classroom.join'))}</button>`
      return `<section class="class-section" id="class-section" aria-labelledby="class-title">${head}<p>${esc(t('classroom.joinGoal'))}</p><div class="class-actions">${again}</div></section>`
    }
    const lapsed = c.lapsed
      ? `<p class="class-lapsed" role="status">${esc(t('classroom.lapsed'))} <button type="button" class="btn btn-small" data-class-join="again">${esc(t('classroom.rejoin'))}</button></p>`
      : ''
    return `<section class="class-section" id="class-section" aria-labelledby="class-title">${head}
      <p class="class-you">${esc(t('classroom.you', { name: c.session.label }))}</p>
      ${lapsed}
      <p class="class-waiting" role="status" hidden></p>
      <h4 class="class-sub">${esc(t('classroom.assignments'))}</h4>
      <ul class="ex-list class-assignments" aria-label="${esc(t('classroom.assignments'))}"><li class="class-note">${esc(t('classroom.loading'))}</li></ul>
      <h4 class="class-sub">${esc(t('classroom.feedback'))}</h4>
      <ul class="class-feedback"><li class="class-note">${esc(t('classroom.loading'))}</li></ul>
      <div class="class-actions">
        <button type="button" class="btn btn-small" data-class-hand aria-pressed="${c.handUp}">${esc(t(c.handUp ? 'classroom.lowerHand' : 'classroom.raiseHand'))}</button>
        <button type="button" class="btn btn-small btn-quiet" data-class-leave>${esc(t('classroom.leave'))}</button>
      </div>
    </section>`
  }

  /** Fill My class in with the assignments and feedback, once they come. */
  async fill(root = document.getElementById('class-section')) {
    const c = this.classroom
    if (!root || !c.session) return
    this._showWaiting()
    if (!c.joined) {
      for (const ul of root.querySelectorAll('.class-assignments, .class-feedback')) ul.innerHTML = `<li class="class-note">${esc(t('classroom.joinAgainToSee'))}</li>`
      return
    }
    const [rows, feedback] = await Promise.all([c.assignments().catch((err) => err), c.feedback().catch((err) => err)])
    if (!root.isConnected) return
    const list = root.querySelector('.class-assignments')
    if (rows instanceof Error) list.innerHTML = `<li class="class-note">${esc(classError(rows))}</li>`
    else {
      this.rows = rows
      list.innerHTML = rows.length
        ? rows.map((a, i) => `<li><button type="button" class="ex-item class-assignment" data-class-assignment="${i}"><span class="pack-avatar pack-avatar-none" aria-hidden="true">${a.source === 'own' ? '📝' : '📘'}</span><span class="ex-text"><span class="ex-title">${esc(a.title || a.pack_id)}</span>${a.due_at ? `<span class="ex-goal">${esc(t('classroom.due', { date: when(a.due_at) }))}</span>` : ''}</span></button></li>`).join('')
        : `<li class="class-note">${esc(t('classroom.noAssignments'))}</li>`
    }
    const fb = root.querySelector('.class-feedback')
    if (feedback instanceof Error) fb.innerHTML = `<li class="class-note">${esc(classError(feedback))}</li>`
    else {
      fb.innerHTML = feedback.length
        ? feedback.map((f) => `<li><strong>${esc(f.title || '')}</strong>${f.score != null ? ` <span class="class-score">${esc(t('classroom.score', { score: String(f.score) }))}</span>` : ''}${f.comment ? `<p class="class-comment">${esc(f.comment)}</p>` : ''}</li>`).join('')
        : `<li class="class-note">${esc(t('classroom.noFeedback'))}</li>`
    }
    // A session that ran out while this filled in.
    if (!c.joined) this.refresh()
  }

  /** How many changes are waiting to send, under the student's name. */
  async _showWaiting() {
    const el = document.querySelector('#class-section .class-waiting')
    if (!el) return
    const n = (await this.classroom.pending().catch(() => [])).filter((e) => !e.stuck).length
    el.hidden = !n
    el.textContent = n ? t('classroom.waiting', { count: n }) : ''
  }

  /** A click in Learn that is the class's: handled (true), or not ours. */
  click(e) {
    const join = e.target.closest('[data-class-join]')
    if (join) {
      if (join.dataset.classJoin === 'new') this.classroom.forgetClass()
      this.join().then((ok) => ok && this.refresh())
      return true
    }
    const a = e.target.closest('[data-class-assignment]')
    if (a) {
      const row = this.rows[Number(a.dataset.classAssignment)]
      if (row) this.openAssignment(row)
      return true
    }
    if (e.target.closest('[data-class-hand]')) {
      this.hand()
      return true
    }
    if (e.target.closest('[data-class-leave]')) {
      this.leave()
      return true
    }
    return false
  }

  async hand() {
    const c = this.classroom
    try {
      if (c.handUp) {
        await c.lowerHand()
        toast({ kind: 'info', title: t('classroom.handDown') })
      } else {
        const { assignmentId = null, itemId = null } = this.context(this.rows) ?? {}
        await c.raiseHand({ assignmentId, itemId })
        toast({ kind: 'info', title: t('classroom.handUp') })
      }
    } catch (err) {
      toast({ kind: 'error', title: classError(err) })
    }
    this.refresh()
  }

  /** Leave the class, after a word if work is still waiting to send. */
  async leave() {
    const c = this.classroom
    const name = c.session?.className || t('classroom.myClass')
    if (!(await showModal({ title: t('classroom.leaveTitle', { class: name }), bodyHtml: t('classroom.leaveBodyHtml'), confirmText: t('classroom.leave'), cancelText: t('classroom.stay') }))) return
    await this.beforeLeave()
    let out = await c.leave()
    if (out.unsent) {
      const go = await showModal({ title: t('classroom.unsentTitle'), bodyHtml: t('classroom.unsentBodyHtml'), confirmText: t('classroom.leaveAnyway'), cancelText: t('classroom.stay') })
      if (!go) return
      out = await c.leave({ force: true })
    }
    if (out.left) toast({ kind: 'info', title: t('classroom.left') })
    this.refresh()
  }

  // ------------------------------------------------------------ joining

  /**
   * Join a class: the code (the one remembered, if any), then the student's
   * name, then the PIN if asked. Resolves true once joined.
   */
  join() {
    const dialog = this._dialog()
    const c = this.classroom
    return new Promise((resolve) => {
      let done = false
      const finish = (ok) => {
        if (done) return
        done = true
        if (dialog.open) dialog.close()
        resolve(ok)
      }
      dialog.addEventListener('close', () => finish(false), { once: true })
      const state = { code: c.device.code || '', shared: c.shared, subjects: null, subject: null }
      const show = (step, problem = '') => this._step(dialog, step, state, problem, { show, finish })
      if (state.code) this._open(dialog, state, show)
      else show('code')
      if (!dialog.open) dialog.showModal()
    })
  }

  /** The remembered code: straight to the class list. */
  async _open(dialog, state, show) {
    show('busy')
    try {
      state.subjects = (await this.classroom.roster(state.code)).subjects
      show('names')
    } catch (err) {
      show('code', classError(err))
    }
  }

  _dialog() {
    let d = document.getElementById('class-dialog')
    if (!d) {
      d = document.createElement('dialog')
      d.id = 'class-dialog'
      d.className = 'modal class-dialog'
      d.setAttribute('aria-labelledby', 'class-dialog-title')
      document.body.append(d)
    }
    return d
  }

  _step(dialog, step, state, problem, { show, finish }) {
    const c = this.classroom
    const cancel = `<button type="button" class="btn btn-ghost" data-cancel>${esc(t('classroom.cancel'))}</button>`
    const alert = `<p class="class-problem" role="alert">${esc(problem)}</p>`
    let html
    if (step === 'busy') {
      html = `<h2 id="class-dialog-title">${esc(t('classroom.join'))}</h2><p role="status">${esc(t('classroom.joining'))}</p><div class="modal-actions">${cancel}</div>`
    } else if (step === 'code') {
      html = `<h2 id="class-dialog-title">${esc(t('classroom.join'))}</h2>
        <label class="class-label" for="class-code">${esc(t('classroom.codeLabel'))}</label>
        <input id="class-code" class="class-input" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="20" value="${esc(state.code)}" aria-describedby="class-code-hint">
        <p class="class-hint" id="class-code-hint">${esc(t('classroom.codeHint'))}</p>
        <label class="class-check"><input type="checkbox" id="class-shared"${state.shared ? ' checked' : ''}> ${esc(t('classroom.shared'))}</label>
        <p class="class-hint">${esc(t('classroom.sharedHint'))}</p>
        ${alert}
        <div class="modal-actions">${cancel}<button type="submit" class="btn">${esc(t('classroom.next'))}</button></div>`
    } else if (step === 'names') {
      const mine = !state.shared && c.device.subject ? state.subjects.find((s) => s.key === c.device.subject.key) : null
      const names = [...(mine ? [mine] : []), ...state.subjects.filter((s) => s !== mine)]
      html = `<h2 id="class-dialog-title">${esc(t('classroom.pickName'))}</h2>
        ${names.length ? `<ul class="class-names" aria-label="${esc(t('classroom.pickName'))}">${names.map((s) => `<li><button type="button" class="btn ${s === mine ? '' : 'btn-ghost '}class-name" data-key="${esc(s.key)}">${esc(s === mine ? t('classroom.thatsMe', { name: s.label }) : s.label)}</button></li>`).join('')}</ul>` : `<p>${esc(t('classroom.rosterEmpty'))}</p>`}
        ${alert}
        <div class="modal-actions"><button type="button" class="btn btn-ghost" data-back>${esc(t('classroom.back'))}</button>${cancel}</div>`
    } else if (step === 'pin') {
      html = `<h2 id="class-dialog-title">${esc(t('classroom.pinTitle', { name: state.subject.label }))}</h2>
        <label class="class-label" for="class-pin">${esc(t('classroom.pinLabel'))}</label>
        <input id="class-pin" class="class-input class-pin" type="password" inputmode="numeric" autocomplete="off" maxlength="6" aria-describedby="class-pin-hint">
        <p class="class-hint" id="class-pin-hint">${esc(t('classroom.pinHint'))}</p>
        ${alert}
        <div class="modal-actions"><button type="button" class="btn btn-ghost" data-back>${esc(t('classroom.back'))}</button><button type="submit" class="btn">${esc(t('classroom.signIn'))}</button></div>`
    }
    dialog.innerHTML = `<form class="modal-inner class-form" data-step="${step}" novalidate>${html}</form>`
    const form = dialog.querySelector('form')
    form.addEventListener('click', (e) => {
      if (e.target.closest('[data-cancel]')) return finish(false)
      if (e.target.closest('[data-back]')) return show(step === 'pin' ? 'names' : 'code')
      const name = e.target.closest('.class-name')
      if (name) {
        state.subject = state.subjects.find((s) => s.key === name.dataset.key)
        if (state.subject?.pin) return show('pin')
        this._signIn(state, null, { show, finish })
      }
    })
    form.addEventListener('submit', async (e) => {
      e.preventDefault()
      if (step === 'code') {
        state.code = form.querySelector('#class-code').value.trim()
        state.shared = form.querySelector('#class-shared').checked
        if (!state.code) return show('code', t('classroom.error.door_closed'))
        await this._open(dialog, state, show)
      } else if (step === 'pin') {
        const pin = form.querySelector('#class-pin').value.trim()
        if (!PIN.test(pin)) return show('pin', t('classroom.pinBad'))
        this._signIn(state, pin, { show, finish })
      }
    })
    ;(form.querySelector('input:not([type=checkbox])') || form.querySelector('.class-name') || form.querySelector('.btn:not(.btn-ghost)') || form.querySelector('.btn'))?.focus()
  }

  async _signIn(state, pin, { show, finish }) {
    show('busy')
    try {
      const s = await this.classroom.join(state.code, state.subject, { pin, shared: state.shared })
      finish(true)
      toast({ kind: 'info', title: t('classroom.joined', { class: s.className || t('classroom.myClass'), name: s.label }) })
    } catch (err) {
      if (err.code === 'pin_required' || err.code === 'pin_wrong') {
        state.subject = { ...state.subject, pin: true }
        return show('pin', classError(err))
      }
      if (err.code === 'door_closed') return show('code', classError(err))
      show('names', classError(err))
    }
  }
}

/** A due date, as the student's language writes it. */
function when(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return String(iso)
  return new Intl.DateTimeFormat(language, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)
}
