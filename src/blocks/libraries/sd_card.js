/**
 * CodeAIR's SD card library (blocks/libraries.js), a part of its own that
 * loads the first time something needs it: mounting the card, so a program
 * can read and write files under /sd (a flight log, a picture, a vision
 * model), and asking whether it is ready. Its words come with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), so the app's own code stays in the first visit's part, unsplit.
 */

/** Its category's blocks, and its "more" drawer's (toolbox entries). */
export const contents = [
  { kind: 'block', type: 'codeair_sd_mount' },
  { kind: 'block', type: 'codeair_sd_ready' },
]
export const more = [{ kind: 'block', type: 'codeair_sd_unmount' }]

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.codeair_sd_mount.message0': '💾 mount the SD card',
    'block.codeair_sd_mount.tooltip': 'Get the SD card ready, so files under /sd can be read and written. True if it worked, False if there is no card. (In Python, stat = sdcard.mount().)',
    'block.codeair_sd_ready.message0': '💾 the SD card is ready',
    'block.codeair_sd_ready.tooltip': 'True when the SD card is mounted and can be read. (In Python, sdcard.is_ready().)',
    'block.codeair_sd_unmount.message0': '💾 unmount the SD card',
    'block.codeair_sd_unmount.tooltip': 'Finish writing to the SD card and let it go, so it is safe to take out. (In Python, sdcard.umount().)',
  },
  es: {
    'block.codeair_sd_mount.message0': '💾 montar la tarjeta SD',
    'block.codeair_sd_mount.tooltip': 'Prepara la tarjeta SD, para leer y escribir archivos en /sd. Verdadero si funcionó, Falso si no hay tarjeta. (En Python, stat = sdcard.mount().)',
    'block.codeair_sd_ready.message0': '💾 la tarjeta SD está lista',
    'block.codeair_sd_ready.tooltip': 'Verdadero cuando la tarjeta SD está montada y se puede leer. (En Python, sdcard.is_ready().)',
    'block.codeair_sd_unmount.message0': '💾 desmontar la tarjeta SD',
    'block.codeair_sd_unmount.tooltip': 'Termina de escribir en la tarjeta SD y suéltala, para sacarla sin peligro. (En Python, sdcard.umount().)',
  },
}

/** Define its blocks and their Python, with the kit's defineBlocks, Order and need. */
export function install({ defineBlocks, Order, need }) {
  const air = () => need('codeair', 'colors')
  defineBlocks([
    {
      json: { type: 'codeair_sd_mount', output: 'Boolean', style: 'sd_card_blocks' },
      python: () => {
        air()
        return ['sdcard.mount()', Order.FUNCTION_CALL]
      },
    },
    {
      json: { type: 'codeair_sd_ready', output: 'Boolean', style: 'sd_card_blocks' },
      python: () => {
        air()
        return ['sdcard.is_ready()', Order.FUNCTION_CALL]
      },
    },
    {
      json: { type: 'codeair_sd_unmount', previousStatement: null, nextStatement: null, style: 'sd_card_blocks' },
      python: () => {
        air()
        return 'sdcard.umount()\n'
      },
    },
  ])
}
