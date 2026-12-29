/**
 * CodeAIR's State machine library (blocks/libraries.js), a part of its own
 * that loads the first time something needs it: the `state_machine` module's
 * scheduler and states, as the later missions use them. A task and a state
 * are hats, each writing its function: a task runs every so often or once
 * later, and a state is called as the machine enters it, leaves it, or is
 * sent an event. The rest are the machine's own calls. Its words come with it.
 *
 * It imports nothing: `install` is handed what it needs (libraries.js, the
 * kit), so the app's own code stays in the first visit's part, unsplit.
 */

const num = (n) => ({ shadow: { type: 'math_number', fields: { NUM: n } } })
const text = (s) => ({ shadow: { type: 'text', fields: { TEXT: s } } })

/** A state's parameters, as the library calls a state (state_machine.py State). */
const STATE_PARAMS = ['sm', 'event_type', 'event_data', 'st_time']

/** A name Python can call a function by. */
const NAME = /^[A-Za-z_]\w*$/

/** Its category's blocks, and its "more" drawer's (toolbox entries). */
export const contents = [
  { kind: 'block', type: 'variables_set', fields: { VAR: { name: 'sm' } }, inputs: { VALUE: { block: { type: 'codeair_sm_new' } } } },
  { kind: 'block', type: 'codeair_sm_task' },
  { kind: 'block', type: 'codeair_sm_add_task', inputs: { INTERVAL: num(0.5) } },
  { kind: 'block', type: 'codeair_sm_run_tasks' },
  { kind: 'block', type: 'codeair_sm_schedule', inputs: { DELAY: num(1) } },
  { kind: 'block', type: 'codeair_sm_state' },
  { kind: 'block', type: 'codeair_sm_add_state' },
  { kind: 'block', type: 'codeair_sm_start' },
  { kind: 'block', type: 'codeair_sm_next_state' },
  { kind: 'block', type: 'codeair_sm_next_state_after', inputs: { DELAY: num(1) } },
  { kind: 'block', type: 'codeair_sm_event', inputs: { TYPE: text('update'), DATA: { shadow: { type: 'logic_null' } } } },
  { kind: 'block', type: 'codeair_sm_debug', inputs: { ON: { shadow: { type: 'logic_boolean', fields: { BOOL: 'TRUE' } } } } },
]
// (The machine on its own, for a variable of another name: the category sets `sm` to it.)
export const more = [
  { kind: 'block', type: 'codeair_sm_new' },
  { kind: 'block', type: 'codeair_sm_add_task_with', inputs: { INTERVAL: num(0.5) } },
]

/** Its words, one table per language. */
export const strings = {
  en: {
    'block.codeair_sm_new.message0': '🔀 new state machine',
    'block.codeair_sm_new.tooltip': 'A scheduler that runs tasks on time and moves between states. Set a variable to it, often sm. (In Python, StateMachine().)',
    'block.codeair_sm_task.message0': '⏱ task %1',
    'block.codeair_sm_task.message1': '%1',
    'block.codeair_sm_task.tooltip': 'What a task does each time it runs. Schedule it by its name with "every ... seconds run task". Keep it quick: the other tasks wait for it.',
    'block.codeair_sm_state.message0': '🔷 state %1',
    'block.codeair_sm_state.message1': '%1',
    'block.codeair_sm_state.tooltip': 'What the machine does in this state. It runs when the state is entered (event_type is "enter"), left ("exit"), or sent an event (event_type is its name, event_data what came with it). st_time is how many seconds the machine has been in this state.',
    'block.codeair_sm_add_task.message0': '⏱ %1 every %2 seconds run task %3',
    'block.codeair_sm_add_task.tooltip': 'Run a task over and over, this many seconds apart, while the machine runs its tasks. (In Python, sm.add_task(my_task, 0.5).)',
    'block.codeair_sm_add_task_with.message0': '⏱ %1 every %2 seconds run task %3 given %4',
    'block.codeair_sm_add_task_with.tooltip': 'Run a task over and over, handing it a value each time (the machine, say). (In Python, sm.add_task(my_task, 0.5, sm).)',
    'block.codeair_sm_run_tasks.message0': '⏱ %1 run the tasks that are due',
    'block.codeair_sm_run_tasks.tooltip': 'Run every task whose time has come. Put it in a loop, so the tasks keep running. (In Python, sm.run_tasks().)',
    'block.codeair_sm_schedule.message0': '⏱ %1 after %2 seconds run task %3 once',
    'block.codeair_sm_schedule.tooltip': 'Run a task one time, this many seconds from now. (In Python, sm.schedule(my_task, 1).)',
    'block.codeair_sm_add_state.message0': '🔷 %1 add state %2',
    'block.codeair_sm_add_state.tooltip': 'Give the machine a state by its name. The first one added is where it starts. (In Python, sm.add_state(begin).)',
    'block.codeair_sm_start.message0': '🔷 %1 start',
    'block.codeair_sm_start.tooltip': 'Start the machine in its first state, or start it again. (In Python, sm.start().)',
    'block.codeair_sm_next_state.message0': '🔷 %1 go to state %2',
    'block.codeair_sm_next_state.tooltip': 'Leave this state and enter another, now. (In Python, sm.next_state(land).)',
    'block.codeair_sm_next_state_after.message0': '🔷 %1 go to state %2 after %3 seconds',
    'block.codeair_sm_next_state_after.tooltip': 'Enter another state this many seconds from now, while the tasks run. (In Python, sm.next_state(land, 2.0).)',
    'block.codeair_sm_event.message0': '📨 %1 send event %2 with %3',
    'block.codeair_sm_event.tooltip': 'Tell the state the machine is in that something happened: it runs with event_type set to this name and event_data to the value. (In Python, sm.event("update", data).)',
    'block.codeair_sm_debug.message0': '🐞 %1 debug messages %2 to %3',
    'block.codeair_sm_debug.tooltip': 'True shows each state the machine enters and leaves, and any task that runs too long. (In Python, sm.enable_debug(True).)',
    'block.codeair_sm_debug.print': 'the console',
    'block.codeair_sm_debug.log': 'the flight log',
  },
  es: {
    'block.codeair_sm_new.message0': '🔀 nueva máquina de estados',
    'block.codeair_sm_new.tooltip': 'Un planificador que ejecuta tareas a tiempo y pasa de un estado a otro. Asígnalo a una variable, a menudo sm. (En Python, StateMachine().)',
    'block.codeair_sm_task.message0': '⏱ tarea %1',
    'block.codeair_sm_task.message1': '%1',
    'block.codeair_sm_task.tooltip': 'Lo que hace una tarea cada vez que se ejecuta. Prográmala por su nombre con "cada ... segundos ejecutar tarea". Que sea rápida: las demás tareas la esperan.',
    'block.codeair_sm_state.message0': '🔷 estado %1',
    'block.codeair_sm_state.message1': '%1',
    'block.codeair_sm_state.tooltip': 'Lo que hace la máquina en este estado. Se ejecuta al entrar en el estado (event_type es "enter"), al salir ("exit") o al recibir un evento (event_type es su nombre, event_data lo que trae). st_time son los segundos que la máquina lleva en este estado.',
    'block.codeair_sm_add_task.message0': '⏱ %1 cada %2 segundos ejecutar tarea %3',
    'block.codeair_sm_add_task.tooltip': 'Ejecuta una tarea una y otra vez, con estos segundos entre una y otra, mientras la máquina ejecuta sus tareas. (En Python, sm.add_task(my_task, 0.5).)',
    'block.codeair_sm_add_task_with.message0': '⏱ %1 cada %2 segundos ejecutar tarea %3 con %4',
    'block.codeair_sm_add_task_with.tooltip': 'Ejecuta una tarea una y otra vez, dándole un valor cada vez (la máquina, por ejemplo). (En Python, sm.add_task(my_task, 0.5, sm).)',
    'block.codeair_sm_run_tasks.message0': '⏱ %1 ejecutar las tareas pendientes',
    'block.codeair_sm_run_tasks.tooltip': 'Ejecuta cada tarea a la que le ha llegado su hora. Ponlo en un bucle, para que las tareas sigan ejecutándose. (En Python, sm.run_tasks().)',
    'block.codeair_sm_schedule.message0': '⏱ %1 dentro de %2 segundos ejecutar tarea %3 una vez',
    'block.codeair_sm_schedule.tooltip': 'Ejecuta una tarea una sola vez, dentro de estos segundos. (En Python, sm.schedule(my_task, 1).)',
    'block.codeair_sm_add_state.message0': '🔷 %1 añadir estado %2',
    'block.codeair_sm_add_state.tooltip': 'Da a la máquina un estado por su nombre. El primero que añades es donde empieza. (En Python, sm.add_state(begin).)',
    'block.codeair_sm_start.message0': '🔷 %1 empezar',
    'block.codeair_sm_start.tooltip': 'Arranca la máquina en su primer estado, o vuelve a arrancarla. (En Python, sm.start().)',
    'block.codeair_sm_next_state.message0': '🔷 %1 ir al estado %2',
    'block.codeair_sm_next_state.tooltip': 'Sal de este estado y entra en otro, ahora. (En Python, sm.next_state(land).)',
    'block.codeair_sm_next_state_after.message0': '🔷 %1 ir al estado %2 dentro de %3 segundos',
    'block.codeair_sm_next_state_after.tooltip': 'Entra en otro estado dentro de estos segundos, mientras se ejecutan las tareas. (En Python, sm.next_state(land, 2.0).)',
    'block.codeair_sm_event.message0': '📨 %1 enviar evento %2 con %3',
    'block.codeair_sm_event.tooltip': 'Avisa al estado en el que está la máquina de que algo pasó: se ejecuta con event_type igual a este nombre y event_data igual al valor. (En Python, sm.event("update", data).)',
    'block.codeair_sm_debug.message0': '🐞 %1 mensajes de depuración %2 a %3',
    'block.codeair_sm_debug.tooltip': 'Verdadero muestra cada estado en el que la máquina entra y del que sale, y cualquier tarea que tarda demasiado. (En Python, sm.enable_debug(True).)',
    'block.codeair_sm_debug.print': 'la consola',
    'block.codeair_sm_debug.log': 'el registro de vuelo',
  },
}

/** Define its blocks and their Python, with the kit's defineBlocks, value, body, Order, t, need and Blockly. */
export function install({ defineBlocks, value, body, Order, t, need, Blockly }) {
  const sm = () => need('codeair', 'state_machine')
  const machine = { type: 'field_variable', name: 'SM', variable: 'sm' }
  const named = (field, name) => ({ type: 'field_input', name: field, text: name, spellcheck: false })
  // A function's name, as the hats and the blocks that name them take it: one Python can call.
  Blockly.Extensions.register('codeair_sm_names', function () {
    for (const field of ['NAME', 'TASK', 'STATE']) {
      const names = this.getField(field)
      if (!names) continue
      names.setValidator((v) => (NAME.test(v.trim()) ? v.trim() : null))
      names.namesFunction = true
    }
  })
  // A task or a state starts a stack of its own, drawn with a cap as the program's start is.
  Blockly.Extensions.register('codeair_sm_hat', function () {
    this.hat = 'cap'
  })
  // A state's parameters are variables, to read in its blocks (event_type, st_time and the rest).
  Blockly.Extensions.register('codeair_sm_state_vars', function () {
    if (this.isInFlyout) return
    const vars = this.workspace.getVariableMap()
    for (const p of STATE_PARAMS) if (!vars.getVariable(p)) vars.createVariable(p)
  })

  /**
   * A hat's function, put among the definitions as Blockly's own function
   * blocks do, so it comes before the program that names it; with `global`
   * for the program's variables, as theirs have.
   */
  const define = (params) => (block, gen) => {
    sm()
    const name = block.getFieldValue('NAME')
    const globals = Blockly.Variables.allUsedVarModels(block.workspace)
      .filter((v) => !params.includes(v.getName()))
      .map((v) => gen.getVariableName(v.getId()))
    const head = `def ${name}(${params.join(', ')}):\n${globals.length ? `${gen.INDENT}global ${globals.join(', ')}\n` : ''}`
    gen.definitions_[`%${name}`] = gen.scrub_(block, `${head}${body(gen, block, 'STACK')}`, true)
    return null
  }
  const hat = (type, message, extensions) => ({
    json: {
      type,
      args0: [named('NAME', message)],
      args1: [{ type: 'input_statement', name: 'STACK' }],
      style: 'state_machine_blocks',
      extensions,
    },
    python: define(type === 'codeair_sm_state' ? STATE_PARAMS : []),
    byHand: true,
  })
  const call = (type, args, python, extra = {}) => ({
    json: { type, args0: [machine, ...args], inputsInline: true, previousStatement: null, nextStatement: null, style: 'state_machine_blocks', ...extra },
    python: (block, gen) => {
      sm()
      return `${gen.getVariableName(block.getFieldValue('SM'))}.${python(block, gen)}\n`
    },
  })
  const seconds = (name) => ({ type: 'input_value', name, check: 'Number' })
  const names = { extensions: ['codeair_sm_names'] }
  defineBlocks([
    {
      json: { type: 'codeair_sm_new', output: null, style: 'state_machine_blocks' },
      python: () => {
        sm()
        return ['StateMachine()', Order.FUNCTION_CALL]
      },
    },
    hat('codeair_sm_task', 'my_task', ['codeair_sm_names', 'codeair_sm_hat']),
    hat('codeair_sm_state', 'begin', ['codeair_sm_names', 'codeair_sm_hat', 'codeair_sm_state_vars']),
    call('codeair_sm_add_task', [seconds('INTERVAL'), named('TASK', 'my_task')], (b, gen) => `add_task(${b.getFieldValue('TASK')}, ${value(gen, b, 'INTERVAL', '0.5')})`, names),
    call(
      'codeair_sm_add_task_with',
      [seconds('INTERVAL'), named('TASK', 'my_task'), { type: 'input_value', name: 'ARGS' }],
      (b, gen) => `add_task(${b.getFieldValue('TASK')}, ${value(gen, b, 'INTERVAL', '0.5')}, ${value(gen, b, 'ARGS', 'None')})`,
      names,
    ),
    call('codeair_sm_run_tasks', [], () => 'run_tasks()'),
    call('codeair_sm_schedule', [seconds('DELAY'), named('TASK', 'my_task')], (b, gen) => `schedule(${b.getFieldValue('TASK')}, ${value(gen, b, 'DELAY', '1')})`, names),
    call('codeair_sm_add_state', [named('STATE', 'begin')], (b) => `add_state(${b.getFieldValue('STATE')})`, names),
    call('codeair_sm_start', [], () => 'start()'),
    call('codeair_sm_next_state', [named('STATE', 'begin')], (b) => `next_state(${b.getFieldValue('STATE')})`, names),
    call('codeair_sm_next_state_after', [named('STATE', 'begin'), seconds('DELAY')], (b, gen) => `next_state(${b.getFieldValue('STATE')}, ${value(gen, b, 'DELAY', '1')})`, names),
    call('codeair_sm_event', [{ type: 'input_value', name: 'TYPE', check: 'String' }, { type: 'input_value', name: 'DATA' }], (b, gen) => `event(${value(gen, b, 'TYPE', "''")}, ${value(gen, b, 'DATA', 'None')})`),
    call(
      'codeair_sm_debug',
      [
        { type: 'input_value', name: 'ON', check: 'Boolean' },
        { type: 'field_dropdown', name: 'TO', options: [[t('block.codeair_sm_debug.print'), 'PRINT'], [t('block.codeair_sm_debug.log'), 'LOG']] },
      ],
      (b, gen) => {
        // The flight recorder is CodeAIR's own (`from codeair import *`), as the log block's is.
        const log = b.getFieldValue('TO') === 'LOG' ? ', recorder.log' : ''
        return `enable_debug(${value(gen, b, 'ON', 'True')}${log})`
      },
    ),
  ])
}

/** The way back from Python where a block's Python is not one fixed shape (convert/to-blocks.js). */
export const convert = {
  defs: {
    /**
     * A `def` the program hands the machine by name and never calls itself:
     * a state (its four parameters, named as the library documents them,
     * given to `add_state`) or a task (none, given to `add_task` or
     * `schedule`). Any other `def` stays "to do something".
     */
    FunctionDefinition(s) {
      const py = s.children[1]?.text
      const info = this.functions.get(py)
      if (!info || info.returns) return null
      const by = (methods) => new RegExp(`\\.(?:${methods})\\(\\s*${py}\\s*[,)]`).test(this.source)
      // Called by the program itself (`py(`, not `def py(`): a function as any other.
      if (new RegExp(`(?<!def\\s+)(?<![\\w.])${py}\\s*\\(`).test(this.source)) return null
      const params = info.params.join()
      if (params === STATE_PARAMS.join() && by('add_state')) return { type: 'codeair_sm_state', fields: { NAME: py } }
      if (params === '' && by('add_task|schedule')) return { type: 'codeair_sm_task', fields: { NAME: py } }
      return null
    },
  },
}
