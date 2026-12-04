import * as Blockly from 'blockly/core'
import { pythonGenerator, Order } from 'blockly/python'
import { t } from '../i18n/index.js'
import en from '../i18n/en.js'

/**
 * A string from the table, through Blockly's own message system: it goes into
 * Blockly.Msg, and the block refers to it as %{BKY_...}, as Blockly's built-in
 * blocks do. Use it for a dropdown's labels: `[msg('block.opt.on'), 'True']`.
 */
export function msg(key) {
  const name = 'OCB_' + key.replace(/\W/g, '_').toUpperCase()
  Blockly.Msg[name] = t(key)
  return `%{BKY_${name}}`
}

/**
 * A block's words come from the string table by its type:
 * `block.<type>.message0` (message1 and on, when the block has more lines)
 * and `block.<type>.tooltip`. See README, "Strings and languages".
 */
function fillMessages(json) {
  for (const part of ['tooltip', ...Array.from({ length: 10 }, (_, i) => `message${i}`)]) {
    const key = `block.${json.type}.${part}`
    if (key in en) json[part] = msg(key)
  }
  return json
}

/**
 * Register a list of `{ json, python }` block definitions.
 * Keeping the shape and the code side by side makes each block readable in
 * one place, which matters a lot when contributors are adding new hardware.
 */
export function defineBlocks(defs) {
  Blockly.defineBlocksWithJsonArray(defs.map((d) => fillMessages(d.json)))
  for (const def of defs) {
    pythonGenerator.forBlock[def.json.type] = def.python
    if (def.omit) OMIT.set(def.json.type, def.omit)
    if (def.signature) SIGNATURE.set(def.json.type, def.signature)
    if (def.alias) ALIAS.set(def.json.type, def.alias)
    if (def.upgrade) UPGRADE.set(def.json.type, def.upgrade)
    if (def.byHand) BY_HAND.add(def.json.type)
  }
}

/**
 * Blocks whose way back from Python is written by hand, as a definition's
 * `byHand: true` (a library part's `convert`): their Python is not one fixed
 * shape, so no pattern is read off their generator (convert/patterns.js).
 */
const BY_HAND = new Set()
export function byHand(type) {
  return BY_HAND.has(type)
}

/**
 * Arguments a block's Python may leave out, as a definition's `omit`:
 * { FIELD: value } for a field (left out, it is that value: the library's own
 * default, so the program means the same as blocks); for a value input,
 * { INPUT: number } (left out, it is that number, and the block leaves the
 * argument out again when it holds that number: see keywordValue) or
 * { INPUT: true } (left out, it keeps its default block). Python back to blocks
 * (convert/to-blocks.js) then finds the block in a call without them, as
 * students write it: `pixels.set(0, RED)` for `pixels.set(0, RED, brightness=10)`.
 */
const OMIT = new Map()
export function omittable(type) {
  return OMIT.get(type) || null
}

/**
 * The names of the library function's parameters, in order, as a definition's
 * `signature`: then a call naming any of them as a keyword finds the block,
 * `display.draw_text("Hi", x=20, y=90, color=WHITE, scale=3)` as well as
 * `display.draw_text("Hi", 20, 90, WHITE, 3)`.
 */
const SIGNATURE = new Map()
export function signatureOf(type) {
  return SIGNATURE.get(type) || null
}

/**
 * Other spellings of a name the block's Python writes, as a definition's
 * `alias`: { BTN_0: '0' } finds the block that writes `buttons.was_pressed(BTN_0)`
 * in `buttons.was_pressed(0)`, which means the same (the library's BTN_0 is 0).
 */
const ALIAS = new Map()
export function aliasesOf(type) {
  return ALIAS.get(type) || null
}

/**
 * How a block saved by an earlier version becomes today's, as a definition's
 * `upgrade(state)`: it changes the block's saved state in place (a number field
 * that is now an input: fieldToInput). Run on every workspace loaded (upgrade.js).
 */
const UPGRADE = new Map()
export function upgradeOf(type) {
  return UPGRADE.get(type) || null
}

/**
 * For `upgrade`: a field saved by an earlier version, now a value input of the
 * same name, holding the saved value in its default block (a number, or the
 * `picker` block's PICK dropdown).
 */
export function fieldToInput(state, name, picker = null) {
  if (!state.fields || !(name in state.fields)) return
  const v = state.fields[name]
  delete state.fields[name]
  if (!Object.keys(state.fields).length) delete state.fields
  const shadow = picker
    ? { type: picker, fields: { PICK: String(v) } }
    : { type: 'math_number', fields: { NUM: Number.isFinite(Number(v)) ? Number(v) : 0 } }
  state.inputs = { ...(state.inputs || {}), [name]: { shadow } }
}

/**
 * `, keyword=value` for a value input, or nothing when it holds the number the
 * block's Python may leave out (its `omit`, the library's own default):
 * `display.print(n)` comes back from blocks without `scale=2`.
 */
export function keywordValue(gen, block, name, keyword, fallback) {
  const code = value(gen, block, name, String(fallback))
  const omitted = OMIT.get(block.type)?.[name]
  return typeof omitted === 'number' && Number(code) === omitted && /^-?[\d.]+$/.test(code) ? '' : `, ${keyword}=${code}`
}

/** Value input as Python, falling back to `fallback` when nothing is plugged in. */
export function value(gen, block, name, fallback = '0', order = Order.NONE) {
  return gen.valueToCode(block, name, order) || fallback
}

/** Statement input as Python, always yielding at least a `pass`. */
export function body(gen, block, name = 'DO') {
  const code = gen.statementToCode(block, name)
  return code || gen.INDENT + 'pass\n'
}

/**
 * `, keyword=value` for a number field, or nothing when the field holds the
 * value the block's Python may leave out (its `omit`): `pixels.fill(YELLOW)`
 * comes back from blocks as it was written, not with the library's default spelt out.
 */
export function keywordArg(block, field, keyword, fallback = 0) {
  const v = numField(block, field, fallback)
  return v === OMIT.get(block.type)?.[field] ? '' : `, ${keyword}=${v}`
}

/** A number typed straight into a field, safe for use in generated code. */
export function numField(block, name, fallback = 0) {
  const raw = Number(block.getFieldValue(name))
  return Number.isFinite(raw) ? raw : fallback
}
