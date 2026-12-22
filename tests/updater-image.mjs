/**
 * The firmware updater reads an image as a map of areas (src/updater/image.js):
 * it writes the chip's bootloader with the partition table, the boot choice as
 * the image has it, and the app slot, and never the settings area or the
 * drive, even from an image that carries them. A table it cannot read, or an
 * image with no app, is refused; two layouts are compared area by area.
 */
import { readPartitions, planImage, sameLayout } from '../src/updater/image.js'
import { LAYOUTS, makeImage, tableBytes } from './fixtures/esp-image.mjs'

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${name} ${ok ? '' : detail}`)
  if (!ok) failures++
}
const area = (layout, name) => {
  const [, , , offset, size] = LAYOUTS[layout].find((p) => p[0] === name)
  return { start: offset, end: offset + size }
}
const overlaps = (regions, { start, end }) => regions.some((r) => r.address < end && r.address + r.data.length > start)

console.log('Reading the table')
const t = readPartitions(makeImage(LAYOUTS.codex))
check('every area, in order, with its place and size', t?.map((p) => `${p.name}@${p.offset.toString(16)}`).join() === 'nvs@9000,otadata@e000,ota_0@10000,user_fs@180000')
check('no table: null', readPartitions(new Uint8Array(0x9000).fill(0xff)) === null)
const garbled = makeImage(LAYOUTS.codex)
garbled[0x8000] = 0x12
check('a garbled table: null', readPartitions(garbled) === null)

for (const layout of Object.keys(LAYOUTS)) {
  console.log(`Planning a ${layout} image`)
  const image = makeImage(LAYOUTS[layout], { otadata: true })
  const plan = planImage(image)
  check('writes the bootloader with the table, the boot choice and the app', plan.regions?.map((r) => r.name).join() === 'bootloader,otadata,ota_0', JSON.stringify(plan.regions?.map((r) => r.name)))
  check('never the settings area', !overlaps(plan.regions, area(layout, 'nvs')))
  check('never the drive', !overlaps(plan.regions, area(layout, 'user_fs')))
  check('and says what it keeps', plan.kept.includes('nvs') && plan.kept.includes('user_fs'))
  const boot = plan.regions.find((r) => r.name === 'bootloader')
  check('the bootloader region holds the table', boot.address === 0 && boot.data.length > 0x8000 && boot.data.length <= 0x9000)
  const ota = plan.regions.find((r) => r.name === 'otadata')
  check('the boot choice is written whole, as the image has it', ota.data.length === 0x2000 && ota.data.every((b, i) => b === image[0xe000 + i]))
  const app = plan.regions.find((r) => r.name === 'ota_0')
  check('the app byte for byte, without its erased tail', app.address === 0x10000 && app.data.length === 0x30000 && app.data.every((b, i) => b === image[0x10000 + i]))
}

console.log('An image carrying a factory drive and settings (some CodeX images)')
{
  const image = makeImage(LAYOUTS.codex, { drive: true })
  const plan = planImage(image)
  check('the drive in the image is left off', !overlaps(plan.regions, area('codex', 'user_fs')))
  check('so are its settings', !overlaps(plan.regions, area('codex', 'nvs')))
  check('a blank boot choice is still written (blank is a choice)', plan.regions.find((r) => r.name === 'otadata')?.data.every((b) => b === 0xff))
}

console.log('Refused')
check('no table', planImage(new Uint8Array(0x20000).fill(0xff)).error === 'no-table')
{
  const noApp = new Uint8Array(0x10000).fill(0xff)
  noApp.set(tableBytes(LAYOUTS.codex), 0x8000)
  check('no app in it', planImage(noApp).error === 'no-app')
}

console.log('Layouts')
check('the same layout', sameLayout(readPartitions(makeImage(LAYOUTS.codex, { seed: 1 })), readPartitions(makeImage(LAYOUTS.codex, { seed: 9 }))))
check('a moved drive is a different layout', !sameLayout(readPartitions(makeImage(LAYOUTS.cb3)), readPartitions(makeImage(LAYOUTS.codex))))
check('no table is no match', !sameLayout(null, readPartitions(makeImage(LAYOUTS.codex))))

console.log(failures ? `\n${failures} failure(s)` : '\nAll good.')
process.exit(failures ? 1 : 0)
