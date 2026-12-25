/**
 * Would a CodeAIR program spin its propellers with no warning beep first?
 * Judged by what the program does (take-off-walk.js), which reads it with the
 * parser and so comes in with the converter's part (load.js). Until that is
 * in, or for a program that does not parse, by which comes first in its text.
 */
import { converterPart } from './load.js'

/** Anything that can turn the propellers: the flight library refuses every move before one of these. */
const SPINS = /\b(take_off|enable_flying|motor_test|motorPowerSet|startPropTest|MotionCommander)\b|\bwith\b[^\n]*\bfly\b/

/** Whether a program could turn the propellers at all, for a quick no. */
export const flies = (source) => SPINS.test(source)

/**
 * `files`: the program's own files that it imports, [{ name, text }]
 * (files/companions.js): a beep in one of them counts.
 */
export function spinsWithoutBeep(source, files = []) {
  if (![source, ...files.map((f) => f.text)].some(flies)) return false
  const known = converterPart()?.takesOffUnwarned(source, files)
  if (typeof known === 'boolean') return known
  const all = [...files.map((f) => f.text), source].join('\n').replace(/#.*/g, '')
  const beep = all.search(/\.beep\s*\(/)
  return beep < 0 || SPINS.test(all.slice(0, beep).replace(/^.*\bimport\b.*$/gm, ''))
}
