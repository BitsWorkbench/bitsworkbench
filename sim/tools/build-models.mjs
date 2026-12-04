// Repacks the device models (sim/assets/) for the browser:
//   node sim/tools/build-models.mjs
// Writes public/sim-assets/models/: lights and cameras removed, meshes joined
// by material, meshopt instead of Draco (no decoder wasm to fetch), WebP
// textures. For a school Chromebook's GPU: plain-colour materials share a
// palette texture (one draw call where there were dozens), meshes are
// simplified where the model is finer than it is ever seen, and textures are
// at most 1024 px.
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRDracoMeshCompression } from '@gltf-transform/extensions'
import { dedup, flatten, join, prune, weld, textureCompress, meshopt, palette, simplify, getBounds } from '@gltf-transform/functions'
import draco3d from 'draco3dgltf'
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'
import fs from 'node:fs/promises'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../..')
// Each model: its source, and the nodes kept apart (not joined) because the
// figure moves them.
// `simplify`: the share of triangles to keep (at most), within `error` of the
// model's size (0.1% unless given: a millimetre on the 10 cm CodeAIR is 1%).
// `crease`: the source's normals go before simplifying (CAD's per-face
// normals split every face from its neighbours, which no simplifier can
// collapse), and new ones are made after it, smooth across edges that turn
// less than this many degrees and sharp across the rest: a motor's side
// shades round, its rim stays an edge. `minPart`: parts smaller than this
// share of the model's size go (a board's resistors and capacitors, which no
// camera here comes near). `level`: meshopt's ('medium' unless given; 'high'
// packs normals into fewer bytes).
const MODELS = {
  // CodeBot keeps apart what a click presses: BTN-0 and BTN-1, each a
  // plunger and its cap (BTN-0 on the left, by user LED 0).
  'codebot-body.glb': {
    source: 'BotBody.glb', simplify: 0.5, keep: /^BTN_\d(_cap)?$/,
    rename: { 'Cylinder.006': 'BTN_0', 'Cylinder.007': 'BTN_0_cap', 'Cylinder.004': 'BTN_1', 'Cylinder.005': 'BTN_1_cap' },
  },
  'codebot-wheel.glb': { source: 'WheelAssy.glb', parts: false },
  // CodeAIR keeps apart its propellers, and the parts the figure lights: the
  // NeoPixels (top and underside), the eight BYTE LEDs (0 at the front) and
  // the CHG and STA LEDs, named here from the CAD's part numbers; and what a
  // click presses: BTN-0, BTN-1 and reset. Simplified within 0.1%: a coarser
  // bound takes the motors, the prop-guard cups and the propeller hubs down to
  // six sides.
  'codeair.glb': {
    source: 'CodeAIR.glb', keep: /^(Prop\d|Pixel\db?|BYTE_\d|CHG|STA|ButtonB[01]|ButtonRST)$/, simplify: 0.2, crease: 40, minPart: 0.008, level: 'high',
    rename: Object.fromEntries([
      ...[165, 166, 163, 168, 171, 161, 170, 167].map((n, i) => [`SHAPE_1431_IndexedFaceSet.${n}`, `BYTE_${i}`]),
      ['SHAPE_1431_IndexedFaceSet.162', 'CHG'], ['SHAPE_1431_IndexedFaceSet.164', 'STA'],
    ]),
  },
  // CodeX keeps apart what the figure moves or lights: the six keys and reset, the four
  // LEDs, the four NeoPixels, the display's active area and its glass.
  // `rename`: nodes given a name the figure looks for.
  'codex.glb': {
    source: 'CodeX.glb', keep: /^(BTN_[UDLRAB]|ResetButton|LED_\d|Neo_\d|LCD_Active|LCD_Shield)$/,
    rename: { 'CodeX_complete.002': 'LCD_Active' },
  },
}
const TEXTURE_MAX = 1024

await MeshoptEncoder.ready
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'meshopt.encoder': MeshoptEncoder,
  'meshopt.decoder': MeshoptDecoder,
})
const out = path.join(ROOT, 'public/sim-assets/models')
await fs.mkdir(out, { recursive: true })
await MeshoptSimplifier.ready
const dropNormals = (doc) => {
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) p.setAttribute('NORMAL', null)
}
/**
 * Normals for each triangle list: at each corner, the area-weighted sum of
 * the normals of the triangles round that point that turn less than
 * `degrees` from this one. Every corner gets its own vertex; weld() after it
 * joins the ones that came out the same.
 */
const creaseNormals = (degrees) => (doc) => {
  const cos = Math.cos((degrees * Math.PI) / 180)
  for (const m of doc.getRoot().listMeshes()) for (const p of m.listPrimitives()) {
    if (p.getMode() !== 4) continue
    const pos = p.getAttribute('POSITION')
    const idx = p.getIndices()
    const corners = idx ? Array.from(idx.getArray()) : [...Array(pos.getCount()).keys()]
    const tris = corners.length / 3
    const P = pos.getArray()
    const at = (v) => [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]]
    // each triangle's normal, its length twice the triangle's area
    const face = new Float64Array(tris * 3)
    for (let t = 0; t < tris; t++) {
      const [a, b, c] = [0, 1, 2].map((k) => at(corners[t * 3 + k]))
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
      face.set([u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], t * 3)
    }
    const unit = (t) => {
      const [x, y, z] = face.subarray(t * 3, t * 3 + 3)
      const l = Math.hypot(x, y, z) || 1
      return [x / l, y / l, z / l]
    }
    // the triangles round each point, by its exact position
    const round = new Map()
    for (let i = 0; i < corners.length; i++) {
      const key = at(corners[i]).join()
      if (!round.has(key)) round.set(key, [])
      round.get(key).push(Math.floor(i / 3))
    }
    const normal = new Float32Array(corners.length * 3)
    for (let i = 0; i < corners.length; i++) {
      const t = Math.floor(i / 3), n = unit(t)
      let x = 0, y = 0, z = 0
      for (const o of round.get(at(corners[i]).join())) {
        const w = unit(o)
        if (o === t || n[0] * w[0] + n[1] * w[1] + n[2] * w[2] >= cos) { x += face[o * 3]; y += face[o * 3 + 1]; z += face[o * 3 + 2] }
      }
      const l = Math.hypot(x, y, z) || 1
      normal.set([x / l, y / l, z / l], i * 3)
    }
    // one vertex for each corner, every attribute carried over
    for (const semantic of p.listSemantics()) {
      const a = p.getAttribute(semantic), size = a.getElementSize(), src = a.getArray()
      const out = new src.constructor(corners.length * size)
      corners.forEach((v, i) => out.set(src.subarray(v * size, v * size + size), i * size))
      p.setAttribute(semantic, doc.createAccessor().setType(a.getType()).setArray(out).setNormalized(a.getNormalized()).setBuffer(a.getBuffer()))
    }
    p.setAttribute('NORMAL', doc.createAccessor().setType('VEC3').setArray(normal).setBuffer(pos.getBuffer()))
    p.setIndices(null)
  }
}
/**
 * The model's parts as the source names them, each by its box in the model's
 * own coordinates (which the repacked model keeps): what a click on the
 * simulated board reports (src/sim/view/parts.js), so a mission pack can ask
 * for "the speaker" by the CAD's name for it, as CodeSpace's packs do.
 */
function partsOf(doc) {
  const r = (v) => Math.round(v * 1e5) / 1e5
  return doc.getRoot().listNodes()
    .filter((n) => n.getMesh() && n.getName())
    .map((n) => {
      const { min, max } = getBounds(n)
      return { name: n.getName(), min: min.map(r), max: max.map(r) }
    })
    .filter((p) => p.min.every(Number.isFinite) && p.max.every(Number.isFinite))
}

for (const [name, { source, keep, rename = {}, simplify: ratio, error = 0.001, crease, minPart, level = 'medium', parts = true }] of Object.entries(MODELS)) {
  const doc = await io.read(path.join(ROOT, 'sim/assets', source))
  if (parts) await fs.writeFile(path.join(out, name.replace(/\.glb$/, '.parts.json')), JSON.stringify(partsOf(doc)) + '\n')
  for (const n of doc.getRoot().listNodes()) if (rename[n.getName()]) n.setName(rename[n.getName()])
  for (const n of doc.getRoot().listNodes()) if (n.getCamera() || n.getExtension('KHR_lights_punctual')) n.dispose()
  doc.getRoot().listExtensionsUsed().filter((e) => e instanceof KHRDracoMeshCompression).forEach((e) => e.dispose())
  if (minPart) {
    const size = (b) => Math.max(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2])
    const whole = size(getBounds(doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]))
    let dropped = 0
    for (const n of doc.getRoot().listNodes()) {
      if (n.getMesh() && !n.listChildren().length && !keep?.test(n.getName()) && size(getBounds(n)) < minPart * whole) { n.dispose(); dropped++ }
    }
    console.log(name, 'dropped', dropped, 'small parts')
  }
  // join() leaves named nodes alone: name only the ones kept apart
  for (const n of doc.getRoot().listNodes()) {
    if (keep?.test(n.getName())) continue
    n.setName('')
    n.getMesh()?.setName('')
  }
  await doc.transform(
    dedup(), flatten(), palette({ min: 2 }), join({ keepNamed: true }),
    ...(crease ? [dropNormals] : []),
    weld(),
    ...(ratio ? [simplify({ simplifier: MeshoptSimplifier, ratio, error })] : []),
    ...(crease ? [creaseNormals(crease), weld()] : []),
    prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 85, resize: [TEXTURE_MAX, TEXTURE_MAX] }),
    meshopt({ encoder: MeshoptEncoder, level }),
  )
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
  await io.write(path.join(out, name), doc)
  console.log(name, (await fs.stat(path.join(out, name))).size)
}
