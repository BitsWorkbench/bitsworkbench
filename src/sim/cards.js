// Cards: flat rectangles a student puts in the room, lying on the floor,
// standing up or held in the air, as CodeAIR's ranger card is (world/codeair.js
// cardHit, view/handles.js). A card's face is a color, and may carry a
// picture (a file or a paste, or a preset such as the helipad) and words.
// The view draws its face, and the world reads the same drawing for the line
// sensors where it lies on the floor: both draw it here, so what CodeBot sees
// is what the student sees.

// The fonts a card's words can be in: the browser's own families, there
// in a worker too.
export const CARD_FONTS = ['sans-serif', 'serif', 'monospace', 'cursive']

// Pictures every card can carry without a file, by name ('preset:<name>'):
// drawn here, or (PICTURE_PRESETS) a picture from sim-assets/props/.
export const CARD_PRESETS = ['helipad', 'cody', 'target', 'arrow', 'checker']

// The presets that are pictures: the cards CodeAIR's camera model was taught
// to find, as printed (sim/assets/cards/), each with its size as printed (m)
// and, cut out round, `round`. Until its picture has loaded a card draws the
// same preset by hand, where there is one (the helipad), or its color.
export const PICTURE_PRESETS = {
  helipad: { file: 'card-helipad.png', size: [0.2036, 0.2036], round: true },
  cody: { file: 'card-cody.png', size: [0.1277, 0.1029] },
}

/** The preset a card carries (its name), or null. */
export function cardPreset(card) {
  return /^preset:(\w+)$/.exec(card?.image ?? '')?.[1] ?? null
}

/** Whether a card is cut out round (its preset's shape): an ellipse filling its size. */
export function cardRound(card) {
  return !!PICTURE_PRESETS[cardPreset(card)]?.round
}

// A picture from a file, as a card keeps it: a data URL no longer than this
// (it is saved with the environment, in the browser and in its file).
export const MAX_IMAGE = 300 * 1024
// and no wider or taller than this, in pixels, once shrunk to fit
export const IMAGE_PX = 512

// A card's face drawn this many pixels on its longer side.
const FACE_PX = 512

// Reflectance from 0 to 1 of a color '#rrggbb', as the line sensors take it:
// its three channels averaged, as stored (as the rooms' floors are read,
// sim/tools/build-env.mjs).
export function reflectanceOf(color, fallback = 0.6) {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color ?? '')
  if (!m) return fallback
  return (parseInt(m[1], 16) + parseInt(m[2], 16) + parseInt(m[3], 16)) / (3 * 255)
}

/** A card's face's size in pixels, for its size in metres [w, h]. */
export function facePixels([w, h]) {
  const k = FACE_PX / Math.max(w, h)
  return [Math.max(8, Math.round(w * k)), Math.max(8, Math.round(h * k))]
}

/**
 * Draw a card's face on a 2D context (a page's canvas or a worker's
 * OffscreenCanvas), W x H pixels: its color, its picture over it (filling
 * the card, cropped to its shape), and its words over both, as large as fit,
 * on their own band of color if the card has one. `image` is the card's
 * picture, decoded (an ImageBitmap or an image): its file's, or its picture
 * preset's; or null. A round card leaves its corners clear.
 */
export function drawCard(g, W, H, card, image = null) {
  const round = cardRound(card)
  g.save()
  if (round) {
    g.clearRect(0, 0, W, H)
    g.beginPath()
    g.ellipse(W / 2, H / 2, W / 2, H / 2, 0, 0, 2 * Math.PI)
    g.clip()
  }
  g.fillStyle = card.color ?? '#f4f1ea'
  g.fillRect(0, 0, W, H)
  const preset = cardPreset(card)
  if (preset && !(PICTURE_PRESETS[preset] && image)) drawPreset(g, W, H, preset)
  else if (image) {
    const s = Math.max(W / image.width, H / image.height)
    const w = image.width * s, h = image.height * s
    g.drawImage(image, (W - w) / 2, (H - h) / 2, w, h)
  }
  drawWords(g, W, H, card)
  g.restore()
}

// A card's words, over its face, as large as fit.
function drawWords(g, W, H, card) {
  const text = (card.text ?? '').trim()
  if (!text) return
  const lines = text.split('\n').slice(0, 4)
  const font = CARD_FONTS.includes(card.font) ? card.font : 'sans-serif'
  // as large as the widest line fits, and the lines fit tall
  let size = H / (lines.length * 1.25)
  g.font = `bold ${size}px ${font}`
  const widest = Math.max(...lines.map((l) => g.measureText(l).width), 1)
  size = Math.min(size, (size * W * 0.9) / widest)
  g.font = `bold ${size}px ${font}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  const top = H / 2 - ((lines.length - 1) * size * 1.2) / 2
  if (card.textBg) {
    g.fillStyle = card.textBg
    g.fillRect(0, top - size * 0.7, W, (lines.length - 1) * size * 1.2 + size * 1.4)
  }
  g.fillStyle = card.textColor ?? '#111111'
  lines.forEach((l, i) => g.fillText(l, W / 2, top + i * size * 1.2))
}

// The presets, each filling the card.
function drawPreset(g, W, H, name) {
  const r = Math.min(W, H) / 2, cx = W / 2, cy = H / 2
  const disc = (rad, color) => { g.fillStyle = color; g.beginPath(); g.arc(cx, cy, rad, 0, 2 * Math.PI); g.fill() }
  if (name === 'helipad') {
    // a dark pad, a white ring and an H
    g.fillStyle = '#3a3d42'
    g.fillRect(0, 0, W, H)
    g.strokeStyle = '#f4f4f0'
    g.lineWidth = r * 0.06
    g.beginPath(); g.arc(cx, cy, r * 0.87, 0, 2 * Math.PI); g.stroke()
    g.lineWidth = r * 0.09
    const h = r * 0.42, w = r * 0.28
    g.beginPath()
    g.moveTo(cx - w, cy - h); g.lineTo(cx - w, cy + h)
    g.moveTo(cx + w, cy - h); g.lineTo(cx + w, cy + h)
    g.moveTo(cx - w, cy); g.lineTo(cx + w, cy)
    g.stroke()
  } else if (name === 'target') {
    // rings, red and white, as an archery target
    for (let i = 5; i > 0; i--) disc((r * i) / 5, i % 2 ? '#d33b2c' : '#f4f4f0')
  } else if (name === 'arrow') {
    // a black arrow pointing along the card's width
    g.fillStyle = '#111111'
    g.beginPath()
    g.moveTo(W * 0.1, cy - H * 0.12); g.lineTo(W * 0.6, cy - H * 0.12); g.lineTo(W * 0.6, cy - H * 0.3)
    g.lineTo(W * 0.92, cy); g.lineTo(W * 0.6, cy + H * 0.3); g.lineTo(W * 0.6, cy + H * 0.12); g.lineTo(W * 0.1, cy + H * 0.12)
    g.closePath(); g.fill()
  } else if (name === 'checker') {
    // a checkerboard, eight squares along the longer side
    const s = Math.max(W, H) / 8
    g.fillStyle = '#111111'
    for (let y = 0; y * s < H; y++) for (let x = 0; x * s < W; x++) if ((x + y) % 2) g.fillRect(x * s, y * s, s, s)
  }
}

/**
 * A card in the room, as rays meet it: its middle (x, y, z) and its axes,
 * u along its width, v along its height and n out of its face, from its
 * yaw and its tilt (0 lying face up, a quarter turn standing, its top up).
 */
export function cardFrame({ x, y, z, yaw, tilt, w, h, round = false }) {
  const c = Math.cos(yaw), s = Math.sin(yaw), ct = Math.cos(tilt), st = Math.sin(tilt)
  const u = [c, s, 0]
  const v = [-s * ct, c * ct, st]
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
  return { x, y, z, u, v, n, w, h, round }
}

/** Where a ray (origin o, unit direction d) meets a card (cardFrame), or Infinity. Either face. */
export function rayCard(c, o, d) {
  const { u, v, n } = c
  const dn = d[0] * n[0] + d[1] * n[1] + d[2] * n[2]
  if (Math.abs(dn) < 1e-9) return Infinity
  const w = [c.x - o[0], c.y - o[1], c.z - o[2]]
  const t = (w[0] * n[0] + w[1] * n[1] + w[2] * n[2]) / dn
  if (t < 0) return Infinity
  const hit = [o[0] + d[0] * t - c.x, o[1] + d[1] * t - c.y, o[2] + d[2] * t - c.z]
  const along = (a) => hit[0] * a[0] + hit[1] * a[1] + hit[2] * a[2]
  const a = along(u) / (c.w / 2), b = along(v) / (c.h / 2)
  const inside = c.round ? a * a + b * b <= 1 : Math.abs(a) <= 1 && Math.abs(b) <= 1
  return inside ? t : Infinity
}

/**
 * A picture file made fit to keep on a card: shrunk to IMAGE_PX at most,
 * as a JPEG (a PNG if it has see-through parts), within MAX_IMAGE. Resolves
 * to a data URL, or null if it is not a picture or will not fit.
 */
export async function imageForCard(blob) {
  if (!blob || !/^image\//.test(blob.type)) return null
  const bmp = await createImageBitmap(blob)
  const k = Math.min(1, IMAGE_PX / Math.max(bmp.width, bmp.height))
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(bmp.width * k))
  c.height = Math.max(1, Math.round(bmp.height * k))
  const g = c.getContext('2d')
  g.drawImage(bmp, 0, 0, c.width, c.height)
  const alpha = blob.type === 'image/png' && g.getImageData(0, 0, c.width, c.height).data.some((v, i) => i % 4 === 3 && v < 250)
  for (const q of [0.85, 0.7, 0.5]) {
    const url = alpha ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', q)
    if (url.length <= MAX_IMAGE) return url
    if (alpha) break
  }
  return null
}
