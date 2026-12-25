/**
 * Would a CodeAIR program spin its propellers with no warning beep first?
 * Judged by what the program does (take-off-walk.js), which reads it with the
 * parser and so comes in with the converter's part (load.js). Until that is
 * in, or for a program that does not parse, by which comes first in its text.
 */
import { converterPart } from './load.js'

/** Whatever flies names one of these somewhere, if only to import it: a quick no that is never wrong. */
const FLIGHT = /fl(y|ight)|crtp|cflib|motor|take_?off/i
/** Anything that can turn the propellers, as text. */
const SPINS = /\b(take_?off|enable_flying|motor_test|motorPowerSet|start(Prop|Bat)Test|MotionCommander|go_to|send_\w*setpoint)\b|\bwith\b[^\n]*\bfly\b/
/** An import on its own, whose names are not calls. */
const IMPORT = /^\s*(from\s+\S+\s+)?import\b[^\n;]*/gm

/** Whether a program could turn the propellers at all. */
export const flies = (source) => FLIGHT.test(source)

/**
 * `files`: the program's own files that it imports, [{ name, text }]
 * (files/companions.js): a beep in one of them counts.
 */
export function spinsWithoutBeep(source, files = []) {
  if (![source, ...files.map((f) => f.text)].some(flies)) return false
  const known = converterPart()?.takesOffUnwarned(source, files)
  if (typeof known === 'boolean') return known
  const all = [...files.map((f) => f.text), source].join('\n').replace(/#.*/g, '')
  if (!SPINS.test(all.replace(IMPORT, ''))) return false
  const beep = all.search(/\.beep\s*\(/)
  return beep < 0 || SPINS.test(all.slice(0, beep).replace(IMPORT, ''))
}
