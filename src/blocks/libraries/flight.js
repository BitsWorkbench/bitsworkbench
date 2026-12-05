/**
 * CodeAIR's Flight library (blocks/libraries.js), a part of its own that loads
 * the first time something needs it: what the later missions fly with, past
 * the Fly category's fly-a-distance blocks. Velocity flight (start moving,
 * start turning, stop and hover, flying on or off), the flight controller's
 * sensor data (`get_data` and its sensor groups, as named values), and the
 * flight recorder's log and report. Its words come with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), so the app's own code stays in the first visit's part, unsplit.
 */

const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })
const group = (name) => ({ shadow: { type: 'codeair_sensor_group', fields: { GROUP: name } } })

/** Its category's blocks, and its "more" drawer's (toolbox entries). */
export const contents = [
  { kind: 'block', type: 'codeair_flying', inputs: { ON: { shadow: { type: 'logic_boolean', fields: { BOOL: 'TRUE' } } } } },
  { kind: 'block', type: 'codeair_start_move', inputs: { VEL: num(0.2) } },
  { kind: 'block', type: 'codeair_start_turn', inputs: { RATE: num(72) } },
  { kind: 'block', type: 'codeair_stop' },
  { kind: 'block', type: 'codeair_flight_data', inputs: { GROUP: group('RANGERS') } },
  { kind: 'block', type: 'codeair_rec_log', inputs: { MSG: { shadow: { type: 'text', fields: { TEXT: '' } } } } },
  { kind: 'block', type: 'codeair_print_report' },
]
export const more = [{ kind: 'block', type: 'codeair_start_linear', inputs: { X: num(0.2), Y: num(0), Z: num(0), YAW: num(0) } }]

/** The flight controller's sensor groups (flight.py), each the tuple of what it reads. */
const GROUPS = ['RANGERS', 'STATE_EST_POS', 'STATE_EST_VEL', 'ATTITUDE', 'GYRO', 'ACCEL', 'MAG', 'FLOW', 'BAROMETER']

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.codeair_flying.message0': '🔑 ready to fly %1',
    'block.codeair_flying.tooltip': 'True lets the motors run: wait a second after it before you take off, so CodeAIR knows which way is up. False keeps them off. (In Python, fly.enable_flying(True).)',
    'block.codeair_start_move.message0': '🚁 start moving %1 at %2 m/s',
    'block.codeair_start_move.tooltip': 'Start moving and keep going while the program carries on, until you stop or change direction. (In Python, fly.start_forward(0.2).)',
    'block.codeair_start_turn.message0': '🔄 start turning %1 at %2 degrees per second',
    'block.codeair_start_turn.tooltip': 'Start spinning on the spot and keep turning while the program carries on, until you stop. (In Python, fly.start_turn_left(72).)',
    'block.codeair_stop.message0': '🛑 stop and hover',
    'block.codeair_stop.tooltip': 'Stop moving or turning, and hold still in the air. (In Python, fly.stop().)',
    'block.codeair_start_linear.message0': '🚁 start moving forward %1 left %2 up %3 m/s, turning %4 degrees per second',
    'block.codeair_start_linear.tooltip': 'Move in any direction at once: a negative speed goes back, right or down, and a negative turn goes right. (In Python, fly.start_linear_motion(0.2, 0, 0).)',
    'block.codeair_flight_data.message0': '📡 flight data %1 %2',
    'block.codeair_flight_data.tooltip': 'What the flight controller measures, as a tuple: set several names from it at once. "Now, or None" does not wait, and gives None until the first reading arrives. (In Python, get_data(RANGERS).)',
    'block.codeair_flight_data.wait': 'wait for it',
    'block.codeair_flight_data.now': 'now, or None',
    'block.codeair_sensor_group.tooltip': 'Which sensors to read. A variable holding your own tuple of log names can go here instead.',
    'block.codeair_sensor_group.RANGERS': 'rangers: front, up, down (mm)',
    'block.codeair_sensor_group.STATE_EST_POS': 'position: x, y, z (m), yaw',
    'block.codeair_sensor_group.STATE_EST_VEL': 'velocity: x, y, z (m/s)',
    'block.codeair_sensor_group.ATTITUDE': 'attitude: roll, pitch, yaw',
    'block.codeair_sensor_group.GYRO': 'gyro: x, y, z',
    'block.codeair_sensor_group.ACCEL': 'accelerometer: x, y, z',
    'block.codeair_sensor_group.MAG': 'magnetometer: x, y, z',
    'block.codeair_sensor_group.FLOW': 'optical flow: x, y',
    'block.codeair_sensor_group.BAROMETER': 'barometer: altitude, temperature, pressure',
    'block.codeair_rec_log.message0': '📝 log %1',
    'block.codeair_rec_log.tooltip': 'Write a line in the flight recorder\'s log, to read in the flight report after you land. (In Python, rec.log("Took off") in a flight plan.)',
    'block.codeair_print_report.message0': '📋 print the flight report',
    'block.codeair_print_report.tooltip': 'Print what the flight recorder logged on the last flight. (In Python, recorder.print_report().)',
  },
  es: {
    'block.codeair_flying.message0': '🔑 listo para volar %1',
    'block.codeair_flying.tooltip': 'Verdadero deja girar los motores: espera un segundo antes de despegar, para que CodeAIR sepa dónde es arriba. Falso los mantiene apagados. (En Python, fly.enable_flying(True).)',
    'block.codeair_start_move.message0': '🚁 empezar a moverse %1 a %2 m/s',
    'block.codeair_start_move.tooltip': 'Empieza a moverse y sigue mientras el programa continúa, hasta que pares o cambies de dirección. (En Python, fly.start_forward(0.2).)',
    'block.codeair_start_turn.message0': '🔄 empezar a girar %1 a %2 grados por segundo',
    'block.codeair_start_turn.tooltip': 'Empieza a girar en el sitio y sigue mientras el programa continúa, hasta que pares. (En Python, fly.start_turn_left(72).)',
    'block.codeair_stop.message0': '🛑 parar y mantenerse en el aire',
    'block.codeair_stop.tooltip': 'Deja de moverse o girar, y quédate quieto en el aire. (En Python, fly.stop().)',
    'block.codeair_start_linear.message0': '🚁 empezar a moverse adelante %1 a la izquierda %2 arriba %3 m/s, girando %4 grados por segundo',
    'block.codeair_start_linear.tooltip': 'Muévete en cualquier dirección a la vez: una velocidad negativa va atrás, a la derecha o abajo, y un giro negativo va a la derecha. (En Python, fly.start_linear_motion(0.2, 0, 0).)',
    'block.codeair_flight_data.message0': '📡 datos de vuelo %1 %2',
    'block.codeair_flight_data.tooltip': 'Lo que mide el controlador de vuelo, como una tupla: asigna varios nombres a la vez con ella. "Ahora, o None" no espera, y da None hasta que llega la primera lectura. (En Python, get_data(RANGERS).)',
    'block.codeair_flight_data.wait': 'esperando el dato',
    'block.codeair_flight_data.now': 'ahora, o None',
    'block.codeair_sensor_group.tooltip': 'Qué sensores leer. Aquí puede ir en su lugar una variable con tu propia tupla de nombres de registro.',
    'block.codeair_sensor_group.RANGERS': 'telémetros: delante, arriba, abajo (mm)',
    'block.codeair_sensor_group.STATE_EST_POS': 'posición: x, y, z (m), guiñada',
    'block.codeair_sensor_group.STATE_EST_VEL': 'velocidad: x, y, z (m/s)',
    'block.codeair_sensor_group.ATTITUDE': 'actitud: alabeo, cabeceo, guiñada',
    'block.codeair_sensor_group.GYRO': 'giroscopio: x, y, z',
    'block.codeair_sensor_group.ACCEL': 'acelerómetro: x, y, z',
    'block.codeair_sensor_group.MAG': 'magnetómetro: x, y, z',
    'block.codeair_sensor_group.FLOW': 'flujo óptico: x, y',
    'block.codeair_sensor_group.BAROMETER': 'barómetro: altitud, temperatura, presión',
    'block.codeair_rec_log.message0': '📝 anotar %1',
    'block.codeair_rec_log.tooltip': 'Escribe una línea en el registro de la caja negra, para leerla en el informe de vuelo al aterrizar. (En Python, rec.log("Despegué") en un plan de vuelo.)',
    'block.codeair_print_report.message0': '📋 imprimir el informe de vuelo',
    'block.codeair_print_report.tooltip': 'Imprime lo que la caja negra anotó en el último vuelo. (En Python, recorder.print_report().)',
  },
}

/** Whether a Python number's text is zero (`0`, `0.0`). */
const isZero = (text) => /^-?0*\.?0*$/.test(text) && /0/.test(text)

/** A recorder's name as Python writes one, '' for none. */
const NAME = /^([A-Za-z_]\w*)?$/

/** The names `with recorder as <name>:` gives the recorder anywhere in a program. */
const recorderNames = (source) => new Set([...source.matchAll(/^[ \t]*with[ \t]+recorder[ \t]+as[ \t]+([A-Za-z_]\w*)[ \t]*:/gm)].map((m) => m[1]))

/** Define its blocks and their Python, with the kit's defineBlocks, value, Order, t, need and Blockly. */
export function install({ defineBlocks, value, Order, t, need, Blockly }) {
  /**
   * The log block's name for the recorder, kept with the block: the name the
   * program wrote (`rec.log(...)` in a state handler, `rec` being what its
   * flight plan calls the recorder), so its Python comes back as written. A
   * block from the palette has none kept, and writes the name of the flight
   * plan it is in, else `recorder`.
   */
  // A mutator to Blockly (it keeps extra state), with no mutator UI.
  Blockly.Extensions.registerMutator('codeair_log_name', {
    recorderName_: undefined,
    saveExtraState() {
      return this.recorderName_ ? { recorder: this.recorderName_ } : null
    },
    loadExtraState(state) {
      const name = state?.recorder
      this.recorderName_ = typeof name === 'string' && NAME.test(name) && name ? name : undefined
    },
  })
  const flight = () => need('codeair', 'colors', 'flight')
  const air = () => need('codeair', 'colors')
  const opt = (key) => t(`block.opt.${key}`)
  defineBlocks([
    {
      json: {
        type: 'codeair_flying',
        args0: [{ type: 'input_value', name: 'ON', check: 'Boolean' }],
        previousStatement: null,
        nextStatement: null,
        style: 'flight_blocks',
      },
      python: (block, gen) => {
        flight()
        return `fly.enable_flying(${value(gen, block, 'ON', 'True')})\n`
      },
    },
    {
      json: {
        type: 'codeair_start_move',
        args0: [
          {
            type: 'field_dropdown',
            name: 'DIR',
            options: [
              [opt('forward'), 'forward'],
              [opt('backward'), 'back'],
              [opt('left'), 'left'],
              [opt('right'), 'right'],
              [opt('up'), 'up'],
              [opt('down'), 'down'],
            ],
          },
          { type: 'input_value', name: 'VEL', check: 'Number' },
        ],
        inputsInline: true,
        previousStatement: null,
        nextStatement: null,
        style: 'flight_blocks',
      },
      python: (block, gen) => {
        flight()
        return `fly.start_${block.getFieldValue('DIR')}(${value(gen, block, 'VEL', '0.2')})\n`
      },
      // Left out, the library's speed is 0.2 m/s (motion_commander.py VELOCITY).
      omit: { VEL: 0.2 },
      signature: ['velocity'],
    },
    {
      json: {
        type: 'codeair_start_turn',
        args0: [
          { type: 'field_dropdown', name: 'DIR', options: [[opt('left'), 'left'], [opt('right'), 'right']] },
          { type: 'input_value', name: 'RATE', check: 'Number' },
        ],
        inputsInline: true,
        previousStatement: null,
        nextStatement: null,
        style: 'flight_blocks',
      },
      python: (block, gen) => {
        flight()
        return `fly.start_turn_${block.getFieldValue('DIR')}(${value(gen, block, 'RATE', '72')})\n`
      },
      // Left out, the library's rate is 72 degrees per second (motion_commander.py RATE).
      omit: { RATE: 72 },
      signature: ['rate'],
    },
    {
      json: { type: 'codeair_stop', previousStatement: null, nextStatement: null, style: 'flight_blocks' },
      python: () => {
        flight()
        return 'fly.stop()\n'
      },
    },
    {
      json: {
        type: 'codeair_start_linear',
        args0: [
          { type: 'input_value', name: 'X', check: 'Number' },
          { type: 'input_value', name: 'Y', check: 'Number' },
          { type: 'input_value', name: 'Z', check: 'Number' },
          { type: 'input_value', name: 'YAW', check: 'Number' },
        ],
        inputsInline: true,
        previousStatement: null,
        nextStatement: null,
        style: 'flight_blocks',
      },
      python: (block, gen) => {
        flight()
        const yaw = value(gen, block, 'YAW', '0')
        const xyz = ['X', 'Y', 'Z'].map((name) => value(gen, block, name, '0')).join(', ')
        return `fly.start_linear_motion(${xyz}${isZero(yaw) ? '' : `, rate_yaw=${yaw}`})\n`
      },
      // Left out, it does not turn (motion_commander.py: rate_yaw=0.0).
      omit: { YAW: 0 },
      signature: ['velocity_x_m', 'velocity_y_m', 'velocity_z_m', 'rate_yaw'],
    },
    {
      // Which sensors, by the library's names for them: the default in the flight data block's
      // slot, where a variable (a program's own tuple of log names) can go instead.
      json: {
        type: 'codeair_sensor_group',
        message0: '%1',
        args0: [{ type: 'field_dropdown', name: 'GROUP', options: GROUPS.map((g) => [t(`block.codeair_sensor_group.${g}`), g]) }],
        output: null,
        style: 'flight_blocks',
      },
      python: (block) => {
        flight()
        return [block.getFieldValue('GROUP'), Order.ATOMIC]
      },
    },
    {
      json: {
        type: 'codeair_flight_data',
        args0: [
          { type: 'input_value', name: 'GROUP' },
          {
            type: 'field_dropdown',
            name: 'WAIT',
            options: [
              [t('block.codeair_flight_data.wait'), 'WAIT'],
              [t('block.codeair_flight_data.now'), 'NOW'],
            ],
          },
        ],
        inputsInline: true,
        output: null,
        style: 'flight_blocks',
      },
      python: (block, gen) => {
        flight()
        const now = block.getFieldValue('WAIT') === 'NOW' ? ', wait=False' : ''
        return [`get_data(${value(gen, block, 'GROUP', 'RANGERS')}${now})`, Order.FUNCTION_CALL]
      },
    },
    {
      json: {
        type: 'codeair_rec_log',
        args0: [{ type: 'input_value', name: 'MSG' }],
        previousStatement: null,
        nextStatement: null,
        style: 'flight_blocks',
        mutator: 'codeair_log_name',
      },
      python: (block, gen) => {
        air()
        // The name the program wrote; else, in a flight plan, the name it gives the recorder (`rec`); else its own.
        let plan = block.getSurroundParent()
        while (plan && plan.type !== 'codeair_safe_flight') plan = plan.getSurroundParent()
        const name = block.recorderName_ || plan?.recorderName?.() || 'recorder'
        return `${name}.log(${value(gen, block, 'MSG', "''")})\n`
      },
    },
    {
      json: { type: 'codeair_print_report', previousStatement: null, nextStatement: null, style: 'flight_blocks' },
      python: () => {
        air()
        return 'recorder.print_report()\n'
      },
    },
  ])
}

/** The way back from Python where a block's Python is not one fixed shape (convert/to-blocks.js). */
export const convert = {
  statements: {
    /**
     * `rec.log(...)`, where the program's flight plan is `with recorder as rec:`
     * (inside it, or in a function it calls): the log block, keeping the name.
     * `recorder.log(...)` is its pattern.
     */
    ExpressionStatement(s) {
      const call = s.children.length === 1 ? s.children[0] : null
      if (call?.name !== 'CallExpression') return null
      const [callee, list] = call.children
      const [object, dot, method] = callee?.children || []
      if (callee?.name !== 'MemberExpression' || object?.name !== 'VariableName' || dot?.name !== '.' || method?.text !== 'log') return null
      if (list?.name !== 'ArgList' || !this.pats.shadows.codeair_rec_log || !recorderNames(this.source).has(object.text)) return null
      const args = list.children.filter((c) => c.name !== '(' && c.name !== ')' && c.name !== ',')
      // One message, not a keyword or a starred one (the parser puts their `=` or `*` in the list beside it).
      if (args.length !== 1) return null
      return { type: 'codeair_rec_log', extraState: { recorder: object.text }, inputs: { MSG: { block: this.value(args[0]) } } }
    },
  },
}
