/**
 * A reminder, not a check: a CodeAIR program that can start the propellers,
 * with no beep anywhere in it or in its own files that it imports. It goes by
 * the text alone, so one that beeps too late, or never gets to its beep, is
 * not told of. Nothing may take its silence to mean that a program is safe.
 */

/** What can start the propellers: a take off, flying enabled for a move, a move sent past the usual ones, a motor test. */
const SPINS = /\b(take_?off|enable_flying|motor_test|motorPowerSet|start(Prop|Bat)Test|MotionCommander|fly_high|send_\w*setpoint)\b|^(?:(?!\bwith\b)[^\n])*\bwith\b[^\n]*\bfly\b/m
const BEEPS = /\bbeep\s*\(|\.\s*beep\b/

/** `texts`: the program, and its own files that it imports. */
export function fliesWithNoBeep(...texts) {
  const code = texts.join('\n').replace(/#.*/g, '')
  return SPINS.test(code) && !BEEPS.test(code)
}
