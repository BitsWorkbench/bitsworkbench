/**
 * Some of Blockly's blocks look at where they are a moment after they are put
 * there, and unplug what they hold or turn themselves off. In a workspace that
 * is not on show, each is given that look here.
 */
import * as Blockly from 'blockly/core'

export function settle(workspace) {
  workspace.isDragging = () => false // (asked by some, and only a workspace on show has it)
  const Create = Blockly.Events.get(Blockly.Events.BLOCK_CREATE)
  for (const block of workspace.getAllBlocks(false)) block.onchange?.(new Create(block))
}
