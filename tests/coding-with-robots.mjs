/**
 * Coding with Robots, missions 1 to 3, played end to end as a student plays
 * them, in blocks and in Python, at a Chromebook's size with the mouse and on
 * an Android phone (a Pixel 7) by touch:
 *
 *   - the pack is opened from Learn, its run choice answered (the simulator);
 *   - each step is done where the coach points: Run pressed (and CodeBot's
 *     BTN 0 pressed during a countdown), Pause and Step, the goals folded, a
 *     tool's chip clicked, the toolbox closed and opened, the view dragged
 *     round, CodeBot's parts clicked, files made from the files panel, blocks
 *     dragged from the palette (a finger on the phone); in Python, the lines
 *     typed in the editor;
 *   - a step whose edit is more than one drag (a number typed in a block, a
 *     menu picked, blocks duplicated) is finished by loading the program the
 *     step asks for, below, as the student's blocks;
 *   - every question answered, every Next pressed, each mission's finish
 *     reached, each leading into the next.
 *
 * OCB_SHOTS=<dir> keeps a picture of every step. Run after `npm run build`.
 */
import { spawn } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { chromium, devices } from 'playwright'
import { ringLook, wrongRing } from './fixtures/ring-check.mjs'

const BASE = process.env.OCB_URL || 'http://localhost:4173/'
const SHOTS = process.env.OCB_SHOTS || null
if (SHOTS) mkdirSync(SHOTS, { recursive: true })

async function reachable(url) {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(1500) })).ok
  } catch {
    return false
  }
}
let server = null
if (!(await reachable(BASE))) {
  server = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore' })
  for (let i = 0; i < 40 && !(await reachable(BASE)); i++) await new Promise((r) => setTimeout(r, 250))
}

const problems = []
const check = (ok, label) => {
  console.log(`  ${ok ? 'ok' : 'FAIL'}  ${label}`)
  if (!ok) problems.push(label)
  return ok
}

const SIZES = [
  ['Chromebook 1366x768', { viewport: { width: 1366, height: 768 } }, false],
  ['Pixel 7', devices['Pixel 7'], true],
].filter(([size]) => !process.env.OCB_SIZES || size.includes(process.env.OCB_SIZES))
const MODES = ['blocks', 'python'].filter((m) => !process.env.OCB_MODES || process.env.OCB_MODES.includes(m))

/** The missions played, by id, in order. */
const MISSIONS = ['PWR_Welcome', 'PWR_Intro', 'PWR_TimeMotion']

/** Each step's program once done: the missions' free answers, for edits a test cannot make by one drag. */
const AFTER = {
  "PWR_Welcome_pattern": "from botcore import *\n\nleds.user(0b11110000)\n",
  "PWR_Intro_ledblock": "from botcore import *\n\nleds.user_num(0, True)\npass  # TODO: Light top LED 0\n",
  "PWR_Intro_done": "from botcore import *\n\nleds.user_num(0, True)\n",
  "PWR_Intro_type": "from botcore import leds\n\nleds.user_num(0, True)\n",
  "PWR_Intro_all": "from botcore import *\n\nleds.user_num(0, True)\nleds.user(0b11111111)\n",
  "PWR_Intro_typeall": "from botcore import *\n\nleds.user_num(0, True)\nleds.user(0b11111111)\n",
  "PWR_TimeMotion_add3": "from botcore import *\n\nleds.user_num(0, True)\nleds.user_num(1, True)\nleds.user_num(2, True)\nleds.user_num(0, True)\n",
  "PWR_TimeMotion_num3": "from botcore import *\n\nleds.user_num(0, True)\nleds.user_num(1, True)\nleds.user_num(2, True)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_type3": "from botcore import *\n\nleds.user_num(0, True)\nleds.user_num(1, True)\nleds.user_num(2, True)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_sleep": "from botcore import *\nimport time\n\nleds.user_num(0, True)\ntime.sleep(1.5)\nleds.user_num(1, True)\nleds.user_num(2, True)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_one": "from botcore import *\nimport time\n\nleds.user_num(0, True)\ntime.sleep(1)\nleds.user_num(1, True)\nleds.user_num(2, True)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_more": "from botcore import *\nimport time\n\nleds.user_num(0, True)\ntime.sleep(1)\nleds.user_num(1, True)\ntime.sleep(1)\nleds.user_num(2, True)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_more2": "from botcore import *\nimport time\n\nleds.user_num(0, True)\ntime.sleep(1)\nleds.user_num(1, True)\ntime.sleep(1)\nleds.user_num(2, True)\ntime.sleep(1)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_typemore": "from botcore import *\nimport time\n\nleds.user_num(0, True)\ntime.sleep(1)\nleds.user_num(1, True)\ntime.sleep(1)\nleds.user_num(2, True)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_typemore2": "from botcore import *\nimport time\n\nleds.user_num(0, True)\ntime.sleep(1)\nleds.user_num(1, True)\ntime.sleep(1)\nleds.user_num(2, True)\ntime.sleep(1)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_setvar": "from botcore import *\nimport time\n\ndelay = 0\nleds.user_num(0, True)\ntime.sleep(1)\nleds.user_num(1, True)\ntime.sleep(1)\nleds.user_num(2, True)\ntime.sleep(1)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_setone": "from botcore import *\nimport time\n\ndelay = 1\nleds.user_num(0, True)\ntime.sleep(1)\nleds.user_num(1, True)\ntime.sleep(1)\nleds.user_num(2, True)\ntime.sleep(1)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_typevar": "from botcore import *\nimport time\n\ndelay = 1\nleds.user_num(0, True)\ntime.sleep(1)\nleds.user_num(1, True)\ntime.sleep(1)\nleds.user_num(2, True)\ntime.sleep(1)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_usevar": "from botcore import *\nimport time\n\ndelay = 1\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_quick": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_off": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, True)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_pickoff": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_typeoff0": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_offall": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_pick1": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(1, False)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_off2": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(1, False)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(1, False)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_pick2": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(1, False)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(2, False)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_wait3": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(1, False)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(2, False)\nleds.user_num(3, True)\ntime.sleep(delay)\n",
  "PWR_TimeMotion_off3": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(1, False)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(2, False)\nleds.user_num(3, True)\ntime.sleep(delay)\nleds.user_num(2, False)\n",
  "PWR_TimeMotion_pick3": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(1, False)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(2, False)\nleds.user_num(3, True)\ntime.sleep(delay)\nleds.user_num(3, False)\n",
  "PWR_TimeMotion_typeoff1": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(1, False)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_typeoff2": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(1, False)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(2, False)\nleds.user_num(3, True)\n",
  "PWR_TimeMotion_typewait3": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(1, False)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(2, False)\nleds.user_num(3, True)\ntime.sleep(delay)\n",
  "PWR_TimeMotion_typeoff3": "from botcore import *\nimport time\n\ndelay = 0.2\nleds.user_num(0, True)\ntime.sleep(delay)\nleds.user_num(0, False)\nleds.user_num(1, True)\ntime.sleep(delay)\nleds.user_num(1, False)\nleds.user_num(2, True)\ntime.sleep(delay)\nleds.user_num(2, False)\nleds.user_num(3, True)\ntime.sleep(delay)\nleds.user_num(3, False)\n",
  "PWR_TimeMotion_pattern": "from botcore import *\nimport time\n\nleds.ls(0b00100)\ntime.sleep(0.5)\nleds.ls(0b01110)\ntime.sleep(1)\nleds.ls(0b10101)\npass  # TODO: Light all five line sensor LEDs\n",
  "PWR_TimeMotion_ones": "from botcore import *\nimport time\n\nleds.ls(0b00100)\ntime.sleep(0.5)\nleds.ls(0b01110)\ntime.sleep(1)\nleds.ls(0b11111)\npass  # TODO: Light all five line sensor LEDs\n",
  "PWR_TimeMotion_trash": "from botcore import *\nimport time\n\nleds.ls(0b00100)\ntime.sleep(0.5)\nleds.ls(0b01110)\ntime.sleep(1)\nleds.ls(0b11111)\n",
  "PWR_TimeMotion_typels": "from botcore import *\nimport time\n\nleds.ls(0b00100)\ntime.sleep(0.5)\nleds.ls(0b01110)\ntime.sleep(1)\nleds.ls(0b11111)\n",
  "PWR_TimeMotion_enableoff": "from botcore import *\nimport time\n\nmotors.enable(True)\nmotors.run(LEFT, 50)\ntime.sleep(1)\nmotors.enable(False)\npass  # TODO: Turn the motors off\n",
  "PWR_TimeMotion_trash2": "from botcore import *\nimport time\n\nmotors.enable(True)\nmotors.run(LEFT, 50)\ntime.sleep(1)\nmotors.enable(False)\n",
  "PWR_TimeMotion_typeoff": "from botcore import *\nimport time\n\nmotors.enable(True)\nmotors.run(LEFT, 50)\ntime.sleep(1)\nmotors.enable(False)\n",
  "PWR_TimeMotion_longer": "from botcore import *\nimport time\n\nmotors.enable(True)\nmotors.run(LEFT, 50)\ntime.sleep(3)\nmotors.enable(False)\n",
  "PWR_TimeMotion_right": "from botcore import *\nimport time\n\nmotors.enable(True)\nmotors.run(LEFT, 50)\nmotors.run(LEFT, 60)\ntime.sleep(3)\nmotors.enable(False)\n",
  "PWR_TimeMotion_pickright": "from botcore import *\nimport time\n\nmotors.enable(True)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, 60)\ntime.sleep(3)\nmotors.enable(False)\n",
  "PWR_TimeMotion_back50": "from botcore import *\nimport time\n\nmotors.enable(True)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, -50)\ntime.sleep(3)\nmotors.enable(False)\n",
  "PWR_TimeMotion_typeright": "from botcore import *\nimport time\n\nmotors.enable(True)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, -50)\ntime.sleep(3)\nmotors.enable(False)\n",
  "PWR_TimeMotion_tune": "from botcore import *\nimport time\n\nmotors.enable(True)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, 50)\ntime.sleep(1)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, -50)\ntime.sleep(0.6)\nmotors.enable(False)\n",
  "PWR_TimeMotion_square": "from botcore import *\nimport time\n\nmotors.enable(True)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, 50)\ntime.sleep(1)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, -50)\ntime.sleep(0.6)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, 50)\ntime.sleep(1)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, -50)\ntime.sleep(0.6)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, 50)\ntime.sleep(1)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, -50)\ntime.sleep(0.6)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, 50)\ntime.sleep(1)\nmotors.run(LEFT, 50)\nmotors.run(RIGHT, -50)\ntime.sleep(0.6)\nmotors.enable(False)\n",
  "PWR_TimeMotion_spinblocks": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(False)\n    pass  # TODO: Spin in place\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_spinon": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    pass  # TODO: Spin in place\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_spindrive": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 60)\n    motors.run(RIGHT, 60)\n    pass  # TODO: Spin in place\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_spinturn": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 60)\n    motors.run(RIGHT, -60)\n    pass  # TODO: Spin in place\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_spinwait": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 60)\n    motors.run(RIGHT, -60)\n    time.sleep(1.5)\n    pass  # TODO: Spin in place\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_spintwo": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 60)\n    motors.run(RIGHT, -60)\n    time.sleep(2)\n    pass  # TODO: Spin in place\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_spinoff": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 60)\n    motors.run(RIGHT, -60)\n    time.sleep(2)\n    motors.enable(False)\n    pass  # TODO: Spin in place\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_spintrash": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 60)\n    motors.run(RIGHT, -60)\n    time.sleep(2)\n    motors.enable(False)\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_spinit": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_typeleft": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 50)\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_typeback": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_typetwo": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(2)\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_typepoweroff": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(2)\n    motors.enable(False)\nelse:\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_stop": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 60)\n    motors.run(RIGHT, -60)\n    time.sleep(2)\n    motors.enable(False)\nelse:\n    motors.enable(False)\n    pass  # TODO: Motors off\n",
  "PWR_TimeMotion_stoptrash": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 60)\n    motors.run(RIGHT, -60)\n    time.sleep(2)\n    motors.enable(False)\nelse:\n    motors.enable(False)\n",
  "PWR_TimeMotion_typestop": "from botcore import *\nimport time\n\nleds.user_num(4, True)\ntime.sleep(1)\nleds.user_num(3, True)\ntime.sleep(1)\nif buttons.was_pressed(0):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, 50)\n    time.sleep(1)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(0.6)\n    motors.enable(False)\nelif buttons.was_pressed(1):\n    motors.enable(True)\n    motors.run(LEFT, 50)\n    motors.run(RIGHT, -50)\n    time.sleep(2)\n    motors.enable(False)\nelse:\n    motors.enable(False)\n"
}

const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})
for (const [size, device, touch] of SIZES) for (const mode of MODES) {
  const name = `${size}, ${mode}`
  console.log(name)
  const context = await browser.newContext({ ...device, serviceWorkers: 'block' })
  const page = await context.newPage()
  page.on('pageerror', (e) => problems.push(`${name}: page error: ${e.message}`))
  await page.addInitScript(() => {
    if (sessionStorage.getItem('cwr')) return
    sessionStorage.setItem('cwr', '1')
    localStorage.clear()
    localStorage.setItem('opencodebot.welcome.v1', 'off')
    localStorage.setItem('opencodebot.packs.v1', 'all') // the pack is Coming soon on the site (src/learn/open-packs.js)
  })
  await page.goto(BASE, { waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  const cdp = touch ? await context.newCDPSession(page) : null
  const pause = (ms) => page.waitForTimeout(ms)
  const tap = async (sel) => (touch ? page.tap(sel) : page.click(sel))
  const tapAt = async (p) => (touch ? page.touchscreen.tap(p.x, p.y) : page.mouse.click(p.x, p.y))
  let shot = 0
  const snap = async (what) => SHOTS && page.screenshot({ path: `${SHOTS}/${touch ? 'phone' : 'desktop'}-${mode}-${String(++shot).padStart(3, '0')}-${what}.png` })

  /** A press, a slow drag and a release: a finger on the phone, the mouse on the Chromebook. */
  const drag = async (from, to, { sideways = true } = {}) => {
    const steps = 16
    const out = sideways ? { x: from.x + 40, y: from.y } : from
    const at = (i) => (i <= 4 ? { x: from.x + ((out.x - from.x) * i) / 4, y: from.y } : { x: out.x + ((to.x - out.x) * (i - 4)) / (steps - 4), y: out.y + ((to.y - out.y) * (i - 4)) / (steps - 4) })
    if (touch) {
      const touchAt = (type, p) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: p ? [{ x: p.x, y: p.y, id: 1 }] : [] })
      await touchAt('touchStart', from)
      for (let i = 1; i <= steps; i++) {
        await touchAt('touchMove', at(i))
        await pause(40)
      }
      for (const d of [1, 0]) {
        await touchAt('touchMove', { x: to.x + d, y: to.y + d })
        await pause(150)
      }
      await touchAt('touchEnd', null)
      return
    }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    for (let i = 1; i <= steps; i++) {
      await page.mouse.move(at(i).x, at(i).y)
      await pause(40)
    }
    for (const d of [1, 0]) {
      await page.mouse.move(to.x + d, to.y + d)
      await pause(150)
    }
    await page.mouse.up()
  }

  /** The step on show. */
  const where = () => page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    const s = j.steps?.[j.index]
    return {
      mission: j.item?.id ?? null,
      id: s?.id ?? null,
      index: j.index,
      count: j.steps?.length ?? 0,
      running: j.running,
      step: s ? JSON.parse(JSON.stringify(s)) : null,
      good: !!document.querySelector('.journey-bubble.good'),
      place: s && !s.ask ? j._locate(s)?.box ?? null : null,
      centre: !!document.querySelector('.journey-centre:not([hidden])'),
    }
  })
  const met = (id, timeout = 8000) => page.waitForFunction((id) => {
    const j = window.openCodeBot.learn.journey
    return j.steps?.[j.index]?.id !== id || !!document.querySelector('.journey-bubble.good')
  }, id, { timeout }).then(() => true, () => false)
  const middle = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })
  const program = () => page.evaluate(() => window.openCodeBot._currentPython())

  /** Where to press on a palette block and where the hand goes so it joins where the step says (as tests/learn-bubble.mjs). */
  const plan = () => page.evaluate(() => {
    const j = window.openCodeBot.learn.journey
    const s = j.steps[j.index]
    const places = j.places
    const ws = places.workspace
    const from = places.resolve(s.point)
    if (!from?.block) return null
    const screen = (w, c) => {
      const div = w.getInjectionDiv().getBoundingClientRect()
      const o = w.getOriginOffsetInPixels()
      return { x: div.left + o.x + c.x * w.scale, y: div.top + o.y + c.y * w.scale }
    }
    const fb = from.block
    const mine = fb.outputConnection || fb.previousConnection
    const grip = { x: from.box.x + Math.min(12, from.box.w / 4), y: from.box.y + Math.min(14, from.box.h / 2) }
    const own = screen(fb.workspace, mine)
    const [kind, arg] = (s.to || '').split(/:(.*)/s)
    let target = null
    const [, which, pattern] = /^(?:(\d+):)?(.*)$/s.exec(arg ?? '')
    if (kind === 'after') target = places.programBlock(pattern, Number(which ?? 1))?.nextConnection
    else if (kind === 'field') target = places.resolve(s.to)?.field?.getSourceBlock()?.outputConnection?.targetConnection
    else if (kind === 'start') target = places.resolve('start')?.block?.getInput('DO').connection
    if (!target) return null
    const drop = screen(ws, target)
    return { grip, hand: { x: drop.x + grip.x - own.x, y: drop.y + grip.y - own.y } }
  })

  /** In Python: the editor's line holding `text`, selected whole, then `typed` in its place, as typed on a keyboard. */
  const retype = async (text, typed) => {
    const line = page.locator('.cm-line', { hasText: text }).first()
    const box = await line.boundingBox()
    // Into the line where it shows (a long line runs on under the mission bar), then its end.
    await tapAt({ x: box.x + 24, y: box.y + box.height / 2 })
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Home')
    // Home stops at the indentation first: once more takes in the whole line.
    await page.keyboard.type(typed, { delay: 25 })
  }

  /** A step that changes the program. */
  const code = (s) => !!AFTER[s.id]

  /**
   * The step's edit: in blocks, its block dragged from the palette where the
   * step says, then (an edit beyond one drag) the program it asks for loaded
   * as blocks; in Python, the lines that differ typed over in the editor.
   */
  async function edit(w) {
    const s = w.step
    const want = AFTER[s.id]
    if (mode === 'blocks') {
      if (s.point?.startsWith('palette-item:') && s.to) {
        let p = await plan()
        if (!p) {
          await page.evaluate(() => { const j = window.openCodeBot.learn.journey; j.places.openPalette(j.steps[j.index].palette) })
          await pause(500)
          p = await plan()
        }
        if (check(!!p, `${s.id}: the block to drag is in the palette, with somewhere to go`)) await drag(p.grip, p.hand)
        await pause(600)
      }
      if (await met(s.id, 1500)) return true
      return page.evaluate((py) => {
        const app = window.openCodeBot
        const r = app.blocksFromPython(py)
        if (r.ok) app.workspace.replaceBlocks(r.state)
        return r.ok
      }, want)
    }
    // Python: from the first line that differs to the last, selected and typed over.
    const have = (await program()).split('\n')
    const goal = want.split('\n')
    let a = 0
    while (a < have.length && a < goal.length && have[a] === goal[a]) a++
    let b = 0
    while (b < have.length - a && b < goal.length - a && have[have.length - 1 - b] === goal[goal.length - 1 - b]) b++
    const lines = goal.slice(a, goal.length - b)
    await page.evaluate(({ a, end }) => {
      const view = window.openCodeBot.pythonEditor.view
      const doc = view.state.doc
      const from = doc.line(Math.min(a + 1, doc.lines)).from
      const to = end > a ? doc.line(Math.min(end, doc.lines)).to : from
      view.focus()
      view.dispatch({ selection: { anchor: from, head: to }, scrollIntoView: true })
    }, { a, end: have.length - b })
    const text = lines.join('\n') + (have.length - b > a ? '' : '\n')
    await page.keyboard.insertText(text)
    return true
  }

  /** Do the step on show as a student would. */
  async function act(w) {
    const s = w.step
    const id = s.id
    const d = s.do || {}
    const kinds = JSON.stringify(d)
    if (s.point === 'step') {
      // Step, at rest (the program starts, paused at its first line) or paused (that line runs);
      // for a step that wants the program run, on to its end.
      const running = () => page.evaluate(() => window.openCodeBot.device.state === 'running')
      await page.waitForSelector('#btn-step:not([hidden]):not([disabled])', { timeout: 20000 })
      await tap('#btn-step')
      for (let i = 0; d.runs && i < 40 && !(await running()); i++) await pause(150)
      for (let i = 0; d.runs && i < 60 && (await running()); i++) {
        await pause(1200)
        if ((await running()) && (await page.isVisible('#btn-step'))) await tap('#btn-step')
      }
      return true
    }
    if (d.runs) {
      // A program left paused or running from the step before: stopped first, as a student would.
      // (It may finish by itself in the meantime.)
      if (await page.isVisible('#btn-stop')) {
        await page.locator('#btn-stop').tap({ timeout: 2000 }).catch(() => page.locator('#btn-stop').click({ timeout: 1000 }).catch(() => null))
        await pause(400)
      }
      await page.waitForSelector('#btn-run:not([hidden]):not([disabled])', { timeout: 20000 })
      await tap('#btn-run')
      const press = { PWR_TimeMotion_press: 0, PWR_TimeMotion_test: 0, PWR_TimeMotion_test1: 1 }[id]
      if (press !== undefined) {
        // The button under the view, held a moment during the countdown.
        await pause(900)
        const b = await page.locator(`#sim-host .sim-board-btn[data-n="${press}"]`).boundingBox()
        if (touch) await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2)
        else {
          await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2)
          await page.mouse.down()
          await pause(200)
          await page.mouse.up()
        }
      }
      return true
    }
    if (d.event === 'variable') {
      // Variables opened, its Create variable button pressed, and the name typed.
      const cat = await page.evaluate(() => window.openCodeBot.learn.journey.places.resolve('palette:variables')?.box ?? null)
      if (!cat) return false
      // Toward its right end: on a phone the toolbox's fold button can float over the row's left half.
      await tapAt({ x: cat.x + cat.w * 0.75, y: cat.y + cat.h / 2 })
      const button = page.locator('.blocklyFlyoutButton', { hasText: /Create variable/i }).first()
      await button.waitFor({ timeout: 4000 })
      const r = await button.boundingBox()
      await tapAt({ x: r.x + r.width / 2, y: r.y + r.height / 2 })
      await page.waitForSelector('dialog[open] input', { timeout: 4000 })
      await page.keyboard.type(d.name, { delay: 25 })
      await page.keyboard.press('Enter')
      return true
    }
    if (d.event === 'goals') {
      if (!(await page.isVisible('.goals-hud [data-hud="toggle"]'))) return false
      return tap('.goals-hud [data-hud="toggle"]')
    }
    if (d.event === 'tool') {
      const chip = d.name ? `.journey-bubble .tool-chip[data-tool="${d.name}"]` : '.journey-bubble .tool-chip'
      check(await page.isVisible(chip), `${id}: the bubble has the tool's chip`)
      await tap(chip)
      await page.waitForSelector('#toolbox-pane:not([hidden]) .toolbox-title', { timeout: 5000 })
      return true
    }
    if (d.event === 'toolbox') {
      // Closed with 🧰 (on a phone the bubble sits over ✕), then opened with it again.
      if (await page.isVisible('#toolbox-pane')) {
        await tap('#learn-rail .rail-toolbox')
        await pause(300)
        check(await page.isHidden('#toolbox-pane'), `${id}: 🧰 closes the toolbox`)
      }
      return tap('#learn-rail .rail-toolbox')
    }
    if (d.event === 'sim-tool') return tap(`#sim-host .sim-tog[data-ov="${d.name}"]`)
    if (d.event === 'orbit') {
      const r = await page.locator('#panel-sim canvas.sim-canvas').boundingBox()
      const from = { x: r.x + r.width * 0.2, y: r.y + r.height * 0.18 }
      await drag(from, { x: r.x + r.width * 0.85, y: from.y }, { sideways: false })
      return true
    }
    if (d.event === 'palette') {
      if (!w.place) return false
      return tapAt(middle(w.place))
    }
    if (d.event === 'file-created') {
      await tap('#btn-files')
      await page.waitForSelector('#files-panel:not([hidden]) [data-act="new-file"]')
      await tap('#files-panel [data-act="new-file"]')
      const input = '#files-panel #files-name'
      await page.waitForSelector(input)
      await page.locator(input).pressSequentially(d.name.replace(/\.py$/, ''), { delay: 25 })
      await page.keyboard.press('Enter')
      return true
    }
    if (d.pick) {
      // Click the part where it is on screen; one on CodeBot's back or underneath needs the view swung round first.
      const re = d.pick
      for (let turn = 0; turn < 5; turn++) {
        const boxes = await page.evaluate((re) => {
          return window.openCodeBot.device.sim.view?.partBoxes?.(new RegExp(re)) ?? []
        }, re)
        for (const box of boxes.slice(0, 8)) {
          await tapAt(middle(box))
          if (await met(id, 800)) return true
        }
        const r = await page.locator('#panel-sim canvas.sim-canvas').boundingBox()
        const from = { x: r.x + r.width * 0.25, y: r.y + r.height * 0.18 }
        await drag(from, { x: from.x + r.width * 0.4, y: from.y }, { sideways: false })
        await pause(400)
      }
      return false
    }
    if (code(s)) return edit(w)
    check(false, `${id}: the test has no way to do it (${kinds})`)
    return false
  }

  // ------------------------------------------------- open the pack from Learn
  // CodeBot, picked in the device menu as a student does.
  await tap('#device-chip')
  await (touch ? page.locator('#device-menu button', { hasText: 'CodeBot' }).first().tap() : page.locator('#device-menu button', { hasText: 'CodeBot' }).first().click())
  await page.waitForFunction(() => window.openCodeBot.workspace.targetId === 'codebot')
  await tap('#btn-learn')
  await page.waitForSelector('#learn-drawer[data-open="true"] .ex-boards')
  await tap('#learn-drawer [data-ex-device="codebot"]')
  const card = '#learn-drawer [data-builtin="PWR"]'
  await page.waitForSelector(card, { timeout: 10000 })
  check((await page.locator(card).innerText()).includes('Coding with Robots'), 'Learn lists Coding with Robots')
  await page.locator(card).scrollIntoViewIfNeeded()
  await tap(card)
  await page.waitForSelector('#modal[open] button[value="choice:sim"]', { timeout: 15000 })
  await tap('#modal[open] button[value="choice:sim"]')
  await page.waitForFunction(() => window.openCodeBot.device.simulating && window.openCodeBot.workspace.targetId === 'codebot', null, { timeout: 30000 })
  check(true, 'CodeBot comes up in the simulator')
  // The mode the student plays in: they switch before they begin.
  if (mode === 'python') {
    await tap('#btn-view')
    await page.waitForFunction(() => window.openCodeBot.workspace.mode === 'text')
  }

  async function toolboxChecks() {
  // ------------------------------------------------------------- the toolbox
    const toolbox = await page.evaluate(() => [...window.openCodeBot.learn.tutorial.collected])
    check(['toolbox', 'cpu'].every((id) => toolbox.includes(id)), `the tools whose chips were clicked are collected (${toolbox.join(', ')})`)
    check((await page.innerText('#learn-rail .rail-toolbox-count')).trim() === String(toolbox.length), 'the rail counts them')
    await tap('#learn-rail .rail-toolbox')
    await page.waitForSelector('#toolbox-pane:not([hidden]) .toolbox-item')
    await snap('toolbox-list')
    const items = await page.$$eval('#toolbox-pane .toolbox-item-name', (els) => els.map((e) => e.textContent))
    check(items.length === toolbox.length && items.includes('Toolbox'), `the toolbox lists them (${items.join(', ')})`)
    // A tool with an example: blocks in blocks (the Python folded under them), Python in Python.
    await page.evaluate(() => window.openCodeBot.learn.toolbox.open('codebot-motors'))
    await page.waitForSelector('#toolbox-pane .toolbox-title')
    await pause(500)
    await snap('toolbox-display')
    if (mode === 'blocks') {
      check((await page.$$('#toolbox-pane .toolbox-blocks .blocklySvg')).length >= 1, 'in blocks, the Motors tool shows its examples as blocks')
      check(await page.isHidden('#toolbox-pane .toolbox-python pre'), 'with their Python folded under them')
    } else {
      check((await page.$$('#toolbox-pane .toolbox-blocks')).length === 0 && (await page.isVisible('#toolbox-pane .toolbox-md pre')), 'in Python, the Motors tool shows its examples as Python')
      check(!/\bblocks?\b/i.test(await page.innerText('#toolbox-pane .toolbox-md')), 'and says nothing of blocks')
    }
    await tap('#toolbox-pane .toolbox-close')
    await pause(300)
    check(await page.isHidden('#toolbox-pane'), '✕ closes the toolbox')
  }

  for (const missionId of MISSIONS) {
    const opened = await page.waitForSelector('.journey-centre:not([hidden]) [data-journey="begin"]', { timeout: 30000 }).then(() => true, () => false)
    if (!opened) {
      await page.screenshot({ path: `${SHOTS || '/tmp'}/no-begin.png` })
      console.log(await page.evaluate(() => { const j = window.openCodeBot.learn.journey; return JSON.stringify({ item: j.item?.id, index: j.index, running: j.running, mode: window.openCodeBot.workspace.mode, modal: document.querySelector('#modal[open]')?.innerText }) }))
    }
    await snap(`${missionId}-opening`)
    await tap('.journey-centre [data-journey="begin"]')
    const seen = new Set()
    const NEXT = '.journey-bubble [data-journey="next"]'
    let pressed = null // the step whose Next was pressed last
    let metLooks = 0 // looks at a met step with no Next yet
    // Enough looks for every step and a few waits: three a step, and a margin.
    let guard = 0
    let looks = 100
    for (;;) {
      if (guard++ > looks) {
        check(false, `${missionId}: did not finish`)
        break
      }
      // A file of the journey's name with something else in it: never asked here (the student's own work is theirs).
      if (await page.$('#modal[open] button[value="choice:replace"]')) check(false, `${missionId}: asked about a file`)
      await pause(700)
      const w = await where()
      looks = 3 * w.count + 20
      if (w.mission !== `${missionId}_J` || !w.running) break
      if (w.index >= w.count) break
      if (w.centre && w.index >= w.count - 1 && !w.step) break
      if (!w.step) {
        if (await page.$('.journey-centre [data-journey="finish"]')) break
        continue
      }
      const label = `${missionId} step ${w.index + 1} of ${w.count} (${w.id})`
      // Next pressed, and the guide not yet on the next step (it may be opening the next chapter's
      // file): waited for, never pressed twice, which would pass a step by unchecked.
      if (w.id === pressed) {
        const moved = await page.waitForFunction((i) => window.openCodeBot.learn.journey.index !== i, w.index, { timeout: 20000 }).then(() => true, () => false)
        if (!moved) {
          check(false, `${label}: Next did not move on`)
          await snap(`${w.id}-stuck`)
          break
        }
        continue
      }
      // Met already, its Next showing only after the last look: pressed now, as a student would.
      if (w.good) {
        if (await page.$(NEXT)) {
          await tap(NEXT)
          pressed = w.id
          metLooks = 0
        } else if (++metLooks > 10) {
          check(false, `${label}: met, with no Next`)
          await snap(`${w.id}-stuck`)
          break
        }
        continue
      }
      if (seen.has(w.id)) {
        check(false, `${label}: stuck`)
        await snap(`${w.id}-stuck`)
        break
      }
      seen.add(w.id)
      await snap(w.id)
      const s = w.step
      if (s.ask) {
        const right = s.answers.findIndex((a) => a.correct)
        await tap(`.journey-answers [data-value="${right}"]`)
      } else if (s.do) {
        check(!s.point || !!w.place || s.skippable, `${label}: it points at something on screen`)
        const ringed = await ringLook(page, s.point)
        const done = await act(w)
        let ok = done !== false && (await met(w.id, 12000))
        const wrong = ok ? wrongRing(ringed, await ringLook(page, s.point)) : ''
        if (ringed) check(!wrong, `${label}: the ring is on the block it changes${wrong && `: ${wrong}`}`)
        if (!ok && s.skippable && (await page.$('.journey-bubble [data-journey="skip"]'))) {
          // Only where the device has no way to do it (no goals on a phone's short view).
          console.log(`  skip  ${label}: skippable, skipped`)
          await tap('.journey-bubble [data-journey="skip"]')
          pressed = w.id
          continue
        }
        if (!check(ok, `${label}: met by doing it`)) {
          await snap(`${w.id}-unmet`)
          console.log('    program:', JSON.stringify(await program()))
          break
        }
        if (s.onward) continue
      }
      // Next once the guide shows it, which on a slow machine is a moment after the step is met or
      // shown, unless the guide has moved on by itself.
      const next = await page.waitForSelector(NEXT, { timeout: 5000 }).catch(() => null)
      if (next && (await where()).id === w.id) {
        await tap(NEXT)
        pressed = w.id
      }
    }
    await page.waitForSelector('.journey-centre [data-journey="finish"]', { timeout: 15000 }).catch(() => null)
    check(!!(await page.$('.journey-centre [data-journey="finish"]')), `${missionId}: its finish card`)
    await snap(`${missionId}-finish`)
    const done = await page.evaluate((id) => window.openCodeBot.learn.journey.done.has('$done') && window.openCodeBot.learn.journey.item.id === `${id}_J`, missionId)
    check(done, `${missionId}: kept as finished`)
    if (missionId === 'PWR_Intro') await toolboxChecks()
    await tap('.journey-centre [data-journey="finish"]')
  }

  // The pack's own words after its last mission (Coding with Robots is all three here).
  const end = await page.waitForSelector('#modal[open]', { timeout: 15000 }).then(() => true, () => false)
  check(end, "the pack's finish comes up after mission 3")
  if (end) {
    await snap('pack-finish')
    await page.keyboard.press('Escape')
  }
  await context.close()
}
await browser.close()
server?.kill()

if (problems.length) {
  console.error(`\n${problems.length} problem(s):\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log('\nCoding with Robots, missions 1 to 3: played end to end.')
