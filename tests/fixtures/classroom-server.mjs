/**
 * A small class service for the tests, never shipped: the student API a
 * build with a Classroom address talks to (src/classroom/client.js), in
 * memory. A join code opens a class list; a name (and PIN, where the student
 * has one) gives a token; the token calls the student endpoints and reads the
 * class's packs, with ETags. Writes are limited to 20 a minute a session, as
 * the real service limits them.
 *
 * `startClassroom({ port })` resolves { base, state, close }: `base` is the
 * student API's address, `state` the class's data and every request made
 * (`state.requests`), and `state.expire()` ends every session, as a lapse.
 * A file save is conditional, as the real service's is: it lands only where
 * the file's version is still the `base` it names (or there is no file yet),
 * and answers `row_count` 1 when it landed, 0 when it did not.
 * `state.beforeSave = (who, path) => ...` runs as each save arrives, until it
 * returns true.
 *
 * A Firia pack's paid missions are served as the real service serves them
 * (elros-mcp ADR-0056): the index, then one mission file at a time, each only
 * once it is open to the student (the first; one assigned; the one after a
 * mission the service judged done; one opened before), and the check route,
 * which judges a goal or question with the server part (fixtures/paid/, made
 * by learn-packs' tools/paid.mjs) and the app's own checks (src/learn/checks.js),
 * keeps what was met, and records progress for the teacher as the service's
 * `record` endpoint does. `state.checkBodies` holds every check judged;
 * statuses put in `state.checkFails` answer the next checks instead
 * (`state.checkFailed` lists them).
 */
import fs from 'node:fs'
import { createServer } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { met, regexesOf } from '../../src/learn/checks.js'

export const CODE = 'K7QM-2XRP'

const PAID = new URL('./paid/', import.meta.url)
const paidFile = (name) => fs.readFileSync(new URL(name, PAID), 'utf8')

/** The paid test pack as the service holds it: sampler, index, each mission's file, and the server part. */
export function paidPack(id = 'TESTP') {
  const index = paidFile(`${id}.index.json`)
  const missions = Object.fromEntries(JSON.parse(index).missions.map((m) => [m.id, paidFile(`${id}.${m.id}.json`)]))
  return { sampler: paidFile(`${id}.sampler.json`), index, missions, server: JSON.parse(paidFile(`${id}.server.json`)) }
}

export function classData() {
  return {
    className: 'Room 12',
    roster: [
      { key: 's-ana', label: 'Ana R.', pin: null },
      { key: 's-ben', label: 'Ben T.', pin: '4321' },
    ],
    assignments: [
      { id: 'a-1', source: 'own', pack_id: 'T1CLS', mission_id: 'T1CLS_B', title: 'Lights, our way', due_at: '2030-01-15T15:00:00Z' },
      { id: 'a-2', source: 'firia', pack_id: 'TESTP', mission_id: null, title: 'A Firia pack', due_at: null },
    ],
    ownPacks: { T1CLS: pack('T1CLS', 'Our pack', ['T1CLS_A', 'T1CLS_B']) },
    firiaPacks: { TESTP: paidPack('TESTP') },
    judged: {}, // subject: { 'pack/mission': { met: { item: [bool] | [places] }, done } }
    opened: {}, // subject: Set of 'pack/mission' served to them
    feedback: { 's-ana': [{ assignment_id: 'a-1', title: 'Lights, our way', score: 9, comment: 'Bright work!', returned_at: '2030-01-16T10:00:00Z' }] },
    progress: {}, // subject: { 'pack/item': { goals, done, attempts } }
    place: {}, // subject: { pack: { mission, step } }
    work: {}, // subject: { path: { text, updated_at } }
    hands: [], // { subject, assignment_id, item_id, note, cleared }
  }
}

export function pack(id, title, missions) {
  return {
    format: 1, id, title, brief: 'For the tests', board: 'codebot',
    missions: missions.map((m) => ({ id: m, title: `Mission ${m}`, brief: 'A mission', flow: [objective(`${m}_1`), objective(`${m}_2`)] })),
  }
}

function objective(id) {
  return {
    type: 'objective', id, title: `Objective ${id}`, instructions: 'Light the **LEDs**.', code: 'from botcore import *\n',
    goals: [{ md: 'All on', check: { has: 'leds.user(0b11111111)' } }, { md: 'Print', check: { has: 'print("hi")' } }],
  }
}

const json = (v) => JSON.stringify(v)
const sha = (text) => createHash('sha256').update(text).digest('hex')

/** A served part or file: 200 with its ETag (its SHA-256), or 304 when the client holds it. */
function serveFile(req, res, cors, text, reads, what) {
  const tag = `"${sha(text)}"`
  const held = (req.headers['if-none-match'] || '').split(',').map((s) => s.trim())
  reads.push({ ...what, status: held.includes(tag) ? 304 : 200 })
  if (held.includes(tag)) {
    res.writeHead(304, { ...cors, ETag: tag, 'X-Pack-Release': '1', 'Cache-Control': 'private, no-cache' })
    return res.end()
  }
  res.writeHead(200, { ...cors, 'Content-Type': 'application/json', ETag: tag, 'X-Pack-Release': '1', 'Cache-Control': 'private, no-cache' })
  return res.end(text)
}

/** A paid mission's structure: its objectives' goal counts, quizzes' questions, journeys' steps to judge. */
function shapeOf(missionText) {
  const { mission } = JSON.parse(missionText)
  const shape = { objectives: {}, quizzes: {}, journeys: {}, questions: {} }
  for (const item of mission.flow) {
    if (item.type === 'objective') shape.objectives[item.id] = item.goals.length
    if (item.type === 'quiz') {
      shape.quizzes[item.id] = item.questions.map((q) => q.id)
      for (const q of item.questions) shape.questions[q.id] = q.answers.length
    }
    if (item.type === 'journey') {
      shape.journeys[item.id] = item.chapters.flatMap((c) => c.steps).filter((s) => ('do' in s || 'ask' in s) && !s.skippable).map((s) => s.id)
      for (const s of item.chapters.flatMap((c) => c.steps)) if ('ask' in s) shape.questions[s.id] = s.answers.length
    }
  }
  return shape
}

/** What the student did, as checks.js reads it: the regexes of `prints` and `pick` tested against the lines and parts sent. */
function seenOf(body, checks) {
  const regexes = (kind, texts) => new Set(checks.flatMap((c) => regexesOf(c, kind)).filter((r) => texts.some((t) => new RegExp(r).test(String(t).slice(0, 1000)))))
  return { program: body.program ?? null, runs: body.runs ?? [], events: body.events ?? [], printed: regexes('prints', body.printed ?? []), picked: regexes('pick', body.picked ?? []) }
}

export async function startClassroom({ port = 4191, data = classData() } = {}) {
  const state = { ...data, requests: [], sessions: new Map(), writes: new Map(), refused: [], packReads: [], checkBodies: [], checkFails: [], checkFailed: [], leaves: [] }
  state.expire = () => state.sessions.clear()
  // A file's version: its save time, never the same twice.
  let clock = 0
  state.stamp = () => new Date((clock = Math.max(Date.now(), clock + 1))).toISOString()
  /** A save from another computer, as the student's other session would make. */
  state.saveElsewhere = (who, path, text) => ((state.work[who] ??= {})[path] = { text, updated_at: state.stamp() })
  state.calls = (endpoint) => state.requests.filter((r) => r.endpoint === endpoint)

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x')
    const cors = {
      'Access-Control-Allow-Origin': req.headers.origin || '*',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, If-None-Match, X-Client-Params',
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Expose-Headers': 'ETag, X-Pack-Release',
      Vary: 'Origin',
    }
    const reply = (status, body, headers = {}) => {
      res.writeHead(status, { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers })
      res.end(body === undefined ? '' : json(body))
    }
    const fail = (status, code) => reply(status, { error: code, code })
    if (req.method === 'OPTIONS') return reply(204)
    let raw = ''
    for await (const chunk of req) raw += chunk
    // A seat given back: the token in the Authorization header, or as the whole text/plain body
    // (a beacon, as the page goes away, which can send no header).
    const leaving = url.pathname.match(/^\/client\/v1\/packs\/([^/]+)\/leave$/)
    if (req.method === 'POST' && leaving) {
      const t = (req.headers.authorization || '').replace(/^Bearer /, '') || raw.trim()
      if (!state.sessions.has(t)) return fail(401, 'session_expired')
      state.leaves.push({ pack: leaving[1], subject: state.sessions.get(t).subject, beacon: !req.headers.authorization, type: req.headers['content-type'] ?? null })
      return reply(200, { released: true })
    }
    let body = {}
    try {
      body = raw ? JSON.parse(raw) : {}
    } catch {
      return fail(400, 'invalid_request')
    }
    const path = url.pathname.replace(/^\/client\/v1/, '')
    const token = (req.headers.authorization || '').replace(/^Bearer /, '')
    const sess = state.sessions.get(token)
    const record = { method: req.method, path, endpoint: path.startsWith('/call/') ? path.slice(6) : null, params: body.params ?? null, token: token || null, ifNoneMatch: req.headers['if-none-match'] ?? null, origin: req.headers.origin ?? null }
    state.requests.push(record)

    if (req.method === 'POST' && path === '/door') {
      if (body.code !== CODE) return fail(404, 'door_closed')
      return reply(200, { app: 'classroom', subjects: state.roster.map((s) => ({ key: s.key, label: s.label, pin: !!s.pin })) })
    }
    if (req.method === 'POST' && path === '/session') {
      if (body.code !== CODE) return fail(404, 'door_closed')
      const s = state.roster.find((r) => r.key === body.subject)
      if (!s) return fail(400, 'not_on_roster')
      if (s.pin && !body.pin) return fail(401, 'pin_required')
      if (s.pin && body.pin !== s.pin) return fail(401, 'pin_wrong')
      const t = randomBytes(16).toString('hex')
      state.sessions.set(t, { subject: s.key })
      return reply(200, { token: t, expires_at: new Date(Date.now() + 8 * 3600e3).toISOString(), idle_minutes: 60, subject: { label: s.label } })
    }
    if (!sess) return fail(401, 'session_expired')
    const who = sess.subject
    if (req.method === 'DELETE' && path === '/session') {
      state.sessions.delete(token)
      return reply(200, { ended: true })
    }
    if (req.method === 'GET' && path === '/packs') {
      return reply(200, { packs: Object.keys(state.firiaPacks).map((p) => ({ pack: p, title: p, board: 'codebot', release: 1, unlocked: true, parts: state.firiaPacks[p].index ? ['sampler', 'index'] : ['sampler'] })) })
    }
    // A door reads the sampler and the index whole; never the rest, nor the server part.
    const part = path.match(/^\/packs\/([^/]+)\/(sampler|index)$/)
    if (req.method === 'GET' && part) {
      const text = state.firiaPacks[part[1]]?.[part[2]]
      if (!text) return fail(404, 'no_such_pack')
      return serveFile(req, res, cors, text, state.packReads, { pack: part[1], part: part[2] })
    }
    const paid = path.match(/^\/packs\/([^/]+)\/missions\/([^/]+)(\/check)?$/)
    if (paid) {
      const [, packId, missionId, checking] = paid
      const p = state.firiaPacks[packId]
      const order = p?.index ? JSON.parse(p.index).missions.map((m) => m.id) : []
      const at = order.indexOf(missionId)
      if (at < 0) return fail(404, 'no_such_pack')
      const mine = (state.judged[who] ??= {})
      const opened = (state.opened[who] ??= new Set())
      const key = `${packId}/${missionId}`
      const open = at === 0 || opened.has(key) || mine[`${packId}/${order[at - 1]}`]?.done || state.assignments.some((a) => a.pack_id === packId && a.mission_id === missionId)
      if (!open) {
        if (!checking) state.packReads.push({ pack: packId, part: missionId, status: 403 })
        return fail(403, 'not_open')
      }
      opened.add(key)
      if (req.method === 'GET' && !checking) return serveFile(req, res, cors, p.missions[missionId], state.packReads, { pack: packId, part: missionId })
      if (req.method !== 'POST' || !checking) return fail(404, 'no_such_endpoint')
      // A check the service cannot judge just now: the next status in `state.checkFails` (429, 500, 503), once each.
      if (state.checkFails.length) {
        const status = state.checkFails.shift()
        state.checkFailed.push({ status, item: body.item })
        return fail(status, { 429: 'rate_limited', 503: 'unavailable' }[status] ?? 'server_error')
      }
      state.checkBodies.push({ pack: packId, mission: missionId, body })
      const server = p.server.missions[missionId]
      const shape = shapeOf(p.missions[missionId])
      const judged = (mine[key] ??= { met: {}, done: false })
      const item = body.item
      let answer
      if (server.checks[item]) {
        const checks = server.checks[item]
        const seen = seenOf(body, checks)
        const was = judged.met[item] ?? checks.map(() => false)
        judged.met[item] = checks.map((c, i) => was[i] || met(c, seen))
        answer = { item, met: judged.met[item], done: judged.met[item].every(Boolean) }
      } else if (server.answers[item]) {
        const correct = server.answers[item]
        const picks = body.answers
        if (!Array.isArray(picks) || picks.some((x) => !Number.isInteger(x) || x < 0 || x >= shape.questions[item])) return fail(400, 'invalid_request')
        // More picks than right answers at once would reveal them all in one call.
        if (picks.length > correct.length) return fail(400, 'invalid_request')
        const right = picks.map((x) => correct.includes(x))
        judged.met[item] = [...new Set([...(judged.met[item] ?? []), ...picks.filter((x, i) => right[i])])]
        answer = { item, right, done: correct.every((x) => judged.met[item].includes(x)) }
      } else return fail(404, 'no_such_item')
      const found = (id) => (server.answers[id] ?? []).every((x) => judged.met[id]?.includes(x))
      const stepMet = (id) => (server.checks[id] ? judged.met[id]?.every(Boolean) : found(id))
      judged.done ||= Object.entries(shape.objectives).every(([id, n]) => judged.met[id]?.length === n && judged.met[id].every(Boolean)) && Object.values(shape.journeys).every((steps) => steps.every(stepMet))
      answer.mission_done = judged.done
      // As the service's `record` endpoint: the teacher's Live page shows what was judged.
      const progress = (state.progress[who] ??= {})
      const journey = Object.entries(shape.journeys).find(([, steps]) => steps.includes(item))
      const quiz = Object.entries(shape.quizzes).find(([, qs]) => qs.includes(item))
      if (shape.objectives[item]) progress[`${packId}/${item}`] = { goals: judged.met[item], done: answer.done, judged: true }
      else if (journey) {
        const done = journey[1].every(stepMet)
        progress[`${packId}/${journey[0]}`] = { goals: [...journey[1].filter(stepMet), ...(done ? ['$done'] : [])], done, judged: true }
      } else if (quiz) progress[`${packId}/${quiz[0]}`] = { goals: quiz[1].map(found), done: quiz[1].every(found), judged: true }
      return reply(200, answer)
    }
    if (req.method !== 'POST' || !record.endpoint) return fail(404, 'no_such_endpoint')
    const p = body.params ?? {}
    const rows = (r) => reply(200, { rows: r, row_count: r.length, truncated: false })
    const WRITES = ['record_progress', 'set_place', 'save_work', 'raise_hand', 'lower_hand']
    if (WRITES.includes(record.endpoint)) {
      const now = Date.now()
      const recent = (state.writes.get(token) ?? []).filter((t) => now - t < 60_000)
      if (recent.length >= 20) {
        state.refused.push(record.endpoint)
        return fail(429, 'rate_limited')
      }
      state.writes.set(token, [...recent, now])
    }
    const mine = (table) => (state[table][who] ??= {})
    switch (record.endpoint) {
      case 'me':
        return rows([{ class_name: state.className, display_name: state.roster.find((r) => r.key === who).label }])
      case 'list_assignments':
        return rows(state.assignments)
      case 'get_own_pack': {
        const own = state.ownPacks[p.pack_id]
        return rows(own ? [{ pack_id: p.pack_id, title: own.title, pack: own }] : [])
      }
      case 'get_progress':
        return rows(Object.entries(mine('progress')).filter(([k]) => k.startsWith(`${p.pack_id}/`)).map(([k, v]) => ({ item_id: k.slice(p.pack_id.length + 1), ...v })))
      case 'record_progress': {
        if (typeof p.pack_id !== 'string' || typeof p.item_id !== 'string' || !Array.isArray(p.goals)) return fail(400, 'invalid_params')
        const key = `${p.pack_id}/${p.item_id}`
        const old = mine('progress')[key]
        const ids = p.goals.some((g) => typeof g === 'string')
        const goals = !old ? p.goals : ids ? [...new Set([...old.goals, ...p.goals])] : p.goals.map((g, i) => !!(g || old.goals[i]))
        mine('progress')[key] = { goals, done: !!(p.done || old?.done), attempts: (old?.attempts ?? 0) + 1 }
        return rows([])
      }
      case 'get_place': {
        const pl = mine('place')[p.pack_id]
        return rows(pl ? [pl] : [])
      }
      case 'set_place':
        mine('place')[p.pack_id] = { mission: p.mission, step: p.step }
        return rows([])
      case 'list_work':
        return rows(Object.entries(mine('work')).map(([path, w]) => ({ path, updated_at: w.updated_at, length: w.text.length })))
      case 'get_work': {
        const w = mine('work')[p.path]
        return rows(w ? [{ path: p.path, text: w.text, updated_at: w.updated_at }] : [])
      }
      case 'save_work': {
        if (typeof p.path !== 'string' || p.path.length > 256 || typeof p.text !== 'string' || p.text.length > 65536) return fail(400, 'invalid_params')
        // Another computer's save arriving just before this one, as a test asks.
        if (state.beforeSave?.(who, p.path)) state.beforeSave = null
        // Kept only over the version the save names (`base`), or where there is none yet; else nothing changes.
        const old = mine('work')[p.path]
        if (old && old.updated_at !== (p.base ?? null)) return reply(200, { rows: [], row_count: 0, truncated: false })
        mine('work')[p.path] = { text: p.text, updated_at: state.stamp() }
        return reply(200, { rows: [], row_count: 1, truncated: false })
      }
      case 'get_feedback':
        return rows(state.feedback[who] ?? [])
      case 'raise_hand':
        state.hands.push({ subject: who, assignment_id: p.assignment_id ?? null, item_id: p.item_id ?? null, note: p.note ?? null, cleared: false })
        return rows([])
      case 'lower_hand':
        for (const h of state.hands) if (h.subject === who) h.cleared = true
        return rows([])
      default:
        return fail(404, 'no_such_endpoint')
    }
  })
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  // Port 0: whichever port is free.
  return { base: `http://127.0.0.1:${server.address().port}/client/v1`, state, close: () => new Promise((r) => server.close(r)) }
}
