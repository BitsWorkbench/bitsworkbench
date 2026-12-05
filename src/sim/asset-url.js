// A simulator room's file, by its path under sim-assets/ (env/<room>/<file>),
// asked for with its content's hash (vite.config.js simAssetRevs). The
// service worker keeps rooms by URL, so a deploy that changes a file is
// fetched at the next visit, not served from the old one's cache.
import { revs } from 'virtual:sim-asset-revs'

export function simAssetUrl(base, path) {
  const v = revs[path]
  return v ? `${base}${path}?v=${v}` : `${base}${path}`
}
