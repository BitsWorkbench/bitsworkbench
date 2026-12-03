/**
 * Blockly asks for a value with a prompt where a block's field cannot be
 * typed into in place: on a phone, every number or word a student taps.
 * Blockly's own prompt sits mid-screen, where the on-screen keyboard rising
 * from the bottom covers it. On a phone-sized touch screen, this prompt is
 * the app's instead: in the upper quarter of the screen, and kept inside
 * what the keyboard leaves visible (window.visualViewport) whatever its
 * height. Elsewhere (a computer, a Chromebook) Blockly's own stays.
 */
import * as Blockly from 'blockly/core'
import { t } from '../i18n/index.js'

/** A phone: a touch screen, narrow one way or short the other. */
export const PHONE = '(pointer: coarse) and (max-width: 700px), (pointer: coarse) and (max-height: 500px)'
const MARGIN = 8

export function installValuePrompt() {
  const ours = (message, value, done) => {
    if (matchMedia(PHONE).matches) return void ask(message, value).then(done)
    // Blockly's own (setPrompt with nothing restores it), then ours again
    Blockly.dialog.setPrompt()
    try {
      Blockly.dialog.prompt(message, value, done)
    } finally {
      Blockly.dialog.setPrompt(ours)
    }
  }
  Blockly.dialog.setPrompt(ours)
}

/** The value typed, or null if cancelled. */
function ask(message, value) {
  const dialog = document.createElement('dialog')
  dialog.className = 'modal value-prompt'
  dialog.innerHTML = `
    <form method="dialog" class="modal-inner">
      <label class="value-prompt-label"><span></span><input type="text" autocomplete="off" spellcheck="false" /></label>
      <div class="modal-actions">
        <button class="btn btn-ghost" value="cancel"></button>
        <button class="btn" value="ok"></button>
      </div>
    </form>`
  dialog.querySelector('label span').textContent = message
  const input = dialog.querySelector('input')
  input.value = value ?? ''
  // a number field gets the phone's number keys
  if (value !== '' && Number.isFinite(Number(value))) input.inputMode = 'decimal'
  dialog.querySelector('[value=cancel]').textContent = t('prompt.cancel')
  dialog.querySelector('[value=ok]').textContent = t('prompt.ok')
  // Enter in the field is OK (the form's own default would be Cancel, its first button)
  input.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    dialog.close('ok')
  })
  // The tap that opened the prompt still sends its click after the prompt is up
  // (Blockly opens it on the touch's end), at the same spot: on Cancel, say. A
  // click from a pointer counts only after a pointer went down in the prompt.
  let pressed = false
  dialog.addEventListener('pointerdown', () => { pressed = true }, true)
  dialog.addEventListener('click', (e) => {
    // a click from a key (Enter or Space on a button) has no pointer type
    if (pressed || !e.pointerType) return
    e.preventDefault()
    e.stopPropagation()
  }, true)
  document.body.append(dialog)

  const vv = window.visualViewport
  const place = () => {
    const h = dialog.offsetHeight
    const top = vv ? vv.offsetTop : 0
    const bottom = top + (vv ? vv.height : innerHeight)
    // the upper quarter of the screen, unless the keyboard leaves less room than that
    let y = Math.max(MARGIN, innerHeight / 4 - h / 2)
    y = Math.min(y, bottom - h - MARGIN)
    dialog.style.top = `${Math.max(top + MARGIN, y)}px`
  }
  vv?.addEventListener('resize', place)
  vv?.addEventListener('scroll', place)
  dialog.showModal()
  place()
  input.focus()
  input.select()

  return new Promise((resolve) => {
    dialog.addEventListener('close', () => {
      vv?.removeEventListener('resize', place)
      vv?.removeEventListener('scroll', place)
      dialog.remove()
      resolve(dialog.returnValue === 'ok' ? input.value : null)
    }, { once: true })
  })
}
