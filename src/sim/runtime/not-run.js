// Lines MicroPython reports that do not run, so stepping never pauses on
// them. It gives code with no line of its own the number of the last line it
// compiled:
// - the jump that leaves a branch of an if (to the end of the program, of a
//   function, or back round a loop) reports a line of the if's last branch,
//   so an if whose first branch ran would pause on its `else`. Going straight
//   from inside one branch to another branch of the same if never happens
//   otherwise (another pass through the if reports its own line first).
// - a `while` loop's test, compiled after its body, reports the body's last
//   line: straight from the `while` line to the last line of a body longer
//   than one line is the test, not that line.

const HEAD = /^(\s*)(if|elif|else)\b.*:/
const WHILE = /^(\s*)while\b.*:\s*(#.*)?$/

/**
 * For a program's text, a function (from, to) that says whether a line event
 * from line `from` to line `to` (1-based) is one of these: `from` in the body
 * of one branch of an if and `to` in another branch of it (not the if's own
 * line), or `from` a while loop's line and `to` its test.
 */
export function notRun(source) {
  const lines = source.replace(/\r/g, '').split('\n')
  const indent = (s) => s.match(/^\s*/)[0].length
  const blank = (s) => !s.trim() || s.trim().startsWith('#')
  // Each line's if chains, as [chain, branch]: a line can sit in several, nested.
  const at = lines.map(() => [])
  let chain = 0
  for (let i = 0; i < lines.length; i++) {
    const m = HEAD.exec(lines[i])
    if (!m || m[2] !== 'if') continue
    const col = m[1].length
    chain++
    let branch = 0
    let j = i
    // The chain's lines: its branches' heads at the if's column, and the deeper lines under them.
    while (j < lines.length) {
      let head = j === i
      if (j > i && !blank(lines[j]) && indent(lines[j]) <= col) {
        const next = HEAD.exec(lines[j])
        if (!next || next[1].length !== col || next[2] === 'if') break
        branch++
        head = true
      }
      at[j].push([chain, branch, head])
      j++
    }
  }
  // Each while loop (with its body on lines of its own): its line, its body's first and last lines.
  const tests = new Map()
  for (let i = 0; i < lines.length; i++) {
    const m = WHILE.exec(lines[i])
    if (!m) continue
    let first = 0
    let last = 0
    for (let j = i + 1; j < lines.length; j++) {
      if (blank(lines[j])) continue
      if (indent(lines[j]) <= m[1].length) break
      first ||= j + 1
      last = j + 1
    }
    if (last > first) tests.set(i + 1, last)
  }
  return (from, to) => {
    if (!from || !to || from === to) return false
    if (tests.get(from) === to) return true
    for (const [c, b, head] of at[from - 1] ?? []) {
      if (head) continue
      // (The if's own line is no branch: a loop comes back round to it.)
      if ((at[to - 1] ?? []).some(([c2, b2, head2]) => c2 === c && b2 !== b && !(b2 === 0 && head2))) return true
    }
    return false
  }
}
