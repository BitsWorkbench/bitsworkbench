/**
 * The flasher: what the updater asks of a board in its bootloader mode,
 * behind one small interface so the tests can stand in a board of their own
 * (loopback-flasher.js), as the device code does with its loopback board.
 *
 *   const f = await openFlasher(port)      // port: a Web Serial port, already chosen
 *   f.chip                                 // 'ESP32-S2', 'ESP32-S3', ...
 *   await f.read(address, size)            // Uint8Array
 *   await f.write(regions, onProgress)     // regions: [{ address, data }]; checks each by MD5
 *   await f.restart()                      // leaves bootloader mode, if the chip can
 *   await f.close()
 *
 * The real one is Espressif's esptool-js (Apache-2.0). It loads its small
 * flasher program into the chip's memory and talks to that; the chip's own
 * bootloader, in read-only memory, is never written, so a write cut short
 * can always be done again. Nothing here erases the whole flash, and the
 * flash mode, speed and size are left as the image's bootloader has them.
 */
import { md5 } from './md5.js'

/** A failure the updater has words for: `code` is one of the updater's reasons. */
export class FlashError extends Error {
  constructor(code, cause) {
    super(code)
    this.code = code
    this.cause = cause
  }
}

/** Open a flasher on `port`, a board already in bootloader mode. */
export async function openFlasher(port) {
  // Loaded only when an update starts: most visitors never update a board.
  const { ESPLoader, Transport } = await import('esptool-js')
  const transport = new Transport(port, false)
  const quiet = { clean() {}, writeLine() {}, write() {} }
  const loader = new ESPLoader({ transport, baudrate: 115200, terminal: quiet })
  try {
    // The board is in bootloader mode already (its buttons): no reset on the way in.
    await loader.main('no_reset')
  } catch (err) {
    await transport.disconnect().catch(() => {})
    // A port another tab has open can't be opened here.
    throw new FlashError(/failed to open|already open|InvalidStateError/i.test(`${err?.name} ${err?.message}`) ? 'busy' : 'no-sync', err)
  }
  const chip = loader.chip?.CHIP_NAME ?? ''
  return {
    chip,
    async read(address, size) {
      try {
        return await loader.readFlash(address, size)
      } catch (err) {
        throw new FlashError(gone(err) ? 'gone' : 'read', err)
      }
    },
    async write(regions, onProgress = () => {}) {
      const total = regions.reduce((n, r) => n + r.data.length, 0)
      const before = regions.map((r, i) => regions.slice(0, i).reduce((n, x) => n + x.data.length, 0))
      try {
        await loader.writeFlash({
          fileArray: regions.map((r) => ({ data: r.data, address: r.address })),
          flashMode: 'keep',
          flashFreq: 'keep',
          flashSize: 'keep',
          eraseAll: false,
          compress: true,
          reportProgress: (i, written, size) => onProgress((before[i] + (written / size) * regions[i].data.length) / total),
          calculateMD5Hash: (image) => md5(image),
        })
      } catch (err) {
        // esptool-js's words when the board's MD5 isn't the image's (not a timeout asking for one).
        if (/does not match/i.test(String(err?.message ?? err))) throw new FlashError('mismatch', err)
        throw new FlashError(gone(err) ? 'gone' : 'write', err)
      }
    },
    async restart() {
      await loader.after('hard_reset').catch(() => {})
    },
    async close() {
      await transport.disconnect().catch(() => {})
    },
  }
}

/** Whether an error is the board going away (the cable pulled, the board reset). */
function gone(err) {
  return /disconnect|device has been lost|NetworkError|port is closed|not open/i.test(String(err?.message ?? err))
}
