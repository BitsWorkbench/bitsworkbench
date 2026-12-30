/**
 * A project copied from this browser's own files into the folder on the
 * computer (files/local-folder.js), whole and never over anything there: from
 * Files, when a folder is taken into use (app.js _attachFolder), and from the
 * message that says a shared project is open (share-panel.js).
 *
 * A project here is `{ name, files: [{ path, as }] }`: the name it takes in the
 * folder, and each file's path in this browser. A program alone is one file of
 * that name (`as` is ''); else `name` is a folder, and `as` a path in it.
 */
import { toast } from './notify.js'
import { t } from '../i18n/index.js'
import { companionsOf } from '../files/companions.js'

/**
 * The project the open file of this browser is of: the folder it is in, whole,
 * or a program at the top with the files there that it imports, which go in a
 * folder together so their names stay as it imports them.
 */
export async function projectAround(app) {
  const store = app.stores.browser
  const { path } = app.openFile
  if (path.includes('/')) return folderProject(store, path.split('/')[0])
  const { files, refused } = await companionsOf(store, path, app._currentPython())
  const others = [...files.map((f) => f.name), ...refused]
  if (!others.length) return { name: path, files: [{ path, as: '' }] }
  return { name: folderName(path), files: [path, ...others].map((p) => ({ path: p, as: p })) }
}

/** The project that is a folder at the top of this browser's files; `name`: what to call it. */
export async function folderProject(store, top, name = top) {
  return { name, files: (await filesUnder(store, top)).map((path) => ({ path, as: path.slice(top.length + 1) })) }
}

/** A folder's name for a program's. */
export const folderName = (file) => file.replace(/\.py$/i, '').replace(/\./g, '_')

/**
 * Copy the project, the open file as it is on show, under a name not taken,
 * and go on in that copy; the one in this browser stays. In turn with saves
 * (app._inTurn). The open file's new path, or null (and why, in a toast).
 */
export async function copyIntoFolder(app, { name, files }) {
  const { browser, folder } = app.stores
  const f = app.openFile
  const text = app._currentPython()
  const ref = (path) => ({ store: 'folder', folder: folder.name, path })
  let to = null
  try {
    const texts = []
    for (const { path } of files) texts.push(path === f.path ? text : await browser.read(path))
    to = await app._freePath(folder, '', name)
    const at = (as) => (as ? `${to}/${as}` : to)
    for (const { path, as } of files) app._moveLayout({ store: 'browser', folder: null, path }, ref(at(as)), true)
    for (const [i, { as }] of files.entries()) await folder.write(at(as), texts[i])
    const path = at(files.find((x) => x.path === f.path).as)
    app._saveFailed = false
    app._setOpenFile({ ...ref(path), saved: text })
    return path
  } catch (err) {
    // Half of it is no use.
    if (to) {
      await folder.remove(to).catch(() => {})
      app._moveFromLink(ref(to), null)
    }
    toast({ kind: 'error', title: t('files.saveFailed', { file: name }), detail: err.message })
    return null
  }
}

/** Every file in a folder of a store, and in the folders in it. */
async function filesUnder(store, dir) {
  const found = []
  for (const e of await store.list(dir)) found.push(...(e.kind === 'dir' ? await filesUnder(store, e.path) : [e.path]))
  return found
}
