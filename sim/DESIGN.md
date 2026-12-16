# BitsWorkbench simulator: design

A browser simulator of Firia Labs' devices inside BitsWorkbench: CodeBot in a
gymnasium first, then CodeX, then CodeAIR. A student's program runs unchanged on the
simulator and on the hardware, and the whole product can be tested in the cloud with no USB
device.

Status: approved 2026-11-11. CodeBot in the gymnasium is built (steps 1 to 4
below, short of calibration); see "Where it stands" at the end. How to build,
test and extend it is in [README.md](README.md).

## The design in one paragraph

The student's Python and the whole world simulation run together in one Web Worker, on
simulated time. Python is a custom MicroPython WebAssembly build that suspends through
JavaScript Promise Integration (JSPI), so a `while True:` loop never blocks the page and
needs no SharedArrayBuffer (a plain static host such as GitHub Pages cannot send the
cross-origin isolation headers, and the app runs on any static host).
The world is a purpose-built 2D model per device, not a physics engine: 0.3 microseconds
a step, deterministic, every behaviour a named parameter. Sensors are read from the model
directly (the line sensors from a floor reflectance map, proximity from 2D geometry). The
main thread only draws: Three.js renders snapshots the worker posts. The same simulation
module runs in Node with no renderer for automated tests.

```
 main thread                              worker
 +-----------------------------+          +--------------------------------------+
 | BitsWorkbench UI, editors   |  run,    | MicroPython (wasm, JSPI)             |
 | SimDevice (device target)   |--stop,-->|   student program                    |
 |                             |  pause,  |   frozen shims: botcore, codex, ...  |
 | Three.js renderer           |  step,   |        | calls      ^ sensor values   |
 |   interpolates snapshots    |  input   |        v            |                 |
 | terminal, LEDs, speaker     |<---------| World: fixed 1 ms tick, seeded RNG   |
 +-----------------------------+ snapshots|   drive model, collisions, sensors   |
                                 stdout   +--------------------------------------+
                                          (the same World runs headless in Node)
```

## 1. Python: MicroPython on WebAssembly with JSPI

The devices run CircuitPython, a MicroPython fork. There is no CircuitPython WebAssembly
port, so the simulator uses MicroPython's own `ports/webassembly`, with the CircuitPython
and Firia modules supplied as frozen Python shims.

Measured (Chromium 151 headless and Node 24, Linux):

| | MicroPython, custom `sim` variant | Pyodide 314 |
|---|---|---|
| Download (brotli) | 139 KB wasm + 28 KB js | about 5.4 MB |
| Load to first `print` | 24 to 31 ms (673 ms the first time the browser compiles it) | 1.8 to 2.2 s (Node) |
| 1e6 loop with a call | 172 ms | 177 ms |
| Stop a `while True:` | 1.2 ms, VM stays usable | needs SharedArrayBuffer |

Pyodide is CPython, 30 times bigger, 80 times slower to start, and not the dialect the
devices run. Brython (the old simulator) gave poor error lines and was slow. MicroPython
matches the device, is small, and is as fast as CPython here.

JSPI ships in Chrome and Edge 137 and later (May 2025), which covers supported Chromebooks.
Browsers without it (Safari, so every iPad, and Firefox) get the same design on an Asyncify
build of the same VM: `sim/runtime/build.sh` builds both from one patched MicroPython tree,
differing only in `SUSPEND` (`variant/mpconfigvariant.mk`), into `src/sim/runtime/mp/`
(JSPI) and `src/sim/runtime/mp-asyncify/`. Asyncify cannot unwind through wasm exception
handling, so its build takes longjmp through Emscripten's JS trampolines; everything else,
including the port's rule that only the outermost async call may suspend, is shared. Each
build writes `BUILT_FROM.txt`, and `tests/sim.mjs` checks the two match the sources.

`shared.patch` fixes MicroPython's event-driven REPL (the one this port runs, a character
at a time): on an empty line it took any key that left the line empty, an arrow key's
escape sequence part way included, as Enter and printed a fresh prompt, so Up gave
`>>> >>>` and the rest of the sequence as text. The page also feeds the REPL one character
at a time, in order (`replInput` in `engine.js`), since its line editor is not re-entrant.
The terminal (`src/ui/terminal.js`, `line-edits.js`) turns the line editor's cursor-left
and erase-line codes into ones xterm.js carries back over a wrapped line, so recalling a
line longer than the terminal is wide redraws cleanly, on a board too.

Measured (Node 24, Linux, the `sim` variant both ways):

| | JSPI build | Asyncify build |
|---|---|---|
| wasm (gzip) | 393 KB (163 KB) | 1,187 KB (513 KB) |
| A CPU-bound program, through the engine | 6.1 s | 4.9 s |
| 5,000 `time.sleep(0.001)`, each a suspension | 148 ms | 215 ms |

Asyncify instruments most of the interpreter (it calls through function pointers), which
triples the wasm. In V8 its interpreted Python is no slower (upstream's `pyscript` Asyncify
build is 5.7 times slower than its `browser` JSPI build, but ours differs from both); each
suspension costs about half as much again. `tests/sim.mjs` runs on either build
(`OCB_SIM_VM=asyncify`), and CI runs it on both.

Which build runs is decided by testing for the feature, never by the browser's name
(`src/sim/support.js`): `WebAssembly.Suspending` and `WebAssembly.promising` mean JSPI;
otherwise, WebAssembly with bulk memory and reference types means Asyncify; otherwise
Simulate says this browser cannot run the simulator. The page tells the worker in `init`.
The worker bundles the JSPI loader as before and `import()`s the Asyncify one only when told
to, so a JSPI browser's download is unchanged. The Asyncify files carry the word in their
names; the service worker leaves them out of its precache and keeps them, once fetched, in
the `sim-asyncify` cache, so an iPad that has opened the simulator once runs it offline.
`tests/sim-ui.mjs` with `OCB_SIM_VM=asyncify` takes JSPI away from the page, which then
chooses the Asyncify build itself; it checks which build ran and what the service worker
cached.

### Running without blocking the page

Every alternative was weighed:

- **Worker plus SharedArrayBuffer** (the old design): needs COOP/COEP headers. A plain static
  host such as GitHub Pages cannot send them; coi-serviceworker can fake them at the cost of a forced reload on first
  visit, reload loops in some layouts, and blocked cross-origin assets. Rejected.
- **Main thread with cooperative yielding**: any slow frame stutters the editor and the
  renderer. Rejected.
- **Worker with the VM and the world together, suspending through JSPI**: chosen. The world
  lives in the worker, so the student's code reads sensors with a plain function call, no
  cross-thread memory at all. When the VM suspends, the worker's event loop runs and
  receives messages.

How time works (all built and measured in the prototype, `sim/runtime/`):

- **Simulated time is the only clock.** `time.sleep`, `time.monotonic`, `ticks_ms` and
  every timed API read and advance the world's clock, never the wall clock.
- **`time.sleep(t)`** steps the world t seconds, then suspends.
- **A tight loop** is charged simulated time per bytecode branch: a counter in the VM hook
  calls the world every 1,000 branches (overhead not measurable) and steps it by
  branches times a per-branch cost calibrated against a real CB3.
- **Suspending**: once 16 ms of simulated or wall time has passed, the VM suspends (23
  microseconds a time). The worker posts a snapshot, handles messages, and paces itself
  against real time (1x, or faster for tests, or as fast as it can).
- **Stop** sets a flag; the next suspension raises `KeyboardInterrupt` in the program. A
  program whose bare `except:` swallows it gets it again at every suspension, and after
  500 ms the worker is terminated and restarted.
- **Pause** holds the suspension on a promise; **step** releases it for one suspension, or
  (in the debugger) one line.
- **Determinism**: the VM has no hash randomization and dict order is insertion order; the
  random seed and every source of noise come from one seeded generator. Two runs of the
  same program are bit-identical (measured).

### The device modules

A frozen module per device, named and shaped exactly as on the hardware
(docs.firialabs.com): `botcore` for CodeBot (`motors`, `leds`, `ls`, `prox`, `enc`,
`spkr`, `buttons`, `accel`, `system`, `exp`), `codex` (`display`, `buttons`, `leds`,
`pixels`, `audio`, `accel`, `light`, `power`, `tft`) and `codeair` plus `flight` (`fly`,
`fly_high`, `pixels`, `leds`, `speaker`, `buttons`, `power`, sensors). The shims check
arguments as the device does and call into the world through a small native module. The
modules that are Python on the device (`botservices`, `colors`, `songplayer`, `sprite`,
`soundlib`, the cflib commanders) run unchanged where the sources are available, over a thin
CircuitPython layer (`board`, `digitalio`, `analogio`, `pwmio`, `neopixel`, `time`). The C
ones (`Canvas`, `Bitmap`, `tft`, `radio`) are reimplemented in C in the build or in Python
over a framebuffer.

`radio` works between simulated devices, so radio programs can be tried with two or more
simulated boards. Each board in a browser has its own worker; a `BroadcastChannel` carries a
message to every other board of the app, on the boards page (`boards.html`, linked from the
simulator bar) and in other tabs of the same browser, as a class's devices on one desk hear
each other. Each `Radio` (`world/radio.js`) holds what is in the air toward it and what it
has heard; a message is judged against the receiver's on/off and channel when it lands, the
radio's latency after it was sent. Headless, `runHeadlessGroup` keeps several devices on one
timeline in lockstep (`runtime/lockstep.js`): no world runs more than a 10 ms slice ahead of
the slowest, and a message lands no sooner than the next barrier, so a conversation between
devices is the same on every run. Their VMs share one JS realm, which MicroPython's web port
does not expect (it keeps its proxy tables on `globalThis`): each VM comes from its own copy
of the loader module, the engine swaps those globals as VMs take turns, and the barrier
releases one engine per task so two never resume together.

Error messages follow the device's where students see them (the traceback the terminal shows
and the `program-error` event the app parses).

## 2. The world: purpose-built models, no physics engine

Measured cost per 1 ms step in Node: Rapier 24.5 microseconds, Jolt 8.2, cannon-es 8.3,
the purpose-built model 0.32 including five line sensors. Rapier would add 1.2 MB gzip;
the model adds nothing.

A general engine would also need careful tuning to keep a 15 cm, half-kilogram robot from
jittering, and gives no more fidelity for what students observe. So each device gets a
model written for it, run on a fixed 1 ms tick with integer tick counts and a seeded sfc32
generator. Trigonometry in the state path uses our own polynomial functions so results match
across browsers (V8 agrees across x86 and ARM; Firefox and Safari's `Math.sin` need not).

**CodeBot.** A 2D differential drive, modelled from the hardware: each wheel a DC
gearmotor (its torque falls linearly with speed from stall to no load) fed duty x battery
volts by the H-bridge, coasting at power 0; the battery sagging with the current; the
body's mass and turning inertia with the motors' rotors seen through the gears; the
gears' friction, the tyres' rolling resistance and the front skid's sliding as friction
that stops motion but never reverses it, which makes the deadband; the tyres' grip, past
which a wheel spins over the floor; the body as its parts seen from above (the board, its
nose, the battery holder, the gearboxes and the tyres, each a rectangle between its own
heights: `CB3_PARTS`, `Environment.pushOutParts`) against wall segments and prop shapes,
pushed out along the axis of least overlap; pressed head on against
something, the body stays put and the motors push on through the tyres, so the wheels
stall, or at 50% power and more spin on, as on the real robot. Constants from the CB3 itself: positions are measured from the
CB3's 3D model (the axle, the skid, the sensors; "Calibration" lists them), and the robot
rests tilted on its skid as the real one does.

**CodeAIR.** Arcade flight under a simulated flight controller. On the drone the ESP32's
Python reaches the STM32 (Crazyflie firmware) only through the C module `crtp`, so the
simulator puts a virtual Crazyflie behind that module (`world/crazyflie.js`): it decodes
CRTP as the firmware does (parameters, log blocks, the generic, legacy and high-level
commanders, platform, link), keeps the firmware's setpoint watchdog (stale after 500 ms:
level and hold height; after 2 s: motors off, and it falls), and streams log values
computed from the room. The device's own `flight`, `flightdb`, `cflib` and `recorder` run
unchanged over it. Under that, the airframe (`world/codeair.js`): setpoint velocities,
height and yaw rate reached through first-order lags; seeded Ornstein-Uhlenbeck drift,
doubled near the floor; against the floor, the room and the props, the drone's own parts as
it leans (`AIR_PARTS`, measured on its model: the battery cage, whose four feet it stands
on, the battery and its leads, the board and its two arms, the motors with their domes and
clips, the four round prop guards with the rotors inside them, the struts under each guard
and the braces where the guards join), each a convex solid (`world/convex.js`) fitted so
that none of the drawn drone is ever outside them (`tests/codeair-floor.mjs` checks every
vertex) nor more than 3 mm inside. Each obstacle is met as its own solid: a contact facing
up holds it up (a box's top, a ramp's slope), one facing down holds it under, and one from
the side pushes it out sideways, bouncing with restitution and a random sideways kick. So
a guard stops it at a wall 64.7 mm out square on and 78.2 mm out on the diagonal, and a
thin post comes in between the front guards to their brace. Free fall with the motors off;
resting on the floor, a box or a ramp, it settles flat on the cage's four feet along the
slope under them. The parts carry no mass of their own: the flight's mass and its lags are
unchanged. Blocking calls
(`fly.forward(0.5)`) poll setpoints on simulated time, as on the drone.

**CodeAIR in a hand, and the ranger card.** FLY's early lessons have a student hold the
drone: cover a ranger, slide it across the desk, tip it, turn it, feel the motor test push.
`hold(pose)` takes it in a hand (any of x, y, z, heading, roll, pitch), and from then on it
follows that pose through a short lag, no faster than a hand, with a small shake once off
the floor; nothing flies it, whatever its motors do, and it never goes through the floor.
`release()` lets go: with its motors off it falls. The accelerometer reads gravity turned
into the tipped body, the gyroscope the hand's turn, the flow sensor the slide.
The ranger card (`setCard`, 15 by 10 cm, a position and a quaternion) stands for a hand or
a sheet of paper in front of a ranger: each ranger casts a ray from where it sits on the
frame along where the tipped frame points it (`ranger()`), and reads the nearest of the
floor, an underside above, a wall or box, and the card, so a tipped drone reads the slant.
The card is not an obstacle to flight. Let go tipped, it keeps its lean as it falls and
settles flat on the floor.

On the page (`view/handles.js`), a button in the bar shows move arrows and rotation rings
over the drone, as a slicer draws them: arrows forward and back, left and right, and up,
rings for roll, pitch and heading, all lined up with the drone's heading. A drag on an arrow
slides along it, on a ring turns about it, on the drone itself slides it across the floor's
plane; each drag asks `hold` for the pose, and the button again `release`s it. A second
button puts the card upright 12 cm ahead of the drone, facing it; the handles then move the
card (a tap on the drone or the card picks which), in the same frame, so the card slides
toward the front ranger along one arrow. Every part a finger takes is 44 CSS pixels across
whatever the camera's distance (an unseen thick picker round each drawn part), the rings
grow to go round what they hold when the camera is near, and pointer events make a touch
the same as a mouse. A drag's travel is read on the page: along an arrow as the page shows
it, round a ring's middle when the ring faces the camera, along the ring where it was taken
when it is seen edge on. The handles are drawn over everything; the card is a real part of
the scene. With the handles shown and the view focused, the keyboard moves what they hold
in the same frame: the arrow keys forward, back, left and right and Page Up and Page Down
up and down, 2 cm a press; with Shift, 15 degrees a press about up (left and right), left
(up and down, nose down for up) and forward (Page Up and Page Down); Home sets it level.
The camera's arrow keys wait until the handles are hidden.

**CodeX.** No physics. Its orientation comes from the user, a quaternion turning the board's
own frame into the room's (`world/codex.js`): unturned it lies flat, face up. The rotation
widget over the view turns it about its own X, Y and Z axes, the silkscreen's, which are drawn
on the board and turn with it: 15 degrees a click, on and on while held, and Reset lays it flat
again. Shift and the arrow keys do the same with the view focused (left and right about Y,
up and down about X), Shift with Page Up and Page Down about Z, and Home resets. A phone's own
orientation is not read (it never was). The program reads gravity along the silkscreen's
axes, as a CodeX does (x to the right, y down the board, z out of the face; -1 g in z lying
face up), so an edge going down reads above zero on its axis: turned so the x arrow points
straight down reads x +16384 (`bridge/codex.js`, through the KXTJ3 driver's sign conversion
and axis swap).

It is drawn as Firia Labs' simulator draws it: its model (`codex.glb`, from
`sim/assets/CodeX.glb`) held 10 cm over a pale mat 30 cm square in the showroom, with a
Cartesian grid centred under the board (every centimetre, darker every 10 cm), the garden round
it, the room's axes in the view's upper right corner turning with the camera
(World X east, World Y north, World Z up), under a garden's sky after CodeSpace's Sumo Garden
(`SHOWROOM_SKY` in `view.js`: Poly Haven's CC0 "Chinese Garden" panorama, or a plain sky drawn
in code until it loads), lit as a studio (three's
RoomEnvironment in place of Firia Labs' simulator's studio light), turned as its orientation says
(`codex-figure.js`); the camera starts above it and in front, as a student looks down at a
CodeX on the desk. Its screen is the program's 240 x 240 pixels on the
model's active area, 27.72 mm square (the firmware drives a 1.54 inch ST7789), lit by the
backlight; LEDs 0 to 3 light the model's LEDs under the screen (0 at the right, as the
silkscreen numbers them), the NeoPixels the cups in its four RGB parts (0 and 1 on the left,
2 and 3 on the right), both with a glow at the realism levels that have effects. The model draws LEDs
A and B (4 and 5) only among its unnamed parts: they are drawn as copies of LED 0, turned a
quarter turn and laid over those parts, just above keys A and B.
Its keys go down while held, and a click on one presses it.

**Buttons on the model** (`src/sim/view/keys.js`). On every board a click on a button of the
model presses it, the same as the bar's button: it goes down while held, and the camera
does not turn. One mechanism serves them all: a figure lists the parts that go down for
each button (CodeX's six keys and reset; CodeBot's BTN-0 and BTN-1, each a plunger and its
cap; CodeAIR's BTN-0, BTN-1 and reset; all kept apart by `build-models.mjs`), and the view
finds the one under the pointer that can be seen: a button the model hides is not pressed
through it (CodeX's reset is on its back, by the power switch, so the face-on view never
reaches it; a CodeAIR's buttons are on top, so seen from below they are out of reach).

**Parts by name** (`src/sim/view/parts.js`). A click on a board (a press and release in
place, not a drag that turns the camera) also names the part it lands on, as the board's CAD
model names it, for a mission pack's `pick` goal ("click the speaker"). The built model joins
most parts into one mesh, so `build-models.mjs` writes each source part's box beside it
(`<model>.parts.json`, before its renames) and the view takes the smallest box around the
point the click meets. The names are the CAD's (CodeBot's speaker is `Cylinder`), so
Firia Labs' packs, written against the same models, ask for parts as they always did.

A board's reset button does what a real reset does. Held, the board is held in reset: its
program is cut off at once, with no time to clean up, and everything it drives goes off (a
CodeAIR in flight drops rather than lands; CodeX's LEDs, NeoPixels, sound and backlight go
out). Let go, the board starts again and runs its program from the top, as a board runs the
program saved on it, wherever it is: in the simulator that program is the one last run.
CodeBot has no reset button.

**LEDs and metal on CodeBot and CodeAIR** (`src/sim/view/led.js`). An LED is drawn as
Firia Labs' simulator draws it: a small clear package that shows its pale lens when unlit
(never a black box) and its own colour when lit, with a glow at the realism levels that have
effects. CodeBot's 0603 LEDs (2 mm by 1.4 mm, 1 mm tall) sit on their pads at Firia Labs' simulator's
positions: the user LEDs red, 0 at the left under its 0; the line sensor LEDs and the battery
LED (beside the power switch) green; the proximity emitters amber. CodeAIR's sit on the
model's own parts, named by `build-models.mjs` from the CAD's part numbers: the eight BYTE LEDs
blue (0 at the front), STA green, CHG amber (it lights while the battery charges on USB, and
a simulated CodeAIR is never on USB, so it is drawn unlit), and the NeoPixels on the model's four on top and
four underneath, each lit in the cup in its top and turned as its part is on the board (the
arms' NeoPixels sit at about 34 degrees; `yawIn` reads the angle from the model). CodeBot's battery LED is off
until a program turns it on, as botcore leaves it.

**One lit look on every board** (`Light` in `led.js`, CodeX's LEDs and NeoPixels too): a lit
LED shows the colour the program set, at any brightness. Its colour is the program's red,
green and blue as a screen shows them (sRGB), scaled together so brightness never changes
the hue; its body is that light alone (no painted colour), a little see-through, and not
tone mapped. Past full it runs hotter by mixing toward white (`hot`), never by driving a
channel past 1: a channel clipping or the film curve each push orange toward yellow. Its
glow is a tint of the same colour laid over what is around it rather than light added to it
(added light runs to white over the lit body and turns red toward yellow over a green
board). Firia Labs' simulator likewise lights an LED in the program's colour as is, with a
glow layer of that colour.

How strong each of those is (painted colour, emissive, opacity, glow strength and size,
added or laid-over glow, tone mapping) is a look per board, `LOOK_DEFAULTS` in `led.js`.
A hidden panel (`led-tuner.js`) sets them live: open it with `?tune=leds` in the address or
Ctrl+Alt+Shift+L with the simulator showing; it lights every LED on the board, shows every
board's numbers as JSON to copy into `LOOK_DEFAULTS`, and puts the defaults back when closed.

**NeoPixels light in their cup** (`neoPixel` and `lensIn` in `led.js`, on CodeX and CodeAIR).
A NeoPixel is a white body with a square cup in its top, where the LED and its clear lens
sit. Lit, a clear solid fills that cup to just over its rim, in the program's colour, so the
white rim still shows round it; unlit, the model's own cup shows. The cup's size and depth
come from the part's geometry: its rim is the top face's inner edge (on both boards a 3.5 mm
part with a 2.6 mm cup, 0.7 mm deep), turned as `yawIn` finds the part. The glow over a
lit NeoPixel is faint and a little over twice the part's width, light from the lens rather
than a cloud over the board; CodeBot's LEDs, 5.1 mm apart, have a smaller, fainter one, so
each stays its own light and the digits printed by them stay readable. The robots' metal (CodeBot's USB-C connector and CPU module, CodeAIR's CPU
shield, USB-C connector and motors) mirrors the studio light whatever the room: reflection
only, so the painted parts keep the colours the room's own lights give them, and only parts
that are metal (a plain metallic material or a palette's metal), never a printed board.

`display.show()` draws as the firmware's C module does (`canvas_show`): a string in white
from the top left corner at scale 2 over what is there, clearing the canvas first only for
a different object than it showed last (and after any `clear()` or `fill()`), with no
wrapping (past the right edge the text comes round on the left a row lower, as the device's
pixel writes do); an image from the top left corner at the largest whole scale that fits.

**Rooms** (`world/environment.js`). A room's physics is Firia Labs' simulator's impostors: axis-aligned
boxes and upright cylinders (table legs, pillars), each meeting a device only in its band of
heights, so a CodeBot drives under a table a CodeAIR hits. The top of any obstacle is also a
floor (`supportAt`): the auditorium's stage is a box 0.97 m high. CodeBot and CodeAIR carry a
height. A CodeBot drives over a ledge up to 1 cm; past a higher one, once its centre of mass
(about a centimeter ahead of its axle) is over the drop, it tips over the edge and falls
(`world/tumble.js`): its outline from the side (tyres and skid as circles, the board's ends
and the motors' as corners) is a rigid body in the plane of its heading, under real gravity,
meeting the floor and every ledge's edge and face through stiff damped springs with
friction, its tyres driven by the motors where they touch. It lands nose first, bounces a
little and drives on once it is down on its wheels and skid. From high enough, or slowly
off a tall ledge, it can end on its back, where its tyres (proud of its top) may still scoot
it along; caught with its tyres clear of the floor (high-centred on its gearboxes, whose back
ends stand about 44 mm up, over a ledge about that high), it stays until the room changes. Sideways it does not tip (a
simplification). Falling, its accelerometer reads near zero. Its line sensors read a drop as
black, as a real sensor gets no light back. CodeAIR's heights (its setpoints, its state estimate) are from where it took off, and
its rangers and ground effect from whatever is under it. Line courses are laid where each
room has clear floor (its `courseAt`, on the stage in the auditorium).

**Props** (`src/sim/props.js`, `world/props.js`). What a user places in a room is a list of
records (`{ id, kind, x, y, yaw, size, color, ... }`, x and y from the room's `courseAt`),
kept in the browser and in saved layouts, and laid by the worker into the same impostors: a
box, wall, model part or standing card is an oriented box (`ob`: its centre, half sizes and
turn, with its axis-aligned bounds for the quick tests), a cylinder or pole an upright
cylinder, a ball stacked cylinders, and a ramp an oriented box whose top rises along it
(`ramp`), climbed from its low end and a wall from its sides and back. A ramp's low end is a
6 mm toe (`RAMP_TOE`), over the flat props' top layer (`view/over-floor.js`), so a mat at
its foot stops there instead of showing up its slope. A hoop is twenty thin
pieces round its ring (`thin`: a CodeAIR is turned back by them, never set on top), so its
middle is open. Every prop's obstacles carry a reflectance from its color (`refl`), which
scales the proximity sensors' range (a dark box is seen nearer than a pale one) and is what
the line sensors read on its top. Line courses, tape, the sumo ring and flat cards lay
reflectance on the floor (`world/floor.js`: turned mats with an optional picture, discs and
rings); a card's face is drawn once by `src/sim/cards.js` for both the view and the line
sensors, and CodeAIR's rangers meet cards as rectangles (`rayCard`), as they meet the
hand-held ranger card. The first line course starts a CodeBot on it, the first flat helipad a
CodeAIR. The view's handles (`view/prop-handles.js`) move, turn and size the picked prop; the
models are built from Firia Labs' simulator's GLBs by `sim/tools/build-props.mjs`, with
their impostors from its `Impostor*` nodes (a `COG` marker cube is left out), and the tennis
ball's felt fully rough with a soft sheen.

**Moving props** (`world/movers.js`). A prop that moves (the tennis ball, the water bottle,
balloons, the paper cup, the tent card, and a box, cylinder, sphere or ramp not marked Immovable) is a small rigid body:
its mass (as set, else its kind's, else its volume at 100 kg/m³), its centre of mass, its
turning inertia from its shape, and a quaternion pose, on the world's 1 ms tick. Its shape is
exact solids (`world/convex.js`): spheres (the ball, a balloon's three from its model) and
convex hulls (a box, a ramp's wedge, a cylinder, the bottle's outline turned, the cup's
tapered side, the tent card's two leaning sheets), and the room's
obstacles and the still props are the same (a ramp a wedge from the floor, a sphere a sphere).
Two hulls meet along the axis of least overlap among their faces' normals and their edges'
crosses (the separating axis test, exact for convex solids): on a face, the other's touching
face clipped to it, at most four contacts spanning it; across edges, the point where they
cross. A round hull keeps its circles (drawn with corners within half a millimetre of
them), and against a flat face touches where they do, so a bottle stands on its rim and rolls
smoothly. A prop laid on a ramp lies along its slope. It meets the floor, the room's
obstacles, the immovable props and the other movers through
stiff damped springs (stiffness from its mass at 50 Hz, damping from its restitution, never
more than a substep can follow at that point: a light thing that turns easily, as a tent
card does about its foot, moves less than its mass there, and two bodies together move
less than either) with
friction capped at mu times the normal force, both combined by multiplying, as Ammo does in
Firia Labs' earlier simulator, whose friction, restitution and mass ratios to the CodeBot
are used (its 52.5 mass units for a CodeBot are 0.40 kg here: the ball 23 g, the bottle
2.3 g, a balloon 7.6 g). Air drag acts on each body's area along its motion, a balloon's
buoyancy carries all but a little of its weight, and a body at rest for a moment sleeps
until something touches it. A CodeBot is its parts as solids moving with it (BotSim's CodeBot
was a board, a battery pack, two motors and two wheels; these are the CB3 model's: the board,
what stands on it, its nose, the battery holder with its rounded skid, the gearboxes and the
tyres, `CB3_PARTS`), pitched as it rests or tumbles; its board's front edge, 4 mm off the floor,
goes under a ball and lifts it. A CodeAIR is its parts (`AIR_PARTS`), leaning as it does,
so a prop meets its guards and the notches between them as drawn. Each robot
has the most it can push (a CodeBot its tyres' grip on its weight, a CodeAIR
the most it leans into a push): a prop whose resistance (its weight times its friction on the floor, or
its rolling resistance) is less is pushed, its surface against the robot's side and the robot's side against its
faces; a heavier one is an obstacle the device stops at, as an immovable prop is, and so
is a light one pinned where it cannot give way (pressed 4 mm into the robot, against a wall
or another prop), for as long as the robot stays against it. A prop put on a still one (a
ball on a box) is laid on its top, moving props laid at one place stack (smaller on
bigger), and for its first half second awake a prop laid overlapping another comes off it no
faster than 0.3 m/s. A contact's spring is as stiff as for at least 100 g (and no more than four times
the mass it holds, so a light prop's flat base stays steady), so a heavy box on a tennis
ball presses it a few millimeters.

**CodeAIR's downdraft** is a field, never a fluid simulation, set by its thrust: its weight,
55 g (Firia's published figure; `AIR.mass`), held up by four 28 mm rotors (measured on its
model). Momentum theory gives the air 4.8 m/s through the disks at a hover, speeding up to
twice that within a rotor's radius below as the stream narrows to half their area; below,
the jet widens (by 0.2 of the drop) and slows to keep its momentum, fastest in its middle
(an e^-(r/w)^2 profile, √2 its mean). On the floor it turns outward: fastest about a jet's
width out (an impinging jet's stagnation region), then a wall jet slowing as r^-1.125
(measured near r^-1.1: Poreh, Tsuei and Cermak 1967, and later confined-impingement
studies) in a thin layer, half as fast 0.09 r up, fading to nothing 1.5 m out. The air
pushes on a body's faces, cut and joined into panels about 6 cm across: each facing the air
by the air's momentum into it, ρ(u·n)² (Newton's impact rule, scaled so a cylinder side-on
has its drag coefficient), with the layer along the floor averaged over each panel's height;
a ball by its drag; a tent card's inside, which its sheets shelter, not at all. So a jet on part of a body turns it, and a jet on a slope (a bottle's
shoulder) pushes it aside. Out of every CodeAIR's reach, or where the air on it is slower
than 5 cm/s, a body has the still air's drag as before. A prop asleep wakes when the air
could push it with a fifth of what slides it (looked for every 8 ticks), so props far off
sleep through a flight.

What it does, honestly: balloons scatter, a tent card (1.9 g) is blown along the floor from
30 cm away (not from 50), and a paper cup lying on its side rolls away. Standing things stay: the layer
along the floor is about a centimeter thick, so it pushes at the very base, which slides
a light thing before it can tip it; it would tip only something whose base is under about
5 mm across. Above or beside a standing prop, the jet presses down on it. The empty 12 g
bottle needs 3.5 mN·m to tip on its 29.8 mm rim; the air gives it at most about half that
(CodeAIR hovering just over its shoulder, the jet on the slope), so no hover tips it, while
a 4 g one goes over there. The 8 g paper cup stands too: the jet lands on its open top and
holds it down, and the floor layer pushes its base with 12 mN, less than the 31 mN it takes
to slide it. Both go over when a guard strikes them (`tests/sim-colliders.mjs`). Moved
props go back where they were placed when the world starts again. A general engine was
measured and set aside (Rapier adds 1.2 to 1.7 MB gzip and its own tuning); these few
bodies cost about 10 microseconds a tick, and a few tens while they touch, and about
another 20 to 40 while a CodeAIR's air blows on one.

**The paper cup and the tent card** are real ones. The cup is an 8 oz paper hot cup (a
Solo 378W): 3 1/8 in across its rim, 2 in across its base, 3 3/4 in high, 8 g (a case of
1,000 ships at 18.55 lb), its centre of mass 49% of its height up, where its paper's is
(`PAPER_CUP` in `props.js`). The tent card is a 3 by 5 in index card (110 lb stock, 199
g/m²: 1.9 g) folded across its middle and stood with its halves 60 degrees apart
(`TENT_CARD`); its sheets are a millimeter thick as solids, so a contact never misses one.

**The water bottle** is a nearly empty plastic bottle, meant to tip readily, as BotSim's did.
Its solid is its model's outline turned (`BOTTLE` in `world/movers.js`), with its neck and cap
a second, narrower solid on top: it stands on its foot's 29.8 mm rim, rounded in from its
73 mm body, and narrows at the shoulder to the neck. It weighs what an empty half-litre bottle
with its cap does, 12 g (`EMPTY_BOTTLE_KG` in `props.js`), and its centre of mass is 55% of
its height up (12.2 cm of 22.2 cm; an empty bottle's sits near half its height or above, its
shoulder and cap being the thickest plastic; BotSim's `COG` marker is at 10.0 cm), with a thin
shell's inertia. BotSim's bottle toppled so easily mostly because BotSim's world ran at a
tenth of real gravity (9.8 units a second squared, with a unit of 10 cm); under real gravity,
a CodeBot driving into it at 60% power or more knocks it over, a slower one pushes it along,
and a CodeAIR knocks it over where a guard strikes it (taking off 9 cm from it, centre to
centre), while its downdraft alone leaves it standing (`tests/sim-colliders.mjs`). Its friction stays a plastic bottle's on the floor: less lets a
push slide it rather than tip it.

## 3. Sensors, from their physical counterparts

- **Line sensors**: each environment comes with a top-down floor reflectance map (8-bit,
  about 2 cm a pixel, built from the floor texture at build time). Each sensor averages
  its real footprint through a summed-area table (constant time), maps reflectance through
  the sensor's response curve (0 brightest to 4095, as `ls.read`), and adds seeded noise. No
  raycasts.
- **Proximity**: five to seven rays across each emitter's cone in 2D against wall segments
  and prop shapes, the nearest weighted by surface reflectance and a falloff curve, then the
  device's `detect` power and sensitivity semantics. The old simulator's range table,
  measured on a real CodeBot, calibrates it. Computed at 100 Hz or on demand, not every tick.
- **Encoders**: integrate wheel angle, 20 slots a revolution; `enc.read` returns the analog
  slot signal with noise, `is_slot` the edge state, as on the hardware.
- **Accelerometer**: specific force (acceleration less gravity) in the body frame, from the
  model's filtered velocity change, plus bias, noise and a spike on each collision; signed
  16-bit at plus or minus 2 g.
- **Light**: a precomputed 2D illuminance grid per environment plus contributions from
  simulated light sources.
- **Sound**: the speaker and `audio` drive a Web Audio oscillator on the main thread, from
  events in the snapshot stream, timed in simulated time. Microphone input, where an API
  reads it, comes from the page's microphone with permission, or silence. CodeAIR's speaker
  is the same square-wave voice as CodeBot's. While a pause holds simulated time, the
  page's audio is suspended with it.
- **CodeAIR's whine**: a sound, not an acoustic model. The airframe keeps four rotor speeds
  (`spinRotors` in `world/codeair.js`, shares of hover speed): collective thrust is the
  vertical acceleration over the lean, plus a little for climbing (0.8 per m/s) and for
  speed across the floor (0.1 per m/s), idle (0.5) on the floor; each rotor adds or takes
  a share to lean (front against back, left against right, 0.05 per rad/s) and to turn
  (one diagonal pair against the other, 0.02 per rad/s^2). Speed is the square root of
  thrust, lagging 0.1 s up and 0.25 s down, so the motors spool up and run down. The
  snapshot carries `whine`, a voice per turning rotor: pitch 560 Hz at hover times its
  speed (each motor detuned by up to about 1%, so they beat), level the thrust over 2
  (hover 0.5). It plays as four sawtooth oscillators through one 3.5 kHz low-pass, a
  hover about 12 dB under a speaker tone. Headless runs carry the same `whine` in their
  trace, so tests check it follows the motors. Every number is for the ear, to tune
  against a real CodeAIR later.
- **CodeBot's hum**: the same voices, quieter: one sawtooth per turning gearmotor at three
  times the motor's revolutions (48 to the wheel's one), about 410 Hz at full speed, its
  level up to 0.25 with speed (`humVoices` in `world/codebot.js`).
- **Knocks** (`world/hits.js`): each device keeps its last four knocks, numbered, in its
  snapshot, so the page plays each new one once however frames fall. A CodeAIR coming
  down onto the floor or a box top faster than 0.3 m/s *clatters*; into a wall, a box's
  side faster than 0.1 m/s, or a ceiling, it *thumps*. A CodeBot thumps when it runs into
  something at more than 0.05 m/s (not while it presses on against it) and when it drops
  off a ledge. The sounds are synthesized, no samples: a clatter is a hollow knock
  (noise through a 900 Hz band-pass, 60 ms) then two to six bright ticks (noise through
  2.2 to 5 kHz band-passes, 20 to 50 ms each) closer and softer as the frame rattles to
  rest, more and louder the harder it hit (a landing touches at about 1 m/s, a light tap;
  a fall from a metre hits at 4.4 m/s, the loudest); a thump is low noise (450 Hz
  low-pass, 80 ms) over a sine falling from 110 to 60 Hz in 120 ms.
- **Music**: a room may name a track and its credit (`MUSIC` in `kinds.js`); it plays
  looped while the simulator is in that room, and a pause holds it with everything else.
  No room has one yet: the haunted house rooms will bring theirs (music by Kid Fears,
  commissioned by Firia Labs, CC BY-NC 4.0 with the other assets).
- **Mixing**: four buses, each its own gain, into one output (`sound.js`): Motors (the
  whine and the hum), Speaker, Effects (the knocks) and Music. The settings panel's
  sliders set them (square law, so half way sounds about half as loud), with a mute
  each, kept in the browser (`settings.js`). At the defaults the levels are those the
  simulator had before it had sliders. Headless runs make no sound; the page's speaker
  reports its bus levels (`levels()`) for the tests.
- **Buttons**: clicks on the 3D model or the on-screen panel, and keys.

## 4. Rendering: Three.js on the main thread

| min+gzip | |
|---|---|
| Three.js WebGLRenderer + GLTFLoader | 158 KB |
| Three.js WebGPURenderer | 278 KB |
| Babylon.js 9, tree-shaken | 897 KB (300 KB first chunk) |

Three.js is a fifth the size of Babylon, and its classic WebGL2 renderer is the most proven
path on school Chromebooks' weak Intel and Mali GPUs. WebGPU waits: ChromeOS blocklists it
on older devices, and the WebGPU renderer is 75 percent larger. Raw WebGL would save 150 KB
at the cost of writing our own glTF and materials.

For Chromebooks, draw calls matter more than triangles:

- A build step (`gltf-transform`) merges each room's static meshes by material (the classroom
  goes from about 200 draw calls to about 24), compresses meshes with meshopt (a 10 KB
  decoder, no wasm) and textures to KTX2.
- Room lighting is baked into textures; each robot casts a blob shadow (one fitted 1024
  shadow map at most).
- The same build step extracts the world JSON the simulation uses: wall segments, prop
  shapes, spawn points, the floor reflectance map and the light grid. The simulation never
  loads a mesh.

The renderer draws on a playout clock of its own (`view/view.js`, `_current`): a simulated time
about two snapshots behind the newest, running on at the simulation's measured pace and
steered gently toward that place, drawn between the two snapshots either side of it. The
snapshots come about every 16 ms of wall clock but unevenly, and a screen frame may see none or
two; drawn by when each arrived (as it once was), a robot driving steadily sped up and stalled
by turns, half its speed from frame to frame (measured), and the chase camera made the room
lurch with it. On the playout clock the same drive varies by 2%. The world runs at 1 kHz
underneath, untouched. Chase eases after the robot's place and heading by time, on the
screen's clock, and sits rigidly at its offset from that eased pose, as a follow camera does
(Babylon.js's FollowCamera), so a steady drive is followed at a steady distance at any frame
rate. OffscreenCanvas in a worker works (measured) and
stays an option if the main thread ever gets busy.

Cameras: Firia Labs' simulator's four, with its names, homes and controls (`view/camera-rig.js`), picked
from a menu behind its video camera icon, with its Center button beside it to bring the camera
back home. Rotate (the first) turns round the robot's starting point, 40 cm out and 18 degrees
above level; Chase follows 30 cm behind and 20 cm up, and a drag or the arrow keys move where
it chases from; Universal flies freely from 1.5 m up (drag to look, arrows or W A S D to move,
Q and E down and up, the wheel forward and back), which shows the floor lines from above; and
Attached rides behind the robot's middle, looking where it goes. The room menu has Firia Labs' simulator's
mountain icon. Both icons are Material Icons (Apache License 2.0), as Firia Labs' simulator uses.
Rotate and Chase come no nearer than 12 cm to CodeBot; to CodeAIR, which is small, they come
within 3 cm and turn round its board's middle, so a student can look closely at its LEDs and
buttons (a figure's `closest` and `aim`). The near plane follows the camera in, so nothing
close is cut away.

### Realism: what the page draws, never what the world does

Students' machines run from old Chromebooks to gaming PCs, so the settings panel has a
realism setting: Low, Medium, High, Ultra, or Auto (the default). Each level
(`view/realism.js`) sets only what the page spends on drawing:

| | Low | Medium | High | Ultra |
|---|---|---|---|---|
| device pixels per CSS pixel, at most | 0.6 | 1 | 1.5 | 2 |
| antialiasing | off | off | on | on |
| soft shadows under the robots | off | on | on | on |
| glow around lit NeoPixels | off | on | on | on |
| texture anisotropy | 1 | 2 | 4 | 8 |
| frames a second, at most | 30 | 60 | 60 | the screen's |

Antialiasing is fixed when the view is made, so a change to it takes effect at the
simulator's next start; the rest changes at once. Auto starts where it settled last time,
and the first time from the graphics chip WebGL names (`guessLevel`: Low drawn in software,
Medium for a phone's or Chromebook's chip or one it does not know, High for a recent laptop's,
Ultra for a graphics card), so a capable machine looks right from the first frame. It does not
count its first three seconds (the room loading, shaders compiling, slow everywhere), steps down a level after two seconds below 24 frames a second,
steps up after eight seconds at 95% of the level's frame cap, and never goes back up to a
level it came down from, so it settles instead of flapping. The panel shows the frame
rate and the pace, and "Show the frame rate" puts both over the view.

The principle: **realism never touches the world.** The world steps its fixed 1 ms tick
with the same sensors, physics and seeded noise at every level, in its worker, which
knows nothing of the picture. Under load the page drops frames first. If the CPU still
cannot keep up, the engine never lengthens a tick or skips a step: simulated time runs
slower than wall time (the engine rebases its pacing rather than sprinting to catch up),
and the status line says so ("Running at 60% of real time"). So a program behaves the
same on every student's machine, and tests and grading stay reproducible:
`tests/sim.mjs` runs one program flat out and paced against the wall clock (which hands
out frames at different moments) and checks the traces are identical.

## 5. Plugging into BitsWorkbench

The app's UI talks to one DeviceManager: `connect`, `disconnect`, `run(source)`, `stop`,
`sendRaw`, `isConnected`, `targetId`, `state`, and the events `state`, `device`, `data`,
`notice`, `progress`, `program-error`. A `SimDevice` implements that interface (or the
device target interface the other worker is defining, when it lands) for each simulated
board: `run` hands the source to the worker, `data` carries the program's output and the
REPL as terminal bytes, and `program-error` carries tracebacks as the hardware path does. No
fake serial protocol: the simulator does not pretend to be a REPL over raw bytes.

"Connect" offers the simulated boards beside the USB ones. The simulated board's view sits
in a panel beside the editors; CodeX's view can go full screen for a class (F, or the bar's
button), with keyboard keys mapped to its buttons (arrows for up, down, left and right; A
and B for its buttons), its keys also in the bar and pressed by a click on the model.

## 6. Headless and tests

The world and the runtime have no dependency on the renderer or the DOM. A Node harness
loads the same wasm and world module and runs a program to a simulated deadline as fast as
the CPU allows (a 30 second CodeBot program in well under a second), then returns the
trace: pose over time, LED states, output, errors. Tests are scripts that assert on that
trace, and CI hashes trajectories at checkpoints to catch any change in behaviour. Golden
screenshots use Playwright Chromium with software GL, sparingly. The existing `npm test`
gains a simulator suite, and the app's end-to-end tests can drive a simulated CodeBot
through the whole UI with no hardware.

## 7. Assets

The device and room GLBs come from Firia Labs' simulator and are committed in `sim/assets/`
under CC BY-NC 4.0 (its LICENSE). The derived files (merged meshes, world
JSON, reflectance maps) are generated into `public/sim-assets/` by `npm run sim:assets` and
not committed. Four rooms: the gymnasium, a classroom, the cafeteria and the auditorium. The
service worker keeps the gymnasium for offline use from the first visit, and each other room
once it has been chosen.

## 8. Build order

1. Runtime: the `sim` MicroPython variant in this repository (the patch in
   `sim/runtime/`), the build script, the worker, the Node harness.
2. World: the CodeBot model, the gymnasium's world JSON and reflectance map, the sensors,
   the `botcore` shim. Headless tests drive real student programs.
3. Rendering: Three.js view of the gymnasium and CodeBot, cameras, LEDs, sound.
4. BitsWorkbench: SimDevice, the connect choice, the view panel; blocks and Python editors run
   on the simulated CodeBot. Calibrate against a real CB3.
5. CodeX: `codex` shim, Canvas and Bitmap over a framebuffer, the screen panel, full screen
   with keyboard buttons.
6. CodeAIR: `codeair` and `flight` shims, the arcade flight model, its sensors.

## 9. Risks

- **JSPI outside Chromium.** Firefox and Safari fall back to the Asyncify build (section 1):
  three times the download, and its speed and memory on an iPad not yet measured on one.
- **Calibration.** CodeBot drives and reads lines as the physical CB3 should, from its
  hardware, not as Firia Labs' older simulated CodeBot does; a lesson tuned on that one may
  need its powers or times adjusted. Its assumptions ("Calibration" lists them), the
  per-bytecode time cost, CodeX and CodeAIR still need a bench. Until then those behave
  plausibly, not exactly.
- **The device's own Python sources.** The frozen Firia modules would run unchanged if their
  sources can ship in the simulator build; if they are not open, the shims reimplement them
  from the docs.
- **Patch upkeep.** The variant changes about 170 lines of MicroPython's port and is rebased
  on upstream releases.

## Research record

The measurements above came from prototypes built for this design (2026-11-11). The
runtime prototype became `src/sim/runtime/`; the rendering and physics benchmarks compared
Three.js r187, Babylon.js 9.35, Rapier 0.21, Jolt 1.1.1 and cannon-es 0.20 in headless
Chromium 151 and Node 24.

## Calibration

Every number a student could notice is a named parameter, and each is an estimate until it
is measured on a device:

- **CodeBot** (`CB3` in `src/sim/world/codebot.js`): the drive's and the line sensors'
  assumptions, listed below; the proximity beam's spread (its range table is measured);
  encoder signal levels; the accelerometer's axes and sign at rest. Sensor positions come
  from the CB3 model.
- **Device time** (`COST_US` in `src/sim/bridge/codebot.js`, `usPerBranch` in the engine):
  what a sensor read, a motor write and a bytecode cost on the device. A tight loop's
  iterations per second on a CB3 sets `usPerBranch`.

A bench session with a CB3, a tape line, a ruler and a stopwatch settles all of these,
in the final testing rounds. Until then CodeBot follows its hardware: what botcore does
with the pins is known exactly, the board is known from its published schematic (CodeBot
Mk 3 "CB3", Rev C, 2022-03-29, linked from Firia Labs' [CodeBot hardware
reference](https://docs.firialabs.com/codebot/hardware_reference/Schematic.html):
[PDF](https://docs.firialabs.com/_downloads/d1a72039afaa962e94f77357ed263519/codebot-cb3-SCH-RevC.pdf)),
the parts' datasheets are known, the gearmotors' numbers are the published typical ones
for the part, and the rest is assumed. The physical CB3 is the reference, not Firia Labs' older simulated
CodeBot, whose physics had quirks (a full-power spin slower than a half-power one).

**What is known** (from the schematic, botcore, the CB3's own module, and the docs):

- **Motor drive.** The H-bridge is a TB6612FNG (the schematic), its motor supply the
  battery's own rail, so the motors see the battery's voltage less the bridge's drop.
  `motors.run(n, power)` sets the motor's two direction pins on a PCA9557 I2C expander
  and its PWM duty to |power| %, at 1 kHz; `motors.enable()` drives the bridge's standby
  pin, which the bridge pulls down inside, so the motors are off until a program enables
  them. At power 0 both direction pins are low: the bridge lets go and the motor coasts.
  Between pulses at any other power the bridge shorts the motor (slow decay), so on
  average it sees duty x battery volts and can brake as well as drive. Its switches in
  the motor's path are 0.5 ohm together (`bridgeOhms`, the datasheet's typical, high and
  low switch, at a motor supply of 5 V or more). Not modelled: its 1.2 A average rating
  per channel, which a stalled TT motor (1.5 A) exceeds.
- **Battery.** Four AA cells, 6 V fresh (the docs). The battery reaches the board's rail
  through a reverse-polarity MOSFET and the power switch, which in its other position
  feeds the rail from USB instead. `system.pwr_volts()` reads the rail through a 107k over
  59k divider (the schematic, and botcore's `VOLTAGE_RATIO`), and the simulator's ADC
  channel is that divider's output.
- **Wheels and encoders.** 65 mm; track 111 mm. Each wheel's shaft carries a 20-slot
  disc read by a right-angle infrared emitter and phototransistor on the board, so an
  encoder counts 20 slots a turn of the wheel (`encoderSlots`), about 10 mm of travel a
  slot. The schematic names the pair (an APA3010F3C emitter at 20 mA, an APA3010P3BT
  phototransistor into a 1k load, so a slot reads high) and notes that at a top speed of
  10 revolutions a second the pulses come every 5 ms: 200 a second, which is 20 slots at
  10 turns of the wheel. The disc is on the wheel's shaft, not the motor's (through 48:1
  that would be 160 turns a second at the TT motor's 200 rpm), and 10 a second is the
  design's margin: the TT motor turns the wheel about 3.3 times a second, 0.6 m/s.
- **Gearmotors.** The yellow "TT" hobby gearmotor: plastic gears, 1:48, the output shaft
  through both sides of the gearbox.
- **Line sensors.** Five onsemi QRE1113GR reflective sensors, read through the ADC; 0 is
  brightest, 4095 darkest; botcore scales the CB3's 16-bit reading by 1.215 and shifts it
  to 12 bits, matched to a CB2 that read 4080 in the dark. The emitters are wired in
  series pairs from the battery (LS0 with LS3, LS1 with LS4, LS2 alone, in the
  schematic's numbering, which botcore reverses), each pair sunk by an STP16CPC26
  constant-current driver whose resistor sets 20 mA a pin, and each pair has two pins
  tied together. botcore's two bits a pair turn on one pin or both: 20 mA at power 1,
  40 mA at power 2 (the default), and only while it reads; lighting one sensor of a pair
  lights the other too. Each phototransistor's collector has a 47k pull-up to 3.3 V and
  goes straight to the ADC, so reflected light pulls the reading down, and 70 uA through
  47k pulls it all the way. From the QRE1113GR's datasheet: the emitter is infrared at 940 nm; the phototransistor's dark
  current is at most 100 nA, so with no light back it reads the pull-up's full voltage
  (`lineDark`); fully on, it holds at most 0.3 V, which through botcore's scaling is a
  floor of about 450 or less (`lineSaturated` is at or below it); its current rises with
  the emitter's, so half the emitter current gives about half the pull (the simulator's
  half span at power 1); over white paper (90%) its response peaks with the paper 0.6 mm
  away and falls to about 45% at 2 mm, 25% at 3 mm, 13% at 4 mm and 9% at 5 mm (the
  datasheet's Figure 2, at a 10 mA emitter, each of its two curves, white paper and a
  mirror, scaled to its own peak), so a drop off a table reads dark; and its on-state
  current, at a 20 mA emitter over an aluminium mirror 1 mm away, is 0.10 mA at least and
  0.90 mA typically, with no maximum given. The datasheet gives no absolute current over
  paper, so how far white pulls a reading down at the CB3's height is not in it; "Line
  sensor levels" below takes it from Firia Labs' simulator.
- **Geometry** (`CB3_BODY` in `src/sim/world/codebot.js`, measured from the CB3's 3D
  model, `sim/assets/BotBody.glb`, which matches the robot). The axle is the TT gearbox's
  output shaft: 35.5 mm behind the model's origin and 12.7 mm below the board's top face,
  at the gearbox's mid-height, 11 mm behind its front face. The tyres are 33.4 mm in
  radius (`WheelAssy.glb`). The robot has no caster: it rests on its wheels and on the
  battery holder's front bottom edge, a skid rounded to 5.7 mm, 39 mm ahead of the origin
  and 10 mm below the board. Resting on both, the board pitches nose down by 23.8°
  (`CB3_PITCH`), and the skid touches the floor 70 mm ahead of the axle (`skidAhead`).
  The line sensors sit on the board's underside, 59.5 mm ahead of the origin, 95 mm along
  the board from the axle; with the tilt they are 91 mm ahead of it on the floor, and
  their faces are 5.5 mm above it (measured on a CB3; the model puts the faces at 4.1 mm
  and the board's underside there at 5.0 mm: half a degree of tilt, which the tyres'
  give or the holder's edge could make). They look along the board's down direction, so
  tilted back 24°, and each sees the floor 2.4 mm behind the point under it: 88.5 mm
  ahead of the axle (`lineSensors`). The proximity sensors are 94 mm ahead of the axle.
  The collision circle runs from the board's front edge (96 mm ahead of the axle) to the
  motors' ends (49 mm behind it). The CB3's own side view shows the same: the nose down
  on the skid, the wheel's centre about 72 mm behind the skid's contact (70 here).

**Typical, unconfirmed**: the gearmotors' figures, published for the yellow 1:48 TT
motor at 6 V (Adafruit's product 3777, which gives the speed and torque as its
specification and the currents as measured on one motor; others publish similar
figures). They are the motor's at its own terminals, so the simulator's 6 V is four fresh
AA cells less the bridge's and battery's drops.

- **No-load speed** (`motorNoLoad`, 200 rpm, 20.9 rad/s): the specification's minimum,
  200 rpm ±10% at 6 V (one motor measured 250 rpm). On the robot, the top speed: 0.60 m/s
  here at 100%, fresh batteries.
- **Stall torque and current** (`motorStallTorque`, 0.8 kg cm, 0.078 N m;
  `motorStallAmps`, 1.5 A, so a 4 ohm winding).
- **No-load current** (`motorNoLoadAmps`, 0.16 A). Spinning free the motor draws only
  what its gears and brushes take, so this sets their friction: 0.009 N m at the wheel,
  about 12% of the stall torque. With the tyres' rolling resistance
  (`rollingResistance`, 2% of the load) and the skid's sliding it makes the deadband: here
  a robot on a hard floor starts to creep at about 17% power driving straight and 18%
  spinning. Confirm the lowest power that moves it, both ways.

**What is assumed**, each a point to confirm on a real CB3:

- **Inertia** (`wheelInertia`, `mass`, `yawInertia`). The rotor of a 130-size motor (the
  TT motor's size) seen through 48:1 (1.4e-4 kg m² a wheel), a 0.40 kg robot with
  batteries, 2.0e-3 kg m² about the axle. Together they set how fast it gets going: 63% of
  full speed in about 160 ms. Confirm the robot's weight, and its time to speed.
- **The battery's sag** (`batteryOhms`, 0.6 ohm, 0.15 a cell). It sags with the current,
  most at a stall; `system.pwr_volts()` reads the sagging value. Confirm with fresh and
  tired cells, and on NiMH (4.8 V), which slows everything about a fifth.
- **The floor** (`tyreGrip`, 0.6; `tyreSlide`, 0.2; `tyreSlideSpeed`, 3 cm/s; `skidLoad`,
  15% of the weight on the front skid; `skidFriction`, 0.25; where the skid touches, 70 mm
  ahead of the axle, is measured: "Geometry" above). The skid resists spinning more than
  driving straight, which is why a spin needs more power to start. Each wheel turns on its
  own: its motor drives it, and its tyre grips the floor up to `tyreGrip` of the wheel's
  load. Past that it breaks loose and spins, and a spinning tyre's friction falls toward
  `tyreSlide` as it slides faster, as rubber's does; it grips again once the tyre can hold
  it. The encoders count the wheels' turning, spinning or not. The values come from two
  things a CB3 does on a school's hard floors (gym, classroom, cafeteria, stage):
  - Driven at 50% or more into a wall, its wheels slip and keep spinning, a little slower:
    in the simulator they spin on at about half their free speed at 50% and over 80% at
    full power. At 45% and below they grip again and stall. What knocks them loose is the
    hit: the wheels' own momentum. Started from rest against a wall, a wheel needs more
    than the 50% stall push (0.83 N a wheel against a 1.0 N grip), so it stalls.
  - It climbs and comes down the ramps of Firia Labs' classroom line track without
    slipping. That track's ramps (in its classroom model, which this simulator's rooms
    leave out) measure 10 to 23 degrees. In the simulator, a CodeBot driving onto a 23
    degree ramp at 75% or more climbs it without a wheel slipping, and comes down at any
    power; at 50% to 60% the motors cannot climb it at all, slipping or not.
  So the grip lies between about 0.56, below which the wheels spin out on the 22 to 23
  degree ramps (0.52 does), and somewhere above 0.7, where a 50% hit no longer knocks them
  loose (at 0.7 it still does, at 0.8 not); 0.6 sits inside with room either side. The sliding friction, well
  below the grip, is what keeps a knocked-loose wheel spinning, and how fast.
  A full-power start chirps the wheels for about a fifth of a second. Confirm on a CB3:
  the power at which it spins against a wall, how fast, and the steepest ramp it climbs.
- **Stopping.** Coasting at power 0 against friction alone: from full speed it rolls about
  15 cm. Confirm by cutting power at full speed and measuring.
- **Line sensor levels** (`lineDark`, 4080; `lineSaturated`, 150; `lineSpan`, 3850). The
  reading falls linearly with the floor's reflectance until the sensor saturates: the
  span is the phototransistor's current at full reflectance over the 70 uA that pulls the
  47k pull-up all the way, times the 3930 counts from dark to saturated. The span is
  Firia Labs' simulator's, the best evidence of the real robot there is: Firia tuned it
  to read close to a CB3. That simulator reads 4095 x (1 - g x (1 - d / 100 mm)), g the
  floor's colour (its sRGB channels averaged, as the floor maps here are built) and d the
  length of a ray down the board's tilted axis to the floor. Its robot rests about 20°
  nose down on a box for a skid, with d about 7 mm: white (g = 1) reads 286. At the
  CB3's geometry (5.5 mm, 24°: 6.0 mm along the axis) the same law gives a span of 3850,
  and that is `lineSpan`. So at full power: a perfect white reads about 230, white paper
  (0.85, the course mats) about 810, the gymnasium's painted lines (0.80) about 1000 and
  its wood (0.38 to 0.52) 2100 to 2600, black tape (0.04) about 3930, a drop 4080; each
  within 50 of Firia Labs' simulator's reading for the same floor. `ls.check()`'s default threshold,
  1000, falls between white paper and black tape, and so do botcore's default, 2500, and
  the older simulator's lessons' thresholds (2000 to 3300).
  **The datasheet agrees within its own uncertainty.** A span of 3850 means about 69 uA at
  full reflectance, 40 mA; over 90% paper at 20 mA, 5.5 mm, that is 31 uA, which on the
  datasheet's white-paper curve (8% of its peak at 5.5 mm, 88% at 1 mm) is 0.34 mA at
  1 mm. The datasheet gives no current over paper, only over a mirror (0.10 mA at least,
  0.90 typical); 0.34 mA over paper is 38% of a typical part's mirror figure and well
  above the minimum. An earlier version here guessed 0.3 mA over paper at 1 mm, read the
  datasheet's minimum and typical as a range over white card, and put the sensors 3 mm
  up: a span of 7700, with white saturating. The same guess at the measured 5.5 mm gives a
  span of 3400, 11% under Firia Labs' simulator's: white paper at about 1200 instead of 810. Two
  things the datasheet's curve does not cover push the real reading the other way: it is
  one sensor square over a reflector, while on the CB3 a sensor's neighbours, 9.7 mm away,
  light the same floor (lit in pairs and, for a read of all five, together), and at 5.5 mm
  each sees a wide patch of it. Where this departs from Firia Labs' simulator, it follows the board:
  the dark level is botcore's 4080, not 4095; at power 1 the emitters carry half the
  current, so the span halves (white paper then reads about 2440; Firia Labs' simulator ignores the
  power); each sensor averages a spot (below) rather than reading one ray; and the
  reading floors at the phototransistor's saturation, `lineSaturated`, 150 (0.1 V,
  inside the datasheet's 0.3 V most), which nothing paler than white reaches at this
  span. The floor map's visible reflectance stands in for 940 nm infrared, which can
  differ (some black tapes are bright in infrared). Confirm on a CB3: white paper, black
  tape, a room's floor and a drop on each of the five sensors at both powers. Each part's
  gain is not known (the datasheet gives only a minimum), so the five may spread; a white
  paper that reads near 1000 on one sensor would be the sign of a weak part.
- **The line sensor's spot** (`lineSpot`, 4 mm radius). Confirm by sliding a tape edge
  under one sensor and noting where the reading changes.
- **Not modelled.** The nose lifting as it starts hard (a moment of a higher sensor,
  reading paler floors darker); PWM ripple; motor-to-motor differences (a real pair drifts
  off straight); the CoM ahead of the axle in turns.

**Proximity** reads on: Firia Labs' real-robot lessons (Python with Robots, Hot Pursuit)
read it on a CB3, and its range table was measured on one.

**Lessons tuned on the older simulator.** It ran wheels at power x 15 rad/s with no
deadband (0.49 m/s at 100%, 10% still moving), stopped by a fixed 0.65 m/s² brake, and spun
119, 220 and 188 deg/s at 25, 50 and 100% (here: about 58, 248 and 613). A lesson that drove
at 10 to 15% now sits in the deadband, and one timed for a spin at full power turns about
three times as far. Its line sensors are the evidence for the levels here ("Line sensor
levels"): white reads 286 there and about 230 here, and its lessons' thresholds (2000,
2300, 3300) fall between white and black in both.

CodeAIR and CodeX have no older simulator to follow. Firia Labs' simulated CodeAIR is the board's 3D model and
nothing more (no flight, sensors or physics), and its CodeX a model with buttons and no
sensor or output wired. Firia Labs' simulated lessons for them (14 in Python with CodeX, 3
in Lift-Off, 9 in Fly with Python, checked 2026-11-12) run no code: they are tours of the
model. Every lesson that programs them runs on the real board, so the real board is their
reference, and the lists below wait for the bench.

- **CodeAIR** (`AIR` in `src/sim/world/codeair.js`, constants in `crazyflie.js`): how
  closely it tracks a velocity, height and yaw rate (the lags and gains); how far it drifts
  in a hover, high and near the floor; how it bounces off a wall; how far above the floor
  `land()` cuts the motors; what a ranger reports with nothing in range (32767 here: the
  firmware logs the chip's distance unchecked, so it may be some other large number); the battery (`batteryMah`, `hoverAmps`, `batteryOhms`: its voltage at rest, in a
  hover, and after minutes of flight); the motor test's power that holds it up
  (`hoverPwm`). The LEDs and NeoPixels on the figure sit on the model's own parts, which
  match the board's silkscreen.
- **CodeAIR's sensors, from its flight firmware** (`codeair-stm32-ref`, read 2026-12-03),
  not yet checked against a drone: the rangers read front and up every 100 ms and down
  every 25 ms, the flow sensor every 10 ms and the barometer at 50 Hz, each held between
  reads (`PERIOD_MS`); the gyroscope's raw counts are 16.384 a degree a second, before its
  bias is taken off and before the turn to the airframe, so x and y change sign (its IMU
  sits turned half round); flow's `deltaX` follows forward motion and `deltaY` leftward
  motion with its sign turned, 4.88 counts a frame per (m/s per m of height) and per rad/s
  of pitch or roll; the magnetometer reads 0 (none works); the flight controller's
  `pm.*` keep their starting values (3.7 V, level 10), as only the main board measures the
  battery; `baro.asl` comes from the pressure by the firmware's formula (1015.7 hPa at the
  sea); `stabilizer.pitch` and `stateEstimate.pitch` are one variable; the accelerometer
  reads gravity's pull turned into the body with the frame's own acceleration;
  `motorPowerSet.m1` to `m4` drive CodeAIR's motors 1 to 4 (front left, front right, rear
  left, rear right). The main board's `crtp` module keeps one log packet, the newest
  (`mod_crtp.c`), so `get_data` is at most one period stale.

## Where it stands

Built, on branch `sim` (pushed to BitsWorkbench/bitsworkbench):

- The runtime: MicroPython with JSPI, every clock on simulated time, pause, step, stop
  (with a grace period for programs that swallow the interrupt), a REPL between programs,
  one fresh VM per run.
- CodeBot in the gymnasium: drive, walls and stalls, line sensors over the court lines,
  proximity, encoders, accelerometer, buttons, LEDs, speaker.
- In the app: a Simulate button, a Simulator tab (Firia Labs' simulator's four cameras, pause,
  step, speed, the board's buttons, reset), output and errors through the app's usual
  events, sound.
- Tests: `tests/sim.mjs` (13 headless) and `tests/sim-ui.mjs` (every CodeBot block, the
  starter project, the REPL, in the app).

- The CB3's own Python (botcore, botservices and their drivers, from Firia's CircuitPython
  fork) runs unchanged on a thin CircuitPython layer over MicroPython and a simulated board
  at the pin and bus level (MicroPython in the browser, not CircuitPython; port only the
  CircuitPython pieces the device code and programs use).

- CodeX: its own codex.py, colors, codec, soundlib and songplayer, sprites and tile grids,
  on the same layer and a simulated board (IO expander, KXTJ3, LTR-303, the button ISR,
  backlight), with Firia's C graphics (bitmaps, canvases, the two-root tree, its 6x8 font
  from the firmware) and tone generator reimplemented. A flat face: screen, D-pad, A and B,
  LEDs, NeoPixels; full screen for a class with the arrow keys and A and B; tilt by dragging its
  rotation arrows or with Shift and the arrow keys; a light slider; sound from the voices the program connects.

- CodeAIR in the gymnasium (in a build with CodeAIR flight, which fetches its cflib:
  `sim/README.md`, "CodeAIR flight"): its own codeair, flight, flightdb, recorder and cflib over a
  virtual Crazyflie and the arcade airframe (section 2); rangers, flow, IMU, barometer,
  magnetometer and state estimate from the room; NeoPixels, blue and status LEDs (an LP5009
  at its registers), buttons, speaker, battery; the rotors whine as they turn (section 3);
  the figure leans, spins its propellers and
  lights its pixels. A stopped program gets 12 s of simulated time to clean up, so a stop
  inside `with recorder:` lands it, as on the drone.

- The radio between boards (section 1, "The device modules"): CodeX and CodeAIR, channels,
  on and off, RSSI and timestamp from `receive_full`; the boards page, with a CodeX remote
  and listeners to start from (`src/sim/boards/examples.js`); headless groups in lockstep.

- Line courses on the floor (`world/courses.js`): black 19 mm tape on a white mat, laid on
  any room's floor: an oval, a figure eight (its lines crossing square), the oval with a
  12 cm gap, and a T. Placed from the props panel for CodeBot (or `props` headless); the
  robot starts on the line with its sensors over the tape. A follower built from the
  "line sensor sees a line" blocks goes round the three loops.

- Stepping by line: the ⤵ button in the simulator bar runs the program to its next line
  and pauses there (from a stop, it starts paused at the first line); the line is marked in
  the Python view and on its block, and the status names it. The VM traces only main.py's
  frames, with a trace function in C (`_simtrace` in `simhook.c`), so no Python runs per line
  and simulated time is the same traced or not; `sim/runtime/py.patch` reports a line again
  on a jump back, so a loop of one line steps each turn. The app maps lines to blocks by
  generating the program once more with a marker before each statement
  (`generateWithLines`).

- Infrared between boards (`world/infrared.js`): the devices' own `infrared.py` on CodeX and
  CodeAIR runs unchanged over a `pulseio` stand-in (`python/common/pulseio.py`). A burst of
  pulses reaches every other board on the air once it has been sent, and the sender's own
  receiver, as on the device; range and aim are not modelled. CodeAIR's factory program
  (`xfly.py`, with its `selftest.py`) pairs with a CodeX remote by infrared and flies by
  radio; the simulated flight controller reports `supervisor.info` and a version that
  `selftest.check_firmware` finds current. The boards page has a remote for it among its
  examples (written here, speaking xfly's protocol).
- A performance budget for a low-end school Chromebook (`npm run perf`, sim/README.md
  "Performance"): lighter device models, a view that trades resolution for frame rate and
  rests when nothing moves, a smaller floor map; all within budget at 4x CPU with software
  GL. CI runs the simulator's tests in `npm test` and the budget as a report.
- Rooms (section 2, "Rooms"): the gymnasium, a classroom, the cafeteria and the auditorium,
  chosen from the simulator bar for CodeBot and CodeAIR (or `env` headless), each fetched
  only when chosen. In the auditorium a CodeBot starts on the stage facing the audience and
  can drive off it; a CodeAIR takes off from the stage. Left out of the source models: the
  classroom's line arena of sign boards (shown only for Firia Labs' lessons), and an
  invisible rail in the auditorium from the stage over the seats.
- Without a mouse, and with a screen reader: every simulator control is reached by Tab
  with a visible focus ring, and named for a screen reader (the icon buttons, the sliders,
  CodeX's direction pad and buttons, its screen); a board's buttons are held with Space or
  Enter (`hold-button.js`); arrows and + and - move the 3D camera. The view is named and
  described in words (`describe.js`): room, place, facing, motion, lights and speaker,
  refreshed once a second, with changes that matter (moving, stopped, a bump, a fall,
  take-off, landing) announced politely. The strings stay in the simulator's files until
  the app's string table arrives. A guide for teachers: sim/TEACHERS.md.

Not yet: calibration.

Found by running CodeAIR's own Python (Firia's CircuitPython, `codeair` at `752129a9f`), both
reproduced by the simulator because the device's VM behaves the same way, to confirm on a
real CodeAIR: `fly_high` cannot fly. `cflib/high_level_commander.py` never imports `crtp`,
so every command raises `NameError`; and `takeoff` and `land` pack with struct code `?`,
which neither CircuitPython nor MicroPython has (`ValueError: bad typecode`).

To check on a real CodeX: how `print` wraps and scrolls, how long a full-screen update
takes, where LEDs A and B sit.

To check on real infrared: how far apart and how aimed two boards still see each other
(here, always); the receiver's timing error (3% here); whether a CodeX sees its own emitter
as a CodeAIR does (here both do).

To check on real radios (CodeX or CodeAIR): the latency from `send` to `receive` (2 ms
here, `LATENCY_US`); how many messages the receive queue holds and which it drops when full
(32 here, the newest dropped); whether `off()` empties it; the longest message (none
enforced here; ESP-NOW carries 250 bytes); RSSI between boards on one desk (about -42 dBm
here, with a little noise); whether `send` with the radio off raises (silent here).
