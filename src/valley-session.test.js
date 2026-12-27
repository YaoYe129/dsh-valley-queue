import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyTaskPin, averageTaskCost, deliveredSessionIds, flattenCatalog, modelLabel, parseModelRef,
  prepareTaskSession, readModelCatalog, readPermissionCatalog, readSessionIndex, readSessionTraces, receiptFor, resolveTaskWorkspace,
} from './valley-session.js'

/**
 * The module caches per context in a WeakMap, so every test gets a fresh one:
 * a context handed to two tests would serve the first test's snapshot to the
 * second and hide a real regression.
 * @param {object} [services] - Services this Host resolves by name.
 */
const ctxWith = (services = {}) => ({ get: name => services[name] })

/* ------------------------------------------------------------------ */
/* model references                                                    */
/* ------------------------------------------------------------------ */

test('renders a model selection the way the queue stores it', () => {
  assert.equal(modelLabel({ provider: 'deepseek', model: 'deepseek-chat' }), 'deepseek/deepseek-chat')
  assert.equal(modelLabel({ provider: ' deepseek ', model: ' chat ' }), 'deepseek/chat')
  assert.equal(modelLabel({ provider: '', model: 'chat' }), '', 'half a reference is no reference')
  assert.equal(modelLabel({ provider: 'deepseek' }), '')
  assert.equal(modelLabel(null), '')
  assert.equal(modelLabel(undefined), '')
})

test('parses a model reference from text and from an object', () => {
  assert.deepEqual(parseModelRef('deepseek/deepseek-chat'), { provider: 'deepseek', model: 'deepseek-chat' })
  assert.deepEqual(parseModelRef(' deepseek / chat '), { provider: 'deepseek', model: 'chat' })
  assert.deepEqual(
    parseModelRef({ provider: 'deepseek', model: 'chat', reasoningEffort: 'high' }),
    { provider: 'deepseek', model: 'chat', reasoningEffort: 'high' },
  )
  assert.deepEqual(
    parseModelRef({ provider: 'deepseek', model: 'chat', reasoningEffort: '  ' }),
    { provider: 'deepseek', model: 'chat' },
    'a blank effort is no effort',
  )
  assert.equal(parseModelRef(''), null)
  assert.equal(parseModelRef('   '), null)
  assert.equal(parseModelRef('deepseek'), null, 'a bare model name names no provider')
  assert.equal(parseModelRef('deepseek/'), null)
  assert.equal(parseModelRef('/chat'), null)
  assert.equal(parseModelRef({}), null)
  assert.equal(parseModelRef({ provider: 'deepseek' }), null)
  assert.equal(parseModelRef(42), null)
})

/* ------------------------------------------------------------------ */
/* the Host catalogues                                                 */
/* ------------------------------------------------------------------ */

test('flattens the Host model catalogue into the list the panel offers', () => {
  const flat = flattenCatalog({
    default: { provider: 'deepseek', model: 'chat' },
    groups: [
      {
        id: 'deepseek',
        name: 'DeepSeek',
        models: [
          { id: 'chat', name: 'Chat', reasoning: { defaultEffort: 'high', efforts: [{ id: 'high', name: 'High' }, { id: '' }] } },
          { id: 'reasoner' },
        ],
      },
      { id: '', models: [{ id: 'orphan' }] },
      { id: 'other', models: [{ id: '' }, null] },
    ],
  })
  assert.equal(flat.defaultModel, 'deepseek/chat')
  assert.deepEqual(flat.models.map(model => model.label), ['deepseek/chat', 'deepseek/reasoner'])
  assert.deepEqual(flat.models[0], {
    label: 'deepseek/chat',
    provider: 'deepseek',
    providerName: 'DeepSeek',
    model: 'chat',
    name: 'Chat',
    defaultEffort: 'high',
    efforts: [{ id: 'high', name: 'High' }],
  })
  assert.equal(flat.models[1].name, 'reasoner', 'a nameless route is described by its id')
  assert.equal(flat.models[1].providerName, 'DeepSeek', 'both models carry the name their provider registered')
  assert.equal(flat.models[1].defaultEffort, null)
  assert.deepEqual(flat.models[1].efforts, [])
  assert.deepEqual(flattenCatalog(undefined), { defaultModel: '', models: [] })
})

test('heads a provider that registered no name with its id', () => {
  const flat = flattenCatalog({ groups: [{ id: 'local', models: [{ id: 'qwen' }] }] })
  assert.equal(flat.models[0].providerName, 'local')
  assert.equal(flat.models[0].label, 'local/qwen')
})

test('reads the model catalogue once and remembers it', async () => {
  let reads = 0
  const ctx = ctxWith({
    sessionController: {
      modelCatalog: async () => {
        reads += 1
        return { groups: [{ id: 'deepseek', models: [{ id: 'chat' }] }] }
      },
    },
  })
  const first = await readModelCatalog(ctx)
  const second = await readModelCatalog(ctx)
  assert.equal(reads, 1, 'the panel polls faster than the routes change')
  assert.equal(first, second)
  assert.deepEqual(first.models.map(model => model.label), ['deepseek/chat'])
})

test('a Host with no usable catalogue says so instead of inventing one', async () => {
  assert.equal(await readModelCatalog(ctxWith()), null, 'no session controller, no catalogue')
  assert.equal(await readModelCatalog(ctxWith({ sessionController: {} })), null)

  let attempts = 0
  const flaky = ctxWith({
    sessionController: {
      modelCatalog: async () => {
        attempts += 1
        if (attempts === 1) throw new Error('route table not ready')
        return { groups: [{ id: 'deepseek', models: [{ id: 'chat' }] }] }
      },
    },
  })
  assert.equal(await readModelCatalog(flaky), null, 'a failed read has no catalogue to offer')
  assert.equal((await readModelCatalog(flaky)).models.length, 1, 'and is retried rather than cached')
})

test('reads the model catalogue from the 0.3 modelController first', async () => {
  let legacyReads = 0
  const ctx = ctxWith({
    modelController: {
      catalog: async () => ({ groups: [{ id: 'deepseek', name: 'DeepSeek', models: [{ id: 'chat' }] }] }),
    },
    sessionController: {
      modelCatalog: async () => {
        legacyReads += 1
        return { groups: [] }
      },
    },
  })
  const catalog = await readModelCatalog(ctx)
  assert.deepEqual(catalog.models.map(model => model.label), ['deepseek/chat'])
  assert.equal(legacyReads, 0, 'the current Host API wins without asking the old controller')
})

test('falls back to sessionController when modelController cannot answer', async () => {
  const replacements = [
    undefined,
    {},
    { catalog: async () => { throw new Error('route table not ready') } },
    { catalog: async () => null },
  ]
  for (const modelController of replacements) {
    let legacyReads = 0
    const ctx = ctxWith({
      modelController,
      sessionController: {
        modelCatalog: async () => {
          legacyReads += 1
          return { groups: [{ id: 'deepseek', models: [{ id: 'chat' }] }] }
        },
      },
    })
    const catalog = await readModelCatalog(ctx)
    assert.deepEqual(catalog.models.map(model => model.label), ['deepseek/chat'])
    assert.equal(legacyReads, 1, 'the older Host catalogue is used only after the new one cannot answer')
  }
})

test('tries both catalogue endpoints and retries after both fail', async () => {
  let modernReads = 0
  let legacyReads = 0
  const ctx = ctxWith({
    modelController: {
      catalog: async () => {
        modernReads += 1
        throw new Error('new catalogue unavailable')
      },
    },
    sessionController: {
      modelCatalog: async () => {
        legacyReads += 1
        throw new Error('old catalogue unavailable')
      },
    },
  })
  assert.equal(await readModelCatalog(ctx), null)
  assert.equal(await readModelCatalog(ctx), null)
  assert.equal(modernReads, 2, 'a failed current endpoint is retried')
  assert.equal(legacyReads, 2, 'the fallback is tried again but not cached as a failure')
})

test('reads permission presets and tolerates a Host without them', () => {
  const ctx = ctxWith({
    permissionPresets: {
      catalog: () => ({
        defaultPreset: 'read-only',
        options: [
          { value: 'read-only', name: 'Read only', description: 'look, do not touch' },
          { value: '' },
          { value: 'yolo' },
        ],
      }),
    },
  })
  assert.deepEqual(readPermissionCatalog(ctx), {
    defaultPreset: 'read-only',
    options: [
      { value: 'read-only', name: 'Read only', description: 'look, do not touch' },
      { value: 'yolo', name: 'yolo', description: '' },
    ],
  })
  assert.equal(readPermissionCatalog(ctxWith()), null)
  assert.equal(
    readPermissionCatalog(ctxWith({ permissionPresets: { catalog: () => { throw new Error('needs an approval service') } } })),
    null,
    'a Host missing the confining shell reports no presets rather than failing the panel',
  )
  assert.deepEqual(readPermissionCatalog(ctxWith({ permissionPresets: { catalog: () => ({}) } })), { defaultPreset: null, options: [] })
})

/* ------------------------------------------------------------------ */
/* receipts                                                            */
/* ------------------------------------------------------------------ */

test('takes one snapshot of Session state and billing', async () => {
  const ctx = ctxWith({
    sessionController: {
      list: async () => ({
        items: [
          { sessionId: 's1', running: true },
          { id: 's2', blank: true },
          { id: 's3' },
          { id: '' },
          { id: 42 },
        ],
      }),
    },
    costMeter: {
      getTopSessions: async () => ({
        sessions: [
          { id: 's1', cost: 0.5, apiCost: 0.4 },
          { sessionId: 's2', cost: Number.NaN, apiCost: 'free' },
          { id: '' },
        ],
      }),
    },
  })
  const traces = await readSessionTraces(ctx)
  assert.deepEqual([...traces.sessions.keys()], ['s1', 's2', 's3'])
  assert.deepEqual(traces.sessions.get('s1'), { running: true, blank: null })
  assert.deepEqual(traces.sessions.get('s2'), { running: null, blank: true })
  assert.deepEqual(traces.sessions.get('s3'), { running: null, blank: null })
  assert.equal(receiptFor(traces, 's3').state, 'unknown')
  assert.deepEqual(traces.billing.get('s1'), { costUsd: 0.5, apiCostUsd: 0.4 })
  assert.deepEqual(traces.billing.get('s2'), { costUsd: null, apiCostUsd: null }, 'an unusable price is no price')
})

test('a panel samples sessions every read while billing alone is cached until a manual refresh', async () => {
  let lists = 0
  let bills = 0
  const ctx = ctxWith({
    sessionController: {
      list: async (_request, signal) => {
        assert.equal(signal.aborted, false)
        lists += 1
        return { sessions: [{ id: 'only', running: lists === 1, blank: false }] }
      },
    },
    costMeter: { getTopSessions: async () => ({ sessions: [{ id: 'only', cost: ++bills }] }) },
  })
  const first = await readSessionTraces(ctx)
  const second = await readSessionTraces(ctx)
  assert.equal(lists, 2)
  assert.equal(bills, 1)
  assert.equal(receiptFor(first, 'only').state, 'running')
  assert.equal(receiptFor(second, 'only').state, 'done')
  assert.equal(first.billing, second.billing)
  assert.notEqual(first.sessions, second.sessions)
  const manual = await readSessionTraces(ctx, { freshBilling: true })
  assert.equal(receiptFor(manual, 'only').costUsd, 2)
})

test('a Host that cannot list Sessions or bill still returns a snapshot', async () => {
  const ctx = ctxWith({
    sessionController: { list: async () => { throw new Error('registry gone') } },
    costMeter: { getTopSessions: async () => { throw new Error('no ledger') } },
  })
  const traces = await readSessionTraces(ctx)
  assert.equal(traces.sessions.size, 0)
  assert.equal(traces.billing.size, 0)
})

test('a failed bulk list falls back to passive state and releases each idle session observation', async () => {
  const released = []
  const ctx = ctxWith({
    sessionController: {
      list: async () => { throw new Error('list unavailable') },
      state: async ({ sessionId }) => ({
        active: true, running: false, queue: [], cursor: sessionId === 'empty' ? -1 : 3,
        pendingInput: sessionId === 'approval' ? ['approval'] : [],
      }),
    },
    sessionQuery: {
      observeSession: async id => ({
        projections: { values: { sessionListMetadata: { blank: id === 'blank' ? true : id === 'done' ? false : null } } },
        [Symbol.dispose]() { released.push(id) },
      }),
    },
  })
  const ids = ['done', 'blank', 'unconfirmed', 'empty', 'approval']
  const sessions = await readSessionIndex(ctx, ids)
  assert.deepEqual(ids.map(id => receiptFor({ sessions }, id).state), ['done', 'pending', 'unknown', 'pending', 'waiting'])
  assert.deepEqual(released.sort(), ['blank', 'done', 'unconfirmed'])
  const billing = new Map([['done', { costUsd: 2 }], ['approval', { costUsd: 0.1 }]])
  assert.deepEqual(averageTaskCost({ sessions, billing }, ids), { costUsd: 2, samples: 1 })
})

test('only an explicit turn end confirms a result, and pending approvals outrank running', async () => {
  const ids = ['finished', 'failed', 'incomplete', 'zero', 'approval']
  const ctx = ctxWith({
    sessionController: {
      list: async () => ids.map(id => ({ id, running: id === 'approval', blank: false })),
      state: async ({ sessionId }) => {
        assert.equal(sessionId, 'approval')
        return { running: true, pendingInput: ['approval'] }
      },
    },
    sessions: { get: id => ({
      seq: 42,
      snapshotEvents(start, end) {
        assert.deepEqual([start, end], [34, 42])
        if (id === 'zero') return []
        const rows = [{ type: 'turn/end', time: 20, data: { reason: { kind: id === 'failed' ? 'error' : 'completed' } } }]
        if (id === 'incomplete') rows.push({ type: 'turn/start', time: 21 })
        return rows
      },
    }) },
  })
  const sessions = await readSessionIndex(ctx, ids)
  assert.deepEqual(ids.map(id => receiptFor({ sessions }, id).state), ['completed', 'failed', 'done', 'done', 'waiting'])
  assert.equal(receiptFor({ sessions }, 'finished', new Date(30).toISOString()).state, 'pending')
})

test('a follow-up waiting in a previously idle session cannot be treated as an ended record', async () => {
  const ids = ['idle', 'queued', 'listed', 'timeout']
  const ctx = ctxWith({
    sessionController: {
      list: async () => ids.map(id => ({ id, running: false, blank: false, queue: id === 'listed' ? [{}] : undefined })),
      state: async ({ sessionId }) => {
        if (sessionId === 'timeout') throw new Error('session busy')
        return { running: false, queue: [{ id: 'queued-turn' }] }
      },
    },
  })
  const sessions = await readSessionIndex(ctx, ids, new Set(['queued', 'timeout']))
  assert.deepEqual(ids.map(id => receiptFor({ sessions }, id).state), ['done', 'pending', 'pending', 'unknown'])
})

test('a stalled list leaves time for bounded lookups and one bad observation cannot break the batch', async t => {
  const list = new AbortController()
  const overall = new AbortController()
  let listSignal
  t.mock.method(AbortSignal, 'timeout', ms => ms === 3800 ? overall.signal : list.signal)
  let inFlight = 0
  let peak = 0
  const ctx = ctxWith({
    sessionController: {
      list: (_request, signal) => {
        listSignal = signal
        return new Promise(() => {})
      },
      async state({ sessionId }) {
        peak = Math.max(peak, ++inFlight)
        await new Promise(resolve => setImmediate(resolve))
        inFlight--
        return { running: sessionId !== 'broken' }
      },
    },
    sessionQuery: { observeSession: () => ({ [Symbol.dispose]() { throw new Error('release failed') } }) },
  })
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'broken']
  const reading = readSessionIndex(ctx, ids)
  assert.equal(listSignal, list.signal)
  list.abort()
  const sessions = await reading
  assert.equal(peak, 4)
  assert.deepEqual([...sessions.keys()].sort(), ids.slice(0, -1))
})

test('a stuck passive lookup cannot discard or later mutate a completed snapshot', async t => {
  const deadline = new AbortController()
  t.mock.method(AbortSignal, 'timeout', () => deadline.signal)
  let release
  const ctx = ctxWith({
    sessionController: {
      list: async () => ({ items: [{ id: 'ready', running: true }] }),
      state: () => new Promise(resolve => { release = resolve }),
    },
  })
  const reading = readSessionIndex(ctx, ['ready', 'slow'])
  await new Promise(resolve => setImmediate(resolve))
  deadline.abort()
  const sessions = await reading
  assert.equal(receiptFor({ sessions }, 'ready').state, 'running')
  release({ running: true })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(sessions.has('slow'), false)
})

test('describes what became of a delivered Session', () => {
  const traces = {
    sessions: new Map([
      ['run', { running: true, blank: false }],
      ['wait', { running: false, blank: true }],
      ['done', { running: false, blank: false }],
    ]),
    billing: new Map([
      ['run', { costUsd: 0.3, apiCostUsd: 0.25 }],
      ['gone', { costUsd: 0.1, apiCostUsd: null }],
    ]),
  }
  assert.deepEqual(receiptFor(traces, 'run'), { state: 'running', costUsd: 0.3, apiCostUsd: 0.25 })
  assert.deepEqual(receiptFor(traces, 'wait'), { state: 'pending', costUsd: null, apiCostUsd: null })
  assert.deepEqual(receiptFor(traces, 'done'), { state: 'done', costUsd: null, apiCostUsd: null })
  assert.deepEqual(
    receiptFor(traces, 'gone'),
    { state: 'unknown', costUsd: 0.1, apiCostUsd: null },
    'billing without a Session is still a receipt, and says so with "unknown"',
  )
  assert.equal(receiptFor(traces, 'nobody'), null, 'no Session and no bill means no receipt')
  assert.equal(receiptFor(traces, ''), null)
  assert.equal(receiptFor(traces, 42), null)
  assert.equal(receiptFor(undefined, 'run'), null)
})

test('averages only the newest priced runs', () => {
  const traces = {
    billing: new Map([
      ['a', { costUsd: 2 }],
      ['b', { costUsd: 0 }],
      ['c', { costUsd: 4 }],
      ['d', { costUsd: 6 }],
      ['e', { costUsd: 8 }],
      ['f', { costUsd: 10 }],
      ['g', { costUsd: 12 }],
      ['h', { costUsd: 14 }],
      ['i', { costUsd: Number.NaN }],
      ['j', { costUsd: -3 }],
    ]),
  }
  const ids = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']
  assert.deepEqual(averageTaskCost(traces, ids), { costUsd: 10, samples: 5 }, 'the newest five priced runs')
  assert.deepEqual(averageTaskCost(traces, ids, 2), { costUsd: 13, samples: 2 })
  assert.deepEqual(averageTaskCost(traces, ids, 0), { costUsd: 14, samples: 1 }, 'a limit of zero still averages one run')
  assert.deepEqual(averageTaskCost(traces, ids, Number.POSITIVE_INFINITY), { costUsd: 8, samples: 7 }, 'no limit averages every sample')
  assert.deepEqual(averageTaskCost(traces, ['a']), { costUsd: 2, samples: 1 }, 'fewer samples than the limit uses what it has')
  assert.equal(averageTaskCost(traces, ['b', 'i', 'j']), null, 'a run that billed nothing leaves no sample')
  assert.equal(averageTaskCost(traces, []), null)
  assert.equal(averageTaskCost(undefined, ['a']), null)
})

test('partial charges from known running or pending sessions do not enter the average', () => {
  const traces = {
    billing: new Map([['done', { costUsd: 2 }], ['busy', { costUsd: 0.1 }], ['pending', { costUsd: 0.5 }]]),
    sessions: new Map([['done', { running: false }], ['busy', { running: true }], ['pending', { blank: true }]]),
  }
  assert.deepEqual(averageTaskCost(traces, ['busy', 'done', 'pending']), { costUsd: 2, samples: 1 })
  assert.equal(averageTaskCost(traces, ['busy', 'pending']), null)
})

test('a repeated delivery counts once at its latest position in the session sample', () => {
  const task = (targetSessionId, time) => ({ lastDelivery: { targetSessionId, deliveredAt: '2026-11-19T' + time + ':00Z' } })
  assert.deepEqual(deliveredSessionIds([
    task('a', '11:00'), task('a', '08:00'), task('b', '09:00'), task('c', '10:00'),
  ]), ['b', 'c', 'a'])
  const traces = { billing: new Map([['a', { costUsd: 4 }], ['b', { costUsd: 1 }], ['c', { costUsd: 2 }]]) }
  const ids = ['a', 'b', 'c', 'a', 'a']
  assert.deepEqual(averageTaskCost(traces, ids), { costUsd: 7 / 3, samples: 3 })
  assert.deepEqual(averageTaskCost(traces, ids, 2), { costUsd: 3, samples: 2 })
})

test('collects the Sessions that already received a task', () => {
  assert.deepEqual(deliveredSessionIds([
    { lastDelivery: { targetSessionId: 's1' } },
    { lastDelivery: { targetSessionId: '' } },
    {},
    { lastDelivery: { targetSessionId: 's2' } },
  ]), ['s1', 's2'])
  assert.deepEqual(deliveredSessionIds([]), [])
  assert.deepEqual(deliveredSessionIds(undefined), [])
})

/* ------------------------------------------------------------------ */
/* pinning                                                             */
/* ------------------------------------------------------------------ */

test('pins a model and a permission onto a Session', async () => {
  const calls = []
  const session = { id: 's1' }
  const ctx = ctxWith({
    sessionController: { selectModel: async selection => { calls.push(selection) } },
    sessions: { get: id => (id === 's1' ? session : undefined) },
    permissionPresets: { set: (target, preset) => { calls.push({ target, preset }) } },
  })
  const applied = await applyTaskPin(ctx, 's1', {
    model: { provider: 'deepseek', model: 'chat', reasoningEffort: 'high' },
    permission: 'read-only',
  })
  assert.deepEqual(applied, { appliedModel: true, appliedPermission: true, notes: [] })
  assert.deepEqual(calls[0], { sessionId: 's1', provider: 'deepseek', model: 'chat', reasoningEffort: 'high' })
  assert.equal(calls[1].target, session, 'the permission service takes the Session, not its id')
  assert.equal(calls[1].preset, 'read-only')
})

test('leaves a Session alone when nothing is pinned', async () => {
  const ctx = ctxWith({
    sessionController: { selectModel: async () => { throw new Error('should not be called') } },
    permissionPresets: { set: () => { throw new Error('should not be called') } },
  })
  assert.deepEqual(await applyTaskPin(ctx, 's1', {}), { appliedModel: false, appliedPermission: false, notes: [] })
})

test('reports every half-applied pin as a note instead of throwing', async () => {
  const applied = await applyTaskPin(ctxWith(), 's1', {
    model: { provider: 'deepseek', model: 'chat' },
    permission: 'read-only',
  })
  assert.deepEqual(applied, {
    appliedModel: false,
    appliedPermission: false,
    notes: ['this Host cannot pin a model to a Session', 'this Host has no permission presets'],
  })
})

test('a refused model or permission is a note, not a crash', async () => {
  const ctx = ctxWith({
    sessionController: { selectModel: async () => { throw new Error('route unknown') } },
    sessions: { get: () => ({}) },
    permissionPresets: { set: () => { throw new Error('preset locked') } },
  })
  const applied = await applyTaskPin(ctx, 's1', { model: { provider: 'deepseek', model: 'ghost' }, permission: 'yolo' })
  assert.equal(applied.appliedModel, false)
  assert.equal(applied.appliedPermission, false)
  assert.match(applied.notes[0], /model deepseek\/ghost was refused: route unknown/)
  assert.match(applied.notes[1], /permission yolo was refused: preset locked/)
})

test('an unreachable Session cannot take a permission', async () => {
  const ctx = ctxWith({ permissionPresets: { set: () => { throw new Error('should not be called') } } })
  const applied = await applyTaskPin(ctx, 's1', { permission: 'read-only' })
  assert.deepEqual(applied, {
    appliedModel: false,
    appliedPermission: false,
    notes: ['the Session could not be reached to set its permission'],
  })
})

test('asks the Host to resolve a Session it has not published yet', async () => {
  const session = { id: 's1' }
  let resolved = 0
  let written = 0
  const ctx = ctxWith({
    sessions: { get: () => (resolved > 0 ? session : undefined) },
    sessionController: { resolveAgent: async () => { resolved += 1 } },
    permissionPresets: { set: () => { written += 1 } },
  })
  const applied = await applyTaskPin(ctx, 's1', { permission: 'read-only' })
  assert.deepEqual(applied, { appliedModel: false, appliedPermission: true, notes: [] })
  assert.equal(resolved, 1, 'resolving is what opening the Session in the UI does')
  assert.equal(written, 1)
})

/* ------------------------------------------------------------------ */
/* the Session a pinned task will run in                               */
/* ------------------------------------------------------------------ */

test('creates the Session a pinned task will run in', async () => {
  const created = []
  const ctx = ctxWith({
    sessionController: {
      create: async request => {
        created.push(request)
        return { sessionId: 'new-session' }
      },
      selectModel: async () => {},
    },
    sessions: { get: () => ({}) },
    permissionPresets: { set: () => {} },
  })
  const prepared = await prepareTaskSession(ctx, {
    cwd: 'O:\\work',
    agentPreset: 'default',
    model: { provider: 'deepseek', model: 'chat' },
    permission: 'read-only',
  })
  assert.deepEqual(created, [{ cwd: 'O:\\work', agentPreset: 'default' }], 'the Host only names cwd and agentPreset')
  assert.deepEqual(prepared, { sessionId: 'new-session', appliedModel: true, appliedPermission: true, notes: [] })
})

test('omits a blank cwd or preset instead of sending empty strings', async () => {
  const created = []
  const ctx = ctxWith({
    sessionController: {
      create: async request => {
        created.push(request)
        return { sessionId: 's2' }
      },
    },
  })
  await prepareTaskSession(ctx, { cwd: '', agentPreset: '' })
  assert.deepEqual(created, [{}])
})

test('a Host with no session controller cannot pre-create anything', async () => {
  assert.deepEqual(await prepareTaskSession(ctxWith(), {}), {
    sessionId: null,
    appliedModel: false,
    appliedPermission: false,
    notes: ['this Host has no session controller'],
  })
})

test('a failed or empty Session creation is a note, never a thrown batch', async () => {
  const broken = ctxWith({ sessionController: { create: async () => { throw new Error('no quota') } } })
  const failed = await prepareTaskSession(broken, {})
  assert.equal(failed.sessionId, null)
  assert.match(failed.notes[0], /the Session could not be created: no quota/)

  const empty = ctxWith({ sessionController: { create: async () => ({}) } })
  const nothing = await prepareTaskSession(empty, {})
  assert.equal(nothing.sessionId, null)
  assert.deepEqual(nothing.notes, ['the Host created no Session'])
})

test('a pin the Host refuses still leaves a usable Session', async () => {
  const ctx = ctxWith({ sessionController: { create: async () => ({ sessionId: 's9' }) } })
  const prepared = await prepareTaskSession(ctx, { model: { provider: 'deepseek', model: 'chat' } })
  assert.equal(prepared.sessionId, 's9', 'the task text is still worth running on the Host defaults')
  assert.equal(prepared.appliedModel, false)
  assert.deepEqual(prepared.notes, ['this Host cannot pin a model to a Session'])
})

test('workspace identity preserves roots, Windows shares and case-sensitive POSIX directories', async () => {
  for (const [path, spelling, different] of [
    ['/', '/', '/workspace'],
    ['D:\\', 'd:////', 'D:'],
    ['D:\\Work\\Docs', 'd:/WORK/docs///', 'D:\\Work\\Other'],
    ['\\\\server\\share\\Team\\', '//SERVER/share/team//', '//server/other/team'],
    ['/Home/Example/', '/Home/Example///', '/home/example'],
  ]) {
    const record = { id: 'selected', path }
    const ctx = ctxWith({ workspaceRegistry: { get: () => record } })
    assert.equal((await resolveTaskWorkspace(ctx, spelling, record.id)).path, path)
    await assert.rejects(resolveTaskWorkspace(ctx, different, record.id), /workspace changed/)
  }
})
