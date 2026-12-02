// The showroom's sky (CodeX's room, src/sim/view/view.js SHOWROOM_SKY): a
// panorama in sim/assets/showroom/sky.jpg (credited in sim/assets/LICENSE).
// Run as a script (npm run sim:assets runs it), this copies it to
// public/sim-assets/env/showroom/sky.jpg, where the site serves it.
//
//   node sim/tools/showroom-sky.mjs
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const SOURCE = path.join(ROOT, 'sim/assets/showroom/sky.jpg')
const SERVED = path.join(ROOT, 'public/sim-assets/env/showroom/sky.jpg')

fs.mkdirSync(path.dirname(SERVED), { recursive: true })
fs.copyFileSync(SOURCE, SERVED)
console.log('showroom sky', fs.statSync(SERVED).size)
