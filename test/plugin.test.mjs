import assert from 'node:assert/strict'
import { register } from 'node:module'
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
  scheduled.push(pending('sleeping', '00:50', { status: 'paused' }))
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
  scheduled.push(pending('missing', '00:50', { status: 'paused' }), pending('valid', '00:50', { status: 'paused' }))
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
  assert.deepEqual(host.updated.map(r => r.id), ['late', 'safe'])
  assert.equal(host.updated[1].patch.timing.at, iso('12:10'))
  assert.equal(host.config.lastRepair.moved, 1)
  await host.tick('08:31')
  assert.equal(host.updated.length, 2)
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

test('the Host can sleep over the cutoff and recover missed tasks without late prompts', async () => {
  const host = clockHost({ tasks: [pending('late', '08:16'), delivered('live')],
    sessions: [{ sessionId: 'live', status: 'busy' }], settings: { windowEndReminder: true } })
  await host.tick('08:40')
  assert.equal(host.updated[0].patch.timing.at, iso('12:00'))
  assert.equal(host.requests.length, 0)
})

test('a user can disable the 15-minute tail without disabling the boundary check', async () => {
  const host = clockHost({ tasks: [pending('late', '08:29')], settings: { minWindowRemainingSeconds: 0 } })
  await host.tick('08:29')
  assert.equal(host.updated.length, 0)
  await host.tick('08:30')
  assert.equal(host.updated[0].patch.timing.at, iso('12:00'))
})

test('only explicitly running sessions delivered in this valley get one queued five-minute notice', async () => {
  const host = clockHost({ settings: { windowEndReminder: true },
    tasks: [delivered('a'), delivered('b'), delivered('idle'), delivered('unknown'), delivered('blank'),
      delivered('early', '00:20'), delivered('future', '08:26'), delivered('a', '07:55'),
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
  host.scheduled.push(delivered('a', '12:15'))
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
    tasks: [delivered('a'), pending('late', '08:20')], sessions: [{ id: 'a', running: true }] })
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
  }
}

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

test('valley_repair moves a task the Host slept through', async () => {
  const { tools, scheduled, updated } = harness({ windows: allDay })
  const past = new Date(Date.now() - 3_600_000).toISOString()
  scheduled.push({ id: 'r1', title: '\u3010\u8c37\u4ef7\u3011late', status: 'active', scheduledAt: past, target: { kind: 'new', create: {} } })
  const report = await tools.get('valley_repair').execute({})
  assert.equal(report.moved.length, 1)
  assert.equal(report.moved[0].id, 'r1')
  assert.equal(report.moved[0].from, past)
  assert.deepEqual(report.rejected, [])
  assert.equal(updated.length, 1)
  assert.ok(Date.parse(updated[0].patch.timing.at) > Date.now())
  assert.equal(updated[0].patch.active, true)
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
  const { tools, scheduled, updated } = harness({ windows: allDay })
  const past = new Date(Date.now() - 3_600_000).toISOString()
  scheduled.push(
    { id: 'r3', title: '\u3010\u8c37\u4ef7\u3011a', status: 'active', scheduledAt: past, target: { kind: 'new', create: {} } },
    { id: 'r4', title: '\u3010\u8c37\u4ef7\u3011b', status: 'active', scheduledAt: past, target: { kind: 'new', create: {} } },
  )
  const report = await tools.get('valley_repair').execute({ ids: ['r4'] })
  assert.deepEqual(report.moved.map(entry => entry.id), ['r4'])
  assert.equal(updated.length, 1)
  assert.equal(updated[0].id, 'r4')
})

test('valley_repair ignores paused tasks', async () => {
  const { tools, scheduled, updated } = harness({ windows: allDay })
  scheduled.push({ id: 'r5', title: '\u3010\u8c37\u4ef7\u3011paused', status: 'paused', scheduledAt: new Date(Date.now() - 3_600_000).toISOString(), target: { kind: 'new', create: {} } })
  const report = await tools.get('valley_repair').execute({})
  assert.deepEqual(report.moved, [])
  assert.equal(updated.length, 0)
})

test('panel repair endpoint reports the moves', async () => {
  const { tools, scheduled } = harness({ windows: allDay })
  scheduled.push({ id: 'r6', title: '\u3010\u8c37\u4ef7\u3011late', status: 'active', scheduledAt: new Date(Date.now() - 3_600_000).toISOString(), target: { kind: 'new', create: {} } })
  const response = fakeResponse()
  await testing.handleHttp(testing.resolveConfig({ windows: allDay }), apiOf(tools), fakeRequest({
    method: 'POST',
    url: '/api/valley-queue/repair',
    body: {},
  }), response)
  assert.equal(response.record.status, 200)
  const payload = JSON.parse(response.record.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.result.moved.length, 1)
})

test('the start-up sweep repairs stale tasks when repairOnStart is on', async () => {
  const past = new Date(Date.now() - 3_600_000).toISOString()
  const { updated } = harness(
    { windows: allDay, repairOnStart: true },
    {},
    [{ id: 's1', title: '\u3010\u8c37\u4ef7\u3011stale', status: 'active', scheduledAt: past, target: { kind: 'new', create: {} } }],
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
  const { tools, scheduled } = harness({ windows: allDay })
  scheduled.push({ id: 'r8', title: '\u3010\u8c37\u4ef7\u3011late', status: 'active', scheduledAt: new Date(Date.now() - 3_600_000).toISOString(), target: { kind: 'new', create: {} } })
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
