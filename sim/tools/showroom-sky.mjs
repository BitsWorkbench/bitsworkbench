// The showroom's sky (CodeX's room, src/sim/view/view.js SHOWROOM_SKY): a
// panorama in sim/assets/showroom/sky.jpg (credited in sim/assets/LICENSE).
// Run as a script (npm run sim:assets runs it), this writes it out of focus
// to public/sim-assets/env/showroom/sky.jpg, where the site serves it, so
// CodeX stands out from the garden's detail. Blurred here, once, rather than
// in the browser: Three's background blur builds its maps on the graphics
// chip, which takes most of a minute where the browser draws without one.
//
// The panorama wraps round, so it is blurred with its far edges joined: a
// strip of each side is laid beside the other before the blur, then cut away.
//
//   node sim/tools/showroom-sky.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SOURCE = path.join(ROOT, 'sim/assets/showroom/sky.jpg')
const SERVED = path.join(ROOT, 'public/sim-assets/env/showroom/sky.jpg')
// Served this wide (half the source's: a blurred sky needs no more), and
// blurred by this much of its width (a Gaussian's sigma).
const WIDTH = 2048
const BLUR = 1 / 300

const { width, height } = await sharp(SOURCE).metadata()
const sigma = width * BLUR
const pad = Math.ceil(sigma * 4)
const wrapped = await sharp(SOURCE).extend({ left: pad, right: pad, extendWith: 'repeat' }).blur(sigma).toBuffer()
fs.mkdirSync(path.dirname(SERVED), { recursive: true })
await sharp(wrapped)
  .extract({ left: pad, top: 0, width, height })
  .resize(WIDTH, WIDTH / 2)
  .jpeg({ quality: 82, mozjpeg: true })
  .toFile(SERVED)
console.log('showroom sky', fs.statSync(SERVED).size)
