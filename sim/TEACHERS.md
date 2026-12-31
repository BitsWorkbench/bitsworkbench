# The simulator: a guide for teachers

The simulator runs a student's program on a simulated CodeBot, CodeX or CodeAIR,
in the browser, with no device and no cable. The program is the same one the
device would run, and the board's own Python runs under it, so what works here
works on the device (within the limits at the end of this page).

## Starting it

1. Choose the board in the picker at the top left (CodeBot, CodeX or CodeAIR).
2. Press **🎮 Simulate**. The board appears on the right, above the terminal
   (Talk to device). Drag the bar between them to resize them, or press ▾ to
   close the terminal down to its title.
3. Press **▶ Run**. The terminal shows what the program prints; between programs
   it is a live Python prompt.

## Running, pausing and stepping

At rest **▶ Run** shows at the top, and **⤵ Step** beside it: Step starts the
program paused at its first line, before that line runs, so even a program
that would finish in a blink can be watched one line at a time. While the
program runs, **■ Stop** takes Run's place, with **⏸ Pause** beside it. Paused,
Pause says **▶ Resume** and **⤵ Step** appears: Step runs the program to its
next line and stops there, marking that line in the Python view (🐍 Python,
bottom left) and on its block, which helps a student see what each block does.
The marked line has not run yet; it runs on the next Step. Pause and Step stay
until the program stops; then it is Run and Step again. A real board cannot be
paused, so with one plugged in, only Run shows at rest and running shows Stop
only.

Nothing is installed and nothing is uploaded: it all runs in the browser, which
must be Chrome or Edge, version 137 or later (any supported Chromebook has it).
In another browser, Simulate says it cannot run there. After
the first visit the simulator works offline, in the gymnasium; another room
works offline once it has been opened. On a slow school Chromebook the picture
gets a little softer to keep moving smoothly; the program's timing does not
change.

## The controls

Under the picture, from left to right:

- **🎥 Follow, 🔄 Orbit, 🗺️ Top**: the camera. Follow rides behind the board;
  Orbit lets you drag round it (or scroll to zoom); Top looks straight down, the
  best view for line following.
- **🏫 Room** (CodeBot and CodeAIR): where the board is.
- **Props** (CodeBot and CodeAIR): line courses, drone hoops, shapes, cards and
  objects to place in the room (below).
- **Speed**: half speed to watch closely, up to four times to get on with it.
- **BTN 0, BTN 1**: the board's buttons. Hold them as on the board.
- **↺**: put the board back at its start.

## Rooms and courses

| Room | Where the board starts | Good for |
|---|---|---|
| Gymnasium | the centre court | driving, the court lines as lines to find |
| Classroom | at the front, facing the board | weaving between desks and chair legs with the proximity sensors |
| Cafeteria | in front of the serving counter | open floor; tables and stools to avoid |
| Auditorium | on the stage, a metre from its edge, facing the seats | edge detection: the line sensors read the drop as black, and a CodeBot that drives off falls to the floor below |

A CodeAIR in the auditorium takes off from the stage, and its heights are
measured from the stage.

The line courses are an **oval**, a **figure eight**, an **oval with a gap**
(12 cm with no tape, to teach what to do when the line is lost) and a **T**
(the robot has to choose a way). Each room lays them on clear floor (in the
auditorium, on the stage), and choosing one puts the CodeBot on the line, ready
to follow it.

## Building an environment with props

Press **Props** under the picture to open the props panel. On a narrow screen
it opens along the bottom of the picture. Its tabs:

- **Lines and mats**: the line courses, a strip of tape, a sumo ring (black with
  a white edge) and a compass map. The first line course a CodeBot gets puts it
  on the line, ready to follow it.
- **Drone**: a hoop on a stand to fly through, a pole to fly round, and the
  two printed cards CodeAIR's camera model knows: the round helipad and the
  Cody card, each at its real printed size, so the camera sees them as it
  would the paper ones. A CodeAIR starts on the first helipad lying flat.
- **Shapes**: a box, a cylinder, a ball, a ramp and a wall, any size and color.
- **Cards**: flat or standing boards with a color, a picture and text. They lie
  on the floor (a CodeBot's line sensors read them), stand up as signs, or hang
  in the air (to mark a hoop, say).
- **Objects**: a traffic cone, a tennis ball, a water bottle, a cardboard box,
  a popcorn bucket and a dumbbell.
- **Saved**: your saved environments, and files.

Press a tile and the prop appears in front of the board. Then:

- **Move it**: drag it across the floor. With a keyboard, the arrow keys move
  it 5 cm.
- **Turn it**: drag the ring round it, or use the turn buttons (15 degrees at a
  time; Shift and the left or right arrow key do the same).
- **Size it**: drag its arrows, or type the sizes in the panel.
- **Color it**: pick a color in the panel. The color matters: the proximity
  sensors see a pale box from farther away than a dark one, and the line
  sensors read the top of a dark box as black, as a real CodeBot would.
- **Remove it** with the panel's Remove button or the Delete key, or make
  another one like it with Duplicate. Press Done, an empty spot on the floor
  or Escape to let go of it.

A card has a few more choices: **Flat** or **Standing** (or any tilt between),
a picture (from a file, pasted from the clipboard, or a ready-made one such as
the helipad, Cody, a target or an arrow), and text with a font, a text color and a
band behind it. Pictures are made smaller to fit, and saved with the
environment.

What a robot meets:

- A CodeBot bumps into boxes, walls, cylinders, objects and standing cards, and
  its proximity sensors see them. It can climb a ramp from its low end.
- A CodeAIR collides with all of them, flies through a hoop's middle, and its
  laser rangers see cards and the tops of what it flies over.

The props stay in the room until you change them, even after the page is
reloaded. To keep a layout, open **Saved**, give it a name and press
**Save**. **Load** puts a saved layout back, with its room. **Download file** saves
it as a `.bwbenv.json` file to share with students or another computer, and
**Open file** loads one. **Clear the room** takes every prop away. Saved layouts are kept in this browser only.

A mission that sets up its own line course uses its own room: what students
place there is not kept, and their own props come back when they reload the
page or load a saved environment.

## What the simulator does not do yet

- **Sound files:** a simulated CodeX has the same sounds/ folder as a real one
  (`audio.mp3("sounds/welcome")`), and the program waits while one plays, as on a
  CodeX. The recordings this site carries play on the speaker, once sound is on
  (the click on Simulate turns it on); any other plays as a moment of silence.

## Two boards at once: radio and infrared

CodeX and CodeAIR talk by radio and infrared. To try a program between two
boards, press **📡 More boards** in the simulator bar. A new tab opens with
several boards side by side, each with its own program, picture and terminal,
and examples to start from: a CodeX remote and listeners, and CodeAIR's own
factory program with a CodeX remote that pairs with it by infrared.

The boards on that page hear each other, and the board in the app's tab too, as
long as they are in the same browser on the same computer. Boards on different
computers do not hear each other (a class's devices on different desks would;
the simulator does not reach across the network).

## Full screen for the class

- **CodeX**: press **⛶** in the bar under it, or **F** with its picture
  selected. The picture fills the display (drag to turn it, + and - to come
  nearer its screen); the arrow keys are its direction pad, A (or Z) and B (or
  X) its buttons. Esc leaves full screen.
- **CodeBot and CodeAIR**: use the browser's own full screen (F11, or the
  full-screen key on a Chromebook), with the Top camera for line following.

## Without a mouse, and with a screen reader

Every control can be reached with Tab and used with the keyboard; the focused
one has a blue ring. The bar between the board and the terminal moves with the
up and down arrows. Hold Space or Enter on BTN 0 or BTN 1 to hold the button.
With the 3D picture selected, the left and right arrows go round the board, up
and down look from higher or lower, and + and - zoom. With CodeX's picture
selected, the arrows, A and B are its buttons, and + and - zoom; its keys are
also in the bar, and a click on a key of the model presses it.

A screen reader names the picture and describes it: which room, where the board
is and which way it faces, whether it is moving, its lights and speaker. It
says when something changes that matters: the robot starts or stops, bumps into
something, falls off the stage, or the drone takes off or lands.

## How close to the real thing

The simulator is a model, built from the devices' own Python and their
published dimensions. Speeds, sensor readings and timings are estimates until
they are measured on real boards, so a program tuned to the last centimetre in
the simulator may need a small adjustment on a real robot, as it would on a
different floor. Some things are simpler than life: a CodeBot that drives off
the stage lands on its wheels instead of tumbling, and infrared reaches every
board, however far apart or however aimed.
