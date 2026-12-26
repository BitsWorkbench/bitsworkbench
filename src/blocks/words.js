/**
 * A Python program as its words, in order: every token, and where each
 * statement and body begins and ends. Spacing, blank lines and comments are
 * left out, and nothing else: two programs with the same words are the same
 * program. It reads tokens, not what the parser makes of them.
 */
import { parser } from '@lezer/python'

const WHOLE = new Set(['String', 'FormatString'])

/** [{ text, from }]: `text` is a token, or a mark: '\n' where a statement starts, '{' and '}' around a body. */
export function wordsOf(source) {
  const out = []
  let last = 0
  // What lies between two tokens is space, a comment or a line joined to the next; anything else is a word too.
  const between = (to) => {
    const gap = source.slice(last, to).replace(/#[^\n]*/g, '').replace(/\\\r?\n/g, '').trim()
    if (gap) out.push({ text: gap, from: last })
  }
  const walk = (c) => {
    if (c.name === 'Comment') return
    const { name, from, to } = c
    if (/Statement$|Definition$/.test(name)) out.push({ text: '\n', from })
    if (name === 'Body') out.push({ text: '{', from })
    if (WHOLE.has(name) || !c.firstChild()) {
      between(from)
      if (to > from) out.push({ text: source.slice(from, to), from })
      last = Math.max(last, to)
    } else {
      do walk(c)
      while (c.nextSibling())
      c.parent()
    }
    if (name === 'Body') out.push({ text: '}', from: to })
  }
  const program = parser.parse(source).cursor()
  if (program.firstChild()) do walk(program)
  while (program.nextSibling())
  between(source.length)
  return out
}

/** Where `made` first says something else than `source`, as a place in `source`; -1 where they are the same program. */
export function firstDifference(source, made) {
  const [a, b] = [wordsOf(source), wordsOf(made)]
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i]?.text !== b[i]?.text) return (a[i] ?? a.at(-1))?.from ?? 0
  return -1
}

/** The line in `source` for each line of `made`, the same program written with other spacing: where their statements start. */
export function linesIn(source, made) {
  const starts = (text) => wordsOf(text).filter((w) => w.text === '\n').map((w) => text.slice(0, w.from).split('\n').length)
  const [a, b] = [starts(source), starts(made)]
  return a.length === b.length ? new Map(b.map((line, k) => [line, a[k]])) : new Map()
}
