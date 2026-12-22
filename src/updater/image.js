/**
 * A firmware image for an ESP32-S2 or S3 board (CodeBot CB3, CodeX,
 * CodeAIR), read as a map of areas rather than one block to write from
 * offset 0. The images Firia Labs builds are whole-flash images: the chip's
 * second-stage bootloader, the partition table at 0x8000, the settings
 * area (NVS), the boot choice (otadata), CircuitPython's app slot and, in
 * some CodeX images, a factory drive. The updater writes only the
 * firmware: everything up to the settings area, the boot choice as the
 * image has it, and the app slots. It never writes the settings area (the
 * board's own, `microcontroller.nvm` among them) or the drive (the
 * student's files), whatever the image holds there.
 */

export const TABLE_AT = 0x8000
const TABLE_SIZE = 0xc00
const ENTRY = 32
const MAGIC = 0x50aa // an entry's first two bytes, little-endian
const MD5_MAGIC = 0xebeb // the table's closing MD5 entry

const APP = 0x00
const DATA = 0x01
const OTA_DATA = 0x00 // data subtype: the boot choice

/**
 * The partition table at `at` in `bytes`: [{ name, type, subtype, offset, size }],
 * or null when there is none there (no entry, or a malformed one).
 */
export function readPartitions(bytes, at = TABLE_AT) {
  if (!bytes || bytes.length < at + ENTRY) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const parts = []
  for (let i = at; i + ENTRY <= Math.min(bytes.length, at + TABLE_SIZE); i += ENTRY) {
    const magic = view.getUint16(i, true)
    if (magic === MD5_MAGIC || magic === 0xffff) break
    if (magic !== MAGIC) return null
    const name = new TextDecoder().decode(bytes.subarray(i + 12, i + 28)).replace(/\0.*$/s, '')
    parts.push({ name, type: bytes[i + 2], subtype: bytes[i + 3], offset: view.getUint32(i + 4, true), size: view.getUint32(i + 8, true) })
  }
  return parts.length ? parts : null
}

/** Whether two tables lay the flash out alike: the same areas at the same places. */
export function sameLayout(a, b) {
  if (!a || !b || a.length !== b.length) return false
  return a.every((p, i) => p.type === b[i].type && p.subtype === b[i].subtype && p.offset === b[i].offset && p.size === b[i].size)
}

const SECTOR = 0x1000

/**
 * The bytes of `bytes` from `start` for up to `size`, without the erased (0xFF) tail, but
 * always to the end of a 4 KB sector (or of the area): what is erased is written, so no old
 * byte is left behind in a sector the write touches. Null if nothing is left.
 */
function slice(bytes, start, size) {
  const limit = Math.min(bytes.length, start + size)
  let end = limit
  while (end > start && bytes[end - 1] === 0xff) end--
  if (end <= start) return null
  end = Math.min(start + size, start + Math.ceil((end - start) / SECTOR) * SECTOR)
  return padded(bytes.subarray(start, Math.min(end, limit)), end - start)
}

/**
 * What to write from an image: { table, regions: [{ name, address, data }], kept: [names] },
 * or { error } when the image cannot be written this way. `kept` names the areas never
 * written (the settings area, the drive, any other data area). Regions are in address order
 * and never overlap a kept area.
 */
export function planImage(bytes) {
  const table = readPartitions(bytes)
  if (!table) return { error: 'no-table' }
  // Areas on whole sectors, after the table, never overlapping: what one area's write erases
  // can then never reach another.
  const sorted = [...table].sort((x, y) => x.offset - y.offset)
  const aligned = sorted.every((p) => p.offset % SECTOR === 0 && p.size % SECTOR === 0 && p.size > 0)
  const apart = sorted.every((p, i) => i === 0 || sorted[i - 1].offset + sorted[i - 1].size <= p.offset)
  const first = sorted[0].offset
  if (!aligned || !apart || first < TABLE_AT + SECTOR) return { error: 'bad-table' }
  const regions = []
  // The chip's bootloader and the table itself: everything before the first area.
  const head = slice(bytes, 0, first)
  if (head) regions.push({ name: 'bootloader', address: 0, data: head })
  const kept = []
  for (const p of sorted) {
    const writes = p.type === APP || (p.type === DATA && p.subtype === OTA_DATA)
    if (!writes) {
      kept.push(p.name)
      continue
    }
    if (p.type === DATA) {
      // The boot choice, as the image has it, erased tail and all: a blank one is a choice too.
      const data = bytes.subarray(p.offset, Math.min(bytes.length, p.offset + p.size))
      if (data.length) regions.push({ name: p.name, address: p.offset, data: padded(data, p.size) })
      continue
    }
    const data = slice(bytes, p.offset, p.size)
    if (data) regions.push({ name: p.name, address: p.offset, data })
  }
  if (!regions.some((r) => table.find((p) => p.name === r.name)?.type === APP)) return { error: 'no-app' }
  return { table, regions, kept }
}

/** `data` filled out to `size` with 0xFF, as erased flash reads. */
function padded(data, size) {
  if (data.length >= size) return data.subarray(0, size)
  const out = new Uint8Array(size).fill(0xff)
  out.set(data)
  return out
}

/** The area named `name` in `table`, or undefined. */
export const partition = (table, name) => table?.find((p) => p.name === name)

/** The drive area (FAT): the user_fs partition, or the table's first FAT area. */
export const driveOf = (table) => partition(table, 'user_fs') ?? table?.find((p) => p.type === DATA && p.subtype === 0x81)

/** How much of the drive's start `driveName` needs to find its name. */
export const DRIVE_HEAD = 0x8000

/**
 * The drive's name (its FAT volume label, CODEX, CODEBOT, CODEAIR or CIRCUITPY), from the
 * first DRIVE_HEAD bytes of the drive; null when there is none to read (blank, not FAT12/16,
 * or its root folder past those bytes). The firmware sets the name when it makes the drive.
 */
export function driveName(head) {
  if (!head || head.length < 512 || head[510] !== 0x55 || head[511] !== 0xaa) return null
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const sector = view.getUint16(11, true)
  const reserved = view.getUint16(14, true)
  const fats = head[16]
  const rootEntries = view.getUint16(17, true)
  const perFat = view.getUint16(22, true)
  if (!sector || !perFat || !rootEntries) return null // FAT32, or not FAT at all
  const root = (reserved + fats * perFat) * sector
  for (let i = root; i + 32 <= Math.min(head.length, root + rootEntries * 32); i += 32) {
    if (head[i] === 0) break
    if (head[i] === 0xe5 || head[i + 11] === 0x0f) continue // deleted, or a long name's piece
    if (head[i + 11] & 0x08) return new TextDecoder().decode(head.subarray(i, i + 11)).trim() || null
  }
  // The boot sector's own label, when the root folder has none.
  const label = new TextDecoder().decode(head.subarray(43, 54)).trim()
  return label && label !== 'NO NAME' ? label : null
}

/** Whether an app slot's first bytes hold an app (an ESP image starts with 0xE9). */
export const holdsApp = (first) => !!first && first[0] === 0xe9

/** Whether an image's plan leaves the boot choice blank, so a board starts its factory slot if that holds an app. */
export function bootChoiceBlank(plan) {
  const ota = plan?.regions?.find((r) => r.name === 'otadata')
  return !ota || ota.data.every((b) => b === 0xff)
}
