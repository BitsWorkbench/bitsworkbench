/**
 * A pack's toolbox as data (docs/mission-packs.md, "The toolbox"): its tools,
 * found by the terms a pack's words link as ==a term==, and the tools a
 * mission links. The panel that shows them is toolbox.js.
 */

/** A tool's mark in a pack's words: ==a term==. */
export const TOOL_MARK = /==([^=\n]+?)==/g

/** A term as it is matched: its case and spacing left out. */
const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim()

/** A pack's tools, found by the words that name them. */
export class Tools {
  constructor(list = []) {
    this.list = list
    this.byTerm = new Map()
    for (const tool of list) {
      for (const term of [tool.id, tool.name, ...(tool.matches || [])]) {
        if (!this.byTerm.has(norm(term))) this.byTerm.set(norm(term), tool)
      }
    }
  }

  get size() {
    return this.list.length
  }

  /** The tool a term names (its id, name or a match, any case; a plural too), or null. */
  find(term) {
    const n = norm(term || '')
    return this.byTerm.get(n) || (n.endsWith('s') ? this.byTerm.get(n.slice(0, -1)) : null) || null
  }

  byId(id) {
    return this.list.find((tool) => tool.id === id) || null
  }

  /** The tools some words name, in the order they are named, once each. */
  namedIn(text) {
    const out = []
    for (const [, term] of String(text || '').matchAll(TOOL_MARK)) {
      const tool = this.find(term)
      if (tool && !out.includes(tool)) out.push(tool)
    }
    return out
  }
}

/** The tools a mission names anywhere in its words (its journeys' steps, objectives, quizzes), with the tools those name. */
export function missionTools(tools, mission) {
  const found = tools.namedIn(JSON.stringify(mission ?? ''))
  // A tool's own words may name others it leans on: those are the mission's too, once.
  for (let i = 0; i < found.length; i++) {
    for (const more of tools.namedIn(found[i].md)) if (!found.includes(more)) found.push(more)
  }
  return found
}
