/**
 * The Share panel, and what a shared project's link opens (share/link.js).
 * Loaded when first needed.
 */
import { t, listOf } from '../i18n/index.js'
import { esc } from '../learn/esc.js'
import { choose, showModal, toast } from './notify.js'
import { companionsOf, copyable, importsOf } from '../files/companions.js'
import { FLAVORS, genericFlavor, setGenericFlavor } from '../device/flavor.js'
import { SUPPORTED_TARGETS, getTarget } from '../device/targets.js'
import { LONG_LINK, LinkError, makeLink, readLink, sharedName } from '../share/link.js'
import { download } from './app.js'

const baseName = (path) => path.split('/').pop()
/** This tab was told to open this link, and reloaded to be the tab that edits. */
const ACCEPTED = 'opencodebot.sharedOpen'

/**
 * What a link holds: the program on show and the files it imports, as Run
 * would copy them, whatever mission or class they were written in. Only the
 * code and the files' own names: no folder, and nothing of a mission's lesson
 * or of a class. Null if a file it may need cannot be read now.
 */
async function projectOf(app) {
  const f = app.openFile
  const name = baseName(f.path)
  const text = app._currentPython()
  const view = app.view
  const board = app.workspace.targetId
  let files = []
  let leftOut = []
  // (A program that imports no file of the student's needs none read.)
  if ([...importsOf(text)].some((module) => copyable(`${module}.py`))) {
    try {
      const found = await companionsOf(await app._storeFor(f, true), f.path, text)
      if (found.missing) return null
      files = found.files
      leftOut = found.refused
    } catch {
      return null
    }
  }
  // A name changed for the link must not become that of a file it imports.
  let own = sharedName(name)
  while (files.some((x) => x.name.toLowerCase() === own.toLowerCase())) own = own.replace(/\.py$/, '_.py')
  return { name, view, board, leftOut, files: [{ name: own, text }, ...files] }
}

export async function sharePanel(app) {
  // (A saved program this version cannot open is not on show: there is nothing to share.)
  if (app.workspace.unopened) return void app._canWrite()
  if (!app.openFile) return
  const project = await projectOf(app)
  if (!project) return toast({ kind: 'warn', title: t('share.unreadTitle'), detail: t(app.openFile.store === 'class' ? 'share.unreadClass' : 'share.unreadDetail') })
  const { name } = project

  const others = listOf(project.files.slice(1).map((x) => x.name))
  let link
  try {
    link = await makeLink(location.origin + location.pathname, { ...project, flavor: project.board === 'generic' ? genericFlavor() : undefined })
  } catch (err) {
    if (!(err instanceof LinkError && err.code === 'big')) throw err
    const save = await showModal({
      title: t('share.bigTitle'),
      bodyHtml: `<p>${esc(t(others ? 'share.bigFiles' : 'share.bigDetail', { name, files: others, open: t('files.import') }))}</p>`,
      confirmText: t(others ? 'share.saveMany' : 'share.save'),
      cancelText: t('share.close'),
    })
    if (save) for (const file of project.files) download(file.name, file.text, 'text/x-python')
    return
  }

  const closed = showModal({
    title: t('share.title', { name }),
    bodyHtml: `
      <p>${esc(t('share.body', { name }))}${others ? ` ${esc(t('share.files', { files: others }))}` : ''}</p>
      ${project.leftOut.length ? `<p>${esc(t('share.leftOut', { files: listOf(project.leftOut) }))}</p>` : ''}
      <input class="share-link" type="text" readonly aria-label="${esc(t('share.label'))}" aria-describedby="share-note">
      <p class="share-said" role="status"></p>
      <p id="share-note">${esc(t('share.note'))}</p>
      ${link.length > LONG_LINK ? `<p>${esc(t('share.long'))}</p>` : ''}`,
    confirmText: t('share.copy'),
    cancelText: t('share.close'),
  })
  const dialog = document.getElementById('modal')
  const box = dialog.querySelector('.share-link')
  const copy = dialog.querySelector('button[value="ok"]')
  box.value = link
  box.addEventListener('focus', () => box.select())
  // Copying leaves the panel open, to say that it did.
  copy.type = 'button'
  copy.addEventListener('click', async () => {
    const said = dialog.querySelector('.share-said')
    try {
      await navigator.clipboard.writeText(link)
      said.textContent = t('share.copied')
    } catch {
      box.focus()
      box.select()
      said.textContent = t('share.copyFailed')
    }
  })
  copy.focus()
  await closed
}

/** The address without the shared project, so a reload does not ask again. */
function forgetLink() {
  history.replaceState(history.state, '', location.pathname + location.search)
}

/**
 * The project in the address: shown, then opened as a new copy if the student
 * says so, where they work: in the folder on their computer their open file is
 * in, else in this browser's own files (never in a class). Never over
 * anything, and it never runs. True once it is open.
 */
export async function openShared(app) {
  const hash = location.hash
  // (Nor is anything written where the saved program could not be opened: the link stays, for after.)
  if (app.workspace.unopened) return app._canWrite()
  let project
  try {
    project = await readLink(hash)
  } catch (err) {
    forgetLink()
    await modalFree()
    await showModal({ title: t('shared.failedTitle'), bodyHtml: `<p>${esc(t(`shared.${err.code ?? 'damaged'}`))}</p>` })
    return false
  }
  // A board this version does not have: the program opens for the one its imports name, or the one picked.
  const board = SUPPORTED_TARGETS.some((b) => b.id === project.board) ? project.board : null
  if (board === 'generic' && FLAVORS.includes(project.flavor)) project.flavorFor = project.flavor

  if (!accepted(hash)) {
    const [program, ...others] = project.files
    await modalFree()
    const how = await choose({
      title: t('shared.title'),
      bodyHtml: `<p>${esc(t('shared.what'))}</p>
        <p class="share-name"><strong>${esc(program.name)}</strong>${board ? `<br>${esc(t('shared.board', { device: getTarget(board).name }))}` : ''}${others.length ? `<br>${esc(t('shared.with', { files: listOf(others.map((x) => x.name)) }))}` : ''}</p>
        <p>${esc(whereTo(app.openFile))}${app._readOnly ? ` ${esc(t('shared.elsewhere'))}` : ''}</p>
        <p>${esc(t('shared.safe'))}</p>`,
      choices: [
        { value: 'no', label: t('shared.no') },
        { value: 'open', label: t('shared.open'), primary: true },
      ],
    })
    // Another link came while this one was asked about: it is asked about next.
    const mine = location.hash === hash
    if (how !== 'open') {
      if (mine) forgetLink()
      return false
    }
  }
  if (app._readOnly) {
    // This tab becomes the one that edits: it starts again from what the other saved, and opens the link then.
    try {
      sessionStorage.setItem(ACCEPTED, hash)
    } catch {
      // storage blocked: it asks again
    }
    app._claimTab(true)
    return new Promise(() => {})
  }
  // First, while the click still counts: a folder may have to be allowed again.
  const wanted = app.openFile?.store === 'folder' ? app.openFile.folder : null
  const folder = wanted === null ? null : await folderOf(app)
  if (!(await app._leaveFile())) return false
  const kept = (folder && (await keep(app, folder, project.files).catch(() => null))) || (await keep(app, app.stores.browser, project.files).catch((err) => {
    toast({ kind: 'error', title: t('shared.failedTitle'), detail: err.message })
    return null
  }))
  if (!kept) return false
  if (location.hash === hash) forgetLink()
  // The mission open here is about the student's own program, not this one.
  if (app.learn.isOpen) app.learn.close()
  // (A board on USB says which Python it speaks.)
  if (project.flavorFor && !app._boardOnUsb()) setGenericFlavor(project.flavorFor)
  const opened = await app._openRef(kept, { text: project.files[0].text, left: true, view: project.view, board })
  if (!document.getElementById('files-panel').hidden) await app._renderFiles()
  if (opened) {
    const file = kept.path
    if (kept.store === 'folder') toast({ kind: 'info', title: t('shared.openedTitle'), detail: t('shared.openedFolder', { file, folder: wanted }) })
    else if (wanted !== null) toast({ kind: 'warn', title: t('shared.openedTitle'), detail: t('shared.openedInstead', { file, folder: wanted }) })
    else toast({ kind: 'info', title: t('shared.openedTitle'), detail: t('shared.openedDetail', { file }) })
  }
  return opened
}

/** Where the copy will go, said before the student chooses. */
function whereTo(open) {
  if (open?.store === 'folder') return t('shared.copyFolder', { folder: open.folder })
  return t(open?.store === 'class' ? 'shared.copyClass' : 'shared.copy')
}

/** The open file's folder, if files can be put in it now, asking for it if need be; null if refused, moved or removed. */
async function folderOf(app) {
  try {
    const folder = await app._storeFor(app.openFile, true)
    await folder.ready()
    return folder
  } catch {
    return null
  }
}

/** Whether the student said yes to this link just before the page reloaded; asked once. */
function accepted(hash) {
  try {
    const was = sessionStorage.getItem(ACCEPTED)
    sessionStorage.removeItem(ACCEPTED)
    return was === hash
  } catch {
    return false
  }
}

/** Another dialog's question is answered first, whichever it is. */
async function modalFree() {
  for (let dialog; (dialog = document.querySelector('dialog[open]')); ) {
    await new Promise((resolve) => dialog.addEventListener('close', resolve, { once: true }))
    await new Promise((resolve) => setTimeout(resolve)) // who asked goes on first
  }
}

/**
 * The files, new in `store`: a program alone under a name not taken; one with
 * files it imports in a new folder, so their names stay as it imports them.
 * Where the program is; throws, with nothing left behind, if there is no room.
 */
function keep(app, store, files) {
  return app._inTurn(async () => {
    const [program, ...others] = files
    let made = null
    try {
      if (!others.length) {
        const path = await app._freePath(store, '', program.name)
        app.markFromLink([{ store: 'browser', folder: null, path }])
        await store.write((made = path), program.text)
        return { store: store.kind, path }
      }
      const folder = await app._freePath(store, '', program.name.replace(/\.py$/i, '').replace(/\./g, '_'))
      made = folder
      app.markFromLink(files.map((file) => ({ store: 'browser', folder: null, path: `${folder}/${file.name}` })))
      await store.mkdir(folder)
      for (const file of files) await store.write(`${folder}/${file.name}`, file.text)
      return { store: store.kind, path: `${folder}/${program.name}` }
    } catch (err) {
      // Half of it is no use.
      if (made) await store.remove(made).catch(() => {})
      throw err
    }
  })
}
