/**
 * The data panel: what a program sends through the embedded data pipe
 * (src/device/data-pipe.js), shown beside the terminal. Charts, one card per
 * chart name with a line per series; pictures (first: a camera is what most
 * programs send), the newest large and the ones before it in a strip;
 * messages, newest last.
 *
 * It only draws: the device decodes the records and the app hands them over
 * with add(). Drawing waits for the next animation frame, so a flight
 * recorder's burst of thousands of points costs one redraw.
 */
import { rgb565ToRgba } from '../device/data-pipe.js'
import { t } from '../i18n/index.js'

const WINDOW_MS = 5000        // a live chart shows the last five seconds, as CodeSpace's does
const MAX_POINTS = 20000      // per series; the oldest go first
const MAX_FRAMES = 30         // pictures kept in the strip
const MAX_MESSAGES = 200
// Series colours: the brand's strong colours, distinct on white and in grey.
const COLORS = ['#0a78b4', '#c4442f', '#357f31', '#7a5cc4', '#d48a00', '#c2185b', '#00838f', '#5d4037']

const el = (tag, cls, text) => {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text != null) e.textContent = text
  return e
}

export class DataPanel {
  /**
   * @param {HTMLElement} host
   * @param {{onActivity?: (kind: string) => void}} [opts] told when something new arrives
   */
  constructor(host, { onActivity } = {}) {
    this.host = host
    this.onActivity = onActivity || (() => {})
    this.host.classList.add('data-panel')
    this.empty = el('div', 'data-empty')
    this.empty.innerHTML = t('data.emptyHtml')
    this.charts = el('div', 'data-charts')
    this.pictures = el('div', 'data-pictures')
    this.messages = el('ol', 'data-messages')
    this.messages.setAttribute('aria-live', 'polite')
    this.host.append(this.empty, this.pictures, this.charts, this.messages)
    this._charts = new Map()
    this._frames = []
    this._pending = null      // a picture on its way: its placeholder
    this._raf = 0
    this._dirty = new Set()
    this._resize = new ResizeObserver(() => { for (const c of this._charts.values()) this._dirty.add(c); this._schedule() })
    this._resize.observe(this.host)
    this._sync()
  }

  /** True once anything has arrived (since the last clear). */
  get hasData() {
    return this._charts.size > 0 || this._frames.length > 0 || this.messages.childElementCount > 0
  }

  /** A decoded record from the device's 'pipe' event. */
  add(record) {
    if (record.type === 'chart') this._addChart(record)
    else if (record.type === 'image') this._addImage(record)
    else if (record.type === 'text') this._addMessage(record.text)
    else this._addMessage(t('data.unknown', { type: record.name || '?' }))
    this._sync()
    this.onActivity(record.type)
  }

  /** A large record on its way (the device's 'pipe-progress' event). */
  progress({ type, received, total, failed }) {
    if (type !== 'image') return
    if (!this._pending) {
      this._pending = el('div', 'data-frame-pending')
      this._pending.setAttribute('role', 'status')
      this.pictures.prepend(this._pending)
      this._sync()
    }
    if (failed) {
      this._pending.classList.add('failed')
      this._pending.textContent = t('data.pictureFailed')
      const p = this._pending
      this._pending = null
      setTimeout(() => p.remove(), 4000)
    } else {
      this._pending.textContent = t('data.pictureComing', { pct: Math.floor((100 * received) / total) })
    }
  }

  clear() {
    for (const c of this._charts.values()) c.card.remove()
    this._charts.clear()
    this._frames = []
    this.pictures.replaceChildren()
    this.messages.replaceChildren()
    this._pending = null
    this._sync()
  }

  // ---------------------------------------------------------------- charts

  _addChart({ name, series, points }) {
    let c = this._charts.get(name)
    if (!c) {
      c = this._newChart(name)
      this._charts.set(name, c)
    }
    if (!points.length) return
    const key = series || name
    let s = c.series.get(key)
    // The device's clock went back: it restarted (a new run). Start the chart over.
    if (s && points[0][1] < s.lastMs) {
      for (const other of c.series.values()) other.points.length = 0
      c.firstMs = null
    }
    if (!s) {
      s = { name: key, color: COLORS[c.series.size % COLORS.length], points: [], lastMs: -Infinity }
      c.series.set(key, s)
    }
    for (const p of points) s.points.push(p)
    if (s.points.length > MAX_POINTS) s.points.splice(0, s.points.length - MAX_POINTS)
    s.lastMs = points[points.length - 1][1]
    if (c.firstMs == null || points[0][1] < c.firstMs) c.firstMs = points[0][1]
    this._dirty.add(c)
    this._schedule()
  }

  _newChart(name) {
    const card = el('section', 'data-card data-chart')
    const head = el('div', 'data-card-head')
    const title = el('h3', 'data-card-title', name)
    const legend = el('div', 'data-legend')
    const whole = el('button', 'icon-btn data-chart-whole')
    whole.type = 'button'
    const csv = el('button', 'icon-btn', '⬇')
    csv.type = 'button'
    csv.title = t('data.saveCsv')
    csv.setAttribute('aria-label', t('data.saveCsv'))
    head.append(title, el('span', 'data-card-spacer'), whole, csv)
    const canvas = el('canvas', 'data-chart-canvas')
    canvas.setAttribute('role', 'img')
    card.append(head, legend, canvas)
    this.charts.append(card)
    const c = { name, card, legend, canvas, whole, series: new Map(), firstMs: null, wholeRun: false }
    const label = () => {
      whole.textContent = c.wholeRun ? '⏵' : '⏸'
      const s = t(c.wholeRun ? 'data.chartLive' : 'data.chartWhole')
      whole.title = s
      whole.setAttribute('aria-label', s)
      whole.setAttribute('aria-pressed', String(c.wholeRun))
    }
    label()
    whole.addEventListener('click', () => { c.wholeRun = !c.wholeRun; label(); this._dirty.add(c); this._schedule() })
    csv.addEventListener('click', () => this._saveCsv(c))
    return c
  }

  _schedule() {
    if (this._raf) return
    this._raf = requestAnimationFrame(() => {
      this._raf = 0
      for (const c of this._dirty) this._drawChart(c)
      this._dirty.clear()
    })
  }

  _drawChart(c) {
    const { canvas } = c
    const w = canvas.clientWidth
    const h = canvas.clientHeight
    if (!w || !h) return
    const dpr = window.devicePixelRatio || 1
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
    }
    const g = canvas.getContext('2d')
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    g.clearRect(0, 0, w, h)

    // The time span: the last five seconds, or the whole run.
    let maxMs = -Infinity
    for (const s of c.series.values()) if (s.points.length) maxMs = Math.max(maxMs, s.points[s.points.length - 1][1])
    if (maxMs === -Infinity) return
    const first = c.firstMs ?? maxMs
    let t0, t1
    if (c.wholeRun) { t0 = first; t1 = Math.max(maxMs, first + 1000) }
    else { t1 = Math.max(maxMs, first + WINDOW_MS); t0 = t1 - WINDOW_MS }

    // The values in it, for the scale.
    let lo = Infinity, hi = -Infinity
    for (const s of c.series.values()) {
      for (let i = firstIndexAt(s.points, t0); i < s.points.length; i++) {
        const v = s.points[i][0]
        if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v }
      }
    }
    if (lo === Infinity) { lo = 0; hi = 1 }
    if (lo === hi) { lo -= 1; hi += 1 }
    const ticks = niceTicks(lo, hi, Math.max(2, Math.floor(h / 40)))
    lo = Math.min(lo, ticks[0]); hi = Math.max(hi, ticks[ticks.length - 1])

    const style = getComputedStyle(this.host)
    const ink = style.getPropertyValue('--ink-soft').trim() || '#66686b'
    const grid = style.getPropertyValue('--line').trim() || '#ece9e1'
    g.font = '11px ' + (style.getPropertyValue('--font-body').trim() || 'sans-serif')
    const labels = ticks.map(fmt)
    const left = Math.ceil(Math.max(...labels.map((s) => g.measureText(s).width))) + 10
    const right = 8, top = 6, bottom = 20
    const pw = Math.max(1, w - left - right), ph = Math.max(1, h - top - bottom)
    const x = (ms) => left + ((ms - t0) / (t1 - t0)) * pw
    const y = (v) => top + (1 - (v - lo) / (hi - lo)) * ph

    // Grid and labels: values at the left, seconds since the first point below.
    g.strokeStyle = grid
    g.fillStyle = ink
    g.lineWidth = 1
    g.textAlign = 'right'
    g.textBaseline = 'middle'
    ticks.forEach((v, i) => {
      const yy = Math.round(y(v)) + 0.5
      g.beginPath(); g.moveTo(left, yy); g.lineTo(w - right, yy); g.stroke()
      g.fillText(labels[i], left - 5, yy)
    })
    g.textAlign = 'center'
    g.textBaseline = 'top'
    const step = niceStep((t1 - t0) / Math.max(2, Math.floor(pw / 70)))
    for (let ms = Math.ceil((t0 - first) / step) * step + first; ms <= t1; ms += step) {
      const xx = Math.round(x(ms)) + 0.5
      g.beginPath(); g.moveTo(xx, top); g.lineTo(xx, top + ph); g.stroke()
      g.fillText(`${fmt((ms - first) / 1000)} s`, xx, top + ph + 4)
    }

    // The lines.
    g.save()
    g.beginPath(); g.rect(left, top - 2, pw, ph + 4); g.clip()
    g.lineWidth = 2
    g.lineJoin = 'round'
    for (const s of c.series.values()) {
      g.strokeStyle = s.color
      g.fillStyle = s.color
      g.beginPath()
      let started = false, n = 0
      for (let i = Math.max(0, firstIndexAt(s.points, t0) - 1); i < s.points.length; i++) {
        const [v, ms] = s.points[i]
        if (!Number.isFinite(v)) { started = false; continue }
        if (started) g.lineTo(x(ms), y(v))
        else { g.moveTo(x(ms), y(v)); started = true }
        n++
      }
      g.stroke()
      // A lone point would be invisible as a line.
      if (n === 1) { const [v, ms] = s.points[s.points.length - 1]; g.beginPath(); g.arc(x(ms), y(v), 3, 0, Math.PI * 2); g.fill() }
    }
    g.restore()

    // The legend: each series with its latest value.
    const latest = []
    c.legend.replaceChildren(...[...c.series.values()].map((s) => {
      const item = el('span', 'data-legend-item')
      const sw = el('span', 'data-swatch')
      sw.style.background = s.color
      const v = s.points.length ? fmt(s.points[s.points.length - 1][0]) : ''
      latest.push(`${s.name} ${v}`)
      item.append(sw, el('span', 'data-legend-name', s.name), el('b', 'data-legend-value', v))
      return item
    }))
    c.canvas.setAttribute('aria-label', t('data.chartLabel', { name: c.name, latest: latest.join(', ') }))
  }

  _saveCsv(c) {
    const rows = ['series,time_ms,value']
    for (const s of c.series.values()) for (const [v, ms] of s.points) rows.push(`${csvCell(s.name)},${ms},${v}`)
    download(new Blob([rows.join('\n') + '\n'], { type: 'text/csv' }), `${c.name || 'chart'}.csv`)
  }

  // -------------------------------------------------------------- pictures

  _addImage({ width, height, bpp, pixels }) {
    this._pending?.remove()
    this._pending = null
    if (bpp !== 16 || !width || !height) {
      this._addMessage(t('data.pictureUnsupported', { bpp }))
      return
    }
    const canvas = el('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d').putImageData(new ImageData(rgb565ToRgba(pixels, width, height), width, height), 0, 0)
    this._frames.push({ canvas, width, height })
    if (this._frames.length > MAX_FRAMES) this._frames.shift()
    this._showFrame(this._frames.length - 1)
  }

  _showFrame(index) {
    const f = this._frames[index]
    if (!f) return
    const card = el('section', 'data-card data-picture')
    const head = el('div', 'data-card-head')
    head.append(el('h3', 'data-card-title', t('data.pictureTitle', { width: f.width, height: f.height })), el('span', 'data-card-spacer'))
    const save = el('button', 'icon-btn', '⬇')
    save.type = 'button'
    save.title = t('data.savePicture')
    save.setAttribute('aria-label', t('data.savePicture'))
    save.addEventListener('click', () => f.canvas.toBlob((b) => b && download(b, `picture-${index + 1}.png`)))
    const big = el('button', 'icon-btn', '⛶')
    big.type = 'button'
    big.title = t('data.enlarge')
    big.setAttribute('aria-label', t('data.enlarge'))
    head.append(big, save)
    const view = el('canvas', 'data-frame')
    view.width = f.width
    view.height = f.height
    view.getContext('2d').drawImage(f.canvas, 0, 0)
    view.setAttribute('role', 'img')
    view.setAttribute('aria-label', t('data.pictureTitle', { width: f.width, height: f.height }))
    const enlarge = () => card.classList.toggle('enlarged')
    big.addEventListener('click', enlarge)
    view.addEventListener('click', enlarge)

    const strip = el('div', 'data-strip')
    this._frames.forEach((fr, i) => {
      const b = el('button', 'data-thumb' + (i === index ? ' current' : ''))
      b.type = 'button'
      b.setAttribute('aria-label', t('data.pictureN', { n: i + 1 }))
      const th = el('canvas')
      th.width = fr.width
      th.height = fr.height
      th.getContext('2d').drawImage(fr.canvas, 0, 0)
      b.append(th)
      b.addEventListener('click', () => this._showFrame(i))
      strip.append(b)
    })
    card.append(head, view)
    if (this._frames.length > 1) card.append(strip)
    const pending = this._pending
    this.pictures.replaceChildren(...(pending ? [pending] : []), card)
    strip.lastChild?.scrollIntoView?.({ block: 'nearest', inline: 'end' })
  }

  // -------------------------------------------------------------- messages

  _addMessage(text) {
    const li = el('li', 'data-message', text)
    this.messages.append(li)
    while (this.messages.childElementCount > MAX_MESSAGES) this.messages.firstChild.remove()
    li.scrollIntoView?.({ block: 'nearest' })
  }

  _sync() {
    const any = this.hasData || !!this._pending
    this.empty.hidden = any
    this.charts.hidden = this._charts.size === 0
    this.pictures.hidden = this._frames.length === 0 && !this._pending
    this.messages.hidden = this.messages.childElementCount === 0
  }
}

// The first index whose time is at or after ms (points are in time order).
function firstIndexAt(points, ms) {
  let a = 0, b = points.length
  while (a < b) {
    const m = (a + b) >> 1
    if (points[m][1] < ms) a = m + 1
    else b = m
  }
  return a
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const f = raw / p
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p
}

/** Round tick values covering lo..hi, about `count` of them. */
export function niceTicks(lo, hi, count = 5) {
  const step = niceStep((hi - lo) / count)
  const out = []
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.5; v += step) out.push(Number(v.toFixed(10)))
  if (out[out.length - 1] < hi) out.push(Number((out[out.length - 1] + step).toFixed(10)))
  return out
}

function fmt(v) {
  if (!Number.isFinite(v)) return String(v)
  const a = Math.abs(v)
  if (a !== 0 && (a >= 1e6 || a < 1e-3)) return v.toExponential(2)
  return String(Number(v.toFixed(a >= 100 ? 1 : 3)))
}

function csvCell(s) {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function download(blob, name) {
  const a = el('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
