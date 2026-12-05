# Palette coverage

How much of a mission pack's code the palette can show as blocks, measured with
the app's own converter. Use it as the yardstick when adding blocks, libraries
or converter patterns: run it before and after, and compare.

## Run it

```bash
npm install                     # once; it uses the app's Vite and Playwright
node tools/palette-coverage/coverage.mjs <pack.json>... [--out <dir>]
python3 tools/palette-coverage/report.py [<dir>] [--min 3]
```

- A pack file is a mission pack as `docs/mission-packs.md` describes it, **with
  its solutions**: an objective without a `solution` is counted but not
  measured. The free samplers in `public/learn/packs/` carry no solutions, so
  point it at the full packs you author.
- The output goes to your system's temp folder (`palette-coverage/`) unless
  you give `--out`. Keep it out of this repository: it holds every solution.
- `coverage.mjs` starts the app with Vite and drives it in Chromium (set
  `OCB_CHROMIUM` to use another Chromium, as the tests do). Several hundred
  objectives take a minute or two.
- `report.py` needs only Python 3. `--min N` leaves out gaps grey in fewer
  than N objectives.

## What it measures

For each objective with a solution, in the running app, on the pack's board:

1. **Blocks.** The solution goes through Python to blocks
   (`src/convert/to-blocks.js`). Every grey Python block is Python the palette
   has no block for, or a block the converter could not match.
2. **Taught in blocks.** The app's own rule (`src/learn/offer.js`): at most a
   quarter of the solution's lines, not counting blanks, comments and imports,
   are grey.
3. **Goals.** The blocks go back to Python, and each goal that reads only the
   program is checked against the solution and against that Python. A goal the
   solution meets and its blocks do not is one a student in blocks cannot meet.

## Reading the report

`report.md` has a section per pack:

- **Objectives with code, taught in blocks, no grey block at all**, then taught
  in blocks per mission. The headline numbers to move.
- **Gaps, by objectives where it stays grey.** Python's parser lists what each
  solution uses (calls, attributes, constants, language features); a use is a
  gap in an objective when it appears in that objective's grey blocks. `Used`
  is how many objectives use it, `Grey` how many have it grey, with the
  missions and one sample line. A use that is grey in some objectives and not
  others usually means the block exists but takes the wrong shape there: a
  number field where the code passes a variable, a dropdown where it passes a
  constant, or a keyword argument the block does not write.
- **Palette blocks no objective uses.** Often a block whose Python the pack
  writes another way, not a block nobody needs.
- **Code goals met by the solution but not by its blocks**, each with its
  check.

`coverage.json` has the detail behind it: per objective its block types, the
text of each grey block, its grey share and its goal results.

## Limits

- A grey statement holds everything inside it: a `try:` or `with` with no
  block makes its whole body grey, so the uses in that body show as gaps too.
  Close the outer gap first and measure again.
- A use is matched to grey text by name, so a name that is also part of a
  grey line for another reason counts as grey there. The ranking is a guide;
  the sample line shows what to look at.
- Goals that need a run, an event or a click are not checked.
