# Typed Python on show as blocks

What a program that began as typed Python promises once it is on show as
blocks. `src/blocks/typed.js` keeps the promise, `src/convert/keep.js` checks it
as a program opens. `tests/typed-programs.mjs` tests opening, and
`tests/typed-changes.mjs` makes each edit in blocks and in Python's own syntax tree
and compares the two, and `tests/typed-canvas.mjs` makes any edit the canvas offers
and looks at the lines it did not touch. `tests/typed-keys.mjs` types in every kind
of field with real keys, and takes the program in the middle of it.

## Untouched

- The program is the typed text, to the letter: in its file, in what Run sends,
  in the Python view, after a reload, and whatever board is picked.
- Opening a program never writes to its file.
- It opens as blocks only if the blocks write every word of it again, in order,
  top lines included. A piece they would write as anything else stays Python, in
  a grey block. A program they cannot write at all stays Python.

## After a change

Each change on the canvas is checked as it is made, before it is saved or run
(`src/blocks/check.js`). The program is held to what it was just before:

- it is Python still;
- each line nobody touched has its words;
- each name means what it meant ("What a name means", below).

Each program that passes is kept with a copy of its blocks, and that is the
program for all that reads it (`generatePython` and `savedBlocks`,
`src/blocks/generate.js`): what is on the canvas may be half way through a
change, or changed and not looked at yet. Whatever acts on the program for the
student asks `BlockWorkspace.finish()` first, so that it has their last change;
code that does not ask has the program from before it, never half of one.

A change that fails ends in that copy, whatever it was, with the same steps to
undo, and a message says so. What is typed in a field is one change, checked once
typing ends, and one step to undo. Until then it is saved as it is typed, but for
a name other lines go by, which waits for its end. A change that is done is saved
as it is, whatever is opened or half typed next: it is checked by itself, with
what is being typed left as it was. Run, the switch to Python, Share,
a save and a board or file picked meanwhile end the typing first. An undo that
does not bring back the program as it was at that step ends in the copy made
then. A check that takes longer than two seconds puts the program on show as
Python, and says that too.

Python a student is typing in a grey block may be half done. It stays on the
canvas, is saved, and Run reports it, as in the Python view. The other lines are
checked around it.

What each kind of change writes:

- **A line nobody touched** has the words it was typed with, in its place:
  `sleep(1)` stays `sleep(1)`, `1.0` stays `1.0`, a function stays where it was.
- **A line with a changed value** has its own words around the new value.
  `motors.run(LEFT, 50)` with the 50 changed is `motors.run(LEFT, 60)`.
- **A block whose own choice changed** (a dropdown, a variable, one more part)
  writes that one statement as a block from the palette writes it, its other
  values as typed, with brackets where they are needed.
- **Grey Python** says what the student wrote in it, and nothing is added for it.
  A body with only comments in it is an empty one: `pass` follows them.
- **A copy of a function** is a new function. The one it was copied from, and its
  calls, stay as they are.
- **A block that is moved** takes its words with it.
- **Spacing** may change once something is edited: indents become four spaces,
  a body starts on its own line, and more than three blank lines become three.
  Comments are kept, and may move to the line above.

## What a name means

Each use of a name is bound to one thing, by Python's own rules: an input of a
function, a name a function, class or comprehension gives a value itself, one the
program does, what an import brings, or a builtin. `src/blocks/names.js` finds it
for every name in the program, a function's closing `return` included, and
`tests/typed-names.mjs` holds it to Python's own compiler. The check then asks
three things of a change (`whatChanged`, `src/blocks/check.js`):

1. **A name the student did not choose keeps its binding**, on a line they changed
   too. A rename changes what a thing is called, never which thing it is.
2. **A name they chose is bound to what its block shows**: the function's own of
   that name where it has one, else the program's.
3. **Two things do not become one.**

Anything else is turned down. So is a change to a name whose scope the check
cannot tell (Python's type parameters): it does not guess. Grey Python is all the
student's choice while they type it.

Two changes of meaning are allowed, since they are what the student asked for:

- **What they take away is gone.** Once their own edit takes away the last line
  that gives a name its value (deleted, dragged out, switched off, or set to
  another variable), the lines that use the name mean what Python then finds.
  While any line still gives it one, it keeps its binding. A rename, or
  anything the blocks do by themselves, never counts as taking it away.
- **What it was, it may be again.** A name may go back to the very thing it was
  bound to before, when the line that gave it its value then comes back. Another
  thing of the same name is not it. This is remembered while the program is on
  show; after a reload it is not, and the change is turned down.

And a name that nothing gave a value may be given one.

An example of both:

```python
y = 2
def go(n, k):
    q, k = 5, 6
    y = 7
    print(y)
```

Here `print(y)` means `go`'s own `y`. With `y = 7` deleted, no line gives `go` a `y`:
`print(y)` means the program's, and prints 2. Now the input `k` cannot be renamed
`y`: the program's `y` is still there, so `print(y)` keeps it (1), and the input
is not the `y` it once meant. But `y = 7` dragged back in is, and `print(y)` prints 7.

More of what follows from it:

- In `def area(w, h)` with `side = w * 2` and `return side + h`, `h` cannot be
  renamed `side`: two things would be one (3).
- With a new "set total" put in a function beside its own `total = 41`, and that line
  deleted, the new line still gives the function its `total`: nothing changes
  meaning. (The blocks keep which it is, `own` in a block's `data`.)
- Where an input `n` is called `k` now, the program's `n` picked on a line is the
  program's: `global n` is written (2).

`tests/typed-means.mjs` makes each of these by mouse and keys.

## Renaming

Renaming a variable changes it wherever Python takes the name to be that
variable: in blocks, in grey Python, and in the functions on show as blocks,
which share their variables. It does not change a class's or a grey function's
own of that name, an attribute, or a keyword of another function. A name the
program already uses for something else is not taken, and a name an import brings
does not change: the variable keeps its name, and a message says why.

A function's input is renamed the same way: in the function's own lines, and in
the calls that give it by name (`go(n=2)`).

Capitals do not tell two names apart: with `B` in the program, `a` is not
renamed `b`. A program typed with both keeps both.

## Names the program has already

A new variable or function whose name is something else in the program (an
import, a class, a function) is written under another: `sleep2`. A name with a
number like that is never one the program uses already, whatever gives it its
value there. A block that
needs a module by a name the program uses brings what it needs by itself:
`from random import randint` where `random` is a variable.

A block that comes from the palette with a name to give a value to (a loop's
counter, a message, a file) has another where the program uses that one:
`message2`. So has a name added to a line that takes a value apart.

A state machine's state or task is a function like any: no two have one name, and
given another, the blocks and the Python that hand it over go with it. A name the
program uses for something else, Python's own `print` included, is turned down.

A repeat does not show its counter. It keeps the one it was typed with until a
line put in, moved or changed would meet it; then it counts with a name of its
own (`i2`). A line typed below it that reads what the counter was left at keeps
it as it is.

A block switched off is left out. In a value's place it is an empty place,
written as the palette writes one: `0`, `False`.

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
  a value and the function has no `x` of its own. It is asked name by name:
  `x, y = 1, 2` with another variable picked for `y` leaves `x` as it was.
- Nothing else: no `x = None`, and nothing for picking a board.

A block from typed Python that nobody changed never asks for an import. A program
that stopped for want of one still does, until a block that needs it is put in.

## Copied to another program

In any other program a block is a block like any: it writes its own Python and
brings the imports it needs.

## The first visit after the update

An earlier version kept only a typed file's blocks, which could say something
else than the file. A file blocks wrote, all but its blank lines, opens as those blocks, with what was changed
since. Where the way from Python to blocks does not load (offline), the blocks
stay, and the file's own text is kept beside it instead. For any other, the file is the program, as it was last saved, and blocks
changed since are kept as `<name>-recovered.py`. Nothing else is written until
that file has been read back; where it cannot be written, the blocks stay the
program, as the earlier version had them. All of that is one turn in the queue
of file operations: a save or a read asked for meanwhile comes after it, in the
order they were asked for.

## How it is saved

The project holds the program as Python, with its blocks beside it (`shown`,
`src/workspace/workspace.js`). The blocks are used only if they write that Python
again. A version that does not know them opens the program as Python.
