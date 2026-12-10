# Bench check programs

Small programs for a first session with real devices: each one shows or
measures one part of a CodeBot, CodeX or CodeAIR and prints what it found,
so a tester who does not write Python can open it, run it and copy the
numbers. The checklist that goes with them is kept with the BitsWorkbench
project, not here.

Each program prints:

- `CHECK <id>: ...` when it starts, and what to look for or do;
- an instruction, then waits for the board's continue button: **BTN-0** on
  CodeBot and CodeAIR, **A** on CodeX;
- `RESULT <id> ...` lines with the numbers;
- `DONE <id>` at the end.

| Board | Program | What it checks |
|---|---|---|
| CodeBot | `cb1_lights_sound.py` | User, line sensor, proximity and power lights; three beeps |
| | `cb2_buttons.py` | BTN-0 and BTN-1 presses for 20 seconds |
| | `cb3_line_sensors.py` | Raw line sensor values on white paper, black tape, the floor and nothing |
| | `cb4_proximity.py` | Proximity range and detect at 5, 10, 20 and 40 cm and open room |
| | `cb5_wheels_on_stand.py` | Wheels off the ground: the lowest power that turns them, wheel turns per second at several powers |
| | `cb6_floor_drive.py` | On the floor: lowest power to drive and spin, distance at 50% and 100%, a spin, coasting |
| | `cb7_tilt_and_board.py` | Accelerometer at four positions; battery, USB, temperature; loops per second |
| CodeX | `cx1_screen_lights_sound.py` | Screen colors and text, NeoPixels, the six LEDs, beeps, a song |
| | `cx2_buttons.py` | All six buttons |
| | `cx3_tilt.py` | Accelerometer face up, upright, on its right edge and face down |
| | `cx4_light.py` | Light sensor covered, in room light and under a flashlight |
| | `cx5_screen_timing.py` | Text wrapping, time to fill the screen, battery and USB |
| CodeAIR | `ca1_lights_sound.py` | Each NeoPixel by position, the blue LEDs, the status LED, beeps, power |
| | `ca2_buttons.py` | BTN-0 and BTN-1 presses for 20 seconds |
| | `ca3_sensors_at_rest.py` | Every flight sensor resting on the desk |
| | `ca4_rangers.py` | Front, up and down rangers in seven situations |
| | `ca5_tilt.py` | Accelerometer and attitude when tipped; gyroscope while turning |
| | `ca6_camera.py` | Two camera pictures, sent to the Data tab, to show which way they face |

The CodeAIR programs never start its motors. `cb5` asks for CodeBot on a
stand with its wheels off the ground; `cb6` drives it on the floor.

`tests/bench-programs.mjs` runs each program in the simulator, pressing the
continue button, and checks it reaches `DONE` without an error. In the
simulator the numbers are the simulator's, not a device's: some sensors
read a fixed value there.
