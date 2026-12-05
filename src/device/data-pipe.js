/**
 * The embedded data pipe: records a Firia Labs board writes into its console
 * output, between the program's own text, for the data panel to show (camera
 * frames, live charts, messages). CodeAIR's firmware sends them from
 * `codeair.pipe` (its frozen `embedded_data.py`); the simulated boards send
 * them the same way.
 *
 * One record on the wire, with no byte stuffing:
 *
 *   C0 DE CA FE    magic (0xC0 never occurs in UTF-8, so text cannot fake it)
 *   u32 BE         length of what follows: the descriptor and the payload
 *   16 bytes       descriptor, starting with the record's type name in ASCII
 *   ...            payload
 *
 *   text    "text", zero padded            UTF-8 text
 *   image   "image", bpp u8 (16),          width x height RGB565 pixels,
 *           width u16 BE, height u16 BE    high byte first, rows top to bottom
 *   chart   "chart", type u8 (0 line,      series name, UTF-8, zero terminated
 *           1 any other), name (10 bytes)  (just the zero for the default
 *                                          series), then 8-byte points:
 *                                          value f32 BE, time ms u32 BE
 *
 * A length whose top byte is 0x01 (C0DECAFE 01000000) is a ping: the host
 * answers "OK\r". While a record arrives the host sends one ACK (0x06) per
 * 1024 bytes of it; the firmware waits for those on writes over 2 KiB.
 *
 * This module holds the format both ways: decodeRecord() for the console
 * filter, which finds the records in the stream, and the encoders, which
 * give the exact bytes a board would send (for the simulator and the tests).
 */

export const MAGIC = Object.freeze([0xc0, 0xde, 0xca, 0xfe])
export const DESCRIPTOR_LEN = 16
export const ACK = 0x06
export const ACK_EVERY = 1024
export const PING_REPLY = 'OK\r'

/** True for a record length that is really a ping. */
export const isPing = (len) => len >>> 24 === 0x01

const utf8 = new TextEncoder()
const fromUtf8 = (bytes) => new TextDecoder().decode(bytes)

/**
 * A record's descriptor and payload (what follows the length) as an object:
 *   { type: 'text', text }
 *   { type: 'image', bpp, width, height, pixels }        pixels: RGB565, high byte first
 *   { type: 'chart', name, kind, series, points }       points: [[value, ms], ...]; kind 'line' or 'other'
 *   { type: 'unknown', name }
 * @param {Uint8Array} body
 */
export function decodeRecord(body) {
  const d = body.subarray(0, DESCRIPTOR_LEN)
  const payload = body.subarray(DESCRIPTOR_LEN)
  const name = typeName(d)

  if (name === 'text') return { type: 'text', text: fromUtf8(payload) }

  if (name === 'image') {
    const width = (d[6] << 8) | d[7]
    const height = (d[8] << 8) | d[9]
    return { type: 'image', bpp: d[5], width, height, pixels: payload }
  }

  if (name === 'chart') {
    let end = 10
    while (end > 0 && d[6 + end - 1] === 0) end--
    const chartName = fromUtf8(d.subarray(6, 6 + end))
    let z = 0
    while (z < payload.length && payload[z] !== 0) z++
    const series = fromUtf8(payload.subarray(0, z))
    const points = []
    const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength)
    for (let i = z + 1; i + 8 <= payload.length; i += 8) {
      points.push([view.getFloat32(i, false), view.getUint32(i + 4, false)])
    }
    return { type: 'chart', name: chartName, kind: d[5] === 0 ? 'line' : 'other', series, points }
  }

  return { type: 'unknown', name }
}

/** The type a descriptor names: its leading ASCII letters. */
export function typeName(descriptor) {
  let s = ''
  for (const b of descriptor) {
    if (!((b >= 0x61 && b <= 0x7a) || (b >= 0x41 && b <= 0x5a))) break
    s += String.fromCharCode(b)
  }
  // "chart" and "image" are followed straight by their binary fields.
  for (const known of ['chart', 'image']) if (s.startsWith(known)) return known
  return s
}

/** RGB565 pixels (high byte first) as RGBA, for an ImageData. */
export function rgb565ToRgba(pixels, width, height) {
  const n = width * height
  const out = new Uint8ClampedArray(n * 4)
  for (let i = 0, j = 0; i < n && j + 1 < pixels.length; i++, j += 2) {
    const v = (pixels[j] << 8) | pixels[j + 1]
    const r = (v >> 11) & 0x1f
    const g = (v >> 5) & 0x3f
    const b = v & 0x1f
    out[i * 4] = (r << 3) | (r >> 2)
    out[i * 4 + 1] = (g << 2) | (g >> 4)
    out[i * 4 + 2] = (b << 3) | (b >> 2)
    out[i * 4 + 3] = 255
  }
  return out
}

// ------------------------------------------------------------------ encoders

function frame(descriptor, payload) {
  const out = new Uint8Array(8 + DESCRIPTOR_LEN + payload.length)
  out.set(MAGIC, 0)
  new DataView(out.buffer).setUint32(4, DESCRIPTOR_LEN + payload.length, false)
  out.set(descriptor.subarray(0, DESCRIPTOR_LEN), 8)
  out.set(payload, 8 + DESCRIPTOR_LEN)
  return out
}

function descriptor(name) {
  const d = new Uint8Array(DESCRIPTOR_LEN)
  d.set(utf8.encode(name))
  return d
}

/** The device's ping (it expects "OK\r" back). */
export function encodePing() {
  return Uint8Array.from([...MAGIC, 0x01, 0, 0, 0])
}

/** pipe.text(text) */
export function encodeText(text) {
  return frame(descriptor('text'), utf8.encode(String(text)))
}

/**
 * pipe.image(bitmap) for a 16-bit bitmap.
 * @param {Uint8Array} rgb565 width x height pixels, high byte first
 */
export function encodeImage(width, height, rgb565) {
  if (rgb565.length !== width * height * 2) throw new Error(`image needs ${width * height * 2} bytes, got ${rgb565.length}`)
  const d = descriptor('image')
  const v = new DataView(d.buffer)
  v.setUint8(5, 16)
  v.setUint16(6, width, false)
  v.setUint16(8, height, false)
  return frame(d, rgb565)
}

/**
 * pipe.chart(name, value, series, chart_type).
 * @param {string} name the chart (its first 10 bytes are sent)
 * @param {number|Array<[number, number]>} value one value, or [value, ms] points
 * @param {{series?: string, type?: string, ms?: number}} [opts] ms: the time of a single value
 */
export function encodeChart(name, value, { series = '', type = 'line', ms } = {}) {
  const d = descriptor('chart')
  d[5] = type === 'line' ? 0 : 1
  d.set(utf8.encode(String(name)).subarray(0, 10), 6)
  const points = typeof value === 'number' ? [[value, ms ?? Date.now()]] : value
  const s = utf8.encode(series)
  const payload = new Uint8Array(s.length + 1 + points.length * 8)
  payload.set(s)
  const view = new DataView(payload.buffer)
  points.forEach(([v, t], i) => {
    view.setFloat32(s.length + 1 + i * 8, v, false)
    view.setUint32(s.length + 1 + i * 8 + 4, t >>> 0, false)
  })
  return frame(d, payload)
}
