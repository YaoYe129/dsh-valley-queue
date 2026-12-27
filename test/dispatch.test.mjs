import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rmdir, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { apply } from '../index.js'

const time = hhmm => Date.parse('2026-12-28T' + hhmm + ':00Z')
const iso = n => new Date(n).toISOString()
const defaults = { dispatchMode: 'limited', maxConcurrency: 3 }
const serial = { dispatchMode: 'serial', maxConcurrency: 3 }
const staggered = { dispatchMode: 'staggered', maxConcurrency: 3 }

// An independent Host clock fires *all* active due entries in one sweep.
// Ending a schedule and finishing the corresponding Agent are separate events.
async function fixture(t, settings = {}, options = {}) {
  const clock = Date.now
  let now = time('07:00')
  Date.now = () => now
  const rows = options.rows ?? []
  const sessions = new Map()
  const events = new Map()
  const disposers = []
  const tools = new Map()
  const edits = []
  const delivered = []
  const entry = { config: { windowsSource: 'config', timeZone: 'UTC', repairOnStart: false,
    windows: [{ start: '00:00', end: '00:00' }], ...settings } }
  let handler, refused
  let counter = rows.length
  const changed = () => { for (const fn of events.get('schedule/changed') ?? []) fn() }
  const services = {
    webServer: { register(route) { handler = route.handler } },
    workspaceRegistry: { archivedSessionIds: [] },
    sessionController: {
      async list() { return { sessions: [...sessions.values()] } },
      async prompt({ sessionId }) {
        sessions.get(sessionId).running = true
        return { accepted: true }
      },
    },
    ...(options.dir ? { profileContext: { dir: options.dir } } : {}),
    ...(options.noEditor ? {} : { configEditor: {
      async edit(target, fn) {
        assert.equal(target, entry)
        const next = fn({ ...entry.config })
        if (options.failSave) throw new Error('write failure')
        entry.config = next
        for (const update of events.get('internal/update') ?? []) update(next, () => assert.fail('unexpected reload'))
      },
    } }),
  }
  const find = id => rows.find(task => task.id === id)
  const ctx = {
    fiber: { entry }, get: key => services[key],
    tools: { register(tool) { tools.set(tool.name, tool) } },
    inject(_keys, cb) { cb(this) },
    effect(start) { const stop = start(); if (typeof stop === 'function') disposers.push(stop) },
    on(event, fn) { if (!events.has(event)) events.set(event, []); events.get(event).push(fn) },
    schedule: {
      ...(options.legacy ? {} : { deliveryLimits() { return {} } }),
      async list() { return { items: structuredClone(rows), total: rows.length } },
      async view({ id }) { return structuredClone(find(id)) ?? { id, code: 'schedule_not_found' } },
      async history({ id }) { return { id, records: [], earlierRecordsUnavailable: false, earlierRecordsPruned: false } },
      async create({ timing, title, prompt, target }) {
        const id = 'q' + ++counter
        assert.ok(Date.parse(timing.at) > now)
        const task = { id, title, prompt, kind: 'at', scheduledAt: timing.at, updatedAt: iso(now),
          status: 'active', createdAt: iso(now), target: target.kind === 'new_once'
            ? { ...target, sessionId: 'reserved-' + id } : target }
        rows.push(task)
        changed()
        return structuredClone(task)
      },
      async edit({ id, action, expectedUpdatedAt, patch }) {
        const row = find(id)
        if (!row || row.updatedAt !== expectedUpdatedAt || id === refused) return { id, code: 'schedule_conflict' }
        edits.push({ id, action, patch })
        if (action === 'delete') {
          rows.splice(rows.indexOf(row), 1)
          changed()
          return { id, deleted: true }
        }
        if (patch.timing) row.scheduledAt = patch.timing.at
        if (patch.title) row.title = patch.title
        if (patch.prompt) row.prompt = patch.prompt
        if (patch.target) row.target = patch.target
        if (patch.active != null) row.status = patch.active ? 'active' : 'paused'
        if (patch.active) assert.ok(Date.parse(row.scheduledAt) > now)
        row.updatedAt = iso(Math.max(now, Date.parse(row.updatedAt) + 1))
        changed()
        return structuredClone(row)
      },
    },
  }
  const stop = async () => {
    while (disposers.length) await disposers.pop()()
    events.clear()
  }
  t.after(async () => { await stop(); Date.now = clock })
  apply(ctx, entry.config)
  const settle = async () => { changed(); await delay(85) }
  await delay(5)
  const call = (name, body) => tools.get('valley_' + name).execute(body)
  const post = (path, body) => new Promise(resolve => {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
      method: 'POST', url: '/api/valley-queue/' + path, headers: {}, socket: { remoteAddress: '127.0.0.1' },
    })
    handler(req, { writeHead() {}, end(data) { resolve(JSON.parse(data)) } })
  })
  return {
    rows, sessions, delivered, edits, entry, services, call, post, settle, stop, find,
    now: () => now,
    refuse(id) { refused = id },
    active: () => rows.filter(r => r.status === 'active').map(r => r.id),
    queue: () => call('queue', { active: false }),
    async add(n) {
      const result = await call('enqueue', { tasks: Array.from({ length: n }, (_, i) => ({ prompt: 'private ' + i })) })
      assert.equal(result.scheduledCount, n, result.message ?? result.code)
      return result
    },
    set(value, expected = defaults) {
      return post('dispatch', { ...value, expectedDispatchMode: expected.dispatchMode, expectedMaxConcurrency: expected.maxConcurrency })
    },
    async tick(when) {
      now = typeof when === 'number' ? when : time(when)
      for (const task of rows) {
        if (task.status !== 'active' || Date.parse(task.scheduledAt) > now) continue
        const id = task.target.sessionId ?? 'session-' + task.id
        sessions.set(id, { sessionId: id, running: true, blank: false })
        if (task.target.kind !== 'new') {
          task.target = { kind: 'session', sessionId: id }
          task.executionActive = true
        }
        task.lastDelivery = { targetSessionId: id, deliveredAt: iso(now) }
        task.updatedAt = iso(now)
        task.status = 'ended'
        delivered.push(task.id)
      }
      await settle()
    },
    async finish(id) {
      const row = find(id)
      delete row.executionActive
      sessions.get(row.lastDelivery.targetSessionId).running = false
      await settle()
    },
  }
}

test('limited is the default, survives simultaneous due times and replaces only finished executions', async t => {
  const h = await fixture(t)
  await h.add(6)
  assert.deepEqual(h.active(), ['q1', 'q2', 'q3'])
  const list = await h.queue()
  assert.deepEqual(list.dispatch, { ...defaults, held: 3, running: 0, persistent: true })
  assert.equal(list.activeCount, 6)
  assert.ok(list.items.every(item => item.status === 'active' && !item.sessionId))
  assert.deepEqual(list.items.filter(item => item.dispatchHeld).map(item => item.id), ['q4', 'q5', 'q6'])
  assert.equal(h.find('q1').target.kind, 'new_once')
  await h.tick('08:00')
  assert.deepEqual(h.delivered, ['q1', 'q2', 'q3'])
  assert.deepEqual(h.active(), [])
  assert.equal((await h.queue()).dispatch.running, 3)
  await h.finish('q2')
  assert.deepEqual(h.active(), ['q4'])
  await h.tick(Date.parse(h.find('q4').scheduledAt))
  assert.deepEqual(h.delivered, ['q1', 'q2', 'q3', 'q4'])
  await h.finish('q1')
  assert.deepEqual(h.active(), ['q5'])
  assert.equal(new Set(h.delivered).size, h.delivered.length)
})

test('serial keeps the next appointment and skips the peak after a long turn', async t => {
  const h = await fixture(t, { ...serial, windows: [{ start: '06:00', end: '08:00' }, { start: '12:00', end: '14:00' }] })
  await h.add(3)
  assert.deepEqual(h.active(), ['q1'])
  await h.tick('07:01')
  assert.deepEqual(h.active(), [])
  await h.finish('q1')
  assert.deepEqual(h.active(), ['q2'])
  assert.equal(h.find('q2').scheduledAt, iso(time('07:06')))
  await h.tick('07:06')
  await h.tick('07:55')
  assert.deepEqual(h.delivered, ['q1', 'q2'])
  await h.finish('q2')
  assert.deepEqual(h.active(), ['q3'])
  assert.equal(h.find('q3').scheduledAt, iso(time('12:00')))
  await h.tick('12:00')
  assert.deepEqual(h.delivered, ['q1', 'q2', 'q3'])
})

test('staggered preserves ordinary delivery, live limit changes never interrupt or recreate a task', async t => {
  const h = await fixture(t, staggered)
  await h.add(5)
  assert.equal(h.active().length, 5)
  assert.deepEqual(h.rows.map(r => r.scheduledAt.slice(11, 16)), ['07:01', '07:06', '07:11', '07:16', '07:21'])
  assert.ok(h.rows.every(r => r.target.kind === 'new'))
  await h.tick('07:07')
  const low = { dispatchMode: 'limited', maxConcurrency: 1 }
  assert.equal((await h.set(low, staggered)).ok, true)
  assert.deepEqual(h.active(), [])
  assert.equal((await h.queue()).dispatch.running, 2)
  assert.equal(h.edits.some(e => ['q1', 'q2'].includes(e.id)), false)
  await h.finish('q1')
  assert.deepEqual(h.active(), [])
  const higher = { dispatchMode: 'limited', maxConcurrency: 2 }
  assert.equal((await h.set(higher, low)).ok, true)
  assert.deepEqual(h.active(), ['q3'])
  assert.equal((await h.set(staggered, higher)).ok, true)
  assert.deepEqual(h.active(), ['q3', 'q4', 'q5'])
  assert.equal(h.rows.length, 5)
  assert.equal(h.entry.config.dispatchMode, 'staggered')
})

test('manual pauses, edits, resume and delete keep their meaning for dispatcher-held tasks', async t => {
  const h = await fixture(t, { ...serial, maxQueued: 3 })
  await h.add(3)
  assert.equal((await h.call('enqueue', { tasks: [{ prompt: 'excess' }] })).code, 'queue_full')
  const edited = await h.call('retask', { id: 'q3', expectedUpdatedAt: h.find('q3').updatedAt, prompt: 'edited content' })
  assert.equal(edited.changed, true)
  assert.equal(h.find('q3').prompt, 'edited content')
  assert.equal((await h.queue()).dispatch.held, 2)
  assert.deepEqual((await h.call('pause', { ids: ['q2'] })).changed, ['q2'])
  assert.equal((await h.queue()).dispatch.held, 1)
  assert.deepEqual((await h.call('pause', { ids: ['q1'] })).changed, ['q1'])
  assert.deepEqual(h.active(), ['q3'])
  assert.deepEqual((await h.call('resume', { ids: ['q2'] })).changed, ['q2'])
  assert.deepEqual(h.active(), ['q2'])
  assert.deepEqual((await h.call('cancel', { ids: ['q3'] })).deleted, ['q3'])
  assert.equal((await h.queue()).dispatch.held, 0)
  await h.set(staggered, serial)
  assert.deepEqual(h.active(), ['q2'])
  assert.equal(h.find('q1').status, 'paused')
})

test('settings reject fractions, unsafe integers, unknown modes and stale editors without partial updates', async t => {
  const h = await fixture(t, { staggerSeconds: 100, defaultPermission: 'read-only' })
  for (const maxConcurrency of [0, -1, 1.5, 1e30, '3', null]) {
    assert.equal((await h.set({ ...serial, maxConcurrency })).result.code, 'invalid_input')
  }
  assert.equal((await h.set({ ...serial, dispatchMode: 'parallel' })).result.code, 'invalid_input')
  const larger = { dispatchMode: 'limited', maxConcurrency: 8 }
  const replies = await Promise.all([h.set(larger), h.set(staggered)])
  assert.deepEqual(replies[0], { ok: true, result: { ...larger, persistent: true } })
  assert.equal(replies[1].result.code, 'dispatch_changed')
  assert.equal(h.entry.config.defaultPermission, 'read-only')
  assert.equal(h.entry.config.staggerSeconds, 100)
  assert.equal((await h.call('window', {})).policy.maxConcurrency, 8)
  assert.equal((await h.queue()).dispatch.dispatchMode, 'limited')
  const other = await fixture(t, {}, { failSave: true })
  assert.equal((await other.set(serial)).result.code, 'dispatch_save_failed')
  assert.equal((await other.queue()).dispatch.dispatchMode, 'limited')
})

test('a restart retains the configured limit and only reclaims unmodified dispatch holds', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'valley-dispatch-'))
  try {
    const first = await fixture(t, {}, { dir, noEditor: true })
    const choice = { dispatchMode: 'limited', maxConcurrency: 1 }
    assert.equal((await first.set(choice)).result.persistent, true)
    await first.add(4)
    await first.call('pause', { ids: ['q4'] })
    await first.stop()
    const files = await readdir(dir)
    const holds = files.find(file => file.endsWith('.holds.json'))
    const contents = await readFile(join(dir, holds), 'utf8')
    assert.doesNotMatch(contents, /private|prompt|session|title|target/i)
    assert.deepEqual(JSON.parse(contents).markers.map(marker => marker.id), ['q2', 'q3'])
    first.find('q3').updatedAt = iso(time('07:00') + 500)
    const second = await fixture(t, {}, { rows: first.rows, dir, noEditor: true })
    await second.settle()
    assert.equal((await second.queue()).dispatch.maxConcurrency, 1)
    assert.equal((await second.queue()).dispatch.held, 1)
    assert.deepEqual(second.active(), ['q1'])
    await second.set(staggered, choice)
    assert.deepEqual(second.active(), ['q1', 'q2'])
    assert.equal(second.find('q3').status, 'paused')
    assert.equal(second.find('q4').status, 'paused')
    await second.stop()
  } finally {
    for (const name of await readdir(dir)) await unlink(join(dir, name))
    await rmdir(dir)
  }
})

test('delivery to a fresh session on older Hosts occupies a slot through approval and temporary read failures', async t => {
  const h = await fixture(t, serial, { legacy: true })
  await h.add(2)
  await h.tick('07:01')
  const first = h.sessions.get('session-q1')
  first.running = false
  first.pendingInput = ['approval']
  await h.tick('07:15')
  assert.deepEqual(h.active(), [])
  const list = h.services.sessionController.list
  h.services.sessionController.list = async () => { throw new Error('offline') }
  await h.settle()
  assert.deepEqual(h.active(), [])
  assert.equal((await h.queue()).dispatch.warning, true)
  first.pendingInput = []
  h.services.sessionController.list = list
  await h.settle()
  assert.deepEqual(h.active(), ['q2'])
  assert.ok(Date.parse(h.find('q2').scheduledAt) > time('07:15'))
})

test('a conflicting Host edit is never treated as a successful handoff or as permission to resume', async t => {
  const h = await fixture(t, serial)
  await h.add(2)
  h.refuse('q2')
  await h.tick('07:01')
  await h.finish('q1')
  assert.deepEqual(h.active(), [])
  assert.equal((await h.queue()).dispatch.warning, true)
  h.find('q2').updatedAt = iso(time('07:02'))
  h.refuse(null)
  await h.settle()
  assert.equal((await h.queue()).dispatch.held, 0)
  assert.equal(h.find('q2').status, 'paused')
})

test('concurrent writes share one limit, preserve reservations and exclude other plugins', async t => {
  const h = await fixture(t, { maxConcurrency: 2 })
  await Promise.all([h.add(2), h.add(3)])
  const other = { ...h.find('q5'), id: 'other', title: 'another plugin', status: 'active' }
  h.rows.push(other)
  await h.settle()
  assert.deepEqual(h.active(), ['q1', 'q2', 'other'])
  const list = await h.queue()
  assert.equal(list.dispatch.held, 3)
  assert.equal(list.summary.active, 5)
  assert.equal(new Set(list.items.map(r => r.scheduledAt)).size, 5)
  assert.equal(list.nextSlot.atLocal.slice(11, 16), '07:26')
  await h.call('cancel', { all: true })
  assert.deepEqual(h.rows, [other])
})

test('manual early start and immediate follow-up cannot open an extra execution while the queue is full', async t => {
  const h = await fixture(t, serial)
  await h.add(3)
  await h.tick('07:01')
  await h.finish('q1')
  await h.tick('07:06')
  const source = h.find('q1').lastDelivery
  const early = await h.post('reschedule', {
    action: 'preview_advance', id: 'q3', expectedUpdatedAt: h.find('q3').updatedAt,
  })
  assert.equal(early.result.code, 'dispatch_full')
  const followup = { mode: 'now', id: 'q1', sessionId: source.targetSessionId, deliveredAt: source.deliveredAt,
    requestId: 'valley-followup-0001', prompt: 'follow up' }
  const refused = await h.post('followup', followup)
  assert.equal(refused.result.code, 'dispatch_full')
  const scheduled = await h.post('followup', { ...followup, mode: 'valley', requestId: 'valley-followup-0002' })
  assert.equal(scheduled.ok, true)
  assert.equal(h.find(scheduled.result.id).status, 'paused')
  await h.finish('q2')
  const sent = await h.post('followup', followup)
  assert.equal(sent.ok, true)
  assert.deepEqual(h.active(), [])
  assert.equal((await h.queue()).dispatch.running, 1)
  h.sessions.get(source.targetSessionId).running = false
  await h.settle()
  assert.deepEqual(h.active(), ['q3'])
})

test('deleting a delivery does not free a slot until the Agent actually finishes', async t => {
  const h = await fixture(t, serial)
  await h.add(2)
  await h.tick('07:01')
  const session = h.sessions.get(h.find('q1').lastDelivery.targetSessionId)
  assert.deepEqual((await h.call('cancel', { ids: ['q1'] })).deleted, ['q1'])
  await h.tick('07:15')
  assert.deepEqual(h.active(), [])
  assert.equal((await h.queue()).dispatch.running, 1)
  session.running = false
  await h.settle()
  assert.deepEqual(h.active(), ['q2'])
  assert.equal((await h.queue()).dispatch.running, 0)
})

test('a confirmed early start outside the window moves a held task ahead without extra concurrency', async t => {
  const h = await fixture(t, { ...serial, windows: [{ start: '12:00', end: '14:00' }] })
  await h.add(3)
  const base = { id: 'q3', expectedUpdatedAt: h.find('q3').updatedAt }
  const preview = await h.post('reschedule', { ...base, action: 'preview_advance' })
  assert.equal(preview.ok, true, preview.result.code)
  const start = await h.post('reschedule', {
    ...base, action: 'advance', quote: preview.result.quote, confirmedPrice: true,
  })
  assert.equal(start.ok, true, start.result.code)
  assert.equal(h.find('q3').scheduledAt, iso(time('07:00') + 10_000))
  assert.deepEqual(h.active(), ['q3'])
  await h.tick('07:01')
  assert.deepEqual(h.delivered, ['q3'])
  await h.finish('q3')
  assert.deepEqual(h.active(), ['q1'])
  assert.equal(h.find('q1').scheduledAt, iso(time('12:00')))
})

test('one conflicting pause does not prevent the other holds, and the list keeps appointment order', async t => {
  const h = await fixture(t, staggered)
  await h.add(5)
  h.refuse('q2')
  await h.set(serial, staggered)
  assert.deepEqual(h.active(), ['q1', 'q2'])
  assert.equal((await h.queue()).dispatch.warning, true)
  h.refuse(null)
  await h.settle()
  h.rows.reverse()
  assert.deepEqual(h.active(), ['q1'])
  const queue = await h.queue()
  assert.equal(queue.dispatch.warning, undefined)
  assert.deepEqual(queue.items.map(task => task.id), ['q1', 'q2', 'q3', 'q4', 'q5'])
})
