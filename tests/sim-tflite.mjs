// CodeAIR's tflite_detect in the simulator: a TensorFlow Lite model run on
// camera frames as the drone runs it. The model is fixtures/tflite/tiny.tflite
// (made by its make.py), with every layer's output an output of the model, and
// what TensorFlow Lite's reference kernels give for each, so a layer that
// computes one value differently from the drone's arithmetic fails here.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { runHeadless } from '../src/sim/headless.js'
import { Model, ModelError, srdhm, roundingDivideByPOT, quantizeMultiplier } from '../src/sim/tflite.js'
import { Engine, SD_CAP } from '../src/sim/runtime/engine.js'

const DIR = new URL('./fixtures/tflite/', import.meta.url)
const TINY = new Uint8Array(fs.readFileSync(new URL('tiny.tflite', DIR)))
const EXPECTED = JSON.parse(fs.readFileSync(new URL('expected.json', DIR), 'utf8'))
const int8 = (b64) => new Int8Array(Buffer.from(b64, 'base64'))

let failed = 0
async function test(name, fn) {
  try { await fn(); console.log('  ok  ', name) } catch (e) { failed++; console.log('  FAIL', name, '\n      ', e.message) }
}

console.log('simulated TensorFlow Lite (tflite_detect)')

// The fixed-point steps against 64-bit integer arithmetic, as C does it.
await test('the fixed-point multiply rounds as TensorFlow Lite\'s does, over the whole 32-bit range', () => {
  const MIN = -(2n ** 31n), MAX = 2n ** 31n - 1n
  const ref = (a, b) => {
    if (a === b && BigInt(a) === MIN) return Number(MAX)
    const ab = BigInt(a) * BigInt(b)
    const nudge = ab >= 0n ? 1n << 30n : 1n - (1n << 30n)
    return Number((ab + nudge) / (1n << 31n))   // BigInt division truncates toward zero, as C's
  }
  let seed = 12345
  const rnd = () => {
    seed = (Math.imul(seed, 1103515245) + 12345) | 0
    return seed
  }
  const edges = [0, 1, -1, 2 ** 30, -(2 ** 30), 2 ** 31 - 1, -(2 ** 31), 65535, -65536, 1 << 16, 3]
  for (const a of edges) for (const b of edges) assert.equal(srdhm(a, b), ref(a, b), `${a} x ${b}`)
  for (let i = 0; i < 20000; i++) {
    const a = rnd(), b = i % 3 ? rnd() : rnd() >> (i % 20)
    assert.equal(srdhm(a, b), ref(a, b), `${a} x ${b}`)
  }
  // dividing by a power of two rounds half away from zero
  assert.deepEqual([5, -5, 6, -6, 7, -7].map((x) => roundingDivideByPOT(x, 1)), [3, -3, 3, -3, 4, -4])
  assert.deepEqual(quantizeMultiplier(0.5), [2 ** 30, 0])
  assert.deepEqual(quantizeMultiplier(0.75), [1610612736, 0])
  assert.deepEqual(quantizeMultiplier(3), [1610612736, 2])
})

await test('every layer gives what TensorFlow Lite\'s reference kernels give, value for value', () => {
  const m = new Model(TINY, 64)
  assert.equal(m.outputs.length, 8)
  for (const c of EXPECTED.cases) {
    const input = Int8Array.from(Buffer.from(c.rgb, 'base64'), (u) => u - 128)
    const got = m.runRaw(input)
    const names = ['conv', 'depthwise', 'pointwise', 'add', 'pad', 'depthwise (2 per channel, VALID)', 'logits', 'softmax']
    got.forEach((out, k) => {
      const want = int8(c.outputs[k])
      assert.equal(out.length, want.length, `${c.name}: ${names[k]}'s size`)
      const at = out.findIndex((v, i) => v !== want[i])
      assert.equal(at, -1, `${c.name}: ${names[k]} differs at ${at} (${out[at]}, TensorFlow Lite ${want[at]})`)
    })
  }
})

// A frame as the camera gives it: RGB565, each pixel's high byte first.
function frameOf(rgb, w, h, fw, fh) {
  const bytes = new Uint8Array(fw * fh * 2)
  for (let y = 0; y < fh; y++) {
    for (let x = 0; x < fw; x++) {
      const s = 3 * (Math.floor((y * h) / fh) * w + Math.floor((x * w) / fw))
      const v = ((rgb[s] >> 3) << 11) | ((rgb[s + 1] >> 2) << 5) | (rgb[s + 2] >> 3)
      bytes[2 * (y * fw + x)] = v >> 8
      bytes[2 * (y * fw + x) + 1] = v & 0xff
    }
  }
  return bytes
}

await test('a frame is scaled to the model\'s input by the nearest pixel and its colors made 8-bit, as the drone does', () => {
  const m = new Model(TINY, 64)
  const c = EXPECTED.cases.find((k) => k.name === 'blocks')
  const rgb = Buffer.from(c.rgb, 'base64')
  // the picture at 5 times its size: the nearest pixel of each is the picture's own
  const big = frameOf(rgb, c.width, c.height, c.width * 5, c.height * 5)
  // RGB565 keeps 5, 6 and 5 bits: the model sees each color with its low bits gone
  const seen = Int8Array.from(rgb, (u, i) => (i % 3 === 1 ? u & 0xfc : u & 0xf8) - 128)
  const scores = m.infer(big, c.width * 5, c.height * 5)
  const want = m.runRaw(seen).map((q, k) => Array.from(q, (v) => Math.fround(m.outputs[k].scale[0] * (v - m.outputs[k].zeroPoint[0]))))
  assert.deepEqual(scores, want)
  // softmax scores are in 256ths, and each cell's add up to about 1
  const last = scores[7]
  assert.ok(last.every((v) => v >= 0 && v <= 1 && Number.isInteger(v * 256)))
  for (let i = 0; i < last.length; i += 3) assert.ok(Math.abs(last[i] + last[i + 1] + last[i + 2] - 1) < 0.02)
})

await test('a model the drone could not run is refused with its error', () => {
  const kind = (f) => { try { f(); return 'loaded' } catch (e) { return e instanceof ModelError ? `${e.kind}: ${e.message}` : e.message } }
  assert.match(kind(() => new Model(new Uint8Array(100), 64)), /^ValueError/)
  assert.match(kind(() => new Model(new TextEncoder().encode('print("not a model")'), 64)), /^ValueError/)
  // the arena too small for the largest layer's tensors
  assert.match(kind(() => new Model(TINY, 2)), /^MemoryError: AllocateTensors failed/)
  // another schema version
  const v4 = TINY.slice()
  const root = new DataView(v4.buffer).getUint32(0, true)
  const vt = root - new DataView(v4.buffer).getInt32(root, true)
  const versionAt = root + new DataView(v4.buffer).getUint16(vt + 4, true)
  new DataView(v4.buffer).setUint32(versionAt, 4, true)
  assert.match(kind(() => new Model(v4, 64)), /^ValueError: TFLite schema version mismatch/)
  assert.equal(kind(() => new Model(TINY, 64)), 'loaded')
})

// On the simulated drone: the model on its SD card, a frame from its camera.
const onAir = (source, files = { 'tiny.tflite': TINY }) => runHeadless({
  kind: 'codeair', env: 'empty', seconds: 20, sd: { in: true, files },
  source: `from codeair import *\nimport time, tflite_detect, displayio\nsdcard.mount()\n${source}`,
})

await test('a CodeAIR program loads a model from its SD card and runs it on a camera frame', async () => {
  const r = await onAir(`model = tflite_detect.load_tflite_model('/sd/tiny.tflite', 64)
print(model.input_width, model.input_height, model.input_channels)
frame = camera.take()
t0 = time.monotonic_ns()
tensors = model.infer(frame)
ms = (time.monotonic_ns() - t0) // 1000
print(type(tensors).__name__, len(tensors), [len(t) for t in tensors], type(tensors[7][0]).__name__)
print(ms)
print(sum(tensors[7][0:3]))
`)
  assert.equal(r.error, undefined, r.output)
  const [shape, lists, us, sum] = r.output.trim().split('\n').map((l) => l.trim())
  assert.equal(shape, '32 24 3')
  assert.equal(lists, 'list 8 [1536, 1536, 1536, 1536, 2016, 768, 144, 144] float')
  const m = new Model(TINY, 64)
  // what the run costs the drone, as the model's size says
  assert.ok(Math.abs(Number(us) - m.us) <= 1000, `inference took ${us} us of simulated time; the model costs ${m.us}`)
  assert.ok(Math.abs(Number(sum) - 1) < 0.02, `a cell's scores add up to about 1: ${sum}`)
})

await test('the program\'s scores are the model\'s for the frame it took', async () => {
  const r = await onAir(`import img_utils
model = tflite_detect.load_tflite_model('/sd/tiny.tflite', 64)
frame = camera.take()
print(img_utils.get_bitmap_bytes(frame).hex())
print(','.join(str(v) for v in model.infer(frame)[7]))
`)
  assert.equal(r.error, undefined, r.output)
  const [hex, scores] = r.output.trim().split('\n').map((l) => l.trim())
  const want = new Model(TINY, 64).infer(Buffer.from(hex, 'hex'), 160, 120)[7]
  assert.deepEqual(scores.split(',').map(Number), want)
})

await test('tflite_detect raises what the drone raises', async () => {
  const r = await onAir(`def tryit(label, f):
    try:
        f()
        print(label, 'ok')
    except Exception as e:
        print(label, type(e).__name__, e)

tryit('arena', lambda: tflite_detect.load_tflite_model('/sd/tiny.tflite', 8))
tryit('float', lambda: tflite_detect.load_tflite_model('/sd/tiny.tflite', 64.0))
tryit('keyword', lambda: tflite_detect.load_tflite_model('/sd/tiny.tflite', arena_kb=64))
tryit('missing', lambda: tflite_detect.load_tflite_model('/sd/nothere.tflite', 64))
tryit('empty', lambda: tflite_detect.load_tflite_model('/sd/empty.tflite', 64))
tryit('text', lambda: tflite_detect.load_tflite_model('/sd/notes.txt', 64))
m = tflite_detect.load_tflite_model('/sd/tiny.tflite')
tryit('not a bitmap', lambda: m.infer([1, 2, 3]))
tryit('8-bit', lambda: m.infer(displayio.Bitmap(32, 24, 256)))
tryit('drawn', lambda: m.infer(displayio.Bitmap(32, 24, 65536)))
def setw():
    m.input_width = 5
tryit('read-only', setw)
m.free()
tryit('freed', lambda: m.infer(displayio.Bitmap(32, 24, 65536)))
tryit('freed shape', lambda: m.input_width)
m.free()
print('done')
`, { 'tiny.tflite': TINY, 'empty.tflite': new Uint8Array(0), 'notes.txt': new TextEncoder().encode('hello, this is not a model at all') })
  assert.equal(r.error, undefined, r.output)
  const lines = Object.fromEntries(r.output.trim().split('\n').map((l) => l.trim()).filter((l) => l !== 'done').map((l) => [l.split(' ').slice(0, l.startsWith('not a') || l.startsWith('freed shape') ? 2 : 1).join(' '), l]))
  assert.equal(lines.arena, 'arena ValueError arena_kb must be between 16 and 8192')
  assert.match(lines.keyword, /^keyword TypeError/)
  assert.match(lines.float, /^float TypeError/)
  assert.match(lines['read-only'], /^read-only AttributeError/)
  assert.match(lines.missing, /^missing OSError/)
  assert.match(lines.empty, /^empty OSError/)
  assert.match(lines.text, /^text ValueError TFLite: /)
  assert.equal(lines['not a'], 'not a bitmap TypeError Expected a displayio.Bitmap')
  assert.equal(lines['8-bit'], '8-bit ValueError Only 16bpp bitmaps supported')
  assert.equal(lines.drawn, 'drawn ok')
  assert.equal(lines.freed, 'freed ValueError Model has been freed')
  assert.match(lines['freed shape'], /^freed shape AttributeError/)
  assert.match(r.output, /done/)
})

// A mission's files on the card (engine.putSd): what is in their way goes,
// and the card's size holds.
await test('a mission\'s files clear their way on the card and keep within its size', () => {
  const card = (files) => ({ sd: { in: true, files }, _saveSd() {}, _sdFS: null })
  const b = (n) => new Uint8Array(n)
  // a file named as the new file's folder, and a folder of the new file's own name
  const c = card({ models: b(3), 'firia.tflite/old.bin': b(2), 'firia.tflite/': b(0), 'keep.txt': b(1) })
  Engine.prototype.putSd.call(c, { 'models/m.tflite': b(5), 'firia.tflite': b(4) })
  assert.deepEqual(Object.keys(c.sd.files).sort(), ['firia.tflite', 'keep.txt', 'models/m.tflite'])
  // one that would take the card past its size is not put, and said so
  const full = card({ 'big.bin': b(SD_CAP - 10) })
  assert.deepEqual(Engine.prototype.putSd.call(full, { 'm.tflite': b(20), 'small.bin': b(5) }), ['m.tflite'])
  assert.deepEqual(Object.keys(full.sd.files).sort(), ['big.bin', 'small.bin'])
})

if (failed) {
  console.log(`\n${failed} failed`)
  process.exit(1)
}
