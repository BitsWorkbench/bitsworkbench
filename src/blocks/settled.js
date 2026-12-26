/**
 * The Python a workspace state writes once it is on show: some of Blockly's
 * blocks look at where they are a moment after they are put there, and unplug
 * what they hold or turn themselves off (or on again), so each is given that
 * look first.
 */
import * as Blockly from 'blockly/core'
import { generatePython } from './generate.js'

export function settledPython(state, board) {
  const ws = new Blockly.Workspace()
  try {
    Blockly.serialization.workspaces.load(state, ws)
    ws.isDragging = () => false // (asked by some, and only a workspace on show has it)
    for (const block of ws.getAllBlocks(false)) block.onchange?.(new (Blockly.Events.get(Blockly.Events.BLOCK_CREATE))(block))
    return generatePython(ws, board)
  } finally {
    ws.dispose()
  }
}
