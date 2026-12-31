// CodeAIR's tflite_detect, for its stand-in: a model file loaded (tflite.js)
// and run on a bitmap, costing the device's time. Files and bitmaps cross as
// hex, and the scores back as text (float() reads each exactly).
import { Model, ModelError } from '../tflite.js'
import { fromHex } from './chips.js'

// Device time (estimates until measured): reading the file into memory and
// building the interpreter.
const LOAD_US = 150000
const LOAD_US_PER_BYTE = 0.5

export function tfliteCalls(engine) {
  const models = new Map()
  let next = 1
  return {
    // a model from a file's bytes: [id, width, height, channels], or
    // [error kind, message] where the drone raises
    tfl_load(hex, arenaKb) {
      const bytes = fromHex(hex)
      engine.charge(LOAD_US + LOAD_US_PER_BYTE * bytes.length)
      try {
        const m = new Model(bytes, arenaKb)
        const id = next++
        models.set(id, m)
        return [id, m.width, m.height, m.channels]
      } catch (e) {
        if (e instanceof ModelError) return [e.kind, e.message]
        throw e
      }
    },
    // each output's scores for a 16-bit bitmap (its bytes as hex): '', then
    // a text of comma-separated numbers per output (or [error kind,
    // message]). The drone builds its lists in C, so no simulated time
    // passes while the program makes them, until tfl_done().
    tfl_infer(id, hex, w, h) {
      const m = models.get(id)
      if (!m) return null
      let outs
      try {
        outs = m.infer(fromHex(hex), w, h)
      } catch (e) {
        if (!(e instanceof ModelError)) throw e
        return [e.kind, e.message]
      }
      engine.charge(m.us)
      engine.hold()
      return ['', ...outs.map((out) => out.join(','))]
    },
    tfl_done() {
      engine.release()
    },
    tfl_free(id) {
      models.delete(id)
    },
  }
}
