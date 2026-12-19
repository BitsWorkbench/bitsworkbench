// TensorFlow Lite models for the simulated CodeAIR's tflite_detect: a model
// file read, and run on a camera frame as the drone runs it. The drone's
// firmware (codeair_tflite.cpp) runs TensorFlow Lite Micro; this runs the
// same 8-bit integer arithmetic, kernel for kernel after TFLite's reference
// kernels and gemmlowp's fixed point (Apache 2.0: THIRD_PARTY_NOTICES.md), so
// a frame gives the drone's scores (its ESP32-S3 kernels may round a last
// bit differently now and then). It runs 8-bit (INT8) models built of
// convolutions, depthwise convolutions, add, pad, reshape and softmax, as
// FOMO detectors such as Fly with Code's are; the drone runs many more
// layers (pooling, fully connected and others) and float models, which the
// simulator refuses as it loads them, naming the layer.

// Builtin operator codes (TFLite schema BuiltinOperator): the ones run here
// (KERNELS), and others common in image models, named when refused.
const OP = { ADD: 0, AVERAGE_POOL_2D: 1, CONV_2D: 3, DEPTHWISE_CONV_2D: 4, FULLY_CONNECTED: 9, LOGISTIC: 14, MAX_POOL_2D: 17, RESHAPE: 22, SOFTMAX: 25, PAD: 34, QUANTIZE: 114 }
const OP_NAME = Object.fromEntries(Object.entries(OP).map(([k, v]) => [v, k]))
// Tensor types (TFLite schema TensorType).
const INT32 = 2, INT8 = 9
// Fused activations (ActivationFunctionType).
const RELU = 1, RELU_N1_TO_1 = 2, RELU6 = 3
const SCHEMA_VERSION = 3

/** A model the drone would refuse: `kind` is the Python error, MemoryError or ValueError. */
export class ModelError extends Error {
  constructor(kind, message) {
    super(message)
    this.kind = kind
  }
}

// ---------------------------------------------------------------------------
// The file: a FlatBuffer in TFLite's schema, read only as far as running
// a model needs.

class Table {
  constructor(view, pos) {
    this.v = view
    this.pos = pos
    this.vt = pos - view.getInt32(pos, true)
    this.vtLen = view.getUint16(this.vt, true)
  }
  off(field) {
    const o = 4 + 2 * field
    return o < this.vtLen ? this.v.getUint16(this.vt + o, true) : 0
  }
  int(field, size, dflt = 0) {
    const o = this.off(field)
    if (!o) return dflt
    const p = this.pos + o
    return size === 1 ? this.v.getInt8(p) : size === 2 ? this.v.getInt16(p, true) : this.v.getInt32(p, true)
  }
  uint(field, size, dflt = 0) {
    const o = this.off(field)
    if (!o) return dflt
    const p = this.pos + o
    return size === 1 ? this.v.getUint8(p) : size === 2 ? this.v.getUint16(p, true) : this.v.getUint32(p, true)
  }
  float(field, dflt = 0) {
    const o = this.off(field)
    return o ? this.v.getFloat32(this.pos + o, true) : dflt
  }
  ref(field) {
    const o = this.off(field)
    if (!o) return 0
    const p = this.pos + o
    return p + this.v.getUint32(p, true)
  }
  table(field) {
    const p = this.ref(field)
    return p ? new Table(this.v, p) : null
  }
  // a vector: [start, length]
  vec(field) {
    const p = this.ref(field)
    return p ? [p + 4, this.v.getUint32(p, true)] : [0, 0]
  }
  tables(field) {
    const [s, n] = this.vec(field)
    const out = []
    for (let i = 0; i < n; i++) out.push(new Table(this.v, s + 4 * i + this.v.getUint32(s + 4 * i, true)))
    return out
  }
  ints(field) {
    const [s, n] = this.vec(field)
    return Array.from({ length: n }, (_, i) => this.v.getInt32(s + 4 * i, true))
  }
  floats(field) {
    const [s, n] = this.vec(field)
    return Array.from({ length: n }, (_, i) => this.v.getFloat32(s + 4 * i, true))
  }
  longs(field) {
    const [s, n] = this.vec(field)
    return Array.from({ length: n }, (_, i) => Number(this.v.getBigInt64(s + 8 * i, true)))
  }
  bytes(field) {
    const [s, n] = this.vec(field)
    return new Uint8Array(this.v.buffer, this.v.byteOffset + s, n)
  }
}

function readModel(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  if (u8.length < 8) throw new ModelError('ValueError', 'not a TensorFlow Lite model')
  const view = new DataView(u8.buffer, u8.byteOffset, u8.byteLength)
  let model
  try {
    model = new Table(view, view.getUint32(0, true))
    if (model.uint(0, 4) !== SCHEMA_VERSION) throw new ModelError('ValueError', 'TFLite schema version mismatch')
    const codes = model.tables(1).map((c) => Math.max(c.int(0, 1), c.int(3, 4)))
    const buffers = model.tables(4).map((b) => {
      const off = b.off(1) ? Number(view.getBigUint64(b.pos + b.off(1), true)) : 0
      if (off > 1) {
        const size = Number(view.getBigUint64(b.pos + b.off(2), true))
        return u8.subarray(off, off + size)
      }
      return b.bytes(0)
    })
    const graphs = model.tables(2)
    if (graphs.length < 1) throw new ModelError('ValueError', 'the model has no graph')
    const g = graphs[0]
    const tensors = g.tables(0).map((t) => {
      const q = t.table(4)
      return {
        shape: t.ints(0),
        type: t.int(1, 1),
        data: buffers[t.uint(2, 4)] ?? new Uint8Array(0),
        name: t.ref(3) ? new TextDecoder().decode(t.bytes(3)) : '',
        scale: q ? q.floats(2) : [],
        zeroPoint: q ? q.longs(3) : [],
      }
    })
    const ops = g.tables(3).map((o) => ({ code: codes[o.uint(0, 4)], inputs: o.ints(1), outputs: o.ints(2), options: o.table(4) }))
    return { tensors, ops, inputs: g.ints(1), outputs: g.ints(2) }
  } catch (e) {
    if (e instanceof ModelError) throw e
    throw new ModelError('ValueError', 'not a TensorFlow Lite model')
  }
}

// ---------------------------------------------------------------------------
// Fixed-point arithmetic, as TFLite's (and gemmlowp's) integer kernels do it.

const I32_MIN = -2147483648, I32_MAX = 2147483647
const P31 = 2147483648

// round half away from zero (std::round)
const roundAway = (x) => (x < 0 ? -Math.round(-x) : Math.round(x))

// (a * b * 2) >> 32 with rounding to nearest, ties away from zero:
// SaturatingRoundingDoublingHighMul, exactly, without 64-bit integers.
export function srdhm(a, b) {
  if (a === I32_MIN && b === I32_MIN) return I32_MAX
  const al = a & 0xffff, ah = (a - al) / 65536
  const hi = ah * b, lo = al * b            // a * b = hi * 2^16 + lo, each exact
  const positive = a === 0 || b === 0 || (a > 0) === (b > 0)
  const nudge = positive ? 1 << 30 : 1 - (1 << 30)
  const q1 = Math.floor(hi / 32768), r1 = hi - q1 * 32768
  const t = r1 * 65536 + lo + nudge         // total = q1 * 2^31 + t
  const q2 = Math.floor(t / P31), rem = t - q2 * P31
  let f = q1 + q2                           // floor(total / 2^31)
  if (f < 0 && rem !== 0) f += 1            // C's division truncates toward zero
  return f
}

export function roundingDivideByPOT(x, e) {
  if (e <= 0) return x
  const mask = e >= 31 ? 0x7fffffff : (1 << e) - 1
  const remainder = x & mask
  const threshold = (mask >> 1) + (x < 0 ? 1 : 0)
  return (x >> e) + (remainder > threshold ? 1 : 0)
}

export function multiplyByQuantizedMultiplier(x, mult, shift) {
  const left = shift > 0 ? shift : 0
  return roundingDivideByPOT(srdhm(Math.imul(x, 1 << left), mult), shift > 0 ? 0 : -shift)
}

// gemmlowp's SaturatingRoundingMultiplyByPOT
function satMulPOT(x, e) {
  if (e <= 0) return roundingDivideByPOT(x, -e)
  const threshold = (1 << (31 - e)) - 1
  if (x > threshold) return I32_MAX
  if (x < -threshold) return I32_MIN
  return x << e
}

/** A real multiplier as a 31-bit fraction and a power of two: [multiplier, shift]. */
export function quantizeMultiplier(m) {
  if (m === 0) return [0, 0]
  let shift = Math.ceil(Math.log2(Math.abs(m))) | 0
  while (Math.abs(m) / 2 ** shift >= 1) shift++
  while (Math.abs(m) / 2 ** shift < 0.5) shift--
  let q = roundAway((m / 2 ** shift) * P31)
  if (q === P31) {
    q /= 2
    shift++
  }
  if (shift < -31) return [0, 0]
  return [q, shift]
}

// The activation's limits in an output's quantized values.
function activationRange(act, scale, zp) {
  const quant = (f) => zp + roundAway(Math.fround(f / scale))
  let lo = -128, hi = 127
  if (act === RELU) lo = Math.max(lo, quant(0))
  else if (act === RELU6) {
    lo = Math.max(lo, quant(0))
    hi = Math.min(hi, quant(6))
  } else if (act === RELU_N1_TO_1) {
    lo = Math.max(lo, quant(-1))
    hi = Math.min(hi, quant(1))
  } else if (act !== 0) throw new ModelError('MemoryError', 'the model uses an activation the simulator does not run')
  return [lo, hi]
}

// gemmlowp's exp for x <= 0, x a Q5.26, as a Q0.31
const ONE_Q0 = I32_MAX
function expOnInterval(a) {
  const x = (a + (1 << 28)) | 0
  const x2 = srdhm(x, x), x3 = srdhm(x2, x), x4 = srdhm(x2, x2)
  const x4over4 = satMulPOT(x4, -2)
  const poly = satMulPOT((srdhm((x4over4 + x3) | 0, 715827883) + x2) | 0, -1)
  const c = 1895147668
  return (c + srdhm(c, (x + poly) | 0)) | 0
}
const EXP_BARREL = [[-2, 1672461947], [-1, 1302514674], [0, 790015084], [1, 290630308], [2, 39332535], [3, 720401], [4, 242]]
function expOnNegative(a) {
  const quarter = 1 << 24
  const aModQuarterMinusQuarter = ((a & (quarter - 1)) - quarter) | 0
  let result = expOnInterval(satMulPOT(aModQuarterMinusQuarter, 5))
  const remainder = (aModQuarterMinusQuarter - a) | 0
  for (const [e, m] of EXP_BARREL) if (remainder & (1 << (26 + e))) result = srdhm(result, m)
  return a === 0 ? ONE_Q0 : result
}
// 1 / (1 + x) for a Q0.31 x in [0, 1)
function oneOverOnePlusX(a) {
  const sum = a + ONE_Q0
  const halfDen = Math.trunc((sum + (sum >= 0 ? 1 : -1)) / 2)
  let x = (1515870810 + srdhm(halfDen, -1010580540)) | 0
  for (let i = 0; i < 3; i++) {
    const oneMinus = ((1 << 29) - srdhm(halfDen, x)) | 0
    x = (x + satMulPOT(srdhm(x, oneMinus), 2)) | 0
  }
  return satMulPOT(x, 1)
}

// ---------------------------------------------------------------------------
// The kernels, each on int8 tensors in NHWC order, batch 1.

const dims4 = (shape) => {
  const s = shape.length === 4 ? shape : shape.length === 3 ? [1, ...shape] : null
  if (!s || s[0] !== 1) throw new ModelError('MemoryError', 'the model takes a tensor shape the simulator does not run')
  return s
}

function padding(kind, inSize, stride, dilation, filter, outSize) {
  if (kind !== 0) return 0 // VALID
  const eff = (filter - 1) * dilation + 1
  return Math.max(0, (outSize - 1) * stride + eff - inSize) >> 1
}

function channelMultipliers(input, filter, output, n) {
  const mults = new Int32Array(n), shifts = new Int32Array(n)
  for (let c = 0; c < n; c++) {
    const fs = filter.scale.length > 1 ? filter.scale[c] : filter.scale[0]
    const [m, s] = quantizeMultiplier((input.scale[0] * fs) / output.scale[0])
    mults[c] = m
    shifts[c] = s
  }
  return [mults, shifts]
}

const asInt8 = (t) => new Int8Array(t.data.buffer, t.data.byteOffset, t.data.byteLength)
function asInt32(t) {
  const out = new Int32Array(t.data.byteLength >> 2)
  const v = new DataView(t.data.buffer, t.data.byteOffset, t.data.byteLength)
  for (let i = 0; i < out.length; i++) out[i] = v.getInt32(4 * i, true)
  return out
}

function convLike(depthwise) {
  return (m, op, vals) => {
    const [inT, fT, bT] = op.inputs.map((i) => (i >= 0 ? m.tensors[i] : null))
    const outT = m.tensors[op.outputs[0]]
    const o = op.options
    const pad = o ? o.int(0, 1) : 0
    const sw = o ? o.int(1, 4, 1) : 1, sh = o ? o.int(2, 4, 1) : 1
    const act = o ? o.int(depthwise ? 4 : 3, 1) : 0
    const dw = o ? o.int(depthwise ? 5 : 4, 4, 1) : 1, dh = o ? o.int(depthwise ? 6 : 5, 4, 1) : 1
    const [, H, W, IC] = dims4(inT.shape), [, OH, OW, OC] = dims4(outT.shape)
    const [fd0, FH, FW, fd3] = fT.shape
    const mult = depthwise ? OC / IC : 1
    const [mults, shifts] = channelMultipliers(inT, fT, outT, OC)
    const [lo, hi] = activationRange(act, outT.scale[0], outT.zeroPoint[0] ?? 0)
    const inOff = -(inT.zeroPoint[0] ?? 0), outOff = outT.zeroPoint[0] ?? 0
    const padH = padding(pad, H, sh, dh, FH, OH), padW = padding(pad, W, sw, dw, FW, OW)
    const input = vals[op.inputs[0]], filter = asInt8(fT), bias = bT ? asInt32(bT) : null
    const out = new Int8Array(OH * OW * OC)
    if (!depthwise && fd3 !== IC) throw new ModelError('MemoryError', 'the model has a layer the simulator does not run (grouped convolution)')
    if (depthwise && (fd0 !== 1 || fd3 !== OC)) throw new ModelError('MemoryError', 'the model has a layer the simulator does not run')
    for (let oy = 0; oy < OH; oy++) {
      for (let ox = 0; ox < OW; ox++) {
        const iy0 = oy * sh - padH, ix0 = ox * sw - padW
        for (let oc = 0; oc < OC; oc++) {
          let acc = 0
          for (let fy = 0; fy < FH; fy++) {
            const iy = iy0 + dh * fy
            if (iy < 0 || iy >= H) continue
            for (let fx = 0; fx < FW; fx++) {
              const ix = ix0 + dw * fx
              if (ix < 0 || ix >= W) continue
              const ib = (iy * W + ix) * IC
              if (depthwise) {
                acc += filter[(fy * FW + fx) * OC + oc] * (input[ib + ((oc / mult) | 0)] + inOff)
              } else {
                const fb = ((oc * FH + fy) * FW + fx) * IC
                for (let ic = 0; ic < IC; ic++) acc += filter[fb + ic] * (input[ib + ic] + inOff)
              }
            }
          }
          if (bias) acc += bias[oc]
          let v = multiplyByQuantizedMultiplier(acc | 0, mults[oc], shifts[oc]) + outOff
          out[(oy * OW + ox) * OC + oc] = v < lo ? lo : v > hi ? hi : v
        }
      }
    }
    return out
  }
}

function add(m, op, vals) {
  const [aT, bT] = op.inputs.map((i) => m.tensors[i])
  const outT = m.tensors[op.outputs[0]]
  const n = outT.shape.reduce((p, d) => p * d, 1)
  const size = (t) => t.shape.reduce((p, d) => p * d, 1)
  if (size(aT) !== n || size(bT) !== n) throw new ModelError('MemoryError', 'the model has a layer the simulator does not run (an add that broadcasts)')
  const LEFT = 20
  const twiceMax = 2 * Math.max(aT.scale[0], bT.scale[0])
  const [m1, s1] = quantizeMultiplier(aT.scale[0] / twiceMax)
  const [m2, s2] = quantizeMultiplier(bT.scale[0] / twiceMax)
  const [mo, so] = quantizeMultiplier(twiceMax / ((1 << LEFT) * outT.scale[0]))
  const act = op.options ? op.options.int(0, 1) : 0
  const [lo, hi] = activationRange(act, outT.scale[0], outT.zeroPoint[0] ?? 0)
  const aOff = -(aT.zeroPoint[0] ?? 0), bOff = -(bT.zeroPoint[0] ?? 0), outOff = outT.zeroPoint[0] ?? 0
  const a = vals[op.inputs[0]], b = vals[op.inputs[1]]
  const out = new Int8Array(n)
  for (let i = 0; i < n; i++) {
    const x = multiplyByQuantizedMultiplier((a[i] + aOff) << LEFT, m1, s1)
    const y = multiplyByQuantizedMultiplier((b[i] + bOff) << LEFT, m2, s2)
    const v = multiplyByQuantizedMultiplier((x + y) | 0, mo, so) + outOff
    out[i] = v < lo ? lo : v > hi ? hi : v
  }
  return out
}

function pad(m, op, vals) {
  const inT = m.tensors[op.inputs[0]], outT = m.tensors[op.outputs[0]]
  const [, H, W, C] = dims4(inT.shape), [, OH, OW] = dims4(outT.shape)
  const p = asInt32(m.tensors[op.inputs[1]])
  const shift = p.length === 8 ? 0 : 2
  if (p.length === 8 && (p[0] || p[1] || p[6] || p[7])) throw new ModelError('MemoryError', 'the model pads in a way the simulator does not run')
  const top = p[2 - shift], left = p[4 - shift]
  const input = vals[op.inputs[0]]
  const out = new Int8Array(OH * OW * C).fill(outT.zeroPoint[0] ?? 0)
  for (let y = 0; y < H; y++) out.set(input.subarray(y * W * C, (y + 1) * W * C), ((y + top) * OW + left) * C)
  return out
}

function softmax(m, op, vals) {
  const inT = m.tensors[op.inputs[0]], outT = m.tensors[op.outputs[0]]
  if ((outT.zeroPoint[0] ?? 0) !== -128 || Math.abs(outT.scale[0] - 1 / 256) > 1e-9) throw new ModelError('MemoryError', 'the model has a softmax the simulator does not run')
  const beta = op.options ? op.options.float(0, 0) : 0
  const DIFF_BITS = 5
  const real = Math.min(beta * inT.scale[0] * (1 << (31 - DIFF_BITS)), P31 - 1)
  const [inMult, inShift] = quantizeMultiplier(real)
  const diffMin = -Math.floor((((1 << DIFF_BITS) - 1) * 2 ** (31 - DIFF_BITS)) / 2 ** inShift)
  const depth = inT.shape[inT.shape.length - 1]
  const input = vals[op.inputs[0]]
  const out = new Int8Array(input.length)
  const rescale = (d) => srdhm(Math.imul(d, 1 << inShift), inMult)
  for (let r = 0; r < input.length; r += depth) {
    let max = -128
    for (let c = 0; c < depth; c++) if (input[r + c] > max) max = input[r + c]
    let sum = 0
    for (let c = 0; c < depth; c++) {
      const d = input[r + c] - max
      if (d >= diffMin) sum = (sum + roundingDivideByPOT(expOnNegative(rescale(d)), 12)) | 0
    }
    const headroom = Math.clz32(sum)
    const bitsOverUnit = 12 - headroom
    const shifted = ((sum << headroom) - P31) | 0
    const scale = oneOverOnePlusX(shifted)
    for (let c = 0; c < depth; c++) {
      const d = input[r + c] - max
      if (d < diffMin) {
        out[r + c] = -128
        continue
      }
      const v = roundingDivideByPOT(srdhm(scale, expOnNegative(rescale(d))), bitsOverUnit + 31 - 8) - 128
      out[r + c] = v < -128 ? -128 : v > 127 ? 127 : v
    }
  }
  return out
}

const reshape = (m, op, vals) => vals[op.inputs[0]]

const KERNELS = {
  [OP.CONV_2D]: convLike(false),
  [OP.DEPTHWISE_CONV_2D]: convLike(true),
  [OP.ADD]: add,
  [OP.PAD]: pad,
  [OP.SOFTMAX]: softmax,
  [OP.RESHAPE]: reshape,
}

// ---------------------------------------------------------------------------
// A loaded model.

const elements = (t) => t.shape.reduce((p, d) => p * d, 1)

// The device's cost, in microseconds per multiply-accumulate: Espressif's
// person detection model (MobileNet, about 7.5 million of them on a 96 x 96
// picture) takes 54 ms on an ESP32-S3 with its esp-nn kernels. An estimate
// until a CodeAIR is timed.
const US_PER_MAC = 54000 / 7.5e6
const US_PER_ELEMENT = 0.05

export class Model {
  /**
   * Read a model file (bytes) and make it ready, with `arenaKb` of working
   * memory, as tflite_detect.load_tflite_model does. Throws a ModelError
   * where the drone would raise.
   */
  constructor(bytes, arenaKb = 512) {
    const m = readModel(bytes)
    this.m = m
    for (const op of m.ops) {
      if (!KERNELS[op.code]) throw new ModelError('MemoryError', `the model uses a layer the simulator does not run (${OP_NAME[op.code] ?? `operator ${op.code}`})`)
      for (const i of [...op.inputs, ...op.outputs]) {
        const t = i >= 0 ? m.tensors[i] : null
        if (t && t.type !== INT8 && t.type !== INT32) throw new ModelError('MemoryError', 'the simulator runs only 8-bit (INT8) quantized models')
      }
    }
    const input = m.tensors[m.inputs[0]]
    if (input.type !== INT8) throw new ModelError('MemoryError', 'the simulator runs only 8-bit (INT8) quantized models')
    const s = input.shape
    ;[this.height, this.width, this.channels] = s.length >= 4 ? [s[1], s[2], s[3]] : s.length === 3 ? s : [96, 96, 1]
    // The working memory the model needs at least: the largest layer's
    // inputs and output held at once (the drone's planner needs a little more).
    const consts = new Set(m.tensors.map((t, i) => (t.data.length ? i : -1)))
    let need = 0
    for (const op of m.ops) {
      const live = [...op.inputs, ...op.outputs].filter((i) => i >= 0 && !consts.has(i))
      need = Math.max(need, live.reduce((p, i) => p + elements(m.tensors[i]), 0))
    }
    if (arenaKb * 1024 < need) throw new ModelError('MemoryError', 'AllocateTensors failed — increase arena_kb')
    this.outputs = m.outputs.slice(0, 8).map((i) => m.tensors[i])
    this.us = this._cost()
    // Once through, so a layer the simulator cannot run is refused now, as
    // the model loads, never in the middle of a student's program.
    try {
      this.runRaw(new Int8Array(this.width * this.height * this.channels))
    } catch (e) {
      if (e instanceof ModelError) throw e
      throw new ModelError('MemoryError', 'the model has a layer the simulator does not run')
    }
  }

  // what a run costs the device, in microseconds
  _cost() {
    let macs = 0, other = 0
    for (const op of this.m.ops) {
      const out = this.m.tensors[op.outputs[0]]
      if (op.code === OP.CONV_2D || op.code === OP.DEPTHWISE_CONV_2D) {
        const f = this.m.tensors[op.inputs[1]].shape
        macs += elements(out) * f[1] * f[2] * (op.code === OP.CONV_2D ? f[3] : 1)
      } else other += elements(out)
    }
    return Math.round(macs * US_PER_MAC + other * US_PER_ELEMENT)
  }

  /**
   * Run the model on a camera frame: `bytes` its RGB565 memory, each pixel's
   * high byte first, `w` by `h`. The frame is scaled to the model's input
   * (nearest pixel) and made color or grey to suit it, as the drone does.
   * Returns each output's values, as real numbers.
   */
  infer(bytes, w, h) {
    const m = this.m
    const inT = m.tensors[m.inputs[0]]
    const iw = this.width, ih = this.height, ic = this.channels
    const scale = inT.scale[0], zp = inT.zeroPoint[0] ?? 0
    const realMin = Math.fround(scale * Math.fround(-128 - zp)), realMax = Math.fround(scale * Math.fround(127 - zp))
    const perUint = Math.fround(Math.fround(realMax - realMin) * Math.fround(1 / 255))
    const inv = Math.fround(1 / scale)
    const quant = (u) => {
      const real = Math.fround(realMin + Math.fround(u * perUint))
      const q = roundAway(Math.fround(real * inv)) + zp
      return q < -128 ? -128 : q > 127 ? 127 : q
    }
    const input = new Int8Array(iw * ih * ic)
    for (let dy = 0; dy < ih; dy++) {
      const sy = Math.floor((dy * h) / ih)
      for (let dx = 0; dx < iw; dx++) {
        const sx = Math.floor((dx * w) / iw)
        const o = 2 * (sy * w + sx)
        const px = (bytes[o] << 8) | bytes[o + 1]
        const r = (px >> 11) << 3, g = ((px >> 5) & 0x3f) << 2, b = (px & 0x1f) << 3
        const d = (dy * iw + dx) * ic
        if (ic === 3) {
          input[d] = quant(r)
          input[d + 1] = quant(g)
          input[d + 2] = quant(b)
        } else input[d] = quant((77 * r + 150 * g + 29 * b) >> 8)
      }
    }
    return this.run(input)
  }

  /** Run the model on its input tensor's int8 values; each output as real numbers. */
  run(input) {
    return this.runRaw(input).map((q, i) => {
      const s = this.outputs[i].scale[0], z = this.outputs[i].zeroPoint[0] ?? 0
      return Array.from(q, (v) => (s ? Math.fround(s * (v - z)) : v))
    })
  }

  /** Each output tensor's int8 values for an input's, as TFLite gives them. */
  runRaw(input) {
    const m = this.m
    const vals = new Map([[m.inputs[0], input]])
    for (const op of m.ops) {
      const ins = {}
      for (const i of op.inputs) {
        if (i < 0) continue
        const t = m.tensors[i]
        ins[i] = vals.get(i) ?? (t.type === INT8 && t.data.length ? asInt8(t) : undefined)
      }
      vals.set(op.outputs[0], KERNELS[op.code](m, op, ins))
    }
    return this.outputs.map((t, i) => vals.get(m.outputs[i]))
  }
}
