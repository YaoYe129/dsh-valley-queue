import assert from 'node:assert/strict'
import { mkdtemp, readdir, rmdir, unlink, writeFile } from 'node:fs/promises'
import { register } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'

register('../test-support/loader-hooks.mjs', import.meta.url)

const { apply, testing } = await import('../index.js')

/** Build a fake Host context and record every registered tool and created task. */
function harness(config, services = {}, seed = []) {
  const tools = new Map()
  const created = []
  const scheduled = []
  const updated = []
  const ctx = {
    tools: { register: tool => tools.set(tool.name, tool) },
    schedule: {
      async create(request) {
        created.push(request)
        return {
          id: `schedule-${created.length}`,
          title: request.title,
          status: 'active',
          scheduledAt: request.timing.at,
          target: request.target,
        }
      },
      async list() {
        return { items: scheduled, shown: scheduled.length, total: scheduled.length, limit: 500, offset: 0 }
      },
      async view({ id }) {
        return scheduled.find(task => task.id === id) ?? { id, code: 'schedule_not_found' }
      },
      async edit(request) {
        const { id, action } = request
        if (action === 'update') {
          updated.push(request)
          const task = scheduled.find(entry => entry.id === id)
          if (task === undefined) return { id, code: 'schedule_not_found' }
          const patch = request.patch ?? {}
          // The Host really applies the patch, so the fake has to as well: a
          // re-pin that only reported success would let a test pass while the
          // stored task still said the old thing.
          if (typeof patch.title === 'string') task.title = patch.title
          if (typeof patch.prompt === 'string') task.prompt = patch.prompt
          if (patch.target !== undefined) task.target = patch.target
          if (patch.timing !== undefined) task.scheduledAt = patch.timing.at ?? task.scheduledAt
          if (patch.active !== undefined) task.status = patch.active === false ? 'paused' : 'active'
          return { ...task }
        }
        if (action !== 'delete') return { code: 'invalid_rule' }
        const index = scheduled.findIndex(task => task.id === id)
        if (index < 0) return { id, deleted: false, code: 'schedule_not_found' }
        scheduled.splice(index, 1)
        return { id, deleted: true }
      },
    },
    get: name => services[name],
    effect(callback) {
      callback()
    },
    inject(_services, callback) {
      callback(this)
    },
  }
  // The start-up repair runs asynchronously and would edit tasks that a test
  // arms right after `apply`; tests that exercise it turn it back on.
  scheduled.push(...seed)
  apply(ctx, { repairOnStart: false, ...config })
  return { tools, created, scheduled, updated, ctx }
}

/** Minimal calling Agent: one session directory and one composed preset. */
const agent = {
  session: { id: 'session-1', header: { cwd: 'C:\\work\\project' } },
  ctx: { get: () => ({ composedPreset: () => 'default' }) },
}

/** A twenty-four-hour window removes clock-of-day flakiness from batch tests. */
const allDay = [{ start: '00:00', end: '00:00' }]

/**
 * A valley window that opens a little way from now.
 *
 * Tests that count seats cannot use a fixed wall-clock window: run the suite at
 * 23:50 and an all-day window has only a couple of seats left before midnight,
 * which turns a healthy assertion into a flake. Anchoring the window to the
 * current instant keeps the seat maths the same at any hour. A window whose end
 * lands before its start is read as crossing midnight, so this stays valid when
 * the window runs past 24:00.
 */
function openFromNow(minutesAhead, lengthMinutes) {
  const clock = ms => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Shanghai',
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(new Date(ms))
    const field = type => parts.find(part => part.type === type).value
    return `${field('hour')}:${field('minute')}`
  }
  const start = Date.now() + minutesAhead * 60_000
  return [{ start: clock(start), end: clock(start + lengthMinutes * 60_000) }]
}

test('registers all valley tools', () => {
  const { tools } = harness({})
  assert.deepEqual([...tools.keys()], [
    'valley_window', 'valley_options', 'valley_enqueue', 'valley_cancel', 'valley_queue', 'valley_pause',
    'valley_resume', 'valley_retask', 'valley_preview', 'valley_repair', 'valley_budget',
  ])
})

test('valley_window reports the configured windows', async () => {
  const { tools } = harness({})
  const state = await tools.get('valley_window').execute({})
  assert.equal(state.timeZone, 'Asia/Shanghai')
  assert.deepEqual(state.windows, [{ start: '00:30', end: '08:30', weekdays: [], dates: [] }])
  assert.equal(typeof state.insideValley, 'boolean')
  assert.ok(state.nextValley !== null || state.insideValley)
})

test('valley_enqueue arms one fresh-session task per item, staggered', async () => {
  const { tools, created } = harness({ windows: allDay })
  const result = await tools.get('valley_enqueue').execute({
    tasks: [
      { prompt: 'Write the weekly report', title: 'report' },
      { prompt: 'Fix failing tests' },
    ],
  }, { agent })

  assert.equal(result.scheduled.length, 2)
  assert.equal(created.length, 2)
  for (const request of created) {
    assert.equal(request.timing.kind, 'at')
    assert.equal(request.target.kind, 'new')
    assert.equal(request.target.create.cwd, 'C:\\work\\project')
    assert.equal(request.target.create.agentPreset, 'default')
    assert.ok(Date.parse(request.timing.at) > Date.now())
  }
  assert.equal(created[0].title, '【谷价】report')
  assert.match(created[1].title, /^【谷价】Fix failing tests/)
  // The stagger is exact while the batch stays inside one window. Close to the
  // window's end the second task is spilled into the next window instead of
  // being booked into a tail with too little valley left, so the gap can exceed
  // the stagger — the exact spacing is pinned to fixed instants in
  // src/valley-queue.test.js.
  assert.ok(Date.parse(created[1].timing.at) - Date.parse(created[0].timing.at) >= 300_000)
  assert.deepEqual(result.scheduled.map(entry => entry.id), ['schedule-1', 'schedule-2'])
})

test('valley_enqueue lets the caller name a directory and preset instead of inheriting', async () => {
  // The HTTP route has no Session to inherit from, so the panel sends the
  // directory and preset with the request. Both must beat the caller's own
  // session values, and an empty string must fall back to them.
  const { tools, created } = harness({ windows: allDay })
  const result = await tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'panel task' }],
    cwd: 'D:\\panel',
    agentPreset: 'researcher',
  }, {})
  assert.equal(result.code, undefined)
  assert.equal(created.length, 1)
  assert.equal(created[0].target.create.cwd, 'D:\\panel')
  assert.equal(created[0].target.create.agentPreset, 'researcher')

  const fallback = harness({ windows: allDay })
  await fallback.tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'agent task' }] }, { agent })
  assert.equal(fallback.created[0].target.create.cwd, 'C:\\work\\project')
  assert.equal(fallback.created[0].target.create.agentPreset, 'default')
})

test('explicit task and panel choices take precedence over defaults in fresh and pinned sessions', async () => {
  const controller = fakeController()
  const settings = { windows: allDay, cwd: 'D:/default', agentPreset: 'configured' }
  const { ctx, tools, created } = harness(settings, { sessionController: controller })
  const response = fakeResponse()
  const body = {
    cwd: ' D:/panel ', agentPreset: 'selected',
    tasks: [{ prompt: 'one' }, { prompt: 'two', cwd: 'D:/own', agentPreset: 'own' },
      { prompt: 'three', model: 'test/model' }],
  }
  await testing.handleHttp(testing.resolveConfig(settings), apiOf(tools),
    fakeRequest({ method: 'POST', url: '/api/valley-queue/enqueue', body }), response, ctx)
  assert.equal(JSON.parse(response.record.body).ok, true)
  assert.deepEqual(created[0].target.create, { cwd: 'D:/panel', agentPreset: 'selected' })
  assert.deepEqual(created[1].target.create, { cwd: 'D:/own', agentPreset: 'own' })
  assert.deepEqual(controller.created, [{ cwd: 'D:/panel', agentPreset: 'selected' }])
  await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'four' }], cwd: ' ' }, { agent })
  assert.deepEqual(created[3].target.create, { cwd: 'D:/default', agentPreset: 'configured' })
})

test('valley_enqueue rejects empty and oversized batches', async () => {
  const { tools } = harness({ maxTasks: 2, windows: allDay })
  assert.equal((await tools.get('valley_enqueue').execute({ tasks: [] }, { agent })).code, 'invalid_input')
  const oversized = await tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'a' }, { prompt: 'b' }, { prompt: 'c' }],
  }, { agent })
  assert.equal(oversized.code, 'invalid_input')
  assert.equal(oversized.maxTasksPerBatch, 2)
  assert.equal(oversized.requiredBatches, 2)
  assert.equal(oversized.requiresSplit, true)
})

test('preview separates the 50-task forecast from the configured submission limit', async () => {
  for (const [configured, count, limit, batches] of [[20, 20, 20, 1], [20, 21, 20, 2], [7, 50, 7, 8], [100, 50, 50, 1]]) {
    const { tools, created } = harness({ windows: allDay, maxTasks: configured, maxQueued: 60 })
    const preview = await tools.get('valley_preview').execute({ count })
    assert.equal(preview.admissionRefused, null)
    assert.equal(preview.maxTasksPerBatch, limit)
    assert.equal(preview.requiredBatches, batches)
    assert.equal(preview.requiresSplit, batches > 1)
    assert.equal(preview.slots.length, count)
    assert.equal((await tools.get('valley_window').execute({})).policy.maxTasks, limit)
    if (batches > 1) {
      const tasks = Array.from({ length: count }, () => ({ prompt: 'x' }))
      const refusal = await tools.get('valley_enqueue').execute({ tasks }, { agent })
      assert.equal(refusal.code, 'invalid_input')
      assert.equal(refusal.requiredBatches, batches)
    }
    assert.equal(created.length, 0)
  }
})

test('valley_enqueue refuses a batch that would exceed maxQueued', async () => {
  const { tools, scheduled, created } = harness({ windows: allDay, maxQueued: 2 })
  scheduled.push(
    { id: 's1', title: '【谷价】alpha', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', target: { kind: 'new', create: {} } },
    { id: 's2', title: '【谷价】beta', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', target: { kind: 'new', create: {} } },
  )
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'gamma' }] }, { agent })
  assert.equal(result.code, 'queue_full')
  assert.equal(created.length, 0)
})

test('valley_enqueue enforces the daily creation limit', async () => {
  const { tools, scheduled, created } = harness({ windows: allDay, maxTasksPerDay: 2 })
  const createdAt = new Date().toISOString()
  scheduled.push(
    { id: 's1', title: '【谷价】alpha', status: 'ended', scheduledAt: '2026-11-17T16:30:00.000Z', createdAt, target: { kind: 'new', create: {} } },
    { id: 's2', title: '【谷价】beta', status: 'ended', scheduledAt: '2026-11-17T16:30:00.000Z', createdAt, target: { kind: 'new', create: {} } },
  )
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'gamma' }] }, { agent })
  assert.equal(result.code, 'daily_limit')
  assert.equal(created.length, 0)
})

test('a delayed preview crossing midnight cannot reset the new daily allowance after cancellation', async t => {
  let now = Date.parse('2027-01-12T23:59:59Z')
  t.mock.method(Date, 'now', () => now)
  const { ctx, tools } = trackCreated(harness({ timeZone: 'UTC', windows: allDay, windowsSource: 'config', maxTasksPerDay: 1 }))
  const list = ctx.schedule.list
  let resume
  const wait = new Promise(resolve => { resume = resolve })
  ctx.schedule.list = async request => {
    ctx.schedule.list = list
    const page = structuredClone(await list(request))
    await wait
    return page
  }
  const pending = tools.get('valley_preview').execute({ count: 1 })
  now += 2000
  const enqueue = () => tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'first' }] }, { agent })
  const first = await enqueue()
  assert.equal(first.scheduledCount, 1)
  await tools.get('valley_cancel').execute({ ids: [first.scheduled[0].id] })
  resume()
  const preview = await pending
  assert.equal((await enqueue()).code, 'daily_limit')
  assert.equal(preview.admissionRefused?.code, 'daily_limit')
})

test('an in-flight reading from yesterday cannot authorize spending today', async t => {
  let now = Date.parse('2027-01-12T23:59:59Z')
  t.mock.method(Date, 'now', () => now)
  const costMeter = { async getState() {
    const yesterday = now < Date.parse('2027-01-13T00:00:00Z')
    now += 2000
    return { today: { cost: yesterday ? 0 : 2 } }
  } }
  const { tools, created } = harness({ timeZone: 'UTC', windows: allDay, windowsSource: 'config', dailyBudgetUsd: 1 },
    { costMeter })
  const enqueue = () => tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'do not run' }] }, { agent })
  assert.equal((await enqueue()).code, 'budget_unavailable')
  assert.equal((await enqueue()).code, 'budget_exceeded')
  assert.deepEqual(created, [])
})

test('a failing create rolls back tasks already armed', async () => {
  const { tools, scheduled, created, ctx } = harness({ windows: allDay })
  const original = ctx.schedule.create.bind(ctx.schedule)
  let calls = 0
  ctx.schedule.create = async request => {
    calls += 1
    if (calls === 2) throw new Error('quota exceeded')
    const entry = await original(request)
    scheduled.push(entry)
    return entry
  }
  const result = await tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'a' }, { prompt: 'b' }],
  }, { agent })
  assert.equal(result.code, 'schedule_failed')
  assert.match(result.message, /quota exceeded/)
  assert.deepEqual(result.rolledBack, ['schedule-1'])
  assert.deepEqual(result.rollbackFailed, [])
  assert.equal(result.scheduledCount, 0)
  assert.deepEqual(result.unscheduled.map(item => item.reason), ['rolled_back', 'create_failed'])
  assert.equal(created.length, 1)
  assert.equal(scheduled.length, 0)
})

function duringPreparation(config, change) {
  const controller = fakeController()
  const archived = []
  const registry = { archiveSession: async id => archived.push(id) }
  controller.list = async () => ({ items: [{ sessionId: 'session-new-1', blank: true, running: false }] })
  const meter = { spent: 0, getState: async () => ({ today: { cost: meter.spent } }) }
  const host = trackCreated(harness({ windows: allDay, windowsSource: 'config', timeZone: 'UTC', ...config }, {
    sessionController: controller, workspaceRegistry: registry, costMeter: meter,
  }))
  const select = controller.selectModel
  controller.selectModel = async request => {
    await change({ ...host, meter })
    return select(request)
  }
  const enqueue = () => host.tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'run', model: 'deepseek/deepseek-chat' }],
  }, { agent })
  return { ...host, enqueue, archived }
}

test('a delayed session setup cannot commit an expired slot or overlap a new reservation', async t => {
  let now = Date.parse('2027-01-12T07:00:00Z')
  t.mock.method(Date, 'now', () => now)
  const h = duringPreparation({ minLeadSeconds: 1, staggerSeconds: 10 }, ({ scheduled }) => {
    now += 4_000
    scheduled.push({ id: 'external', title: '【谷价】existing', status: 'active', scheduledAt: new Date(now + 1000).toISOString() })
  })
  const reply = await h.enqueue()
  assert.equal(reply.scheduledCount, 1)
  assert.equal(Date.parse(h.created[0].timing.at), now + 11_000)
  assert.deepEqual(h.archived, [])
})

test('an exhausted budget during model setup refuses the batch and releases only the unused session', async () => {
  const h = duringPreparation({ dailyBudgetUsd: 1 }, ({ meter }) => { meter.spent = 1 })
  const result = await h.enqueue()
  assert.equal(result.code, 'budget_exceeded')
  assert.equal(result.scheduledCount, 0)
  assert.deepEqual(h.created, [])
  assert.deepEqual(h.archived, ['session-new-1'])
})

test('a queue filled during model setup cannot be overbooked', async () => {
  const h = duringPreparation({ maxQueued: 1 }, ({ scheduled }) => {
    scheduled.push({ id: 'external', title: '【谷价】external', status: 'active', scheduledAt: iso('07:55') })
  })
  assert.equal((await h.enqueue()).code, 'queue_full')
  assert.deepEqual(h.created, [])
  assert.deepEqual(h.archived, ['session-new-1'])
})

test('if the last window shrinks during setup only the unplaced session is archived', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2027-01-12T07:00:00Z'))
  const h = duringPreparation({
    windows: [{ start: '08:00', end: '09:00', dates: ['2027-01-12'] }], maxPerWindow: 2,
  }, ({ scheduled }) => {
    if (!scheduled.length) scheduled.push({
      id: 'external', title: '【谷价】existing', status: 'active', scheduledAt: '2027-01-12T08:00:00Z',
    })
  })
  const controller = h.ctx.get('sessionController')
  controller.list = async () => ({ items: controller.created.map((_, i) => ({
    sessionId: 'session-new-' + (i + 1), blank: true, running: false,
  })) })
  const tasks = ['first', 'second'].map(prompt => ({ prompt, model: 'deepseek/deepseek-chat' }))
  const reply = await h.tools.get('valley_enqueue').execute({ tasks }, { agent })
  assert.equal(controller.created.length, 2)
  assert.equal(reply.scheduledCount, 1)
  assert.deepEqual(reply.unscheduled.map(row => [row.taskNumber, row.reason]), [[2, 'capacity_exceeded']])
  assert.equal(h.created[0].target.sessionId, 'session-new-1')
  assert.deepEqual(h.archived, ['session-new-2'])
})

test('aborting model setup stops before the next session and releases only unused pins', async () => {
  const abort = new AbortController()
  const h = duringPreparation({}, () => abort.abort())
  const task = { prompt: 'check', model: 'deepseek/deepseek-chat' }
  const reply = await h.tools.get('valley_enqueue').execute({ tasks: [task, task] }, { agent, signal: abort.signal })
  assert.equal(reply.code, 'schedule_failed')
  assert.deepEqual(reply.unscheduled.map(row => row.reason), ['not_attempted', 'not_attempted'])
  assert.equal(h.ctx.get('sessionController').created.length, 1)
  assert.deepEqual(h.created, [])
  assert.deepEqual(h.archived, ['session-new-1'])
})

test('a cancelled batch cannot schedule another task even if the Host ignores cancellation', async () => {
  const abort = new AbortController()
  const { tools, ctx, created, scheduled } = trackCreated(harness({ windows: allDay }))
  const create = ctx.schedule.create
  ctx.schedule.create = async request => {
    const entry = await create(request)
    abort.abort()
    return entry
  }
  const tasks = [{ prompt: 'one' }, { prompt: 'two' }]
  const reply = await tools.get('valley_enqueue').execute({ tasks }, { agent, signal: abort.signal })
  assert.equal(reply.code, 'schedule_failed')
  assert.deepEqual(reply.rolledBack, ['schedule-1'])
  assert.deepEqual(reply.unscheduled.map(row => row.reason), ['rolled_back', 'not_attempted'])
  assert.equal(created.length, 1)
  assert.deepEqual(scheduled, [])
})

test('a failed batch archives the Sessions it created up front', async () => {
  // Pinning a model or permission makes the plugin build the Session before the
  // task is armed. When arming then fails, that Session cannot be left behind:
  // the workspace registry is the only way to dispose of it.
  const registry = { archived: [], async archiveSession(id) { this.archived.push(id) } }
  const session = { id: 'session-new-1' }
  const { tools, ctx } = harness(
    { windows: allDay },
    {
      workspaceRegistry: registry,
      permissionPresets: { catalog: () => ({ options: [{ value: 'read-only' }] }), set() {} },
      sessionController: {
        async create() { return { sessionId: 'session-new-1' } },
        async list() { return { items: [{ sessionId: 'session-new-1', blank: true, running: false }] } },
        async selectModel() {},
        async resolveAgent() { return {} },
      },
      sessions: { get: id => (id === 'session-new-1' ? session : undefined) },
    },
  )
  ctx.schedule.create = async () => { throw new Error('quota exceeded') }
  const result = await tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'a', permission: 'read-only' }],
  }, { agent })
  assert.equal(result.code, 'schedule_failed')
  assert.deepEqual(result.discarded, ['session-new-1'])
  assert.deepEqual(registry.archived, ['session-new-1'])
})

function trackCreated(host) {
  const create = host.ctx.schedule.create
  host.ctx.schedule.create = async request => {
    const entry = await create(request)
    host.scheduled.push(entry)
    return entry
  }
  return host
}

test('a Host creation error code and incomplete rollback identify exactly what remains', async () => {
  const { tools, ctx, scheduled } = trackCreated(harness({ windows: allDay }))
  const create = ctx.schedule.create
  const edit = ctx.schedule.edit
  ctx.schedule.create = request => scheduled.length === 2 ? { code: 'host_rejected' } : create(request)
  ctx.schedule.edit = request => request.id === 'schedule-2' ? { deleted: false, code: 'conflict' } : edit(request)
  const tasks = Array.from({ length: 4 }, () => ({ title: 'same', prompt: 'x' }))
  const result = await tools.get('valley_enqueue').execute({ tasks }, { agent })
  assert.equal(result.code, 'schedule_failed')
  assert.equal(result.message, 'host_rejected')
  assert.deepEqual(result.rolledBack, ['schedule-1'])
  assert.deepEqual(result.rollbackFailed, ['schedule-2'])
  assert.deepEqual(scheduled.map(task => task.id), result.rollbackFailed)
  assert.equal(result.scheduledCount, 1)
  assert.equal(result.unscheduledCount, 3)
  assert.deepEqual(result.scheduled.map(task => task.taskNumber), [2])
  assert.deepEqual(result.unscheduled.map(task => [task.taskNumber, task.reason]),
    [[1, 'rolled_back'], [3, 'create_failed'], [4, 'not_attempted']])
})

async function pinnedQueue() {
  const archived = []
  const sessionController = fakeController()
  const state = { sessionId: 'session-new-1', blank: true, running: false }
  sessionController.list = async () => ({ items: [state] })
  const host = harness({ windows: allDay }, {
    sessionController, workspaceRegistry: { archiveSession: async id => archived.push(id) },
  })
  trackCreated(host)
  const result = await host.tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'review', model: 'deepseek/deepseek-chat' }],
  }, { agent })
  assert.equal(result.scheduledCount, 1)
  const cancel = (args = { ids: ['schedule-1'] }) => host.tools.get('valley_cancel').execute(args)
  return { ...host, sessionController, state, archived, cancel }
}

test('cancel and clear only archive verified empty, idle, undelivered plugin sessions', async () => {
  for (const status of ['active', 'paused']) {
    const host = await pinnedQueue()
    host.scheduled[0].status = status
    const result = await host.cancel(status === 'active' ? undefined : { all: true })
    assert.deepEqual(result.deleted, ['schedule-1'])
    assert.deepEqual(result.discarded, ['session-new-1'])
    assert.deepEqual(host.archived, ['session-new-1'])
  }
})

test('deleting history or cancelling uncertain, used or shared targets leaves sessions intact', async () => {
  for (const change of [
    h => { h.scheduled[0].status = 'ended' },
    h => { h.scheduled[0].lastDelivery = { targetSessionId: h.state.sessionId } },
    h => { h.state.blank = false },
    h => { h.state.running = true },
    h => { h.state.status = 'idle'; h.state.state = 'running' },
    h => { h.state.status = 'idle'; h.state.running = 'unknown' },
    h => { delete h.state.blank },
    h => { delete h.state.running },
    h => { h.sessionController.list = async () => { throw new Error('offline') } },
    h => { h.scheduled.push({ ...h.scheduled[0], title: 'another schedule', id: 'other' }) },
    h => { h.scheduled[0].target.sessionId = h.state.sessionId = 'user-session' },
  ]) {
    const host = await pinnedQueue()
    change(host)
    assert.deepEqual((await host.cancel()).deleted, ['schedule-1'])
    assert.deepEqual(host.archived, [], String(change))
  }
})

test('cleanup preserves sessions with queued messages, approvals or an unconfirmed live state', async () => {
  for (const change of [
    h => { h.state.queue = [{ id: 'message' }] },
    h => { h.state.pendingInput = [{ type: 'approval' }] },
    h => { h.state.projections = { values: { sessionListMetadata: { blank: false } } } },
    h => { h.sessionController.state = async () => ({ running: true }) },
    h => { h.sessionController.state = async () => ({ running: false, blank: false }) },
    h => { h.sessionController.state = async () => ({ running: false, queue: [{ id: 'next' }] }) },
    h => { h.sessionController.state = async () => ({ running: false, pendingInput: [{}] }) },
    h => { h.sessionController.state = async () => { throw new Error('unavailable') } },
    h => { h.sessionController.state = async () => null },
  ]) {
    const h = await pinnedQueue()
    change(h)
    assert.deepEqual((await h.cancel()).deleted, ['schedule-1'])
    assert.deepEqual(h.archived, [], String(change))
  }
  const idle = await pinnedQueue()
  idle.sessionController.state = async () => ({ running: false, queue: [], pendingInput: [] })
  assert.deepEqual((await idle.cancel()).discarded, ['session-new-1'])
})

test('a session claimed by another scheduler during cancellation checks is not archived', async () => {
  const h = await pinnedQueue()
  h.sessionController.list = async () => {
    h.scheduled.push({ id: 'other', title: 'External', target: { kind: 'session', sessionId: h.state.sessionId } })
    return { items: [h.state] }
  }
  assert.deepEqual((await h.cancel()).deleted, ['schedule-1'])
  assert.deepEqual(h.archived, [])
})

test('removing shared history and pending entries together never archives a delivered session', async () => {
  for (const together of [true, false]) {
    const host = await pinnedQueue()
    host.scheduled.push(delivered('history', '07:45', { targetSessionId: host.state.sessionId }))
    if (together) await host.cancel({ ids: ['schedule-1', 'history'] })
    else {
      await host.cancel({ ids: ['history'] })
      await host.cancel()
    }
    assert.equal(host.scheduled.length, 0)
    assert.deepEqual(host.archived, [])
  }
})

test('a prefixed schedule after reload does not prove ownership of a blank conversation', async () => {
  const archived = []
  const { tools, scheduled } = harness({}, {
    workspaceRegistry: { archiveSession: async id => archived.push(id) },
    sessionController: { list: async () => ({ items: [{ id: 'held', blank: true, running: false }] }) },
  })
  scheduled.push(pending('s1', '07:45', { target: { kind: 'session', sessionId: 'held' } }))
  const result = await tools.get('valley_cancel').execute({ ids: ['s1'] })
  assert.deepEqual(result.deleted, ['s1'])
  assert.deepEqual(result.discarded, [])
  assert.deepEqual(archived, [])
})

test('a task that finishes during a bulk clear keeps its history', async () => {
  const host = await pinnedQueue()
  host.ctx.schedule.view = async () => ({ ...host.scheduled[0], status: 'ended' })
  const result = await host.cancel({ all: true })
  assert.deepEqual(result.deleted, [])
  assert.deepEqual(result.skipped, [{ id: 'schedule-1', reason: 'ended' }])
  assert.deepEqual(host.archived, [])
})

test('valley_enqueue rejects a permission the Host does not offer', async () => {
  const { tools, created } = harness(
    { windows: allDay },
    { permissionPresets: { catalog: () => ({ defaultPreset: 'read-only', options: [{ value: 'read-only' }, { value: 'workspace-write' }] }) } },
  )
  const result = await tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'a', permission: 'root-everything' }],
  }, { agent })
  assert.equal(result.code, 'unknown_permission')
  assert.deepEqual(result.unknown, ['root-everything'])
  assert.deepEqual(result.known, ['read-only', 'workspace-write'])
  assert.equal(created.length, 0)
})

test('valley_enqueue keeps the seats that fit instead of refusing the batch', async () => {
  // The audit called out the all-or-nothing batch: one seat short and nothing
  // was armed at all. A partial arm is more useful, and the panel reports the
  // difference. One dated window (tomorrow, so the tail of today's window cannot
  // interfere) with a per-window cap of one leaves a single seat in the whole
  // horizon, so two of the three tasks cannot fit.
  const day = offset => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(Date.now() + offset * 86_400_000))
  const { tools, created } = harness({
    windows: [{ start: '00:00', end: '00:00', dates: [day(1)] }],
    maxPerWindow: 1,
  })
  const result = await tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'a' }, { prompt: 'b' }, { prompt: 'c' }],
  }, { agent })
  assert.equal(result.code, undefined)
  assert.equal(result.scheduled.length, 1)
  assert.equal(result.scheduledCount, 1)
  assert.equal(result.shortfall, 2)
  assert.equal(created.length, 1)
})

test('a 16-task submission with 13 seats lists the three remaining input positions without retrying them', async () => {
  const tomorrow = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(Date.now() + 86_400_000))
  const { tools, created } = trackCreated(harness({
    windows: [{ start: '00:00', end: '00:00', dates: [tomorrow] }], maxPerWindow: 13,
  }))
  const tasks = Array.from({ length: 16 }, (_, i) => ({ title: 'duplicate', prompt: 'private ' + i }))
  const preview = await tools.get('valley_preview').execute({ count: 16 })
  assert.equal(preview.shortfall, 3)
  assert.equal(preview.slots.length, 13)
  assert.equal(preview.windows[0].capacity, 0)
  const result = await tools.get('valley_enqueue').execute({ tasks }, { agent })
  assert.equal(result.code, undefined)
  assert.equal(result.scheduledCount, 13)
  assert.equal(result.shortfall, 3)
  assert.equal(result.unscheduledCount, 3)
  assert.deepEqual(result.scheduled.map(t => t.taskNumber), Array.from({ length: 13 }, (_, i) => i + 1))
  assert.deepEqual(result.scheduled.map(t => t.scheduledAt), preview.slots.map(t => t.at))
  assert.deepEqual(result.unscheduled, [14, 15, 16].map(taskNumber => ({
    taskNumber, title: '【谷价】duplicate', reason: 'capacity_exceeded',
  })))
  assert.equal((await tools.get('valley_preview').execute({ count: 3 })).admissionRefused.code, 'capacity_exceeded')
  const next = await tools.get('valley_enqueue').execute({ tasks: tasks.slice(13) }, { agent })
  assert.equal(next.code, 'capacity_exceeded')
  assert.equal(next.scheduledCount, 0)
  assert.equal(next.unscheduledCount, 3)
  assert.equal(created.length, 13)
})

test('deleting a finished task does not hand back daily quota', async () => {
  // maxTasksPerDay is a creation budget, not an inventory. Counting only what is
  // still on the schedule list lets a user delete ended records to create more.
  const { tools, scheduled } = harness({ windows: allDay, maxTasksPerDay: 1 })
  const first = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'a' }] }, { agent })
  assert.equal(first.code, undefined)
  const [entry] = first.scheduled
  scheduled.push({ ...entry, status: 'ended', createdAt: new Date().toISOString() })
  const cancelled = await tools.get('valley_cancel').execute({ ids: [entry.id] })
  assert.deepEqual(cancelled.deleted, [entry.id])
  assert.equal(scheduled.length, 0)
  const preview = await tools.get('valley_preview').execute({ count: 1 })
  assert.equal(preview.admissionRefused?.code, 'daily_limit')
  const second = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'b' }] }, { agent })
  assert.equal(second.code, 'daily_limit')
})

test('the daily tally includes tasks already present when the plugin starts', async () => {
  const createdAt = new Date().toISOString()
  const { tools, created } = harness({ windows: allDay, maxTasksPerDay: 2 }, {}, [
    { id: 'old', title: '【谷价】old', status: 'ended', scheduledAt: createdAt, createdAt },
  ])
  const cancelled = await tools.get('valley_cancel').execute({ ids: ['old'] })
  assert.deepEqual(cancelled.deleted, ['old'])
  const enqueue = () => tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'one' }] }, { agent })
  assert.equal((await enqueue()).scheduledCount, 1)
  const preview = await tools.get('valley_preview').execute({ count: 1 })
  assert.equal(preview.admissionRefused?.code, 'daily_limit')
  assert.equal((await enqueue()).createdToday, 2)
  assert.equal(created.length, 1)
})

test('valley_pause and valley_resume name the reason when nothing moved', async () => {
  const { tools, scheduled } = harness({})
  scheduled.push({
    id: 's1',
    title: '【谷价】alpha',
    status: 'paused',
    scheduledAt: '2026-11-17T16:30:00.000Z',
    target: { kind: 'new', create: {} },
  })
  const missing = await tools.get('valley_pause').execute({ ids: ['nope'] })
  assert.equal(missing.code, 'not_found')
  const already = await tools.get('valley_pause').execute({ ids: ['s1'] })
  assert.equal(already.code, 'no_change')
  const resumeMissing = await tools.get('valley_resume').execute({ ids: ['nope'] })
  assert.equal(resumeMissing.code, 'not_found')
})

test('valley_cancel deletes only valley-queue tasks', async () => {
  const { tools, scheduled } = harness({})
  scheduled.push(
    { id: 'q1', title: '【谷价】alpha', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', target: { kind: 'new', create: {} } },
    { id: 'x1', title: 'unrelated', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', target: { kind: 'new', create: {} } },
  )
  const result = await tools.get('valley_cancel').execute({ ids: ['q1', 'x1', 'missing'] })
  assert.deepEqual(result.deleted, ['q1'])
  assert.deepEqual(result.skipped.map(entry => entry.reason), ['not_queued', 'not_found'])
  assert.deepEqual(scheduled.map(task => task.id), ['x1'])
})

test('a shared Host list does not grant another instance access to our queue', async () => {
  const rows = ['[A] ', '[B] ', '[Old A] '].map((prefix, i) => ({
    id: String(i), title: prefix + 'work', status: 'active',
    scheduledAt: new Date(Date.now() + 3600000).toISOString(),
  }))
  const a = harness({ titlePrefix: '[A] ', titlePrefixHistory: ['[Old A] ', '  '] }, {}, rows)
  const b = harness({ titlePrefix: '[B] ' })
  b.ctx.schedule = a.ctx.schedule
  const list = async host => (await host.tools.get('valley_queue').execute({})).items.map(row => row.id)
  assert.deepEqual(await list(a), ['0', '2'])
  assert.deepEqual(await list(b), ['1'])
  const denied = await a.tools.get('valley_pause').execute({ ids: ['1'] })
  assert.equal(denied.skipped[0].reason, 'not_queued')
  assert.equal((await b.tools.get('valley_retask').execute({ id: '0', model: 'test/m' })).code, 'not_queued')
  assert.equal((await a.tools.get('valley_cancel').execute({ ids: ['1'] })).skipped[0].reason, 'not_queued')
  assert.deepEqual((await a.tools.get('valley_cancel').execute({ all: true })).deleted, ['0', '2'])
  assert.deepEqual(await list(b), ['1'])
  assert.equal(a.scheduled[0].status, 'active')
})

test('valley_queue filters by title prefix and status', async () => {
  const { tools, scheduled } = harness({})
  scheduled.push(
    { id: 's1', title: '【谷价】alpha', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', target: { kind: 'new', create: { cwd: 'C:\\a' } } },
    { id: 's2', title: '【谷价】beta', status: 'paused', scheduledAt: '2026-11-18T16:30:00.000Z', target: { kind: 'new', create: {} } },
    { id: 's3', title: 'unrelated', status: 'active', scheduledAt: '2026-11-18T16:30:00.000Z', target: { kind: 'new', create: {} } },
    { id: 's4', title: '【谷价】gamma', status: 'ended', scheduledAt: '2026-11-16T16:30:00.000Z', target: { kind: 'new', create: {} } },
  )

  const active = await tools.get('valley_queue').execute({})
  assert.deepEqual(active.items.map(item => item.id), ['s1'])
  assert.equal(active.items[0].scheduledAtLocal, '2026-11-18 00:30:00 (Asia/Shanghai)')
  assert.deepEqual(active.summary, {
    active: 1, paused: 1, ended: 1, maxQueued: 40, budget: null,
  })
  assert.equal(active.activeCount, 1)

  const all = await tools.get('valley_queue').execute({ active: false })
  assert.deepEqual(all.items.map(item => item.id), ['s1', 's2', 's4'])
  assert.deepEqual(all.summary, {
    active: 1, paused: 1, ended: 1, maxQueued: 40, budget: null,
  })
})

test('valley_queue carries the prefix and, on request, the instruction text', async () => {
  const { tools, scheduled } = harness({})
  scheduled.push({
    id: 's1',
    title: '\u3010\u8c37\u4ef7\u3011alpha',
    status: 'active',
    scheduledAt: '2026-11-17T16:30:00.000Z',
    prompt: 'do the thing',
    target: { kind: 'new', create: {} },
  })

  const terse = await tools.get('valley_queue').execute({ active: false })
  assert.equal(terse.titlePrefix, '\u3010\u8c37\u4ef7\u3011')
  assert.equal('prompt' in terse.items[0], false)

  const detailed = await tools.get('valley_queue').execute({ active: false, detail: true })
  assert.equal(detailed.items[0].prompt, 'do the thing')
})

test('valley_queue previews where the next task would start', async () => {
  const { tools, scheduled } = harness({ windows: allDay })
  scheduled.push({ id: 's1', title: '【谷价】alpha', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', target: { kind: 'new', create: {} } })
  const result = await tools.get('valley_queue').execute({})
  assert.equal(typeof result.nextSlot.at, 'string')
  assert.equal(result.nextSlot.atLocal.endsWith('(Asia/Shanghai)'), true)
  assert.equal(result.nextSlot.windowStartLocal.endsWith('(Asia/Shanghai)'), true)
})

test('valley_pause and valley_resume flip the armed state of queued tasks', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2027-03-01T12:00:00Z'))
  const { tools, scheduled, updated } = harness({})
  scheduled.push(
    { id: 'q1', title: '【谷价】alpha', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', updatedAt: '2026-11-17T00:00:00.000Z', target: { kind: 'new', create: {} } },
    { id: 'q2', title: '【谷价】beta', status: 'paused', scheduledAt: '2027-03-01T16:30:00.000Z', updatedAt: '2026-11-17T00:00:00.000Z', target: { kind: 'new', create: {} } },
    { id: 'q3', title: '【谷价】done', status: 'ended', scheduledAt: '2026-11-16T16:30:00.000Z', target: { kind: 'new', create: {} } },
    { id: 'x1', title: 'unrelated', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', target: { kind: 'new', create: {} } },
  )

  const paused = await tools.get('valley_pause').execute({ ids: ['q1', 'q2', 'q3', 'x1', 'missing'] })
  assert.deepEqual(paused.changed, ['q1'])
  assert.deepEqual(paused.skipped.map(entry => entry.reason), ['already_paused', 'ended', 'not_queued', 'not_found'])
  assert.deepEqual(updated.map(entry => [entry.id, entry.patch.active]), [['q1', false]])
  assert.equal(updated[0].expectedUpdatedAt, '2026-11-17T00:00:00.000Z')

  const resumed = await tools.get('valley_resume').execute({ ids: ['q2'] })
  assert.deepEqual(resumed.changed, ['q2'])
  assert.deepEqual(updated[1], {
    id: 'q2', action: 'update', patch: { active: true }, expectedUpdatedAt: '2026-11-17T00:00:00.000Z',
  })

  const invalid = await tools.get('valley_pause').execute({ ids: [] })
  assert.equal(invalid.code, 'invalid_input')
})

test('valley_resume moves a task whose seat was taken while it slept', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2027-03-01T12:00:00Z'))
  const { tools, scheduled, updated } = harness({})
  scheduled.push(
    { id: 'q1', title: '【谷价】sleepy', status: 'paused', scheduledAt: '2027-03-01T16:30:00.000Z', updatedAt: '2027-02-01T00:00:00.000Z', target: { kind: 'new', create: {} } },
    { id: 'q2', title: '【谷价】holder', status: 'active', scheduledAt: '2027-03-01T16:30:00.000Z', updatedAt: '2027-02-01T00:00:00.000Z', target: { kind: 'new', create: {} } },
  )

  const resumed = await tools.get('valley_resume').execute({ ids: ['q1'] })
  assert.deepEqual(resumed.changed, ['q1'])
  assert.deepEqual(resumed.skipped, [])
  assert.deepEqual(resumed.moved, [{
    id: 'q1',
    from: '2027-03-01T16:30:00.000Z',
    to: '2027-03-01T16:35:00.000Z',
    toLocal: '2027-03-02 00:35:00 (Asia/Shanghai)',
  }])
  assert.deepEqual(updated[0].patch, {
    active: true, timing: { kind: 'at', at: '2027-03-01T16:35:00.000Z' },
  })
})

test('valley_resume keeps the original seat when it is still free', async t => {
  t.mock.method(Date, 'now', () => Date.parse('2027-03-01T12:00:00Z'))
  const { tools, scheduled, updated } = harness({})
  scheduled.push({
    id: 'q1', title: '【谷价】sleepy', status: 'paused', scheduledAt: '2027-03-01T16:35:00.000Z', updatedAt: '2027-02-01T00:00:00.000Z', target: { kind: 'new', create: {} },
  })

  const resumed = await tools.get('valley_resume').execute({ ids: ['q1'] })
  assert.deepEqual(resumed.changed, ['q1'])
  assert.deepEqual(resumed.moved, [])
  assert.deepEqual(updated[0].patch, { active: true })
})

test('an inconsistent Host page cannot hide appointments from admission or prove a missing receipt', async () => {
  const one = { id: 'one', title: 'unrelated', status: 'ended' }
  const two = { ...one, id: 'two' }
  for (const pages of [
    [{ items: [one], total: 1, offset: 1 }],
    [{ items: [one, one], total: 2 }],
    [{ items: [one], total: 3 }, { items: [two, two], total: 3, offset: 1 }],
    [{ items: [one], total: 2 }, { items: [two, { ...two, id: 'three' }], total: 2 }],
    [{ items: [one], total: 1, shown: 2 }],
  ]) {
    const { tools, ctx, created } = harness({ windows: allDay })
    ctx.schedule.list = async ({ offset = 0 }) => pages[offset]
    const reply = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'do not book' }] }, { agent })
    assert.equal(reply.code, 'schedule_failed')
    assert.deepEqual(reply.unscheduled.map(item => item.reason), ['not_attempted'])
    assert.deepEqual(created, [])
  }
})

test('a pending reservation on a later Host page still counts toward capacity', async () => {
  const { ctx, tools, created } = harness({ windows: openFromNow(10, 120), maxQueued: 1, maxPerWindow: 1 })
  const at = (await tools.get('valley_window').execute({})).nextValley.startUtc
  const first = Array.from({ length: 500 }, (_, id) => ({ id: String(id), title: 'Other', status: 'ended' }))
  ctx.schedule.list = async ({ offset = 0 }) => ({
    items: offset === 0 ? first : [{ id: 'last', title: '【谷价】last', scheduledAt: at, status: 'active' }],
    offset, total: 501,
  })
  assert.equal((await tools.get('valley_window').execute({})).nextValley.capacity, 0)
  assert.equal((await tools.get('valley_queue').execute({})).nextSlot, null)
  assert.equal((await tools.get('valley_preview').execute({ count: 1 })).admissionRefused.code, 'queue_full')
  assert.equal((await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'new' }] }, { agent })).code, 'queue_full')
  assert.equal(created.length, 0)
})

test('sequential and simultaneous calls share active window reservations with the panel', async () => {
  const { tools, scheduled } = trackCreated(harness({ windows: openFromNow(10, 120), maxPerWindow: 1 }))
  const enqueue = () => tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'x' }] }, { agent })
  const preview = () => tools.get('valley_preview').execute({ count: 1 })
  const window = () => tools.get('valley_window').execute({})
  const initial = await window()
  assert.equal(initial.nextValley.capacity, 1)
  await enqueue()
  assert.equal((await window()).nextValley.capacity, 0)
  const second = await preview()
  assert.equal(second.windows[0].capacity, 0)
  await Promise.all([enqueue(), enqueue()])
  assert.equal(scheduled[1].scheduledAt, second.slots[0].at)
  const start = Date.parse(initial.nextValley.startUtc)
  assert.deepEqual(scheduled.map(task => Date.parse(task.scheduledAt) - start), [0, 86_400_000, 172_800_000])
  await tools.get('valley_pause').execute({ ids: [scheduled[0].id] })
  assert.equal((await window()).nextValley.capacity, 1)
  await enqueue()
  assert.equal(scheduled[3].scheduledAt, initial.nextValley.startUtc)
  scheduled[3].status = 'ended'
  assert.equal((await window()).nextValley.capacity, 1)
})

test('a resume and two enqueues cannot all take the same last queue place', async () => {
  const { tools, scheduled } = trackCreated(harness({ windows: allDay, maxQueued: 1 }))
  scheduled.push(pending('sleeping', '00:50', { status: 'paused', updatedAt: iso('00:40') }))
  const enqueue = () => tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'x' }] }, { agent })
  const resume = () => tools.get('valley_resume').execute({ ids: ['sleeping'] })
  const results = await Promise.all([enqueue(), resume(), enqueue()])
  assert.deepEqual(results.map(r => r.code), [undefined, 'queue_full', 'queue_full'])
  assert.equal(scheduled[0].status, 'paused')
  assert.equal(scheduled.length, 2)
  await tools.get('valley_pause').execute({ ids: [scheduled[1].id] })
  assert.deepEqual((await resume()).changed, ['sleeping'])
})

test('an unconfirmed Host reply does not consume the next resume slot', async () => {
  const { ctx, tools, scheduled } = harness({ windows: allDay, maxQueued: 1 })
  scheduled.push(pending('missing', '00:50', { status: 'paused', updatedAt: iso('00:40') }), pending('valid', '00:50', { status: 'paused', updatedAt: iso('00:40') }))
  const edit = ctx.schedule.edit
  ctx.schedule.edit = request => request.id === 'missing' ? { updated: false } : edit(request)
  const result = await tools.get('valley_resume').execute({ ids: ['missing', 'valid'] })
  assert.deepEqual(result.changed, ['valid'])
  assert.deepEqual(result.skipped, [{ id: 'missing', reason: 'edit_failed' }])
})

test('resume consumes capacity only after a confirmed edit and never spends daily creation quota', async () => {
  const { tools, ctx, scheduled } = trackCreated(harness({ windows: openFromNow(10, 120), maxQueued: 1, maxPerWindow: 1, maxTasksPerDay: 1 }))
  const at = (await tools.get('valley_window').execute({})).nextValley.startUtc
  for (const id of ['first', 'second', 'third']) {
    scheduled.push({ id, title: '【谷价】' + id, status: 'paused', scheduledAt: at })
  }
  const edit = ctx.schedule.edit
  ctx.schedule.edit = request => request.id === 'first' ? { code: 'edit_conflict' } : edit(request)
  const result = await tools.get('valley_resume').execute({ ids: ['first', 'second', 'second', 'third'] })
  assert.deepEqual(result.changed, ['second'])
  assert.deepEqual(result.skipped, [{ id: 'first', reason: 'edit_conflict' }, { id: 'third', reason: 'queue_full' }])
  assert.deepEqual(result.moved, [])
  assert.deepEqual(scheduled.map(task => task.status), ['paused', 'active', 'paused'])
  await tools.get('valley_pause').execute({ ids: ['second'] })
  assert.equal((await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'new' }] }, { agent })).scheduledCount, 1)
  await tools.get('valley_pause').execute({ ids: ['schedule-1'] })
  assert.equal((await tools.get('valley_resume').execute({ ids: ['third'] })).changed.length, 1)
})

function pausedBatch(t, config = {}) {
  t.mock.method(Date, 'now', () => utc('07:00'))
  const h = harness({ timeZone: 'UTC', windowsSource: 'config', windows: allDay, ...config })
  for (const id of ['first', 'second']) {
    h.scheduled.push(pending(id, '07:30', {
      kind: 'at', status: 'paused', updatedAt: iso('06:30'), target: { kind: 'new', create: {} },
    }))
  }
  return { ...h, resume: () => h.tools.get('valley_resume').execute({ ids: ['first', 'second'] }) }
}

test('a lost resume response cannot admit two tasks to the last queue place', async t => {
  const h = pausedBatch(t, { maxQueued: 1 })
  const edit = h.ctx.schedule.edit
  h.ctx.schedule.edit = async request => {
    const result = await edit(request)
    if (request.id === 'first') throw new Error('lost reply')
    return result
  }
  const result = await h.resume()
  assert.deepEqual(h.scheduled.map(row => row.status), ['active', 'paused'])
  assert.deepEqual(result.changed, ['first'])
  assert.deepEqual(result.skipped, [{ id: 'second', reason: 'queue_full' }])
  assert.equal(h.updated.length, 1)
})

test('a competing resume occupies its slot even when our own edit is refused', async t => {
  const h = pausedBatch(t)
  const edit = h.ctx.schedule.edit
  h.ctx.schedule.edit = async request => {
    if (request.id !== 'first') return edit(request)
    Object.assign(h.scheduled[0], { status: 'active', updatedAt: iso('07:00') })
    return { id: 'first', code: 'schedule_conflict' }
  }
  const result = await h.resume()
  assert.deepEqual(result.changed, ['second'])
  assert.deepEqual(h.scheduled.map(row => row.scheduledAt), [iso('07:30'), iso('07:35')])
})

test('resuming in an occupied slot must confirm both activation and the new time', async t => {
  const h = pausedBatch(t)
  h.scheduled.push(pending('holder', '07:30'))
  const edit = h.ctx.schedule.edit
  h.ctx.schedule.edit = request => request.id === 'first'
    ? edit({ ...request, patch: { active: true } }) : edit(request)
  const result = await h.resume()
  assert.ok(!result.changed.includes('first'))
  assert.ok(!result.moved.some(row => row.id === 'first'))
  assert.deepEqual(result.skipped[0], { id: 'first', reason: 'edit_unconfirmed' })
})

test('a missing resume receipt and unreadable occupancy leave the remaining batch untouched', async t => {
  const h = pausedBatch(t, { maxQueued: 1 })
  const edit = h.ctx.schedule.edit
  h.ctx.schedule.edit = async request => {
    await edit(request)
    h.ctx.schedule.view = h.ctx.schedule.list = async () => { throw new Error('disconnected') }
    throw new Error('response lost')
  }
  const result = await h.resume()
  assert.deepEqual(h.updated.map(entry => entry.id), ['first'])
  assert.deepEqual(result.changed, [])
  assert.deepEqual(result.skipped, [
    { id: 'first', reason: 'edit_unconfirmed' }, { id: 'second', reason: 'schedule_failed' },
  ])
  assert.equal(h.scheduled[1].status, 'paused')
})

test('a paused task changed during the price lookup cannot be resumed using the old selection', async t => {
  t.mock.method(Date, 'now', () => utc('07:00'))
  const task = pending('first', '07:30', { kind: 'at', status: 'paused', updatedAt: iso('06:00') })
  let change = false
  const meter = { getLocalState: async () => {
    if (change) Object.assign(task, { title: '【谷价】new', scheduledAt: iso('08:00'), updatedAt: iso('07:00') })
    return { config: { peakEnabled: false } }
  } }
  const h = harness({}, { costMeter: meter }, [task])
  await new Promise(resolve => setImmediate(resolve))
  change = true
  const reply = await h.tools.get('valley_resume').execute({ ids: ['first'] })
  assert.deepEqual(h.updated, [])
  assert.deepEqual(reply.skipped, [{ id: 'first', reason: 'edit_conflict' }])
  assert.equal(task.status, 'paused')
})

test('valley_preview plans seats without arming anything', async () => {
  const { tools, created, scheduled } = harness({ windows: allDay })
  scheduled.push({
    id: 'q1', title: '【谷价】holder', status: 'active', scheduledAt: '2027-03-01T16:30:00.000Z', updatedAt: '2027-02-01T00:00:00.000Z', target: { kind: 'new', create: {} },
  })

  const preview = await tools.get('valley_preview').execute({ count: 2 })
  assert.equal(preview.admissionRefused, null)
  assert.equal(preview.shortfall, 0)
  assert.equal(preview.slots.length, 2)
  // Exact spacing only holds while both seats share a window; near the window's
  // closing tail the second seat moves to the next window, so the gap is a floor
  // here. src/valley-queue.test.js pins the exact stagger to fixed instants.
  assert.ok(Date.parse(preview.slots[1].at) - Date.parse(preview.slots[0].at) >= 300_000)
  assert.equal(preview.slots[0].atLocal.endsWith('(Asia/Shanghai)'), true)
  // The window reports the seats still free after this batch. How many that is
  // depends on how much of the window is left when the test runs (the all-day
  // window shrinks towards midnight), so assert the shape here; the exact
  // counting is pinned to fixed instants in src/valley-queue.test.js.
  assert.ok(preview.windows.length >= 1)
  assert.equal(Number.isSafeInteger(preview.windows[0].capacity), true)
  assert.equal(preview.windows[0].capacity >= 0, true)
  assert.equal(created.length, 0)
})

test('valley_preview reports the refusal that would block a batch', async () => {
  const costMeter = {
    async getState() { return { today: { cost: 0.95 } } },
    async getTopSessions() { return { sessions: [{ id: 's-1', cost: 0.15 }] } },
  }
  const { tools, scheduled } = harness({ windows: allDay, dailyBudgetUsd: 1 }, { costMeter })
  scheduled.push({
    id: 'e1',
    title: '【谷价】past',
    status: 'ended',
    scheduledAt: '2026-11-16T16:30:00.000Z',
    lastDelivery: { deliveredAt: '2026-11-16T16:30:02.000Z', targetSessionId: 's-1' },
    target: { kind: 'new', create: {} },
  })
  // $0.05 left against a measured $0.15 a task: one more task does not fit.
  const preview = await tools.get('valley_preview').execute({ count: 1 })
  assert.equal(preview.admissionRefused.code, 'budget_exceeded')
  assert.equal(preview.budget.spentTodayUsd, 0.95)
  assert.equal(preview.budget.averageRunCostUsd, 0.15)
})

test('valley_window reports today spend and budget from costMeter', async () => {
  const costMeter = { getState: async () => ({ today: { cost: 1.23 } }) }
  const { tools } = harness({ dailyBudgetUsd: 5 }, { costMeter })
  const state = await tools.get('valley_window').execute({})
  assert.equal(state.budget.spentTodayUsd, 1.23)
  assert.equal(state.budget.dailyBudgetUsd, 5)
  assert.equal(state.budget.remainingUsd, 3.77)
  // Nothing has finished yet, so there is no measured cost and no affordable
  // count to show. The old configured 0.15 is gone on purpose.
  assert.equal(state.budget.averageRunCostUsd, null)
  assert.equal(state.budget.runSamples, 0)
  assert.equal(state.budget.affordableTasks, null)
  assert.equal(state.policy.windowEndReminder, false)
})

test('valley_window omits the budget when costMeter is absent', async () => {
  const { tools } = harness({ dailyBudgetUsd: 5 })
  const state = await tools.get('valley_window').execute({})
  assert.equal(state.budget, null)
})

test('valley_enqueue refuses a batch once the day is spent out', async () => {
  const costMeter = { getState: async () => ({ today: { cost: 1 } }) }
  const { tools, created } = harness({ windows: allDay, dailyBudgetUsd: 1 }, { costMeter })
  // Nothing has been measured yet, so the guard cannot project a batch cost —
  // but the day is already spent out, which is a fact it can refuse on.
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'a' }] }, { agent })
  assert.equal(result.code, 'budget_exceeded')
  assert.equal(result.spentTodayUsd, 1)
  assert.equal(result.estimatedCostUsd, 0)
  assert.equal(result.averageRunCostUsd, null)
  assert.equal(created.length, 0)
})

test('an unreadable daily ledger blocks only new work under an enabled budget', async () => {
  for (const costMeter of [undefined, null, {}, { getState: async () => { throw new Error('offline') } },
    ...[undefined, null, '0', -1, NaN, Infinity].map(cost => ({ getState: async () => ({ today: { cost } }) }))]) {
    const { tools, created, scheduled } = harness({ windows: allDay, dailyBudgetUsd: 1 }, { costMeter })
    scheduled.push(pending('waiting', '00:50'))
    const preview = await tools.get('valley_preview').execute({ count: 1 })
    assert.equal(preview.admissionRefused.code, 'budget_unavailable')
    assert.equal(preview.budget, null)
    const enqueue = () => tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'a' }] }, { agent })
    const blocked = await enqueue()
    assert.equal(blocked.code, 'budget_unavailable')
    assert.equal(blocked.dailyBudgetUsd, 1)
    assert.equal(created.length, 0)
    assert.equal(scheduled[0].status, 'active')
    assert.equal((await tools.get('valley_queue').execute({})).summary.active, 1)
    const setBudget = dailyBudgetUsd => tools.get('valley_budget').execute({ dailyBudgetUsd })
    await setBudget(0)
    assert.equal((await enqueue()).scheduledCount, 1)
    await setBudget(null)
    assert.equal((await enqueue()).code, 'budget_unavailable')
    assert.equal(created.length, 1)
  }
})

test('the panel can still load the queue when the Host cannot resolve the meter', async () => {
  const { ctx, tools } = harness({ windows: allDay, dailyBudgetUsd: 1 })
  ctx.get = service => {
    if (service === 'costMeter') throw new Error('meter not available')
  }
  const result = await tools.get('valley_queue').execute({})
  assert.equal(result.summary.budget, null)
  assert.equal(result.summary.active, 0)
  assert.equal((await tools.get('valley_preview').execute({ count: 1 })).admissionRefused.code, 'budget_unavailable')
})

test('a temporary budget protects admission until a real zero reading returns, with no sample required', async () => {
  const costMeter = { getTopSessions: async () => { throw new Error('no history') } }
  const { tools, created } = harness({ windows: allDay, dailyBudgetUsd: 0, maxTasksPerDay: 1 }, { costMeter })
  const enqueue = () => tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'a' }] }, { agent })
  await tools.get('valley_budget').execute({ dailyBudgetUsd: 2 })
  assert.equal((await enqueue()).code, 'budget_unavailable')
  costMeter.getState = async () => ({ today: { cost: 0 } })
  const preview = await tools.get('valley_preview').execute({ count: 1 })
  assert.equal(preview.admissionRefused, null)
  assert.equal(preview.budget.averageRunCostUsd, null)
  assert.equal(preview.budget.spentTodayUsd, 0)
  assert.equal(preview.budget.remainingUsd, 2)
  assert.equal((await enqueue()).scheduledCount, 1)
  assert.equal(created.length, 1)
})

// Drive the real refresh/repair path with a fixed UTC clock and an isolated queue.
const utc = time => Date.parse('2026-11-18T' + time + ':00Z')
const iso = time => new Date(utc(time)).toISOString()
const dayWindows = [{ start: '00:30', end: '08:30' }, { start: '12:00', end: '14:00' }]
function pending(id, time, extra = {}) {
  return { id, title: '【谷价】' + id, scheduledAt: iso(time), status: 'active', ...extra }
}
function delivered(id, time = '07:45', extra = {}) {
  return pending(id, time, {
    status: 'ended',
    lastDelivery: { targetSessionId: id, scheduledAt: iso(time), deliveredAt: iso(time), ...extra },
  })
}
function clockHost({ settings = {}, tasks = [], sessions = [], from = '08:10', services = {} } = {}) {
  let time = utc(from)
  const requests = []
  const sessionController = {
    list: async () => ({ items: sessions }),
    prompt: async req => { requests.push(req) },
  }
  const { ctx, scheduled, updated } = harness({ windows: allDay }, { sessionController, ...services }, tasks)
  const base = testing.resolveConfig({
    timeZone: 'UTC', windowsSource: 'config', windows: dayWindows, repairOnStart: false, ...settings,
  })
  const config = { ...base }
  const monitor = testing.createWindowMonitor(ctx, config, () => time)
  const handle = testing.startConfigRefresh(ctx, config, base, { manual: true, onRefresh: monitor })
  return {
    ctx, config, updated, scheduled, sessionController, requests, ready: handle.ready,
    setTime(value) { time = utc(value) },
    async tick(value) { await handle.ready; time = utc(value); await handle.tick() },
  }
}

test('panel capacity, preview and actual creation agree across adjacent rules', async t => {
  t.mock.method(Date, 'now', () => utc('07:59'))
  const { tools, created } = harness({
    timeZone: 'UTC', windowsSource: 'config', minWindowRemainingSeconds: 900,
    windows: [{ start: '08:00', end: '08:10' }, { start: '08:10', end: '08:20' }],
  })
  const window = await tools.get('valley_window').execute({})
  assert.equal(window.nextValley.capacity, 2)
  const preview = await tools.get('valley_preview').execute({ count: 2 })
  assert.deepEqual(preview.slots.map(slot => slot.at), [iso('08:00'), iso('08:05')])
  await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'a' }, { prompt: 'b' }] }, { agent })
  assert.deepEqual(created.map(task => task.timing.at), [iso('08:00'), iso('08:05')])
})

test('a real closing margin protects pending work even with reminders off', async () => {
  const host = clockHost({ tasks: [
    pending('safe', '08:15'), pending('late', '08:16', { updatedAt: iso('07:00') }),
    pending('paused', '08:17', { status: 'paused' }), delivered('running', '08:18'),
    pending('other', '08:20', { title: 'Not ours' }), pending('reserved', '12:00'),
    pending('received', '08:19', { lastDelivery: { targetSessionId: 'running' } }),
  ], sessions: [{ id: 'running', running: true }] })
  await host.ready
  assert.equal(host.config.windowEndReminder, false)
  assert.equal(host.updated.length, 0)
  await host.tick('08:14')
  assert.deepEqual(host.updated.map(r => r.id), ['late'])
  assert.equal(host.updated[0].patch.timing.at, iso('12:05'))
  assert.equal(host.updated[0].expectedUpdatedAt, iso('07:00'))
  await host.tick('08:25')
  assert.deepEqual(host.requests, [])
  assert.equal(host.updated.length, 1)
  await host.tick('08:30')
  assert.deepEqual(host.updated.map(r => r.id), ['late'])
  assert.equal(host.config.lastRepair.moved, 0)
  assert.equal(host.config.lastRepair.rejected, 1)
  await host.tick('08:31')
  assert.equal(host.updated.length, 1)
})

test('automatic rollover never re-arms a task the Host just paused or delivered', async () => {
  const host = clockHost({ tasks: [pending('paused', '08:17'), pending('sent', '08:22')] })
  await host.ready
  host.ctx.schedule.view = async ({ id }) => id === 'paused'
    ? pending('paused', '08:17', { status: 'paused' })
    : pending('sent', '08:22', { lastDelivery: { targetSessionId: 'live' } })
  await host.tick('08:15')
  assert.deepEqual(host.updated, [])
  assert.equal(host.config.lastRepair.rejected, 2)
})

test('a full upcoming window keeps its reservation and forces rollover farther ahead', async () => {
  for (const repairOnStart of [true, false]) {
    const host = clockHost({
      settings: { maxPerWindow: 1, repairOnStart },
      tasks: [pending('late', '08:23'), pending('reserved', '12:00')],
    })
    await host.tick('08:15')
    assert.deepEqual(host.updated.map(r => r.id), ['late'])
    assert.equal(host.updated[0].patch.timing.at, '2026-11-19T00:30:00.000Z')
    assert.equal(host.scheduled[1].scheduledAt, iso('12:00'))
  }
})

test('price changes apply before the monitor decides whether a reminder is due', async () => {
  let stop = 8.5
  const costMeter = { getLocalState: async () => ({
    config: { peakEnabled: true, peakSchedule: 'daily', peakWindows: [{ start: stop, end: 12 }] },
  }) }
  const host = clockHost({ settings: { windowsSource: 'costMeter', windowEndReminder: true },
    tasks: [delivered('a')], sessions: [{ id: 'a', running: true }], services: { costMeter } })
  await host.ready
  stop = 9
  await host.tick('08:25')
  assert.equal(host.requests.length, 0)
  await host.tick('08:55')
  assert.equal(host.requests.length, 1)
  assert.match(host.requests[0].content[0].text, /09:00:00/)
})

test('sleep across the cutoff requires verification without a late prompt or blind re-arm', async () => {
  const host = clockHost({ tasks: [pending('late', '08:16'), delivered('live')],
    sessions: [{ sessionId: 'live', status: 'busy' }], settings: { windowEndReminder: true } })
  await host.tick('08:40')
  assert.equal(host.updated.length, 0)
  assert.equal(host.config.lastRepair.rejected, 1)
  assert.equal(host.requests.length, 0)
})

test('a user can disable the 15-minute tail without disabling the boundary check', async () => {
  const host = clockHost({ tasks: [pending('late', '08:29')], settings: { minWindowRemainingSeconds: 0 } })
  await host.tick('08:29')
  assert.equal(host.updated.length, 0)
  await host.tick('08:30')
  assert.equal(host.updated.length, 0)
  assert.equal(host.config.lastRepair.rejected, 1)
})

test('only explicitly running sessions delivered in this valley get one queued five-minute notice', async () => {
  const host = clockHost({ settings: { windowEndReminder: true },
    tasks: [delivered('a'), delivered('b'), delivered('idle'), delivered('unknown'), delivered('blank'),
      delivered('early', '00:20'), delivered('future', '08:26'), delivered('later-a', '07:55', { targetSessionId: 'a' }),
      { ...delivered('not-ours'), title: 'Unrelated' },
      delivered('actual', '00:20', { deliveredAt: iso('01:00') })],
    sessions: [{ id: 'a', running: true }, { sessionId: 'b', status: 'agent-busy' },
      { id: 'idle', running: false, state: 'running' }, { id: 'unknown' },
      { id: 'blank', running: true, blank: true }, { id: 'early', running: true },
      { id: 'not-ours', running: true }, { id: 'actual', state: 'busy' }, { id: 'future', running: true }],
  })
  await host.tick('08:24')
  assert.deepEqual(host.requests, [])
  await Promise.all([host.tick('08:25'), host.tick('08:25')])
  assert.deepEqual(host.requests.map(r => r.sessionId), ['a', 'b', 'actual'])
  for (const req of host.requests) {
    assert.equal(req.mode, 'queue')
    assert.equal(req.requestId, 'valley-reminder-' + utc('08:30') + '-' + req.sessionId)
    assert.match(req.content[0].text, /08:30:00.*结束/)
    assert.match(req.content[0].text, /保存工作成果/)
    assert.doesNotMatch(req.content[0].text, /已结束|从此刻起/)
  }
  await host.tick('08:25')
  await host.tick('08:26')
  await host.tick('08:29')
  await host.tick('08:30')
  assert.deepEqual(host.requests.map(r => r.sessionId), ['a', 'b', 'actual'])
  host.scheduled.push(delivered('afternoon-a', '12:15', { targetSessionId: 'a' }))
  await host.tick('13:55')
  assert.deepEqual(host.requests.slice(3).map(r => r.sessionId), ['a'])
})

test('an idle-only, empty, failed or unrecognised session list never turns into a broadcast', async () => {
  const host = clockHost({ settings: { windowEndReminder: true }, tasks: [delivered('a')] })
  const answers = [
    { items: [{ id: 'a', status: 'idle' }] }, { sessions: [] }, { items: [{ id: 'a' }] }, null,
  ]
  host.sessionController.list = async () => {
    if (!answers.length) throw new Error('controller unavailable')
    return answers.shift()
  }
  for (let i = 0; i < 5; i++) await host.tick('08:25')
  assert.equal(answers.length, 0)
  assert.equal(host.requests.length, 0)
})

test('timeouts do not retry a possibly accepted reminder or block another session', async () => {
  const host = clockHost({ settings: { windowEndReminder: true }, tasks: [delivered('a'), delivered('b')] })
  host.sessionController.list = async () => ({ data: { sessions: [
    { sessionId: 'a', status: 'running' }, { sessionId: 'b', status: 'running' },
  ] } })
  const prompted = []
  host.sessionController.prompt = async req => {
    prompted.push(req.sessionId)
    if (req.sessionId === 'a') throw new Error('timeout')
  }
  await host.tick('08:25')
  await host.tick('08:25')
  assert.deepEqual(prompted, ['a', 'b'])
})

test('no delayed notification after loading late or crossing the end during a slow session read', async () => {
  const opts = { settings: { windowEndReminder: true }, tasks: [delivered('a')], sessions: [{ id: 'a', running: true }] }
  const late = clockHost({ ...opts, from: '08:26' })
  await late.tick('08:29')
  assert.equal(late.requests.length, 0)
  const slept = clockHost(opts)
  await slept.tick('08:29')
  assert.equal(slept.requests.length, 0)
  const slow = clockHost(opts)
  slow.sessionController.list = async () => {
    slow.setTime('08:31')
    return { items: opts.sessions }
  }
  await slow.tick('08:25')
  assert.equal(slow.requests.length, 0)
})

test('continuous and overlapping cheap windows only remind at the true transition', async () => {
  const host = clockHost({ settings: {
    windowEndReminder: true,
    windows: [{ start: '22:00', end: '00:00', dates: ['2026-11-17'] },
      { start: '00:00', end: '08:30' }, { start: '08:30', end: '10:00' }, { start: '09:45', end: '11:00' }],
  }, tasks: [delivered('a', '07:00', { deliveredAt: '2026-11-17T23:45:00Z' }), pending('valid', '08:28')],
    sessions: [{ id: 'a', running: true }] })
  await host.tick('08:25')
  await host.tick('08:30')
  await host.tick('09:55')
  assert.equal(host.requests.length, 0)
  assert.equal(host.updated.length, 0)
  await host.tick('10:55')
  assert.deepEqual(host.requests.map(r => r.sessionId), ['a'])
  assert.equal(host.updated.length, 0)
  const always = clockHost({ settings: { windowEndReminder: true, windows: allDay },
    tasks: [delivered('a'), pending('b', '23:58')], sessions: [{ id: 'a', running: true }] })
  await always.tick('23:55')
  assert.equal(always.requests.length, 0)
  assert.equal(always.updated.length, 0)
})

test('an unavailable automatic price table suppresses messages while manual scheduling still works', async () => {
  const host = clockHost({ settings: { windowEndReminder: true, windowsSource: 'costMeter' },
    tasks: [delivered('a'), pending('late', '08:26')], sessions: [{ id: 'a', running: true }] })
  await host.tick('08:25')
  assert.equal(host.config.peakSource, 'unavailable')
  assert.equal(host.updated.length, 1)
  assert.equal(host.requests.length, 0)
})

/** Build a fake IncomingMessage carrying one JSON body. */
function fakeRequest({ method = 'GET', url = '/api/valley-queue/state', body, remoteAddress = '127.0.0.1', headers = {} } = {}) {
  const request = body === undefined
    ? Readable.from([])
    : Readable.from([Buffer.from(JSON.stringify(body))])
  request.method = method
  request.url = url
  request.headers = headers
  request.socket = { remoteAddress }
  return request
}

/** Build a fake ServerResponse that records status, headers, and body. */
function fakeResponse() {
  const record = { status: 0, headers: {}, body: '' }
  return {
    record,
    writeHead(status, headers) {
      record.status = status
      record.headers = headers ?? {}
    },
    end(body) {
      record.body = typeof body === 'string' ? body : String(body ?? '')
    },
  }
}

/** The panel handlers take the same tool objects the registry holds, keyed by role. */
function apiOf(tools) {
  return {
    window: tools.get('valley_window'),
    enqueue: tools.get('valley_enqueue'),
    cancel: tools.get('valley_cancel'),
    queue: tools.get('valley_queue'),
    pause: tools.get('valley_pause'),
    resume: tools.get('valley_resume'),
    preview: tools.get('valley_preview'),
    repair: tools.get('valley_repair'),
    options: tools.get('valley_options'),
    budget: tools.get('valley_budget'),
    retask: tools.get('valley_retask'),
  }
}

function followupHarness(settings = {}, services = {}) {
  const source = {
    ...delivered('source', '07:45', { targetSessionId: 'original' }),
    kind: 'at', prompt: 'Earlier turn', target: { kind: 'new', create: {} },
  }
  const request = {
    id: source.id, sessionId: 'original', deliveredAt: source.lastDelivery.deliveredAt,
    requestId: 'followup-test-001', mode: 'now', prompt: 'Continue the analysis',
  }
  const original = structuredClone(source)
  const prompts = []
  const archived = []
  const createdSessions = []
  const registry = { archivedSessionIds: [], archiveSession: async id => archived.push(id) }
  const controller = {
    list: async () => ({ items: [{ sessionId: 'original', running: true, blank: false }] }),
    state: async () => ({ cursor: 8, active: true, running: true, queue: [], pendingInput: [] }),
    prompt: async payload => { prompts.push(payload); return { accepted: true } },
    create: async payload => { createdSessions.push(payload); return { sessionId: 'replacement' } },
  }
  const options = { windows: allDay, windowsSource: 'config', repairOnStart: false, ...settings }
  const host = harness(options, { workspaceRegistry: registry, sessionController: controller, ...services }, [source])
  const config = testing.resolveConfig(options)
  const api = apiOf(host.tools)
  const post = async (path, body) => {
    const res = fakeResponse()
    const req = fakeRequest({ method: 'POST', url: '/api/valley-queue/' + path, body })
    await testing.handleHttp(config, api, req, res, host.ctx)
    assert.equal(res.record.status, 200)
    return JSON.parse(res.record.body)
  }
  const submit = overrides => post('followup', { ...request, ...overrides })
  return { ...host, post, submit, source, original, request, prompts, archived, createdSessions, controller, registry }
}

test('ordinary panel submission shares an in-flight receipt, but distinct requests can have the same instructions', async () => {
  const h = followupHarness()
  const body = { requestId: 'new-request-12345', tasks: [{ prompt: 'first task' }] }
  const enqueue = (input = body) => h.post('enqueue', input)
  const [first, second] = await Promise.all([enqueue(), enqueue()])
  assert.equal(first.ok, true)
  assert.deepEqual(second, first)
  assert.deepEqual(await enqueue(), first)
  assert.equal(h.created.length, 1)
  assert.equal((await enqueue({ ...body, tasks: [{ prompt: 'other' }] })).result.code, 'invalid_input')
  assert.equal((await enqueue({ ...body, requestId: '' })).result.code, 'invalid_input')
  assert.equal((await enqueue({ ...body, requestId: 'new-request-12346' })).ok, true)
  assert.equal((await enqueue({ tasks: body.tasks })).ok, true)
  assert.equal(h.created.length, 3)
  const independent = followupHarness()
  assert.equal((await independent.post('enqueue', body)).ok, true)
  assert.equal(independent.created.length, 1)
})

test('an ordinary sparse creation receipt must resolve to the requested reservation before success', async () => {
  for (const change of [null, 'missing', 'target', 'time', 'title', 'prompt', 'delivered']) {
    const h = followupHarness()
    const create = h.ctx.schedule.create
    h.ctx.schedule.create = async request => {
      const entry = await create(request)
      if (change === 'target') entry.target = { kind: 'session', sessionId: 'unrelated' }
      if (change === 'time') entry.scheduledAt = iso('07:00')
      if (change === 'title') entry.title = '【谷价】another task'
      if (change === 'prompt') entry.prompt = 'another instruction'
      if (change === 'delivered') entry.lastDelivery = { targetSessionId: 'other' }
      if (change !== 'missing') h.scheduled.push(entry)
      return { id: entry.id }
    }
    const submit = () => h.post('enqueue', { requestId: 'check-receipt-0001', tasks: [{ prompt: 'check once' }] })
    const reply = await submit()
    assert.equal(reply.ok, change === null, change)
    if (change) {
      assert.equal(reply.result.code, 'create_unconfirmed')
      assert.deepEqual(reply.result.unscheduled, [])
    }
    assert.deepEqual(await submit(), reply)
    assert.equal(h.created.length, 1)
    assert.equal(h.updated.length, 0)
  }
})

test('a scheduled follow-up verifies the original intent even if the Host rewrites its input', async () => {
  for (const change of ['id', 'time', 'status', 'destination']) {
    const h = followupHarness()
    const create = h.ctx.schedule.create
    h.ctx.schedule.create = async request => {
      if (change === 'destination') request.target.sessionId = 'another-session'
      const entry = await create(request)
      if (change === 'id') entry.id = h.source.id
      if (change === 'time') entry.scheduledAt = iso('07:01')
      if (change === 'status') entry.status = 'ended'
      return entry
    }
    const reply = await h.submit({ mode: 'valley' })
    assert.equal(reply.result.code, 'followup_uncertain', change)
    assert.deepEqual(await h.submit({ mode: 'valley' }), reply)
    assert.equal(h.created.length, 1)
  }
})

test('a failed schedule read before creation does not permanently block a safe retry', async () => {
  const h = followupHarness()
  const list = h.ctx.schedule.list
  h.ctx.schedule.list = async () => { throw new Error('temporary read failure') }
  const submit = () => h.post('enqueue', { requestId: 'retry-failed-list-001', tasks: [{ prompt: 'book once' }] })
  const refusal = await submit()
  assert.equal(refusal.result.code, 'schedule_failed')
  assert.deepEqual(h.created, [])
  h.ctx.schedule.list = list
  const success = await submit()
  assert.equal(success.ok, true)
  assert.deepEqual(await submit(), success)
  assert.equal(h.created.length, 1)
})

test('a lost ordinary reservation response cannot create a second booking under the same request id', async () => {
  const h = followupHarness()
  const body = { requestId: 'lost-receipt-123', tasks: [{ prompt: 'book only once' }] }
  const create = h.ctx.schedule.create
  h.ctx.schedule.create = async request => {
    h.scheduled.push(await create(request))
    throw new Error('response lost after write')
  }
  const first = await h.post('enqueue', body)
  assert.equal(first.result.code, 'create_unconfirmed')
  assert.deepEqual(await h.post('enqueue', body), first)
  assert.equal(h.created.length, 1)
})

test('a confirmed failed creation with nothing committed can be retried after the Host recovers', async () => {
  const h = followupHarness()
  const body = { requestId: 'retry-after-failure', tasks: [{ prompt: 'try again' }] }
  const create = h.ctx.schedule.create
  h.ctx.schedule.create = async () => ({ code: 'temporarily_unavailable' })
  assert.equal((await h.post('enqueue', body)).result.code, 'schedule_failed')
  h.ctx.schedule.create = create
  assert.equal((await h.post('enqueue', body)).ok, true)
  assert.equal(h.created.length, 1)
})

test('attachment checks return only ordered local file status and reject cross-site requests', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'valley-files-'))
  const file = join(dir, '附件.md')
  await writeFile(file, 'private file contents')
  t.after(async () => { await unlink(file); await rmdir(dir) })
  const { send } = queueSettingsFixture()
  assert.equal((await send()).canCheckFiles, true)
  const paths = [file, join(dir, 'missing.txt'), dir, '../relative', '//remote.invalid/path', file]
  assert.deepEqual(await send('check-files', { paths }), {
    ok: true, results: ['ok', 'missing', 'unreadable', 'unreadable', 'unreadable', 'ok'],
  })
  for (const input of [[42], [file + '\n'], Array(65).fill(file)]) {
    assert.equal((await send('check-files', { paths: input })).error, 'invalid_input')
  }
  for (const options of [{ remoteAddress: '10.0.0.1' }, { headers: { 'sec-fetch-site': 'cross-site' } }]) {
    const res = fakeResponse()
    await testing.handleHttp({}, {}, fakeRequest({
      method: 'POST', url: '/api/valley-queue/check-files', body: { paths }, ...options,
    }), res)
    assert.equal(res.record.status, 403)
  }
})

test('upgrading a 0.15.1 pinned task with a leading arrow keeps it editable as an ordinary task', async () => {
  const controller = fakeController()
  const original = {
    kind: 'at', id: 'legacy-1', title: '【谷价】↪ review ·[deepseek/deepseek-chat]',
    status: 'active', scheduledAt: new Date(Date.now() + 3600000).toISOString(),
    prompt: 'review', target: { kind: 'session', sessionId: 'legacy-session' },
  }
  const { tools } = harness({ windows: allDay }, {
    sessionController: controller, permissionPresets: fakePermissions(), sessions: { get: id => ({ id }) },
  }, [original])
  const item = (await tools.get('valley_queue').execute({ active: false, detail: true })).items[0]
  assert.equal(item.followup, undefined)
  assert.equal(item.editTitle, '↪ review')
  assert.equal(item.model, 'deepseek/deepseek-chat')
  const result = await tools.get('valley_retask').execute({ id: original.id, model: 'deepseek/deepseek-reasoner' })
  assert.equal(result.code, undefined)
  assert.equal(original.title, '【谷价】↪ review ·[deepseek/deepseek-reasoner]')
  const spoof = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'review', title: 'new ·[↪]' }] })
  assert.equal(spoof.code, 'invalid_title')
})

test('immediate follow-up queues one message in the delivered conversation, even under concurrent replay', async () => {
  const h = followupHarness()
  const [first, duplicate] = await Promise.all([h.submit(), h.submit()])
  assert.deepEqual(first, { ok: true, result: { mode: 'now', accepted: true } })
  assert.deepEqual(duplicate, first)
  assert.deepEqual(await h.submit(), first)
  assert.equal((await h.submit({ mode: 'valley' })).result.code, 'invalid_input')
  assert.equal((await h.submit({ prompt: 'A different request' })).result.code, 'invalid_input')
  assert.deepEqual(h.prompts, [{
    sessionId: 'original', requestId: 'valley-followup-' + h.request.requestId,
    mode: 'queue', content: [{ type: 'text', text: h.request.prompt }],
  }])
  assert.deepEqual(h.scheduled, [h.original])
  assert.deepEqual([...h.created, ...h.createdSessions, ...h.updated, ...h.archived], [])
})

test('follow-up requires a valid request and the exact original receipt, including after a concurrent change', async () => {
  const h = followupHarness()
  for (const invalid of [
    { prompt: ' ' }, { mode: 'steer' }, { requestId: 'short' }, { deliveredAt: 'invalid' },
    { sessionId: '' }, { id: 12 }, { title: 12 },
  ]) assert.equal((await h.submit(invalid)).result.code, 'invalid_input')
  for (const forged of [
    { id: 'foreign' }, { sessionId: 'other' }, { deliveredAt: iso('07:46') },
  ]) assert.equal((await h.submit(forged)).result.code, 'followup_changed')
  const receipt = h.source.lastDelivery
  for (const change of [
    { title: 'Another scheduler' }, { status: 'active' }, { lastDelivery: undefined },
    { status: 'paused', lastDelivery: undefined, target: { kind: 'session', sessionId: 'original' } },
  ]) {
    Object.assign(h.source, h.original, change)
    assert.equal((await h.submit({ mode: 'valley' })).result.code, 'followup_changed')
  }
  Object.assign(h.source, h.original)
  h.ctx.schedule.view = async () => ({ ...h.source, lastDelivery: { ...receipt, targetSessionId: 'replaced' } })
  assert.equal((await h.submit()).result.code, 'followup_changed')
  assert.deepEqual([...h.prompts, ...h.created, ...h.createdSessions], [])
})

test('follow-up blocks missing, archived, delegated and unconfirmed targets without opening a replacement', async () => {
  const h = followupHarness()
  h.registry.archivedSessionIds.push('original')
  assert.equal((await h.submit()).result.code, 'followup_unavailable')
  h.registry.archivedSessionIds.length = 0
  h.controller.list = async () => ({ items: [{ sessionId: 'original', origin: 'subagent' }] })
  assert.equal((await h.submit({ mode: 'valley' })).result.code, 'followup_unavailable')
  h.controller.list = async () => ({ items: [] })
  assert.equal((await h.submit()).result.code, 'followup_unconfirmed')
  h.controller.state = async () => { throw Object.assign(new Error(), { code: 'session/not-found' }) }
  assert.equal((await h.submit()).result.code, 'followup_unavailable')
  assert.deepEqual([...h.prompts, ...h.created, ...h.createdSessions], [])
})

test('an uncertain follow-up cannot be resubmitted automatically in either delivery mode', async () => {
  for (const mode of ['now', 'valley']) {
    const h = followupHarness()
    let count = 0
    const loseReceipt = async () => { count++; throw new Error('response lost after admission') }
    if (mode === 'now') h.controller.prompt = loseReceipt
    else h.ctx.schedule.create = loseReceipt
    const result = await h.submit({ mode })
    assert.deepEqual(result, { ok: false, result: { code: 'followup_uncertain' } })
    assert.deepEqual(await h.submit({ mode }), result)
    assert.equal(count, 1)
    assert.deepEqual(h.scheduled, [h.original])
  }
})

test('a scheduled follow-up verifies a sparse creation receipt and never retries a wrong or unknown target', async () => {
  for (const sessionId of ['original', 'other', null]) {
    const h = followupHarness()
    const schedule = h.ctx.schedule
    const create = schedule.create
    schedule.create = async request => {
      const entry = await create(request)
      if (sessionId) h.scheduled.push({ ...entry, target: { kind: 'session', sessionId } })
      return { id: entry.id }
    }
    const send = () => h.submit({ mode: 'valley' })
    const reply = await send()
    assert.equal(reply.ok, sessionId === 'original')
    if (!reply.ok) assert.equal(reply.result.code, 'followup_uncertain')
    assert.deepEqual(await send(), reply)
    assert.equal(h.created.length, 1)
    assert.deepEqual([...h.prompts, ...h.createdSessions, ...h.updated, ...h.archived], [])
  }
})

test('off-peak follow-up books the existing Session once and permits only text changes before cancellation', async () => {
  const h = followupHarness()
  h.controller.state = async () => ({ cursor: 8, active: false, running: false, queue: null, pendingInput: [] })
  h.controller.list = async () => ({ items: [{ sessionId: 'original', running: false, blank: false }] })
  const follow = () => h.submit({ mode: 'valley', title: 'Review results' })
  const [first, duplicate] = await Promise.all([follow(), follow()])
  assert.equal(first.ok, true)
  assert.equal(first.result.mode, 'valley')
  assert.ok(first.result.scheduledAtLocal)
  assert.deepEqual(duplicate, first)
  assert.equal(h.created.length, 1)
  const [reservation] = h.created
  assert.deepEqual(reservation.target, { kind: 'session', sessionId: 'original' })
  assert.equal(reservation.timing.kind, 'at')
  assert.equal(first.result.scheduledAt, reservation.timing.at)
  assert.ok(Date.parse(reservation.timing.at) > Date.now())
  assert.equal(reservation.prompt, h.request.prompt)
  const id = first.result.id
  const task = {
    id, kind: 'at', title: reservation.title, status: 'active', updatedAt: 'v1',
    scheduledAt: reservation.timing.at, target: reservation.target, prompt: reservation.prompt,
  }
  h.scheduled.push(task)
  const item = async () => (await h.tools.get('valley_queue').execute({ active: false, detail: true })).items.find(row => row.id === id)
  assert.equal((await item()).followup, true)
  assert.equal((await item()).editTitle, 'Review results')
  const edit = await h.post('retask', { id, expectedUpdatedAt: 'v1', title: 'Updated', prompt: 'Next step' })
  assert.equal(edit.result.changed, true)
  assert.equal((await item()).editTitle, 'Updated')
  assert.equal((await item()).followup, true)
  assert.equal(task.prompt, 'Next step')
  assert.deepEqual(task.target, { kind: 'session', sessionId: 'original' })
  // Reload without the original delivery. The shared session must remain protected.
  const restored = harness({ windows: allDay }, {}, [structuredClone(task)])
  const details = await restored.tools.get('valley_queue').execute({ active: false, detail: true })
  assert.equal(details.items[0].followup, true)
  assert.equal(details.items[0].editTitle, 'Updated')
  assert.equal((await restored.tools.get('valley_retask').execute({ id, model: 'sample/model' })).code, 'followup_identity')
  for (const fields of [{ model: 'sample/model' }, { permission: 'read-only' }]) {
    assert.equal((await h.post('retask', { id, ...fields })).result.code, 'followup_identity')
  }
  assert.equal(h.updated.length, 1)
  assert.equal((await h.post('cancel', { ids: [id] })).ok, true)
  assert.deepEqual(h.scheduled, [h.original])
  assert.deepEqual([...h.createdSessions, ...h.archived, ...h.prompts], [])
})

test('both follow-up modes enforce daily spend, including when no per-run sample exists', async () => {
  for (const mode of ['now', 'valley']) {
    let cost
    const costMeter = { getState: async () => ({ today: { cost } }) }
    const h = followupHarness({ dailyBudgetUsd: 5 }, { costMeter })
    assert.equal((await h.submit({ mode })).result.code, 'budget_unavailable')
    cost = 5
    assert.equal((await h.submit({ mode })).result.code, 'budget_exceeded')
    assert.equal(h.prompts.length + h.created.length, 0)
    cost = 3
    assert.equal((await h.submit({ mode })).ok, true)
    assert.equal(h.prompts.length + h.created.length, 1)
  }
})

test('queue seats apply only to scheduled follow-ups while both modes count towards daily limits', async () => {
  const h = followupHarness({ maxQueued: 1 })
  assert.equal((await h.submit({ mode: 'valley', expectedPricing: 'expired' })).result.code, 'pricing_changed')
  h.scheduled.push(pending('other', '09:00'))
  assert.equal((await h.submit({ mode: 'valley' })).result.code, 'queue_full')
  assert.equal((await h.submit()).ok, true)
  assert.equal(h.created.length, 0)
  for (const mode of ['now', 'valley']) {
    const capped = followupHarness({ maxTasksPerDay: 1 })
    assert.equal((await capped.submit({ mode })).ok, true)
    assert.equal((await capped.submit({ mode, requestId: 'followup-test-002' })).result.code, 'daily_limit')
    assert.equal(capped.prompts.length + capped.created.length, 1)
  }
})

test('a panel budget enables the guard even when the configured limit is zero', async t => {
  const costMeter = { getState: async () => ({ today: { cost: 1 } }) }
  const { tools, created } = harness({ windows: allDay }, { costMeter })
  t.after(() => tools.get('valley_budget').execute({ dailyBudgetUsd: null }))
  const response = fakeResponse()
  await testing.handleHttp(testing.resolveConfig({}), apiOf(tools), fakeRequest({
    method: 'POST', url: '/api/valley-queue/budget', body: { dailyBudgetUsd: 1 },
  }), response)
  assert.equal(response.record.status, 200)
  assert.equal(JSON.parse(response.record.body).result.dailyBudgetUsd, 1)
  const preview = await tools.get('valley_preview').execute({ count: 1 })
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'one' }] }, { agent })
  assert.equal(result.code, 'budget_exceeded')
  assert.equal(result.dailyBudgetUsd, 1)
  assert.equal(preview.admissionRefused?.message, result.message)
  assert.equal(created.length, 0)
  const state = await tools.get('valley_window').execute({})
  assert.equal(state.policy.dailyBudgetUsd, 1)
  assert.equal(state.budget.remainingUsd, 0)
  assert.equal((await tools.get('valley_queue').execute({})).summary.budget.dailyBudgetUsd, 1)
})

test('changing, disabling and resetting the budget affects both preview and enqueue', async t => {
  const costMeter = {
    getState: async () => ({ today: { cost: 1 } }),
    getTopSessions: async () => ({ sessions: [{ id: 'prior', cost: 2 }] }),
  }
  const { tools, created } = harness({ windows: allDay, dailyBudgetUsd: 2 }, { costMeter }, [{
    id: 'old', title: '【谷价】old', status: 'ended', lastDelivery: { targetSessionId: 'prior' },
  }])
  const setBudget = dailyBudgetUsd => tools.get('valley_budget').execute({ dailyBudgetUsd })
  t.after(() => setBudget(null))
  for (const [override, limit, refused] of [[3, 3, false], [1.5, 1.5, true], [0, 0, false], [null, 2, true]]) {
    assert.equal((await setBudget(override)).dailyBudgetUsd, limit)
    const preview = await tools.get('valley_preview').execute({ count: 1 })
    const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'one' }] }, { agent })
    assert.equal(preview.admissionRefused?.code, refused ? 'budget_exceeded' : undefined)
    assert.equal(result.code, preview.admissionRefused?.code)
    assert.equal((await tools.get('valley_window').execute({})).policy.dailyBudgetUsd, limit)
    if (refused) {
      assert.equal(result.dailyBudgetUsd, limit)
      assert.ok(result.message.includes('dailyBudgetUsd ' + limit.toFixed(2)))
    }
  }
  assert.equal(created.length, 2)
})

test('an override stays local to the plugin instance and survives invalid input', async t => {
  const first = harness({ dailyBudgetUsd: 4 }).tools.get('valley_budget')
  const second = harness({ dailyBudgetUsd: 8 }).tools.get('valley_budget')
  t.after(() => first.execute({ dailyBudgetUsd: null }))
  await first.execute({ dailyBudgetUsd: 2 })
  assert.equal((await second.execute()).dailyBudgetUsd, 8)
  for (const dailyBudgetUsd of [-1, Infinity, NaN, '0']) {
    assert.equal((await first.execute({ dailyBudgetUsd })).code, 'invalid_input')
    assert.equal((await first.execute()).dailyBudgetUsd, 2)
  }
  assert.equal((await first.execute({ dailyBudgetUsd: null })).dailyBudgetUsd, 4)
})

test('the panel rejects invalid amounts without clearing the effective budget', async () => {
  const { tools } = harness({ dailyBudgetUsd: 4 })
  const response = fakeResponse()
  await testing.handleHttp(testing.resolveConfig({}), apiOf(tools), fakeRequest({
    method: 'POST', url: '/api/valley-queue/budget', body: { dailyBudgetUsd: -1 },
  }), response)
  assert.equal(response.record.status, 400)
  assert.equal(JSON.parse(response.record.body).error, 'invalid_input')
  assert.equal((await tools.get('valley_budget').execute()).dailyBudgetUsd, 4)
})

test('one cold panel read sends the real queue before independent optional services finish', async () => {
  const counts = { list: 0, spend: 0, sessions: 0, history: 0, choices: 0 }
  const gate = {}
  const delayed = (name, data) => {
    counts[name]++
    return new Promise(resolve => { gate[name] = () => resolve(data) })
  }
  const services = {
    modelController: { catalog: () => delayed('choices', { groups: [] }) },
    sessionController: { list: () => delayed('sessions', { items: [{ id: 'done', running: false, blank: false }] }) },
    costMeter: {
      getState: () => delayed('spend', { today: { cost: 0 } }),
      getTopSessions: () => delayed('history', { sessions: [{ id: 'done', cost: 0.12 }] }),
    },
  }
  const settings = { windowsSource: 'config', windows: allDay, dailyBudgetUsd: 2, cwd: 'D:/plugin', defaultModel: 'test/one', defaultPermission: 'read-only' }
  const { ctx, tools, scheduled } = harness(settings, services, [delivered('done')])
  ctx.schedule.list = async () => { counts.list++; return { items: scheduled, total: scheduled.length } }
  const req = fakeRequest({ headers: { accept: 'application/x-ndjson, application/json' } })
  const response = fakeResponse()
  const parts = []
  response.write = chunk => { parts.push(JSON.parse(chunk)); return true }
  const finished = testing.handleHttp(testing.resolveConfig(settings), apiOf(tools), req, response, ctx)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(parts.length, 1)
  assert.equal(parts[0].queue.items[0].id, 'done')
  assert.equal(parts[0].window.policy.dailyBudgetUsd, 2)
  assert.equal(parts[0].queue.summary.budget, null)
  assert.deepEqual(parts[0].taskDefaults, { cwd: 'D:/plugin', model: 'test/one', permission: 'read-only' })
  assert.deepEqual(counts, { list: 1, spend: 1, sessions: 1, history: 1, choices: 1 })
  gate.sessions()
  gate.history()
  gate.spend()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(parts[1].costs.estimate.costUsd, 0.12)
  assert.equal(parts[1].costs.budget.spentTodayUsd, 0)
  assert.equal(parts[1].costs.receipts[0][1].state, 'done')
  gate.choices()
  await finished
  assert.deepEqual(parts[2].choices.models, [])
  assert.equal(parts.length, 3)
})

test('a JSON panel read keeps the original shape, sharing one schedule and spending snapshot', async () => {
  let schedules = 0
  let totals = 0
  const settings = { windowsSource: 'config', dailyBudgetUsd: 5 }
  const { ctx, tools, scheduled } = harness(settings, {
    costMeter: {
      getState: async () => ({ today: { cost: ++totals } }),
      getTopSessions: async () => ({ sessions: [{ id: 'done', cost: 0.24 }] }),
    },
  }, [delivered('done')])
  ctx.schedule.list = async () => { schedules++; return { items: scheduled } }
  const response = fakeResponse()
  await testing.handleHttp(testing.resolveConfig(settings), apiOf(tools), fakeRequest(), response, ctx)
  assert.equal(schedules, 1)
  assert.equal(totals, 1)
  const state = JSON.parse(response.record.body)
  assert.equal(state.window.budget.spentTodayUsd, 1)
  assert.deepEqual(state.window.budget, state.queue.summary.budget)
  assert.equal(state.queue.items[0].receipt.costUsd, 0.24)
  assert.equal(state.queue.estimate.costUsd, 0.24)
  assert.equal(state.choices.models, null)
})

test('automatic panel reads use the local ledger while manual refresh and admission still use the full meter', async () => {
  const settings = { windowsSource: 'config', windows: allDay, dailyBudgetUsd: 5 }
  const calls = []
  const { ctx, tools, created } = harness(settings, { costMeter: {
    async getLocalState() { calls.push('local'); return { today: { cost: 0 } } },
    async getState() { calls.push('full'); return { today: { cost: 5 } } },
  } })
  const read = async headers => {
    const response = fakeResponse()
    await testing.handleHttp(testing.resolveConfig(settings), apiOf(tools), fakeRequest({ headers }), response, ctx)
    return JSON.parse(response.record.body).window.budget.spentTodayUsd
  }
  assert.equal(await read(), 0)
  assert.deepEqual(calls, ['local'])
  assert.equal(await read({ 'x-valley-refresh': '1' }), 5)
  assert.equal((await tools.get('valley_queue').execute({})).summary.budget.spentTodayUsd, 5)
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'one' }] }, { agent })
  assert.equal(result.code, 'budget_exceeded')
  assert.equal(created.length, 0)
  assert.deepEqual(calls, ['local', 'full', 'full', 'full'])
})

test('unavailable or invalid local totals fall back to the full meter for panel reads', async () => {
  const settings = { windowsSource: 'config', windows: allDay, dailyBudgetUsd: 5 }
  for (const value of [undefined, -1, NaN, '2.5', new Error('unavailable')]) {
    const calls = []
    const { ctx, tools } = harness(settings, { costMeter: {
      async getLocalState() {
        calls.push('local')
        if (value instanceof Error) throw value
        return { today: { cost: value } }
      },
      async getState() { calls.push('full'); return { today: { cost: 1.5 } } },
    } })
    const response = fakeResponse()
    await testing.handleHttp(testing.resolveConfig(settings), apiOf(tools), fakeRequest(), response, ctx)
    assert.deepEqual(calls, ['local', 'full'])
    assert.equal(JSON.parse(response.record.body).queue.summary.budget.remainingUsd, 3.5)
  }
})

test('a stalled catalog or bill cannot keep a panel response open indefinitely', async t => {
  const held = () => new Promise(() => {})
  const settings = { windowsSource: 'config', windows: allDay, dailyBudgetUsd: 5 }
  const { ctx, tools } = harness(settings, {
    modelController: { catalog: held },
    costMeter: { getState: held },
  })
  const original = globalThis.setTimeout
  const deadlines = []
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms !== 4_000) return original(fn, ms, ...args)
    deadlines.push(fn)
    return { unref() {} }
  })
  const response = fakeResponse()
  const reading = testing.handleHttp(testing.resolveConfig(settings), apiOf(tools), fakeRequest(), response, ctx)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(deadlines.length, 2)
  for (const finish of deadlines) finish()
  await reading
  const state = JSON.parse(response.record.body)
  assert.equal(state.window.policy.dailyBudgetUsd, 5)
  assert.equal(state.queue.summary.budget, null)
  assert.equal(state.queue.costsUnavailable, true)
  assert.equal(state.choices, null)
})

test('empty and undelivered queues skip receipts, and missing optional services leave state usable', async () => {
  let receipts = 0
  const settings = { windowsSource: 'config', windows: allDay }
  const { ctx, tools, scheduled } = harness(settings)
  ctx.get = name => {
    if (name === 'sessionController') return { list() { receipts++; return {} } }
    if (name === 'costMeter') return { getTopSessions() { receipts++; return {} } }
    throw new Error('not mounted')
  }
  for (const size of [0, 1]) {
    if (size) scheduled.push(pending('waiting', '00:31'))
    const response = fakeResponse()
    await testing.handleHttp(testing.resolveConfig(settings), apiOf(tools), fakeRequest(), response, ctx)
    const payload = JSON.parse(response.record.body)
    assert.equal(payload.ok, true)
    assert.equal(payload.queue.total, size)
    assert.deepEqual(payload.workspaces, [])
    assert.equal(payload.choices.permissions, null)
    assert.equal(receipts, 0)
  }
})

test('panel state endpoint reports the window and the queue', async () => {
  const { tools, ctx } = harness({})
  const config = testing.resolveConfig({})
  const response = fakeResponse()
  await testing.handleHttp(config, apiOf(tools), fakeRequest(), response, ctx)
  assert.equal(response.record.status, 200)
  const payload = JSON.parse(response.record.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.window.timeZone, 'Asia/Shanghai')
  assert.deepEqual(payload.queue.summary, {
    active: 0, paused: 0, ended: 0, maxQueued: 40, budget: null,
  })
  assert.equal('nextSlot' in payload.queue, true)
  // The panel strips the queue prefix from row titles and reads instruction
  // text to show a task before it fires, so /state must carry both.
  assert.equal(payload.queue.titlePrefix, '\u3010\u8c37\u4ef7\u3011')
})

test('panel endpoints refuse a non-local caller', async () => {
  const { tools, created } = harness({ windows: allDay })
  const config = testing.resolveConfig({ windows: allDay })
  const response = fakeResponse()
  await testing.handleHttp(config, apiOf(tools), fakeRequest({
    method: 'POST',
    url: '/api/valley-queue/enqueue',
    body: { tasks: [{ prompt: 'x' }] },
    remoteAddress: '10.0.0.5',
  }), response)
  assert.equal(response.record.status, 403)
  assert.equal(created.length, 0)
})

test('panel pause endpoint flips a queued task', async () => {
  const { tools, scheduled, updated } = harness({})
  scheduled.push({ id: 'q1', title: '【谷价】alpha', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', updatedAt: '2026-11-17T00:00:00.000Z', target: { kind: 'new', create: {} } })
  const config = testing.resolveConfig({})
  const response = fakeResponse()
  await testing.handleHttp(config, apiOf(tools), fakeRequest({
    method: 'POST',
    url: '/api/valley-queue/pause',
    body: { ids: ['q1'] },
  }), response)
  assert.equal(response.record.status, 200)
  const payload = JSON.parse(response.record.body)
  assert.equal(payload.ok, true)
  assert.deepEqual(payload.result.changed, ['q1'])
  assert.deepEqual(updated.map(entry => [entry.id, entry.patch.active]), [['q1', false]])
})

test('panel write endpoints refuse an empty id list with 400', async () => {
  const { tools } = harness({})
  const config = testing.resolveConfig({})
  for (const endpoint of ['cancel', 'pause', 'resume']) {
    const response = fakeResponse()
    await testing.handleHttp(config, apiOf(tools), fakeRequest({
      method: 'POST',
      url: `/api/valley-queue/${endpoint}`,
      body: { ids: [] },
    }), response)
    assert.equal(response.record.status, 400)
    assert.match(JSON.parse(response.record.body).error, /at least one/)
  }
})

test('panel enqueue endpoint arms a task through the shared tool', async () => {
  const { tools, created } = harness({ windows: allDay })
  const config = testing.resolveConfig({ windows: allDay })
  const response = fakeResponse()
  await testing.handleHttp(config, apiOf(tools), fakeRequest({
    method: 'POST',
    url: '/api/valley-queue/enqueue',
    body: { tasks: [{ prompt: 'panel task', title: 'from panel' }] },
  }), response)
  assert.equal(response.record.status, 200)
  const payload = JSON.parse(response.record.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.result.scheduled.length, 1)
  assert.equal(created.length, 1)
  assert.equal(created[0].title, '【谷价】from panel')
})

test('panel tasks without a title use the first prompt line and keep the complete instructions', async () => {
  const { tools, created } = harness({ windows: allDay })
  const config = testing.resolveConfig({ windows: allDay })
  const response = fakeResponse()
  const prompt = '整理周报\n按项目分组'
  await testing.handleHttp(config, apiOf(tools), fakeRequest({
    method: 'POST',
    url: '/api/valley-queue/enqueue',
    body: { tasks: [{ prompt }] },
  }), response)
  assert.equal(JSON.parse(response.record.body).ok, true)
  assert.equal(created[0].title, '【谷价】整理周报')
  assert.equal(created[0].prompt, prompt)
})

test('panel cancel endpoint deletes a queued task', async () => {
  const { tools, scheduled } = harness({})
  scheduled.push({ id: 'q1', title: '【谷价】alpha', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', target: { kind: 'new', create: {} } })
  const config = testing.resolveConfig({})
  const response = fakeResponse()
  await testing.handleHttp(config, apiOf(tools), fakeRequest({
    method: 'POST',
    url: '/api/valley-queue/cancel',
    body: { ids: ['q1'] },
  }), response)
  assert.equal(response.record.status, 200)
  assert.deepEqual(JSON.parse(response.record.body).result.deleted, ['q1'])
  assert.equal(scheduled.length, 0)
})

test('recurring Host tasks sharing a queue prefix are left alone by every queue action', async t => {
  t.mock.method(Date, 'now', () => utc('07:00'))
  const external = [
    pending('report', '08:00', { kind: 'daily', prompt: 'daily report' }),
    pending('week', '08:01', { kind: 'weekly', status: 'paused', updatedAt: iso('06:00') }),
    pending('old', '08:02', { title: '[old]reminder', kind: 'cron' }),
  ]
  const before = structuredClone(external)
  const h = harness({ windowsSource: 'config', windows: allDay, titlePrefixHistory: ['[old]'] }, {}, external)
  const call = (name, args) => h.tools.get('valley_' + name).execute(args)
  const ids = external.map(row => row.id)
  assert.deepEqual((await call('pause', { ids })).changed, [])
  assert.deepEqual((await call('resume', { ids })).changed, [])
  assert.equal((await call('retask', { id: 'report', title: 'edited' })).code, 'not_queued')
  assert.deepEqual((await call('cancel', { ids })).deleted, [])
  assert.deepEqual(h.updated, [])
  assert.deepEqual(h.scheduled, before)
})

function removalPanel(...rows) {
  const settings = { windowsSource: 'config', windows: allDay, dispatchMode: 'staggered' }
  const h = harness(settings, {}, rows)
  const config = testing.resolveConfig(settings)
  const request = async body => {
    const res = fakeResponse()
    await testing.handleHttp(config, apiOf(h.tools), fakeRequest(body === undefined ? {} : {
      method: 'POST', url: '/api/valley-queue/cancel', body,
    }), res, h.ctx)
    return { status: res.record.status, ...JSON.parse(res.record.body) }
  }
  return { ...h, request, read: async () => (await request()).queue }
}

test('an old clear cannot delete a changed set, including a same-size replacement', async () => {
  for (const change of [
    rows => rows.push(pending('c', '08:00')),
    rows => rows.pop(),
    rows => { rows[1] = pending('c', '08:00') },
    rows => { rows[1].prompt = 'edited on a legacy Host' },
    rows => { rows[1].updatedAt = iso('06:30') },
    rows => { rows[1].status = 'paused' },
    rows => { rows[1].executionActive = true },
    rows => { rows[1] = delivered('b') },
  ]) {
    const h = removalPanel(pending('a', '07:20'), pending('b', '07:40'))
    const { clearRevision } = await h.read()
    assert.match(clearRevision, /^[a-f0-9]{64}$/)
    change(h.scheduled)
    const before = structuredClone(h.scheduled)
    const reply = await h.request({ clearRevision })
    assert.equal(reply.result.code, 'queue_changed')
    assert.deepEqual(h.scheduled, before)
  }
})

test('a clear ignores presentation order and history but protects rows edited during deletion', async () => {
  const h = removalPanel(pending('a', '07:20'), pending('b', '07:40', { status: 'paused' }))
  const { clearRevision } = await h.read()
  h.scheduled.reverse()
  h.scheduled.push(delivered('history'), pending('busy', '08:00', { executionActive: true }))
  assert.equal((await h.read()).clearRevision, clearRevision)
  const edit = h.ctx.schedule.edit
  h.ctx.schedule.edit = async request => {
    const reply = await edit(request)
    h.scheduled[0].prompt = 'changed after the first delete'
    h.scheduled.push(pending('new', '08:20'))
    return reply
  }
  const { result } = await h.request({ clearRevision })
  assert.deepEqual(result.deleted, ['b'])
  assert.deepEqual(result.skipped, [{ id: 'a', reason: 'edit_conflict' }])
  assert.deepEqual(h.scheduled.map(row => row.id), ['a', 'history', 'busy', 'new'])
})

test('a conflict before the first delete stops a clear and a lost reply never retries', async () => {
  for (const lost of [false, true]) {
    const h = removalPanel(pending('a', '07:20'), pending('b', '07:40'))
    const { clearRevision } = await h.read()
    const { edit, view } = h.ctx.schedule
    let writes = 0
    h.ctx.schedule.view = async request => {
      const task = await view(request)
      if (!lost) task.updatedAt = iso('07:10')
      return task
    }
    h.ctx.schedule.edit = async request => {
      writes++
      await edit(request)
      throw new Error('lost acknowledgement')
    }
    const reply = await h.request({ clearRevision })
    assert.equal(reply.result.code, lost ? 'removal_unconfirmed' : 'queue_changed')
    assert.equal(writes, lost ? 1 : 0)
    assert.deepEqual(h.scheduled.map(row => row.id), lost ? ['b'] : ['a', 'b'])
  }
})

test('a single removal is bound to the displayed revision and delivery, including on history rows', async () => {
  const h = removalPanel(pending('a', '07:20', { updatedAt: iso('06:00') }))
  const removal = async () => ({ id: 'a', revision: (await h.read()).items[0].removeRevision })
  const original = await removal()
  h.scheduled[0].updatedAt = iso('06:30')
  assert.equal((await h.request({ remove: original })).result.code, 'queue_changed')
  const edited = await removal()
  h.scheduled[0] = delivered('a')
  assert.equal((await h.request({ remove: edited })).result.code, 'queue_changed')
  const ended = await removal()
  h.scheduled[0].lastDelivery.targetSessionId = 'other'
  assert.equal((await h.request({ remove: ended })).result.code, 'queue_changed')
  const fresh = await removal()
  for (const bad of [{ remove: fresh, all: true }, { remove: fresh, ids: ['a'] }, { remove: {} },
    { clearRevision: null }, { remove: fresh, clearRevision: fresh.revision }, { remove: fresh, history: [] }]) {
    assert.equal((await h.request(bad)).status, 400)
  }
  assert.equal(h.scheduled.length, 1)
  assert.deepEqual((await h.request({ remove: fresh })).result.deleted, ['a'])
})

test('clearing the queue preserves unrelated schedules, in-flight deliveries and intervening edits', async t => {
  t.mock.method(Date, 'now', () => utc('07:00'))
  const h = harness({ windowsSource: 'config', windows: allDay }, {}, [
    pending('daily', '07:45', { kind: 'daily' }),
    pending('started', '07:00', { kind: 'at', executionActive: true }),
    pending('changed', '07:15', { kind: 'at', updatedAt: iso('06:00') }),
    pending('ours', '07:20', { kind: 'at' }),
    pending('legacy', '07:25', { status: 'paused' }),
  ])
  const view = h.ctx.schedule.view
  h.ctx.schedule.view = async request => {
    const row = await view(request)
    if (request.id === 'changed') Object.assign(row, { updatedAt: iso('07:00'), prompt: 'new work' })
    return row
  }
  const reply = await h.tools.get('valley_cancel').execute({ all: true })
  assert.deepEqual(reply.deleted, ['ours', 'legacy'])
  assert.deepEqual(h.scheduled.map(row => row.id), ['daily', 'started', 'changed'])
  const list = await h.tools.get('valley_queue').execute({ active: false })
  assert.ok(!list.items.some(row => row.id === 'daily'))
})

test('valley_cancel clears the pending queue and keeps finished records', async () => {
  const { tools, scheduled } = harness({})
  scheduled.push(
    { id: 'w1', title: '【谷价】waiting', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', target: { kind: 'new', create: {} } },
    { id: 'p1', title: '【谷价】paused', status: 'paused', scheduledAt: '2026-11-18T16:30:00.000Z', target: { kind: 'new', create: {} } },
    {
      id: 'e1',
      title: '【谷价】done',
      status: 'ended',
      scheduledAt: '2026-11-16T16:30:00.000Z',
      lastDelivery: {
        scheduledAt: '2026-11-16T16:30:00.000Z',
        deliveredAt: '2026-11-16T16:30:02.000Z',
        messageId: 'm1',
        targetSessionId: 'session-abc12345',
      },
      target: { kind: 'new', create: {} },
    },
    { id: 'x1', title: 'unrelated reminder', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', target: { kind: 'new', create: {} } },
  )

  const result = await tools.get('valley_cancel').execute({ all: true })
  assert.deepEqual(result.deleted.sort(), ['p1', 'w1'])
  assert.deepEqual(result.skipped, [])
  // The finished task stays: its delivery receipt is the only trace that ran.
  assert.deepEqual(scheduled.map(entry => entry.id).sort(), ['e1', 'x1'])
})

test('valley_cancel deletes one finished record when its id is named', async () => {
  const { tools, scheduled } = harness({})
  scheduled.push(
    {
      id: 'e1',
      title: '【谷价】done',
      status: 'ended',
      scheduledAt: '2026-11-16T16:30:00.000Z',
      lastDelivery: {
        scheduledAt: '2026-11-16T16:30:00.000Z',
        deliveredAt: '2026-11-16T16:30:02.000Z',
        messageId: 'm1',
        targetSessionId: 'session-abc12345',
      },
      target: { kind: 'new', create: {} },
    },
  )

  // Panel rows for finished tasks offer Remove, and that goes through the same
  // id path: `all` deliberately skips them, a named id does not.
  const result = await tools.get('valley_cancel').execute({ ids: ['e1'] })
  assert.deepEqual(result.deleted, ['e1'])
  assert.deepEqual(result.skipped, [])
  assert.deepEqual(scheduled, [])
})

test('valley_cancel still needs ids when all is not set', async () => {
  const { tools } = harness({})
  assert.equal((await tools.get('valley_cancel').execute({})).code, 'invalid_input')
  assert.equal((await tools.get('valley_cancel').execute({ ids: [] })).code, 'invalid_input')
  // An empty queue is a no-op, not an error.
  assert.deepEqual(await tools.get('valley_cancel').execute({ all: true }), { deleted: [], skipped: [], discarded: [] })
})

test('panel cancel endpoint clears the queue with all', async () => {
  const { tools, scheduled } = harness({})
  scheduled.push(
    { id: 'w1', title: '【谷价】waiting', status: 'active', scheduledAt: '2026-11-17T16:30:00.000Z', target: { kind: 'new', create: {} } },
    { id: 'w2', title: '【谷价】waiting too', status: 'active', scheduledAt: '2026-11-17T16:35:00.000Z', target: { kind: 'new', create: {} } },
  )
  const config = testing.resolveConfig({})
  const response = fakeResponse()
  await testing.handleHttp(config, apiOf(tools), fakeRequest({
    method: 'POST',
    url: '/api/valley-queue/cancel',
    body: { all: true },
  }), response)
  assert.equal(response.record.status, 200)
  const payload = JSON.parse(response.record.body)
  assert.equal(payload.ok, true)
  assert.deepEqual(payload.result.deleted.sort(), ['w1', 'w2'])
  assert.equal(scheduled.length, 0)
})

test('panel clear-all on an empty queue is a no-op, not a failure', async () => {
  const { tools } = harness({})
  const config = testing.resolveConfig({})
  const response = fakeResponse()
  await testing.handleHttp(config, apiOf(tools), fakeRequest({
    method: 'POST',
    url: '/api/valley-queue/cancel',
    body: { all: true },
  }), response)
  assert.equal(response.record.status, 200)
  const payload = JSON.parse(response.record.body)
  // The Host accepted the call; nothing was there to delete.
  assert.equal(payload.ok, true)
  assert.deepEqual(payload.result, { deleted: [], skipped: [], discarded: [] })
})

test('valley_queue reports the delivery receipt of a finished task', async () => {
  const { tools, scheduled } = harness({})
  scheduled.push({
    id: 'e1',
    title: '【谷价】done',
    status: 'ended',
    scheduledAt: '2026-11-16T16:30:00.000Z',
    lastDelivery: {
      scheduledAt: '2026-11-16T16:30:00.000Z',
      deliveredAt: '2026-11-16T16:30:02.000Z',
      messageId: 'm1',
      targetSessionId: 'session-abc12345',
    },
    target: { kind: 'new', create: {} },
  })
  const result = await tools.get('valley_queue').execute({ active: false })
  assert.equal(result.items[0].delivery.deliveredAtLocal, '2026-11-17 00:30:02 (Asia/Shanghai)')
  assert.equal(result.items[0].delivery.targetSessionId, 'session-abc12345')
  assert.equal(result.items[0].lastDelivery.messageId, 'm1')
})

test('valley_queue omits the delivery block for a task that never ran', async () => {
  const { tools, scheduled } = harness({})
  scheduled.push({
    id: 'e1',
    title: '【谷价】cancelled before it ran',
    status: 'ended',
    scheduledAt: '2026-11-16T16:30:00.000Z',
    target: { kind: 'new', create: {} },
  })
  const result = await tools.get('valley_queue').execute({ active: false })
  assert.equal('delivery' in result.items[0], false)
  assert.equal(result.items[0].lastDelivery, null)
})

test('valley_window counts down the seats armed tasks already hold', async () => {
  const { tools, scheduled } = harness({ windows: openFromNow(10, 120) })
  const empty = await tools.get('valley_window').execute({})
  const before = empty.insideValley ? empty.currentValley.capacityRemaining : empty.nextValley.capacity
  assert.ok(before > 2, `expected more than 2 seats, got ${before}`)

  // Two armed tasks inside the window take their seats out of the count.
  const soon = Date.now() + 30 * 60_000
  scheduled.push(
    { id: 'a1', title: '【谷价】a', status: 'active', scheduledAt: new Date(soon).toISOString(), target: { kind: 'new', create: {} } },
    { id: 'a2', title: '【谷价】b', status: 'active', scheduledAt: new Date(soon + 300_000).toISOString(), target: { kind: 'new', create: {} } },
  )
  const armed = await tools.get('valley_window').execute({})
  const after = armed.insideValley ? armed.currentValley.capacityRemaining : armed.nextValley.capacity
  assert.ok(after < before, `expected ${after} < ${before}`)
  assert.ok(after >= before - 4, `expected ${after} to drop by at most 4 seats, got ${before - after}`)

  // A paused task holds nothing: its seat is free for new work.
  scheduled[0].status = 'paused'
  const paused = await tools.get('valley_window').execute({})
  const restored = paused.insideValley ? paused.currentValley.capacityRemaining : paused.nextValley.capacity
  assert.ok(restored > after, `expected ${restored} > ${after}`)
})

/** A fake cost meter holding one peak-pricing policy. */
function fakeMeter(peak) {
  return {
    async getLocalState() {
      return { config: peak }
    },
  }
}

/** The peak sheet DeepSeek currently publishes, as cost-meter keeps it. */
const deepseekPeak = {
  peakEnabled: true,
  peakWindows: [{ start: 1, end: 4 }, { start: 6, end: 10 }],
  peakHolidays: ['2026-10-01'],
}

test('deriveConfig follows the peak policy the cost meter keeps', async () => {
  const ctx = { get: name => (name === 'costMeter' ? fakeMeter(deepseekPeak) : undefined) }
  const base = testing.resolveConfig({})
  const live = await testing.deriveConfig(ctx, base)
  assert.equal(live.windowsSource, 'costMeter')
  assert.equal(live.peakSource, 'costMeter')
  assert.equal(live.timeZone, 'Asia/Shanghai')
  assert.equal(live.displayZone, 'Asia/Shanghai')
  assert.equal(live.holidaysIgnored, 0)
  assert.deepEqual(live.holidayDays, ['2026-10-01'])
  assert.deepEqual(live.windows.map(window => [
    window.start.hour, window.start.minute, window.end.hour, window.end.minute,
  ]), [
    [0, 0, 9, 0], [12, 0, 14, 0], [18, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0],
  ])
  // The last window is the holiday: the same all-day hours, but only on dates
  // the price sheet names, so it never repeats the next week.
  assert.deepEqual(live.windows.at(-1).dates, ['2026-10-01'])
  assert.deepEqual(live.windows.at(-1).weekdays, [])
})

test('deriveConfig falls back to the literal windows without a cost meter', async () => {
  const ctx = { get: () => undefined }
  const base = testing.resolveConfig({})
  const live = await testing.deriveConfig(ctx, base)
  // `windowsSource` records the user's setting, not the outcome: following the
  // price schedule is still requested, it just could not be honoured. The
  // outcome lives in `peakSource`, so a later refresh keeps trying.
  assert.equal(live.windowsSource, 'costMeter')
  assert.equal(live.peakSource, 'unavailable')
  assert.deepEqual(live.windows, base.windows)
})

test('deriveConfig falls back when the cost meter throws', async () => {
  const ctx = { get: () => ({ async getLocalState() { throw new Error('offline') } }) }
  const base = testing.resolveConfig({})
  const live = await testing.deriveConfig(ctx, base)
  assert.equal(live.peakSource, 'unavailable')
  assert.deepEqual(live.windows, base.windows)
})

test('windowsSource: config pins the literal windows even with a cost meter', async () => {
  const ctx = { get: name => (name === 'costMeter' ? fakeMeter(deepseekPeak) : undefined) }
  const base = testing.resolveConfig({ windowsSource: 'config' })
  const live = await testing.deriveConfig(ctx, base)
  assert.equal(live.windowsSource, 'config')
  assert.deepEqual(live.windows, base.windows)
})

test('refreshConfig copies the derived rules into the live object', async () => {
  const ctx = { get: name => (name === 'costMeter' ? fakeMeter(deepseekPeak) : undefined) }
  const base = testing.resolveConfig({})
  const live = { ...base }
  await testing.refreshConfig(ctx, live, base)
  assert.equal(live.windowsSource, 'costMeter')
  assert.equal(live.windows.length, 5)
  assert.deepEqual(live.windows, (await testing.deriveConfig(ctx, base)).windows)
})

test('valley_window says where its rules came from', async () => {
  const { tools } = harness({}, { costMeter: fakeMeter(deepseekPeak) })
  await new Promise(resolve => setTimeout(resolve, 0))
  const state = await tools.get('valley_window').execute({})
  assert.equal(state.windowsSource, 'costMeter')
  assert.equal(state.peakSource, 'costMeter')
  assert.equal(state.windows.length, 5)
})

test('a price policy with no off-peak hour refuses to arm a task', async () => {
  const meter = fakeMeter({ peakEnabled: true, peakWindows: [{ start: 0, end: 24 }], peakHolidays: [] })
  const { tools } = harness({}, { costMeter: meter })
  await new Promise(resolve => setTimeout(resolve, 0))
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'nightly report' }] }, {})
  assert.equal(result.code, 'no_valley_window')
})

test('resuming before the next price poll cannot arm a task in a newly blocked window', async t => {
  t.mock.method(Date, 'now', () => utc('07:00'))
  let peak = { peakEnabled: false }
  const meter = { getLocalState: async () => ({ config: peak }) }
  const h = harness({ windows: allDay }, { costMeter: meter })
  await new Promise(resolve => setImmediate(resolve))
  h.scheduled.push(pending('sleeping', '07:30', { kind: 'at', status: 'paused', updatedAt: iso('06:00') }))
  peak = { peakEnabled: true, peakSchedule: 'utc-weekdays', peakWindows: [{ start: 7, end: 10 }] }
  const result = await h.tools.get('valley_resume').execute({ ids: ['sleeping'] })
  assert.deepEqual(result.changed, ['sleeping'])
  assert.equal(h.scheduled[0].scheduledAt, iso('10:00'))
})

test('planning and tool submissions before the next price poll respect a day with no valley', async t => {
  t.mock.method(Date, 'now', () => utc('07:00'))
  for (const action of ['enqueue', 'preview', 'window', 'resume']) {
    let peak = { peakEnabled: false }
    const h = harness({ windows: allDay }, { costMeter: { getLocalState: async () => ({ config: peak }) } })
    await new Promise(resolve => setImmediate(resolve))
    h.scheduled.push(pending('paused', '07:30', { kind: 'at', status: 'paused', updatedAt: iso('06:00') }))
    peak = { peakEnabled: true, peakWindows: [{ start: 0, end: 24 }], peakHolidays: [] }
    const reply = await h.tools.get('valley_' + action).execute({
      tasks: [{ prompt: 'only off peak' }], count: 1, ids: ['paused'],
    })
    if (action === 'window') assert.deepEqual(reply.windows, [])
    else assert.equal((reply.admissionRefused ?? reply).code, 'no_valley_window', action)
    assert.equal(h.created.length, 0)
    assert.equal(h.scheduled[0].status, 'paused')
  }
})

test('manual windows still govern booking and resume even when the meter marks the whole day as peak', async t => {
  t.mock.method(Date, 'now', () => utc('07:00'))
  const meter = fakeMeter({ peakEnabled: true, peakWindows: [{ start: 0, end: 24 }] })
  const h = trackCreated(harness({
    timeZone: 'UTC', windowsSource: 'config', windows: [{ start: '08:00', end: '09:00' }],
  }, { costMeter: meter }))
  const preview = await h.tools.get('valley_preview').execute({ count: 1 })
  const booked = await h.tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'manual hours' }] })
  assert.equal(preview.slots[0].at, iso('08:00'))
  assert.equal(booked.scheduled[0].scheduledAt, iso('08:00'))
  const ids = [booked.scheduled[0].id]
  assert.deepEqual((await h.tools.get('valley_pause').execute({ ids })).changed, ids)
  assert.deepEqual((await h.tools.get('valley_resume').execute({ ids })).changed, ids)
  assert.equal(h.scheduled[0].scheduledAt, iso('08:00'))
})

test('out-of-order price refreshes cannot replace a newer policy with an older result', async () => {
  const base = testing.resolveConfig({})
  const live = { ...base }
  let finish
  const earlier = new Promise(resolve => { finish = resolve })
  const refresh = meter => testing.refreshConfig({ get: () => meter }, live, base)
  const delayed = refresh({ getLocalState: () => earlier })
  await refresh(fakeMeter({ peakEnabled: true, peakWindows: [{ start: 0, end: 24 }] }))
  assert.deepEqual(live.windows, [])
  finish({ config: { peakEnabled: false } })
  await delayed
  assert.deepEqual(live.windows, [])
})

test('model setup through a changed price sheet must release the pin and keep the task unscheduled', async () => {
  let peak = { peakEnabled: false }
  const h = duringPreparation({ windowsSource: 'costMeter' }, () => {
    peak = { peakEnabled: true, peakWindows: [{ start: 0, end: 24 }] }
  })
  h.ctx.get('costMeter').getLocalState = async () => ({ config: peak })
  await new Promise(resolve => setImmediate(resolve))
  await h.tools.get('valley_repair').execute({})
  const snapshot = await h.tools.get('valley_window').execute({})
  const reply = await h.tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'pinned', model: 'deepseek/deepseek-chat' }], expectedPricing: snapshot.pricingKey,
  }, { agent })
  assert.equal(reply.code, 'pricing_changed')
  assert.equal(h.created.length, 0)
  assert.deepEqual(h.archived, ['session-new-1'])
})

test('a price change while verifying the conversation applies before a scheduled follow-up', async () => {
  let peak = { peakEnabled: false }
  const h = followupHarness({ windowsSource: 'costMeter' }, {
    costMeter: { getLocalState: async () => ({ config: peak }) },
  })
  const controller = h.ctx.get('sessionController')
  const list = controller.list
  controller.list = async () => {
    peak = { peakEnabled: true, peakWindows: [{ start: 0, end: 24 }] }
    return list()
  }
  const reply = await h.submit({ mode: 'valley' })
  assert.equal(reply.result.code, 'no_valley_window')
  assert.equal(h.created.length, 0)
})

test('valley_repair refuses to infer non-delivery after the Host slept', async () => {
  const { tools, scheduled, updated } = harness({ windows: allDay })
  const past = new Date(Date.now() - 3_600_000).toISOString()
  scheduled.push({ id: 'r1', title: '\u3010\u8c37\u4ef7\u3011late', status: 'active', scheduledAt: past, target: { kind: 'new', create: {} } })
  const report = await tools.get('valley_repair').execute({})
  assert.equal(report.moved.length, 0)
  assert.deepEqual(report.rejected, [{ id: 'r1', reason: 'verify_delivery' }])
  assert.equal(updated.length, 0)
  assert.equal(scheduled[0].scheduledAt, past)
})

test('valley_repair leaves a task that still has a seat alone', async () => {
  const { tools, scheduled, updated } = harness({ windows: openFromNow(10, 120) })
  const soon = new Date(Date.now() + 30 * 60_000).toISOString()
  scheduled.push({ id: 'r2', title: '\u3010\u8c37\u4ef7\u3011fine', status: 'active', scheduledAt: soon, target: { kind: 'new', create: {} } })
  const report = await tools.get('valley_repair').execute({})
  assert.equal(report.keptCount, 1)
  assert.deepEqual(report.moved, [])
  assert.equal(updated.length, 0)
})

test('valley_repair only touches the ids it was given', async () => {
  const { tools, scheduled, updated } = harness({ windows: openFromNow(10, 120) })
  const outside = new Date(Date.now() + 120_000).toISOString()
  scheduled.push(
    { id: 'r3', title: '\u3010\u8c37\u4ef7\u3011a', status: 'active', scheduledAt: outside, target: { kind: 'new', create: {} } },
    { id: 'r4', title: '\u3010\u8c37\u4ef7\u3011b', status: 'active', scheduledAt: outside, target: { kind: 'new', create: {} } },
  )
  const report = await tools.get('valley_repair').execute({ ids: ['r4'] })
  assert.deepEqual(report.moved.map(entry => entry.id), ['r4'])
  assert.equal(updated.length, 1)
  assert.equal(updated[0].id, 'r4')
})

test('valley_repair ignores paused tasks', async () => {
  const { tools, scheduled, updated } = harness({ windows: openFromNow(10, 120) })
  scheduled.push({ id: 'r5', title: '\u3010\u8c37\u4ef7\u3011paused', status: 'paused', scheduledAt: new Date(Date.now() + 120_000).toISOString(), target: { kind: 'new', create: {} } })
  const report = await tools.get('valley_repair').execute({})
  assert.deepEqual(report.moved, [])
  assert.equal(updated.length, 0)
})

test('panel repair endpoint reports the moves', async () => {
  const { tools, scheduled } = harness({ windows: openFromNow(10, 120) })
  scheduled.push({ id: 'r6', title: '\u3010\u8c37\u4ef7\u3011late', status: 'active', scheduledAt: new Date(Date.now() + 120_000).toISOString(), target: { kind: 'new', create: {} } })
  const response = fakeResponse()
  await testing.handleHttp(testing.resolveConfig({ windows: openFromNow(10, 120) }), apiOf(tools), fakeRequest({
    method: 'POST',
    url: '/api/valley-queue/repair',
    body: {},
  }), response)
  assert.equal(response.record.status, 200)
  const payload = JSON.parse(response.record.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.result.moved.length, 1)
})

test('the start-up sweep repairs future tasks outside the window when repairOnStart is on', async () => {
  const outside = new Date(Date.now() + 120_000).toISOString()
  const { updated } = harness(
    { windows: openFromNow(10, 120), repairOnStart: true },
    {},
    [{ id: 's1', title: '\u3010\u8c37\u4ef7\u3011stale', status: 'active', scheduledAt: outside, target: { kind: 'new', create: {} } }],
  )
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(updated.length, 1)
  assert.equal(updated[0].id, 's1')
})

test('a price-sheet change re-seats stale tasks while the plugin runs', async () => {
  // The meter is mutable so one host can be fed two different price sheets,
  // which is what happens when the provider shifts its off-peak hours.
  let peak = { peakEnabled: true, peakWindows: [{ start: 1, end: 4 }], peakHolidays: [] }
  const meter = { getLocalState: async () => ({ config: { ...peak } }) }
  const base = testing.resolveConfig({ windowsSource: 'costMeter' })
  const config = { ...base }
  const scheduled = [
    { id: 'z1', title: '\u3010\u8c37\u4ef7\u3011late', status: 'active', scheduledAt: '2030-01-01T00:00:00.000Z', updatedAt: '2029-12-01T00:00:00.000Z', target: { kind: 'new', create: {} } },
  ]
  const edited = []
  const ctx = {
    get: name => (name === 'costMeter' ? meter : undefined),
    schedule: {
      list: async () => ({ items: scheduled, shown: scheduled.length, total: scheduled.length, limit: 500, offset: 0 }),
      view: async ({ id }) => scheduled.find(task => task.id === id),
      edit: async request => { edited.push(request); return {} },
    },
  }
  let sweeps = 0
  const handle = testing.startConfigRefresh(ctx, config, base, {
    manual: true,
    onRefresh: async ({ changed }) => { if (changed) sweeps += 1 },
  })
  await handle.ready
  // Same sheet: no sweep.
  await handle.tick()
  assert.equal(sweeps, 0)
  // The provider moves its peak hours, so the complement really changes.
  peak = { peakEnabled: true, peakWindows: [{ start: 2, end: 5 }], peakHolidays: [] }
  await handle.tick()
  assert.equal(sweeps, 1)
  // And it stays quiet while the sheet holds still.
  await handle.tick()
  assert.equal(sweeps, 1)
})

test('the window signature changes only when the hours really move', () => {
  const base = testing.resolveConfig({})
  const same = { ...base, windows: base.windows.map(w => ({ ...w })) }
  const moved = { ...base, windows: [{ ...base.windows[0], start: { hour: 1, minute: 0 } }] }
  assert.equal(testing.windowSignature(base), testing.windowSignature(same))
  assert.notEqual(testing.windowSignature(base), testing.windowSignature(moved))
  const seconds = { ...base, windows: [{ ...base.windows[0], start: { ...base.windows[0].start, second: 1 } }] }
  assert.notEqual(testing.windowSignature(base), testing.windowSignature(seconds))
})

test('valley_repair leaves a task that is due within the lead time alone', async () => {
  const { tools, scheduled, updated } = harness({ windows: allDay })
  // 30 seconds out: inside minLeadSeconds (60), but the task is already armed and
  // about to run. Repair must not nudge it, or every reload would churn the queue.
  const soon = new Date(Date.now() + 30_000).toISOString()
  scheduled.push({ id: 'r7', title: '\u3010\u8c37\u4ef7\u3011due', status: 'active', scheduledAt: soon, target: { kind: 'new', create: {} } })
  const report = await tools.get('valley_repair').execute({})
  assert.deepEqual(report.moved, [])
  assert.equal(report.keptCount, 1)
  assert.equal(updated.length, 0)
})

test('valley_repair records the last repair on the window report', async () => {
  const { tools, scheduled } = harness({ windows: openFromNow(10, 120) })
  scheduled.push({ id: 'r8', title: '\u3010\u8c37\u4ef7\u3011late', status: 'active', scheduledAt: new Date(Date.now() + 120_000).toISOString(), target: { kind: 'new', create: {} } })
  const before = await tools.get('valley_window').execute({})
  assert.equal(before.lastRepair, null)
  await tools.get('valley_repair').execute({})
  const after = await tools.get('valley_window').execute({})
  assert.equal(after.lastRepair.moved, 1)
  assert.equal(after.lastRepair.rejected, 0)
  assert.match(after.lastRepair.atLocal, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} \(Asia\/Shanghai\)$/)
})

test('a repair that moves nothing leaves the last repair alone', async () => {
  const { tools, scheduled } = harness({ windows: openFromNow(10, 120) })
  scheduled.push({ id: 'r9', title: '\u3010\u8c37\u4ef7\u3011fine', status: 'active', scheduledAt: new Date(Date.now() + 30 * 60_000).toISOString(), target: { kind: 'new', create: {} } })
  await tools.get('valley_repair').execute({})
  const after = await tools.get('valley_window').execute({})
  assert.equal(after.lastRepair, null)
})

test('the window report says which of the three origins produced the hours', async () => {
  const withMeter = harness({}, { costMeter: fakeMeter(deepseekPeak) })
  await new Promise(resolve => setTimeout(resolve, 0))
  const auto = await withMeter.tools.get('valley_window').execute({})
  assert.equal(auto.hoursOrigin, 'auto')

  const pinned = harness({ windowsSource: 'config' }, { costMeter: fakeMeter(deepseekPeak) })
  await new Promise(resolve => setTimeout(resolve, 0))
  const config = await pinned.tools.get('valley_window').execute({})
  assert.equal(config.hoursOrigin, 'config')
  assert.equal(config.windowsSource, 'config')

  const degraded = harness({}, {})
  await new Promise(resolve => setTimeout(resolve, 0))
  const fallback = await degraded.tools.get('valley_window').execute({})
  assert.equal(fallback.hoursOrigin, 'fallback')
  assert.equal(fallback.peakSource, 'unavailable')
})

/**
 * A fake session controller that hands out numbered Sessions and records what
 * each one was asked to become.
 * @param {{refuseModel?: boolean, refuseCreate?: boolean}} [options] - Failure switches.
 */
function fakeController(options = {}) {
  const created = []
  const models = []
  return {
    created,
    models,
    async create(request) {
      if (options.refuseCreate === true) throw new Error('no workspace')
      created.push(request)
      return { sessionId: `session-new-${created.length}`, agentPreset: request.agentPreset }
    },
    async selectModel(request) {
      if (options.refuseModel === true) throw new Error('unknown model')
      models.push(request)
      return { selected: { provider: request.provider, model: request.model } }
    },
    async modelCatalog() {
      return {
        default: { provider: 'deepseek', model: 'deepseek-chat' },
        routableProviders: ['deepseek'],
        groups: [{
          id: 'deepseek',
          name: 'DeepSeek',
          models: [
            { id: 'deepseek-chat', name: 'Chat' },
            {
              id: 'deepseek-reasoner',
              name: 'Reasoner',
              reasoning: { efforts: [{ id: 'high', name: 'High' }], defaultEffort: 'high' },
            },
          ],
        }],
        failures: [],
      }
    },
    async list() {
      return { items: [] }
    },
  }
}

/** A fake permission-preset service that records the name it was asked to set. */
function fakePermissions() {
  const applied = []
  return {
    applied,
    catalog() {
      return {
        defaultPreset: 'read-write',
        options: [
          { value: 'read-only', name: 'Read only' },
          { value: 'read-write', name: 'Read write' },
        ],
      }
    },
    set(session, name) {
      applied.push({ session, name })
    },
  }
}

test('a pinned model and permission are written into the title and the Session target', async () => {
  const controller = fakeController()
  const permissions = fakePermissions()
  const { tools, created } = harness({ windows: allDay }, {
    sessionController: controller,
    permissionPresets: permissions,
    sessions: { get: id => ({ id }) },
  })

  const result = await tools.get('valley_enqueue').execute({
    tasks: [{
      prompt: 'Deep review of the release notes',
      title: 'review',
      model: 'deepseek/deepseek-reasoner',
      permission: 'read-only',
    }],
  }, { agent })

  assert.equal(result.code, undefined)
  // The model and permission live on the Session, so it is created up front and
  // the task delivers into it instead of creating one at firing time.
  assert.deepEqual(controller.created, [{ cwd: 'C:\\work\\project', agentPreset: 'default' }])
  assert.deepEqual(controller.models, [
    { sessionId: 'session-new-1', provider: 'deepseek', model: 'deepseek-reasoner' },
  ])
  assert.deepEqual(permissions.applied.map(entry => entry.name), ['read-only'])
  assert.deepEqual(created[0].target, { kind: 'session', sessionId: 'session-new-1' })
  // The pins survive in the title because a Session target has nowhere else to
  // record them, and this is what valley_queue reads back.
  assert.equal(created[0].title, '【谷价】review ·[deepseek/deepseek-reasoner · read-only]')
  assert.equal(result.scheduled[0].model, 'deepseek/deepseek-reasoner')
  assert.equal(result.scheduled[0].permission, 'read-only')
})

test('a task that pins nothing keeps the fresh-Session path and a clean title', async () => {
  const controller = fakeController()
  const { tools, created } = harness({ windows: allDay }, { sessionController: controller })
  await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'nightly report', title: 'report' }] }, { agent })
  assert.deepEqual(controller.created, [])
  assert.equal(created[0].target.kind, 'new')
  assert.equal(created[0].title, '【谷价】report')
})

test('a model this Host cannot apply refuses the batch before anything is armed', async () => {
  const controller = fakeController({ refuseModel: true })
  const { tools, created } = harness({ windows: allDay }, {
    sessionController: controller,
    permissionPresets: fakePermissions(),
    sessions: { get: id => ({ id }) },
  })
  const result = await tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'review', model: 'deepseek/deepseek-reasoner' }],
  }, { agent })
  assert.equal(result.code, 'pin_failed')
  assert.match(result.message, /model deepseek\/deepseek-reasoner/)
  assert.equal(created.length, 0)
})

test('a model reference without a provider is refused as input', async () => {
  const { tools } = harness({ windows: allDay })
  const result = await tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'review', model: 'deepseek-reasoner' }],
  }, { agent })
  assert.equal(result.code, 'invalid_input')
  assert.match(result.message, /provider\/model/)
})

test('the configured default model pins every task', async () => {
  const controller = fakeController()
  const { tools, created } = harness(
    { windows: allDay, defaultModel: 'deepseek/deepseek-reasoner' },
    { sessionController: controller, permissionPresets: fakePermissions(), sessions: { get: id => ({ id }) } },
  )
  await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'one' }, { prompt: 'two' }] }, { agent })
  assert.equal(controller.created.length, 2)
  assert.deepEqual(created.map(entry => entry.target.sessionId), ['session-new-1', 'session-new-2'])
})

test('a title keeps its pin tag even when the task text fills the limit', async () => {
  const long = 'x'.repeat(200)
  const title = testing.taskTitle('【谷价】', undefined, long, {
    model: 'deepseek/deepseek-reasoner',
    permission: 'read-only',
  })
  assert.equal(title.length <= 120, true)
  assert.match(title, / ·\[deepseek\/deepseek-reasoner · read-only\]$/)
})

test('a pin tag round-trips through the title', () => {
  const text = '【谷价】review ·[deepseek/deepseek-reasoner · read-only]'
  assert.deepEqual(testing.parsePin(text), {
    title: '【谷价】review',
    model: 'deepseek/deepseek-reasoner',
    permission: 'read-only',
  })
  // A lone part is a model when it looks like one, a permission otherwise.
  assert.deepEqual(testing.parsePin('【谷价】x ·[read-only]'), { title: '【谷价】x', model: null, permission: 'read-only' })
  assert.deepEqual(testing.parsePin('【谷价】x ·[deepseek/deepseek-chat]'), {
    title: '【谷价】x',
    model: 'deepseek/deepseek-chat',
    permission: null,
  })
  // A title the plugin did not write is returned untouched.
  assert.deepEqual(testing.parsePin('【谷价】plain'), { title: '【谷价】plain', model: null, permission: null })
})

test('only the final well-formed pin is removed from a stored task title', () => {
  const title = '【谷价】draft [one] ·[note] review'
  assert.deepEqual(testing.parsePin(title + ' ·[deepseek/chat · read-only]  \n'), {
    title, model: 'deepseek/chat', permission: 'read-only',
  })
  assert.deepEqual(testing.parsePin(title + ' ·[ ]'), { title, model: null, permission: null })
  for (const suffix of [' ·[unfinished', ' ·[note] more  ', ' ·[note]]', '   ', ']']) {
    const original = title + suffix
    assert.deepEqual(testing.parsePin(original), { title: original, model: null, permission: null })
  }
})

test('valley_queue reads the pinned model and permission back out of the title', async () => {
  const { tools, scheduled } = harness({})
  scheduled.push({
    id: 'p1',
    title: '【谷价】review ·[deepseek/deepseek-reasoner · read-only]',
    status: 'active',
    scheduledAt: '2026-11-17T16:30:00.000Z',
    target: { kind: 'session', sessionId: 'session-pinned' },
  })
  const result = await tools.get('valley_queue').execute({})
  assert.equal(result.items[0].title, '【谷价】review')
  assert.equal(result.items[0].model, 'deepseek/deepseek-reasoner')
  assert.equal(result.items[0].permission, 'read-only')
  // The Session the task will run in is known before it fires, so the panel can
  // link to it either way.
  assert.equal(result.items[0].sessionId, 'session-pinned')
})

test('re-pinning a queued task gives it a Session and rewrites the tag', async () => {
  const controller = fakeController()
  const permissions = fakePermissions()
  const { tools, scheduled } = harness({ windows: allDay }, {
    sessionController: controller,
    permissionPresets: permissions,
    sessions: { get: id => ({ id }) },
  })
  scheduled.push({
    id: 'r1',
    title: '【谷价】review',
    status: 'active',
    scheduledAt: '2026-11-17T16:30:00.000Z',
    prompt: 'review the release notes',
    target: { kind: 'new', create: {} },
  })

  const result = await tools.get('valley_retask').execute({ id: 'r1', permission: 'read-only' })
  assert.equal(result.code, undefined)
  assert.equal(result.changed, true)
  // A pin lives on the Session, so a task that had none gets one now, and the
  // schedule has to deliver into it or the permission would be discarded.
  assert.deepEqual(controller.created, [{}])
  assert.deepEqual(permissions.applied.map(entry => entry.name), ['read-only'])
  assert.deepEqual(scheduled[0].target, { kind: 'session', sessionId: 'session-new-1' })
  assert.equal(scheduled[0].title, '【谷价】review ·[read-only]')
  assert.equal(result.permission, 'read-only')
  assert.equal(result.sessionId, 'session-new-1')
})

function retaskFixture() {
  const controller = fakeController()
  const permissions = fakePermissions()
  const task = {
    id: 'pin', title: '【谷价】review ·[deepseek/deepseek-chat · read-only]',
    status: 'active', prompt: 'review', updatedAt: 'v1',
    scheduledAt: '2027-01-01T00:00:00.000Z', target: { kind: 'session', sessionId: 'live' },
  }
  const { ctx, tools, updated } = harness({ windows: allDay }, {
    sessionController: controller, permissionPresets: permissions, sessions: { get: id => ({ id }) },
  }, [task])
  const edit = args => tools.get('valley_retask').execute({
    id: task.id, model: 'deepseek/deepseek-reasoner', permission: 'read-write', ...args,
  })
  return { ctx, task, controller, permissions, updated, edit }
}

test('changing model, permission and text after a confirmed pause preserves one session and one reservation', async t => {
  t.mock.method(Date, 'now', () => utc('08:00'))
  const task = pending('review', '07:30', {
    kind: 'at', status: 'paused', updatedAt: iso('07:00'), prompt: 'draft', target: { kind: 'new', create: {} },
  })
  const controller = fakeController()
  const permissions = fakePermissions()
  const h = harness({ windows: allDay, windowsSource: 'config', timeZone: 'UTC' }, {
    sessionController: controller, permissionPresets: permissions, sessions: { get: id => ({ id }) },
  }, [task])
  const write = h.ctx.schedule.edit
  h.ctx.schedule.edit = async request => {
    assert.equal(request.expectedUpdatedAt, task.updatedAt)
    const result = await write(request)
    task.updatedAt = new Date(Date.now() + h.updated.length).toISOString()
    return { ...result, updatedAt: task.updatedAt }
  }
  for (const change of [{ model: 'deepseek/deepseek-chat' }, { permission: 'read-only' }, { prompt: 'final' }]) {
    const result = await h.tools.get('valley_retask').execute({ id: task.id, expectedUpdatedAt: task.updatedAt, ...change })
    assert.equal(result.changed, true, result.code)
    assert.equal(task.status, 'paused')
    assert.equal(task.scheduledAt, iso('07:30'))
  }
  const resumed = await h.tools.get('valley_resume').execute({ ids: [task.id] })
  assert.deepEqual(resumed.changed, ['review'])
  assert.equal(task.scheduledAt, iso('08:01'))
  assert.equal(task.prompt, 'final')
  assert.equal(controller.created.length, 1)
  assert.equal(permissions.applied.length, 1)
  assert.equal(task.target.sessionId, 'session-new-1')
  assert.equal(h.scheduled.length, 1)
})

test('a schedule conflict leaves the current session untouched', async () => {
  const { ctx, task, controller, permissions, edit } = retaskFixture()
  ctx.schedule.edit = async request => {
    assert.equal(request.expectedUpdatedAt, 'v1')
    return { code: 'schedule_conflict' }
  }
  assert.equal((await edit()).code, 'edit_conflict')
  assert.deepEqual(controller.models, [])
  assert.deepEqual(permissions.applied, [])
  assert.match(task.title, /deepseek-chat/)
})

test('retask catches a changed version, target or delivery even on mutable host objects', async () => {
  for (const change of [{ updatedAt: 'v2' }, { lastDelivery: {} }, { target: { kind: 'session', sessionId: 'other' } }]) {
    const { task, ctx, controller, updated, edit } = retaskFixture()
    let reads = 0
    ctx.schedule.view = () => {
      if (++reads === 2) Object.assign(task, change)
      return task
    }
    assert.equal((await edit()).code, 'edit_conflict')
    assert.deepEqual(controller.models, [])
    assert.deepEqual(updated, [])
  }
})

test('live permission readback is required when available and never replays an ambiguous write', async () => {
  for (const issue of ['stale', 'unreadable', 'contradictory', 'verified']) {
    const { controller, permissions, updated, edit } = retaskFixture()
    let reads = 0
    permissions.current = session => {
      reads++
      assert.equal(session.id, 'live')
      if (issue === 'unreadable') throw Error('unavailable')
      return issue === 'stale' ? 'read-only' : 'read-write'
    }
    if (issue === 'contradictory') permissions.set = () => ({ currentValue: 'read-only' })
    const response = await edit()
    if (issue === 'verified') {
      assert.equal(response.changed, true)
      assert.equal(response.permission, 'read-write')
    } else {
      assert.equal(response.code, 'identity_unconfirmed', issue)
      assert.equal(response.sessionId, 'live')
    }
    assert.equal(reads, issue === 'contradictory' ? 0 : 1)
    assert.equal(updated.length, 1, 'do not replace an unverified selection with another blind write')
    assert.equal(controller.models.length, 1)
  }
})

test('retask checks unchanged pins against the live session before accepting or changing another field', async () => {
  for (const model of ['deepseek/deepseek-chat', 'deepseek/deepseek-reasoner']) {
    const { controller, permissions, updated, edit } = retaskFixture()
    permissions.current = () => 'read-write'
    assert.equal((await edit({ model, permission: 'read-only' })).code, 'identity_unconfirmed')
    assert.equal(updated.length + controller.models.length + permissions.applied.length, 0)
    permissions.current = () => 'read-only'
    const reply = await edit({ model, permission: 'read-only' })
    assert.equal(reply.changed, model.endsWith('reasoner'))
  }
})

test('mismatched live model or thinking mode cannot acknowledge an edit or continue to permission changes', async () => {
  for (const selected of [null, { provider: 'other', model: 'deepseek-reasoner' },
    { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' }]) {
    const { controller, permissions, updated, edit } = retaskFixture()
    controller.selectModel = async () => ({ selected })
    assert.equal((await edit()).code, 'identity_unconfirmed')
    assert.equal(permissions.applied.length, 0)
    assert.equal(updated.length, 1)
  }
})

test('unchanged live models also check the reasoning effort, target session and latest task version', async () => {
  for (const issue of ['session', 'effort', 'not available', 'version', 'read failed', 'verified']) {
    const { ctx, controller, permissions, updated, edit } = retaskFixture()
    const get = ctx.get.bind(ctx)
    ctx.get = key => key === 'llm' ? { resolveCallConfig() {} } : get(key)
    controller.resolveAgent = async id => ({ agent: {
      id: issue === 'session' ? 'other' : id,
      model: { current() {
        if (issue === 'not available') throw Error('profile changed')
        return { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: issue === 'effort' ? 'high' : null }
      } },
    } })
    const view = ctx.schedule.view
    let reads = 0
    ctx.schedule.view = async request => {
      const task = await view(request)
      if (++reads > 1) {
        if (issue === 'read failed') throw Error('cannot read')
        if (issue === 'version') return { ...task, updatedAt: 'v2' }
      }
      return task
    }
    const result = await edit({ model: 'deepseek/deepseek-chat', permission: 'read-only' })
    if (issue === 'verified') assert.equal(result.changed, false)
    else assert.equal(result.code, issue === 'version' ? 'edit_conflict' : issue === 'read failed' ? 'schedule_failed' : 'identity_unconfirmed', issue)
    assert.equal(updated.length + controller.models.length + permissions.applied.length, 0)
  }
})

test('a refused permission rolls back the accepted model and the title at the new version', async () => {
  const { ctx, task, controller, permissions, updated, edit } = retaskFixture()
  const original = task.title
  const save = ctx.schedule.edit
  ctx.schedule.edit = async request => {
    const result = await save(request)
    task.updatedAt = 'v' + (updated.length + 1)
    return { ...result, updatedAt: task.updatedAt }
  }
  permissions.set = async () => { throw new Error('permission refused') }
  assert.equal((await edit()).code, 'pin_failed')
  assert.deepEqual(controller.models.map(m => m.model), ['deepseek-reasoner', 'deepseek-chat'])
  assert.deepEqual(updated.map(request => request.expectedUpdatedAt), ['v1', 'v2'])
  assert.equal(task.title, original)
  assert.equal(task.target.sessionId, 'live')
})

test('a refused first field restores the title and does not try the other field', async () => {
  const { task, controller, permissions, edit } = retaskFixture()
  const original = task.title
  controller.selectModel = async () => ({ code: 'model_unavailable' })
  assert.equal((await edit()).code, 'pin_failed')
  assert.deepEqual(permissions.applied, [])
  assert.equal(task.title, original)
})

test('a competing edit or a failed recovery is surfaced without overwriting someone else', async () => {
  for (const competing of [true, false]) {
    const { task, controller, permissions, updated, edit } = retaskFixture()
    permissions.set = async () => {
      if (competing) {
        task.title = 'external change'
        task.updatedAt = 'v3'
      } else controller.selectModel = () => { throw new Error('cannot restore') }
      return { ok: false }
    }
    const result = await edit()
    assert.equal(result.code, 'identity_unconfirmed')
    assert.equal(result.sessionId, 'live')
    assert.equal(updated.length, 1)
    if (competing) assert.equal(task.title, 'external change')
  }
})

test('re-pinning a task that already owns a Session only rewrites that Session', async () => {
  const controller = fakeController()
  const { tools, scheduled } = harness({ windows: allDay }, {
    sessionController: controller,
    permissionPresets: fakePermissions(),
    sessions: { get: id => ({ id }) },
  })
  scheduled.push({
    id: 'r2',
    title: '【谷价】review ·[deepseek/deepseek-chat]',
    status: 'active',
    scheduledAt: '2026-11-17T16:30:00.000Z',
    prompt: 'review',
    target: { kind: 'session', sessionId: 'session-9' },
  })

  const result = await tools.get('valley_retask').execute({ id: 'r2', model: 'deepseek/deepseek-reasoner' })
  assert.equal(result.code, undefined)
  assert.equal(controller.created.length, 0)
  assert.deepEqual(controller.models, [
    { sessionId: 'session-9', provider: 'deepseek', model: 'deepseek-reasoner' },
  ])
  assert.equal(scheduled[0].title, '【谷价】review ·[deepseek/deepseek-reasoner]')
  // The seat is untouched: re-pinning changes what runs, not when it runs.
  assert.equal(scheduled[0].scheduledAt, '2026-11-17T16:30:00.000Z')
})

test('clearing a pin falls back to the Host default instead of keeping the old value', async () => {
  const permissions = fakePermissions()
  const { tools, scheduled } = harness({ windows: allDay }, {
    sessionController: fakeController(),
    permissionPresets: permissions,
    sessions: { get: id => ({ id }) },
  })
  scheduled.push({
    id: 'r3',
    title: '【谷价】review ·[deepseek/deepseek-chat · read-only]',
    status: 'active',
    scheduledAt: '2026-11-17T16:30:00.000Z',
    prompt: 'review',
    target: { kind: 'session', sessionId: 'session-9' },
  })

  const result = await tools.get('valley_retask').execute({ id: 'r3', permission: '' })
  assert.equal(result.code, undefined)
  // Clearing the tag without restoring the default would leave a task that says
  // "Host default" in the UI and still runs read-only.
  assert.deepEqual(permissions.applied.map(entry => entry.name), ['read-write'])
  assert.equal(scheduled[0].title, '【谷价】review ·[deepseek/deepseek-chat]')
  assert.equal(result.permission, null)
})

test('an ended task cannot change what it ran as', async () => {
  const controller = fakeController()
  const { tools, scheduled } = harness({ windows: allDay }, {
    sessionController: controller,
    permissionPresets: fakePermissions(),
    sessions: { get: id => ({ id }) },
  })
  scheduled.push({
    id: 'r4',
    title: '【谷价】done',
    status: 'ended',
    scheduledAt: '2026-11-16T16:30:00.000Z',
    prompt: 'done',
    target: { kind: 'new', create: {} },
  })
  const result = await tools.get('valley_retask').execute({ id: 'r4', permission: 'read-only' })
  assert.equal(result.code, 'ended')
  assert.equal(controller.created.length, 0)
  assert.equal(scheduled[0].title, '【谷价】done')
})

test('a permission the Host does not offer is refused with the list it does', async () => {
  const { tools, scheduled } = harness({ windows: allDay }, {
    sessionController: fakeController(),
    permissionPresets: fakePermissions(),
    sessions: { get: id => ({ id }) },
  })
  scheduled.push({
    id: 'r5',
    title: '【谷价】review',
    status: 'active',
    scheduledAt: '2026-11-17T16:30:00.000Z',
    prompt: 'review',
    target: { kind: 'session', sessionId: 'session-9' },
  })
  const result = await tools.get('valley_retask').execute({ id: 'r5', permission: 'read-everything' })
  assert.equal(result.code, 'unknown_permission')
  assert.deepEqual(result.permissions, ['read-only', 'read-write'])
})

test('re-pinning to what the task already has changes nothing', async () => {
  const controller = fakeController()
  const { tools, scheduled, updated } = harness({ windows: allDay }, {
    sessionController: controller,
    permissionPresets: fakePermissions(),
    sessions: { get: id => ({ id }) },
  })
  scheduled.push({
    id: 'r6',
    title: '【谷价】review ·[deepseek/deepseek-chat · read-only]',
    status: 'active',
    scheduledAt: '2026-11-17T16:30:00.000Z',
    prompt: 'review',
    target: { kind: 'session', sessionId: 'session-9' },
  })
  const result = await tools.get('valley_retask').execute({ id: 'r6', permission: 'read-only' })
  assert.equal(result.changed, false)
  assert.equal(controller.models.length, 0)
  assert.equal(updated.length, 0)
})

test('valley_options lists the routable models and the permission presets', async () => {
  const controller = fakeController()
  const { tools } = harness({}, { sessionController: controller, permissionPresets: fakePermissions() })
  const result = await tools.get('valley_options').execute({})
  assert.deepEqual(result.models.map(entry => entry.value), [
    'deepseek/deepseek-chat', 'deepseek/deepseek-reasoner',
  ])
  assert.equal(result.defaultModel, 'deepseek/deepseek-chat')
  assert.deepEqual(result.permissions.map(entry => entry.value), ['read-only', 'read-write'])
  assert.equal(result.defaultPermission, 'read-write')
})

test('valley_options reports a Host that cannot enumerate a setting as null', async () => {
  const { tools } = harness({})
  const result = await tools.get('valley_options').execute({})
  assert.equal(result.models, null)
  assert.equal(result.defaultModel, null)
  assert.equal(result.permissions, null)
  assert.equal(result.defaultPermission, null)
})

test('panel state endpoint carries the picker choices', async () => {
  const { tools, ctx } = harness({}, {
    sessionController: fakeController(),
    permissionPresets: fakePermissions(),
  })
  const config = testing.resolveConfig({})
  const response = fakeResponse()
  await testing.handleHttp(config, apiOf(tools), fakeRequest(), response, ctx)
  assert.equal(response.record.status, 200)
  const payload = JSON.parse(response.record.body)
  assert.equal(payload.choices.models.length, 2)
  assert.equal(payload.choices.permissions.length, 2)
})

test('panel state endpoint carries the workspaces the form can pick', async () => {
  const { tools, ctx } = harness({}, {
    workspaceRegistry: {
      list: () => [
        { id: 'ws-1', title: '插件', path: 'O:\\示例工程\\插件' },
        { id: 'ws-2', path: 'C:\\tmp\\no-title' },
        { id: 'ws-3', title: 'broken', path: '' },
      ],
    },
    workingDirectory: { defaultDirectory: 'C:\\Users\\Example\\Documents\\deepseek-harness\\default-workspace' },
    directoryPickerController: { pick() {} },
  })
  const response = fakeResponse()
  await testing.handleHttp(testing.resolveConfig({}), apiOf(tools), fakeRequest(), response, ctx)
  assert.equal(response.record.status, 200)
  const payload = JSON.parse(response.record.body)
  assert.deepEqual(payload.workspaces, [
    { id: 'ws-1', title: '插件', path: 'O:\\示例工程\\插件' },
    { id: 'ws-2', title: 'C:\\tmp\\no-title', path: 'C:\\tmp\\no-title' },
  ], 'a workspace without a title is named by its folder, and a pathless one is skipped')
  assert.equal(payload.defaultDirectory, 'C:\\Users\\Example\\Documents\\deepseek-harness\\default-workspace')
  assert.equal(payload.canPickDirectory, true)
})

test('the panel still renders without a workspace registry', async () => {
  const { tools, ctx } = harness({}, {})
  const response = fakeResponse()
  await testing.handleHttp(testing.resolveConfig({}), apiOf(tools), fakeRequest(), response, ctx)
  assert.equal(response.record.status, 200)
  const payload = JSON.parse(response.record.body)
  assert.deepEqual(payload.workspaces, [])
  assert.equal(payload.defaultDirectory, '')
  assert.equal(payload.canPickDirectory, false)
})

test('the panel creates the workspace the form asked for', async () => {
  const created = []
  const { tools, ctx } = harness({}, {
    workspaceRegistry: {
      list: () => [],
      async create(path, title) {
        created.push({ path, title })
        return { id: 'ws-9', title: title ?? 'weekly', path }
      },
    },
  })
  const response = fakeResponse()
  await testing.handleHttp(
    testing.resolveConfig({}),
    apiOf(tools),
    fakeRequest({ method: 'POST', url: '/api/valley-queue/workspace', body: { path: '  O:\\projects\\weekly  ', title: ' 周报 ' } }),
    response,
    ctx,
  )
  assert.equal(response.record.status, 200)
  assert.deepEqual(created, [{ path: 'O:\\projects\\weekly', title: '周报' }], 'the path and title are trimmed')
  const payload = JSON.parse(response.record.body)
  assert.equal(payload.ok, true)
  assert.deepEqual(payload.workspace, { id: 'ws-9', title: '周报', path: 'O:\\projects\\weekly' })
})

test('the workspace route explains an empty folder and a refused one', async () => {
  const { tools, ctx } = harness({}, {
    workspaceRegistry: { list: () => [], async create(path) { throw new Error(`no folder at ${path}`) } },
  })
  const config = testing.resolveConfig({})

  const empty = fakeResponse()
  await testing.handleHttp(config, apiOf(tools), fakeRequest({ method: 'POST', url: '/api/valley-queue/workspace', body: { path: '   ' } }), empty, ctx)
  assert.equal(empty.record.status, 400)
  assert.equal(JSON.parse(empty.record.body).error, 'cwd-empty')

  const refused = fakeResponse()
  await testing.handleHttp(config, apiOf(tools), fakeRequest({ method: 'POST', url: '/api/valley-queue/workspace', body: { path: 'C:\\nope' } }), refused, ctx)
  assert.equal(refused.record.status, 400)
  const payload = JSON.parse(refused.record.body)
  assert.equal(payload.error, 'workspace-create-failed')
  assert.match(payload.detail, /no folder at C:\\nope/, 'the reason reaches the panel so it can be shown')
  assert.equal(payload.reason, 'unknown', 'an unlabelled failure is not dressed up as a known one')
})

test('a refused workspace says which kind of refusal it was', async () => {
  const cases = [
    [{ code: 'ENOENT' }, 'missing'],
    [{ code: 'ENOTDIR' }, 'not-directory'],
    [{ code: 'EACCES' }, 'denied'],
    [{ code: 'EPERM' }, 'denied'],
    [{ code: 'EEXIST' }, 'duplicate'],
  ]
  for (const [extra, expected] of cases) {
    const { tools, ctx } = harness({}, {
      workspaceRegistry: {
        list: () => [],
        async create() {
          const error = new Error(`registry refused (${extra.code})`)
          Object.assign(error, extra)
          throw error
        },
      },
    })
    const response = fakeResponse()
    await testing.handleHttp(
      testing.resolveConfig({}),
      apiOf(tools),
      fakeRequest({ method: 'POST', url: '/api/valley-queue/workspace', body: { path: 'C:\\somewhere' } }),
      response,
      ctx,
    )
    assert.equal(response.record.status, 400)
    assert.equal(JSON.parse(response.record.body).reason, expected, `${extra.code} maps to ${expected}`)
  }
})

test('the workspace route says so when the Host has no registry', async () => {
  const { tools } = harness({}, {})
  const response = fakeResponse()
  await testing.handleHttp(
    testing.resolveConfig({}),
    apiOf(tools),
    fakeRequest({ method: 'POST', url: '/api/valley-queue/workspace', body: { path: 'C:\\somewhere' } }),
    response,
  )
  assert.equal(response.record.status, 501)
  assert.equal(JSON.parse(response.record.body).error, 'workspace-unavailable')
})

test('the folder chooser hands back whatever the Host picked', async () => {
  const signals = []
  const { tools, ctx } = harness({}, {
    directoryPickerController: {
      async pick(signal) {
        signals.push(signal)
        return 'O:\\picked'
      },
    },
  })
  const response = fakeResponse()
  await testing.handleHttp(
    testing.resolveConfig({}),
    apiOf(tools),
    fakeRequest({ method: 'POST', url: '/api/valley-queue/pick-directory' }),
    response,
    ctx,
  )
  assert.equal(response.record.status, 200)
  assert.deepEqual(JSON.parse(response.record.body), { ok: true, path: 'O:\\picked' })
  assert.equal(signals.length, 1, 'the chooser is opened once')
  assert.equal(typeof signals[0]?.aborted, 'boolean', 'and gets an abort signal')
})

test('the folder chooser reports a failed or missing picker', async () => {
  const failing = harness({}, {
    directoryPickerController: { async pick() { throw new Error('no display') } },
  })
  const failed = fakeResponse()
  await testing.handleHttp(
    testing.resolveConfig({}),
    apiOf(failing.tools),
    fakeRequest({ method: 'POST', url: '/api/valley-queue/pick-directory' }),
    failed,
    failing.ctx,
  )
  assert.equal(failed.record.status, 400)
  const payload = JSON.parse(failed.record.body)
  assert.equal(payload.error, 'directory-pick-failed')
  assert.match(payload.detail, /no display/)

  const missing = harness({}, {})
  const unavailable = fakeResponse()
  await testing.handleHttp(
    testing.resolveConfig({}),
    apiOf(missing.tools),
    fakeRequest({ method: 'POST', url: '/api/valley-queue/pick-directory' }),
    unavailable,
    missing.ctx,
  )
  assert.equal(unavailable.record.status, 501)
  assert.equal(JSON.parse(unavailable.record.body).error, 'directory-picker-unavailable')
})

test('valley_queue says whether a task is still running and what it cost', async () => {
  const { tools, scheduled } = harness({}, {
    sessionController: { async list() { return { items: [{ sessionId: 'session-abc12345', running: false, blank: false }] } } },
    costMeter: { async getTopSessions() { return { sessions: [{ id: 'session-abc12345', cost: 0.42, apiCost: 0.4 }] } } },
  })
  scheduled.push({
    id: 'e1',
    title: '【谷价】done',
    status: 'ended',
    scheduledAt: '2026-11-16T16:30:00.000Z',
    lastDelivery: {
      scheduledAt: '2026-11-16T16:30:00.000Z',
      deliveredAt: '2026-11-16T16:30:02.000Z',
      messageId: 'm1',
      targetSessionId: 'session-abc12345',
    },
    target: { kind: 'new', create: {} },
  })
  const result = await tools.get('valley_queue').execute({ active: false })
  assert.deepEqual(result.items[0].receipt, { state: 'done', costUsd: 0.42, apiCostUsd: 0.4 })
  // One delivered task that cost 0.42 is the whole sample, so the estimate is
  // measured rather than configured.
  assert.deepEqual(result.estimate, { costUsd: 0.42, samples: 1 })
})

test('a delivered task still in flight reads as running', async () => {
  const { tools, scheduled } = harness({}, {
    sessionController: { async list() { return { items: [{ sessionId: 's-1', running: true, blank: false }] } } },
  })
  scheduled.push({
    id: 'e1',
    title: '【谷价】running',
    status: 'ended',
    scheduledAt: '2026-11-16T16:30:00.000Z',
    lastDelivery: { deliveredAt: '2026-11-16T16:30:02.000Z', targetSessionId: 's-1' },
    target: { kind: 'new', create: {} },
  })
  const result = await tools.get('valley_queue').execute({ active: false })
  assert.equal(result.items[0].receipt.state, 'running')
})

test('a delivered task whose Session has not started yet reads as pending', async () => {
  const { tools, scheduled } = harness({}, {
    sessionController: { async list() { return { items: [{ sessionId: 's-1', running: false, blank: true }] } } },
  })
  scheduled.push({
    id: 'e1',
    title: '【谷价】waiting to start',
    status: 'ended',
    scheduledAt: '2026-11-16T16:30:00.000Z',
    lastDelivery: { deliveredAt: '2026-11-16T16:30:02.000Z', targetSessionId: 's-1' },
    target: { kind: 'new', create: {} },
  })
  const result = await tools.get('valley_queue').execute({ active: false })
  assert.equal(result.items[0].receipt.state, 'pending')
})

test('the budget estimates a task from what delivered tasks actually cost', async () => {
  const { tools, scheduled } = harness(
    { dailyBudgetUsd: 5, windows: allDay },
    {
      costMeter: {
        async getState() { return { today: { cost: 1 } } },
        async getTopSessions() { return { sessions: [{ id: 's-1', cost: 2 }, { id: 's-2', cost: 4 }] } },
      },
    },
  )
  for (const [id, sessionId] of [['e1', 's-1'], ['e2', 's-2']]) {
    scheduled.push({
      id,
      title: '【谷价】past',
      status: 'ended',
      scheduledAt: '2026-11-16T16:30:00.000Z',
      lastDelivery: { deliveredAt: '2026-11-16T16:30:02.000Z', targetSessionId: sessionId },
      target: { kind: 'new', create: {} },
    })
  }
  const state = await tools.get('valley_window').execute({})
  // (2 + 4) / 2, measured from the two runs that really happened.
  assert.equal(state.budget.averageRunCostUsd, 3)
  assert.equal(state.budget.runSamples, 2)
  // $4 left at $3 a task still buys one more task.
  assert.equal(state.budget.affordableTasks, 1)
})

test('an exact decimal fit agrees with the displayed count, without rounding away real overages', async () => {
  let spent = 0.10
  const costMeter = {
    getState: async () => ({ today: { cost: spent } }),
    getTopSessions: async () => ({ sessions: [{ id: 'prior', cost: 0.20 }] }),
  }
  const { tools, created } = harness({ windows: allDay, dailyBudgetUsd: 0.30 }, { costMeter }, [{
    id: 'old', title: '【谷价】old', status: 'ended', lastDelivery: { targetSessionId: 'prior' },
  }])
  const preview = () => tools.get('valley_preview').execute({ count: 1 })
  const enqueue = () => tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'one' }] }, { agent })
  const exact = await preview()
  assert.equal(exact.budget.affordableTasks, 1)
  assert.equal(exact.admissionRefused, null)
  assert.equal((await enqueue()).scheduledCount, 1)
  spent = 0.100001
  const over = await preview()
  assert.equal(over.budget.affordableTasks, 0)
  assert.equal(over.admissionRefused.code, 'budget_exceeded')
  assert.equal((await enqueue()).code, 'budget_exceeded')
  assert.equal(created.length, 1)
})

test('the budget averages only the five most recent runs', async () => {
  const costs = [9, 9, 0.5, 0.5, 0.5, 0.5, 0.5]
  const { tools, scheduled } = harness(
    { dailyBudgetUsd: 50, windows: allDay },
    {
      costMeter: {
        async getState() { return { today: { cost: 0 } } },
        async getTopSessions() { return { sessions: costs.map((cost, i) => ({ id: `s-${i}`, cost })) } },
      },
    },
  )
  costs.forEach((_, i) => {
    scheduled.push({
      id: `e${i}`,
      title: '【谷价】past',
      status: 'ended',
      scheduledAt: '2026-11-16T16:30:00.000Z',
      lastDelivery: { deliveredAt: `2026-11-16T16:30:0${i}.000Z`, targetSessionId: `s-${i}` },
      target: { kind: 'new', create: {} },
    })
  })
  // The Host can list the newest tasks first.
  scheduled.reverse()
  const state = await tools.get('valley_window').execute({})
  // The two oldest $9 runs are outside the window, so the average is the five
  // $0.50 runs — not (0.5*5 + 9 + 9) / 7.
  assert.equal(state.budget.averageRunCostUsd, 0.5)
  assert.equal(state.budget.runSamples, 5)
})

test('a run that billed nothing leaves no sample and no invented price', async () => {
  const { tools, scheduled } = harness(
    { dailyBudgetUsd: 5, windows: allDay },
    {
      costMeter: {
        async getState() { return { today: { cost: 1 } } },
        // A failed task bills nothing; it must not become a 0.00 average.
        async getTopSessions() { return { sessions: [{ id: 's-1', cost: 0 }] } },
      },
    },
  )
  scheduled.push({
    id: 'e1',
    title: '【谷价】failed',
    status: 'ended',
    scheduledAt: '2026-11-16T16:30:00.000Z',
    lastDelivery: { deliveredAt: '2026-11-16T16:30:02.000Z', targetSessionId: 's-1' },
    target: { kind: 'new', create: {} },
  })
  const state = await tools.get('valley_window').execute({})
  assert.equal(state.budget.averageRunCostUsd, null)
  assert.equal(state.budget.runSamples, 0)
  assert.equal(state.budget.affordableTasks, null)
})

test('a measured estimate decides whether the budget admits a batch', async () => {
  const { tools, scheduled } = harness(
    { dailyBudgetUsd: 5, windows: allDay },
    {
      costMeter: {
        async getState() { return { today: { cost: 1 } } },
        async getTopSessions() { return { sessions: [{ id: 's-1', cost: 4 }] } },
      },
    },
  )
  scheduled.push({
    id: 'e1',
    title: '【谷价】past',
    status: 'ended',
    scheduledAt: '2026-11-16T16:30:00.000Z',
    lastDelivery: { deliveredAt: '2026-11-16T16:30:02.000Z', targetSessionId: 's-1' },
    target: { kind: 'new', create: {} },
  })
  // $4 left, $4 a task: one task fits, two do not.
  const result = await tools.get('valley_enqueue').execute({
    tasks: [{ prompt: 'one' }, { prompt: 'two' }],
  }, { agent })
  assert.equal(result.code, 'budget_exceeded')
  assert.equal(result.averageRunCostUsd, 4)
  assert.equal(result.estimatedCostUsd, 8)
})

// A pinned task must keep its original Session, even when a legacy prefix is used.
test('editing task text in place preserves timing, identity, pause state and the original prefix', async () => {
  for (const status of ['active', 'paused']) {
    const task = {
      id: 'keep', title: '[old]Original ·[demo/small · reader]', prompt: 'old', status,
      scheduledAt: new Date(Date.now() + 3600000).toISOString(), updatedAt: 'v1',
      target: { kind: 'session', sessionId: 'pinned' },
    }
    const h = harness({ titlePrefixHistory: ['[old]'] }, {}, [task])
    const before = structuredClone(task)
    const query = await h.tools.get('valley_queue').execute({ active: false, detail: true })
    assert.equal(query.items[0].editTitle, 'Original')
    assert.equal(query.items[0].updatedAt, 'v1')
    const res = fakeResponse()
    await testing.handleHttp(testing.resolveConfig({}), apiOf(h.tools), fakeRequest({
      method: 'POST', url: '/api/valley-queue/retask',
      body: { id: 'keep', expectedUpdatedAt: 'v1', title: 'Updated', prompt: '  New task  ', cwd: '/ignored' },
    }), res, h.ctx)
    const reply = JSON.parse(res.record.body)
    assert.equal(reply.result.changed, true)
    const patch = { title: '[old]Updated ·[demo/small · reader]', prompt: 'New task' }
    assert.deepEqual(h.updated, [{ action: 'update', id: task.id, expectedUpdatedAt: 'v1', patch }])
    assert.deepEqual(task, { ...before, ...patch })
    assert.equal(h.created.length, 0)
  }
})

test('text edits keep omitted fields and never import an identity tag from user text', async () => {
  const task = {
    id: 'text', title: '【谷价】One', prompt: 'Original', status: 'active',
    scheduledAt: new Date(Date.now() + 3600000).toISOString(),
    target: { kind: 'new', create: { cwd: 'D:/demo', agentPreset: 'reviewer' } },
  }
  const h = harness({}, {}, [task])
  const edit = input => h.tools.get('valley_retask').execute({ id: task.id, ...input })
  for (const [args, code] of [
    [{ title: 'Faux ·[provider/other]' }, 'invalid_title'], [{ title: 'Faux ·[]' }, 'invalid_title'],
    [{ title: 'X'.repeat(180) }, 'title_too_long'], [{ prompt: '  ' }, 'invalid_input'],
    [{ prompt: null }, 'invalid_input'], [{ title: 1 }, 'invalid_input'], [{ title: 'a', model: 'b/c' }, 'invalid_input'],
  ]) assert.equal((await edit(args)).code, code)
  assert.equal((await edit({ prompt: 'Original' })).changed, false)
  assert.equal(h.updated.length, 0)
  assert.equal((await edit({ prompt: 'First\nSecond' })).changed, true)
  assert.deepEqual(h.updated[0].patch, { prompt: 'First\nSecond' })
  assert.equal(h.updated[0].expectedUpdatedAt, null)
  assert.equal((await edit({ title: '' })).changed, true)
  assert.deepEqual(h.updated[1].patch, { title: '【谷价】First' })
  assert.equal(task.target.create.cwd, 'D:/demo')
})

test('text edits do not mutate or retry when an entry changes, fires, disappears or loses its response', async () => {
  for (const [change, code] of [
    [{ updatedAt: 'v2' }, 'edit_conflict'], [{ executionActive: true }, 'edit_conflict'],
    [{ title: 'not ours' }, 'not_queued'], [{ status: 'ended' }, 'ended'], [{ lastDelivery: {} }, 'ended'],
  ]) {
    const { task, ctx, updated } = retaskFixture()
    Object.assign(task, change)
    const result = await testing.retaskPin(ctx, testing.resolveConfig(), { id: task.id, prompt: 'changed', expectedUpdatedAt: 'v1' })
    assert.equal(result.code, code)
    assert.equal(updated.length, 0)
  }
  for (const mode of ['conflict', 'missing', 'timeout']) {
    const { ctx, task } = retaskFixture()
    let attempts = 0
    ctx.schedule.edit = async () => {
      attempts++
      if (mode === 'timeout') throw Error('lost response')
      return mode === 'conflict' ? { code: 'schedule_conflict' } : { id: task.id }
    }
    const r = await testing.retaskPin(ctx, testing.resolveConfig(), { id: task.id, prompt: 'changed' })
    assert.equal(r.code, mode === 'conflict' ? 'edit_conflict' : 'edit_unconfirmed')
    assert.equal(attempts, 1)
  }
})

/** A real Host versions each schedule edit even when the clock has not advanced. */
function timingHarness(changes = {}, settings = {}, services = {}) {
  const now = Date.now()
  const item = {
    id: 'timing', title: '【谷价】Review', prompt: 'Do not change', kind: 'at', status: 'paused',
    scheduledAt: new Date(now - 120000).toISOString(), updatedAt: new Date(now - 1000).toISOString(),
    createdAt: new Date(now - 3600000).toISOString(),
    target: { kind: 'new', create: { cwd: '/project' } }, ...changes,
  }
  const options = { windowsSource: 'config', windows: allDay, repairOnStart: false, ...settings }
  const h = harness(options, services, [item])
  const baseConfig = testing.resolveConfig(options)
  const config = { ...baseConfig, staticBase: baseConfig }
  const { schedule } = h.ctx
  schedule.history = async ({ id }) => ({ id, records: [], earlierRecordsPruned: false, earlierRecordsUnavailable: false })
  const edit = schedule.edit
  schedule.edit = async request => {
    if (request.expectedUpdatedAt !== item.updatedAt) return { code: 'schedule_conflict' }
    const entry = await edit(request)
    item.updatedAt = new Date(Math.max(Date.now(), Date.parse(item.updatedAt) + 1)).toISOString()
    return { ...entry, updatedAt: item.updatedAt }
  }
  const original = structuredClone(item)
  const request = { action: 'requeue', id: item.id, expectedUpdatedAt: item.updatedAt, confirmedUndelivered: true }
  const post = async (body = request) => {
    const res = fakeResponse()
    await testing.handleHttp(config, apiOf(h.tools), fakeRequest({
      url: '/api/valley-queue/reschedule', method: 'POST', body,
    }), res, h.ctx)
    assert.equal(res.record.status, 200)
    return JSON.parse(res.record.body)
  }
  return { ...h, item, config, original, post, request, schedule }
}

test('one verified re-seat updates the same unarmed record once, preserving content, target and daily allowance', async () => {
  for (const status of ['paused', 'ended']) {
    const h = timingHarness({ status }, { maxTasksPerDay: 1 })
    const [first, second] = await Promise.all([h.post(), h.post()])
    assert.equal(first.ok, true)
    assert.equal(first.result.id, h.item.id)
    assert.equal(first.result.from, h.original.scheduledAt)
    assert.equal(h.item.scheduledAt, first.result.to)
    assert.ok(Date.parse(first.result.to) > Date.now())
    assert.equal(second.result.code, 'edit_conflict')
    assert.equal(h.item.status, 'active')
    assert.deepEqual(h.item.target, h.original.target)
    assert.equal(h.item.prompt, h.original.prompt)
    assert.equal(h.updated.length, 1)
    assert.equal(h.updated[0].expectedUpdatedAt, h.original.updatedAt)
    assert.deepEqual(Object.keys(h.updated[0].patch).sort(), ['active', 'timing'])
    assert.equal(h.created.length, 0)
  }
})

test('missing receipts alone cannot trigger re-delivery through tool, startup, bulk repair or single POST', async () => {
  const h = timingHarness()
  for (const patch of [{ action: '' }, { expectedUpdatedAt: '' }, { confirmedUndelivered: false }, { confirmedUndelivered: 'true' }]) {
    assert.equal((await h.post({ ...h.request, ...patch })).result.code, 'confirmation_required')
  }
  assert.equal((await h.tools.get('valley_resume').execute({ ids: ['timing'] })).code, 'verify_delivery')
  for (const change of [
    { status: 'active' }, { executionActive: true }, { lastDelivery: { targetSessionId: 'sent' } },
    { title: 'Not ours' }, { kind: 'daily' }, { scheduledAt: new Date(Date.now() + 180000).toISOString() },
    { updatedAt: new Date(Date.now() - 600000).toISOString() },
  ]) {
    const blocked = timingHarness(change)
    assert.equal((await blocked.post()).ok, false)
    assert.equal(blocked.updated.length, 0)
  }
  const active = timingHarness({ status: 'active' }, { repairOnStart: true })
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(active.updated.length, 0)
  const repaired = await active.tools.get('valley_repair').execute({})
  assert.deepEqual(repaired.rejected, [{ id: 'timing', reason: 'verify_delivery' }])
  assert.equal(h.updated.length, 0)
})

test('even confirmed re-seating refuses incomplete, pruned, unavailable or conflicting history', async () => {
  for (const page of [null, {}, { records: [{}] }, { nextBefore: 'more' }, { earlierRecordsUnavailable: true },
    { earlierRecordsPruned: true }, { id: 'other' }, { code: 'schedule_not_found' }]) {
    const h = timingHarness()
    const history = h.schedule.history
    h.schedule.history = page && (async req => Object.keys(page).length ? { ...await history(req), ...page } : page)
    assert.equal((await h.post()).result.code, 'history_uncertain')
    assert.equal(h.updated.length, 0)
  }
  const changed = timingHarness()
  const history = changed.schedule.history
  changed.schedule.history = async req => {
    changed.item.lastDelivery = { targetSessionId: 'delivered' }
    return history(req)
  }
  assert.equal((await changed.post()).result.code, 'edit_conflict')
  assert.equal(changed.updated.length, 0)
})

test('re-seating checks the latest budget, queue occupancy and stored version before writing', async () => {
  const noMeter = timingHarness({}, { dailyBudgetUsd: 1 })
  assert.equal((await noMeter.post()).result.code, 'budget_unavailable')
  const full = timingHarness({}, { dailyBudgetUsd: 1 }, { costMeter: { getState: async () => ({ today: { cost: 1 } }) } })
  assert.equal((await full.post()).result.code, 'budget_exceeded')
  const race = timingHarness({}, { maxQueued: 1, dailyBudgetUsd: 3 }, {
    costMeter: { getState: async () => {
      race.scheduled.push({ ...race.item, id: 'took-place', status: 'active' })
      return { today: { cost: 0 } }
    } },
  })
  assert.equal((await race.post()).result.code, 'queue_full')
  const conflict = timingHarness()
  conflict.schedule.edit = () => ({ code: 'schedule_conflict' })
  assert.equal((await conflict.post()).result.code, 'edit_conflict')
  for (const h of [noMeter, full, race, conflict]) assert.deepEqual(h.item, h.original)
})

test('lost timing acknowledgement is checked against durable state and never retried', async () => {
  for (const committed of [true, false]) {
    const h = timingHarness()
    let writes = 0
    const edit = h.schedule.edit
    h.schedule.edit = async request => {
      writes++
      if (committed) await edit(request)
      throw new Error('lost')
    }
    const reply = await h.post()
    assert.equal(writes, 1)
    assert.equal(reply.ok, committed)
    if (!committed) {
      assert.equal(reply.result.code, 'edit_unconfirmed')
      assert.deepEqual(h.item, h.original)
    }
  }
})

test('a missing, broken or malformed price sheet explains fallback and clears its reason on recovery', async () => {
  const source = testing.resolveConfig({ windows: [{ start: '23:00', end: '06:00' }] })
  const live = { ...source }
  for (const [meter, reason] of [
    [undefined, 'meter_missing'], [{ getLocalState: () => { throw Error('private details') } }, 'read_failed'],
    [fakeMeter({}), 'invalid_policy'], [fakeMeter({ peakEnabled: true, peakWindows: [{ start: 1 }] }), 'invalid_policy'],
    [fakeMeter({ peakEnabled: true, peakWindows: [] }), null], [fakeMeter({ peakEnabled: false }), null],
    [fakeMeter(deepseekPeak), null],
  ]) {
    await testing.refreshConfig({ get: () => meter }, live, live)
    assert.equal(live.fallbackReason, reason)
    if (reason) {
      assert.deepEqual(live.windows, source.windows)
      assert.equal(live.peakSource, 'unavailable')
    } else assert.equal(live.peakSource, 'costMeter')
  }
})

test('a stale panel quote is refused before creating any session, even when the hours happen to agree', async () => {
  let sheet = { peakEnabled: false }
  const options = { windows: allDay }
  const h = harness(options, { costMeter: { getLocalState: () => ({ config: sheet }) } })
  await new Promise(resolve => setImmediate(resolve))
  const old = await h.tools.get('valley_window').execute({})
  assert.equal(old.hoursOrigin, 'auto')
  sheet = {}
  const request = async expectedPricing => {
    const response = fakeResponse()
    await testing.handleHttp(testing.resolveConfig(options), apiOf(h.tools), fakeRequest({
      url: '/api/valley-queue/enqueue', method: 'POST',
      body: { tasks: [{ prompt: 'Keep the draft' }], expectedPricing },
    }), response, h.ctx)
    return JSON.parse(response.record.body)
  }
  const stale = await request(old.pricingKey)
  assert.equal(stale.result.code, 'pricing_changed')
  assert.equal(h.created.length, 0)
  const latest = await h.tools.get('valley_window').execute({})
  assert.equal(latest.hoursOrigin, 'fallback')
  assert.equal(latest.fallbackReason, 'invalid_policy')
  assert.equal((await request(latest.pricingKey)).ok, true)
  assert.equal(h.created.length, 1)
})

test('a changed price sheet reports only affected reservations and distinguishes moves from retained starts', async () => {
  for (const repairOnWindowChange of [true, false]) {
    let start = 10
    const meter = { getLocalState: async () => ({ config: {
      peakEnabled: true, peakSchedule: 'utc-weekdays', peakWindows: [{ start, end: 12 }],
    } }) }
    const host = clockHost({
      settings: { windowsSource: 'costMeter', repairOnWindowChange },
      tasks: [pending('changed', '09:00'), pending('safe', '13:30'), pending('paused', '09:00', { status: 'paused' })],
      services: { costMeter: meter },
    })
    await host.ready
    start = 8.5
    await host.tick('08:11')
    assert.deepEqual(host.config.lastPriceChange.changes, [{
      id: 'changed', fromLocal: '2026-11-18 09:00:00 (UTC)', toLocal: repairOnWindowChange ? '2026-11-18 12:00:00 (UTC)' : null,
    }])
    assert.equal(host.updated.length, repairOnWindowChange ? 1 : 0)
  }
})

test('the add preview identifies a holiday in the schedule zone across midnight in the display zone', async t => {
  t.mock.method(Date, 'now', () => utc('16:30'))
  const costMeter = fakeMeter({
    peakEnabled: true, peakWindows: [{ start: 0, end: 24 }], peakHolidays: ['2026-11-19'],
  })
  const h = harness({ timeZone: 'UTC' }, { costMeter })
  await new Promise(resolve => setImmediate(resolve))
  const queue = await h.tools.get('valley_queue').execute({})
  assert.equal(queue.nextSlot.holiday, true)
  assert.match(queue.nextSlot.atLocal, /^2026-11-18/)
})

test('pinned folders use one header list after restart without activating agents or reading unrelated paths', async () => {
  let lists = 0
  let activations = 0
  const service = {
    list: async () => {
      lists++
      return { items: [
        { id: 'a', cwd: '/repo' }, { sessionId: 'b', cwd: '/repo' }, { id: 'c' },
        { id: 'elsewhere', cwd: '/private' },
      ] }
    },
    resolveAgent: () => { activations++ },
  }
  const tasks = ['a', 'b', 'c'].map(id =>
    pending(id, '09:00', { target: { kind: 'session', sessionId: id } }))
  const h = harness({ windows: allDay }, { sessionController: service }, tasks)
  const queue = await h.tools.get('valley_queue').execute({ active: false })
  assert.deepEqual(queue.items.map(item => item.cwd), ['/repo', '/repo', null])
  assert.equal(lists, 1)
  assert.equal(activations, 0)
  assert.doesNotMatch(JSON.stringify(queue), /private|elsewhere/)
})

test('running and queued sessions reuse the same receipt snapshot for workspace notices', async () => {
  let lists = 0
  const sessionController = { list: async () => {
    lists++
    return { items: [{ id: 'live', running: true, cwd: '/repo' }, { id: 'waiting', cwd: '/repo' }] }
  } }
  const h = harness({ windows: allDay }, { sessionController }, [
    delivered('live'), pending('pin', '09:00', { target: { kind: 'session', sessionId: 'waiting' } }),
  ])
  const queue = await h.tools.get('valley_queue').execute({ active: false })
  assert.equal(lists, 1)
  assert.equal(queue.items[0].receipt.state, 'running')
  assert.deepEqual(queue.items.map(item => item.cwd), ['/repo', '/repo'])
})

function advanceHarness(changes, options, services) {
  const h = timingHarness({ status: 'active', scheduledAt: new Date(Date.now() + 600000).toISOString(), ...changes }, options, services)
  const base = { id: h.item.id, expectedUpdatedAt: h.item.updatedAt }
  return {
    ...h,
    preview: () => h.post({ ...base, action: 'preview_advance' }),
    advance: (quote, extra) => h.post({ ...base, action: 'advance', confirmedPrice: true, quote, ...extra }),
  }
}

test('starting early requires a fresh single-use quote and atomically replaces the original future time', async t => {
  t.mock.method(Date, 'now', () => utc('08:00'))
  const h = advanceHarness({}, { maxQueued: 1, maxTasksPerDay: 1 })
  const preview = await h.preview()
  assert.equal(preview.result.price, 'unknown')
  assert.equal(preview.result.delaySeconds, 10)
  assert.equal(h.updated.length, 0)
  const token = preview.result.quote
  assert.equal((await h.advance(token, { confirmedPrice: false })).result.code, 'confirmation_required')
  assert.equal((await h.advance('guessed')).result.code, 'confirmation_required')
  const results = await Promise.all([h.advance(token), h.advance(token)])
  assert.deepEqual(results.map(reply => reply.ok), [true, false])
  assert.equal(h.updated.length, 1)
  assert.equal(h.scheduled.length, 1)
  assert.equal(h.created.length, 0)
  assert.equal(h.item.scheduledAt, '2026-11-18T08:00:10.000Z')
  assert.deepEqual(h.item.target, h.original.target)
  assert.equal(h.item.prompt, h.original.prompt)
  assert.equal(h.updated[0].expectedUpdatedAt, h.original.updatedAt)
  // A new instance has no quote and may see a peak-only period at startup.
  const restart = testing.resolveConfig({ timeZone: 'UTC', windows: [{ start: '09:00', end: '17:00' }] })
  const check = await testing.repairSeats(h.ctx, restart)
  assert.deepEqual(check.kept, [h.item.id])
  assert.equal(h.updated.length, 1)
})

test('an early start has no rendering or submission path for near, active execution, delivered or recurring tasks', async t => {
  t.mock.method(Date, 'now', () => utc('08:00'))
  for (const changes of [
    { scheduledAt: new Date(utc('08:00') + 30000).toISOString() },
    { status: 'paused' }, { status: 'ended' }, { executionActive: true }, { updatedAt: null },
    { lastDelivery: { targetSessionId: 'sent' } }, { kind: 'daily' }, { deliveryFloorEndsAt: iso('08:02') },
  ]) {
    const h = advanceHarness(changes)
    assert.equal((await h.preview()).ok, false)
    const item = (await h.tools.get('valley_queue').execute({ active: false })).items[0]
    if (changes.kind === 'daily') assert.equal(item, undefined)
    else assert.equal(item.canAdvance, false)
    assert.equal(h.updated.length, 0)
  }
})

test('pricing, a shrinking budget, t-minus-30s, intervening delivery, expiry and version drift invalidate early starts', async t => {
  let now = utc('08:00')
  t.mock.method(Date, 'now', () => now)
  for (const [cause, code] of [
    ['price', 'quote_changed'], ['spend', 'quote_changed'], ['exhausted', 'budget_exceeded'],
    ['expired', 'quote_changed'], ['version', 'edit_conflict'], ['delivery', 'edit_conflict'],
    ['time', 'edit_conflict'], ['collision', 'start_collision'], ['replaced', 'confirmation_required'],
  ]) {
    now = utc('08:00')
    let cost = 1
    let price = { peakEnabled: false }
    const meter = { getLocalState: () => ({ config: price }), getState: () => ({ today: { cost } }) }
    const h = advanceHarness({}, { windowsSource: 'costMeter', dailyBudgetUsd: 3 }, { costMeter: meter })
    const result = (await h.preview()).result
    assert.equal(result.price, 'valley')
    assert.equal(result.remainingUsd, 2)
    if (cause === 'price') price = { peakEnabled: true, peakWindows: [{ start: 0, end: 24 }] }
    if (cause === 'spend') cost = 1.5
    if (cause === 'exhausted') cost = 3
    if (cause === 'expired') now += 60000
    if (cause === 'version') h.item.updatedAt = iso('08:01')
    if (cause === 'delivery') h.item.lastDelivery = { targetSessionId: 'another' }
    if (cause === 'time') now += 575000
    if (cause === 'collision') h.scheduled.push(pending('other', '08:01'))
    if (cause === 'replaced') await h.preview()
    assert.equal((await h.advance(result.quote)).result.code, code, cause)
    assert.equal(h.updated.length, 0)
    assert.equal(h.item.scheduledAt, h.original.scheduledAt)
    assert.equal(h.created.length, 0)
  }
})

test('the early-start quote distinguishes peak, closing, unknown and budget rollover without making a booking', async t => {
  let now = utc('08:00')
  t.mock.method(Date, 'now', () => now)
  for (const [start, expected] of [[7, 'peak'], [8.1, 'closing'], [9, 'valley']]) {
    const meter = fakeMeter({ peakEnabled: true, peakSchedule: 'utc-weekdays', peakWindows: [{ start, end: 14 }] })
    const h = advanceHarness({}, { windowsSource: 'costMeter' }, { costMeter: meter })
    assert.equal((await h.preview()).result.price, expected)
    assert.deepEqual(h.item, h.original)
  }
  const none = advanceHarness({}, { windowsSource: 'costMeter' })
  assert.equal((await none.preview()).result.price, 'unknown')
  const capped = advanceHarness({}, { maxPerWindow: 1, timeZone: 'UTC' })
  capped.scheduled.push(pending('occupied', '15:00'))
  assert.equal((await capped.preview()).result.code, 'capacity_exceeded')
  now = utc('23:59') + 55000
  const budget = advanceHarness({}, { dailyBudgetUsd: 2, timeZone: 'UTC' }, {
    costMeter: { getState: () => ({ today: { cost: 0.25 } }) },
  })
  assert.equal((await budget.preview()).result.code, 'budget_day_change')
})

test('refused and uncertain early-start writes never cancel, recreate or submit another request', async () => {
  for (const cause of ['failed', 'conflict', 'lost', 'after-write']) {
    const h = advanceHarness()
    const edit = h.schedule.edit
    let requests = 0
    h.schedule.edit = async request => {
      requests++
      if (cause === 'conflict') return { code: 'schedule_conflict' }
      if (cause === 'failed') return { code: 'invalid_rule' }
      if (cause === 'after-write') await edit(request)
      throw Error('transport offline')
    }
    const quote = (await h.preview()).result.quote
    const result = await h.advance(quote)
    assert.equal(result.ok, cause === 'after-write')
    assert.equal((await h.advance(quote)).ok, false)
    assert.equal(requests, 1)
    if (cause !== 'after-write') assert.deepEqual(h.item, h.original)
    assert.equal(h.scheduled.length, 1)
    assert.equal(h.created.length, 0)
  }
})

test('an incomplete session row is unknown, even when a charge exists', async () => {
  const sessionController = { list: async () => ({ items: [
    { id: 'no-flags' }, { id: 'unavailable', running: 'invalid', blank: false },
    { id: 'no-blank', running: false }, { id: 'empty', blank: true, running: false },
  ] }) }
  const tasks = ['no-flags', 'unavailable', 'no-blank', 'empty'].map(id => delivered(id))
  const h = harness({}, { sessionController, costMeter: {
    getTopSessions: async () => ({ sessions: [{ id: 'no-flags', cost: 0.25 }] }),
  } }, tasks)
  const queue = await h.tools.get('valley_queue').execute({ active: false })
  assert.equal(queue.items[0].receipt.costUsd, 0.25)
  assert.deepEqual(queue.items.map(item => item.receipt.state), ['unknown', 'unknown', 'unknown', 'pending'])
})

test('the latest delivery owns a shared bill while all rows retain their session status and link', async () => {
  const tasks = [
    delivered('later', '09:00', { targetSessionId: 'shared' }),
    delivered('earlier', '07:30', { targetSessionId: 'shared' }),
    delivered('other', '08:30'),
  ]
  const { tools } = harness({ windowsSource: 'config', dailyBudgetUsd: 10 }, {
    sessionController: { list: async () => ({ items: [{ id: 'shared', running: false, blank: false }] }) },
    costMeter: {
      getState: async () => ({ today: { cost: 5 } }),
      getTopSessions: async () => ({ sessions: [{ id: 'shared', cost: 4, apiCost: 3 }, { id: 'other', cost: 1 }] }),
    },
  }, tasks)
  const queue = await tools.get('valley_queue').execute({ active: false })
  const item = id => queue.items.find(row => row.id === id)
  assert.equal(item('earlier').delivery.targetSessionId, 'shared')
  assert.equal(item('later').delivery.targetSessionId, 'shared')
  assert.deepEqual(item('earlier').receipt, { state: 'done', sharedCost: true, costUsd: null, apiCostUsd: null })
  assert.deepEqual(item('later').receipt, { state: 'done', costUsd: 4, apiCostUsd: 3 })
  assert.deepEqual(queue.estimate, { costUsd: 2.5, samples: 2 })
  assert.equal(queue.summary.budget.runSamples, 2)
  assert.equal(queue.summary.budget.averageRunCostUsd, 2.5)
})

test('only unresolved deliveries get a passive lookup, with one read per distinct session', async () => {
  const reads = []
  const sessionController = {
    list: async () => ({ items: [
      { sessionId: 'listed', running: false, blank: false },
      { sessionId: 'partial', blank: false, cwd: '/project' },
      { sessionId: 'other' },
    ] }),
    async state({ sessionId }, signal) {
      reads.push([sessionId, signal.aborted])
      if (sessionId === 'partial') return { running: false, pendingInput: [], queue: [] }
      if (sessionId === 'waiting') return { running: false, pendingInput: [], queue: [{ id: 'queued' }] }
      return { running: true }
    },
  }
  const tasks = [delivered('listed'), delivered('partial'), delivered('live'), delivered('waiting'),
    delivered('duplicate', '07:45', { targetSessionId: 'live' }),
    pending('future', '08:15', { target: { sessionId: 'prepared' } })]
  const { tools } = harness({}, { sessionController }, tasks)
  const queue = await tools.get('valley_queue').execute({ active: false })
  const item = id => queue.items.find(row => row.id === id)
  assert.deepEqual(reads.sort(), [['live', false], ['partial', false], ['waiting', false]])
  assert.equal(item('listed').receipt.state, 'done')
  assert.equal(item('partial').receipt.state, 'done')
  assert.equal(item('partial').cwd, '/project')
  assert.equal(item('live').receipt.state, 'running')
  assert.equal(item('duplicate').receipt.state, 'running')
  assert.equal(item('waiting').receipt.state, 'pending')
  assert.equal(item('future').receipt, undefined)
})

test('a missing billed session is distinct from a failed lookup and can return on the next panel read', async () => {
  let available = false
  const { ctx, tools } = harness({}, {
    sessionController: {
      list: async () => ({ items: available ? [{ sessionId: 'gone', running: true, blank: false }] : [] }),
      async state({ sessionId }) {
        if (sessionId === 'gone') throw Object.assign(new Error('private detail'), { code: 'session/not-found' })
        throw new Error('session/not-found')
      },
    },
    costMeter: { getTopSessions: async () => ({ sessions: [{ id: 'gone', cost: 0.45 }, { id: 'error', cost: 0.1 }] }) },
  }, [delivered('gone'), delivered('error')])
  const read = async () => {
    const res = fakeResponse()
    await testing.handleHttp(testing.resolveConfig({}), apiOf(tools), fakeRequest(), res, ctx)
    assert.doesNotMatch(res.record.body, /private detail/)
    return JSON.parse(res.record.body).queue.items
  }
  const rows = await read()
  assert.deepEqual(rows.find(row => row.id === 'gone').receipt, { state: 'notFound', costUsd: 0.45, apiCostUsd: null })
  assert.equal(rows.find(row => row.id === 'gone').canRequeue, false)
  assert.equal(rows.find(row => row.id === 'error').receipt.state, 'unknown')
  available = true
  assert.equal((await read()).find(row => row.id === 'gone').receipt.state, 'running')
})

test('renaming retains the longest matching historical prefix and all untouched instruction whitespace', async () => {
  const task = { id: 'prefix', title: 'Q-old:Old', prompt: '  keep this\n    indentation  ',
    updatedAt: 'v1', status: 'active', scheduledAt: new Date(Date.now() + 1200000).toISOString() }
  const h = harness({ titlePrefix: 'Q', titlePrefixHistory: ['Q-old:'] }, {}, [task])
  const before = (await h.tools.get('valley_queue').execute({ detail: true })).items[0]
  assert.equal(before.editTitle, 'Old')
  assert.equal(before.titleLimit, 114)
  const result = await h.tools.get('valley_retask').execute({ id: task.id, title: 'New', expectedUpdatedAt: 'v1' })
  assert.equal(result.changed, true)
  assert.deepEqual(h.updated[0].patch, { title: 'Q-old:New' })
  assert.equal(task.prompt, '  keep this\n    indentation  ')
})

test('ordinary tool calls cannot substitute a confirmation or silently fall back to bulk repair', async () => {
  const h = timingHarness()
  const tool = h.tools.get('valley_repair')
  assert.equal((await tool.execute(h.request, { confirmed: true })).code, 'confirmation_required')
  assert.equal((await tool.execute({ ...h.request, action: 'advance', confirmedPrice: true })).code, 'confirmation_required')
  assert.equal(h.updated.length, 0)
  assert.equal((await h.post()).ok, true)
  assert.equal(h.updated.length, 1)
})

const reasoner = 'deepseek/deepseek-reasoner'

function reasoningController() {
  const controller = fakeController()
  controller.selectModel = async request => {
    controller.models.push(request)
    return { selected: request }
  }
  const sources = controller.modelCatalog
  controller.modelCatalog = async () => {
    const raw = await sources()
    raw.default = { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'high' }
    raw.groups[0].models[1].reasoning.efforts.push({ id: 'off', name: 'Off' }, { id: 'max', name: 'Max' })
    return raw
  }
  return controller
}

test('an effort-only task resolves the host route and persists the exact selection through a reload', async () => {
  const controller = reasoningController()
  const { tools, created } = harness({ windows: allDay }, { sessionController: controller })
  const options = await tools.get('valley_options').execute({})
  assert.equal(options.defaultReasoningEffort, 'high')
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'plan', reasoningEffort: 'off' }] })
  assert.equal(result.scheduled[0].reasoningEffort, 'off')
  assert.deepEqual(controller.models[0], { sessionId: 'session-new-1', provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'off' })
  const task = { ...created[0], id: 'f', status: 'active', scheduledAt: created[0].timing.at }
  const reloaded = harness({ windows: allDay }, {}, [task])
  const [item] = (await reloaded.tools.get('valley_queue').execute({})).items
  assert.equal(item.title, '【谷价】plan')
  assert.equal(item.model, reasoner)
  assert.equal(item.reasoningEffort, 'off')
  assert.equal(item.permission, null)
  assert.equal((await reloaded.tools.get('valley_retask').execute({ id: 'f', title: 'after' })).changed, true)
  assert.equal(testing.parsePin(task.title).reasoningEffort, 'off')
})

test('default effort follows its own route only, with explicit effort and automatic mode overrides', async () => {
  const controller = reasoningController()
  const { tools } = harness({ windows: allDay, defaultModel: reasoner, defaultReasoningEffort: 'max' }, { sessionController: controller })
  const result = await tools.get('valley_enqueue').execute({ tasks: [
    { prompt: 'use default' }, { prompt: 'override', reasoningEffort: 'off' },
    { prompt: 'automatic', reasoningEffort: '' }, { prompt: 'other', model: 'deepseek/deepseek-chat' },
  ] })
  assert.equal(result.scheduled.length, 4)
  assert.deepEqual(controller.models.map(item => item.reasoningEffort), ['max', 'off', undefined, undefined])
})

test('unsupported or unverifiable effort rejects a whole batch without preparing a session', async () => {
  const controller = reasoningController()
  const { tools, created } = harness({ windows: allDay }, { sessionController: controller })
  const queue = tools.get('valley_enqueue')
  for (const reasoningEffort of ['ultra', 'max', 'off', true]) {
    const result = await queue.execute({ tasks: [{ prompt: 'first', model: reasoner }, { prompt: 'other', model: 'deepseek/deepseek-chat', reasoningEffort }] })
    assert.equal(result.code, reasoningEffort === true ? 'invalid_input' : 'unknown_effort')
  }
  assert.equal((await harness({}).tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'x', reasoningEffort: 'off' }] })).code, 'unknown_effort')
  assert.equal(created.length + controller.created.length, 0)
})

test('re-pinning just the effort keeps the reservation, restores the prior effort on failure and clears on route switch', async () => {
  const controller = reasoningController()
  const task = {
    id: 'stable', title: '【谷价】plan ·[deepseek/deepseek-reasoner · read-only · effort=off]',
    status: 'paused', prompt: 'plan', scheduledAt: new Date(Date.now() + 3600000).toISOString(),
    target: { kind: 'session', sessionId: 'live' }, updatedAt: 'v1',
  }
  const services = { sessionController: controller, permissionPresets: fakePermissions(), sessions: { get: id => ({ id }) } }
  const { tools, updated } = harness({ windows: allDay }, services, [task])
  const edit = request => tools.get('valley_retask').execute({ id: task.id, ...request })
  const originalTime = task.scheduledAt
  const first = await edit({ reasoningEffort: 'max' })
  assert.equal(first.reasoningEffort, 'max')
  assert.equal(testing.parsePin(task.title).permission, 'read-only')
  assert.equal(controller.models[0].reasoningEffort, 'max')
  assert.equal((await edit({ reasoningEffort: 'max' })).changed, false)
  assert.equal((await edit({ reasoningEffort: 'nope' })).code, 'unknown_effort')
  assert.equal((await edit({ title: 'abc', reasoningEffort: 'high' })).code, 'invalid_input')
  assert.equal(updated.length, 1)
  services.permissionPresets.set = async () => false
  assert.equal((await edit({ reasoningEffort: 'high', permission: 'read-write' })).code, 'pin_failed')
  assert.deepEqual(controller.models.map(m => m.reasoningEffort), ['max', 'high', 'max'])
  assert.equal(testing.parsePin(task.title).reasoningEffort, 'max')
  await edit({ reasoningEffort: '' })
  assert.equal(controller.models.at(-1).reasoningEffort, undefined)
  await edit({ reasoningEffort: 'high' })
  await edit({ model: 'deepseek/deepseek-chat' })
  assert.equal(testing.parsePin(task.title).reasoningEffort, undefined)
  assert.equal(task.target.sessionId, 'live')
  assert.equal(task.scheduledAt, originalTime)
  assert.equal(task.status, 'paused')
})

function queueSettingsFixture(settings = {}, withEditor = true, profileDir) {
  let handler, onUpdate
  const sessionController = reasoningController()
  const api = { sessionController, webServer: { register: route => { handler = route.handler } } }
  const entry = { options: { config: { windows: allDay, windowsSource: 'config', repairOnStart: false, ...settings } } }
  const { ctx, tools } = harness({}, api)
  const disposers = []
  if (profileDir) {
    api.profileContext = { dir: profileDir }
    ctx.effect = start => {
      const dispose = start()
      if (typeof dispose === 'function') disposers.push(dispose)
    }
  }
  ctx.fiber = { entry }
  ctx.on = (event, listener) => { if (event === 'internal/update') onUpdate = listener }
  if (withEditor) api.configEditor = {
    async edit(target, change) {
      assert.equal(target, entry)
      entry.options.config = change(structuredClone(entry.options.config))
      onUpdate(entry.options.config, () => assert.fail('must not restart'))
    },
  }
  apply(ctx, entry.options.config)
  const send = async (path = 'state', body) => {
    const res = fakeResponse()
    await new Promise(resolve => {
      const finish = res.end
      res.end = text => { finish(text); resolve() }
      handler(fakeRequest({ url: '/api/valley-queue/' + path, method: body ? 'POST' : 'GET', body }), res)
    })
    return JSON.parse(res.record.body)
  }
  async function dispose() {
    while (disposers.length) await disposers.pop()()
  }
  return { send, entry, api, onUpdate, sessionController, dispose, tools }
}

test('panel budget survives profile reload, temporary tools and resets without changing the configured default', async () => {
  const first = queueSettingsFixture({ dailyBudgetUsd: 7, cwd: 'C:/work' })
  assert.equal((await first.send()).window.budgetPersistent, true)
  const save = await first.send('budget', { dailyBudgetUsd: 2.5, expectedDailyBudgetUsd: 7 })
  assert.deepEqual(save, { ok: true, result: { dailyBudgetUsd: 2.5, persistent: true } })
  assert.equal(first.entry.options.config.dailyBudgetUsd, 7)
  assert.equal(first.entry.options.config.panelBudgetUsd, 2.5)
  assert.equal(first.entry.options.config.cwd, 'C:/work')
  const second = queueSettingsFixture(first.entry.options.config)
  assert.equal((await second.send('budget')).result.dailyBudgetUsd, 2.5)
  const tool = second.tools.get('valley_budget')
  await tool.execute({ dailyBudgetUsd: 0 })
  assert.equal((await second.send()).window.policy.dailyBudgetUsd, 0)
  assert.equal(second.entry.options.config.panelBudgetUsd, 2.5)
  assert.equal((await tool.execute({ dailyBudgetUsd: null })).dailyBudgetUsd, 2.5)
  assert.equal((await second.send('enqueue', { tasks: [{ prompt: 'guard applies before enqueue' }] })).result.code, 'budget_unavailable')
  await second.send('budget', { dailyBudgetUsd: 0 })
  const third = queueSettingsFixture(second.entry.options.config)
  assert.equal((await third.send()).window.policy.dailyBudgetUsd, 0)
  assert.equal((await third.send('budget', { dailyBudgetUsd: null })).result.dailyBudgetUsd, 7)
  assert.equal('panelBudgetUsd' in third.entry.options.config, false)
  assert.equal((await queueSettingsFixture(third.entry.options.config).send()).window.policy.dailyBudgetUsd, 7)
})

test('panel budget detects stale saves and does not replace an active cap on disk failure', async () => {
  const { send, api, entry } = queueSettingsFixture({ dailyBudgetUsd: 2 })
  const replies = await Promise.all([3, 4].map(dailyBudgetUsd =>
    send('budget', { dailyBudgetUsd, expectedDailyBudgetUsd: 2 })))
  assert.equal(replies.filter(item => item.ok).length, 1)
  assert.equal(replies.find(item => !item.ok).result.code, 'budget_changed')
  const current = entry.options.config.panelBudgetUsd
  entry.options.config.panelBudgetUsd = 9
  assert.equal((await send('budget', { dailyBudgetUsd: 5 })).result.code, 'budget_changed')
  assert.equal(entry.options.config.panelBudgetUsd, 9)
  api.configEditor.edit = async () => { throw new Error('disk full') }
  assert.deepEqual(await send('budget', { dailyBudgetUsd: 0 }), { ok: false, result: { code: 'budget_save_failed' } })
  assert.equal((await send('budget')).result.dailyBudgetUsd, current)
  const temporary = queueSettingsFixture({}, false)
  assert.equal((await temporary.send()).window.budgetPersistent, false)
  assert.deepEqual(await temporary.send('budget', { dailyBudgetUsd: 5 }),
    { ok: true, result: { dailyBudgetUsd: 5, persistent: false } })
})

test('a malformed editor budget blocks new bookings until the sidebar is used to repair it', async () => {
  const { send } = queueSettingsFixture({ panelBudgetUsd: 'damaged' })
  assert.equal((await send()).window.budgetLoadFailed, true)
  assert.equal((await send('enqueue', { tasks: [{ prompt: 'quota' }] })).result.code, 'budget_unavailable')
  assert.equal((await send('budget', { dailyBudgetUsd: null })).ok, true)
  assert.equal((await send()).window.budgetLoadFailed, false)
})

test('a profile-only Host loads a saved cap before admission, survives reload and recovers from a damaged file', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'valley-budget-'))
  t.after(async () => {
    for (const name of await readdir(dir)) await unlink(join(dir, name))
    await rmdir(dir)
  })
  const first = queueSettingsFixture({}, false, dir)
  const other = queueSettingsFixture({}, false, dir)
  assert.equal((await first.send()).window.budgetPersistent, true)
  assert.equal((await first.send('budget', { dailyBudgetUsd: 1 })).result.persistent, true)
  assert.equal((await other.send('budget', { dailyBudgetUsd: 0 })).result.code, 'budget_changed')
  assert.equal((await other.send('budget')).result.dailyBudgetUsd, 1)
  await other.dispose()
  await first.dispose()
  const second = queueSettingsFixture({}, false, dir)
  assert.equal((await second.send('budget')).result.dailyBudgetUsd, 1)
  assert.equal((await second.send('enqueue', { tasks: [{ prompt: 'quota' }] })).result.code, 'budget_unavailable')
  await second.dispose()
  const [name] = await readdir(dir)
  assert.match(name, /\.budget\.json$/)
  await writeFile(join(dir, name), 'invalid')
  const last = queueSettingsFixture({}, false, dir)
  assert.equal((await last.send()).window.budgetLoadFailed, true)
  assert.equal((await last.send('enqueue', { tasks: [{ prompt: 'quota' }] })).result.code, 'budget_unavailable')
  assert.equal((await last.send('budget', { dailyBudgetUsd: null })).ok, true)
  assert.equal((await last.send()).window.budgetLoadFailed, false)
  assert.equal((await last.send()).window.policy.dailyBudgetUsd, 0)
  await last.dispose()
})

test('overlapping plugin instances cannot both confirm conflicting profile settings', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'valley-settings-'))
  const hosts = [queueSettingsFixture({}, false, dir), queueSettingsFixture({}, false, dir)]
  t.after(async () => {
    for (const host of hosts) await host.dispose()
    for (const name of await readdir(dir)) await unlink(join(dir, name))
    await rmdir(dir)
  })
  const budgets = await Promise.all(hosts.map((host, i) =>
    host.send('budget', { dailyBudgetUsd: i + 1, expectedDailyBudgetUsd: 0 })))
  const modes = await Promise.all(hosts.map((host, i) =>
    host.send('dispatch', { dispatchMode: 'limited', maxConcurrency: i + 1,
      expectedDispatchMode: 'limited', expectedMaxConcurrency: 3 })))
  assert.equal(budgets.filter(reply => reply.ok).length, 1)
  assert.equal(budgets.find(reply => !reply.ok).result.code, 'budget_changed')
  assert.equal(modes.filter(reply => reply.ok).length, 1)
  assert.equal(modes.find(reply => !reply.ok).result.code, 'dispatch_changed')
  for (const host of hosts) {
    const state = await host.send()
    assert.equal(state.window.policy.dailyBudgetUsd, budgets.find(reply => reply.ok).result.dailyBudgetUsd)
    assert.equal(state.queue.dispatch.maxConcurrency, modes.find(reply => reply.ok).result.maxConcurrency)
  }
  assert.equal((await readdir(dir)).some(name => name.endsWith('.tmp')), false)
})

test('a stale budget save cannot replace a limit repaired on disk and cannot ignore new corruption', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'valley-budget-'))
  t.after(async () => {
    for (const name of await readdir(dir)) await unlink(join(dir, name))
    await rmdir(dir)
  })
  const first = queueSettingsFixture({}, false, dir)
  assert.equal((await first.send('budget', { dailyBudgetUsd: 0 })).ok, true)
  await first.dispose()
  const file = join(dir, (await readdir(dir)).find(name => name.endsWith('.budget.json')))
  await writeFile(file, '{')
  const second = queueSettingsFixture({}, false, dir)
  assert.equal((await second.send()).window.budgetLoadFailed, true)
  await writeFile(file, JSON.stringify({ version: 1, dailyBudgetUsd: 4 }))
  const stale = await second.send('budget', { dailyBudgetUsd: 0 })
  assert.equal(stale.result.code, 'budget_changed')
  assert.equal((await second.send('budget')).result.dailyBudgetUsd, 4)
  assert.equal((await second.send()).window.budgetLoadFailed, false)
  await second.dispose()
  const third = queueSettingsFixture({}, false, dir)
  assert.equal((await third.send('budget')).result.dailyBudgetUsd, 4)
  await writeFile(file, '{"version":1,"dailyBudgetUsd":-1}')
  assert.equal((await third.send('budget', { dailyBudgetUsd: 0 })).result.code, 'budget_changed')
  assert.equal((await third.send()).window.budgetLoadFailed, true)
  assert.equal((await third.send('enqueue', { tasks: [{ prompt: 'guard' }] })).result.code, 'budget_unavailable')
  assert.equal((await third.send('budget', { dailyBudgetUsd: null })).ok, true)
  assert.equal((await third.send()).window.budgetLoadFailed, false)
  await third.dispose()
})

test('a profile reload can park appointments while the model editor waits for disposal', { timeout: 3000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'valley-settings-'))
  t.after(() => rmdir(dir))
  const { send, api, dispose } = queueSettingsFixture({}, true, dir)
  let reloaded = false
  api.configEditor.edit = async () => {
    // The Host reconciles disk changes before editing. An unrelated config
    // change can replace the entry and wait for the old plugin to unload.
    await dispose()
    reloaded = true
    throw new Error('Configuration entry changed during reload')
  }
  const save = { model: reasoner, reasoningEffort: 'max', expectedModel: '', expectedReasoningEffort: '' }
  const response = await send('model-default', save)
  assert.equal(reloaded, true)
  assert.equal(response.ok, false)
  assert.equal(response.result.code, 'defaults_save_failed')
})

test('two concurrent default edits cannot overwrite the first accepted choice', async () => {
  const { send, entry, api } = queueSettingsFixture()
  const edit = api.configEditor.edit
  let writes = 0
  api.configEditor.edit = async (...args) => {
    writes++
    await new Promise(resolve => setImmediate(resolve))
    return edit(...args)
  }
  const save = { model: reasoner, reasoningEffort: 'max', expectedModel: '', expectedReasoningEffort: '' }
  const replies = await Promise.all([
    send('model-default', save),
    send('model-default', { ...save, reasoningEffort: 'off' }),
  ])
  assert.equal(writes, 1)
  assert.equal(replies.filter(r => r.ok).length, 1)
  assert.equal(replies.find(r => !r.ok).result.code, 'defaults_changed')
  assert.equal(entry.options.config.defaultReasoningEffort, replies.find(r => r.ok).result.reasoningEffort)
})

test('one enqueue batch keeps the same defaults through a model catalogue refresh', async () => {
  const { send, entry, onUpdate, sessionController } = queueSettingsFixture({
    defaultModel: reasoner, defaultReasoningEffort: 'max',
  })
  const catalog = sessionController.modelCatalog
  sessionController.modelCatalog = async () => {
    entry.options.config.defaultReasoningEffort = 'off'
    onUpdate(entry.options.config, () => assert.fail('model edits do not restart the plugin'))
    return catalog()
  }
  const result = await send('enqueue', { tasks: [{ prompt: 'first' }, { prompt: 'second' }] })
  assert.equal(result.result.scheduledCount, 2)
  assert.deepEqual(sessionController.models.map(m => m.reasoningEffort), ['max', 'max'])
  await send('enqueue', { tasks: [{ prompt: 'next batch' }] })
  assert.equal(sessionController.models.at(-1).reasoningEffort, 'off')
})

test('saving and resetting queue defaults survives reload, keeps other settings and guards concurrent edits', async () => {
  const { send, entry, sessionController, onUpdate } = queueSettingsFixture({ cwd: 'C:/repo', dailyBudgetUsd: 0 })
  assert.equal((await send()).canSaveDefaults, true)
  const save = { model: reasoner, reasoningEffort: 'max', expectedModel: '', expectedReasoningEffort: '' }
  assert.equal((await send('model-default', save)).ok, true)
  assert.equal(entry.options.config.defaultReasoningEffort, 'max')
  assert.equal(entry.options.config.cwd, 'C:/repo')
  assert.equal((await send('model-default', { ...save, reasoningEffort: 'off' })).result.code, 'defaults_changed')
  const state = await send()
  assert.equal(state.taskDefaults.model, reasoner)
  assert.equal(state.taskDefaults.reasoningEffort, 'max')
  await send('enqueue', { tasks: [{ prompt: 'test' }] })
  assert.equal(sessionController.models[0].reasoningEffort, 'max')
  const reloaded = queueSettingsFixture(entry.options.config)
  assert.equal((await reloaded.send()).choices.configuredReasoningEffort, 'max')
  const reset = { model: '', reasoningEffort: '', expectedModel: reasoner, expectedReasoningEffort: 'max' }
  assert.equal((await reloaded.send('model-default', reset)).ok, true)
  assert.equal((await reloaded.send()).taskDefaults.model, '')
  let restarts = 0
  onUpdate({ ...entry.options.config, cwd: 'C:/other' }, () => { restarts++ })
  assert.equal(restarts, 1)
})

test('default changes reject stale, unsupported and unpersisted settings instead of announcing success', async () => {
  const { send, entry, api } = queueSettingsFixture()
  const save = { model: reasoner, reasoningEffort: 'max', expectedModel: '', expectedReasoningEffort: '' }
  assert.equal((await send('model-default', { ...save, reasoningEffort: 'fake' })).result.code, 'unknown_effort')
  assert.equal((await send('model-default', { ...save, model: 'x/not-there' })).result.code, 'unknown_model')
  entry.options.config.defaultModel = 'other/model'
  assert.equal((await send('model-default', save)).result.code, 'defaults_changed')
  api.configEditor.edit = async () => { throw new Error('read only') }
  assert.equal((await send('model-default', save)).result.code, 'defaults_save_failed')
  assert.equal((await send()).taskDefaults.model, '')
  const minimal = queueSettingsFixture({}, false)
  assert.equal((await minimal.send()).canSaveDefaults, false)
  assert.equal((await minimal.send('model-default', save)).result.code, 'defaults_unavailable')
})

function workspaceFixture() {
  const controller = reasoningController()
  const workspace = {
    id: 'project-A', title: 'Selected', path: 'D:\\Project', sessionIds: [],
    async attachSession(id) { this.sessionIds.push(id) },
  }
  const registry = {
    get: id => id === workspace.id ? workspace : undefined,
    list: () => [workspace],
    async create() { assert.fail('must reuse the registered workspace') },
  }
  const { tools, ctx, scheduled, created } = harness({ windows: allDay }, {
    sessionController: controller, workspaceRegistry: registry,
    sessions: { get: id => ({ id }) }, permissionPresets: fakePermissions(),
  })
  const post = async (route, body) => {
    const response = fakeResponse()
    await testing.handleHttp(testing.resolveConfig({ windows: allDay }), apiOf(tools),
      fakeRequest({ method: 'POST', url: '/api/valley-queue/' + route, body }), response, ctx)
    return JSON.parse(response.record.body)
  }
  return { controller, workspace, registry, tools, scheduled, created, post }
}

test('a chosen workspace id and its canonical cwd survive both session paths without creating a workspace', async () => {
  const { workspace, controller, created, post } = workspaceFixture()
  const body = { cwd: 'd:/project/', workspaceId: workspace.id, tasks: [
    { prompt: 'ordinary' }, { prompt: 'pinned', model: reasoner, reasoningEffort: 'max' },
    { prompt: 'permission only', permission: 'read-only' },
  ] }
  const { result } = await post('enqueue', body)
  assert.equal(result.scheduled.length, 3)
  assert.deepEqual(created[0].target, { kind: 'new', create: { cwd: workspace.path } })
  assert.deepEqual(controller.created, [{ workspaceId: workspace.id }, { workspaceId: workspace.id }])
  assert.deepEqual(workspace.sessionIds, ['session-new-1', 'session-new-2'])
  assert.equal(created[1].target.sessionId, workspace.sessionIds[0])
  assert.equal(created[2].target.sessionId, workspace.sessionIds[1])
  assert.equal(controller.models[0].reasoningEffort, 'max')
  const existing = await post('workspace', { path: 'D:/PROJECT', title: 'Do not rename' })
  assert.equal(existing.reused, true)
  assert.equal(existing.workspace.title, 'Selected')
})

test('an already joined session is not attached twice and editing an old path-only reservation joins by id', async () => {
  const { scheduled, workspace, controller, post } = workspaceFixture()
  const create = controller.create
  controller.create = async request => {
    const response = await create(request)
    workspace.sessionIds.push(response.sessionId)
    return response
  }
  workspace.attachSession = () => assert.fail('already attached')
  scheduled.push({
    id: 'follow', status: 'active', title: '【谷价】choose', prompt: 'choose',
    scheduledAt: new Date(Date.now() + 900000).toISOString(), updatedAt: '1',
    target: { kind: 'new', create: { cwd: 'd:/project', agentPreset: 'plan' } },
  })
  const changed = await post('retask', { id: 'follow', model: reasoner, reasoningEffort: 'off', expectedUpdatedAt: '1' })
  assert.equal(changed.result.changed, true)
  assert.deepEqual(controller.created[0], { workspaceId: workspace.id, agentPreset: 'plan' })
  assert.equal(scheduled[0].target.sessionId, workspace.sessionIds[0])
  assert.equal(controller.models[0].reasoningEffort, 'off')
})

test('deleted or replaced workspace blocks a stale form without defaulting or creating any task', async () => {
  const { post, controller, created } = workspaceFixture()
  for (const location of [
    { cwd: 'D:/Project', workspaceId: 'deleted' }, { cwd: 'D:/other', workspaceId: 'project-A' },
    { workspaceId: 'project-A' }, { cwd: 'D:/Project', workspaceId: 12 },
  ]) {
    const response = await post('enqueue', { ...location, tasks: [{ prompt: 'one' }, { prompt: 'two', model: reasoner }] })
    assert.equal(response.result.code, 'workspace_changed')
  }
  assert.equal(controller.created.length + created.length, 0)
})

test('a failed workspace attachment prevents scheduling or applying a pin', async () => {
  const { post, workspace, controller, created } = workspaceFixture()
  workspace.attachSession = async () => { throw new Error('not a member') }
  const response = await post('enqueue', {
    cwd: workspace.path, workspaceId: workspace.id, tasks: [{ prompt: 'private', model: reasoner }],
  })
  assert.equal(response.result.code, 'workspace_changed')
  assert.equal(controller.models.length + created.length, 0)
})

test('pins validate the model on the live agent and leave the Host-wide default alone', async () => {
  for (const modern of [false, true]) {
    const controller = reasoningController()
    let active, saves = 0, validated = 0
    controller.resolveAgent = async id => ({ agent: { id, status: 'idle', model: {
      select: value => { active = value },
      current: () => active,
    } } })
    const llm = {
      async resolveCallConfig(selection) { validated++; assert.equal(selection.reasoningEffort, 'off') },
      ...(modern ? { isModelInCatalog: async () => true } : { listModels: async () => [{ id: 'deepseek-reasoner' }] }),
    }
    const { tools } = harness({ windows: allDay }, {
      sessionController: controller, llm, agentDefaultModel: { saveSelection: () => { saves++ } },
    })
    const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'own session', model: reasoner, reasoningEffort: 'off' }] })
    assert.equal(result.scheduled.length, 1)
    assert.deepEqual(active, { provider: 'deepseek', model: 'deepseek-reasoner', reasoningEffort: 'off' })
    assert.equal(validated, 1)
    assert.equal(saves + controller.models.length, 0)
  }
})

test('a host that drops an explicit effort cannot report a successful pin', async () => {
  const controller = fakeController()
  const { tools, created } = harness({ windows: allDay }, { sessionController: controller })
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'do not downgrade', model: reasoner, reasoningEffort: 'high' }] })
  assert.equal(result.code, 'pin_failed')
  assert.equal(created.length, 0)
})

test('a live receipt changes immediately through every panel read, while a manual refresh bypasses cached costs', async () => {
  let lists = 0
  let bills = 0
  const states = [{ blank: true }, { status: 'running', blank: false }, { running: false, blank: false }]
  const { ctx, tools } = harness({ windows: allDay }, {
    sessionController: { list: async () => ({ data: { items: [{ sessionId: 'moving', ...states[lists++] }] } }) },
    costMeter: { getTopSessions: async () => ({ sessions: [{ id: 'moving', cost: ++bills }] }) },
  }, [delivered('moving')])
  const read = async (headers = {}) => {
    const res = fakeResponse()
    await testing.handleHttp(testing.resolveConfig({}), apiOf(tools), fakeRequest({ headers }), res, ctx)
    return JSON.parse(res.record.body).queue.items[0].receipt
  }
  assert.equal((await read()).state, 'pending')
  assert.equal((await read()).state, 'running')
  assert.equal(bills, 1)
  assert.deepEqual(await read({ 'x-valley-refresh': '1' }), { state: 'done', costUsd: 2, apiCostUsd: null })
  assert.equal(lists, 3)
})

test('a stalled ledger does not discard an available live receipt or workspace', async t => {
  const waiting = () => new Promise(() => {})
  const { ctx, tools } = harness({ windowsSource: 'config', windows: allDay }, {
    sessionController: { list: async () => ({ items: [{ sessionId: 'run', running: true, cwd: '/work' }] }) },
    costMeter: { getTopSessions: waiting },
  }, [delivered('run')])
  const timers = []
  const original = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms !== 4_000) return original(fn, ms, ...args)
    timers.push(fn)
    return { unref() {} }
  })
  const response = fakeResponse()
  const reading = testing.handleHttp(testing.resolveConfig({}), apiOf(tools), fakeRequest(), response, ctx)
  await new Promise(resolve => setImmediate(resolve))
  for (const finish of timers) finish()
  await reading
  const { queue } = JSON.parse(response.record.body)
  assert.equal(queue.costsUnavailable, true)
  assert.equal(queue.items[0].receipt.state, 'running')
  assert.equal(queue.items[0].receipt.costUsd, null)
  assert.equal(queue.items[0].cwd, '/work')
})

test('a stalled model lookup never schedules an unverified effort or blocks later edits', async t => {
  const controller = reasoningController()
  const liveCatalog = controller.modelCatalog
  controller.modelCatalog = () => new Promise(() => {})
  const task = {
    id: 'slow', status: 'paused', title: '【谷价】slow', prompt: 'plan',
    scheduledAt: new Date(Date.now() + 3600000).toISOString(),
    target: { kind: 'new', create: {} },
  }
  const { tools, created, updated } = harness({ windows: allDay }, { sessionController: controller }, [task])
  const original = globalThis.setTimeout
  const deadlines = []
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
    if (ms !== 4_000) return original(fn, ms, ...args)
    deadlines.push(fn)
    return { unref() {} }
  })
  for (const [name, args] of [
    ['valley_enqueue', { tasks: [{ prompt: 'test', model: reasoner, reasoningEffort: 'max' }] }],
    ['valley_retask', { id: 'slow', model: reasoner, reasoningEffort: 'off' }],
  ]) {
    const pending = tools.get(name).execute(args)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(deadlines.length, 1)
    deadlines.shift()()
    assert.equal((await pending).code, 'unknown_effort')
  }
  assert.equal(created.length + updated.length + controller.created.length, 0)
  controller.modelCatalog = liveCatalog
  const next = await tools.get('valley_retask').execute({ id: 'slow', model: reasoner, reasoningEffort: 'max' })
  assert.equal(next.changed, true)
  assert.equal(controller.models.at(-1).reasoningEffort, 'max')
})

function environmentFixture() {
  const controller = reasoningController()
  const projects = ['alpha', 'beta'].map(id => ({
    id, title: 'Project ' + id, defaultEnvironmentId: 'env-' + id, sessionIds: [],
    async attachSession(sessionId) { this.sessionIds.push(sessionId) },
  }))
  const roots = new Map([['env-alpha', ['/shared']], ['env-beta', ['/shared', '/more']]])
  const registry = {
    list: () => projects,
    get: id => projects.find(entry => entry.id === id),
    environments: {
      mainDirectory(id) {
        if (!roots.has(id)) throw new Error('unavailable')
        return roots.get(id)[0]
      },
      get: id => ({ resources: [
        { kind: 'other', path: '/hidden' }, ...roots.get(id).map(path => ({ kind: 'dir', path })),
      ] }),
    },
    resolveBySession: id => projects.find(project => project.sessionIds.includes(id)),
    findByMainDirectory: async path => projects.filter(project => roots.get(project.defaultEnvironmentId)?.[0] === path),
    async create(path, title) {
      const entry = { id: 'new', title, defaultEnvironmentId: 'env-new', sessionIds: [] }
      roots.set(entry.defaultEnvironmentId, [path])
      projects.push(entry)
      return entry
    },
  }
  const test = harness({ windows: allDay }, { sessionController: controller, workspaceRegistry: registry })
  const request = async (action = 'state', body) => {
    const res = fakeResponse()
    await testing.handleHttp(testing.resolveConfig({ windows: allDay }), apiOf(test.tools),
      body ? fakeRequest({ method: 'POST', url: '/api/valley-queue/' + action, body }) : fakeRequest(), res, test.ctx)
    return JSON.parse(res.record.body)
  }
  return { ...test, request, controller, projects, roots, registry }
}

test('0.4 workspace list reads main folders and directories, tolerating an inaccessible environment', async () => {
  const { request, roots, projects } = environmentFixture()
  const first = await request()
  assert.deepEqual(first.workspaces, [
    { id: 'alpha', title: 'Project alpha', path: '/shared', directories: ['/shared'] },
    { id: 'beta', title: 'Project beta', path: '/shared', directories: ['/shared', '/more'] },
  ])
  roots.delete('env-alpha')
  assert.deepEqual((await request()).workspaces, first.workspaces.slice(1))
  const reuse = await request('workspace', { path: '/shared', title: 'Ignored' })
  assert.equal(reuse.reused, true)
  assert.deepEqual(reuse.workspace, first.workspaces[1])
  const added = await request('workspace', { path: '/third', title: 'Third' })
  assert.deepEqual(added.workspace, { id: 'new', title: 'Third', path: '/third', directories: ['/third'] })
  assert.equal(projects.length, 3)
})

test('0.4 preserves the chosen id for a shared main folder at booking, session creation and re-pinning', async () => {
  const { request, created, scheduled, controller, projects, roots } = environmentFixture()
  const reply = await request('enqueue', { cwd: '/shared', workspaceId: 'beta', agentPreset: 'plan', tasks: [
    { prompt: 'later' }, { prompt: 'now', model: reasoner, reasoningEffort: 'high' },
    { prompt: 'different', cwd: '/shared', workspaceId: 'alpha' },
  ] })
  assert.equal(reply.ok, true)
  const target = workspaceId => ({ kind: 'new', create: { workspaceId, agentPreset: 'plan' } })
  assert.deepEqual(created[0].target, target('beta'))
  assert.deepEqual(created[2].target, target('alpha'))
  assert.equal(reply.result.scheduled[0].cwd, '/shared')
  assert.deepEqual(controller.created, [{ workspaceId: 'beta', agentPreset: 'plan' }])
  assert.equal(projects[0].sessionIds.length, 0)
  assert.deepEqual(projects[1].sessionIds, [created[1].target.sessionId])
  scheduled.push(...created.map((entry, i) => ({
    ...entry, id: 'schedule-' + (i + 1), status: 'active', scheduledAt: entry.timing.at, updatedAt: '1',
  })))
  const queue = async id => (await request()).queue.items.find(item => item.id === id)
  assert.equal((await queue('schedule-1')).workspaceTitle, 'Project beta')
  assert.equal((await queue('schedule-2')).workspaceId, 'beta')
  roots.set('env-beta', ['/more', '/shared'])
  assert.equal((await queue('schedule-1')).cwd, '/more')
  assert.equal((await queue('schedule-2')).cwd, '/shared')
  const repin = await request('retask', { id: 'schedule-1', model: reasoner, reasoningEffort: 'off' })
  assert.equal(repin.result.changed, true)
  assert.deepEqual(controller.created[1], { workspaceId: 'beta', agentPreset: 'plan' })
  assert.equal((await queue('schedule-1')).cwd, '/more')
  assert.equal(projects[1].sessionIds.length, 2)
  assert.equal(projects[0].sessionIds.length, 0)
})

test('0.4 rejects ambiguous or stale workspace destinations before preparing any session', async () => {
  const { request, controller, projects, created } = environmentFixture()
  const result = await request('workspace', { path: '/shared' })
  assert.equal(result.reason, 'ambiguous')
  assert.equal(projects.length, 2)
  for (const [workspaceId, cwd, code] of [
    [undefined, '/shared', 'workspace_ambiguous'], ['missing', '/shared', 'workspace_changed'],
    ['beta', '/more', 'workspace_changed'], ['alpha', '', 'workspace_changed'],
  ]) {
    const batch = await request('enqueue', { tasks: [
      { prompt: 'first', cwd: '/shared', workspaceId: 'alpha', model: reasoner },
      { prompt: 'second', cwd, workspaceId },
    ] })
    assert.equal(batch.result.code, code)
    assert.equal(batch.result.taskNumber, 2)
  }
  assert.equal(controller.created.length + created.length, 0)
})

test('0.4 reuses the originating session workspace and distinguishes registered and unregistered directories', async () => {
  const { projects, roots, tools, created } = environmentFixture()
  projects[1].sessionIds.push('original')
  const queue = tools.get('valley_enqueue')
  const caller = { session: { id: 'original', header: { cwd: '/shared' } } }
  const result = await queue.execute({ tasks: [{ prompt: 'here' }] }, { agent: caller })
  assert.equal(result.scheduled[0].workspaceId, 'beta')
  assert.deepEqual(created[0].target.create, { workspaceId: 'beta' })
  roots.set('env-alpha', ['/unique'])
  await queue.execute({ tasks: [{ prompt: 'one', cwd: '/unique' }, { prompt: 'two', cwd: '/outside' }] })
  assert.deepEqual(created[1].target.create, { workspaceId: 'alpha' })
  assert.deepEqual(created[2].target.create, { cwd: '/outside' })
})

test('0.4 a missing scheduled workspace cannot turn into a host-default task when changing models', async () => {
  const { request, scheduled, controller, updated } = environmentFixture()
  scheduled.push({
    id: 'orphan', status: 'active', title: '【谷价】orphan', prompt: 'orphan',
    scheduledAt: new Date(Date.now() + 900000).toISOString(), updatedAt: '1',
    target: { kind: 'new', create: { workspaceId: 'gone' } },
  })
  const item = (await request()).queue.items[0]
  assert.equal(item.workspaceMissing, true)
  assert.equal(item.usesHostDirectory, false)
  assert.equal(item.cwd, null)
  const changed = await request('retask', { id: item.id, model: reasoner })
  assert.equal(changed.result.code, 'workspace_changed')
  assert.equal(controller.created.length + updated.length, 0)
})

test('every registered tool describes its arguments as a closed object schema', () => {
  const { tools } = harness({ windows: allDay })
  assert.equal(tools.size, 11)
  for (const { name, parameters: schema } of tools.values()) {
    assert.equal(schema.type, 'object', name)
    assert.equal(schema.additionalProperties, false, name)
    for (const key of schema.required ?? []) assert.ok(schema.properties[key], key)
    for (const property of Object.values(schema.properties)) assert.notEqual(typeof property.required, 'boolean')
  }
  const enqueue = tools.get('valley_enqueue').parameters
  assert.deepEqual(enqueue.required, ['tasks'])
  assert.equal(enqueue.properties.workspaceId.type, 'string')
  const task = enqueue.properties.tasks.items
  assert.deepEqual(task.required, ['prompt'])
  assert.equal(task.additionalProperties, false)
  assert.equal(task.properties.reasoningEffort.type, 'string')
})

test('a mismatched Host lookup never authorizes a change to either reservation', async () => {
  for (const action of ['pause', 'resume', 'cancel']) {
    const first = pending('first', '07:15', { title: 'Other queue' })
    const second = pending('second', '07:20', { status: action === 'resume' ? 'paused' : 'active',
      scheduledAt: new Date(Date.now() + 3600_000).toISOString() })
    const { tools, ctx, scheduled, updated } = harness({ windows: allDay }, {}, [first, second])
    ctx.schedule.view = async () => second
    const reply = await tools.get('valley_' + action).execute({ ids: ['first'] })
    assert.deepEqual(updated, [], action)
    assert.deepEqual(scheduled.map(row => row.id), ['first', 'second'])
    assert.equal(reply.skipped[0].id, 'first')
  }
})

test('a legacy reservation that gains a version before an edit is not silently changed or removed', async () => {
  for (const action of ['pause', 'resume', 'cancel']) {
    const original = { id: 'old', title: '【谷价】keep', kind: 'at', status: action === 'resume' ? 'paused' : 'active',
      scheduledAt: new Date(Date.now() + 3600_000).toISOString() }
    const { tools, ctx } = harness({ windows: allDay }, {}, [original])
    const edit = ctx.schedule.edit
    let version
    ctx.schedule.edit = request => {
      version = request.expectedUpdatedAt
      original.updatedAt = iso('07:00')
      return version === null ? { id: 'old', code: 'schedule_conflict' } : edit(request)
    }
    const result = await tools.get('valley_' + action).execute({ ids: ['old'] })
    assert.equal(version, null)
    assert.equal(result.skipped[0].reason, 'schedule_conflict')
  }
})

test('an id-less delete reply needs a matching not-found readback', async () => {
  for (const gone of [true, false]) {
    const { tools, ctx, scheduled } = harness({ windows: allDay }, {}, [pending('x', '07:00')])
    ctx.schedule.edit = async () => {
      if (gone) scheduled.length = 0
      return { deleted: true }
    }
    const result = await tools.get('valley_cancel').execute({ ids: ['x'] })
    assert.deepEqual(result.deleted, gone ? ['x'] : [])
  }
})

test('a delete receipt for another id cannot confirm cancellation or put a retained task on the retry list', async () => {
  const { tools, ctx, scheduled } = trackCreated(harness({ windows: allDay }))
  const create = ctx.schedule.create
  ctx.schedule.create = request => scheduled.length ? { code: 'quota' } : create(request)
  ctx.schedule.edit = async () => ({ id: 'other', deleted: true })
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'one' }, { prompt: 'two' }] }, { agent })
  assert.deepEqual(result.rolledBack, [])
  assert.deepEqual(result.rollbackFailed, ['schedule-1'])
  assert.deepEqual(result.unscheduled.map(item => item.taskNumber), [2])
  const cancelled = await tools.get('valley_cancel').execute({ ids: ['schedule-1'] })
  assert.deepEqual(cancelled.deleted, [])
  assert.deepEqual(cancelled.skipped, [{ id: 'schedule-1', reason: 'not_deleted' }])
})

test('a stale creation acknowledgement cannot authorize deleting a pre-existing reservation', async () => {
  const existing = { id: 'existing', kind: 'at', title: '【谷价】keep', prompt: 'keep', status: 'active',
    scheduledAt: new Date(Date.now() + 3600_000).toISOString(), updatedAt: iso('07:00'), target: { kind: 'new' } }
  const { tools, scheduled, ctx } = harness({ windows: allDay }, {}, [existing])
  let attempts = 0
  ctx.schedule.create = async () => {
    if (++attempts === 1) return { ...existing }
    throw new Error('quota exceeded')
  }
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'new' }, { prompt: 'other' }] }, { agent })
  assert.deepEqual(scheduled, [existing])
  assert.equal(result.code, 'create_unconfirmed')
  assert.equal(attempts, 1)
  assert.deepEqual(result.rolledBack, [])
  assert.deepEqual(result.unscheduled.map(t => t.taskNumber), [2])
})

test('a repeated id in a batch is not counted twice or mistaken for the second creation', async () => {
  const { tools, scheduled, ctx } = trackCreated(harness({ windows: allDay }))
  const create = ctx.schedule.create
  ctx.schedule.create = request => scheduled.length ? { ...scheduled[0] } : create(request)
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'one' }, { prompt: 'two' }] }, { agent })
  assert.equal(result.code, 'create_unconfirmed')
  assert.deepEqual(result.rolledBack, ['schedule-1'])
  assert.deepEqual(result.unconfirmed, [{ taskNumber: 2, candidateIds: [] }])
  assert.deepEqual(scheduled, [])
})

test('a lost create response excludes uncertain tasks from the retry list and rolls back only confirmed rows', async () => {
  const { tools, ctx, scheduled } = trackCreated(harness({ windows: allDay }))
  const create = ctx.schedule.create
  ctx.schedule.create = async request => {
    const task = await create(request)
    if (scheduled.length === 2) throw new Error('acknowledgement lost')
    return task
  }
  const tasks = ['one', 'two', 'three'].map(prompt => ({ prompt }))
  const result = await tools.get('valley_enqueue').execute({ tasks }, { agent })
  assert.equal(result.code, 'create_unconfirmed')
  assert.equal(result.uncertain, true)
  assert.deepEqual(result.unconfirmed, [{ taskNumber: 2, candidateIds: ['schedule-2'] }])
  assert.deepEqual(result.unscheduled.map(row => row.taskNumber), [1, 3])
  assert.equal(result.unscheduledCount, 2)
  assert.equal(result.shortfall, 2)
  assert.deepEqual(result.rolledBack, ['schedule-1'])
  assert.deepEqual(scheduled.map(task => task.id), ['schedule-2'])
})

test('a failed read after a create error cannot prove the appointment is absent', async () => {
  const { tools, ctx } = harness({ windows: allDay })
  ctx.schedule.create = async () => {
    ctx.schedule.list = async () => { throw new Error('unavailable') }
    throw new Error('unknown write outcome')
  }
  const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'check' }] }, { agent })
  assert.equal(result.code, 'create_unconfirmed')
  assert.deepEqual(result.unconfirmed, [{ taskNumber: 1, candidateIds: [] }])
  assert.deepEqual(result.unscheduled, [])
})

test('rollback refuses live-object edits and races after readback', async () => {
  for (const change of ['before-read', 'after-read']) {
    const { tools, ctx, scheduled } = trackCreated(harness({ windows: allDay }))
    const create = ctx.schedule.create
    const originalVersion = iso('07:01')
    const amend = () => Object.assign(scheduled[0], { prompt: 'edited elsewhere', updatedAt: iso('07:02') })
    ctx.schedule.create = async request => {
      if (!scheduled.length) return Object.assign(await create(request), { prompt: request.prompt, updatedAt: originalVersion })
      if (change === 'before-read') amend()
      throw new Error('second write rejected')
    }
    const writes = []
    ctx.schedule.edit = async request => {
      writes.push(request)
      amend()
      return request.expectedUpdatedAt === scheduled[0].updatedAt ? { deleted: true } : { code: 'schedule_conflict' }
    }
    const result = await tools.get('valley_enqueue').execute({ tasks: [{ prompt: 'original' }, { prompt: 'two' }] }, { agent })
    assert.deepEqual(result.rollbackFailed, ['schedule-1'])
    assert.deepEqual(result.rolledBack, [])
    assert.equal(scheduled[0].prompt, 'edited elsewhere')
    assert.deepEqual(writes, change === 'before-read' ? []
      : [{ id: 'schedule-1', action: 'delete', expectedUpdatedAt: originalVersion }])
  }
})

test('unusable replacement hours pause only unchanged, undelivered one-shots', async () => {
  for (const next of [[{ start: 0, end: 24 }], [{ start: 0, end: 10 }, { start: 10.1, end: 24 }]]) {
    let peakWindows = [{ start: 10, end: 12 }]
    const meter = { getLocalState: async () => ({ config: { peakEnabled: true, peakSchedule: 'daily', peakWindows } }) }
    const task = (id, extra) => pending(id, '09:00', { kind: 'at', updatedAt: iso('07:59'), ...extra })
    const host = clockHost({
      settings: { windowsSource: 'costMeter' }, services: { costMeter: meter },
      tasks: [task('one'), task('manual', { status: 'paused' }), task('recurring', { kind: 'daily' }),
        task('elsewhere', { title: 'independent' }), task('running', { executionActive: true }),
        task('done', { lastDelivery: { deliveredAt: iso('07:55') } })],
    })
    await host.ready
    peakWindows = next
    await host.tick('08:11')
    assert.equal(host.scheduled[0].status, 'paused')
    assert.deepEqual(host.updated, [{ action: 'update', id: 'one', expectedUpdatedAt: iso('07:59'), patch: { active: false } }])
    assert.equal(host.config.lastPriceChange.changes.find(row => row.id === 'one').paused, true)
  }
})

test('a delayed wake protects a missed seat even if no five-minute reminder ran', async () => {
  const host = clockHost({ from: '07:50', tasks: [
    pending('missed', '07:51', { kind: 'at', updatedAt: iso('07:50') }),
    pending('later', '12:01', { kind: 'at', updatedAt: iso('07:50') }),
  ] })
  await host.tick('09:30')
  assert.deepEqual(host.updated.map(edit => edit.id), ['missed'])
  assert.equal(host.scheduled[0].status, 'paused')
  assert.equal(host.scheduled[1].status, 'active')
})

test('overlapping refreshes await one follow-up poll and never race an ongoing sweep', async () => {
  const config = testing.resolveConfig({ windowsSource: 'config', windows: allDay })
  let release
  const slow = new Promise(resolve => { release = resolve })
  const order = []
  const handle = testing.startConfigRefresh({}, { ...config }, config, { manual: true,
    async onRefresh({ initial }) {
      order.push(initial ? 'initial' : 'next')
      if (initial) await slow
      order.push('done')
    },
  })
  const next = handle.tick()
  const another = handle.tick()
  release()
  await Promise.all([handle.ready, next, another])
  assert.deepEqual(order, ['initial', 'done', 'next', 'done'])
})

test('history-only cancellation checks delivery, revision and current session before deleting records', async () => {
  const archived = []
  const { tools, scheduled, ctx } = harness({}, {
    workspaceRegistry: { archiveSession: id => archived.push(id) },
    sessionController: {
      list: async () => ({ items: ['safe', 'running', 'waiting', 'updated', 'rearmed', 'retargeted', 'executing'].map(id => ({
        id, running: id === 'running', blank: false, status: id === 'waiting' ? 'input-required' : 'idle',
      })) }),
    },
  })
  const ids = ['safe', 'running', 'waiting', 'unknown', 'updated', 'rearmed', 'retargeted', 'executing']
  for (const id of ids) scheduled.push({ ...delivered(id), updatedAt: 'v1' })
  const history = scheduled.map(({ id, lastDelivery, updatedAt }) => ({ id, updatedAt, ...lastDelivery }))
  scheduled.find(item => item.id === 'updated').updatedAt = 'v2'
  scheduled.find(item => item.id === 'rearmed').status = 'active'
  scheduled.find(item => item.id === 'retargeted').lastDelivery.targetSessionId = 'safe'
  scheduled.find(item => item.id === 'executing').executionActive = true
  const edits = []
  const edit = ctx.schedule.edit
  ctx.schedule.edit = request => { edits.push(request); return edit(request) }
  const post = async body => {
    const response = fakeResponse()
    await testing.handleHttp(testing.resolveConfig({}), apiOf(tools), fakeRequest({
      method: 'POST', url: '/api/valley-queue/cancel', body,
    }), response)
    return response.record
  }
  for (const body of [{ history: [] }, { history, all: true }, { history, ids }, { history: [history[0], history[0]] },
    { history: [{ ...history[0], updatedAt: null }] }]) {
    assert.equal((await post(body)).status, 400)
  }
  assert.equal(edits.length, 0)
  const record = await post({ history })
  const { result } = JSON.parse(record.body)
  assert.deepEqual(result.deleted, ['safe'])
  assert.equal(result.skipped.length, ids.length - 1)
  assert.deepEqual(edits, [{ id: 'safe', action: 'delete', expectedUpdatedAt: 'v1' }])
  assert.deepEqual(scheduled.map(item => item.id), ids.slice(1))
  assert.deepEqual(archived, [])
})
