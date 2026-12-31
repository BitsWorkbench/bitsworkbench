# Mission packs

A mission pack is an interactive textbook: missions of short objectives, each with
instructions, the code it builds toward, the goals that finish it, hints, and quizzes along
the way. This file is the format; `src/learn/pack.js` reads it and refuses a pack that breaks
it, naming every problem it finds.

The structure follows Firia Labs' curriculum (pack, mission, objective, quiz), with
three changes: every objective can be done in blocks or in Python, and the student can switch
between them at any time; a pack holds no script, since packs arrive as files and from teachers;
and the CodeTrek, the code an objective provides, is a set of chunks the student drags from
the palette into their own program.

## A pack file

One JSON file per pack. Every `id` is unique across the whole pack (missions, objectives,
quizzes and questions together), and progress is kept by these ids, so an id never changes
once a pack is in use.

```json
{
  "format": 1,
  "id": "SAMPLE",
  "title": "Pack title",
  "brief": "One line for the pack's card",
  "overview": "Markdown shown when the pack is opened",
  "complete": "Markdown shown when every mission is done",
  "board": "codebot",
  "avatar": "pack.png",
  "assets": { "pack.png": "data:image/png;base64,..." },
  "toolbox": [],
  "missions": []
}
```

| Field | Required | What it is |
|---|---|---|
| `format` | yes | `1`, `2` for a pack that uses `palette` (below), `3` for one with a `toolbox` or an SVG picture, `4` for one with a chapter's `camera`, `5` for one with a mission's `sim.sd`, `6` for one with a `--Demo--`, `7` for one that puts files on the SD card (`sim.sd.files`), or `8` for one with `standards`. A pack with a higher number than the app reads is refused with "needs a newer BitsWorkbench", so a pack written for this version says so plainly in an older one instead of failing on a field it does not know. |
| `id`, `title`, `brief` | yes | Text. |
| `overview`, `complete` | no | Markdown. |
| `board` | yes | `codebot`, `codex` or `codeair`: the board an objective runs on unless it names its own. The student runs it in the simulator or on a board over USB. |
| `licence` | no | Text: who owns the pack and on what terms it may be shared. Shown, small, under the pack's missions. |
| `runs` | no | `sim` or `usb`: a pack made for one way of running, so a guided pack does not ask (the demo is `sim`). Left out, the student chooses. |
| `avatar` | no | The name of an image in `assets`. |
| `assets` | no | Images the Markdown and avatars use, by name: base64 `data:` URLs of PNG, JPEG, GIF, WebP or SVG. A pack is one file, so its pictures travel inside it. An SVG suits a diagram (below, "Images"), and needs `"format": 3`. A file a mission puts on the SD card that is not a picture, such as a trained model, is a `data:application/octet-stream;base64,` URL, and needs `"format": 7`. |
| `toolbox` | no | The tools its words name (below, "The toolbox"). Needs `format` 3. |
| `standards` | no | What the pack teaches as a whole, by a framework's codes (below, "Standards"). Needs `format` 8. |
| `missions` | yes | The missions, in order. |

Any other field is an error, so a misspelt field name is caught rather than ignored.

## Missions

```json
{
  "id": "SAMPLE_Lights",
  "title": "Lights",
  "brief": "One line for the mission's card",
  "overview": "Markdown: what the student will build, and why",
  "complete": "Markdown: well done, and ideas to remix it",
  "avatar": "lights.png",
  "flow": []
}
```

`flow` is the mission's objectives, quizzes and journeys, in order. Each item has `type`, `objective`,
`quiz` or `journey`, and the fields below. A mission, and each objective, journey, quiz and
question, may also have `standards` (below, "Standards").

## Objectives

```json
{
  "type": "objective",
  "id": "SAMPLE_Lights_01",
  "title": "Lights On",
  "xp": 5,
  "instructions": "Markdown",
  "code": "from botcore import *\n\nleds.user(0b11110000)\n",
  "solution": "from botcore import *\n\nleds.user(0b11111111)\n",
  "trek": [{ "md": "Turn every light on.", "python": "leds.user(0b11111111)\n" }],
  "goals": [{ "md": "Light all eight user LEDs", "check": { "has": "leds.user(0b11111111)" } }],
  "hints": ["Markdown"],
  "complete": "Markdown: a short cheer, puns welcome"
}
```

| Field | Required | What it is |
|---|---|---|
| `id`, `title` | yes | Text. |
| `xp` | no | Points for finishing it; 5 when left out. |
| `board` | no | The board, when it is not the pack's. |
| `instructions` | yes | Markdown: the concept, then what to do. |
| `code` | no | The program the objective starts from: the student's program from the objective before, plus any scaffolding. Python that parses; a part left for the student is a `pass  # TODO: ...` line. |
| `solution` | no | A program that meets every goal. The answer key: never shown to the student. |
| `trek` | no | The CodeTrek: the chunks this objective adds, in order, each `{ "md", "python" }`. The palette shows them as cards in Python and as block stacks in blocks, `md` as each one's caption. A chunk's `python` parses; its to-dos are `pass  # TODO: ...` lines, which become "to do" blocks. |
| `goals` | yes | What finishes the objective: `{ "md", "check" }` each (below). |
| `hints` | no | Markdown, up to three. |
| `complete` | no | Markdown shown when the goals are met. |
| `blocks` | no | Whether the objective is taught in blocks, `true` or `false`. Left out, BitsWorkbench decides (below). |
| `sim` | no | `{ "room", "course", "camera", "sd" }`: where the simulated board starts, by the ids in `src/sim/kinds.js` (`ROOMS`) and `src/sim/world/courses.js` (`COURSES`), and the camera it starts with: `{ "mode": "chase", "turn": 155, "height": 0.2, "distance": 0.34 }`, a mode from `CAMERA_MODES` in `src/sim/kinds.js` and, for `chase`, degrees round from behind the robot (180 looks at its front) and, if wanted, how high above it and how far out from it the camera starts, in metres. A guided mission's `sim` is applied as it begins, in the simulator. `"sd": false` starts a CodeAIR with no SD card in its slot (format 5), for a mission about a program that finds none: `sdcard.mount()` says `False`. Left out, a card is in, and what programs saved on it stays there. `"sd": { "files": { "firia.tflite": "firia.tflite" } }` puts files on the card as the mission begins (format 7): each a path on the card and the name of a file in `assets`, replacing a file of that name, as a student copies a file onto the real card before a mission that reads it (a model for `tflite_detect`). |

The code is always Python. In blocks mode the student sees the same program as blocks, made by
the round trip, so goals, code and solution are written once.

The student can switch between blocks and Python at any time, mid-objective: the program is the
same, and the text, the CodeTrek and the palette follow the switch. But some Python has no
block (a `def` that returns a value, lists and dicts, f-strings, `try`), and stays a grey Python
block; an objective whose code is mostly grey blocks is Python in disguise. The imports at the
top of a program never are: the blocks write their own, so a `code` of nothing but
`from codex import *` opens as no blocks, and an import the grey Python uses goes with it and is
written in the Python again. So each objective is
**taught in blocks** or not. Unless its `blocks` field says, BitsWorkbench works it out from the
program the objective builds toward (its `solution`, else its `code`, else its CodeTrek's
chunks): taught in blocks when at most a quarter of its lines, not counting blank lines,
comments and imports, would be grey Python blocks, and not when more are or the code does not
parse. When a student is in blocks on an objective not taught in blocks, the objective says so,
with a button that switches to Python. Blocks stay there for a student who wants them.

While an objective with a `trek` is open, both palettes have a **CodeTrek** category at the
top: each chunk under its caption (the start of its `md`, as plain text), as blocks in blocks
mode and as a card of Python in Python mode. A chunk's imports go in once at the top of the
program, wherever it is dropped; in blocks they are the blocks' own business. A chunk's
`pass  # TODO: ...` lines are "to do" blocks, and stay "to do" blocks through the round trip.
Dragging a chunk in (or clicking its card) is the `trek-used` event.

## The palette

A beginner sees the same short palette in every mission: the board's categories and Python's
basics. Blocks for later wait in **libraries**, each a category of its own with the Python
module it imports (Random, with `random.randrange`), and in **"more" drawers** at the end of a
library's category. Logic, Math and Lists have a drawer too, with Python's own: a conditional
expression (`a if test else b`); min and max, `abs`, `int`, `round(x, 2)`, `//`, `math.pi` and the
trigonometry of radians; and a list's item at an index counted from 0 (`items[i]`), its copy and
clear. The **Python extras** library holds what fits no category: tuples, `x, y = ...`,
`try`/`except`, `try`/`finally` and `with`; a docstring is a block's comment. CodeAIR has six
of its own: **Flight** (`flight`: start moving and turning at a speed, stop and hover,
`fly.enable_flying`, `get_data` with its sensor groups, and the flight recorder's `rec.log` and
`recorder.print_report`, with `fly.start_linear_motion` in its drawer), **Blue LEDs**
(`blue_leds`: `leds.toggle` and `leds.set_mask`), **State machine** (`state_machine`: a task and a
state are hats that write their `def`, a state with the library's four parameters; `StateMachine()`,
`add_task`, `run_tasks`, `schedule`, `add_state`, `start`, `next_state` now or after a delay, `event`
and `enable_debug` to the console or the flight log, with `add_task` handing the task a value in
its drawer), **Camera** (`camera`: `camera.take()` and `camera.frame_available`), **Data pipe**
(`data_pipe`: `pipe.image`, `pipe.chart`, and `pipe.connect` to the data panel, the flight
recorder by its flight plan's name or `recorder.log_file`, with a chart's `series` in its drawer)
and **SD card** (`sd_card`: `sdcard.mount()` and `sdcard.is_ready()`, with `sdcard.umount()` in its
drawer). What a program does with a picture's pixels (bitmaps, shifts and masks, a vision model)
stays Python. CodeX has two: **Sound maker** (`soundmaker`, on with `soundlib`: an instrument from
`soundmaker.get_tone`, an MP3 track from `soundmaker.get_mp3`, ready or playing, and a variable's
`play`, `play(loop=True)`, `stop` and `set_pitch`, with `glide` in its drawer) and **CodeX extras**
(`codex_extras`: `display.width` and `display.height`, `display.fill`, `pixels.set` from a list,
`pixels.fill` at a brightness worked out, `accel.read()` whole and `light.read()`, with
`display.get_pixel` in its drawer). CodeBot has **CodeBot extras** (`codebot_extras`:
`prox.detect()` and `prox.range()` for both sides at once, at a power, sensitivity or number of
samples, `ls.check()` for all five line sensors against a threshold, for a dark or a reflective
line, `leds.prox` and `leds.user` from a value, and `accel.read()` whole). **Time** (`ticks`: `time.ticks_ms`, `time.ticks_diff` and
`time.sleep_ms`) is on every Firia board, and Random's drawer has `random.randrange` with a step. A student switches a library on with **Add a library**, at the foot of
both palettes, or by importing it in their Python; a pack, a mission or an objective can switch
libraries on with its `palette` field, which needs `"format": 2`:

```json
{
  "id": "LCX_Spinner",
  "title": "Game Spinner",
  "palette": { "libraries": ["random"], "more": ["random"], "only": null },
  "flow": []
}
```

| Field | What it is |
|---|---|
| `libraries` | Library ids, switched on in both palettes while any step of the mission is open. |
| `more` | Category ids whose "more" drawer opens already open. The student can still close it. |
| `only` | A list of category ids to show and no others (the CodeTrek always shows), for a quiz or a first lesson that wants a palette of a few blocks. A category named here that is a library is switched on. `null` undoes an `only` given above it. |

Every field is optional, and `palette` may sit on the pack (for all its missions), on a mission,
and on an objective or a journey: a step's libraries and drawers add to its mission's, and its
mission's to the pack's; `only` is the nearest one given. When the mission closes, its libraries
go away again, unless the student added them or the program uses them: a library stays while
its blocks are in the program, or while the student's Python imports its module, and goes when
they are deleted. An import the app writes itself (Math's random integer block writes
`import random`) is not the student's and switches nothing on.

The ids are BitsWorkbench's, one registry per board (`src/blocks/libraries.js`): today `random`
and `extras`, on every board, `ticks` on CodeX, CodeBot and CodeAIR, `soundmaker` and `codex_extras` on CodeX, `codebot_extras` on CodeBot, and `flight`, `blue_leds`, `state_machine`, `camera`, `data_pipe` and `sd_card` on CodeAIR. `more` also takes `logic`, `math` and `lists`, to open those
drawers (`"more": ["math"]` for a mission about circles). A pack naming a library its board does not have, a `more` drawer its board does
not have, or an `only` category its board does not have still opens: that name is left out, and
the console says which one and where, so a pack and the app can move separately. A
misspelt field, or a value of the wrong shape, is an error like any other.

## Journeys

A journey is a mission's work as small guided steps instead of objectives to read. A coach
points at one thing at a time on the real screen (Run, a palette category, the block to drag,
the text to change, a part of the simulated board), with a sentence or two; the step is met
the moment the student does it, checked as goals are; and the bubble turns green with a cheer
and Next. The bubble is headed by the objective the step serves ("Objective 4: Name that
number": a chapter is an objective, numbered as the mission bar numbers it, and its steps are the
goals over the simulator), never by a count of steps the student cannot see; a strip over the
simulator shows the same, with a dot per step. Each step asks for one action the coach can see
(a check met by doing it), so the next instruction follows the moment it is done. Starting a journey from the
drawer puts the drawer away; leaving it, or finishing, brings the drawer back at what follows.

The bubble never stops the student doing the step. It sits clear of the place it points at
and of where a step's block goes (its `to`; for a palette block with no `to`, the program), on
whatever side has room, and the coach slides the blocks area so that place is in sight, clear
of the palette's categories. Its − folds it to a small chip that a tap brings back (Escape does
the same), and while anything is dragged it fades and lets the pointer through. The first step
about the student's blocks also says, once, how to slide the blocks area. Its ‹ Back shows the
step before in the same chapter as it was left, done, with Next; the program and progress do not
change, and a chapter's first step has none.

```json
{
  "type": "journey",
  "id": "SAMPLE_Lights_J",
  "title": "Lights",
  "promise": "Markdown: what the student will have made",
  "chapters": [
    {
      "id": "SAMPLE_Lights_C1",
      "title": "Say it",
      "code": "from codex import *\n\ndisplay.show(\"Hi there!\")\n",
      "steps": [
        { "id": "SAMPLE_run", "say": "Press **▶ Run**.", "point": "run", "do": { "runs": true }, "cheer": "It ran!" },
        {
          "id": "SAMPLE_add",
          "say": "Drag **set all neopixels** under your **show** block.",
          "point": "palette-item:pixels.fill(...)",
          "palette": "lights",
          "do": { "has": "pixels.fill(...)" }
        },
        { "id": "SAMPLE_ask", "ask": "Which line lights CodeX up?", "answers": [{ "a": "`display.show(...)`" }, { "a": "`pixels.fill(...)`", "correct": true }] }
      ]
    }
  ],
  "solution": "from codex import *\n\ndisplay.show(\"Hi, I'm Sam!\")\npixels.fill(RED)\n",
  "complete": "Markdown: well done"
}
```

| Field | Required | What it is |
|---|---|---|
| `id`, `title` | yes | Text. |
| `promise` | yes | Markdown: shown on the opening card and in the drawer. |
| `file` | no | The Python file the journey is worked in, like `light_show.py`; left out, it is named for the title. It sits in a folder of its own named the same (`light_show/`), in the student's files (this browser, or their folder on the computer), so Run never takes another program's files to the board. A name Python can import, never `main.py`, `boot.py` or `code.py`. |
| `chapters` | yes | The steps in chapters, each `{ id, title, code, file, steps }`. `code` (optional) is the program at the chapter's start, the same in blocks and Python unless `pyCode` gives Python its own (a program written as a student of Python would, where the blocks write it their way): the journey begins in its file from the first chapter's, and a chapter can be started over from its own. `file` (optional): this chapter and those after it are worked in a file of that name, in the journey's folder, made from the chapter's `code` (or the program so far). `"fresh": true` on a chapter with `code`: reaching it from the chapter before also starts from its `code`; for a chapter that brings in code the steps before did not build (a variable, a new program). Give a fresh chapter its own `file` and nothing is asked. Otherwise the student carries on with their own program. `camera` (optional, format 4): the simulator's camera as the chapter begins, as in the journey's `sim` (`{ "mode": "chase", "turn": 180 }`), for a chapter that needs another view (the robot's front for its lights, behind it to drive). A chapter with none has the camera of the nearest chapter before it that names one, else the journey's `sim` camera, however the student arrives (straight on, resuming, back on the rail); a view already that camera is left as the student turned it. In a guided pack's simulator only, as `sim` is. A student's work is never lost: a file is only ever replaced with `code` when it holds the same program, or after the student chooses to save theirs under another name or to replace it. |
| `solution` | no | The capstone: the program at the end. The answer key, never shown. |
| `complete` | no | Markdown on the finish card. |
| `xp`, `board`, `sim` | no | As for an objective. |

Each step is either something to do or a question:

| Field | What it is |
|---|---|
| `id` | Unique, like every id in a pack. Progress is kept by it. |
| `say` | Markdown, a sentence or two, with `--Blocks--`/`--Python--` where the modes differ. |
| `point` | Where the coach points: a place (below). Left out, the bubble sits over the simulator. |
| `also` | More places to ring with `point`, as a list, when the student must change each (both wheels' speeds). The bubble stays beside `point`. |
| `palette` | For a `palette-item`: its category's id, opened for the student when the step starts. |
| `to` | For a block to drag: where it goes, as a place (`after:display.show(...)`). |
| `pyTo` | In Python, where the card goes, if not the line `to` names: a place, such as `end` (under the program's last line). A `ghost` step marks it with a drop line and an arrow. |
| `do` | What meets the step: any check (above), including events for journeys: `orbit` (the student turned the simulator's camera 45 degrees, by dragging or with the arrow keys), `palette` (opened a category; `"name"` its id), `goals` (folded or unfolded the goals over the simulator), `toolbox` (opened the toolbox from the mission bar), `tool` (opened a tool from its link, in a bubble or in the toolbox; `"name"` its id) and `sim-tool` (turned on one of the simulator's tools; `"name"` as for the place). In blocks, a step's checks see only the blocks snapped into the program (hanging from its start, a function or an event): a block still being dragged, or dropped loose beside the program, does not meet it. Left out, the step is one to read: its bubble has Next at once, with its `cheer` and its effects. |
| `ask`, `answers` | Instead of `say`, `point` and `do`: a question in the bubble, as in a quiz. |
| `goal` | Markdown, a few words: the step as a goal in the goals HUD over the simulator ("Run your program"). Left out, the first sentence of `say`. |
| `cheer` | Markdown: a few words when it is met (a step to read: with it). |
| `hints` | Up to three, Markdown, one at a time on request. |
| `more` | Markdown: more to read, folded. Left out where it has no words for the student's mode (a `--Python--` section alone, in blocks). |
| `skippable` | `true`: the student may skip it (any step that needs sight, such as turning the camera). |
| `onward` | `true`: once met, straight on to the next step, with no Next to press (a step that only opens the way to the next, such as opening a category of the palette). Its `cheer` is not shown. A step to read is not met: `onward` means nothing there. |
| `show` | A card beside the simulator, shown with the step's bubble or question (a `compare` on a step to do: once met, with the program the student made): `{ "card": "picture", "asset": "...", "caption": "..." }`, `compare` (the program as Python) or `callout`. |
| `fx` | Effects: `ghost` (while the step waits, the `point` block flies to `to`, with a hand; "Show me" plays it again), and once met (a step to read: with it) `beam <place> > <place>` (a line of light, to each part of a `part:`), `zoom <place>` (a magnifier on the board's screen), `pulse <place>` (each part glows), `morph` (each of the student's blocks lights in turn). Under reduced motion they stand still. |
| `mode` | `blocks` or `python`: a step only that mode plays. |

**Places** name things on screen, never selectors: `run`, `stop`, `pause`, `step` (shown once a
running program is paused), `switch` (Blocks or
Python), `sim`, `terminal`; `program`, the student's whole program (every block, or every line
in Python); `palette:lights`, a category by its id (`basics`, `screen`,
`lights`, `sound`, `sensors`, `radio`, `move`, `logic`, `loops`, `math`, `text`, `lists`,
`variables`, `functions`, `python`); `palette-item:` and a pattern, the block in the open
category whose code matches (where several do, the closest fit: the one with the least code beyond the match); `block:` and a pattern, the student's block whose statement
matches, `field:` its first text or number field (`field:2:pixels.set(...)` its second, counted
left to right from 1, so a step can point at an LED's brightness; format 3) and `after:` the
place just under it; where two blocks match, the first, and `block:2:` (or `after:2:`) the second, so
a step can point at the copy the student just made; `start`, the top of the
program, just under its start block, where a block goes in above the rest (blocks only; a block
dragged off the end of a program goes alone, so a step that trashes a to do block afterwards
puts the new block at `start`); `part:` and a regular
expression, the simulated board's parts by the names `pick` uses; `connect` (the connection
button), `files` (the open file's button, which opens the files list); `toolbox` (the toolbox
button at the foot of the mission bar), `rail` (the mission bar's objectives), `goals` (the goals
over the simulator); `sim-tool:` and `rotate`, `light`, `buttons` or `screen`, one of the
simulator's own tools.

A journey plays in the mode the student starts it in: the mode on show when they press Begin,
so a switch at the opening card is theirs to make. The program is the same in both, but
each step's words and places belong to its mode, so switching mid-journey pauses the coach
until the student switches back, or chooses to carry on in the new mode: the journey then
takes that mode's steps, from the first one in the same chapter not yet done.

**In Python** the same places point into the Python view, so a step is written once:
`palette:` is the Python palette's category and `palette-item:` its card; `block:` is the
editor's line whose statement matches, `field:` the first string or number in it (`field:2:` the second), and `after:`
the line under it. The bubble sits to the right of the code it points at, and the Python
palette is not opened for the student (its cards would cover the code a step may ask them to
click first): the ring is on the category until they open it. Effects made of blocks
(`ghost`, `morph`) are left out. Write the words for each mode with `--Blocks--` and
`--Python--` where they differ: in Python a card goes in under the line the cursor is on, and a
value card replaces what is selected ("click the red line, then the **time.sleep** card"). A
step that only one mode can do (pressing **Create variable**, dragging a block into a loop)
gets `"mode": "blocks"`, with a `"mode": "python"` step beside it that does the same in Python
("type `delay = 0`", "type `while True:` and indent the lines with Tab"). `tests/learn-words.mjs` reads
every guided mission as each mode's student does, and names the words that are the other mode's.

## Guided packs

A pack whose every mission is one journey is **guided**: it opens with no drawer, and the
mission controller leads. Nothing in the pack says so; it is the shape of its missions.

- **How it runs, once.** Opening the pack asks whether its missions run in the simulator or on
  the student's board over USB, and remembers the answer for the pack (the missions list can
  change it). The pack's board comes up at once, in the simulator or on USB, and nothing
  asks to connect again.
- **In tutorial mode.** The Learn button reads Exit tutorial, the way out at any time.
  Progress stays for next time; a reload comes back to the step.
- **The rail** shows, top to bottom, the mission pack and the mission, each by its `avatar`
  where it has one (its tooltip is its name alone), both opening the missions list, then the
  mission's chapters as numbered objectives: every number in sight,
  a green check in the corner of a done one, a lock in the corner of a locked one (grey), and
  the objective's name as its tooltip.
- **The goals HUD**, at the lower left of the simulator, shows the objective (the chapter) and
  its steps as goals, each ticked as it is met; folded, a box per goal with its words in the
  tooltip. It is open where the view has room, folded where it is short, and gone where the
  view is shorter still; the student's choice is kept. An ordinary objective shows its goals
  there too. With a board on USB there is no simulator to lie over: the goals have a row of
  their own over the terminal, under the strip with the mission, its steps' dots and the
  objective. A done one can be visited again, its steps
  marked done, with Next.
- **A board on USB** is used as it is, whatever was chosen for the pack. A step only the
  simulator can meet (its `do` is a `pick`, or a `stepped`, `orbit` or `sim-tool` event), or
  that points at **Step** or **Pause**, which a board on USB does not have, then says so, with
  a **Use the simulator** button: the mission's board comes up there with its `sim` setup, and
  the connection menu goes back to USB. (A paid
  step's `do` is judged by the class and not known here, so it makes no such offer: name the
  simulator in its words.)
- **In order, softly.** Missions and chapters open in order. Picking a locked one warns that
  things may not work as expected, and offers to unlock the next one only.
- **The controller has the screen.** Before each step it puts what the step points at in view:
  the simulator back if the student stopped it, the side panel wide enough to see it, the
  terminal open for a step about the terminal, a block scrolled into view, menus and the
  files panel shut. A coach's ring never sits on something off the screen.
- Finishing a mission opens the next one's card; after the last, the pack's `complete` words.
  Played in blocks, it offers the pack again in Python when the pack has words for Python
  (`--Python--` sections, or Python-only steps), and else to see the program in Python.

**The demo.** The welcome's Try a Demo! opens `public/learn/demo/DEMO.json`, a guided pack of
one CodeBot mission in blocks (`runs: sim`), in one click: past its opening card, straight into
its first step. Tried before and left part way, it asks whether to start over (from the first
step, in blocks) or carry on where the student was; finished, it starts over. Its file, `demo/demo.py`, is
replaced without asking when it holds only what the demo left there (the program as it was when
the student last met a step); changed by the student since, it is theirs to save under another
name, as for any mission. It is the app's own, under
the app's MIT licence, and is not listed among Learn's packs.

## Quizzes

```json
{
  "type": "quiz",
  "id": "SAMPLE_Lights_Quiz",
  "title": "Checkpoint",
  "overview": "Markdown",
  "complete": "Markdown",
  "questions": [
    {
      "id": "SAMPLE_Lights_Q1",
      "q": "Markdown: the question",
      "xp": 5,
      "answers": [{ "a": "Markdown" }, { "a": "Markdown", "correct": true }]
    }
  ]
}
```

Every question has at least two answers and at least one correct one. BitsWorkbench shuffles the
answers; with several correct, the student finds them all.

## Standards

What a piece of work teaches, by the codes of a framework such as AP Computer Science
Principles, so a teacher can see what a pack covers. A pack, a mission, an objective, a
journey, a quiz and a question may each have `standards`, a list of tags (format 8). Students
never see them.

```json
"standards": [
  { "framework": "AP-CSP-2027", "lo": "4.7.A", "ek": ["4.7.A.3", "4.7.A.6"], "skills": ["1.B", "5.E"], "fit": "direct" },
  { "framework": "AP-CSP-2027", "lo": "4.4.C", "fit": "lab" }
]
```

| Field | Required | What it is |
|---|---|---|
| `framework` | yes | The framework the codes are from. `AP-CSP-2027` is AP Computer Science Principles as redesigned for fall 2027. |
| `lo` | yes | A learning objective, unit.topic.letter (`4.7.A`). The unit and topic come from it, so they are never written. |
| `ek` | no | Essential knowledge statements of that learning objective (`4.7.A.3`). |
| `skills` | no | The framework's skills the work practices (`1.B`). |
| `fit` | yes | `direct`: teaches it as the framework frames it. `partial`: touches it, and needs the framework's framing added. `lab`: a device activity a lesson on it could be built around. |

One piece of work that serves three learning objectives has three tags, each with its own fit.
Tag objectives, journeys and questions; a mission covers what they are tagged with, each
learning objective once with the strongest fit any of them has (`missionStandards` in
`src/learn/standards.js`). Tag a mission or a quiz itself only for what none of its parts carries.

Each code must be one the framework has, and each essential knowledge code one of its own
learning objective's: the pack checker names any that is not, so a framework that changes its
codes gives a list to fix rather than a hunt. It also names a learning objective tagged twice in
one list (one tag per learning objective) and a code listed twice in one tag. The frameworks' codes ship with BitsWorkbench in
`src/learn/standards.js`, codes and short names only, never the framework's own statements.

## Markdown

Instructions, goals, hints and the rest are Markdown. On top of plain Markdown:

- **Blocks or Python.** `--Blocks--` ... `--/Blocks--` shows only in blocks mode, and
  `--Python--` ... `--/Python--` only in Python mode. Write the text once, and mark only what
  differs: "drag the block" against "type the line".
- **Sections**: `--Concept--` ... `--/Concept--` sets text apart as a panel.
  The kinds: `Concept` (a new idea), `Caution`, `Peek` (folded until opened), `Remix` (try it
  your own way), `Run` (run the program now), `Debug`, `Touch` (try it on the board),
  `ConsoleData` (read what the program prints) and `CheckTheTrek` (the CodeTrek has the code).
  `--File title={blink.py}/--` asks the student to make a new file of that name.
- **Tools**: `==term==` links the toolbox's tool for the term (above): a chip that opens it.
  A term no tool answers to shows marked, as plain text.
- **Images**: `![what it shows](name.png)` with a name from `assets`. The words in the brackets
  are the picture's text for a screen reader. A diagram (a hue wheel, a camera's field of view)
  is best an SVG: sharp at any size and small. It is shown as a picture, like any image, so
  nothing in it runs and it loads nothing from elsewhere; an SVG with a `<script>`, an event
  handler (`onload=`) or `<foreignObject>` is refused. Give the `<svg>` a `width` and `height`
  (its size in CSS pixels) with its `viewBox`: without them it is drawn at a default size. It
  is never wider than the pane.
- **Demos**: `--Demo name={threshold}/--` in an objective's `instructions` places one of the
  app's interactive demos there (format 6). A demo is the app's own code, so a pack names one
  and carries none: nothing a pack holds runs. The demos (`src/learn/demos/index.js`):
  `threshold`, a camera's grey picture of a dark line on a light floor beside its black and
  white copy, cut where the student slides (Fly with Code, Line Patrol). A mission that needs
  another is a new demo in the app, built the first time a converted mission needs it.
- **Videos** have no place in a pack: link to one (`[watch the kernel slide](https://...)`).
- **The app's name**: write `{app}`, never the name itself ("{app} saves your work as you
  go"), here and in any of a pack's words: titles, briefs, CodeTrek captions, quiz answers,
  `index.json`. It shows as the name in `src/brand.js`, so a pack reads right when the name
  changes. Code, solutions and checks keep `{app}` as written (it is Python's, there).
- **No HTML.** HTML in a pack shows as the text it is, and links go only to `http` and
  `https` addresses, opening in a new tab.

## The toolbox

A pack's **toolbox** is its reference: one short guide per idea a mission introduces (an API,
a block, a part of the board, a habit such as commenting), written once and kept by the
student as they meet it. A pack's words link a tool with `==term==` (Markdown, below); clicked,
the tool opens in the toolbox panel beside the simulator and is the student's to keep. The 🧰
button at the foot of the mission bar opens the panel any time, the count on it the tools
collected: the mission's own first, then every tool collected, by kind.

```json
"toolbox": [
  {
    "id": "codex-display",
    "name": "Display",
    "brief": "CodeX's color screen",
    "kind": "board",
    "board": "codex",
    "matches": ["display", "screen", "show"],
    "md": "CodeX's **display** is a color screen...\n\n```python\ndisplay.show(pics.HEART)\n```"
  }
]
```

| Field | Required | What it is |
|---|---|---|
| `id` | yes | Unique among the tools. Collection is kept by it. |
| `name` | yes | Text: the tool's title, and the term that links it. |
| `brief` | no | A line under the title. |
| `kind` | yes | `python` (the language), `board` (the board and its API), `computing` (ideas such as debugging) or `app` (BitsWorkbench itself). The list groups by it. |
| `board` | no | For a `board` tool: `codebot`, `codex` or `codeair`. |
| `matches` | no | More terms that link it, besides its `id` and `name`. Any case; a plural finds the singular. |
| `md` | yes | Markdown, with `--Blocks--`/`--Python--` where the modes differ. A tool may link other tools. |

In blocks, each `python` code fence in a tool shows as a picture of the blocks that make it,
with its Python folded under it; in Python, the code itself. So a tool's example is written once,
in Python, and reads natively in both. A tool's words follow the pack's rules: in Python, never
a word about blocks.

The toolbox is a pack's, never a mission's: a mission's tools are the ones its words link, and
a pack in two files (below) carries in each the tools that file's words link.

## Checks

A goal's `check` says what finishes it, as data. A pack holds no script.

Code checks read the student's program as Python, whichever mode they are in, since the blocks
make Python. A **pattern** is one Python statement or expression:

- Spaces, line breaks, quotes and extra parentheses do not matter, and numbers match by value
  (`1` is `1.0`, `0b11111111` is `255`).
- `...` stands for anything: an argument, an expression or a body. `f(...)` is a call of `f`
  with any arguments.
- A call matches a call with more keyword arguments than the pattern names.
- A body matches when the pattern's statements are in it in that order, with others between
  them or not.
- `if a: ...` matches an `if` with `elif` and `else` branches too.
- A comment at the end of the pattern's line asks for that comment: `pass  # TODO: Motors off` matches
  only a statement whose line ends with a comment holding those words, or with a comment line just
  above it (where a block's comment goes), in any case or spacing. A step can so point at one of two
  alike lines (`block:pass  # TODO: Motors off`). Only the pattern's first line counts: a comment on
  a later line of it, or in an `in` pattern, is ignored. Without one, comments do not matter.
- An expression matches wherever it is in the program; a statement matches any statement.
- The spellings blocks write match the ones a person types: `sleep(1)` matches
  `time.sleep(1)` in a program that has `import time` (a wait block writes that),
  `from time import sleep` matches `import time`, `global speed` matches a `global` line that
  names `speed` among others (a function's blocks declare every variable it uses on one line),
  and `x = x + 1` matches `x += 1` (a "change by" block). Not the other way round: a pattern `time.sleep(1)` or `x += 1` asks
  for that spelling.

| Check | Met when |
|---|---|
| `{ "has": "pattern" }` | The program contains code matching the pattern. Add `"min": n` for at least n matches, `"max": n` for at most n (`"max": 0` for none), `"in": "pattern"` to count only matches inside a statement matching that pattern (`"in": "if buttons.was_pressed(0): ..."`). |
| `{ "order": ["pattern", ...] }` | Code matching each pattern appears, each after the one before. |
| `{ "all": [check, ...] }`, `{ "any": [check, ...] }` | Every check, or any one, is met. |
| `{ "prints": "regex" }` | A run prints a line matching the regular expression. |
| `{ "runs": true }` | The program runs to its end, or is stopped, without an error. Add `"seconds": n` for at least n seconds of running, and `"pressed": n` for a run in which the simulated board's button n was pressed: CodeBot's BTN 0 and BTN 1 are 0 and 1, CodeX's keys 0 to 5 are up, right, down, left, A and B. On a board over USB the buttons can't be seen, so there any run meets it. |
| `{ "event": "name" }` | The student does something in BitsWorkbench: `edited` (changes the program), `file-created` (with `"name"`, a new file of that name), `trek-used` (drags a CodeTrek chunk in), `stepped` (steps through the program), `switched` (changes between blocks and Python), `started` (a program starts running, in the simulator or on the device: met while it runs, where `runs` waits for it to end or be stopped, so a step can say "watch it loop" before one that says "press Stop"), `variable` (with `"name"`: makes a variable of that name in the blocks, with Create variable or by renaming one; a variable no block sets yet writes no Python, so a code check cannot see it; in a journey, one made before the step opened counts; blocks steps only). |
| `{ "pick": "regex" }` | The student clicks a part of the simulated board whose name matches: the name the board's CAD model gives it, as listed in the built model's `public/sim-assets/models/<model>.parts.json` (made from `sim/assets/` by `sim/tools/build-models.mjs`). These are the names Firia Labs' packs use, such as `Cylinder.002` for one of CodeBot's buttons or `BTN_A` on CodeX. CodeBot's LEDs (`LED_user_0`) and its wheel encoders' discs (`ENCODER_L`, `ENCODER_R`) are named by its figure, `src/sim/view/codebot-figure.js`. A click is a press and release in place; a drag that turns the camera is not one. A part smaller on screen than a fingertip (44 pixels for a touch, 24 for a mouse), such as a NeoPixel on a phone, is met by a click within that square around it, on the board's side that shows it: the nearest such part, and only for a click that lands on no other small part (a click on a button never meets its neighbour's check). |
| `{ "pixel": n, "color": "GREEN" }` | While a program runs, the simulated board's NeoPixel n shows that color: a name from the boards' colors (`RED`, `GREEN`, `BLUE`, `YELLOW`, `CYAN`, `MAGENTA`, `WHITE`, `BLACK`, `ORANGE`, `PINK`, `PURPLE`, `BROWN`, `GRAY`, `LIGHT_GRAY`, `DARK_GREEN`, `DARK_BLUE`) or `[r, g, b]`. A color made dimmer is still that color, so a check can't tell `WHITE`, `LIGHT_GRAY` and `GRAY` apart, nor `BLUE` and `DARK_BLUE`; a pixel nearly off (below about 5% of full) shows no color. `BLACK` (off) can't be checked: every board's pixels start off. CodeX's pixels are 0 to 3, CodeAIR's 0 to 7; CodeBot's simulator shows none. What a pixel showed before the run counts while it still shows it, and so do colors the board's own libraries set (CodeAIR's flight library lights its pixels at takeoff). On a board over USB the pixels can't be seen, so there any run meets it. The class service does not judge it yet: not for a paid mission's `server` checks. |
| `{ "comment": "display.show(...)" }` | A statement matching the pattern has a comment with words in it: at the end of its first line, or among the comment lines just above it, where a block's comment is written. An empty comment (Add Comment with nothing typed), or one without a word of two letters, is none, and so is any comment in a program that doesn't parse. |

A goal once met stays met, and BitsWorkbench keeps which goals each objective has met. Code checks
are checked as the student edits, a moment after they pause.

A regular expression (`prints`, `pick`) must not be able to backtrack without end: the reader
refuses a repeat inside a repeat (`(a+)+`), a repeated choice (`(a|ab)*`) and back-references.
BitsWorkbench also tests each one away from the page on at most 1000 characters, and one that takes
over a tenth of a second never matches from then on.

## A pack in two files

A pack can be split: its first missions in one file and the rest in another, so the first part
can be shared freely. The second file continues the first:

```json
{ "format": 1, "id": "SAMPLE", "continues": "SAMPLE_Lights", "missions": [] }
```

`id` is the pack's own, `continues` the id of the last mission in the first file, and
`missions` the missions after it; `assets` (optional) holds the images its missions use that
the first file does not have. It has no other fields. Opened with the first part, its missions
follow the first part's, its images join the first part's, and progress carries across, since
it is kept by id.

## Paid missions

A class service (a build with a Classroom address) can hold a pack's later missions for the
classes that have it: the free first missions (the sampler) as one pack file, as above, and each
paid mission in a file of its own. The student's app reads them as a class session only, one at
a time:

- **The index** lists the paid missions in order, after the sampler's last one:

  ```json
  { "format": 2, "id": "PWR", "continues": "PWR_LineFollower",
    "missions": [{ "id": "PWR_HotPursuit", "title": "Hot Pursuit", "brief": "One line", "bytes": 812345, "sha256": "..." }] }
  ```

- **A mission's file** is the mission whole, `{ "format": 2, "id": "PWR", "mission": {...}, "assets": {...} }`,
  except that it holds no check and no correct answer: each goal's `check` is `{ "server": n }`
  (its place among the objective's goals), a journey step's `do` is `{ "server": 0 }`, and each
  question (a quiz's, or a journey's `ask`) says `"correct": "server"`, its answers marking none.
  A pack file that is not a paid mission's may not use either.

The service gives a mission's file once it is open to the student: the first paid mission, one
their class is assigned, the one after a mission it judged done, and one they opened before. Until
then the mission shows in Learn by its title, locked, and going to it asks the service again. The
app checks each file against the index's SHA-256 before it keeps it, and asks again only when the
index names a new one.

The service judges a paid mission's goals and questions. A moment after the student pauses, the
app sends what they did since the objective opened (the program, each run, things done in the app,
the lines printed and the parts picked, the latest of each), and the service answers which goals
are met; a question goes one answer at a time, never more at once than it has correct answers, and
the service answers whether it is right. Offline, a check waits on this computer and goes once
back online. One the service cannot judge just now (too many checks, or the service failing)
waits the same way and is tried again, after a minute or a few seconds more each time; the goal
or answer stays waiting, never judged wrong here, and the student is told once that the class is
busy and their work is kept. The service keeps the student's progress in paid missions and records it for the
teacher, so the app writes none of it; when a mission is done, the next one comes.

A class's license counts floating seats: a pack with 30 seats can have any 30 students on its
paid missions at the same time. A student holds a seat of a pack for five minutes after each read
of one of its paid missions or check on one. So while a paid mission is on show and the page is
visible, the app reads it again every 2 minutes by its ETag (a 304 that reads nothing); a hidden
page reads nothing and lets the seat run out. Moving off the pack's paid missions (to a free
mission, another pack, or out of Learn) gives the seat back at once
(`POST /client/v1/packs/{pack}/leave`), and so does the page going away, by `sendBeacon` with the
token as a `text/plain` body; leaving the class ends the session, which gives back every seat. Past
the seats nothing stops: the teacher is told and Firia Labs gets a flag.

The paid missions are kept in the browser for the student who opened them, and join the pack only
while that student is in a class session: with none, the pack is its free missions only. Leaving a
shared computer takes them with the student's other progress. learn-packs builds these files
(its `docs/paid-parts.md`); `tests/fixtures/paid/` holds a small pack built with it.

## The packs that come with BitsWorkbench

`public/learn/packs/` holds the packs BitsWorkbench offers in Learn, beside `index.json`, their list:

```json
[{ "id": "PWR", "file": "PWR.json", "title": "Coding with Robots", "brief": "One line", "board": "codebot", "avatar": "avatars/PWR.png" }]
```

`id`, `title`, `brief` and `board` are the pack's own (a test checks they match). `avatar` is
the pack's own picture (its `avatar` asset), copied out to `avatars/` so Learn can show it
without fetching the pack. Learn lists a board's packs under that board. Opening one
fetches it and keeps it in the browser, as a pack opened from a file is kept, so a newer
version on the site replaces the one kept before, progress stays, and it opens offline once it
has been opened online. The app does not download the packs themselves until one is opened.

These are the first missions of Firia Labs' curriculum packs (their samplers). They are made
in a private repository from Firia Labs' curriculum, and the rest of each pack comes to a class
through its class service, one paid mission at a time (above).
