/**
 * Palette coverage: how much of a mission pack's code the palette can show as
 * blocks. For each objective with a solution, in the app itself:
 *
 * - the solution goes through the app's Python to blocks; whatever comes back
 *   as a grey Python block is Python the palette has no block for;
 * - its grey share is the app's own measure (src/learn/offer.js): an
 *   objective is taught in blocks when at most a quarter of its lines are grey;
 * - its blocks go back to Python, and each code goal is checked against both
 *   the solution and that Python: a goal the solution meets and its blocks do
 *   not is one a student working in blocks cannot meet.
 *
 * Usage: node tools/palette-coverage/coverage.mjs <pack.json>... [--out <dir>]
 * Then: python3 tools/palette-coverage/report.py <dir>  (see README.md)
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'vite'
import { chromium } from 'playwright'

const args = process.argv.slice(2)
const outAt = args.indexOf('--out')
// Out of the repository by default: a pack's solutions may be private.
const outDir = outAt >= 0 ? args.splice(outAt, 2)[1] : path.join(os.tmpdir(), 'palette-coverage')
const packFiles = args
if (!packFiles.length) {
  console.error('usage: node tools/palette-coverage/coverage.mjs <pack.json>... [--out <dir>]')
  process.exit(2)
}

// The checks a goal reads from the program alone; the rest need a run or a click.
const NOT_CODE = ['event', 'runs', 'prints', 'pick']
const codeOnly = (c) => {
  if (!c || typeof c !== 'object') return true
  if (NOT_CODE.some((k) => k in c)) return false
  return ['all', 'any'].every((k) => !Array.isArray(c[k]) || c[k].every(codeOnly))
}

const packs = packFiles.map((file) => {
  const pack = JSON.parse(fs.readFileSync(file, 'utf8'))
  const objectives = []
  pack.missions.forEach((m, mi) =>
    m.flow.forEach((o, oi) => {
      if (o.type !== 'objective') return
      objectives.push({
        mission: mi + 1,
        missionTitle: m.title,
        objective: oi + 1,
        id: o.id,
        title: o.title,
        solution: typeof o.solution === 'string' ? o.solution : null,
        checks: (o.goals || []).map((g, i) => ({ i, check: g.check })).filter((g) => g.check && codeOnly(g.check)),
      })
    }),
  )
  return { id: pack.id, title: pack.title, board: pack.board, objectives }
})

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..')
const server = await createServer({ root, logLevel: 'error', server: { port: 0 } })
await server.listen()
const base = server.resolvedUrls.local[0]
const browser = await chromium.launch(process.env.OCB_CHROMIUM ? { executablePath: process.env.OCB_CHROMIUM } : {})

try {
  const page = await browser.newPage()
  page.on('pageerror', (e) => console.error('page error:', e.message))
  await page.goto(`${base}?device=loopback`, { waitUntil: 'networkidle' })
  await page.evaluate(() => localStorage.setItem('opencodebot.welcome.v1', 'off'))
  await page.reload({ waitUntil: 'networkidle' })
  await page.waitForFunction(() => !!window.openCodeBot)
  await page.evaluate(async () => {
    window.__cov = {
      convert: await import('/src/convert/to-blocks.js'),
      offer: await import('/src/learn/offer.js'),
      checks: await import('/src/learn/checks.js'),
      toolbox: await import('/src/blocks/toolbox.js'),
      libraries: await import('/src/blocks/libraries.js'),
    }
  })

  const result = { made: new Date().toISOString(), packs: [] }
  for (const pack of packs) {
    await page.evaluate((b) => {
      window.openCodeBot.workspace.workspace.clear()
      window.openCodeBot._pickTarget(b)
    }, pack.board)
    await page.waitForFunction((b) => window.openCodeBot.workspace.targetId === b, pack.board)
    // The parts the pack's code needs load first, as the app loads them when a pack opens (learn.js).
    await page.evaluate((code) => {
      const { librariesIn, loadLibraries } = window.__cov.libraries
      return loadLibraries(librariesIn(code))
    }, pack.objectives.map((o) => o.solution || '').join('\n'))

    const palette = await page.evaluate((board) => {
      const types = []
      const walk = (items) => {
        for (const item of items || []) {
          if (item.kind === 'block') types.push(item.type)
          if (item.contents) walk(item.contents)
        }
      }
      walk(window.__cov.toolbox.toolboxFor(board).contents)
      return [...new Set(types)]
    }, pack.board)

    const objectives = []
    for (const o of pack.objectives) {
      if (!o.solution) {
        objectives.push({ ...o, solution: undefined, checks: undefined, coded: false })
        continue
      }
      const r = await page.evaluate(
        ({ src, board, checks }) => {
          const { convert, offer, checks: goal } = window.__cov
          const app = window.openCodeBot
          const blocksOf = (python) => {
            const res = convert.pythonToBlocks(python, board)
            if (!res.ok) return { error: `does not parse at line ${res.line}` }
            const types = {}
            const grey = []
            const walk = (n) => {
              if (!n || typeof n !== 'object') return
              if (Array.isArray(n)) return n.forEach(walk)
              if (typeof n.type === 'string' && n.type.includes('_')) {
                types[n.type] = (types[n.type] || 0) + 1
                if (n.type === 'ocb_python' || n.type === 'ocb_python_value') grey.push(n.fields?.CODE ?? '')
              }
              for (const k of Object.keys(n)) if (typeof n[k] === 'object') walk(n[k])
            }
            walk(res.state)
            const share = offer.greyShare(python, (p) => convert.pythonToBlocks(p, board))
            return { types, grey, share, state: res.state }
          }
          const written = blocksOf(src)
          let goals = []
          if (!written.error) {
            app.workspace.replaceBlocks(written.state)
            const back = app._blocksPython()
            const met = (check, program) => {
              try {
                return goal.met(check, { program, runs: [], events: [], printed: new Set(), picked: new Set() }) === true
              } catch (e) {
                return false
              }
            }
            goals = checks.map(({ i, check }) => ({ goal: i, check, solution: met(check, src), blocks: met(check, back) }))
          }
          delete written.state
          return { ...written, goals }
        },
        { src: o.solution, board: pack.board, checks: o.checks },
      )
      objectives.push({ ...o, checks: undefined, coded: true, ...r })
    }
    result.packs.push({ id: pack.id, title: pack.title, board: pack.board, palette, objectives })
    console.log(`${pack.id}: ${objectives.filter((o) => o.coded).length} objectives with code converted`)
  }

  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'coverage.json'), JSON.stringify(result, null, 1))
  console.log(`wrote ${path.join(outDir, 'coverage.json')}`)
} finally {
  await browser.close()
  await server.close()
}
