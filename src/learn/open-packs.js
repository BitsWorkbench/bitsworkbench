/**
 * Mission packs that come with the app but are not ready yet. Each still
 * shows in Learn, greyed and marked Coming soon, and opens nothing: picked in
 * Learn, kept as the pack that was open before the page loaded, opened by its
 * id, or reached by an address. Every other pack opens as ever: the demo (the
 * CodeBot tutorial mission) and any pack file a student opens from their own
 * disk.
 *
 * To open a pack, take its line out of `COMING_SOON`.
 *
 * For development and the tests, `opencodebot.packs.v1` set to `all` in this
 * browser's storage opens every pack. So does a build made with
 * `VITE_ALL_PACKS=1`: a pull request's preview (.github/workflows/ci.yml), so
 * a reviewer can play a pack before it opens on the site. The pack files
 * themselves are public on the site, so this hides nothing that matters; it
 * only keeps unfinished packs out of a visitor's way.
 */
export const COMING_SOON = [
  'PWR', // Coding with Robots (CodeBot)
  'CTE', // Python Level 1 with CodeBot
  'LCX', // Coding with CodeX
  'FLY', // Fly with Python (CodeAIR)
]

export const ALL_PACKS = 'opencodebot.packs.v1'

/** A build where every pack opens: a preview's. */
const PREVIEW = import.meta.env?.VITE_ALL_PACKS === '1'

/** Whether the pack with this id opens. */
export function packOpens(id) {
  if (PREVIEW || !COMING_SOON.includes(id)) return true
  try {
    return localStorage.getItem(ALL_PACKS) === 'all'
  } catch {
    return false
  }
}
