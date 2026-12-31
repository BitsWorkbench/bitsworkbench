/**
 * The threshold demo: a CodeAIR camera's grey picture of a dark line on a
 * light floor (with noise, a brighter side and a glare spot, as a real floor
 * has), and the same picture turned black and white at a cutoff the student
 * slides. Too low and the glare is all that is left; too high and the floor
 * goes dark with the line. The picture is the camera's size, 160 by 120.
 */
import { t } from '../../i18n/index.js'
import { esc } from '../esc.js'

const W = 160
const H = 120

/** The grey picture, the same every time: brightness 0 to 255 per pixel. */
export function floorPicture() {
  const grey = new Uint8ClampedArray(W * H)
  let seed = 12345
  const noise = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  for (let y = 0; y < H; y++) {
    const centre = W / 2 + Math.sin(y * 0.06) * 16
    for (let x = 0; x < W; x++) {
      let v = 150 + (x / W) * 50 + (noise() * 24 - 12)
      const d = Math.abs(x - centre)
      if (d < 8) v = 40 + d * 6 + noise() * 15
      const glare = Math.hypot(x - W * 0.8, y - H * 0.2)
      if (glare < 24) v += (24 - glare) * 4
      grey[y * W + x] = v
    }
  }
  return grey
}

let mounted = 0

export function mount(el) {
  const id = `demo-threshold-${++mounted}`
  el.innerHTML = `
    <p class="demo-title" role="heading" aria-level="3">${esc(t('demo.threshold.title'))}</p>
    <div class="demo-pictures">
      <figure><canvas class="demo-grey" width="${W}" height="${H}" role="img" aria-label="${esc(t('demo.threshold.cameraAlt'))}"></canvas><figcaption>${esc(t('demo.threshold.camera'))}</figcaption></figure>
      <figure><canvas class="demo-bw" width="${W}" height="${H}" role="img" aria-label="${esc(t('demo.threshold.outputAlt'))}"></canvas><figcaption>${esc(t('demo.threshold.output'))}</figcaption></figure>
    </div>
    <div class="demo-slider">
      <span><label for="${id}">${esc(t('demo.threshold.cutoff'))}</label> <output class="demo-value" for="${id}">127</output></span>
      <input type="range" id="${id}" min="0" max="255" value="127">
    </div>`
  const grey = floorPicture()
  const draw = (canvas, value) => {
    const ctx = canvas.getContext('2d')
    const img = ctx.createImageData(W, H)
    for (let i = 0; i < grey.length; i++) {
      const v = value(grey[i])
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v
      img.data[i * 4 + 3] = 255
    }
    ctx.putImageData(img, 0, 0)
  }
  draw(el.querySelector('.demo-grey'), (g) => g)
  const slider = el.querySelector('input')
  const shown = el.querySelector('.demo-value')
  const cut = () => {
    const cutoff = Number(slider.value)
    shown.textContent = String(cutoff)
    // brighter than the cutoff is white, the rest black: the rule the student's code uses
    draw(el.querySelector('.demo-bw'), (g) => (g > cutoff ? 255 : 0))
  }
  slider.addEventListener('input', cut)
  cut()
}
