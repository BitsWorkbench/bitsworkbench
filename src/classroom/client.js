/**
 * The class service's student API over HTTP: a join code opens a class list,
 * a name (and a PIN, when the class asks for one) gives a session token, and
 * the token calls the class's endpoints and reads its packs. Every request
 * goes to the one address the site was built with (config.js), and only once
 * a student asks to join (with a code they type, or the one this computer
 * remembers from their last join).
 *
 * A refusal is a ClassroomError with the service's stable `code`
 * (door_closed, pin_wrong, session_expired, ...); no network is `offline`.
 */

export class ClassroomError extends Error {
  constructor(code, status = 0, message = code) {
    super(message)
    this.code = code
    this.status = status
  }

  /** Whether trying again later may work: the network, the service busy, or too many writes. */
  get passing() {
    return this.code === 'offline' || this.code === 'rate_limited' || this.code === 'statement_timeout' || this.code === 'unavailable' || this.status >= 500
  }
}

export class ClassroomClient {
  /** `base`: the student API's address, ending in client/v1. */
  constructor(base, { fetch: f = (...a) => fetch(...a), beacon = (url, data) => globalThis.navigator?.sendBeacon?.(url, data) ?? false } = {}) {
    this.base = base
    this.fetch = f
    this.beacon = beacon
  }

  /** The class a join code opens: { app, subjects: [{ key, label, pin }] }. */
  async door(code) {
    const body = await this._json('POST', '/door', { body: { code } })
    const subjects = Array.isArray(body) ? body : body?.subjects
    if (!Array.isArray(subjects)) throw new ClassroomError('unavailable')
    return {
      app: body.app ?? null,
      subjects: subjects
        .filter((s) => s && typeof s.key === 'string' && typeof s.label === 'string')
        .map((s) => ({ key: s.key, label: s.label, pin: s.pin === true })),
    }
  }

  /** Sign in as one name on the list: { token, expiresAt, idleMinutes, label }. */
  async session(code, subject, pin = null) {
    const body = await this._json('POST', '/session', { body: { code, subject, ...(pin ? { pin } : {}) } })
    if (typeof body?.token !== 'string') throw new ClassroomError('unavailable')
    return { token: body.token, expiresAt: body.expires_at ?? null, idleMinutes: body.idle_minutes ?? 60, label: body.subject?.label ?? null }
  }

  /** End a session (Leave class). A session already gone is not an error. */
  async end(token) {
    try {
      await this._json('DELETE', '/session', { token })
    } catch (err) {
      if (err.code !== 'session_expired') throw err
    }
  }

  /** One endpoint: its rows. `keepalive` lets a small write outlive the page. */
  async call(token, endpoint, params = {}, { keepalive = false } = {}) {
    const body = await this._json('POST', `/call/${encodeURIComponent(endpoint)}`, { token, body: { params }, keepalive })
    return Array.isArray(body?.rows) ? body.rows : []
  }

  /**
   * One write endpoint: how many rows it changed (a conditional write that
   * did not land changes none), or null if the answer does not say.
   */
  async write(token, endpoint, params = {}, { keepalive = false } = {}) {
    const body = await this._json('POST', `/call/${encodeURIComponent(endpoint)}`, { token, body: { params }, keepalive })
    return Number.isInteger(body?.row_count) ? body.row_count : null
  }

  /** The packs the class holds: [{ pack, title, board, parts }]. */
  async packs(token) {
    const body = await this._json('GET', '/packs', { token })
    return Array.isArray(body?.packs) ? body.packs : []
  }

  /**
   * One part of a pack ('sampler' or 'index'): { text, etag }, or null when
   * `etag` names the copy already held (304).
   */
  part(token, pack, part, etag = null) {
    return this._file(token, `/packs/${encodeURIComponent(pack)}/${encodeURIComponent(part)}`, etag)
  }

  /**
   * One paid mission's file: { text, etag }, or null when `etag` names the
   * copy already held (304). A mission not open to the student yet is
   * refused `not_open`.
   */
  mission(token, pack, mission, etag = null) {
    return this._file(token, `/packs/${encodeURIComponent(pack)}/missions/${encodeURIComponent(mission)}`, etag)
  }

  /**
   * Ask the class to judge one goal item or question of a paid mission.
   * `body`: { item, program, runs, events, printed, picked } for a goal, or
   * { item, answers: [places picked] } for a question. Resolves with the
   * answer: { item, met, done, mission_done } or { item, right, done, mission_done }.
   */
  check(token, pack, mission, body) {
    return this._json('POST', `/packs/${encodeURIComponent(pack)}/missions/${encodeURIComponent(mission)}/check`, { token, body })
  }

  /**
   * Give back the student's seat of a pack's paid missions (seats float: a
   * seat is a student on the pack now). As the page goes away (`beacon`) it
   * goes by sendBeacon, the one request sure to get out then: no
   * Authorization header there, so the token is the whole text/plain body,
   * which needs no preflight. A seat not given back frees itself in minutes.
   */
  async leave(token, pack, { beacon = false } = {}) {
    const path = `/packs/${encodeURIComponent(pack)}/leave`
    if (beacon && this.beacon(`${this.base}${path}`, new Blob([token], { type: 'text/plain' }))) return
    await this._json('POST', path, { token, keepalive: beacon })
  }

  async _file(token, path, etag) {
    const res = await this._send('GET', path, { token, headers: etag ? { 'If-None-Match': etag } : {} })
    if (res.status === 304) return null
    if (!res.ok) throw await refusal(res)
    return { text: await res.text(), etag: res.headers.get('ETag') }
  }

  async _json(method, path, opts) {
    const res = await this._send(method, path, opts)
    if (!res.ok) throw await refusal(res)
    try {
      return await res.json()
    } catch {
      throw new ClassroomError('unavailable', res.status)
    }
  }

  async _send(method, path, { token = null, body, headers = {}, keepalive = false } = {}) {
    const init = {
      method,
      headers: { ...headers, ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      // No cookies and no referrer: the token is the only thing that says who this is.
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      keepalive,
    }
    try {
      return await this.fetch(`${this.base}${path}`, init)
    } catch {
      throw new ClassroomError('offline')
    }
  }
}

async function refusal(res) {
  let code = null
  try {
    code = (await res.json())?.code
  } catch {
    // not the service's JSON: a proxy or a captive portal
  }
  if (typeof code !== 'string' || !/^[a-z_]{1,40}$/.test(code)) code = res.status === 404 ? 'not_found' : 'unavailable'
  return new ClassroomError(code, res.status)
}
