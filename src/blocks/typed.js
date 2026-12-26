/**
 * A program that began as typed Python, on show as blocks. The workspace keeps
 * what the blocks alone do not say (`typedProgram`), and saves it with them:
 *
 *   text   the program exactly as it was typed
 *   made   the Python its blocks wrote when they were made of it
 *
 * While the blocks still write `made`, the program is `text`, to the letter.
 */
import * as Blockly from 'blockly/core'

const KEY = 'typedProgram'

Blockly.serialization.registry.register(KEY, {
  // Before the blocks: what they write depends on it.
  priority: Blockly.serialization.priorities.VARIABLES + 10,
  save: (ws) => ws.typedProgram ?? null,
  load: (state, ws) => {
    ws.typedProgram = state
  },
  clear: (ws) => {
    ws.typedProgram = null
  },
})

/** What the workspace keeps of the typed program its blocks came from, or null for one built from blocks. */
export function typedOf(workspace) {
  return workspace.typedProgram ?? null
}
