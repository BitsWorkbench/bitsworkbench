# Typed Python on show as blocks

What a program that began as typed Python promises once it is on show as
blocks. `src/blocks/typed.js` keeps the promise, `src/convert/keep.js` checks it
as a program opens, and `tests/typed-programs.mjs` tests it.

## Untouched

- The program is the typed text, to the letter: in its file, in what Run sends,
  in the Python view, after a reload, and whatever board is picked.
- Opening a program never writes to its file.
- It opens as blocks only if the blocks write every word of it again, in order,
  top lines included. A piece they would write as anything else stays Python, in
  a grey block. A program they cannot write at all stays Python.

## After a change

- **A line nobody touched** has the words it was typed with, in its place:
  `sleep(1)` stays `sleep(1)`, `1.0` stays `1.0`, a function stays where it was.
- **A line with a changed value** has its own words around the new value.
  `motors.run(LEFT, 50)` with the 50 changed is `motors.run(LEFT, 60)`.
- **A block whose own choice changed** (a dropdown, a variable, one more part)
  writes that one statement as blocks write it, its other values as typed. A name
  the program imports by name stays so, and a new one is imported the same way:
  RED changed to GREEN after `from colors import RED` adds `from colors import GREEN`.
- **A block that is moved** takes its words with it.
- **Spacing** may change once something is edited: indents become four spaces,
  a body starts on its own line, and more than three blank lines become three.
  Comments are kept, and may move to the line above.

## What blocks add

- An import, only when a block put in since needs it and the program does not
  have it at its top. It goes above the program's own imports, so a name the
  program brings itself still wins. (`import radio` stays first of all.)
- `motors.enable(True)`, only when a motor block is put into a program that never
  mentions `motors`. A pin's setup, only for a pin the program does not set up.
- `global x` in a function, only when a block put in there gives `x` a value and
  the function had no `x` of its own.
- Nothing else: no `x = None`, and nothing for picking a board.

A block from typed Python never asks for an import. A program that stopped for
want of one still does, until a block that needs it is put in.

## Copied to another program

In any other program a block is a block like any: it writes its own Python and
brings the imports it needs.

## How it is saved

The project holds the program as Python, with its blocks beside it (`shown`,
`src/workspace/workspace.js`). The blocks are used only if they write that Python
again. A version that does not know them opens the program as Python.
