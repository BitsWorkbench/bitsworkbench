/**
 * For the playthroughs of a guided pack in blocks: a step that points at a
 * block to change rings the block the step changes, not another like it (the
 * program may have several: `block:2:` names the second). The playthroughs
 * finish some steps by loading the finished program, which a ring on the wrong
 * block would not stop, so this compares the program before and after.
 */

/** The program's blocks, each with its own fields, and which one the step's `block:` or `field:` names. */
export const ringLook = (page, point) => page.evaluate((point) => {
  const app = window.openCodeBot
  const kind = /^(block|field):/.exec(point ?? '')?.[1]
  if (!kind || app.workspace.mode === 'python') return null
  const rest = point.slice(kind.length + 1)
  const nth = /^(\d+):(.*)$/s.exec(rest)
  const pattern = nth ? nth[2] : rest
  const ringed = app.learn.journey.places.programBlock(pattern, nth && kind === 'block' ? Number(nth[1]) : 1)
  const all = app.workspace.workspace.getAllBlocks(true)
  // The statement a value block (true, delay) is in.
  const statement = (b) => { while (b.outputConnection && b.getParent()) b = b.getParent(); return b }
  return {
    ringed: ringed ? all.indexOf(ringed) : -1,
    blocks: all.map((b) => ({
      looks: `${b.type} ${JSON.stringify(b.inputList.flatMap((i) => i.fieldRow).filter((f) => f.name && f.EDITABLE).map((f) => [f.name, f.getValue()]))}`,
      statement: all.indexOf(statement(b)),
    })),
  }
}, point)

/** What is wrong with the ring, given the looks before and after the step; '' if nothing, or if blocks came or went. */
export function wrongRing(before, after) {
  if (!before || !after || before.blocks.length !== after.blocks.length) return ''
  const changed = before.blocks.flatMap((b, i) => (b.looks === after.blocks[i].looks ? [] : [b.statement]))
  if (!changed.length || changed.includes(before.ringed)) return ''
  return `it rings ${before.blocks[before.ringed]?.looks ?? 'nothing'} (block ${before.ringed}), and the step changes block ${[...new Set(changed)].join(', ')}`
}
