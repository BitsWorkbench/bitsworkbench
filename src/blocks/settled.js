/**
 * Some of Blockly's blocks look at where they are a moment after they are put
 * there, and unplug what they hold or turn themselves off (or on again).
 */
import * as Blockly from 'blockly/core'
import { generatePython } from './generate.js'

/** Give each block of a workspace that look now, until none has more to do. */
export function settle(ws) {
  const state = () => JSON.stringify(Blockly.serialization.workspaces.save(ws))
  for (let was = null, now = state(), n = 0; now !== was && n < 5; n++) {
    for (const block of ws.getAllBlocks(false)) block.onchange?.(new (Blockly.Events.get(Blockly.Events.BLOCK_CREATE))(block))
    was = now
    now = state()
  }
}

/** The Python a workspace state writes once its blocks have settled. */
export function settledPython(state, board) {
  const ws = new Blockly.Workspace()
  try {
    Blockly.serialization.workspaces.load(state, ws)
    ws.isDragging = () => false // (asked by some, and only a workspace on show has it)
    settle(ws)
    return generatePython(ws, board)
  } finally {
    ws.dispose()
  }
}
