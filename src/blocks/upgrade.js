/**
 * Blocks saved by an earlier version, made today's as they load: a number
 * field that is now a slot (take off's height), a dropdown whose choices are
 * now the library's names (CodeAIR's buttons). Each block's own `upgrade`
 * says how (define.js). Every workspace loads through Blockly's block
 * serializer, so wrapping its `load` covers a saved project, a file's kept
 * layout and a starter program alike; a block already today's is left as it is.
 */
import * as Blockly from 'blockly/core'
import { upgradeOf } from './define.js'

/** A saved block and every block in it and after it, changed in place. */
function upgradeBlock(state) {
  if (!state || typeof state !== 'object') return
  upgradeOf(state.type)?.(state)
  for (const input of Object.values(state.inputs || {})) {
    upgradeBlock(input.block)
    upgradeBlock(input.shadow)
  }
  upgradeBlock(state.next?.block)
  upgradeBlock(state.next?.shadow)
}

/** A copy of a saved workspace's blocks, today's. */
export function upgradeBlocks(state) {
  if (!state?.blocks) return state
  const copy = JSON.parse(JSON.stringify(state))
  copy.blocks.forEach(upgradeBlock)
  return copy
}

const serializer = Blockly.registry.getObject(Blockly.registry.Type.SERIALIZER, 'blocks')
const load = serializer.load.bind(serializer)
serializer.load = (state, workspace) => load(upgradeBlocks(state), workspace)
