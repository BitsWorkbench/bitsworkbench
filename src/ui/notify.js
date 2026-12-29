/** Toasts and the one modal dialog, kept deliberately small and warm. */
import { t } from '../i18n/index.js'

const EMOJI = { info: '💚', warn: '💛', error: '🧡' }
const LIFETIME = { info: 4000, warn: 7000, error: 9000 }

export function toast({ kind = 'info', title, detail } = {}) {
  const stack = document.getElementById('toast-stack')
  if (!stack) return

  // The same words again (the simulator tried once more by itself): the newer in place of the older, never both.
  const same = JSON.stringify([kind, title, detail])
  for (const old of stack.querySelectorAll('.toast')) if (old.dataset.said === same) old.remove()

  const el = document.createElement('div')
  el.className = 'toast'
  el.dataset.said = same
  el.dataset.kind = kind
  el.innerHTML = `
    <span class="toast-emoji" aria-hidden="true">${EMOJI[kind] || EMOJI.info}</span>
    <span class="toast-body">
      <strong class="toast-title"></strong>
      ${detail ? '<span class="toast-detail"></span>' : ''}
    </span>`
  el.querySelector('.toast-title').textContent = title
  if (detail) el.querySelector('.toast-detail').textContent = detail

  stack.appendChild(el)
  const remove = () => el.remove()
  el.addEventListener('click', remove)
  setTimeout(remove, LIFETIME[kind] || LIFETIME.info)
}

/**
 * A toast that stays until the student acts on it: a title, a line, and a
 * button per action, the last of them closing it. It never takes the
 * keyboard. `say()` changes its words and actions in place; `close()` removes
 * it. An action's `run` returning true keeps it open.
 * @param {{kind: string, title: string, detail?: string, actions: {label: string, primary?: boolean, run?: () => any}[]}} content
 */
export function notice(content) {
  const stack = document.getElementById('toast-stack')
  const el = document.createElement('div')
  el.className = 'toast toast-notice'
  el.innerHTML = `
    <span class="toast-emoji" aria-hidden="true"></span>
    <span class="toast-body">
      <strong class="toast-title"></strong>
      <span class="toast-detail"></span>
      <span class="toast-actions"></span>
    </span>`
  const close = () => el.remove()
  const say = ({ kind, title, detail = '', actions }) => {
    // A keyboard on a button that is replaced moves to the new first one.
    const hadFocus = el.contains(document.activeElement)
    el.dataset.kind = kind
    el.querySelector('.toast-emoji').textContent = EMOJI[kind] || EMOJI.info
    el.querySelector('.toast-title').textContent = title
    el.querySelector('.toast-detail').textContent = detail
    el.querySelector('.toast-detail').hidden = !detail
    const row = el.querySelector('.toast-actions')
    row.replaceChildren()
    for (const a of actions) {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = a.primary ? 'btn btn-small' : 'btn btn-ghost btn-small'
      b.textContent = a.label
      b.addEventListener('click', async () => {
        let keep
        try {
          keep = await a.run?.()
        } catch (err) {
          console.error(err)
          keep = true // the action did not happen: the notice stays to be tried again
        }
        if (!keep) close()
      })
      row.append(b)
    }
    if (hadFocus) row.firstElementChild?.focus()
  }
  say(content)
  stack?.appendChild(el)
  return { say, close }
}

/**
 * The dialog with a button per choice: resolves with the `value` of the one
 * pressed, or null when it was closed another way (Escape). The `primary`
 * choice is the green one, and takes the focus. `cornerHtml`, if any, sits
 * in the lower left, across from the buttons (the welcome's language menu); a
 * button in it with a `value` of `choice:<value>` closes the dialog as a choice.
 * @param {{title: string, bodyHtml: string, cornerHtml?: string, choices: {value: string, label: string, primary?: boolean}[]}} options
 * @returns {Promise<string|null>}
 */
export function choose({ title, bodyHtml, cornerHtml = '', choices }) {
  const dialog = document.getElementById('modal')
  dialog.innerHTML = `
    <form method="dialog" class="modal-inner">
      <h2></h2>
      <div class="modal-body"></div>
      <div class="modal-actions modal-choices"></div>
    </form>`
  dialog.querySelector('h2').textContent = title
  dialog.querySelector('.modal-body').innerHTML = bodyHtml
  const row = dialog.querySelector('.modal-actions')
  if (cornerHtml) {
    const corner = document.createElement('div')
    corner.className = 'modal-corner'
    corner.innerHTML = cornerHtml
    row.append(corner)
  }
  for (const c of choices) {
    const b = document.createElement('button')
    b.className = c.primary ? 'btn' : 'btn btn-ghost'
    b.value = `choice:${c.value}`
    b.textContent = c.label
    row.append(b)
  }
  // Escape leaves returnValue as the last dialog set it.
  dialog.returnValue = ''
  dialog.showModal()
  row.querySelector('.btn:not(.btn-ghost)')?.focus()
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue.startsWith('choice:') ? dialog.returnValue.slice(7) : null), { once: true })
  })
}

/**
 * @param {{title: string, bodyHtml: string, confirmText?: string,
 *          cancelText?: string}} options
 * @returns {Promise<boolean>} true when confirmed
 */
export function showModal({ title, bodyHtml, confirmText = t('modal.ok'), cancelText }) {
  const dialog = document.getElementById('modal')
  dialog.innerHTML = `
    <form method="dialog" class="modal-inner">
      <h2></h2>
      <div class="modal-body"></div>
      <div class="modal-actions">
        ${cancelText ? `<button class="btn btn-ghost" value="cancel"></button>` : ''}
        <button class="btn" value="ok"></button>
      </div>
    </form>`
  dialog.querySelector('h2').textContent = title
  dialog.querySelector('.modal-body').innerHTML = bodyHtml
  dialog.querySelector('button[value="ok"]').textContent = confirmText
  if (cancelText) dialog.querySelector('button[value="cancel"]').textContent = cancelText

  dialog.showModal()
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'ok'), { once: true })
  })
}
