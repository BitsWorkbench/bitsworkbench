/**
 * The firmware BitsWorkbench offers, and what the updater knows of each
 * board in update mode (docs/firmware-updater.md).
 *
 * `public/firmware/firmware.json` lists, for each board, the latest image
 * Firia Labs built: { file, date: 'YYYY-MM-DD', size, sha256 }. An image is
 * written only if its SHA-256 matches the list. A board with no entry is
 * not offered an update. Builds are compared by date: the boards' version
 * strings (CodeX's "GA-050224", CodeBot's "6.1.0") can't be put in order.
 */

/** Each board in update mode: its chip, how Chrome lists it, and its drive's name. */
export const UPDATE_BOARDS = {
  codebot: { chip: 'ESP32-S2', usbFilter: { usbVendorId: 0x303a, usbProductId: 0x0002 }, label: 'CODEBOT', buttons: ['BTN-0', 'REBOOT'], powerSwitch: true },
  codex: { chip: 'ESP32-S2', usbFilter: { usbVendorId: 0x303a, usbProductId: 0x0002 }, label: 'CODEX', buttons: ['U', 'RESET'] },
  codeair: { chip: 'ESP32-S3', usbFilter: { usbVendorId: 0x303a, usbProductId: 0x1001 }, label: 'CODEAIR', buttons: ['B0', 'RST'] },
}

/** Every update-mode filter, for Chrome's list. */
export const UPDATE_FILTERS = [...new Map(Object.values(UPDATE_BOARDS).map((b) => [JSON.stringify(b.usbFilter), b.usbFilter])).values()]

export const FIRMWARE_LIST = 'firmware/firmware.json'

/** The list: { [boardId]: { file, date, size, sha256 } }, {} when there is none. */
export async function loadFirmwareList(base = import.meta.env?.BASE_URL ?? '/', fetchFn = fetch) {
  try {
    const res = await fetchFn(`${base}${FIRMWARE_LIST}`, { cache: 'no-cache' })
    if (!res.ok) return {}
    const list = await res.json()
    const out = {}
    for (const [board, e] of Object.entries(list?.boards ?? {})) {
      if (UPDATE_BOARDS[board] && typeof e?.file === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(e.date ?? '') && /^[0-9a-f]{64}$/.test(e.sha256 ?? '')) out[board] = e
    }
    return out
  } catch {
    return {}
  }
}

/** The image for `entry`, checked against its SHA-256: Uint8Array, or throws { code: 'fetch' | 'hash' }. */
export async function fetchImage(entry, base = import.meta.env?.BASE_URL ?? '/', fetchFn = fetch) {
  let bytes
  try {
    const res = await fetchFn(`${base}firmware/${entry.file}`)
    if (!res.ok) throw new Error(String(res.status))
    bytes = new Uint8Array(await res.arrayBuffer())
  } catch (err) {
    throw Object.assign(new Error('fetch'), { code: 'fetch', cause: err })
  }
  const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('')
  if (digest !== entry.sha256) throw Object.assign(new Error('hash'), { code: 'hash' })
  return bytes
}

/**
 * Whether the board's firmware, from its startup message ({ version, date }), is older than
 * `entry`: true, false, or null when its date can't be read.
 */
export function isOlder(firmware, entry) {
  const d = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(firmware?.date ?? '')
  if (!d || !entry) return null
  const have = `${d[1]}-${d[2].padStart(2, '0')}-${d[3].padStart(2, '0')}`
  return have < entry.date
}
