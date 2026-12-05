/**
 * What a pack's palette names that its board does not have, said in the
 * console when a pack with a palette is added (library.js). A part of its
 * own that imports nothing, so loading it later splits nothing out of the
 * first visit's part: the board's categories are handed to it
 * (blocks/toolbox.js categoriesOf).
 */

/**
 * A pack's palette fields that name what its board does not have: a library
 * (blocks/libraries.js), a "more" drawer, or a category for `only`. `where:
 * what` each. A pack may name a library a newer app has; this one leaves it
 * out, and an `only` with nothing it knows would leave the palette empty.
 * `categoriesOf(board)`: [{ id, library, drawer }], `drawer` null where it
 * is not known yet (a library whose part has not loaded).
 */
export function paletteWarnings(pack, categoriesOf) {
  const out = []
  const unknown = (palette, at, board) => {
    const cats = categoriesOf(board)
    palette?.libraries?.forEach((id, i) => {
      if (!cats.some((c) => c.id === id && c.library)) out.push(`${at}.palette.libraries[${i}]: no library ${id} on ${board}; it is left out`)
    })
    palette?.more?.forEach((id, i) => {
      if (!cats.some((c) => c.id === id && c.drawer !== false)) out.push(`${at}.palette.more[${i}]: no "more" drawer ${id} on ${board}; nothing opens`)
    })
    palette?.only?.forEach((id, i) => {
      if (!cats.some((c) => c.id === id)) out.push(`${at}.palette.only[${i}]: no category ${id} on ${board}; it is not shown`)
    })
  }
  unknown(pack.palette, 'pack', pack.board)
  pack.missions.forEach((m, i) => {
    unknown(m.palette, `missions[${i}]`, pack.board)
    m.flow.forEach((s, j) => unknown(s.palette, `missions[${i}].flow[${j}]`, s.board || pack.board))
  })
  return out
}
