// Builds the props' models and pictures (src/sim/props.js) from their source
// files in sim/assets/props/ (CodeSpace's).
//
//   node sim/tools/build-props.mjs
//
// Writes public/sim-assets/props/:
//   <id>.glb     each model in metres, standing on its base (y = 0), centred
//                over the origin, its impostors and stray lights and cameras
//                left out, meshopt-compressed, textures as WebP
//   props.json   each model's size and impostors (world/props.js lays them),
//                in metres, x east, y north, z up, as the room's world.json
//   <name>.webp  each picture mat's picture (the view draws it, the line
//                sensors read its brightness)
import { NodeIO, getBounds } from '@gltf-transform/core'
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMaterialsSheen } from '@gltf-transform/extensions'
import { dedup, flatten, join, prune, weld, textureCompress, meshopt } from '@gltf-transform/functions'
import draco3d from 'draco3dgltf'
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer'
import sharp from 'sharp'
import fs from 'node:fs/promises'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../..')
const SRC = path.join(ROOT, 'sim/assets/props')
const OUT = path.join(ROOT, 'public/sim-assets/props')

// Each model: its source, its size in metres (one of `height` or `unit`,
// metres per source unit), and its impostors where its source has none
// (`shape`: the box round it, an upright cylinder round it, or a ball as
// stacked slices; or `impostors`, given in metres over its base). `felt`:
// its surface is fuzzy, fully rough with a soft sheen (KHR_materials_sheen),
// as a tennis ball's felt is. `spheres`: its spherical impostors kept as
// such too (props.json `spheres`, { c, r }, for world/movers.js).
const MODELS = {
  // CodeSpace's cone: 20 cm high on a square base
  cone: { source: 'TrafCone.glb', height: 0.2, impostors: [
    { min: [-0.077, -0.077, 0], max: [0.077, 0.077, 0.009] },
    { c: [0, 0], r: 0.035, min: [-0.035, -0.035, 0], max: [0.035, 0.035, 0.2] },
  ] },
  // a tennis ball, 6.6 cm across
  ball: { source: 'Tennis1.glb', height: 0.066, shape: 'ball', felt: true },
  bottle: { source: 'WaterBottle.glb', unit: 0.1 },
  // CodeSpace's balloon: 20 cm across, 26 cm with its knot
  balloon: { source: 'Balloon.glb', unit: 0.1, spheres: true },
  carton: { source: 'CardboardBox.glb', unit: 0.1 },
  popcorn: { source: 'PopcornBucket.glb', unit: 0.1 },
  dumbbell: { source: 'SimpleDumbbell.glb', unit: 0.1, shape: 'box' },
}

// Picture mats: the texture of a model, square, this many pixels across.
const PICTURES = {
  map: { source: 'Map1.glb', size: 512 },
}

const IMPOSTOR = /^Impostor/
// A model's centre of mass, where it marks it: a small cube, never drawn.
const COG = /^COG$/
const SLICES = 6

await fs.mkdir(OUT, { recursive: true })
await MeshoptEncoder.ready
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({
    'draco3d.decoder': await draco3d.createDecoderModule(),
    'meshopt.encoder': MeshoptEncoder,
    'meshopt.decoder': MeshoptDecoder,
  })

const manifest = {}
for (const [id, m] of Object.entries(MODELS)) {
  const doc = await io.read(path.join(SRC, m.source))
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0]
  const nodes = []
  scene.traverse((n) => nodes.push(n))
  // the model alone: no lights or cameras; impostors measured, then dropped
  for (const n of nodes) if (n.getCamera() || n.getExtension?.('KHR_lights_punctual')) n.setCamera(null)
  const shown = nodes.filter((n) => n.getMesh() && !IMPOSTOR.test(n.getName()) && !COG.test(n.getName()))
  const b = shown.map((n) => getBounds(n)).reduce((a, c) => ({ min: a.min.map((v, i) => Math.min(v, c.min[i])), max: a.max.map((v, i) => Math.max(v, c.max[i])) }))
  const u = m.unit ?? m.height / (b.max[1] - b.min[1])
  const cx = (b.min[0] + b.max[0]) / 2, cz = (b.min[2] + b.max[2]) / 2, y0 = b.min[1]
  // a source point in metres, as the room has it: x east, y north (-z), z up, over the base's middle
  const room = ([x, y, z]) => [r4((x - cx) * u), r4(-(z - cz) * u), r4((y - y0) * u)]
  const box = (bb) => {
    const p = room(bb.min), q = room(bb.max)
    return { min: [Math.min(p[0], q[0]), Math.min(p[1], q[1]), p[2]], max: [Math.max(p[0], q[0]), Math.max(p[1], q[1]), q[2]] }
  }
  let impostors = m.impostors ?? nodes.filter((n) => IMPOSTOR.test(n.getName()) && n.getMesh()).map((n) => {
    const o = box(getBounds(n))
    if (/Cylinder/.test(n.getName())) {
      o.c = [r4((o.min[0] + o.max[0]) / 2), r4((o.min[1] + o.max[1]) / 2)]
      o.r = r4((o.max[0] - o.min[0] + o.max[1] - o.min[1]) / 4)
    }
    return o
  })
  const all = box(b)
  if (!impostors.length || m.shape) impostors = shapeOf(m.shape ?? 'box', all)
  const size = [0, 1, 2].map((i) => r4(all.max[i] - all.min[i]))
  manifest[id] = { size, impostors }
  // its centre of mass's height, where the model marks it (world/movers.js)
  const cog = nodes.find((n) => COG.test(n.getName()))
  if (cog) {
    const cb = getBounds(cog)
    manifest[id].cog = room(cb.min.map((v, i) => (v + cb.max[i]) / 2))[2]
  }
  // its spheres, biggest first
  if (m.spheres) {
    manifest[id].spheres = nodes.filter((n) => /^ImpostorSphere/.test(n.getName()) && n.getMesh()).map((n) => {
      const sb = getBounds(n)
      const c = room(sb.min.map((v, i) => (v + sb.max[i]) / 2))
      return { c, r: r4(((sb.max[0] - sb.min[0]) / 2) * u) }
    }).sort((p, q) => q.r - p.r)
  }

  for (const n of nodes) if (IMPOSTOR.test(n.getName()) || COG.test(n.getName()) || (!n.getMesh() && !n.listChildren().length)) n.dispose()
  if (m.felt) {
    const sheen = doc.createExtension(KHRMaterialsSheen)
    for (const mat of doc.getRoot().listMaterials()) {
      mat.setRoughnessFactor(1).setMetallicFactor(0)
      mat.setExtension('KHR_materials_sheen', sheen.createSheen().setSheenColorFactor([0.55, 0.6, 0.35]).setSheenRoughnessFactor(0.7))
    }
  }
  // one root over everything, in metres, its base's middle at the origin
  const top = doc.createNode('prop').setScale([u, u, u]).setTranslation([-cx * u, -y0 * u, -cz * u])
  for (const n of scene.listChildren()) { scene.removeChild(n); top.addChild(n) }
  scene.addChild(top)
  await doc.transform(
    dedup(), flatten(), join({ keepNamed: false }), weld(), prune(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', quality: 85, resize: [512, 512] }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  )
  // (a Draco-compressed source is written meshopt-compressed only)
  for (const e of doc.getRoot().listExtensionsUsed()) if (e.extensionName === 'KHR_draco_mesh_compression') e.dispose()
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
  await io.write(path.join(OUT, `${id}.glb`), doc)
  console.log(`${id}: ${size.join(' x ')} m, ${impostors.length} impostors, ${(await fs.stat(path.join(OUT, `${id}.glb`))).size} bytes`)
}
await fs.writeFile(path.join(OUT, 'props.json'), JSON.stringify(manifest, null, 1))

for (const [id, p] of Object.entries(PICTURES)) {
  const doc = await io.read(path.join(SRC, p.source))
  const tex = doc.getRoot().listTextures()[0]
  await sharp(Buffer.from(tex.getImage())).resize(p.size, p.size, { fit: 'fill' }).webp({ quality: 85 }).toFile(path.join(OUT, `${id}.webp`))
  console.log(`${id}.webp ${(await fs.stat(path.join(OUT, `${id}.webp`))).size} bytes`)
}

// The printed cards' pictures (src/sim/cards.js PICTURE_PRESETS), as they are.
for (const file of await fs.readdir(path.join(ROOT, 'sim/assets/cards'))) {
  await fs.copyFile(path.join(ROOT, 'sim/assets/cards', file), path.join(OUT, file))
  console.log(`${file} copied`)
}

// Impostors from the box round a model: that box, the upright cylinder round
// it, or a ball as stacked slices (as world/props.js lays a sphere).
function shapeOf(shape, { min, max }) {
  const c = [r4((min[0] + max[0]) / 2), r4((min[1] + max[1]) / 2)]
  const r = r4(Math.max(max[0] - min[0], max[1] - min[1]) / 2)
  if (shape === 'box') return [{ min, max }]
  if (shape === 'cylinder') return [{ c, r, min, max }]
  const R = (max[2] - min[2]) / 2
  const out = []
  for (let i = 0; i < SLICES; i++) {
    const a = -R + (2 * R * i) / SLICES, b = a + (2 * R) / SLICES
    const w = a < 0 && b > 0 ? R : Math.sqrt(Math.max(0, R * R - Math.min(a * a, b * b)))
    out.push({ c, r: r4(Math.max(0.002, w)), min: [c[0] - w, c[1] - w, r4(min[2] + R + a)].map(r4), max: [c[0] + w, c[1] + w, r4(min[2] + R + b)].map(r4) })
  }
  return out
}

function r4(v) { return Math.round(v * 1e4) / 1e4 }
