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
 */
import { createServer } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'

export const CODE = 'K7QM-2XRP'

export function classData() {
  return {
    className: 'Room 12',
    roster: [
      { key: 's-ana', label: 'Ana R.', pin: null },
      { key: 's-ben', label: 'Ben T.', pin: '4321' },
    ],
    assignments: [
      { id: 'a-1', source: 'own', pack_id: 'T1CLS', mission_id: 'T1CLS_B', title: 'Lights, our way', due_at: '2030-01-15T15:00:00Z' },
      { id: 'a-2', source: 'firia', pack_id: 'TESTF', mission_id: null, title: 'A Firia pack', due_at: null },
    ],
    ownPacks: { T1CLS: pack('T1CLS', 'Our pack', ['T1CLS_A', 'T1CLS_B']) },
    firiaPacks: { TESTF: { sampler: JSON.stringify(pack('TESTF', 'Firia sampler', ['TESTF_A'])), rest: JSON.stringify(rest('TESTF', 'TESTF_A', ['TESTF_B'])) } },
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

export function rest(id, continues, missions) {
  return { format: 1, id, continues, missions: missions.map((m) => ({ id: m, title: `Mission ${m}`, brief: 'More', flow: [objective(`${m}_1`)] })) }
}

function objective(id) {
  return {
    type: 'objective', id, title: `Objective ${id}`, instructions: 'Light the **LEDs**.', code: 'from botcore import *\n',
    goals: [{ md: 'All on', check: { has: 'leds.user(0b11111111)' } }, { md: 'Print', check: { has: 'print("hi")' } }],
  }
}

const json = (v) => JSON.stringify(v)
const sha = (text) => createHash('sha256').update(text).digest('hex')

export async function startClassroom({ port = 4191, data = classData() } = {}) {
  const state = { ...data, requests: [], sessions: new Map(), writes: new Map(), refused: [], packReads: [] }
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
      return reply(200, { packs: Object.keys(state.firiaPacks).map((p) => ({ pack: p, title: p, board: 'codebot', release: 1, unlocked: true, parts: ['sampler', 'rest'] })) })
    }
    const part = path.match(/^\/packs\/([^/]+)\/(sampler|rest)$/)
    if (req.method === 'GET' && part) {
      const text = state.firiaPacks[part[1]]?.[part[2]]
      if (!text) return fail(404, 'no_such_pack')
      const tag = `"${sha(text)}"`
      const held = (req.headers['if-none-match'] || '').split(',').map((s) => s.trim())
      state.packReads.push({ pack: part[1], part: part[2], status: held.includes(tag) ? 304 : 200 })
      if (held.includes(tag)) return reply(304, undefined, { ETag: tag, 'X-Pack-Release': '1' })
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json', ETag: tag, 'X-Pack-Release': '1', 'Cache-Control': 'private, no-cache' })
      return res.end(text)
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
  return { base: `http://127.0.0.1:${port}/client/v1`, state, close: () => new Promise((r) => server.close(r)) }
}
