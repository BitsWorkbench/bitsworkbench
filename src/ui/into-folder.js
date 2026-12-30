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
import { importsOf, isPython } from '../files/companions.js'

/** The module a file or folder is, as importsOf names it. */
const moduleOf = (name) => name.replace(/\.py$/i, '').toLowerCase()

/**
 * The project the open file of this browser is of: the folder it is in, whole,
 * or a program at the top with what it imports there (files and folders, and
 * what those files import in turn, whether or not Run would copy them), which
 * goes in a folder together so the names stay as it imports them. `unread`: the
 * files beside it could not be read, so it is the open file alone.
 */
export async function projectAround(app) {
  const store = app.stores.browser
  const { path } = app.openFile
  const alone = (name) => ({ name, files: [{ path, as: '' }] })
  try {
    if (path.includes('/')) return await folderProject(store, path.split('/')[0])
    const beside = (await store.list('')).filter((e) => e.path !== path && (e.kind === 'dir' || isPython(e.name)))
    const wanted = importsOf(app._currentPython())
    const files = []
    for (let next; (next = beside.findIndex((e) => wanted.has(moduleOf(e.name)))) >= 0; ) {
      const [e] = beside.splice(next, 1)
      for (const at of e.kind === 'dir' ? await filesUnder(store, e.path) : [e.path]) {
        files.push(at)
        if (isPython(at)) for (const name of importsOf(await store.read(at))) wanted.add(name)
      }
    }
    return files.length ? { name: folderName(path), files: [path, ...files].map((p) => ({ path: p, as: p })) } : alone(path)
  } catch (err) {
    console.warn('project', err)
    return { ...alone(path.split('/').pop()), unread: true }
  }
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
    const names = apart(files, f.path)
    for (const [i, { path }] of files.entries()) app._moveLayout({ store: 'browser', folder: null, path }, ref(at(names[i])), true)
    for (const [i, as] of names.entries()) await folder.write(at(as), texts[i])
    // (Another file finished opening during the writes: the copy must not become the open file under that one's program.)
    if (app.openFile?.store !== f.store || app.openFile.path !== f.path) throw new Error(t('files.notCopiedDetail', { file: f.path.split('/').pop() }))
    const path = at(names[files.findIndex((x) => x.path === f.path)])
    app._saveFailed = false
    app._setOpenFile({ ...ref(path), saved: text })
    for (const [i, { as }] of files.entries()) {
      if (names[i] !== as) toast({ kind: 'warn', title: t('files.apartTitle', { file: as }), detail: t('files.apartDetail', { copy: names[i] }) })
    }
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

/**
 * Each file's path in the folder. On many computers two names differing only
 * in case are one file, and the second written would take the first's place:
 * the second gets a name of its own. The open file keeps its name.
 */
function apart(files, open) {
  const names = files.map((x) => x.as)
  const all = new Set(names.map((n) => n.toLowerCase()))
  const used = new Set([names[files.findIndex((x) => x.path === open)].toLowerCase()])
  return names.map((as, i) => {
    if (files[i].path === open) return as
    let name = as
    if (used.has(as.toLowerCase())) {
      const [, stem, ext = ''] = as.match(/^(.*?)(\.[^./]*)?$/)
      for (let n = 2; all.has(name.toLowerCase()) || used.has(name.toLowerCase()); n++) name = `${stem}-${n}${ext}`
    }
    used.add(name.toLowerCase())
    return name
  })
}

/** Every file in a folder of a store, and in the folders in it. */
async function filesUnder(store, dir) {
  const found = []
  for (const e of await store.list(dir)) found.push(...(e.kind === 'dir' ? await filesUnder(store, e.path) : [e.path]))
  return found
}
