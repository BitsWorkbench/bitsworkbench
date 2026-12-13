/**
 * One update of one board in update mode: check it is the board chosen and
 * that the image fits it, then write the firmware areas only
 * (src/updater/image.js) and check them by MD5. Nothing is written until
 * every check has passed.
 *
 * The bootloader and partition table go last. An update cut short before
 * them leaves the board's table as it was, so Try again checks it as
 * before; one cut short during them leaves the table blank, and Try again
 * goes ahead only when the drive's name says it is the board chosen.
 */
import { TABLE_AT, readPartitions, planImage, sameLayout, driveOf, driveName, DRIVE_HEAD, holdsApp, bootChoiceBlank } from './image.js'
import { UPDATE_BOARDS } from './firmware.js'
import { FlashError } from './flasher.js'

const LABELS = Object.fromEntries(Object.entries(UPDATE_BOARDS).map(([id, b]) => [b.label, id]))

/** A reason the update stopped: `code`, and `board` when it is another board. */
export class UpdateStop extends Error {
  constructor(code, detail = {}) {
    super(code)
    this.code = code
    Object.assign(this, detail)
  }
}

/**
 * Update the board `boardId` through `flasher` (flasher.js, or the loopback one) with `image`.
 * `onStep(step)`: 'checking', 'writing', 'done'; `onProgress(fraction)` while writing.
 * Resolves when written and checked; throws UpdateStop or FlashError.
 */
export async function runUpdate({ boardId, flasher, image, onStep = () => {}, onProgress = () => {} }) {
  const board = UPDATE_BOARDS[boardId]
  onStep('checking')
  // The chip first: CodeAIR is the only ESP32-S3.
  const chip = (flasher.chip ?? '').toUpperCase()
  if (!chip.startsWith(board.chip)) {
    if (chip.startsWith('ESP32-S3')) throw new UpdateStop('wrong-board', { board: 'codeair' })
    if (chip.startsWith('ESP32-S2')) throw new UpdateStop('wrong-board', { board: 'codebot-or-codex' })
    // Some other chip, or one that didn't say: none of our boards.
    throw new UpdateStop('unknown-board')
  }
  const plan = planImage(image)
  if (plan.error) throw new UpdateStop('bad-image')

  const have = readPartitions(await flasher.read(TABLE_AT, 0xc00), 0)
  const blank = !have
  if (have && !sameLayout(have, plan.table)) throw new UpdateStop('old-layout')

  const drive = driveOf(have ?? plan.table)
  const name = drive ? driveName(await flasher.read(drive.offset, DRIVE_HEAD)) : null
  const named = LABELS[name]
  if (named && named !== boardId) throw new UpdateStop('wrong-board', { board: named })
  // A blank table (an update cut short at the very end) is trusted only with the board's own name on its drive.
  if (blank && named !== boardId) throw new UpdateStop('unknown-board')
  // A drive renamed (or still CIRCUITPY) is trusted only where no other board with this chip
  // has ever had its drive in the same place: there, only the name tells them apart.
  const shared = Object.entries(UPDATE_BOARDS).some(([id, b]) => id !== boardId && b.chip === board.chip && b.drives.includes(drive?.offset))
  if (named !== boardId && shared) throw new UpdateStop('unknown-board')

  // A blank boot choice starts the factory slot if it holds an app: such a board is not this design's to update.
  if (bootChoiceBlank(plan)) {
    const factory = plan.table.find((p) => p.type === 0x00 && p.subtype === 0x00)
    if (factory && holdsApp(await flasher.read(factory.offset, 16))) throw new UpdateStop('factory-app')
  }

  onStep('writing')
  const order = [...plan.regions.filter((r) => r.name !== 'bootloader'), ...plan.regions.filter((r) => r.name === 'bootloader')]
  await flasher.write(order, onProgress)
  await flasher.restart()
  onStep('done')
  return { written: order.map((r) => r.name), kept: plan.kept }
}

export { FlashError }
