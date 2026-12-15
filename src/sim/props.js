// The props a student can place in a 3D board's room: what each kind is, the
// sizes it takes, and how a layout of them is written down. The world lays
// them (world/props.js), the view draws them (view/prop-meshes.js) and the
// props panel (props-panel.js) places them; this file is plain data both
// sides share.
//
// A prop is a record: { id, kind, x, y, yaw, size, color }. x and y (m) are
// from where the room lays a line course (its `courseAt`, its clear floor),
// so a layout moves to another room with its props round the same spot; yaw
// (radians, counterclockwise) turns it about its middle; size is its kind's
// sizes (m, `dims` names them); color, for a kind that takes one, '#rrggbb'.
// Every prop stands on the room's floor there (a stage's, in the
// auditorium). A card (cards.js) also has its tilt (radians: 0 lying face
// up, a quarter turn standing), and may have image (a data URL, or
// 'preset:<name>'), text, font, textColor and textBg.
import { CARD_FONTS, CARD_PRESETS, MAX_IMAGE, PICTURE_PRESETS } from './cards.js'
import { BRAND } from '../brand.js'

// The props panel's groups, in its order.
export const PROP_GROUPS = ['lines', 'air', 'shapes', 'cards', 'things']

// Colors a shape or a hoop can be painted.
export const PROP_COLORS = ['#e8532f', '#f2b134', '#3aa655', '#2f80d1', '#8e5bd1', '#f4f1ea', '#3b3b3b']

// The kinds, in the panel's order within each group. Each has:
//   group     its panel group
//   icon      a picture in a word: an emoji
//   dims      the sizes it takes, each [what, min, max] (m): w across (its
//             own x), d deep (its own y), h high; one `w` for a round
//             thing's diameter; `scale` for a model, a share of its size
//   size      its size as placed
//   color     its color as placed, for a kind that can be painted
//   floor     flat on the floor: no obstacle, the line sensors see it
//   course    a line course from world/courses.js
//   model     a model from sim-assets/props/ (sim/tools/build-props.mjs)
//   card      a card (cards.js): its size is [width, height, how high its
//             middle is]
export const PROP_KINDS = {
  oval: { group: 'lines', icon: '⭕', course: 'oval', floor: true, dims: [], size: [] },
  eight: { group: 'lines', icon: '♾️', course: 'eight', floor: true, dims: [], size: [] },
  gap: { group: 'lines', icon: '◌', course: 'gap', floor: true, dims: [], size: [] },
  tee: { group: 'lines', icon: '⊤', course: 'tee', floor: true, dims: [], size: [] },
  tape: { group: 'lines', icon: '➖', floor: true, dims: [['w', 0.1, 5]], size: [1] },
  sumo: { group: 'lines', icon: '🥋', floor: true, dims: [['w', 0.4, 3]], size: [0.77] },
  map: { group: 'lines', icon: '🧭', floor: true, picture: 'map', dims: [['w', 0.3, 4]], size: [1] },

  hoop: { group: 'air', icon: '🛟', dims: [['w', 0.2, 1.5], ['h', 0.15, 2.5]], size: [0.5, 0, 0.8], color: '#e8532f' },
  pole: { group: 'air', icon: '🚩', dims: [['h', 0.2, 2.5]], size: [0, 0, 1.2], color: '#f2b134' },

  box: { group: 'shapes', icon: '🟧', dims: [['w', 0.02, 3], ['d', 0.02, 3], ['h', 0.01, 2.5]], size: [0.3, 0.3, 0.3], color: '#e8532f' },
  cylinder: { group: 'shapes', icon: '🛢️', dims: [['w', 0.02, 2], ['h', 0.01, 2.5]], size: [0.2, 0.2, 0.3], color: '#2f80d1' },
  sphere: { group: 'shapes', icon: '⚽', dims: [['w', 0.03, 2]], size: [0.25, 0.25, 0.25], color: '#3aa655' },
  ramp: { group: 'shapes', icon: '📐', dims: [['w', 0.1, 3], ['d', 0.05, 2], ['h', 0.01, 1]], size: [0.6, 0.3, 0.12], color: '#f2b134' },
  wall: { group: 'shapes', icon: '🧱', dims: [['w', 0.1, 5], ['h', 0.02, 1.5]], size: [1, 0.03, 0.15], color: '#f4f1ea' },

  card: { group: 'cards', icon: '🃏', card: true, dims: [['w', 0.03, 3], ['d', 0.03, 3], ['h', 0, 3]], size: [0.3, 0.2, 0.1], color: '#f4f1ea' },

  cone: { group: 'things', icon: '🚧', model: 'cone', dims: [['scale', 0.25, 5]], size: [1] },
  ball: { group: 'things', icon: '🎾', model: 'ball', dims: [['scale', 0.25, 10]], size: [1] },
  bottle: { group: 'things', icon: '🧴', model: 'bottle', dims: [['scale', 0.25, 5]], size: [1] },
  carton: { group: 'things', icon: '📦', model: 'carton', dims: [['scale', 0.1, 3]], size: [0.5] },
  popcorn: { group: 'things', icon: '🍿', model: 'popcorn', dims: [['scale', 0.25, 4]], size: [1] },
  dumbbell: { group: 'things', icon: '🏋️', model: 'dumbbell', dims: [['scale', 0.25, 3]], size: [1] },
}

// What the panel offers to add, in its order within each group: each kind
// but a card as it is, and cards made ready for a use (`make`: the record's
// fields over a plain card's).
const STAND = Math.PI / 2
export const PROP_TILES = {
  ...Object.fromEntries(Object.entries(PROP_KINDS).filter(([id]) => id !== 'card').map(([id, k]) => [id, { group: k.group, icon: k.icon, kind: id }])),
  // the cards CodeAIR's camera model knows, as printed (cards.js PICTURE_PRESETS)
  helipad: { group: 'air', icon: '🅷', kind: 'card', make: { size: [...PICTURE_PRESETS.helipad.size, 0], tilt: 0, image: 'preset:helipad', color: '#ffffff' } },
  cody: { group: 'air', icon: '🤖', kind: 'card', make: { size: [...PICTURE_PRESETS.cody.size, 0], tilt: 0, image: 'preset:cody', color: '#ffffff' } },
  target: { group: 'air', icon: '🎯', kind: 'card', make: { size: [0.4, 0.4, 0], tilt: 0, image: 'preset:target' } },
  marker: { group: 'air', icon: '🪧', kind: 'card', make: { size: [0.25, 0.25, 1.0], tilt: STAND, image: 'preset:arrow', color: '#f2b134' } },
  card: { group: 'cards', icon: '🃏', kind: 'card', make: { size: [0.3, 0.2, 0.1], tilt: STAND, color: '#2f80d1' } },
  sign: { group: 'cards', icon: '🔤', kind: 'card', make: { size: [0.4, 0.2, 0.1], tilt: STAND, color: '#f4f1ea', text: 'START', textColor: '#111111' } },
  picture: { group: 'cards', icon: '🖼️', kind: 'card', make: { size: [0.4, 0.3, 0.15], tilt: STAND, color: '#f4f1ea' }, askImage: true },
  floorCard: { group: 'cards', icon: '⬜', kind: 'card', make: { size: [0.4, 0.4, 0], tilt: 0, color: '#f2b134' } },
  checker: { group: 'cards', icon: '🏁', kind: 'card', make: { size: [0.4, 0.4, 0], tilt: 0, image: 'preset:checker' } },
}

// The board a prop starts again on (Reset, or laid where none was), if
// any: a CodeBot on a line course, a CodeAIR on a helipad lying flat.
export function startsBoard(p) {
  const k = PROP_KINDS[p?.kind]
  if (k?.course) return 'codebot'
  if (k?.card && p.image === 'preset:helipad' && Math.abs(p.tilt ?? 0) < 0.2) return 'codeair'
  return null
}

// The tape line's width (world/courses.js TAPE_WIDTH), for a lone strip of tape.
export const TAPE = 0.019

// What a size list means for each kind: the index in `size` of w, d and h.
export const DIM_INDEX = { w: 0, d: 1, h: 2, scale: 0 }

// A layout as it is saved and exported: its format, the room it was made
// in, the board it was made for, and its props. A newer format than this
// build knows is refused rather than half read.
export const LAYOUT_FORMAT = 1

// A prop as placed from a tile (PROP_TILES, or a kind's id): its kind's
// size and color, and the tile's own fields, at (x, y), turned yaw.
export function newProp(tile, x = 0, y = 0, yaw = 0, id = nextId()) {
  const t = PROP_TILES[tile] ?? { kind: tile }
  const k = PROP_KINDS[t.kind]
  const p = { id, kind: t.kind, x, y, yaw, size: [...k.size], ...(k.color ? { color: k.color } : {}), ...(k.card ? { tilt: STAND } : {}), ...(t.make ?? {}) }
  if (t.make?.size) p.size = [...t.make.size]
  return p
}

let idCount = 0
function nextId() {
  return `p${Date.now().toString(36)}${(idCount++).toString(36)}`
}

// A prop's record made safe: a known kind, finite numbers, sizes in their
// range, a color from the list or its kind's. null for anything else. What
// a file or the browser hands back passes through here before it is laid.
export function cleanProp(p) {
  const k = p && typeof p.kind === 'string' && Object.hasOwn(PROP_KINDS, p.kind) ? PROP_KINDS[p.kind] : null
  if (!k) return null
  const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d)
  const size = [...k.size]
  for (const [what, lo, hi] of k.dims) {
    const i = DIM_INDEX[what]
    size[i] = Math.min(hi, Math.max(lo, num(p.size?.[i], k.size[i])))
  }
  // round things: as deep as wide
  if (['cylinder', 'sphere'].includes(p.kind)) size[1] = size[0]
  if (p.kind === 'sphere') size[2] = size[0]
  const out = {
    id: typeof p.id === 'string' && p.id.length < 40 ? p.id : nextId(),
    kind: p.kind,
    x: Math.min(20, Math.max(-20, num(p.x))),
    y: Math.min(20, Math.max(-20, num(p.y))),
    yaw: Math.atan2(Math.sin(num(p.yaw)), Math.cos(num(p.yaw))),
    size,
  }
  const hex = (c, d) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : d)
  if (k.color) out.color = hex(p.color, k.color)
  if (k.card) {
    out.tilt = Math.min(Math.PI / 2, Math.max(0, num(p.tilt, Math.PI / 2)))
    // a standing card's foot never goes into the floor
    out.size[2] = Math.max(out.size[2], (Math.sin(out.tilt) * out.size[1]) / 2)
    const img = typeof p.image === 'string' ? p.image : ''
    if (CARD_PRESETS.includes(img.replace(/^preset:/, '')) && img.startsWith('preset:')) out.image = img
    else if (/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(img) && img.length <= MAX_IMAGE) out.image = img
    if (typeof p.text === 'string' && p.text.trim()) out.text = p.text.slice(0, 80)
    if (CARD_FONTS.includes(p.font)) out.font = p.font
    if (p.textColor) out.textColor = hex(p.textColor, '#111111')
    if (p.textBg) out.textBg = hex(p.textBg, undefined)
    if (!out.textBg) delete out.textBg
  }
  return out
}

// Props laid at most in a room: enough for any course a class builds, few
// enough that a Chromebook keeps its frame rate.
export const MAX_PROPS = 60

// A layout read from a file or the browser: { room, board, props }, or null
// if it is not one this build can read.
export function readLayout(data) {
  if (!data || typeof data !== 'object' || !Array.isArray(data.props)) return null
  if (Number(data.format) > LAYOUT_FORMAT) return null
  const props = data.props.map(cleanProp).filter(Boolean).slice(0, MAX_PROPS)
  return {
    room: typeof data.room === 'string' ? data.room : null,
    board: typeof data.board === 'string' ? data.board : null,
    name: typeof data.name === 'string' ? data.name.slice(0, 80) : '',
    props,
  }
}

// A layout as written to a file or the browser.
export function writeLayout({ name = '', room = null, board = null, props }) {
  return { format: LAYOUT_FORMAT, app: BRAND.name, kind: 'sim-environment', name, room, board, props }
}
