# Contributing to BitsWorkbench

The whole point of this project is that a teacher can ask for a block and
somebody can add it that afternoon. Small contributions are very welcome.

## Getting set up

```bash
npm install
npm run dev
npm test        # before you open a pull request
```

There is no linter to fight with. Match the style of the file you are editing:
two-space indents, no semicolons, and comments that explain *why* rather than
restating the code.

## Adding a block

Everything about a block lives in one place: its shape and the Python it makes,
side by side. Open the file for the board (`src/blocks/codex.js`,
`codebot.js`, `codeair.js`, `radio.js`, or `basics.js` for blocks every board
shares) and add an entry:

```js
{
  json: {
    type: 'codex_vibrate',                     // unique, prefixed with the board
    message0: '📳 buzz for %1 seconds',        // %1 is the first argument
    args0: [{ type: 'input_value', name: 'SECS', check: 'Number' }],
    previousStatement: null,                   // omit both for a value block,
    nextStatement: null,                       //   and add `output` instead
    style: 'sensors_blocks',                   // see src/blocks/theme.js
    tooltip: 'Plain-English help, written for a ten-year-old.',
  },
  python: (block, gen) => {
    codex()                                    // declares `from codex import *`
    return `buzzer.on(${value(gen, block, 'SECS', '1')})\n`
  },
}
```

Then add it to the right category in `src/blocks/toolbox.js`, giving any number
inputs a sensible default:

```js
block('codex_vibrate', { SECS: num(1) }),
```

That is it. `npm test` will build your block in a headless browser and check it
generates Python.

You do not write the way back from Python to your block: `src/convert/patterns.js`
reads it off your generator, running it with stand-ins in its inputs and once
for each choice in its dropdowns. `tests/round-trip.mjs` checks that your
block's Python turns back into your block. If it fails, two blocks probably
make the same Python; give each its own.

If people often leave out an argument your block always writes, because the
library has a default for it, say so with `omit` beside `json` and `python`:
`omit: { BRIGHT: 10 }` for a field (left out, it is 10: the library's own default,
so the program means the same as blocks), `omit: { COLOR: true }` for a value
input (left out, it keeps the default block the toolbox gives it). Then
`pixels.set(0, RED)` finds the block that writes `pixels.set(0, RED, brightness=10)`.
For a value input, `omit: { SCALE: 1 }` says that left out it is that number,
and `keywordValue` leaves it out again when the slot holds it. A name imported
with `from time import sleep` is found as `time.sleep` without any of this.

Three more, beside `omit`, when a block needs them:

- `signature: ['text', 'x', 'y', 'color', 'scale']`, the library function's
  parameter names in order: then `draw_text("Hi", x=20, y=90)` finds the block
  as `draw_text("Hi", 20, 90)` does.
- `alias: { BTN_0: '0' }`, another spelling of a name the block writes, which
  means the same: `buttons.was_pressed(0)` finds the block that writes
  `buttons.was_pressed(BTN_0)`.
- `upgrade(state)`, when you change a block's shape: it turns a block saved by
  the earlier version into today's as it loads (`fieldToInput` for a number
  field that becomes a slot). Students' saved projects must open as they were.
- **Bump `PROJECT_FORMAT_VERSION`** (src/workspace/workspace.js) in the same
  pull request whenever a block gains or loses a field, a slot or a dropdown
  choice, or a saved value comes to mean something else. Every save carries
  it, and an older version still cached in a student's browser then keeps
  that save untouched and says to reload, instead of opening it and quietly
  dropping what it does not know.

A slot whose default is a dropdown (which wheel, which line sensor) gets a
small block of its own, in no category, as its default: `codebot_side_pick`.
A beginner sees the dropdown they always did; a variable can go in its place.

### Things worth knowing

- **Statement generators** return a string ending in `\n`. **Value generators**
  return `[code, Order.SOMETHING]`: `Order.FUNCTION_CALL` for a call,
  `Order.MEMBER` for an index, `Order.ATOMIC` for a literal.
- **Declare what you need** with `need(...)` rather than emitting an `import`
  line yourself. `src/blocks/generate.js` assembles the header in the order the
  firmware wants (on CodeX, `import radio` genuinely has to come first).
- **Check the real API** at [docs.firialabs.com](https://docs.firialabs.com/)
  before you write the Python. The boards differ in small ways: CodeX has
  `power.get_battery_voltage()` while CodeAIR has `power.battery_voltage()`.
- **Write the label like a sentence** a child would read aloud. "drive forward
  at 60% power", not "set motor velocity".
- **Emoji earn their place.** One at the start of a label helps a young or
  pre-literate student find a block. Two is clutter.

## Adding a library

A block a beginner does not need on day one goes in a library, not in the
default palette (docs/mission-packs.md, "The palette").

**A library loads on demand.** The first visit carries only its registry
entry; its blocks, their Python, their words and its toolbox entries are a
part of their own, loaded the first time something switches it on (Add a
library, an import in the student's Python, a pack's `palette`, a saved
program with its blocks). That way the first visit's download budget
(`tests/lazy-parts.mjs`) does not grow with each library. So nothing outside
the library's own file may import it, and its file imports nothing: it is
handed what it needs.

To add one:

1. Give it an entry in `LIBRARIES` in `src/blocks/libraries.js`: its id, its
   category's name (a string key), its colour, the Python modules whose import
   switches it on, the boards that have it, its block types, and
   `load: () => import('./libraries/<id>.js')`. The id is also its category's
   id and its colour's name, so it must be no board's category id, and its
   colour no other category's (`tests/libraries.mjs` checks).
2. Write `src/blocks/libraries/<id>.js` (`random.js` is the Random library's),
   with no imports. It exports `strings` (`{ en: {...}, es: {...} }`: each
   block's `block.<type>.message0` and `block.<type>.tooltip`), `install(kit)`
   (defines its blocks with `kit.defineBlocks`, `kit.value` and `kit.Order`, as
   any other block is defined), `contents` (its category's toolbox entries) and
   `more` (its "more" drawer's).
3. Add its name to `src/i18n/en.js` and `src/i18n/es.js`: `cat.<id>` and
   `cat.<id>.about` (one line for Add a library). These two are in the first
   visit, so the list can name a library before it loads.

Both palettes, the way back from Python, Add a library and a mission's
`palette` field then all know it, once it loads.

A variant of a block already in a library (a value input where the block has
a field, a rarer form) goes in that library's `more`, so the category reads
the same until the student opens the drawer.

**A library with no module.** Python's own syntax (`try`, `with`, a tuple)
has nothing to import, so its library (the Python extras, `extras.js`) has
`modules: []` and a `uses` regular expression instead: the library is on while
the student's Python matches it, and its part loads before such Python becomes
blocks.

**A default category's drawer.** Logic, Math and Lists keep their blocks block
for block; what Python adds to them (min and max, `//`, pi, an item at an index
counted from 0) is in their "more" drawers, a part of its own listed in
`DRAWERS` in `src/blocks/libraries.js`: the categories it fills, its block
types, a `uses` expression for the Python that needs it, and its `load`. Its
file (`drawers.js`) exports `more` by category id, with no `contents`. A new
default-category block that a beginner does not need goes there.

**Python back to blocks.** A block written with `python` alone is read back
by the patterns that come from its generator (`src/convert/patterns.js`). A
part whose Python is a statement with a body, or a shape no single pattern
reads (`try:`, `x, y = ...`), marks those blocks `byHand: true` and exports
`convert`: `statements` and `values`, keyed by the parser's node name
(`TryStatement`, `TupleExpression`), each `(node, ctx)` returning the block's
saved state or null; `convert/to-blocks.js` tries them after its own. A
docstring, written as the block's comment, is `convert.docstring` and the
kit's `provideDocstrings`.

**A hat that writes a function.** A library's hat may stand for a `def` the
program hands a module by name rather than calls: CodeAIR's state machine
takes a state or a task that way (`state_machine.js`). Its generator puts the
`def` among the definitions, as Blockly's function blocks do, so it comes
before the program that names it, and returns null; its body is its `STACK`
slot. Its part exports `convert.defs.FunctionDefinition`, `(node)` returning
the hat's `{ type, fields }`, or null to leave the function a "to do
something" block; `convert/to-blocks.js` fills in the body.

**A block's format.** Any new block, or a change to one, bumps
`PROJECT_FORMAT_VERSION` in `src/workspace/workspace.js`, so an older version
keeps a save it cannot read instead of opening it wrong.

## Adding a whole new board

1. Add it to `src/device/targets.js` with its USB vendor and product ids and
   the regular expression that matches its boot banner.
2. Create `src/blocks/<board>.js` and import it from `src/blocks/index.js`.
3. Give it a toolbox and a starter project in `src/blocks/toolbox.js` and
   `src/workspace/workspace.js`.
4. If its firmware halts at a debug prompt on restart, add it to
   `DEBUGGER_TARGETS` in `src/device/device-manager.js`.

## Reporting a bug

Please say which board, which browser, and what the **Talk to device** tab
showed when it went wrong: that terminal output is usually the whole story.
Report it as a [GitHub issue](https://github.com/BitsWorkbench/bitsworkbench/issues). A
security problem goes privately instead: see [SECURITY.md](SECURITY.md).

## Writing a test

The browser tests in `tests/` run against the built site in a real browser, and
CI's machines are slower than a developer's. So that a test passes there too:

- **Wait for the state you check.** Poll for it with a deadline
  (`page.waitForFunction(..., { timeout })`, `waitForSelector`), then check it.
  Never a fixed delay (`waitForTimeout`) as the only thing between an action and
  its check, and never a single read straight after the action.
- **A program may have finished already.** The starter program ends by itself in
  about two seconds, so a test never assumes it is still running when it looks:
  wait for the state you need (running, or back at Run) instead.
- **Start from what you need.** A page in the same browser context keeps what
  the page before it saved (the open file, the simulator on, the panels), so set
  or clear that first. `localStorage['opencodebot.welcome.v1'] = 'off'` leaves out
  the welcome, which otherwise shows on every visit.

## What a pull request needs

- `npm test` passes (CI runs it on every pull request, against a site built with
  CodeAIR flight).
- A line under **Unreleased** in [CHANGELOG.md](CHANGELOG.md) when a teacher or
  student would notice the change, in their words.
- Strings in `src/i18n/` (see the README, "Strings and languages"), never in the
  code; the product's name only from `src/brand.js`.
- By contributing you agree your contribution is licensed under the project's
  terms (README, "Licence"): MIT for code, CC BY-NC 4.0 for artwork and models.

## Code of conduct

Be kind. This project exists to make people feel capable, and that starts here.
Be patient with beginners, assume good intent, and keep criticism about the code.
Anyone who makes the project unwelcoming may be asked to leave it. To raise a
concern privately, write to the address in [SECURITY.md](SECURITY.md).
