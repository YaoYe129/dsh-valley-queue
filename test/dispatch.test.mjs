import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { apply } from '../index.js'

const time = hhmm => Date.parse('2026-12-28T' + hhmm + ':00Z')
const iso = n => new Date(n).toISOString()
const systemNow = Date.now
const defaults = { dispatchMode: 'limited', maxConcurrency: 3 }
const serial = { dispatchMode: 'serial', maxConcurrency: 3 }
const staggered = { dispatchMode: 'staggered', maxConcurrency: 3 }

// An independent Host clock fires *all* active due entries in one sweep.
// Ending a schedule and finishing the corresponding Agent are separate events.
async function fixture(t, settings = {}, options = {}) {
  let now = time(options.start ?? '07:00')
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
  function updateConfig(next) {
    entry.config = next
    for (const update of events.get('internal/update') ?? []) update(next, () => assert.fail('unexpected reload'))
  }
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
        updateConfig(next)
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
        if (id === options.failCreate) throw new Error('Host refused this creation')
        assert.ok(Date.parse(timing.at) > now)
        const task = { id, title, prompt, kind: 'at', scheduledAt: timing.at, updatedAt: iso(now),
          status: 'active', createdAt: iso(now), target: target.kind === 'new_once'
            ? { ...target, sessionId: 'reserved-' + id } : target }
        rows.push(task)
        if (!options.silentCreate) changed()
        const result = options.liveCreate ? task : structuredClone(task)
        options.afterCreate?.(task)
        return result
      },
      async edit({ id, action, expectedUpdatedAt, patch }) {
        const row = find(id)
        if (!row || row.updatedAt !== expectedUpdatedAt || id === refused) return { id, code: 'schedule_conflict' }
        if (options.beforeEdit) await options.beforeEdit(id, patch)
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
  t.after(async () => {
    try { await stop() } finally { Date.now = systemNow }
  })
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
    async configure(value) {
      updateConfig({ ...entry.config, ...value })
      await delay(85)
    },
    now: () => now,
    elapse(ms) { now += ms },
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
    async tick(when, { reconcile = true } = {}) {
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
      if (reconcile) await settle()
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

test('a task just ahead of its original start cannot overtake an overdue predecessor', async t => {
  const h = await fixture(t, { ...serial, minLeadSeconds: 1, staggerSeconds: 1 })
  await h.add(4)
  await h.tick(h.now() + 2500)
  assert.deepEqual(h.delivered, ['q1'])
  await h.finish('q1')
  const starts = h.rows.slice(1).map(task => Date.parse(task.scheduledAt))
  assert.deepEqual(starts, [2000, 3000, 4000].map(offset => h.now() + offset))
  assert.deepEqual(h.active(), ['q2'])
  for (const id of ['q2', 'q3', 'q4']) {
    await h.tick(Date.parse(h.find(id).scheduledAt))
    assert.equal(h.delivered.at(-1), id)
    await h.finish(id)
  }
  assert.deepEqual(h.delivered, ['q1', 'q2', 'q3', 'q4'])
})

test('an overdue serial queue fills available five-minute slots before rolling into the next window', async t => {
  const h = await fixture(t, {
    ...serial, minWindowRemainingSeconds: 60,
    windows: [{ start: '07:00', end: '07:25' }, { start: '10:00', end: '11:00' }],
  })
  await h.add(5)
  await h.tick('07:13')
  await h.finish('q1')
  const expected = [time('07:13') + 2000, time('07:18') + 2000, time('07:23') + 2000, time('10:00')]
  assert.deepEqual(h.rows.slice(1).map(task => Date.parse(task.scheduledAt)), expected)
  for (const at of expected) {
    await h.tick(at)
    await h.finish(h.delivered.at(-1))
  }
  assert.deepEqual(h.delivered, ['q1', 'q2', 'q3', 'q4', 'q5'])
})

test('edit attachments after a manual pause, then resume once without changing the workspace or losing the queue order', async t => {
  const h = await fixture(t, serial)
  const heading = '任务附件（执行时先读取以下文件。若无法读取，请说明路径和原因，不要猜测文件内容。）'
  const original = ['Read the report', '', heading, '@"/work/旧 计划.md"'].join('\r\n')
  const revised = ['Review both files', '', heading, '@"/work/新 计划.md"', '@"/work/notes.txt"'].join('\r\n')
  const added = await h.post('enqueue', {
    tasks: [{ prompt: 'first' }, { prompt: original, title: 'Review' }], cwd: '/work', requestId: 'files-in-order-01',
  })
  assert.equal(added.result.scheduledCount, 2)
  const get = async () => (await h.call('queue', { active: false, detail: true })).items.find(row => row.id === 'q2')
  assert.equal((await get()).dispatchHeld, true)
  assert.deepEqual((await h.post('pause', { ids: ['q2'] })).result.changed, ['q2'])
  const paused = await get()
  assert.equal(paused.status, 'paused')
  assert.equal(paused.prompt, original)
  await h.tick('07:07')
  assert.deepEqual(h.delivered, ['q1'])
  assert.equal((await get()).verifyBeforeResume, false)
  const edit = await h.post('retask', { id: 'q2', expectedUpdatedAt: paused.updatedAt, prompt: revised })
  assert.equal(edit.ok, true)
  const saved = await get()
  assert.equal(saved.status, 'paused')
  assert.equal(saved.scheduledAt, paused.scheduledAt)
  assert.equal(saved.prompt, revised)
  assert.equal(saved.cwd, '/work')
  assert.equal(saved.verifyBeforeResume, false)
  assert.equal(saved.canRequeue, false)
  const resumed = await h.post('resume', { ids: ['q2'] })
  assert.deepEqual(resumed.result.changed, ['q2'])
  assert.equal((await get()).dispatchHeld, true)
  await h.finish('q1')
  await h.tick('07:15')
  assert.deepEqual(h.delivered, ['q1', 'q2'])
  assert.equal(h.find('q2').prompt, revised)
})

test('manually pausing an overdue dispatch hold keeps it resumable only until an external edit', async t => {
  const h = await fixture(t, serial)
  await h.add(2)
  await h.tick('07:10')
  const second = async () => (await h.queue()).items.find(row => row.id === 'q2')
  assert.equal((await second()).dispatchHeld, true)
  assert.deepEqual((await h.call('pause', { ids: ['q2'] })).changed, ['q2'])
  assert.equal((await second()).verifyBeforeResume, false)
  await h.finish('q1')
  assert.equal((await second()).status, 'paused')
  const current = h.find('q2')
  current.updatedAt = iso(Date.parse(current.updatedAt) + 10)
  assert.equal((await second()).verifyBeforeResume, true)
  assert.equal((await h.call('resume', { ids: ['q2'] })).code, 'verify_delivery')
  assert.deepEqual(h.delivered, ['q1'])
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

function profileTest(name, run) {
  test(name, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'valley-dispatch-'))
    try {
      await run(t, dir)
    } finally {
      // Run after the fixtures' shutdown hooks, including on an assertion
      // failure. A live dispatcher can still be renaming or removing files.
      t.after(async () => {
        for (const file of await readdir(dir)) await unlink(join(dir, file))
        await rmdir(dir)
      })
    }
  })
}

profileTest('a restart retains the configured limit and only reclaims unmodified dispatch holds', async (t, dir) => {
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
})

async function heldProfile(t, dir, count = 2) {
  const first = await fixture(t, serial, { dir })
  await first.add(count)
  if (count > 2) await first.call('pause', { ids: ['q' + count] })
  await first.stop()
  const path = join(dir, (await readdir(dir)).find(file => file.endsWith('.holds.json')))
  return { rows: first.rows, path, original: await readFile(path, 'utf8') }
}

profileTest('invalid dispatch records keep warning across scans and a valid empty file grants no holds', async (t, dir) => {
  const { rows, path, original } = await heldProfile(t, dir)
  const [marker] = JSON.parse(original).markers
  await writeFile(path, '{')
  const h = await fixture(t, serial, { dir, rows })
  for (const raw of ['{', '{"version":2,"markers":[]}', '{"version":1,"markers":{}}',
    JSON.stringify({ version: 1, markers: [marker, marker] }),
    JSON.stringify({ version: 1, markers: [marker, {}] })]) {
    await writeFile(path, raw)
    await h.settle()
    const { dispatch } = await h.queue()
    assert.equal(dispatch.warning, true)
    assert.equal(dispatch.held, 0)
    assert.equal(h.find('q2').status, 'paused')
    assert.equal(await readFile(path, 'utf8'), raw)
  }
  await writeFile(path, '{"version":1,"markers":[]}')
  await h.settle()
  assert.equal((await h.queue()).dispatch.warning, undefined)
  await h.set(staggered, serial)
  assert.deepEqual(h.active(), ['q1'])
  await h.stop()
})

profileTest('new holds survive a restart during corruption and merge only with unchanged pauses after repair', async (t, dir) => {
  const { rows, path, original } = await heldProfile(t, dir, 7)
  const broken = '{"version":1,"markers":['
  await writeFile(path, broken)
  const h = await fixture(t, serial, { dir, rows })
  await h.add(2)
  assert.equal(await readFile(path, 'utf8'), broken)
  assert.equal((await h.queue()).dispatch.warning, true)
  assert.equal((await h.queue()).dispatch.held, 2)
  await h.stop()
  const next = await fixture(t, serial, { dir, rows })
  await next.settle()
  assert.equal((await next.queue()).dispatch.held, 2)
  assert.equal((await next.queue()).dispatch.warning, true)
  next.find('q3').updatedAt = iso(time('07:00') + 500)
  next.find('q4').scheduledAt = iso(time('09:00'))
  next.find('q5').lastDelivery = {}
  rows.splice(rows.indexOf(next.find('q6')), 1)
  await next.call('pause', { ids: ['q9'] })
  assert.equal(await readFile(path, 'utf8'), broken)
  const pendingPath = path.replace(/\.holds\.json$/, '.pending.holds.json')
  assert.deepEqual(JSON.parse(await readFile(pendingPath, 'utf8')).markers.map(row => row.id), ['q8'])
  await writeFile(path, original)
  await next.settle()
  // The in-memory queue can reflect the repair before both file operations
  // finish. Wait for the merge receipt using real time, not the fake clock.
  const deadline = systemNow() + 5000
  while ((await readdir(dir)).some(file => join(dir, file) === pendingPath)) {
    assert.ok(systemNow() < deadline, 'the repaired holds must absorb the pending file')
    await delay(10)
  }
  const queue = await next.queue()
  assert.equal(queue.dispatch.warning, undefined)
  assert.deepEqual(queue.items.filter(row => row.dispatchHeld).map(row => row.id), ['q2', 'q8'])
  const saved = await readFile(path, 'utf8')
  assert.doesNotMatch(saved, /private|prompt|session|title|target/i)
  assert.deepEqual(JSON.parse(saved).markers.map(row => row.id).sort(), ['q2', 'q8'])
  assert.equal((await readdir(dir)).filter(file => file.endsWith('.holds.json')).length, 1)
  await next.set(staggered, serial)
  assert.deepEqual(next.active(), ['q1', 'q2', 'q8'])
  await next.stop()
})

profileTest('an unreadable old prefix retries independently of new dispatch holds', async (t, dir) => {
  const { rows, path, original } = await heldProfile(t, dir)
  await unlink(path)
  await mkdir(path)
  let h
  try {
    h = await fixture(t, { ...serial, titlePrefix: '[new]', titlePrefixHistory: ['【谷价】'] }, { dir, rows })
    await h.add(1)
    await h.settle()
    assert.equal((await h.queue()).dispatch.warning, true)
    assert.equal((await h.queue()).dispatch.held, 1)
    assert.deepEqual(h.active(), ['q1'])
  } finally {
    await rmdir(path)
  }
  await writeFile(path, original)
  await h.settle()
  assert.equal((await h.queue()).dispatch.warning, undefined)
  assert.equal((await h.queue()).dispatch.held, 2)
  await h.set(staggered, serial)
  assert.deepEqual(h.active(), ['q1', 'q2', 'q3'])
  assert.equal(await readFile(path, 'utf8'), original)
  await h.stop()
})

profileTest('corruption during a Host edit blocks both replacement and removal of the original holds file', async (t, dir) => {
  const options = { dir }
  const h = await fixture(t, serial, options)
  await h.add(2)
  const path = join(dir, (await readdir(dir)).find(file => file.endsWith('.holds.json')))
  options.beforeEdit = async id => {
    if (id === 'q3') await writeFile(path, '{')
  }
  await h.add(1)
  options.beforeEdit = undefined
  await h.settle()
  assert.equal(await readFile(path, 'utf8'), '{')
  assert.equal((await h.queue()).dispatch.warning, true)
  await h.set(staggered, serial)
  assert.equal(await readFile(path, 'utf8'), '{')
  assert.equal((await h.queue()).dispatch.warning, true)
  await h.stop()
})

profileTest('a same-window restart preserves the order of missed parked tasks and their waiting followers', async (t, dir) => {
  const config = { dispatchMode: 'limited', maxConcurrency: 2, repairOnStart: true }
  const first = await fixture(t, config, { dir, noEditor: true })
  await first.add(6)
  await first.call('pause', { ids: ['q6'] })
  await first.stop()
  const second = await fixture(t, config, { dir, noEditor: true, rows: first.rows, start: '07:30' })
  await second.settle()
  assert.deepEqual(second.active(), ['q1', 'q2'])
  const times = second.rows.slice(0, 5).map(task => Date.parse(task.scheduledAt))
  assert.ok(times[0] >= time('07:31'))
  assert.ok(times.slice(1).every((at, i) => at - times[i] >= 300_000))
  await second.tick(times[1])
  assert.deepEqual(second.delivered, ['q1', 'q2'])
  await second.finish('q1')
  assert.deepEqual(second.active(), ['q3'])
  assert.equal(second.find('q6').status, 'paused')
  await second.stop()
})

profileTest('a restart during execution keeps the running slot and never replays a delivery', async (t, dir) => {
  const first = await fixture(t, serial, { dir, noEditor: true })
  await first.add(3)
  await first.tick('07:01', { reconcile: false })
  const snapshot = structuredClone(first.rows)
  const sessionId = first.find('q1').lastDelivery.targetSessionId
  await first.stop()
  const second = await fixture(t, { ...serial, repairOnStart: true }, {
    dir, noEditor: true, rows: snapshot, start: '07:13',
  })
  second.sessions.set(sessionId, { sessionId, running: true, blank: false })
  await second.settle()
  assert.equal((await second.queue()).dispatch.running, 1)
  assert.deepEqual(second.active(), [])
  await second.tick('07:20')
  assert.deepEqual(second.delivered, [])
  await second.finish('q1')
  assert.deepEqual(second.active(), ['q2'])
  await second.tick(Date.parse(second.find('q2').scheduledAt))
  assert.deepEqual(second.delivered, ['q2'])
  await second.stop()
})

test('a delayed config notification cannot trap the dispatcher on a superseded policy', async t => {
  const h = await fixture(t)
  await h.add(3)
  Object.assign(h.entry.config, serial)
  const refused = await h.set(staggered)
  assert.equal(refused.result.code, 'dispatch_changed')
  assert.equal(h.entry.config.dispatchMode, 'serial')
  assert.equal((await h.queue()).dispatch.dispatchMode, 'serial')
  assert.deepEqual(h.active(), ['q1'])
  assert.equal((await h.set(defaults, serial)).ok, true)
})

profileTest('a Host without an editor can change dispatch limits live until the panel saves a preference', async (t, dir) => {
  const h = await fixture(t, defaults, { dir, noEditor: true })
  await h.add(3)
  await h.settle()
  assert.deepEqual(h.active(), ['q1', 'q2', 'q3'])
  await h.configure(serial)
  assert.deepEqual(h.active(), ['q1'])
  assert.deepEqual((await h.queue()).dispatch, { ...serial, held: 2, running: 0, persistent: true })
  const two = { ...defaults, maxConcurrency: 2 }
  await h.configure(two)
  assert.deepEqual(h.active(), ['q1', 'q2'])
  assert.deepEqual((await h.queue()).dispatch, { ...two, held: 1, running: 0, persistent: true })
  assert.equal((await h.call('window', {})).policy.maxConcurrency, 2)
  assert.equal((await readdir(dir)).some(file => file.endsWith('.dispatch.json')), false)
  await h.tick('07:06')
  await h.configure(serial)
  assert.deepEqual(h.delivered, ['q1', 'q2'])
  assert.equal((await h.queue()).dispatch.running, 2)
  assert.deepEqual(h.active(), [])
  await h.finish('q1')
  assert.deepEqual(h.active(), [])
  assert.equal((await h.set(two, serial)).ok, true)
  await h.configure(staggered)
  assert.deepEqual((await h.queue()).dispatch, { ...two, held: 0, running: 1, persistent: true })
  assert.deepEqual(h.active(), ['q3'])
  await h.stop()
})

profileTest('removing a saved dispatch file restores the configured limit on a conflicting save', async (t, dir) => {
  const h = await fixture(t, serial, { dir, noEditor: true })
  assert.equal((await h.set(staggered, serial)).ok, true)
  await h.add(3)
  const name = (await readdir(dir)).find(file => file.endsWith('.dispatch.json'))
  await unlink(join(dir, name))
  assert.equal((await h.set(defaults, staggered)).result.code, 'dispatch_changed')
  assert.equal((await h.queue()).dispatch.dispatchMode, 'serial')
  assert.deepEqual(h.active(), ['q1'])
  assert.equal((await h.set(defaults, serial)).ok, true)
  await h.stop()
})

profileTest('corrupt dispatch preferences observed on save fall back to serial and allow an explicit retry', async (t, dir) => {
  const h = await fixture(t, {}, { dir, noEditor: true })
  assert.equal((await h.set(staggered)).ok, true)
  await h.add(3)
  const path = join(dir, (await readdir(dir)).find(file => file.endsWith('.dispatch.json')))
  await writeFile(path, '{"version":1,"dispatchMode":"broken"}')
  assert.equal((await h.set(defaults, staggered)).result.code, 'dispatch_changed')
  assert.equal((await h.queue()).dispatch.warning, true)
  assert.deepEqual(h.active(), ['q1'])
  assert.equal((await h.set(defaults, serial)).ok, true)
  assert.equal((await h.queue()).dispatch.warning, undefined)
  assert.deepEqual(h.active(), ['q1', 'q2', 'q3'])
  assert.deepEqual(JSON.parse(await readFile(path)), { version: 1, ...defaults })
  await h.stop()
})

profileTest('a repaired dispatch file is not overwritten by an editor opened during recovery', async (t, dir) => {
  const first = await fixture(t, {}, { dir, noEditor: true })
  assert.equal((await first.set(staggered)).ok, true)
  await first.stop()
  const path = join(dir, (await readdir(dir)).find(file => file.endsWith('.dispatch.json')))
  await writeFile(path, '{')
  const second = await fixture(t, {}, { dir, noEditor: true })
  await second.configure(staggered)
  assert.equal((await second.queue()).dispatch.dispatchMode, 'serial')
  assert.equal((await second.queue()).dispatch.warning, true)
  const corrected = { version: 1, ...defaults, maxConcurrency: 2 }
  await writeFile(path, JSON.stringify(corrected))
  assert.equal((await second.set(staggered, serial)).result.code, 'dispatch_changed')
  assert.deepEqual(JSON.parse(await readFile(path)), corrected)
  assert.equal((await second.queue()).dispatch.maxConcurrency, 2)
  assert.equal((await second.queue()).dispatch.warning, undefined)
  await second.stop()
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

test('an immediate follow-up rechecks occupancy after the Host validates its target', async t => {
  const h = await fixture(t, serial)
  await h.add(3)
  await h.tick('07:01')
  await h.finish('q1')
  const source = h.find('q1').lastDelivery
  const controller = h.services.sessionController
  const list = controller.list
  controller.list = async () => {
    controller.list = list
    await h.tick('07:06', { reconcile: false })
    return list()
  }
  const reply = await h.post('followup', { id: 'q1', sessionId: source.targetSessionId, deliveredAt: source.deliveredAt,
    mode: 'now', prompt: 'second turn', requestId: 'valley-followup-racing' })
  assert.equal(reply.result.code, 'dispatch_full')
  assert.equal(h.sessions.get(source.targetSessionId).running, false)
  assert.deepEqual(h.delivered, ['q1', 'q2'])
})

for (const changeType of ['budget', 'spending']) {
  test(`a change in ${changeType} while reserving a slot stops the send and restores the next appointment`, async t => {
    let change
    let spent = 0
    const settings = changeType === 'spending' ? { ...serial, dailyBudgetUsd: 1 } : serial
    const h = await fixture(t, settings, {
      async beforeEdit(id, patch) {
        if (id === 'q2' && patch?.active === false && change) await change()
      },
    })
    h.services.costMeter = { getState: async () => ({ today: { cost: spent } }) }
    await h.add(2)
    await h.tick('07:01')
    await h.finish('q1')
    const source = h.find('q1').lastDelivery
    change = changeType === 'spending' ? () => { spent = 1 }
      : () => h.services.configEditor.edit(h.entry, current => ({ ...current, panelBudgetUsd: 1 }))
    const result = await h.post('followup', { id: 'q1', sessionId: source.targetSessionId,
      deliveredAt: source.deliveredAt, mode: 'now', prompt: 'next', requestId: 'budget-change-during-send' })
    assert.equal(result.result.code, changeType === 'spending' ? 'budget_exceeded' : 'budget_unavailable')
    assert.equal(h.sessions.get(source.targetSessionId).running, false)
    assert.deepEqual(h.active(), ['q2'])
    assert.equal((await h.queue()).dispatch.running, 0)
  })
}

test('a slow immediate acknowledgement cannot race the next scheduled delivery', async t => {
  const h = await fixture(t, serial)
  await h.add(3)
  await h.tick('07:01')
  await h.finish('q1')
  const source = h.find('q1').lastDelivery
  const controller = h.services.sessionController
  const prompt = controller.prompt
  h.elapse(299_000)
  controller.prompt = async request => {
    const receipt = await prompt(request)
    await h.tick('07:06', { reconcile: false })
    return receipt
  }
  const reply = await h.post('followup', { id: 'q1', sessionId: source.targetSessionId, deliveredAt: source.deliveredAt,
    mode: 'now', prompt: 'continue', requestId: 'valley-followup-slow' })
  assert.equal(reply.ok, true)
  assert.deepEqual(h.delivered, ['q1'])
  assert.equal((await h.queue()).dispatch.running, 1)
  h.sessions.get(source.targetSessionId).running = false
  await h.settle()
  assert.deepEqual(h.active(), ['q2'])
  await h.tick(Date.parse(h.find('q2').scheduledAt))
  assert.deepEqual(h.delivered, ['q1', 'q2'])
})

test('an immediate follow-up needs a confirmed slot and releases it after an explicit refusal', async t => {
  const h = await fixture(t, serial)
  await h.add(2)
  await h.tick('07:01')
  await h.finish('q1')
  const source = h.find('q1').lastDelivery
  const body = { id: 'q1', sessionId: source.targetSessionId, deliveredAt: source.deliveredAt,
    mode: 'now', prompt: 'continue', requestId: 'valley-followup-refused' }
  let attempts = 0
  h.services.sessionController.prompt = async () => { attempts++; return { accepted: false } }
  h.refuse('q2')
  assert.equal((await h.post('followup', body)).result.code, 'dispatch_full')
  assert.equal(attempts, 0)
  h.refuse(null)
  assert.equal((await h.post('followup', body)).ok, false)
  assert.equal(attempts, 1)
  assert.deepEqual(h.active(), ['q2'])
  assert.equal((await h.queue()).dispatch.running, 0)
})

test('a follow-up that finishes before its acknowledgement releases the slot', async t => {
  const h = await fixture(t, serial)
  await h.add(2)
  await h.tick('07:01')
  await h.finish('q1')
  const source = h.find('q1').lastDelivery
  const id = source.targetSessionId
  h.services.sessionController.prompt = async () => {
    const event = { type: 'turn/end', time: h.now() + 10, data: { reason: { kind: 'completed' } } }
    h.services.sessions = new Map([[id, { seq: 1, snapshotEvents: () => [event] }]])
    h.elapse(25)
    return { accepted: true }
  }
  const reply = await h.post('followup', { id: 'q1', sessionId: id, deliveredAt: source.deliveredAt,
    mode: 'now', prompt: 'a short turn', requestId: 'valley-followup-quick' })
  assert.equal(reply.ok, true)
  await h.settle()
  assert.equal((await h.queue()).dispatch.running, 0)
  assert.deepEqual(h.active(), ['q2'])
})

test('deleting a running delivery before the first scheduler poll keeps its slot occupied', async t => {
  const h = await fixture(t, serial)
  await h.add(2)
  await h.tick('07:01', { reconcile: false })
  const session = h.sessions.get(h.find('q1').lastDelivery.targetSessionId)
  assert.deepEqual((await h.call('cancel', { ids: ['q1'] })).deleted, ['q1'])
  assert.deepEqual(h.active(), [])
  assert.equal((await h.queue()).dispatch.running, 1)
  await h.tick('07:15')
  assert.deepEqual(h.delivered, ['q1'])
  session.running = false
  await h.settle()
  assert.deepEqual(h.active(), ['q2'])
})

test('a lost creation acknowledgement cannot leave a second serial reservation armed', async t => {
  const h = await fixture(t, { ...serial, minLeadSeconds: 1, staggerSeconds: 1 }, {
    silentCreate: true,
    afterCreate(task) {
      if (task.id === 'q2') throw new Error('Host stored the task but the acknowledgement was lost')
    },
  })
  await h.add(1)
  const reply = await h.call('enqueue', { tasks: [{ prompt: 'only once' }] })
  assert.equal(reply.code, 'create_unconfirmed')
  assert.deepEqual(reply.unconfirmed, [{ taskNumber: 1, candidateIds: ['q2'] }])
  assert.deepEqual(h.active(), ['q1'])
  await h.tick('07:01', { reconcile: false })
  assert.deepEqual(h.delivered, ['q1'])
  await h.finish('q1')
  assert.deepEqual(h.active(), ['q2'])
})

test('zero lead time still books strictly future Host appointments in preview and execution', async t => {
  const h = await fixture(t, { ...serial, minLeadSeconds: 0, staggerSeconds: 1 })
  const preview = await h.call('preview', { count: 2 })
  const slots = preview.slots.map(slot => slot.at)
  assert.equal(slots[0], iso(h.now() + 1000))
  await h.add(2)
  assert.deepEqual(h.rows.map(task => task.scheduledAt), slots)
  await h.tick(Date.parse(slots[0]))
  assert.deepEqual(h.delivered, ['q1'])
  await h.finish('q1')
  await h.tick(Date.parse(slots[1]))
  assert.deepEqual(h.delivered, ['q1', 'q2'])
})

for (const liveCreate of [false, true]) {
  const kind = liveCreate ? 'live' : 'copied'
  test(`a failed short-lead batch rolls back its own dispatch pauses with ${kind} Host rows`, async t => {
    const h = await fixture(t, { ...serial, minLeadSeconds: 1, staggerSeconds: 1 }, { failCreate: 'q3', liveCreate })
    const result = await h.call('enqueue', { tasks: [{ prompt: 'one' }, { prompt: 'two' }, { prompt: 'three' }] })
    assert.equal(result.code, 'schedule_failed')
    assert.deepEqual(result.rolledBack, ['q1', 'q2'])
    assert.deepEqual(h.rows, [])
    await h.tick('07:01')
    assert.deepEqual(h.delivered, [])
  })
}

test('a dispatch pause cannot authorize rollback over an intervening Host revision', async t => {
  const h = await fixture(t, { ...serial, minLeadSeconds: 1, staggerSeconds: 1 }, {
    failCreate: 'q3',
    afterCreate(task) {
      if (task.id === 'q2') task.updatedAt = iso(Date.now() + 100)
    },
  })
  const result = await h.call('enqueue', { tasks: [{ prompt: 'one' }, { prompt: 'two' }, { prompt: 'three' }] })
  assert.deepEqual(result.rolledBack, ['q1'])
  assert.deepEqual(result.rollbackFailed, ['q2'])
  assert.equal(h.edits.some(e => e.action === 'delete' && e.id === 'q2'), false)
})

test('a fresh legacy delivery removed before the first poll is checked until its approval finishes', async t => {
  const h = await fixture(t, serial, { legacy: true })
  await h.add(2)
  await h.tick('07:01', { reconcile: false })
  const session = h.sessions.get('session-q1')
  session.pendingInput = ['approval']
  session.running = false
  await h.call('cancel', { ids: ['q1'] })
  assert.deepEqual(h.active(), [])
  await h.tick('07:15')
  assert.deepEqual(h.delivered, ['q1'])
  session.pendingInput = []
  await h.settle()
  assert.deepEqual(h.active(), ['q2'])
})

for (const [scenario, delay, code] of [
  ['expired', 59_900, 'quote_changed'],
  ['exact expiry', 57_400, 'quote_changed'],
  ['near', 27_400, 'edit_conflict'],
  ['peak', 49_900, 'quote_changed'],
  ['midnight', 49_900, 'budget_day_change'],
  ['new day during check', 44_900, 'budget_unavailable'],
  ['new day before check', 45_100, 'quote_changed'],
  ['valid', 1_000, null],
]) {
  test(`an early start uses the time after the occupancy check: ${scenario}`, async t => {
    const budget = scenario === 'midnight' || scenario.startsWith('new day')
    const h = await fixture(t, {
      ...serial,
      windows: scenario === 'near' ? [{ start: '00:00', end: '00:00' }] : [{ start: '12:00', end: '14:00' }],
      windowsSource: scenario === 'peak' ? 'costMeter' : 'config',
      dailyBudgetUsd: budget ? 3 : 0,
    }, { legacy: true, start: budget ? '23:59' : '07:59' })
    h.services.costMeter = {
      getLocalState: () => ({ config: { peakEnabled: true, peakSchedule: 'utc-weekdays', peakWindows: [{ start: 8, end: 10 }] } }),
      getState: () => ({ today: { cost: 0.25 } }),
    }
    await h.add(1)
    const task = h.find('q1')
    const original = task.scheduledAt
    const base = { id: task.id, expectedUpdatedAt: task.updatedAt }
    if (scenario.startsWith('new day')) h.elapse(15_000)
    const preview = await h.post('reschedule', { ...base, action: 'preview_advance' })
    assert.equal(preview.ok, true, preview.result.code)
    if (scenario === 'peak') assert.equal(preview.result.price, 'closing')

    // A new delivery on an older Host forces a passive session check.
    // The clock advances during that check, after the user has confirmed.
    const earlier = iso(h.now() - 600_000)
    h.rows.push({ ...task, id: 'q0', status: 'ended', scheduledAt: earlier,
      lastDelivery: { targetSessionId: 's0', deliveredAt: earlier } })
    let probes = 0
    h.services.sessionController.state = async () => {
      probes++
      h.elapse(2600)
      return { running: false, blank: false }
    }
    h.elapse(delay)
    const request = { ...base, action: 'advance', confirmedPrice: true, quote: preview.result.quote }
    const response = await h.post('reschedule', request)
    assert.equal(probes, 1)
    if (code) assert.equal(response.result.code, code)
    else assert.equal(response.ok, true)
    assert.equal((await h.post('reschedule', request)).result.code, 'confirmation_required')
    assert.equal(task.scheduledAt, code ? original : iso(h.now() + 10_000))
    assert.equal(h.edits.length, code ? 0 : 1)
    assert.equal(h.rows.length, 2)
  })
}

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

for (const mode of [serial, { dispatchMode: 'limited', maxConcurrency: 2 }, staggered]) {
  test(`a conflicting retime cannot let a later overdue task overtake the first in ${mode.dispatchMode} mode`, async t => {
    const h = await fixture(t, serial)
    await h.add(4)
    await h.tick('07:25')
    h.refuse('q3')
    if (mode !== serial) await h.set(mode, serial)
    await h.finish('q1')
    assert.equal((await h.queue()).dispatch.warning, true)
    h.refuse(null)
    await h.settle()
    const times = ['q2', 'q3', 'q4'].map(id => Date.parse(h.find(id).scheduledAt))
    assert.ok(times[0] < times[1] && times[1] < times[2])
    assert.equal(h.find('q2').status, 'active')
    await h.tick(Math.min(...times))
    assert.deepEqual(h.delivered, ['q1', 'q2'])
  })
}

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
