/**
 * Progress kept two places, joined so that a goal met in either stays met.
 * An objective's goals are [met?, ...] by position; a journey's are the ids
 * of its steps done (and '$done' once finished), joined as a set.
 */
export function mergeGoals(a, b) {
  const x = Array.isArray(a) ? a : []
  const y = Array.isArray(b) ? b : []
  const ids = (v) => v.some((g) => typeof g === 'string')
  if (ids(x) || ids(y)) return [...new Set([...x, ...y].filter((g) => typeof g === 'string'))]
  const out = []
  for (let i = 0; i < Math.max(x.length, y.length); i++) out.push(!!(x[i] || y[i]))
  return out
}

/** Whether two goal lists say the same. */
export function sameGoals(a, b) {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? [])
}
