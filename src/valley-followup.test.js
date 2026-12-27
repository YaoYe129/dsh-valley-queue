import assert from 'node:assert/strict'
import test from 'node:test'
import { checkFollowupSession, sendFollowup } from './valley-followup.js'

const id = 'session-original'
const header = { id, cwd: '/sample' }
const unavailable = 'followup_unavailable'
const unconfirmed = 'followup_unconfirmed'
const uncertain = 'followup_uncertain'

function host(controller = {}, extra = {}) {
  const services = {
    workspaceRegistry: { archivedSessionIds: [] },
    sessionController: controller,
    ...extra,
  }
  return { get: name => services[name] }
}

test('a passive check reads only the requested live or persisted header', async () => {
  const reads = []
  const ctx = host({}, {
    sessions: { get: key => key === id ? { header } : undefined },
    sessionPersistence: { stat: async (key, { signal }) => {
      reads.push([key, signal.aborted])
      if (key === 'gone') return
      return { header: { ...header, id: key, origin: 'rewind', parentSession: 'archived-source' } }
    } },
  })
  assert.equal(await checkFollowupSession(ctx, id), null)
  assert.equal(await checkFollowupSession(ctx, 'idle'), null)
  assert.equal(await checkFollowupSession(ctx, 'gone'), unavailable)
  assert.deepEqual(reads, [['idle', false], ['gone', false]])
})

test('a different identity, child Agent, missing directory or migration blocks follow-up', async () => {
  for (const [record, expected] of [
    [{ header: { ...header, id: 'wrong' } }, unconfirmed],
    [{ header: { ...header, delegationDepth: 1 } }, unavailable],
    [{ header: { ...header, origin: 'subagent' } }, unavailable],
    [{ header: { id } }, unavailable],
    [{ header, formatStatus: 'migration-required' }, unavailable],
    [{}, unconfirmed],
  ]) {
    const ctx = host({}, { sessionPersistence: { stat: async () => record } })
    assert.equal(await checkFollowupSession(ctx, id), expected)
  }
})

test('controller-only hosts accept active or completed conversations without waking them', async () => {
  for (const running of [true, false]) {
    const calls = []
    const ctx = host({
      state: async ({ sessionId }, signal) => {
        calls.push([sessionId, signal.aborted])
        return { cursor: 5, active: running, running, queue: running ? [] : null, pendingInput: [] }
      },
      list: async () => ({ items: [{ sessionId: id, running, blank: false }] }),
      resolveAgent: () => calls.push('activated'),
      prompt: () => calls.push('sent'),
    })
    assert.equal(await checkFollowupSession(ctx, id), null)
    assert.deepEqual(calls, [[id, false]])
  }
})

test('a stale list cannot override a missing or unconfirmed original Session', async () => {
  const item = { sessionId: id, running: false }
  const list = () => ({ items: [item] })
  for (const [controller, expected] of [
    [{ state: () => { throw Object.assign(new Error(), { code: 'session/not-found' }) }, list }, unavailable],
    [{ state: () => { throw new Error('offline') }, list }, unconfirmed],
    [{ state: () => ({ ...item, sessionId: 'another' }), list }, unconfirmed],
    [{ list: () => ({ items: [item, item] }) }, unconfirmed],
    [{ list: () => ({ items: [{ ...item, origin: 'subagent' }] }) }, unavailable],
    [{ state: () => item, list: () => ({ items: [] }) }, unconfirmed],
    [{}, unconfirmed],
  ]) assert.equal(await checkFollowupSession(host(controller), id), expected)
})

test('archive status must be known and remain valid through admission', async () => {
  const registry = { archivedSessionIds: [] }
  let prompts = 0
  const controller = {
    list() {
      registry.archivedSessionIds.push(id)
      return { items: [{ sessionId: id, running: true }] }
    },
    prompt() { prompts++ },
  }
  const ctx = host(controller, { workspaceRegistry: registry })
  assert.equal(await checkFollowupSession(ctx, id), unavailable)
  assert.deepEqual(await sendFollowup(ctx, id, 'Continue', 'a'), { code: unavailable })
  const unknown = host(controller, { workspaceRegistry: {} })
  assert.equal(await checkFollowupSession(unknown, id), unconfirmed)
  assert.deepEqual(await sendFollowup(unknown, id, 'Continue', 'b'), { code: unconfirmed })
  assert.equal(prompts, 0)
})

test('acceptance queues exactly one ordinary next-turn message with a stable request ID', async () => {
  const requests = []
  const ctx = host({ prompt(req, signal) {
    requests.push([req, signal.aborted])
    return { accepted: true }
  } })
  assert.deepEqual(await sendFollowup(ctx, id, 'Continue', 'request-1'), { ok: true })
  for (const [text, key] of [[' ', 'request-2'], ['Continue', '']]) {
    assert.deepEqual(await sendFollowup(ctx, id, text, key), { code: unconfirmed })
  }
  assert.deepEqual(requests, [[{
    sessionId: id, requestId: 'request-1', mode: 'queue', content: [{ type: 'text', text: 'Continue' }],
  }, false]])
})

test('explicit rejections and missing acknowledgements never report acceptance or retry', async () => {
  for (const [reply, expected] of [
    [{ accepted: false }, unconfirmed],
    [undefined, uncertain],
    [{ ok: true }, uncertain],
    [new Error('offline'), uncertain],
    [Object.assign(new Error(), { code: 'session/not-found' }), unavailable],
    [Object.assign(new Error(), { code: 'session/agent-busy' }), unconfirmed],
  ]) {
    let sent = 0
    const ctx = host({ prompt: async () => {
      sent++
      if (reply instanceof Error) throw reply
      return reply
    } })
    assert.deepEqual(await sendFollowup(ctx, id, 'Continue', 'request-1'), { code: expected })
    assert.equal(sent, 1)
  }
})

test('timeouts bound passive reads and writes even when the host ignores abort', async t => {
  const original = globalThis.setTimeout
  const timers = []
  t.mock.method(globalThis, 'setTimeout', (fn, ms) => {
    timers.push(ms)
    return original(fn, 1)
  })
  const signals = []
  const blocked = (req, signal) => {
    signals.push(signal)
    return new Promise(() => {})
  }
  const ctx = host({ state: blocked, prompt: blocked })
  assert.equal(await checkFollowupSession(ctx, id), unconfirmed)
  assert.deepEqual(await sendFollowup(ctx, id, 'Continue', 'request-1'), { code: uncertain })
  assert.deepEqual(timers, [4_000, 15_000])
  assert.deepEqual(signals.map(signal => signal.aborted), [true, true])
})
