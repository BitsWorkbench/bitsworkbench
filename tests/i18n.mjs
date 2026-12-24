/**
 * The string table: lookups, placeholders, escaping, counts, lists, and that
 * every key the code asks for is in English.
 *   node tests/i18n.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
import { t, listOf, pseudo, LANGUAGES } from '../src/i18n/index.js'
import en from '../src/i18n/en.js'
import es from '../src/i18n/es.js'
import { KINDS } from '../src/sim/kinds.js'
import starterWords from '../src/i18n/starter-words.js'
import { PROP_TILES } from '../src/sim/props.js'
import { CARD_PRESETS, CARD_FONTS } from '../src/sim/cards.js'

let failed = 0
function test(name, fn) {
  try {
    fn()
    console.log(`  ok  ${name}`)
  } catch (err) {
    failed++
    console.log(`  FAIL ${name}\n       ${err.message}`)
  }
}

console.log('strings')

test('a plain key', () => assert.equal(t('btn.run'), 'Run'))
test('placeholders, and {app} is the product name', () => {
  assert.equal(t('saved.detail', { file: 'a.ocb' }), 'Look in your Downloads folder for a.ocb.')
  assert.equal(t('about.title'), `About ${en['app.name']}`)
})
test('numbers are formatted', () => assert.equal(t('status.sendingPct', { pct: 1234 }), 'Sending your program… 1,234%'))
test('an Html key escapes its placeholders', () => {
  assert.ok(t('files.deleteBodyHtml', { name: '<b>' }).includes('&lt;b&gt;'))
})
test('a missing key shows as itself', () => assert.equal(t('no.such.key'), 'no.such.key'))
test('a list joins as the language does', () => assert.equal(listOf(['CodeX', 'CodeAIR']), 'CodeX and CodeAIR'))
// Jill's review: "Press − to fold this guide away" read as a dash. The tip calls − a button
// and names the chip's own word that brings the guide back.
test('the guide tip says how to hide the guide and bring it back', () => {
  for (const [lang, words] of [['en', en], ['es', es]]) {
    assert.ok(words['journey.panTip'].includes(words['journey.unhide']), `${lang}: the tip names ${words['journey.unhide']}`)
    assert.ok(/ − (button|botón)|(button|botón) − /.test(words['journey.panTip']), `${lang}: the tip calls − a button`)
  }
})

// A part that loads on demand (src/blocks/libraries.js) brings its own words.
const { LIBRARIES, DRAWERS } = await import('../src/blocks/libraries.js')
const PARTS = [...LIBRARIES, ...DRAWERS]
const partWords = {}
for (const part of PARTS) {
  const file = /import\('\.\/(libraries\/[\w-]+\.js)'\)/.exec(String(part.load))?.[1]
  if (file) partWords[path.join('src', 'blocks', file)] = (await part.load()).strings?.en || {}
}

// Every literal key passed to t() in src/ is in en.js, or in the words of the
// part it is in (keys built at run time, such as `status.${state}`, are listed
// by hand below).
test('every key the code uses is in English', () => {
  const missing = []
  const walk = (dir) => {
    for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, f.name)
      if (f.isDirectory()) {
        if (p !== path.join('src', 'i18n')) walk(p)   // its comments hold examples
      }
      else if (/\.(js|html)$/.test(f.name)) {
        const src = fs.readFileSync(p, 'utf8')
        for (const m of src.matchAll(/\b(?:t|tHtml|msg)\('([\w.]+)'/g)) if (!(m[1] in en) && !(m[1] in (partWords[p] || {}))) missing.push(`${p}: ${m[1]}`)
        for (const m of src.matchAll(/data-i18n(?:-html)?="([\w.]+)"/g)) if (!(m[1] in en)) missing.push(`${p}: ${m[1]}`)
        for (const m of src.matchAll(/data-i18n-attr="([^"]+)"/g)) {
          for (const pair of m[1].split(';')) {
            const key = pair.split('=')[1]?.trim()
            if (key && !(key in en)) missing.push(`${p}: ${key}`)
          }
        }
      }
    }
  }
  walk('src')
  for (const page of ['index.html', 'boards.html']) {
    const html = fs.readFileSync(page, 'utf8')
    for (const m of html.matchAll(/data-i18n(?:-html)?="([\w.]+)"/g)) if (!(m[1] in en)) missing.push(`${page}: ${m[1]}`)
    for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) {
      for (const pair of m[1].split(';')) {
        const key = pair.split('=')[1]?.trim()
        if (key && !(key in en)) missing.push(`${page}: ${key}`)
      }
    }
  }
  const built = [
    ...['offline', 'connecting', 'ready', 'loading', 'running', 'error'].map((s) => `status.${s}`),
    ...['still', 'moving', 'backing', 'turnLeft', 'turnRight'].map((m) => `doing.${m}`),
    ...['backing', 'turnLeft', 'turnRight'].map((m) => `say.${m}`),
    ...['east', 'northEast', 'north', 'northWest', 'west', 'southWest', 'south', 'southEast'].map((c) => `compass.${c}`),
    'codex.up', 'codex.left', 'codex.right', 'codex.down',
    ...['rotate', 'chase', 'universal', 'attached'].flatMap((m) => [`simPanel.cam.${m}`, `simPanel.camHelp.${m}`]),
    ...['motors', 'speaker', 'effects', 'music'].flatMap((b) => [`settings.${b}`, `settings.${b}Hint`]),
    ...['low', 'medium', 'high', 'ultra'].map((l) => `settings.level.${l}`),
    'music.creditKidFears',
    // The props panel (src/sim/props-panel.js): its groups, tiles, sizes, presets and fonts.
    ...['lines', 'air', 'shapes', 'cards', 'things', 'saved'].map((g) => `props.group.${g}`),
    ...Object.keys(PROP_TILES).map((k) => `props.kind.${k}`), 'props.kind.card',
    ...['w', 'd', 'h', 'middle', 'scale', 'cardH', 'lift'].map((d) => `props.dim.${d}`),
    ...CARD_PRESETS.map((n) => `props.preset.${n}`),
    ...CARD_FONTS.map((f) => `props.font.${f}`),
    'example.remote', 'example.listener', 'example.codeairRemote', 'example.xfly', 'example.lights',
    // The class service's refusals (classroom/ui.js, ERROR_CODES).
    ...['door_closed', 'not_found', 'rate_limited', 'not_on_roster', 'pin_required', 'pin_wrong', 'session_expired', 'offline', 'unavailable', 'statement_timeout', 'invalid_request', 'invalid_params', 'not_allowed', 'no_such_endpoint', 'no_such_pack', 'not_open', 'endpoint_failed', 'too_large', 'path_too_long', 'bad_pack', 'other'].map((c) => `classroom.error.${c}`),
  ]
  for (const k of built) if (!(k in en)) missing.push(k)
  assert.deepEqual(missing, [])
})

// The blocks' words: block.<type>.message0 and on, and block.<type>.tooltip
// (src/blocks/define.js fills them in by type).
test('every block has its words, and every block string has a block', () => {
  const types = new Set()
  // A library's blocks are in libraries/, with their words in their part (checked below).
  for (const f of fs.readdirSync('src/blocks').filter((f) => f.endsWith('.js'))) {
    for (const m of fs.readFileSync(path.join('src/blocks', f), 'utf8').matchAll(/^ {6}type: '(\w+)',$/gm)) types.add(m[1])
  }
  assert.ok(types.size > 50, `found ${types.size} block types`)
  const orphans = Object.keys(en)
    .filter((k) => /^block\.\w+\.(message\d|tooltip)$/.test(k))
    .filter((k) => !types.has(k.split('.')[1]))
  assert.deepEqual(orphans, [], 'strings for blocks that no longer exist')
  const untipped = [...types].filter((type) => !(`block.${type}.tooltip` in en))
  assert.deepEqual(untipped, [], 'blocks with no tooltip in en.js')
})

// Each translation: only keys English has, and the same {placeholders} and
// %1, %2 (in any order) as the English, so nothing the code fills in is lost.
const marks = (v) =>
  [...(typeof v === 'object' ? Object.values(v).join('|') : String(v)).matchAll(/\{\w+\}|%\d+/g)]
    .map((m) => m[0])
    .sort()
    .join(' ')

// A library's blocks carry their own words, in its part (src/blocks/libraries.js), as do
// the default categories' drawers': each block its words in English and in each
// language, and no word for a block it has not.
for (const lib of PARTS) {
  test(`part ${lib.id}: its name, and its blocks' words in its part`, async () => {
    if (lib.name) assert.ok(lib.name in en && `${lib.name}.about` in en, `${lib.name} and ${lib.name}.about in en.js`)
    // (Blockly's own blocks in a drawer, logic_ternary, have Blockly's words.)
    const own = lib.blocks.filter((type) => /^ocb_|^random_/.test(type))
    const { strings } = await lib.load()
    const keys = (table) => Object.keys(table || {})
    const wanted = own.flatMap((type) => [`block.${type}.message0`, `block.${type}.tooltip`])
    assert.deepEqual(wanted.filter((k) => !(k in strings.en)), [], 'its blocks with no words in English')
    assert.deepEqual(keys(strings.en).filter((k) => !lib.blocks.includes(k.split('.')[1])), [], 'words for blocks it has not')
    for (const lang of LANGUAGES.filter((l) => l !== 'en')) {
      assert.deepEqual(keys(strings[lang]).filter((k) => !(k in strings.en)), [], `${lang}: keys English has not`)
      assert.deepEqual(wanted.filter((k) => !(k in (strings[lang] || {}))), [], `${lang}: its blocks with no words`)
      assert.deepEqual(keys(strings[lang]).filter((k) => marks(strings[lang][k]) !== marks(strings.en[k])), [], `${lang}: the same placeholders as English`)
    }
    assert.ok(!JSON.stringify(strings).includes('\u2014'), 'no em dashes')
  })
}
for (const lang of LANGUAGES.filter((l) => l !== 'en')) {
  const table = (await import(`../src/i18n/${lang}.js`)).default
  test(`${lang}: every key is one English has`, () => {
    assert.deepEqual(Object.keys(table).filter((k) => !(k in en)), [])
  })
  test(`${lang}: the same placeholders as English`, () => {
    const off = Object.keys(table).filter((k) => k in en && marks(table[k]) !== marks(en[k]))
    assert.deepEqual(off.map((k) => `${k}: ${marks(en[k])} -> ${marks(table[k])}`), [])
  })
  test(`${lang}: no em dashes`, () => {
    assert.deepEqual(Object.keys(table).filter((k) => JSON.stringify(table[k]).includes('\u2014')), [])
  })
}

test('the sound file block names a sound the simulated CodeX has, and says it has them', () => {
  for (const table of [en, es]) {
    const tip = table['block.codex_mp3.tooltip']
    const named = tip.match(/sounds\/(\w+)/)?.[1]
    assert.ok(KINDS.codex.sounds.includes(named), `${named} is one of the simulated CodeX's sounds`)
    assert.doesNotMatch(tip, /no sound files|no tiene archivos/)
  }
})

test('the starters\' words are in every language', () => {
  assert.deepEqual(Object.keys(starterWords).sort(), [...LANGUAGES].sort())
  for (const lang of LANGUAGES) assert.deepEqual(Object.keys(starterWords[lang]), Object.keys(starterWords.en), lang)
})

test('the pseudo-language accents letters and keeps what the code fills in', () => {
  assert.equal(pseudo('Saved {file}.'), '⟦Šåṽéð {file}.⟧')
  assert.equal(pseudo('🤖 drive %1 at %2'), '⟦🤖 ðŕîṽé %1 åţ %2⟧')
  assert.equal(pseudo('<kbd>Ctrl</kbd> &amp; %{BKY_X}'), '⟦<kbd>Çţŕļ</kbd> &amp; %{BKY_X}⟧')
})

if (failed) {
  console.log(`\n${failed} failed`)
  process.exit(1)
}
console.log('\nAll good.')
