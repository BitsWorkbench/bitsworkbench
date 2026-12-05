/**
 * CodeAIR's Camera library (blocks/libraries.js), a part of its own that
 * loads the first time something needs it: taking a picture, and asking
 * whether a fresh one is ready, as the Reconnaissance and Machine Vision
 * missions do. What a program does with the picture's pixels (bitmaps,
 * shifts and masks, a vision model) stays Python. Its words come with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), so the app's own code stays in the first visit's part, unsplit.
 */

/** Its category's blocks, and its "more" drawer's (toolbox entries). */
export const contents = [
  { kind: 'block', type: 'codeair_camera_take' },
  { kind: 'block', type: 'codeair_camera_ready' },
]
export const more = []

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.codeair_camera_take.message0': '📷 take a picture',
    'block.codeair_camera_take.tooltip': 'Snap a picture with the camera underneath CodeAIR, 160 by 120 pixels. Set a name to it, then send it to the data panel or look at its pixels. (In Python, frame = camera.take().)',
    'block.codeair_camera_ready.message0': '📷 a fresh picture is ready',
    'block.codeair_camera_ready.tooltip': 'True when the camera has a new picture to take, so you never look at the same one twice. (In Python, camera.frame_available.)',
  },
  es: {
    'block.codeair_camera_take.message0': '📷 tomar una foto',
    'block.codeair_camera_take.tooltip': 'Toma una foto con la cámara de debajo de CodeAIR, de 160 por 120 píxeles. Asígnala a un nombre y luego envíala al panel de datos o mira sus píxeles. (En Python, frame = camera.take().)',
    'block.codeair_camera_ready.message0': '📷 hay una foto nueva lista',
    'block.codeair_camera_ready.tooltip': 'Verdadero cuando la cámara tiene una foto nueva para tomar, así nunca miras la misma dos veces. (En Python, camera.frame_available.)',
  },
}

/** Define its blocks and their Python, with the kit's defineBlocks, Order and need. */
export function install({ defineBlocks, Order, need }) {
  const air = () => need('codeair', 'colors')
  defineBlocks([
    {
      json: { type: 'codeair_camera_take', output: null, style: 'camera_blocks' },
      python: () => {
        air()
        return ['camera.take()', Order.FUNCTION_CALL]
      },
    },
    {
      json: { type: 'codeair_camera_ready', output: 'Boolean', style: 'camera_blocks' },
      python: () => {
        air()
        return ['camera.frame_available', Order.MEMBER]
      },
    },
  ])
}
