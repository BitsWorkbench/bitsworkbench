// The app's own packs (the demo) name their words by key, "@demoPack.look.say",
// so they read in the app's language: the key's string from src/i18n, put in
// as the pack is read. Code stays as the pack has it.
import { t } from '../i18n/index.js'

const KEY = /^@([a-zA-Z][\w.]*)$/

/** A pack file's text, with each "@key" string replaced by the language's words for it. */
export function packWords(text) {
  if (!text.includes('"@')) return text
  try {
    return JSON.stringify(JSON.parse(text, (k, v) => (typeof v === 'string' && KEY.test(v) ? t(v.slice(1)) : v)))
  } catch {
    return text // not JSON: readPack says what is wrong with it
  }
}
