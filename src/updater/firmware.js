/**
 * The firmware BitsWorkbench offers, and what the updater knows of each
 * board in update mode (docs/firmware-updater.md).
 *
 * `public/firmware/firmware.json` lists, for each board, the latest image
 * Firia Labs built: { file, date: 'YYYY-MM-DD', size, sha256 }. An image is
 * written only if its SHA-256 matches the list. A board with no entry is
 * not offered an update. One marked `trial: true` has not been put on a real
 * board by this updater yet: it is offered on previews only (VITE_UPDATER=1). Builds are compared by date: the boards' version
 * strings (CodeX's "GA-050224", CodeBot's "6.1.0") can't be put in order.
 */

import { UPDATE_MODE_IDS } from '../device/targets.js'

const [S2_ROM, S3_JTAG] = UPDATE_MODE_IDS

/**
 * Each board in update mode: its chip, its USB ids and the name Chrome's list shows for it,
 * its drive's name, and the buttons that put it there.
 */
export const UPDATE_BOARDS = {
  codebot: { chip: 'ESP32-S2', usbFilter: S2_ROM, listed: 'ESP32-S2', label: 'CODEBOT', drives: [0x310000], hold: 'BTN-0', press: 'REBOOT', powerSwitch: true },
  codex: { chip: 'ESP32-S2', usbFilter: S2_ROM, listed: 'ESP32-S2', label: 'CODEX', drives: [0x180000, 0x310000, 0x170000], hold: 'U', press: 'RESET' },
  codeair: { chip: 'ESP32-S3', usbFilter: S3_JTAG, listed: 'USB JTAG/serial debug unit', label: 'CODEAIR', drives: [0x310000], hold: 'B0', press: 'RST' },
}

/** Every update-mode filter, for Chrome's list. */
export const UPDATE_FILTERS = UPDATE_MODE_IDS

export const FIRMWARE_LIST = 'firmware/firmware.json'

/** The list: { [boardId]: { file, date, size, sha256 } }, {} when there is none. */
export async function loadFirmwareList(base = import.meta.env?.BASE_URL ?? '/', fetchFn = fetch) {
  try {
    const res = await fetchFn(`${base}${FIRMWARE_LIST}`, { cache: 'no-cache' })
    if (!res.ok) return {}
    const list = await res.json()
    const out = {}
    for (const [board, e] of Object.entries(list?.boards ?? {})) {
      if (e?.trial && import.meta.env?.VITE_UPDATER !== '1') continue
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
