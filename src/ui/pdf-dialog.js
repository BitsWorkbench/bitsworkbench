/**
 * "Save code as PDF"'s dialog: which files go in (the program and what it
 * imports, listed; any other file of its folder, each with a box, unticked),
 * the type size and line numbers. Resolves to { size, numbers, extra } (the
 * other files ticked, in the folder's order), or null when the student
 * cancels.
 */
import { showModal } from './notify.js'
import { t } from '../i18n/index.js'

const SIZES = [10, 11, 12]

/** The last size and line-number choice, kept in this browser. */
const KEPT = 'opencodebot.pdf.v1'
function kept() {
  try {
    const { size, numbers } = JSON.parse(localStorage.getItem(KEPT)) || {}
    return { size: SIZES.includes(size) ? size : 11, numbers: numbers !== false }
  } catch {
    return { size: 11, numbers: true }
  }
}

export async function pdfDialog({ files, others }) {
  const was = kept()
  const closed = showModal({
    title: t('pdf.title'),
    bodyHtml: `
      <p class="pdf-in"></p>
      <ol class="pdf-files"></ol>
      <fieldset class="pdf-others" hidden><legend></legend></fieldset>
      <p class="pdf-options">
        <label><span></span> <select class="pdf-size"></select></label>
        <label><input type="checkbox" class="pdf-numbers"> <span></span></label>
      </p>`,
    confirmText: t('pdf.save'),
    cancelText: t('pdf.cancel'),
  })
  const dialog = document.getElementById('modal')
  dialog.querySelector('.pdf-in').textContent = t('pdf.in')
  const list = dialog.querySelector('.pdf-files')
  for (const f of files) list.append(Object.assign(document.createElement('li'), { textContent: f.path }))
  const box = dialog.querySelector('.pdf-others')
  box.querySelector('legend').textContent = t('pdf.others')
  box.hidden = !others.length
  for (const o of others) {
    const label = document.createElement('label')
    const input = Object.assign(document.createElement('input'), { type: 'checkbox', value: o.path })
    label.append(input, ' ', o.path)
    box.append(label)
  }
  const [sizeLabel, numbersLabel] = dialog.querySelectorAll('.pdf-options span')
  sizeLabel.textContent = t('pdf.size')
  numbersLabel.textContent = t('pdf.numbers')
  const size = dialog.querySelector('.pdf-size')
  for (const n of SIZES) size.append(new Option(t('pdf.points', { n }), String(n), false, n === was.size))
  const numbers = dialog.querySelector('.pdf-numbers')
  numbers.checked = was.numbers
  if (!(await closed)) return null
  const choice = { size: Number(size.value), numbers: numbers.checked }
  try {
    localStorage.setItem(KEPT, JSON.stringify(choice))
  } catch {
    // not kept: the next dialog starts from the defaults
  }
  const ticked = new Set([...box.querySelectorAll('input:checked')].map((i) => i.value))
  return { ...choice, extra: others.filter((o) => ticked.has(o.path)) }
}
