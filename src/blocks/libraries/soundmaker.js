/**
 * CodeX's Sound maker library (blocks/libraries.js), a part of its own that
 * loads the first time something needs it: soundlib's tones, each an
 * instrument that plays in the background while the program carries on, its
 * pitch changed as it plays, and MP3 tracks played the same way, as the
 * Sounds Fun, Handball and Break Out missions do. The Sound category's
 * blocks, which wait while they play, stay the beginner's. Its words come
 * with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), so the app's own code stays in the first visit's part, unsplit.
 */

const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })
const str = (s) => ({ shadow: { type: 'text', fields: { TEXT: s } } })
const named = (name) => ({ SOUND: { name } })

/** Its category's blocks, and its "more" drawer's (toolbox entries). */
export const contents = [
  { kind: 'block', type: 'variables_set', fields: { VAR: { name: 'tone' } }, inputs: { VALUE: { block: { type: 'codex_sound_tone' } } } },
  { kind: 'block', type: 'codex_sound_play', fields: named('tone') },
  { kind: 'block', type: 'codex_sound_pitch', fields: named('tone'), inputs: { FREQ: num(440) } },
  { kind: 'block', type: 'codex_sound_stop', fields: named('tone') },
  { kind: 'block', type: 'variables_set', fields: { VAR: { name: 'track' } }, inputs: { VALUE: { block: { type: 'codex_sound_mp3', inputs: { FILE: str('sounds/funk') } } } } },
  { kind: 'block', type: 'codex_sound_play_loop', fields: named('track') },
]
// (An instrument and a track on their own, for a variable of another name.)
export const more = [
  { kind: 'block', type: 'codex_sound_tone' },
  { kind: 'block', type: 'codex_sound_mp3', inputs: { FILE: str('sounds/funk') } },
  { kind: 'block', type: 'codex_sound_glide', fields: named('tone'), inputs: { FREQ: num(880), SECS: num(1.5) } },
]

/** soundlib's instruments (Tone.aliases, and organ), each a wave shape. */
const INSTRUMENTS = ['trumpet', 'flute', 'recorder', 'violin', 'organ', 'noise']

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.codex_sound_tone.message0': '🎺 instrument %1',
    'block.codex_sound_tone.tooltip': 'A tone that plays in the background while your program carries on. Set a name to it, then play it, change its pitch and stop it. (In Python, tone = soundmaker.get_tone("trumpet").)',
    'block.codex_sound_tone.trumpet': 'trumpet',
    'block.codex_sound_tone.flute': 'flute',
    'block.codex_sound_tone.recorder': 'recorder',
    'block.codex_sound_tone.violin': 'violin',
    'block.codex_sound_tone.organ': 'organ',
    'block.codex_sound_tone.noise': 'noise',
    'block.codex_sound_play.message0': '▶️ play %1',
    'block.codex_sound_play.tooltip': 'Start an instrument or an MP3 track playing. It keeps playing while your program carries on, until you stop it. (In Python, tone.play().)',
    'block.codex_sound_play_loop.message0': '🔁 play track %1 over and over',
    'block.codex_sound_play_loop.tooltip': 'Play an MP3 track, starting again each time it ends, until you stop it. Only a track loops: an instrument plays on by itself until you stop it. (In Python, track.play(loop=True).)',
    'block.codex_sound_stop.message0': '⏹️ stop %1',
    'block.codex_sound_stop.tooltip': 'Stop an instrument or an MP3 track. (In Python, tone.stop().)',
    'block.codex_sound_pitch.message0': '🎵 set %1 pitch to %2 Hz',
    'block.codex_sound_pitch.tooltip': 'Change the note an instrument plays, even while it plays: 440 is the A above middle C, higher numbers are higher notes. (In Python, tone.set_pitch(440).)',
    'block.codex_sound_glide.message0': '〰️ glide %1 to %2 Hz over %3 seconds',
    'block.codex_sound_glide.tooltip': 'Slide an instrument\'s pitch smoothly to a new note, like a siren. (In Python, tone.glide(880, 1.5).)',
    'block.codex_sound_mp3.message0': '🎵 MP3 track %1 %2',
    'block.codex_sound_mp3.tooltip': 'An MP3 file on CodeX, to play in the background while your program carries on. Set a name to it, then play and stop it. (In Python, track = soundmaker.get_mp3("sounds/funk", play=False).)',
    'block.codex_sound_mp3.ready': 'ready to play',
    'block.codex_sound_mp3.playing': 'playing now',
  },
  es: {
    'block.codex_sound_tone.message0': '🎺 instrumento %1',
    'block.codex_sound_tone.tooltip': 'Un tono que suena de fondo mientras tu programa continúa. Asígnalo a un nombre, y luego tócalo, cambia su tono y detenlo. (En Python, tone = soundmaker.get_tone("trumpet").)',
    'block.codex_sound_tone.trumpet': 'trompeta',
    'block.codex_sound_tone.flute': 'flauta',
    'block.codex_sound_tone.recorder': 'flauta dulce',
    'block.codex_sound_tone.violin': 'violín',
    'block.codex_sound_tone.organ': 'órgano',
    'block.codex_sound_tone.noise': 'ruido',
    'block.codex_sound_play.message0': '▶️ tocar %1',
    'block.codex_sound_play.tooltip': 'Empieza a sonar un instrumento o una pista MP3. Sigue sonando mientras tu programa continúa, hasta que lo detengas. (En Python, tone.play().)',
    'block.codex_sound_play_loop.message0': '🔁 tocar la pista %1 una y otra vez',
    'block.codex_sound_play_loop.tooltip': 'Toca una pista MP3, volviendo a empezar cada vez que termina, hasta que la detengas. Solo una pista se repite: un instrumento sigue sonando solo hasta que lo detengas. (En Python, track.play(loop=True).)',
    'block.codex_sound_stop.message0': '⏹️ detener %1',
    'block.codex_sound_stop.tooltip': 'Detiene un instrumento o una pista MP3. (En Python, tone.stop().)',
    'block.codex_sound_pitch.message0': '🎵 poner el tono de %1 a %2 Hz',
    'block.codex_sound_pitch.tooltip': 'Cambia la nota que toca un instrumento, incluso mientras suena: 440 es el La sobre el Do central, los números más altos son notas más agudas. (En Python, tone.set_pitch(440).)',
    'block.codex_sound_glide.message0': '〰️ deslizar %1 a %2 Hz en %3 segundos',
    'block.codex_sound_glide.tooltip': 'Desliza suavemente el tono de un instrumento a una nota nueva, como una sirena. (En Python, tone.glide(880, 1.5).)',
    'block.codex_sound_mp3.message0': '🎵 pista MP3 %1 %2',
    'block.codex_sound_mp3.tooltip': 'Un archivo MP3 en CodeX, para tocar de fondo mientras tu programa continúa. Asígnalo a un nombre, y luego tócalo y detenlo. (En Python, track = soundmaker.get_mp3("sounds/funk", play=False).)',
    'block.codex_sound_mp3.ready': 'lista para tocar',
    'block.codex_sound_mp3.playing': 'sonando ya',
  },
}

/** Define its blocks and their Python, with the kit's defineBlocks, value, Order, t and need. */
export function install({ defineBlocks, value, Order, t, need }) {
  const sound = () => need('codex', 'colors', 'soundlib')
  const which = { type: 'field_variable', name: 'SOUND', variable: 'tone' }
  // A call on the instrument or track a variable holds.
  const call = (type, args, python) => ({
    json: { type, args0: [which, ...args], inputsInline: true, previousStatement: null, nextStatement: null, style: 'soundmaker_blocks' },
    python: (block, gen) => {
      sound()
      return `${gen.getVariableName(block.getFieldValue('SOUND'))}.${python(block, gen)}\n`
    },
  })
  const hz = { type: 'input_value', name: 'FREQ', check: 'Number' }
  defineBlocks([
    {
      json: {
        type: 'codex_sound_tone',
        args0: [{ type: 'field_dropdown', name: 'INSTRUMENT', options: INSTRUMENTS.map((i) => [t(`block.codex_sound_tone.${i}`), i]) }],
        output: null,
        style: 'soundmaker_blocks',
      },
      python: (block) => {
        sound()
        return [`soundmaker.get_tone('${block.getFieldValue('INSTRUMENT')}')`, Order.FUNCTION_CALL]
      },
    },
    {
      json: {
        type: 'codex_sound_mp3',
        args0: [
          { type: 'input_value', name: 'FILE', check: 'String' },
          {
            type: 'field_dropdown',
            name: 'PLAY',
            options: [
              [t('block.codex_sound_mp3.ready'), 'False'],
              [t('block.codex_sound_mp3.playing'), 'True'],
            ],
          },
        ],
        inputsInline: true,
        output: null,
        style: 'soundmaker_blocks',
      },
      python: (block, gen) => {
        sound()
        // Left out, soundlib starts the track playing (get_mp3's play=True).
        const ready = block.getFieldValue('PLAY') === 'False' ? ', play=False' : ''
        return [`soundmaker.get_mp3(${value(gen, block, 'FILE', "'sounds/funk'")}${ready})`, Order.FUNCTION_CALL]
      },
      signature: ['filename', 'play'],
    },
    call('codex_sound_play', [], () => 'play()'),
    call('codex_sound_play_loop', [], () => 'play(loop=True)'),
    call('codex_sound_stop', [], () => 'stop()'),
    call('codex_sound_pitch', [hz], (b, gen) => `set_pitch(${value(gen, b, 'FREQ', '440')})`),
    call('codex_sound_glide', [hz, { type: 'input_value', name: 'SECS', check: 'Number' }], (b, gen) => `glide(${value(gen, b, 'FREQ', '880')}, ${value(gen, b, 'SECS', '1')})`),
  ])
}
