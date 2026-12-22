// A board's push button on screen: held down while the pointer presses it,
// or while Space or Enter is held with it focused, as a real button is held.
// A tap on a trackpad can go down and up at once, faster than any finger on a
// real button: it stays down HOLD_MS, so a program that looks at the button now
// and then (`while not buttons.is_pressed(0): sleep(0.05)`) sees it.
const HOLD_MS = 150

export function holdButton(el, onChange) {
  let since = 0
  let letGo = 0 // the timer of a let-go still to come
  const show = (down) => {
    clearTimeout(letGo)
    letGo = 0
    if (down === el.classList.contains('is-down')) return
    el.classList.toggle('is-down', down)
    el.setAttribute('aria-pressed', String(down))
    onChange(down)
  }
  const set = (down) => {
    if (down) {
      if (letGo) show(false) // pressed again before the last tap was let go: a press of its own
      if (!el.classList.contains('is-down')) since = performance.now()
      show(true)
    } else if (el.classList.contains('is-down') && !letGo) {
      const left = since + HOLD_MS - performance.now()
      if (left > 0) letGo = setTimeout(() => show(false), left)
      else show(false)
    }
  }
  el.setAttribute('aria-pressed', 'false')
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); el.focus(); set(true) })
  el.addEventListener('pointerup', () => set(false))
  el.addEventListener('pointerleave', () => set(false))
  el.addEventListener('keydown', (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return
    e.preventDefault()                    // no click, no scroll
    if (!e.repeat) set(true)
  })
  el.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') set(false) })
  el.addEventListener('blur', () => set(false))
  return set
}
