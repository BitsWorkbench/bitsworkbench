/** In the page, as `T`: what a test of a typed program's blocks opens, finds and moves them with. */
export const canvasTools = () => {
  const app = window.openCodeBot
  const { Blockly } = window.openCodeBotInternals
  const T = (window.T = {
    get ws() { return app.workspace.workspace },
    files: 0,
    async open(text, path = `t${++T.files}.py`) {
      await app.stores.browser.write(path, text)
      await app._openRef({ store: 'browser', path }, { view: 'blocks' })
      await T.rest()
      if (app.view !== 'blocks') throw new Error('not blocks')
    },
    rest: () => new Promise((r) => setTimeout(r, 60)), // Blockly's events come a moment later
    now: () => app._currentPython(),
    // The first block whose typed words begin so, or of this type.
    find: (what) => T.ws.getAllBlocks(true).find((b) => b.type === what || (!b.outputConnection && T.words(b).startsWith(what))),
    words: (b) => (b?.data?.includes('"typed"') ? JSON.parse(b.data).typed.t.map((p) => (typeof p === 'string' ? p : Array.isArray(p) ? T.words(b.getInputTargetBlock(p[0])) : '')).join('') : ''),
    after(block, over) { block.unplug(true); over.nextConnection.connect(block.previousConnection) },
    first(block) { block.unplug(true); const hat = T.ws.getTopBlocks(true).find((b) => b.type === 'ocb_on_start').getInput('DO').connection; const was = hat.targetBlock(); if (was) was.unplug(); hat.connect(block.previousConnection); if (was) { let last = block; while (last.getNextBlock()) last = last.getNextBlock(); last.nextConnection.connect(was.previousConnection) } },
    make(type, fields = {}) { const b = T.ws.newBlock(type); b.initSvg(); for (const [k, v] of Object.entries(fields)) b.setFieldValue(v, k); b.render(); return b },
    copy: (block) => Blockly.clipboard.copy(block),
    paste: (data) => Blockly.clipboard.paste(data ?? undefined, T.ws),
    variable: (name) => T.ws.getVariableMap().getAllVariables().find((v) => v.getName() === name),
  })
  window.app = app
}
