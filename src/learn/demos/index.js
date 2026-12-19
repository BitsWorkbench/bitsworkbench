/**
 * The interactive demos a pack can place in an objective's instructions
 * (docs/mission-packs.md, "Demos"): `--Demo name={threshold}/--`. Each is the
 * app's own code, so a pack names one and carries none: a pack can come from
 * anyone, and nothing in it runs. Each loads the first time a pane shows it.
 *
 * A demo's module exports `mount(el)`, which fills `el` (the pane's width)
 * and works from the words in src/i18n.
 */
export const DEMOS = {
  // A camera picture of a dark line on a light floor, and a slider that turns
  // it black and white at a cutoff (Fly with Code, Line Patrol).
  threshold: () => import('./threshold.js'),
}

/** The demo's placeholder in rendered Markdown, filled once it is on the page (watch). */
export const demoHtml = (name) => `<div class="pack-demo" data-demo="${name}"></div>`

/** Fill each placeholder as it reaches the page, wherever the Markdown was put: only what was just added is looked through. */
export function watch(root = document) {
  const fill = (within) => {
    for (const el of within.querySelectorAll('.pack-demo[data-demo]:not([data-mounted])')) {
      el.dataset.mounted = 'true'
      if (!Object.hasOwn(DEMOS, el.dataset.demo)) continue
      DEMOS[el.dataset.demo]()
        .then((demo) => demo.mount(el))
        .catch((err) => console.warn('demo', err))
    }
  }
  new MutationObserver((records) => {
    for (const r of records) for (const node of r.addedNodes) if (node.nodeType === 1 && (node.matches('.pack-demo') || node.querySelector('.pack-demo'))) fill(node.parentNode ?? node)
  }).observe(root.body ?? root, { childList: true, subtree: true })
  fill(root)
}
