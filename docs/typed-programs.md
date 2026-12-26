# Typed Python on show as blocks

What a program that began as typed Python promises once it is on show as
blocks. `src/blocks/typed.js` keeps the promise, `src/convert/keep.js` checks it
as a program opens. `tests/typed-programs.mjs` tests opening, and
`tests/typed-changes.mjs` makes each edit in blocks and in Python's own syntax tree
and compares the two.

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
  writes that one statement as a block from the palette writes it, its other
  values as typed, with brackets where they are needed.
- **Grey Python** says what the student wrote in it, and nothing is added for it.
- **A copy of a function** is a new function. The one it was copied from, and its
  calls, stay as they are.
- **A block that is moved** takes its words with it.
- **Spacing** may change once something is edited: indents become four spaces,
  a body starts on its own line, and more than three blank lines become three.
  Comments are kept, and may move to the line above.

## Renaming

Renaming a variable changes it wherever Python takes the name to be that
variable: in blocks, in grey Python, and in the functions on show as blocks,
which share their variables. It does not change a class's or a grey function's
own of that name, an attribute, or a keyword of another function. A name the
program already uses for something else is not taken, and a name an import brings
does not change: the variable keeps its name, and a message says why.

## What blocks add

- **For a block put in since:** an import, only when that block needs it and the
  program does not have it at its top. It goes above the program's own imports,
  so a name the program brings itself still wins. (`import radio` stays first of
  all.)
- **For a block that was changed:** what it writes is spelled as the program
  imports it (`sleep(1)` after `from time import sleep`). A name the program does
  not have is imported by itself: RED changed to GREEN after `from colors import
  RED` adds `from colors import GREEN`, and floor changed to round up adds
  `import math`. Never `import *`, which could give a meaning to a name on
  another line. If the program uses that name for something else, it comes in
  under another (`from colors import GREEN as colors_GREEN`).
- `motors.enable(True)`, only when a motor block is put into a program that never
  mentions `motors`. A pin's setup, only for a pin the program does not set up.
- `global x` in a function, when a block put in there, or changed there, gives `x`
  a value and the function has no `x` of its own.
- Nothing else: no `x = None`, and nothing for picking a board.

A block from typed Python that nobody changed never asks for an import. A program
that stopped for want of one still does, until a block that needs it is put in.

## Copied to another program

In any other program a block is a block like any: it writes its own Python and
brings the imports it needs.

## How it is saved

The project holds the program as Python, with its blocks beside it (`shown`,
`src/workspace/workspace.js`). The blocks are used only if they write that Python
again. A version that does not know them opens the program as Python.
