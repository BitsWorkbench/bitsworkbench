# Changelog

What changed for teachers and students, newest first. Each release is tagged
`v<version>` (see [RELEASING.md](RELEASING.md)); versions follow
[Semantic Versioning](https://semver.org/). A pull request a person would notice
adds a line under **Unreleased**.

## Unreleased

- A mission step that asks you to press Step, with a board on USB, says that it
  happens in the simulator and has a button to go there. A real board has no
  Step button. Before, a step to the end of the program did not say so.
- Copying your program into a folder on the computer takes the whole project:
  everything in its folder, or the files it imports. Before, only the open
  program was copied, and one that imports a file of yours stopped working there.
- When you open a shared project, one button saves it, with all its files, in
  your folder on the computer, and you go on working there. It never replaces a
  project of the same name, and you can leave the copy in the browser instead.
- If a file cannot be saved to the board while a program is running or being
  stopped, Run can be pressed again, and a CodeBot's wheels are stopped. If the
  board does not answer, a running program keeps its Stop button.
- The simulator can always be started again without reloading the page: if a
  board on USB takes over while it starts, or it cannot start, choose Simulation
  again.
- Reset in the simulator, and changing the room, keep the files your program
  imports, as a real board does. Before, the next Run said it could not find
  them.
- Stop and Escape give up a Run that is waiting for the simulator to start, and
  typing in the terminal meanwhile no longer loses the Run.
- The reset button on a simulated board never runs a program you ran on another
  board, and it always works again after the simulator is closed.
- If Python cannot load when you press Run (you are offline, say), the simulator
  says so and Run works again. Before, it looked as if the program was running,
  and Stop did nothing.
- Run pressed right after you change the simulator's room, or load saved props,
  waits for it to load. Before, the program could start in the old room and lose
  its robot when the new one appeared.
- Two rooms picked quickly in the simulator leave you in the last one.
- A saved set of props from another room, loaded while your program runs, asks
  you to press Stop first. Before, the picture changed to the new room and the
  robot stayed in the old one. The room menu now names the room it brings.
- Closing the simulator while Python still loads no longer counts as running your
  program in a mission.
- Renaming your file while the simulator starts no longer loses the Run that is
  waiting for it.
- What you type in a block right after another change is kept, on a slow computer
  too. In a program typed as Python, it could be undone, and the change before it
  with it.
- Share, beside the program's name, makes a link that holds the whole project:
  your program, the files it uses, and its board. Send it to another person,
  and it opens in their browser as a new copy, in blocks or Python as you had
  it. It never replaces what they have open, and nothing runs until they press
  Run. The program is in the link itself and is not sent to the site. A project
  too big for a link can be saved to files instead. Any program can be
  shared, whatever mission or class it was made in: the link holds its code,
  never the lesson. A very long program that arrives by a link opens as Python.
- Python you typed stays your Python when you look at it as blocks. Before, some
  programs came back from blocks saying something else (`if 0 < x < 10` lost its
  test, a `continue` in a forever loop became `pass`), or gained an import that
  made a program run that used to stop. Now the file, and what Run sends, stay
  exactly as you typed them, and changing one block changes only that line: your
  imports, your function order and `sleep(1)` or `1.0` stay as you wrote them.
  Python that no block can say stays Python, in a grey block. A block you add
  still brings the import it needs. A program already changed is not put back.
  Each change you make in blocks is checked as you make it: one that would change
  what another line means is undone, and a message says so. Pressing Run, Share or
  the switch to Python while you are typing a name takes the whole name, on every
  line that uses it. A change you have finished is saved even if you go straight
  on to type a name. Python you are still
  typing in a grey block stays, finished or not. A loop, message or file you
  add from the palette uses a name of its own, never one your program has, and a
  state machine's state or task takes its new name everywhere you use it.
- A function's input can be given a name of more than one letter again: typing
  one used to leave the editor stuck until the page was reloaded.
- The − on a function's input takes that input's value off the blocks that call
  the function. Before, it took off their last value, whichever input it was.
- Sending a program to a board keeps the terminal clean: the board's own replies
  to the upload ("raw REPL; CTRL-B to exit", "OK>OK>") no longer show. What your
  program prints is untouched, whatever it prints.
- If a board runs out of room partway through a file, the message says so, and
  the board's own error shows in the terminal. If the cable comes out during an
  upload, a message says that. Keys pressed in the terminal during an upload no
  longer end up in the file; Ctrl-C there stops the upload.
- CodeAIR's starter program and its flying examples no longer take off as soon
  as they run. They wait for button 0, lit blue, then beep three times, a second
  apart, before the propellers turn. They look at the button as it is, so a
  flicker on its wire that is over before they look does not start a flight. The
  short pulse of each motor after Run is CodeAIR's own self-test.
- CodeBot's starter program and its driving examples wait for button 0 too, with
  the front lights on meanwhile, so a CodeBot switched on or plugged in on a
  desk stays put.
- A CodeAIR or CodeBot starter program saved in this browser before that, and
  never changed, is replaced by the new one when it opens, and a message says
  so. A program with any change in it is left alone, and so is one in a folder
  on the computer or in a class.
- That now goes for every CodeAIR starter program there has been, in English or
  Spanish, whichever language it opens in, and for a saved Python file opened on
  its own. Some older ones still took off as soon as they ran, or with no beeps.
  In a second tab, which only shows the program, Run sends the new one too.
  So too for one saved while another board was connected, which still took off
  with no beep, and for a project file saved for another board, opened with
  CodeAIR plugged in.
- A program paused at a line has the line marked in a file with Windows line
  endings too.
- When a CodeAIR program opens that can start the propellers and has no beep in
  it, a message says so before you run it, with what to do. Your own imported
  files are looked in too, wherever the file is: in this browser, in a folder
  on the computer or in a class. Nothing in the file changes, and Run works as
  ever. It is a reminder: it does not check that a beep comes in time.
- A Python file with Windows line endings opens in the Python view as it should.
  Before, the last program stayed on show, and typing then wrote it over the
  file just opened.
- A starter program you have not changed is still known as one after you switch
  between English and Spanish, so picking another board opens that board's
  starter.
- A quick tap on a simulated board's button holds it down for a moment, so a
  program that checks the button now and then does not miss it. That goes for
  the buttons under the view, the ones drawn on the 3D board and CodeX's keys on
  the keyboard. A tap while the program is paused is still down for the next
  Step.
- **Save code as PDF**, in the ⋯ menu: the program and every file it imports,
  in the order it imports them, as one PDF ready to hand in (such as the
  program code an AP Computer Science Principles Create task asks for). The
  code is exactly as written, comments and all, in a monospaced font at 10,
  11 or 12 point with line numbers (they can be turned off). A long line
  wraps with a mark rather than being cut off. The other files in the folder
  can be added. The PDF is made in the browser, offline too, and holds
  nothing but the code: no name, no class, no lesson. Emoji, joined ones like
  👩‍💻 too, are drawn whole and copy out as written (in a reader that keeps
  what a PDF says its text is; one built on pdf.js, such as Firefox's, can
  copy 👩‍💻 as 👨‍💻, as both are one drawing), and so are comments in
  Chinese, Japanese, Korean, Hebrew, Arabic and Hindi: right-to-left text
  reads right to left, and Arabic and Devanagari letters join as they should.
  It is marked as browsers mark it; how it copies depends on the reader, as
  with a PDF a browser prints.
- The terminal's own lines, such as "CodeBot connected", no longer break into
  the middle of a line the board is writing (its start-up banner), and wrap
  at spaces rather than in the middle of a word.
- Mission packs can say what they teach by the codes of a curriculum
  framework, starting with AP Computer Science Principles as redesigned for
  fall 2027: a pack and each mission, objective, journey, quiz and question
  can carry its learning objectives, essential knowledge and skills, and how
  fully it teaches each. A code the framework does not have is caught when the pack
  is read. Students never see these tags. Packs that use them say format 8.
- The simulated CodeAIR has an SD card: `sdcard.mount()` works, and what a
  program saves in `/sd` (a flight log, a picture from the camera) stays on
  the card for the next program. The Files panel lists the card's files
  under **On the board**, where a log opens as text and a picture as a
  picture, ready to download. A mission can start with the slot empty, to
  show what a program does when there is no card.
- The simulated CodeAIR runs trained neural networks: `tflite_detect` loads a
  TensorFlow Lite model from the SD card and runs it on camera frames, giving
  the scores the drone gives, in the time it takes the drone. A mission can
  put the files it needs on the card as it begins, such as the model that
  finds Cody and the helipad.
- A mission's instructions can hold an interactive demo. The first lets the
  student slide a threshold and watch a camera picture of a line turn black
  and white, ready for Fly with Code's Line Patrol.
- In a guided mission, the guide's bubble is headed by the objective the step
  works toward ("Objective 4: Name that number"), the same number and title as
  the objective on the right and in the goals list, in place of "Step 12 of
  19", a count the student could not see anywhere else. Making a variable now
  counts as soon as it is made: the guide no longer waited, with no next
  instruction, after **Create variable** until the variable was used. A new
  **set** block from the Variables palette holds a 0 to change, and an empty
  slot in **create text with** no longer writes extra Python (a program with
  one shows `print('')` where it showed `print(str('') + str(''))`). On a
  phone, what the guide points at is where a tap reaches it: a category is
  scrolled clear of the palette's size button, and a number at the end of a
  long block is slid clear of the trash, the zoom buttons and the edge of the
  blocks area (tapping it opened the trash). A step about **break out of
  loop** points at it, not at the whole loop around it. A step that puts a
  block inside an empty **if** shows the outline of the block there.
- Coding with Robots and Fly with Code: every step is one thing to do, a step
  in blocks speaks of blocks (and its Python stays with Python), a part to
  click is ringed in the simulator, and the toolbox shows each board its own
  examples. A part behind the board is shown from where it can be clicked.
- In a guided mission, Python with a line indented under nothing no longer
  counts as a finished step: Python stops at that line, and now so does the
  check. The guide's bubble keeps off a block just made with **Duplicate**. A
  name Python has not met is reported as "Python doesn't know this name".
- Coding with CodeX: every step of missions 3 to 6 is one thing to do, which
  the guide sees and answers with the next. Steps that asked for two or three
  changes at once (add a block, then change its color, then its wait) are
  split, and the guide points at the block each step changes.

- In the Files panel, a file on the board that is not a program, such as a
  log.txt a program wrote, opens to show what is in it, with a button to copy
  it; a copy in this browser shows the same way. Clicking a file on the board
  again no longer makes another copy each time: the copy made before is
  opened, or kept, while it is unchanged.
- On a real board over USB, the terminal shows only the student's own
  program: Run and copying a file to the board no longer show "raw REPL;
  CTRL-B to exit", the OKs or the soft reboot's lines, and Stop no longer
  shows a KeyboardInterrupt traceback or CodeBot's line that turns its motors
  off. With the board's files open, Stop could wait forever and leave
  CodeBot's motors on; it now always finishes and turns them off.
- The CodeBot bench checks: the wheel check counts a wheel at full speed
  (it said "too fast to count" at 75% and 100%), and the buttons check
  counts a press once even on a switch that bounces, and says when one does.
- In the simulator, **⤵ Step** now shows beside Run before a program runs. It
  starts the program paused at its first line, so a program that finishes in a
  blink (four colors on one light, two messages on the screen) can be watched
  one line at a time. Until now Step appeared only once a running program was
  paused, which a program with no waits never gave the chance to do.
- In the simulator, sleeping for less than no time is an error, as on the
  board: CodeX says "sleep length must be non-negative" and CodeAIR "seconds
  must be >= 0", at the student's line. It used to return quietly.
- A mission pack can have a **🧰 toolbox**: a short guide to each idea a
  mission introduces, opened from a word in the mission and kept by the
  student, with the mission bar's 🧰 listing every tool found. In blocks a
  tool's examples show as blocks, with their Python folded under them; in
  Python, as Python. A student who switches to Python at a mission's opening
  card now plays it in Python instead of finding the guide paused. The coach
  keeps clear of the files list it has just opened, and puts the toolbox away
  when it moves on, so the simulator is in sight again. Coding with CodeX
  (until now Python with CodeX) has its first two missions as guided steps,
  in blocks and in Python; it stays Coming soon on the site.
- Mission packs can carry diagrams as SVG pictures, sharp at any size and
  shown as pictures only, so nothing in them runs (docs/mission-packs.md).
- In a class, a paid mission's seat is shared fairly: a student holds one
  only while working on that pack's paid missions. Leaving the pack, or the
  page, gives it back at once, so the next class finds the seats free; a tab
  left in the background lets it go after a few minutes.
- In the simulator, a CodeAIR's downdraft is now as strong as a real one's,
  from its weight and rotors, and blows along the floor in a thin layer. It
  blows a new tent card prop across the floor and rolls a paper cup that is
  lying on its side, and balloons still scatter. Standing things stay up, as
  they would: the air pushes at their base or presses down on them. The new
  paper cup and the water bottle go over when a guard hits them.

- In the simulator, a CodeAIR now meets walls, boxes and props with its real
  shape: its four round prop guards, its body and battery, its arms and its
  feet. A guard touches a wall where you would expect, a thin post can come in
  between the front guards, and on a ramp it lands flat on its feet along the
  slope instead of sitting level. It knocks the water bottle over when a guard
  hits it; its downdraft alone no longer does, which came from the old, rounder
  outline. Flying it is unchanged.
- In the simulator, props can move. A CodeBot pushes the tennis ball and it
  rolls on; it slides the water bottle along; balloons are a new prop, light
  and bouncy. A box, cylinder, sphere or ramp has a mass you can set, with an
  Immovable checkbox for one that should stay put; a heavy one stops a
  CodeBot as a wall does. CodeAIR's downdraft scatters balloons under it.
  Shapes in layouts saved before this
  stay put, as they did.
- In the simulator, a CodeBot driven off an edge now falls the way a real one
  does. It tips over once its weight is past the edge, falls, lands nose
  first and drives on. A big drop can leave it on its back. Before, it
  dropped to the floor in an instant. A ramp's low end now sits above a line
  course or mat at its foot, so the mat no longer shows up the ramp's slope.
  The tennis ball is matte felt instead of shiny, and the water bottle no
  longer shows a small cube inside it.
- A CodeBot on USB connects cleanly again. Connecting stopped the robot's own
  program and then turned its motors off with a line its fresh prompt did not
  understand, which raised an error, which turned the motors off again, over
  and over, with a "Something has no name yet" message each time until the
  cable came out. Turning the motors off now imports what it needs and cannot
  fail, and a hiccup there is never shown as the student's error or retried.
- CodeBot's sensor missions as blocks: a new **🔧 CodeBot extras** library
  reads both proximity sensors at once, at a power and sensitivity, and how
  close something is on each side; checks all five line sensors at once
  against a threshold, for a dark or a reflective line; lights the proximity
  and user lights from a value the program works out; and reads the whole
  accelerometer. A side's name picks one of a pair as blocks too
  (`sensed[LEFT]`). Hot Pursuit, in Python with Robots, is now taught in
  blocks from start to finish. The library loads the first time it is
  needed.
- CodeX's game and music missions as blocks: a new **🎺 Sound maker**
  library plays an instrument (trumpet, flute, violin and others) or an MP3
  track in the background while the program carries on, changes an
  instrument's pitch as it plays, glides it to a new note, loops a track and
  stops either. A new **⏱️ Time** library reads a clock in milliseconds,
  takes the time between two readings and waits in milliseconds, on every
  Firia board. A new **🔧 CodeX extras** library has the screen's width and
  height, fills the screen, sets all four pixels from a list, lights them at
  a brightness from a variable, and reads the whole accelerometer and the raw
  light level. Random's drawer picks a number counting by a step. Each loads
  the first time it is needed.
- CodeAIR's camera missions as blocks: a new **📷 Camera** library takes a
  picture and says when a fresh one is ready; a new **📈 Data pipe** library
  sends a picture or a value to chart to the data panel, and chooses where
  the pipe sends them (the data panel, the flight recorder or its log file);
  a new **💾 SD card** library mounts the card and says whether it is ready.
  Each loads the first time it is needed, and switches on with **Add a
  library**, a mission, or Python that uses it. Working with a picture's
  pixels, and vision models, stay Python.
- CodeAIR's multitasking missions as blocks: a new **🔀 State machine**
  library has a **task** hat for what runs every so often and a **state**
  hat for what the drone does in each state, as it enters, leaves or is sent
  an event, with blocks to make the machine, run a task every few seconds or
  once later, run the tasks that are due, add states, start, go to another
  state now or after a delay, send an event, and show debug messages on the
  console or in the flight log. It loads the first time it is needed, and
  switches on with **Add a library**, a mission, or Python that imports
  `state_machine`. A state or task typed in Python opens as its hat.
- CodeAIR's later missions as blocks: a new **🧭 Flight** library starts
  moving or turning at a speed and keeps going while the program carries on,
  stops and hovers, switches flying on and off, reads the flight
  controller's sensors (rangers, position, velocity, attitude, gyro and the
  rest) as a tuple to set several names from, and writes to the flight
  recorder's log and prints its report. A new **💡 Blue LEDs** library
  toggles a blue LED and lights several at once from a binary mask. Each
  loads the first time it is needed, and switches on with **Add a library**,
  a mission, or Python that uses it. A log keeps the recorder's name the
  program gives it (`rec.log(...)`), in the flight plan or in a function it
  calls.
- The first visit downloads less: turning Python into blocks loads the first
  time it is needed (showing Python, opening a Python file, opening a pack).
  Offline before it has loaded, Python stays Python, just as it was typed or
  saved, and the page says blocks did not load; back online, the same switch
  makes it blocks.
- While the blocks are getting ready, the canvas waits read-only and the
  switch to Python is off, so nothing dragged in or typed then is lost when
  the program arrives. If that part, or a library, never answers, after 20
  seconds the program opens as its Python (or, for a library, as a program
  that did not load) and saving goes on; should it come after all, the next
  try has it. A library or the Python editor that failed to load offline
  loads again once back online, with no reload.
- More of Python as blocks, out of a beginner's way. Logic, Math and Lists
  each have a **More** drawer: a conditional expression (`a if test else b`);
  the smaller or larger of two numbers, absolute value, the whole number part,
  rounding to decimal places, whole-number division (`//`), pi, and sine,
  cosine and tangent in radians; and a list's item at an index counted from 0
  as Python counts (`items[0]`), setting one, a copy and emptying a list. A
  new **🐍 Python extras** library has tuples, setting several names at once
  (`x, y = 3, 4`), `try`/`except`, `try`/`finally` and `with`. A docstring
  becomes the comment of its function or of "on start", and is written back
  as a docstring. Python with any of these now turns into these blocks
  instead of grey Python blocks. The palette a beginner sees is unchanged,
  and a program saved before opens as it was.
- A saved program is never lost when a version cannot open it: one saved by
  a newer version, still cached in the browser, or one that was cut off. The
  page keeps a copy, writes nothing (no saving, no files, no Run) and says
  what to do: reload for the newest version, or start over with the copy
  kept. A copy a later version opens never goes over newer work: it becomes
  a file of its own. Every save now carries the blocks' format version, so
  a later version whose blocks changed is recognised the same way (for
  contributors: bump it with any block change, see CONTRIBUTING.md). A
  program file left open with nothing else saved now opens, instead of
  the starter program going over it.
- Libraries: blocks that wait out of a beginner's way until something asks
  for them. The palette a student sees is the same as before, with **Add a
  library** at its foot; a library added there is a category of its own in
  blocks and in Python, and stays after a reload. A program switches it on
  for as long as it uses it: its blocks on the canvas, or its import typed in
  Python (`import random`), until they are deleted. An import the app writes
  itself switches nothing on. A mission can switch it on while it is open
  (a pack's `palette` field, format 2). A library's rarer blocks sit
  in a **More** drawer at the end of its category. The first library is
  **Random**: a random number below a number (`random.randrange(10)`), and
  in its drawer one from a number below another (`random.randrange(1, 7)`).
  A library's blocks load the first time something needs them, so a first
  visit carries only its name.
- More of the Mission Packs' Python opens as blocks. Take off, fly, turn,
  circle, a NeoPixel, a CodeAIR blue LED, a line sensor reading, a wheel
  encoder and one motor take a number or a variable in their slot, and still
  show the same number or dropdown until a student puts something there.
  Print takes several values with its +; CodeX's print and draw text take a
  size and read every way the missions write them (`x=20, color=WHITE,
  scale=3`); `fly.steady()` is the hover block; CodeAIR's buttons write
  `BTN_0` and `BTN_1`; the flight plan keeps the recorder's name as the
  program wrote it, and from the palette never takes a name the program
  uses (`rec2` beside a student's `rec`); light
  gray and transparent are in the color block; and a value block on a line of
  its own (`buttons.was_pressed(0)` to clear a press) is a block. Imports a
  program states before using them stay, even with nothing else in it. A name
  the program gives its own meaning (`WHITE = RED`, `BTN_0 = 1`) stays its
  own, a typed program that never turns its motors on still doesn't, and
  `round()` no longer brings `import math`. Projects saved before open with
  their numbers and choices as they were.
- The simulated CodeAIR no longer sinks into the floor: dropped or held
  tipped, it lands on the edge of a prop guard and tips down flat, and level
  it stands on its battery cage's feet instead of a few millimetres into the
  floor.
- The simulated CodeAIR's motors, prop-guard cups and propeller hubs are
  round again, not six-sided, and the model shades smooth.
- A new version that changes a simulator room (CodeX's garden, say) shows
  it after Update, as it does everything else: no more hard reload to see it.
- In the simulator, CodeAIR's `pipe.ping()` is answered, so
  `recorder.print_report()` prints the last flight's log, as it does on a
  CodeAIR plugged into the page.
- The simulator's bar is simpler: CodeX opens with its on-screen buttons
  hidden (the bar's button shows them), the simulation speed menu is gone
  from every board's bar for now, and the settings panel opens over
  everything else on the view.
- The simulated CodeX now stands upright, its screen facing you, and its
  accelerometer reads that way (+1 g on y), in front of a softly blurred
  garden so the board stands out. Three buttons under the view show or hide
  its controls over it: rotation (a slider and an editable angle, to tenths
  of a degree, for each of its own axes, with its axes drawn from the
  accelerometer chip while it shows), ambient light (which the light sensor
  reads, and which visibly lights the scene), and its buttons (the arrow keys
  and A and B on the keyboard work too). The screen-only view has a display
  icon.
- A lit LED's or NeoPixel's glow in the simulator stays on the light,
  facing out of the board: no line cuts across it as the camera turns, and
  none of it shows behind the board.
- The simulated CodeAIR can be moved by hand from the keyboard too: with the
  move button on, the arrow keys and Page Up and Page Down slide and lift it
  (or the reflector card), Shift with them turns and tips it, and Home sets
  it level.
- A Data tab beside the terminal shows what a program sends through CodeAIR's
  data pipe, from a real CodeAIR on USB or a simulated board: live charts
  (a line per series, the last five seconds or the whole run, saved as a
  spreadsheet), pictures such as camera frames (the newest large, the ones
  before in a strip, saved as PNG) and messages. It appears, open, the first
  time data comes; after that a dot says new data came. With the side made
  wide enough, the terminal and the data can sit side by side.
- The simulated CodeAIR has its camera: the camera button in the simulator's
  bar shows what it sees in a corner of the view, live, looking straight
  down from under the drone's nose as the real one does.
- In the simulator, CodeAIR's `camera.take()` returns a real picture of
  what is under the drone, 160 x 120 in colour or grey, as the device's does,
  so `pipe.image(camera.take())` and CodeSpace's line-following and
  colour-tracking lessons work: `frame[x, y]`, `displayio.Bitmap`, and
  `img_utils.detect_color_blob` and `save_bitmap_file`.
- The simulated CodeAIR can be picked up: a move button in the simulator's
  bar shows arrows to slide and lift it and rings to turn and tip it, big
  enough for a finger on a phone or Chromebook. A card button puts a
  reflector card in front of it for its rangefinders to see, which the same
  handles move. Turned off, the drone is let go and settles on the floor.
- A simulated CodeAIR's `pipe.chart()`, `pipe.text()` and `pipe.image()` no
  longer print scrambled characters in the terminal: they send the same data
  a real CodeAIR does, ready for a data panel. The simulated CodeX and CodeBot
  can send it too, with CodeAIR's `embedded_data` module.
- A simulated CodeAIR's sensors read as the drone's own flight firmware
  reports them: the gyroscope's raw counts and the flow sensor's axes have the
  drone's signs, each ranger reads at its own rate, the magnetometer reads 0
  (CodeAIR has none working), and the barometer works out its height as the
  firmware does. Its battery sags while the motors run and runs down as it
  flies. The motor test (`set_param('motorPowerSet.enable', 1)`) spins each
  motor at the power set, and it is heard.
- A simulated CodeBot that drives into a wall at 50% power or more no longer
  stops dead: its wheels slip and keep spinning, a little slower, as a real
  one's do on a school's floors (below that they stall). Its encoders count
  the spinning. It still climbs and comes down a line track's ramps without
  slipping.
- On a phone, the box for changing a value in a block opens near the top of
  the screen and stays clear of the keyboard.
- Picking another room for the simulator brings the camera back to the
  robot, at its start in the new room.
- The welcome offers its languages, English and Español, so a student can
  pick Spanish before trying the demo.
- A board on USB that is running a program when it connects is stopped, as
  Stop would, so its prompt shows and it is ready at once. Run copies to the
  board only the files beside the program that it imports, and says nothing
  of the others (an example opened beside it, say).
- BitsWorkbench is no longer called a beta: the mark beside the name and the
  word in the page's title are gone, and Learn's tooltip says what is inside.
- The app says Python: the board for any other Python prompt is "Other
  Python board", and its switch names the firmware it speaks, MicroPython or
  CircuitPython.
- The terminal shows only what the device says: no more "Sending your program"
  or the simulator's hello line.
- A finished mission celebrates louder, with a cheer of its own each time.
- The right-hand panel hides with a button beside the view switch, giving the
  blocks the whole width; it stays hidden after a reload and comes back on Run
  or when the simulator starts.
- The terminal is called Terminal, with an icon, a copy button that puts its
  text on the clipboard, and a trash can to clear it. The simulator button has
  an icon of its own, and the file name a document icon.
- Learn is a drawer that flies out from the right, half the screen or more.
  The board comes first, and its mission packs follow its examples under
  "Mission Packs - Tutorial Learning Path", each with its picture. A pack
  begun before offers Resume or Start over (which warns that the progress
  goes and the code stays). A pack opened from a file lands in Learn's list,
  marked Local file, to start from there. With CodeBot chosen, Try a Demo!
  is first under the board switch: the welcome's guided demo, any time.
- One connection button takes the place of Connect and Simulate: it says
  where programs run, Simulation or USB, and its menu switches between them.
  There is no unconnected mode: with no board on USB, or once one is
  unplugged, programs run in the simulator.
- Each file in the file browser has a Download button, and the browser's own
  files have an Open from the computer button. The ⋯ menu keeps only Help,
  About and Language: the examples are in Learn.

- A new version that comes out while the app is open, in a tab or as an installed
  app, is offered with a small notice: Update moves to it when you choose, your
  program kept, after a word on what it would stop (a running program, a connected
  board). Later puts the notice away.
- A program's imports no longer open as a gray "run Python" block. A mission
  that starts from nothing but `from codex import *` opens with no blocks, and
  an import that the remaining gray Python uses is written in the program's
  Python again, without a block of its own.
- A tutorial's instructions no longer get in the way of a step: the bubble keeps clear
  of where a block goes, folds to a small chip with its − button (a tap brings it back),
  and fades out of the way while a block is dragged. On a phone, the blocks area slides
  so the drop spot is not hidden under the categories, and the first tutorial says once
  how to slide the blocks area yourself.
- About links the source code on GitHub and a new Licenses and notices page
  (licenses/), which says what each part of the app is licensed under.
- The app's English is spelled the American way: color, gray.
- In the simulator, CodeAIR's reset button can always be clicked: a propeller
  that stopped with a blade over it no longer blocks the click.
- A privacy policy (privacy/) and an accessibility statement (accessibility/),
  in English and Spanish, linked from About.
- **Update my CodeAIR**, in the connection menu: puts CodeAIR's December 2026
  firmware on the drone from Chrome or Edge on a computer, step by step, and
  keeps the student's files. The drone then updates its flight controller as it
  starts.

### Tested on real hardware

- **CodeX**, over USB: connected as a CodeX, and as an Other Python
  board running the Blink example until Stop.
- **CodeAIR**, over USB: its firmware updated, and programs run.
- **CodeBot** has been tested in the simulator only, not yet on a real board.

## 0.1.0-beta.1 (2026-11-25)

The first Beta of BitsWorkbench, ahead of its official launch on
December 3, 2026. The repository is now github.com/BitsWorkbench/bitsworkbench
(the old address redirects). Everything it holds:

### Editor
- Blocks for CodeBot, CodeX and CodeAIR, each in its category's colour, with dark
  text for contrast, matching the boards' documented Python.
- Blocks and Python, one click apart. Python turns back into blocks, and any
  Python with no block of its own stays as it is, in a grey Python block, with a
  quiet mark beside its line.
- A real Python editor (CodeMirror): colours, auto-indent, undo, find and replace,
  with the blocks' palette beside it as Python to drag in or click.
- My blocks: save a grey Python block to your own palette category.
- For small screens, the » / « button at the palette's foot shrinks both palettes
  to their colours and emoji, and back.
- Files: programs are `.py` files that save themselves, kept in the browser or, in
  Chrome and Edge, in a folder on the computer. Make, rename and delete files and
  folders; Run also puts a program's other `.py` files on the board, so it can
  import them.
- A first program is `my_program.py`: `main.py` is only the board's name for the
  program Run sends. Files made before keep their names.
- Waits are in seconds; `change x by 1` writes `x += 1`.

### Boards and the simulator
- Plug in a board over USB: it is detected, and only its blocks are offered. A
  full terminal to the board.
- Simulate a CodeBot, CodeX or CodeAIR with no board, in a gymnasium, a
  classroom, a cafeteria or an auditorium: driving, line and proximity sensors,
  the CodeX screen, buttons, tilt and sound, CodeAIR flight and its rotor whine,
  radio between simulated boards. Run, Stop, Pause and Step, `input()`, and
  clicking a board's buttons.
- A simulated CodeX plays its built-in sound files (`audio.mp3("sounds/welcome")`
  and the rest of its sounds/ folder), and the program waits while one plays.
- A robot driving steadily moves steadily on screen, and the Chase camera glides
  after it rather than lurching.
- One board at a time: picking another never loses the program.
- The terminal ends at a `>>>` prompt once the simulator is ready and after each
  program, so it is plain where to type Python.
- The terminal's Up and Down arrows walk back and forth through what was typed,
  one clean line at a time, long lines too, on the simulator and on a board.
- Lit LEDs and NeoPixels in the simulator look like light, bright and glowing,
  rather than coloured boxes.
- The page comes back as it was left: the simulator, if it was on, and the size
  of the side panel.

### Learn
- A welcome on every visit (Welcome back, with Resume, after the first), with
  **Try a Demo!**: a few guided steps that drive CodeBot in the simulator, then
  the same again in Python. One click opens its first step; tried before, it asks
  whether to start over or carry on.
- Short examples for each board, easiest first, two of them as quick starts.
- Mission packs open in a tutorial pane: steps, goals that tick as they are met,
  quizzes, CodeTrek in the palette, and each step taught in blocks or in Python.
- Made for small screens: the mission slides out as a drawer over the simulator
  and terminal, from a narrow rail at the right edge that shows the mission's
  steps and which are done. Run puts the drawer away so the simulator is in view.
- Guided missions (Python with CodeX): a guide points at each thing to do, with no
  drawer. Choose once whether missions run in the simulator or on your board over
  USB, and the board comes up by itself. Learn becomes Exit tutorial; the rail
  shows the mission's objectives, done, open or locked, and a locked one can be
  unlocked, with a warning. The guide puts the simulator and panels back where its
  steps need them.
- The guided missions in Python too: the guide points at lines in the Python
  editor and cards in its palette, in Python's own words. Start a mission in the
  Python view to play it in Python, or finish the pack in blocks and try it again
  in Python.
- A goals HUD at the lower left of the simulator: the objective
  and its goals, ticked as they are met. The rail shows the mission pack's and the
  mission's pictures, then every objective's number, a check on the done ones
  and a lock on the locked, each named in its tooltip.
- Each mission works in its own file, in a folder named for it: nothing of yours
  is replaced unless you choose to save yours under another name or replace it.
- The first six missions of four Firia Labs courses, free: Python Level 1 with
  CodeBot, Coding with Robots, Python with CodeX, and Fly with Python.

### Foundations
- Accessibility: keyboard paths through the app, labelled controls, 4.5:1
  contrast, and an automated WCAG 2.1 AA check on every change.
- Languages: English and Spanish, and a test language that shows any string left
  untranslated.
- Privacy: no accounts, no ads, no tracking; nothing about a student or their
  work leaves the browser, and a test holds it to that.
- Works offline once loaded; a page left open across an update moves onto the new
  build without losing work.
