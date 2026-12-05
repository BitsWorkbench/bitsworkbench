/**
 * CodeAIR's Data pipe library (blocks/libraries.js), a part of its own that
 * loads the first time something needs it: sending a picture or a value to
 * chart to the data panel, and choosing where the pipe sends them (the data
 * panel, the flight recorder or its log file), as the Attitude Control,
 * Reconnaissance and Machine Vision missions do. Its words come with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), so the app's own code stays in the first visit's part, unsplit.
 */

const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })
const str = (s) => ({ shadow: { type: 'text', fields: { TEXT: s } } })

/** Its category's blocks, and its "more" drawer's (toolbox entries). */
export const contents = [
  { kind: 'block', type: 'codeair_pipe_image' },
  { kind: 'block', type: 'codeair_pipe_chart', inputs: { NAME: str('Altitude'), VALUE: num(0) } },
  { kind: 'block', type: 'codeair_pipe_connect' },
]
export const more = [{ kind: 'block', type: 'codeair_pipe_chart_series', inputs: { NAME: str('Position'), SERIES: str('x'), VALUE: num(0) } }]

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.codeair_pipe_image.message0': '🖼️ send picture %1 to the data panel',
    'block.codeair_pipe_image.tooltip': 'Show a picture on the data panel: one the camera took, or one you drew. Left empty, it takes a fresh picture and sends that. (In Python, pipe.image(frame).)',
    'block.codeair_pipe_chart.message0': '📈 chart %1 add %2',
    'block.codeair_pipe_chart.tooltip': 'Add a number to a chart on the data panel, as a new point on its line. Each new title makes a new chart. (In Python, pipe.chart("Altitude", z).)',
    'block.codeair_pipe_chart_series.message0': '📈 chart %1 line %2 add %3',
    'block.codeair_pipe_chart_series.tooltip': 'Add a number to one of several lines on the same chart: each line has its own name, such as x, y and z. (In Python, pipe.chart("Position", x, series="x").)',
    'block.codeair_pipe_connect.message0': '🔌 send data to %1',
    'block.codeair_pipe_connect.tooltip': 'Where the pictures and charts go from now on: the data panel, the flight recorder (to read in the flight report), or the flight log file on the SD card. The flight recorder and its log file are there only inside a flight plan: send data back to the data panel before it ends. (In Python, pipe.connect(rec).)',
    'block.codeair_pipe_connect.panel': 'the data panel',
    'block.codeair_pipe_connect.recorder': 'the flight recorder',
    'block.codeair_pipe_connect.log_file': 'the flight log file',
  },
  es: {
    'block.codeair_pipe_image.message0': '🖼️ enviar la foto %1 al panel de datos',
    'block.codeair_pipe_image.tooltip': 'Muestra una foto en el panel de datos: una que tomó la cámara, o una que dibujaste. Vacío, toma una foto nueva y la envía. (En Python, pipe.image(frame).)',
    'block.codeair_pipe_chart.message0': '📈 gráfica %1 añadir %2',
    'block.codeair_pipe_chart.tooltip': 'Añade un número a una gráfica del panel de datos, como un punto nuevo en su línea. Cada título nuevo crea una gráfica nueva. (En Python, pipe.chart("Altitude", z).)',
    'block.codeair_pipe_chart_series.message0': '📈 gráfica %1 línea %2 añadir %3',
    'block.codeair_pipe_chart_series.tooltip': 'Añade un número a una de varias líneas de la misma gráfica: cada línea tiene su nombre, como x, y y z. (En Python, pipe.chart("Position", x, series="x").)',
    'block.codeair_pipe_connect.message0': '🔌 enviar datos a %1',
    'block.codeair_pipe_connect.tooltip': 'Adónde van las fotos y las gráficas a partir de ahora: el panel de datos, la caja negra (para leerlas en el informe de vuelo) o el archivo del registro de vuelo en la tarjeta SD. La caja negra y su archivo solo existen dentro de un plan de vuelo: vuelve a enviar los datos al panel antes de que termine. (En Python, pipe.connect(rec).)',
    'block.codeair_pipe_connect.panel': 'el panel de datos',
    'block.codeair_pipe_connect.recorder': 'la caja negra',
    'block.codeair_pipe_connect.log_file': 'el archivo del registro de vuelo',
  },
}

/** A recorder's name as Python writes one, '' for none. */
const NAME = /^([A-Za-z_]\w*)?$/

/** The names `with recorder as <name>:` gives the recorder anywhere in a program. */
const recorderNames = (source) => new Set([...source.matchAll(/^[ \t]*with[ \t]+recorder[ \t]+as[ \t]+([A-Za-z_]\w*)[ \t]*:/gm)].map((m) => m[1]))

/** Define its blocks and their Python, with the kit's defineBlocks, value, t, need and Blockly. */
export function install({ defineBlocks, value, t, need, Blockly }) {
  /**
   * The connect block's name for the recorder, kept with the block: the name
   * the program wrote (`pipe.connect(rec)`, `rec` being what its flight plan
   * calls the recorder), so its Python comes back as written. A block from
   * the palette has none kept, and writes the name of the flight plan it is
   * in, else `recorder`.
   */
  // A mutator to Blockly (it keeps extra state), with no mutator UI.
  Blockly.Extensions.registerMutator('codeair_pipe_recorder_name', {
    recorderName_: undefined,
    saveExtraState() {
      return this.recorderName_ ? { recorder: this.recorderName_ } : null
    },
    loadExtraState(state) {
      const name = state?.recorder
      this.recorderName_ = typeof name === 'string' && NAME.test(name) && name ? name : undefined
    },
  })
  const air = () => need('codeair', 'colors')
  defineBlocks([
    {
      json: {
        type: 'codeair_pipe_image',
        args0: [{ type: 'input_value', name: 'IMAGE' }],
        previousStatement: null,
        nextStatement: null,
        style: 'data_pipe_blocks',
      },
      python: (block, gen) => {
        air()
        return `pipe.image(${value(gen, block, 'IMAGE', 'camera.take()')})\n`
      },
    },
    {
      json: {
        type: 'codeair_pipe_chart',
        args0: [
          { type: 'input_value', name: 'NAME', check: 'String' },
          { type: 'input_value', name: 'VALUE', check: 'Number' },
        ],
        inputsInline: true,
        previousStatement: null,
        nextStatement: null,
        style: 'data_pipe_blocks',
      },
      python: (block, gen) => {
        air()
        return `pipe.chart(${value(gen, block, 'NAME', "'Chart'")}, ${value(gen, block, 'VALUE', '0')})\n`
      },
      signature: ['chart_name', 'value'],
    },
    {
      json: {
        type: 'codeair_pipe_chart_series',
        args0: [
          { type: 'input_value', name: 'NAME', check: 'String' },
          { type: 'input_value', name: 'SERIES', check: 'String' },
          { type: 'input_value', name: 'VALUE', check: 'Number' },
        ],
        inputsInline: true,
        previousStatement: null,
        nextStatement: null,
        style: 'data_pipe_blocks',
      },
      python: (block, gen) => {
        air()
        const name = value(gen, block, 'NAME', "'Chart'")
        return `pipe.chart(${name}, ${value(gen, block, 'VALUE', '0')}, series=${value(gen, block, 'SERIES', "'x'")})\n`
      },
      signature: ['chart_name', 'value', 'series'],
    },
    {
      json: {
        type: 'codeair_pipe_connect',
        args0: [
          {
            type: 'field_dropdown',
            name: 'DEST',
            options: ['panel', 'recorder', 'log_file'].map((d) => [t(`block.codeair_pipe_connect.${d}`), d]),
          },
        ],
        previousStatement: null,
        nextStatement: null,
        style: 'data_pipe_blocks',
        mutator: 'codeair_pipe_recorder_name',
      },
      python: (block) => {
        air()
        const dest = block.getFieldValue('DEST')
        if (dest === 'panel') return 'pipe.connect()\n'
        if (dest === 'log_file') return 'pipe.connect(recorder.log_file)\n'
        // The name the program wrote; else, in a flight plan, the name it gives the recorder (`rec`); else its own.
        let plan = block.getSurroundParent()
        while (plan && plan.type !== 'codeair_safe_flight') plan = plan.getSurroundParent()
        return `pipe.connect(${block.recorderName_ || plan?.recorderName?.() || 'recorder'})\n`
      },
    },
  ])
}

/** The way back from Python where a block's Python is not one fixed shape (convert/to-blocks.js). */
export const convert = {
  statements: {
    /**
     * `pipe.connect(rec)`, where the program's flight plan is `with recorder as rec:`
     * (inside it, or in a function it calls): the connect block to the flight
     * recorder, keeping the name. `pipe.connect(recorder)` is its pattern.
     */
    ExpressionStatement(s) {
      const call = s.children.length === 1 ? s.children[0] : null
      if (call?.name !== 'CallExpression') return null
      const [callee, list] = call.children
      const [object, dot, method] = callee?.children || []
      if (callee?.name !== 'MemberExpression' || object?.text !== 'pipe' || dot?.name !== '.' || method?.text !== 'connect') return null
      if (list?.name !== 'ArgList' || !this.pats.shadows.codeair_pipe_connect) return null
      const args = list.children.filter((c) => c.name !== '(' && c.name !== ')' && c.name !== ',')
      if (args.length !== 1 || args[0].name !== 'VariableName' || !recorderNames(this.source).has(args[0].text)) return null
      return { type: 'codeair_pipe_connect', fields: { DEST: 'recorder' }, extraState: { recorder: args[0].text } }
    },
  },
}
