/**
 * For `addInitScript`: the page turns typed Python into blocks on every board,
 * as it does for a CodeX. Python typed for a CodeBot or a CodeAIR stays Python
 * for now (tests/typed-stays.mjs); the converter is still tested on them.
 */
export function asBlocks() {
  let app
  Object.defineProperty(window, 'openCodeBot', {
    configurable: true,
    get: () => app,
    set: (made) => {
      app = made
      app._staysTyped = () => false
    },
  })
}
